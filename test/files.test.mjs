import test from "node:test";
import assert from "node:assert/strict";
import { _qingyan as q } from "../src/internal.mjs";

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString("base64")}`;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function sseResponse(frames) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

test("collectImageSources 取最后一条 user 消息里的 OpenAI / Anthropic 图片块", () => {
  const messages = [
    { role: "user", content: [{ type: "text", text: "旧图" }, { type: "image_url", image_url: { url: "https://old.example/a.png" } }] },
    { role: "assistant", content: "收到" },
    {
      role: "user",
      content: [
        { type: "text", text: "看这两张" },
        { type: "image_url", image_url: { url: PNG_DATA_URL } },
        { type: "image", source: { type: "base64", media_type: "image/png", data: PNG_BYTES.toString("base64") } },
      ],
    },
  ];
  assert.deepEqual(q.collectImageSources(messages), [
    PNG_DATA_URL,
    `data:image/png;base64,${PNG_BYTES.toString("base64")}`,
  ]);
  assert.deepEqual(q.collectImageSources([{ role: "user", content: "只发文字" }]), []);
});

test("uploadImage 以 multipart 上传 data URL 并把 file_url 映射为 image_url", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([String(url), init]);
    return jsonResponse({
      status: 0,
      result: { file_id: "f-1", file_url: "https://cdn.chatglm.cn/x.png", width: 12, height: 34 },
    });
  };
  const ref = await q.uploadImage(PNG_DATA_URL, {
    accessToken: "access-token",
    refreshToken: "refresh-token",
    userId: "u1",
    baseURL: "https://chatglm.cn",
    deviceId: "a".repeat(32),
    fetchImpl,
  });
  assert.equal(ref.file_id, "f-1");
  assert.equal(ref.image_url, "https://cdn.chatglm.cn/x.png");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://chatglm.cn/chatglm/backend-api/assistant/file_upload");
  assert.equal(calls[0][1].method, "POST");
  assert.equal(calls[0][1].headers.Authorization, "Bearer access-token");
  assert.equal(calls[0][1].headers["Content-Type"], undefined);
  assert.ok(calls[0][1].body instanceof FormData);
  assert.ok(calls[0][1].body.get("file"));
});

test("upstreamChat 在请求里附带上传后的 image 引用", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push([String(url), init]);
    if (String(url).endsWith("/chatglm/backend-api/assistant/file_upload")) {
      return jsonResponse({ status: 0, result: { file_id: "f-1", file_url: "https://cdn.chatglm.cn/x.png", width: 1, height: 1 } });
    }
    if (String(url).endsWith("/chatglm/backend-api/assistant/stream")) {
      return sseResponse([
        { status: "finish", conversation_id: "c1", parts: [{ logic_id: "p1", content: [{ type: "text", text: "看到图片了" }], status: "finish" }] },
      ]);
    }
    return jsonResponse({ status: 404, message: "not found" }, 404);
  };
  const upstream = await q.upstreamChat(
    {
      model: "glm-5.3-flash",
      messages: [
        { role: "user", content: [{ type: "text", text: "这张图是什么？" }, { type: "image_url", image_url: { url: PNG_DATA_URL } }] },
      ],
    },
    {
      accessToken: "access-token",
      refreshToken: "refresh-token",
      userId: "u1",
      fetchImpl,
      baseURL: "https://chatglm.cn",
      deviceId: "a".repeat(32),
    },
  );
  assert.equal(seen.length, 2);
  const chatBody = JSON.parse(seen[1][1].body);
  const content = chatBody.messages[0].content;
  assert.equal(content[0].type, "text");
  const image = content.find((item) => item.type === "image");
  assert.ok(image);
  assert.equal(image.image[0].file_id, "f-1");
  assert.equal(image.image[0].image_url, "https://cdn.chatglm.cn/x.png");
  assert.match(upstream.prompt, /这张图是什么/u);
});

test("parseToolCalls 接受单个 JSON 对象，工具信封可从 reasoning 里兜底识别", async () => {
  const calls = q.parseToolCalls('{"name":"read","arguments":"{\\"path\\":\\"a.txt\\"}"}');
  assert.equal(calls[0].name, "read");

  async function* events() {
    yield { type: "reasoning", delta: '[function_calls]\n[call:read]{"path":"a.txt"}[/call]\n[/function_calls]' };
    yield { type: "done", conversationId: "c1", finished: true };
  }
  const chunks = [];
  for await (const chunk of q.openAIStream(events(), { input: { model: "glm-5.3-flash" } })) chunks.push(chunk);
  const joined = chunks.join("");
  assert.match(joined, /tool_calls/u);
  assert.match(joined, /"name":"read"/u);
  assert.match(joined, /"finish_reason":"tool_calls"/u);
});
