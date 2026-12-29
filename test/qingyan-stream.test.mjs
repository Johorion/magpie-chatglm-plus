import test from "node:test";
import assert from "node:assert/strict";
import { _qingyan as q } from "../src/internal.mjs";
import { jsonResponse, sseResponse, jwt, nowSeconds, makeQingyanLoader } from "./helpers.mjs";

const { BASE } = q;
const DEVICE = "0123456789abcdef0123456789abcdef";

function testAuth(extra = {}) {
  const access = jwt({ uid: "u-test", device_id: DEVICE, type: "access", is_guest: false, exp: nowSeconds(3600) });
  const refresh = jwt({ uid: "u-test", device_id: DEVICE, type: "refresh", is_guest: false, exp: nowSeconds(86400) });
  return {
    type: "oauth",
    access,
    refresh,
    expires: Date.now() + 3_600_000,
    accountId: "测试账号",
    uid: "u-test",
    metadata: { source: "qingyan-web", uid: "u-test", deviceId: DEVICE },
    ...extra,
  };
}

test("全量快照帧（if_increase_push=false）覆盖而不是重复追加", async () => {
  const fetchImpl = async () =>
    sseResponse([
      {
        status: "init",
        meta_data: { if_increase_push: false },
        parts: [{ logic_id: "p1", status: "init", content: [{ type: "text", text: "第一段" }] }],
      },
      {
        status: "init",
        meta_data: { if_increase_push: false },
        parts: [{ logic_id: "p1", status: "init", content: [{ type: "text", text: "第一段第二段" }] }],
      },
      {
        status: "finish",
        conversation_id: "conv-snapshot",
        meta_data: { if_increase_push: false },
        parts: [{ logic_id: "p1", status: "finish", content: [{ type: "text", text: "第一段第二段" }] }],
      },
    ]);
  const { loader } = await makeQingyanLoader(fetchImpl, testAuth());
  const response = await loader.fetch(`${BASE}/v1/chat/completions`, {
    method: "POST",
    body: JSON.stringify({ model: "glm-5.3-flash", messages: [{ role: "user", content: "hi" }] }),
  });
  const payload = await response.json();
  assert.equal(payload.choices[0].message.content, "第一段第二段");
});

test("工具结果展示文本（show_type=mc_tool_result*）不进入最终回答正文", async () => {
  const frames = [
    {
      status: "init",
      meta_data: { if_increase_push: true },
      parts: [
        {
          logic_id: "p1",
          status: "init",
          meta_data: { show_type: "mc_tool_result2" },
          content: [{ type: "text", text: "内部工具结果" }],
        },
      ],
    },
    {
      status: "finish",
      conversation_id: "conv-tool",
      parts: [
        {
          logic_id: "p1",
          status: "finish",
          meta_data: { show_type: "mc_tool_result2" },
          content: [{ type: "text", text: "内部工具结果" }],
        },
        { logic_id: "p2", status: "finish", content: [{ type: "text", text: "最终回答" }] },
      ],
    },
  ];
  const { loader } = await makeQingyanLoader(async () => sseResponse(frames), testAuth());
  const response = await loader.fetch(`${BASE}/v1/chat/completions`, {
    method: "POST",
    body: JSON.stringify({ model: "glm-5.3-flash", messages: [{ role: "user", content: "hi" }] }),
  });
  const payload = await response.json();
  assert.equal(payload.choices[0].message.content, "最终回答");
});

test("错误语义：HTTP 200 -1001 积分不足 → 402 kept；帧错误与排队/受限码", async () => {
  const noCredits = await makeQingyanLoader(
    async () => jsonResponse({ status: -1001, message: "剩余积分不足，可购买积分充值包获得更多积分", result: null }),
    testAuth(),
  );
  const res = await noCredits.loader.fetch(`${BASE}/v1/chat/completions`, {
    method: "POST",
    body: JSON.stringify({ model: "glm-5.3-flash", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(res.status, 402);
  assert.equal(res.headers.get("x-magpie-sign-in"), "kept");
  const body = await res.json();
  assert.equal(body.error.code, "insufficient_credits");
  assert.equal(body.error.type, "insufficient_quota");
  assert.match(body.error.message, /积分不足/);

  const frameQuota = await makeQingyanLoader(
    async () =>
      sseResponse([
        {
          status: "error",
          last_error: { error_code: -1001, err_msg: "剩余积分不足，可购买积分充值包获得更多积分" },
        },
      ]),
    testAuth(),
  );
  const frameRes = await frameQuota.loader.fetch(`${BASE}/v1/chat/completions`, {
    method: "POST",
    body: JSON.stringify({ model: "glm-5.3-flash", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(frameRes.status, 402);
  assert.equal(frameRes.headers.get("x-magpie-sign-in"), "kept");
  assert.equal((await frameRes.json()).error.code, "insufficient_credits");

  const cases = [
    [{ status: 10062, message: "高峰期排队中" }, 429, "queued", "rate_limit_error"],
    [{ status: 10063, message: "当前模型访问受限" }, 403, "model_access_limited", "permission_error"],
    [{ status: -1010, message: "vip limit" }, 403, "vip_limit", "permission_error"],
    [{ status: -1009, message: "too many tasks" }, 429, "task_limit", "rate_limit_error"],
  ];
  for (const [envelope, status, code, type] of cases) {
    const { loader } = await makeQingyanLoader(async () => jsonResponse(envelope), testAuth());
    const response = await loader.fetch(`${BASE}/v1/chat/completions`, {
      method: "POST",
      body: JSON.stringify({ model: "glm-5.3-flash", messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(response.status, status, code);
    assert.equal(response.headers.get("x-magpie-sign-in"), "kept", code);
    const payload = await response.json();
    assert.equal(payload.error.code, code);
    assert.equal(payload.error.type, type);
  }
});

test("intervene 帧返回 400 content_intervened，不标记登录失效", async () => {
  const { loader } = await makeQingyanLoader(
    async () =>
      sseResponse([
        { status: "intervene", last_error: { intervene_text: "内容涉及敏感信息，已被拦截" } },
      ]),
    testAuth(),
  );
  const response = await loader.fetch(`${BASE}/v1/chat/completions`, {
    method: "POST",
    body: JSON.stringify({ model: "glm-5.3-flash", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("x-magpie-sign-in"), null);
  const payload = await response.json();
  assert.equal(payload.error.code, "content_intervened");
  assert.match(payload.error.message, /敏感/);
});

