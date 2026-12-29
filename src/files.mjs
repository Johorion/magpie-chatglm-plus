// 图片上传：把 OpenAI 风格的 image_url / image 内容上传到清言，作为本轮消息附件。

import { abortError, isAbort, isObject, sanitizeMessage } from "./common.mjs";
import { envelopeError, envelopeFailed, QingyanError, responsePayload } from "./http.mjs";
import { randomHex, webHeaders } from "./sign.mjs";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGES = 6;
const UPLOAD_TIMEOUT_MS = 60_000;
const UPLOAD_PATH = "/chatglm/backend-api/assistant/file_upload";

const MIME_EXT = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
  ["image/bmp", "bmp"],
  ["image/svg+xml", "svg"],
]);

function extensionFromMime(mime) {
  return MIME_EXT.get(String(mime).toLowerCase()) || "png";
}

function mimeFromName(name) {
  const ext = String(name).toLowerCase().split(".").pop();
  for (const [mime, known] of MIME_EXT) {
    if (known === ext) return mime;
  }
  return "";
}

function sniffImageMime(bytes) {
  const b = bytes;
  if (!b || b.length < 4) return "";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return "";
}

export function imageSourceFromBlock(block) {
  if (!isObject(block)) return "";
  const fromUrl = (value) => {
    if (typeof value === "string") return value.trim();
    if (isObject(value) && typeof value.url === "string") return value.url.trim();
    return "";
  };
  if (block.type === "image_url") return fromUrl(block.image_url);
  if (block.type === "input_image") return fromUrl(block.image_url) || fromUrl(block.url);
  if (block.type === "image") {
    const direct = fromUrl(block.image_url) || fromUrl(block.url);
    if (direct) return direct;
    if (isObject(block.source)) {
      if (block.source.type === "base64" && typeof block.source.data === "string") {
        return `data:${block.source.media_type || "image/png"};base64,${block.source.data}`;
      }
      if (block.source.type === "url" && typeof block.source.url === "string") return block.source.url.trim();
    }
    if (typeof block.data === "string") {
      return block.data.startsWith("data:") ? block.data : `data:${block.media_type || "image/png"};base64,${block.data}`;
    }
  }
  return "";
}

export function collectImageSources(messages) {
  const list = Array.isArray(messages) ? messages : [];
  let lastUser = null;
  for (const message of list) {
    if (isObject(message) && message.role === "user") lastUser = message;
  }
  if (!lastUser || !Array.isArray(lastUser.content)) return [];
  const out = [];
  for (const block of lastUser.content) {
    const source = imageSourceFromBlock(block);
    if (source) out.push(source);
  }
  return out.slice(0, MAX_IMAGES);
}

async function loadImage(source, { fetchImpl, signal } = {}) {
  const text = String(source ?? "").trim();
  if (!text) throw new QingyanError("图片内容为空。", { kind: "invalid", status: 400, code: "invalid_image" });

  let bytes;
  let mime = "";
  let filename = "";

  if (/^data:/i.test(text)) {
    const comma = text.indexOf(",");
    if (comma < 0) throw new QingyanError("图片 data URL 格式不正确。", { kind: "invalid", status: 400, code: "invalid_image" });
    const head = text.slice(5, comma);
    const parts = head.split(";").map((part) => part.trim());
    mime = (parts[0] || "image/png").toLowerCase();
    const isBase64 = parts.slice(1).some((part) => part.toLowerCase() === "base64");
    const payload = text.slice(comma + 1);
    try {
      bytes = isBase64 ? Buffer.from(payload, "base64") : Buffer.from(decodeURIComponent(payload), "utf8");
    } catch {
      throw new QingyanError("图片 base64 解码失败。", { kind: "invalid", status: 400, code: "invalid_image" });
    }
    filename = `image-${randomHex().slice(0, 12)}.${extensionFromMime(mime)}`;
  } else if (/^https?:\/\//i.test(text)) {
    let response;
    try {
      response = await fetchImpl(text, {
        headers: { Accept: "image/*,*/*;q=0.8" },
        signal,
        redirect: "follow",
      });
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw error;
      throw new QingyanError(`下载图片失败：${sanitizeMessage(error?.message ?? error, [], 200)}`, {
        kind: "transport",
        status: 502,
        code: "image_download_failed",
        cause: error,
      });
    }
    if (!response.ok) {
      throw new QingyanError(`下载图片失败（HTTP ${response.status}）。`, { kind: "invalid", status: 400, code: "invalid_image" });
    }
    bytes = Buffer.from(await response.arrayBuffer());
    let name = "";
    try {
      name = decodeURIComponent(new URL(text).pathname.split("/").pop() || "");
    } catch {
      name = "";
    }
    mime = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase() || mimeFromName(name);
    filename = name || `image-${randomHex().slice(0, 12)}.${extensionFromMime(mime)}`;
  } else if (/^[A-Za-z0-9+/=\r\n]+$/.test(text) && text.length > 100) {
    bytes = Buffer.from(text.replace(/\s+/g, ""), "base64");
    mime = "image/png";
    filename = `image-${randomHex().slice(0, 12)}.png`;
  } else {
    throw new QingyanError("不支持的图片地址：只支持 data URL、http(s) 链接或 base64。", {
      kind: "invalid",
      status: 400,
      code: "invalid_image",
    });
  }

  if (!bytes || bytes.length === 0) {
    throw new QingyanError("图片内容为空。", { kind: "invalid", status: 400, code: "invalid_image" });
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new QingyanError(`图片太大（${Math.round(bytes.length / 1024 / 1024)} MB），最大支持 ${MAX_IMAGE_BYTES / 1024 / 1024} MB。`, {
      kind: "invalid",
      status: 400,
      code: "image_too_large",
    });
  }
  const sniffed = sniffImageMime(bytes);
  const resolvedMime = (mime.startsWith("image/") ? mime : "") || sniffed || mimeFromName(filename);
  if (!resolvedMime) {
    throw new QingyanError("上传的内容不是可识别的图片格式。", { kind: "invalid", status: 400, code: "invalid_image" });
  }
  if (!mimeFromName(filename)) filename = `${filename}.${extensionFromMime(resolvedMime)}`;
  return { bytes, mime: resolvedMime, filename };
}

function mergeSignals(signal, timeoutSignal) {
  if (!signal) return timeoutSignal || undefined;
  if (!timeoutSignal) return signal;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, timeoutSignal]);
  return signal;
}

export async function uploadImage(source, ctx = {}) {
  const {
    accessToken,
    refreshToken,
    userId,
    baseURL,
    deviceId,
    fetchImpl = globalThis.fetch,
    cookieJar,
    signal,
  } = ctx;
  const image = await loadImage(source, { fetchImpl, signal });

  const form = new FormData();
  form.append("file", new Blob([image.bytes], { type: image.mime }), image.filename);

  const cookie = cookieJar?.header ? cookieJar.header({ accessToken, refreshToken, userId }) : "";
  const headers = webHeaders({
    baseURL,
    token: accessToken,
    accept: "application/json, text/plain, */*",
    deviceId,
    cookie,
  });

  const timeoutSignal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(UPLOAD_TIMEOUT_MS) : undefined;
  let response;
  try {
    response = await fetchImpl(`${baseURL}${UPLOAD_PATH}`, {
      method: "POST",
      headers,
      body: form,
      signal: mergeSignals(signal, timeoutSignal),
      redirect: "error",
    });
  } catch (error) {
    if (isAbort(error) && signal?.aborted) throw error;
    throw new QingyanError(`上传图片失败：${sanitizeMessage(error?.message ?? error, [accessToken], 200)}`, {
      kind: "transport",
      status: 502,
      code: "image_upload_failed",
      cause: error,
    });
  }
  cookieJar?.absorb?.(response);
  const { text, payload } = await responsePayload(response);
  if (!response.ok) {
    if (isObject(payload) && envelopeFailed(payload)) throw envelopeError(payload, response.status, { authKind: "access" });
    if (response.status === 401) {
      throw new QingyanError("清言登录态已失效。", { kind: "auth", status: 401, code: "sign_in_expired", signIn: "" });
    }
    throw new QingyanError(`上传图片失败（HTTP ${response.status}）：${sanitizeMessage(text, [accessToken], 200) || "无响应体"}`, {
      kind: "upstream",
      status: 502,
      code: "image_upload_failed",
    });
  }
  if (!isObject(payload)) {
    throw new QingyanError(`图片上传接口返回了非 JSON 内容：${sanitizeMessage(text, [accessToken], 160) || "空响应"}`, {
      kind: "protocol",
      status: 502,
      code: "image_upload_failed",
    });
  }
  if (envelopeFailed(payload)) throw envelopeError(payload, response.status, { authKind: "access" });
  const result = payload.result ?? payload.data ?? null;
  if (!isObject(result)) {
    throw new QingyanError("图片上传接口没有返回文件信息。", { kind: "protocol", status: 502, code: "image_upload_failed" });
  }
  const fileUrl = result.file_url ?? result.image_url ?? result.url;
  if (!fileUrl) {
    throw new QingyanError("图片上传成功但没有返回文件地址。", { kind: "protocol", status: 502, code: "image_upload_failed" });
  }
  return { ...result, image_url: fileUrl };
}

export async function uploadChatImages(messages, ctx = {}) {
  const sources = collectImageSources(messages);
  if (sources.length === 0) return [];
  const out = [];
  for (const source of sources) {
    out.push(await uploadImage(source, ctx));
  }
  return out;
}

export { MAX_IMAGES, MAX_IMAGE_BYTES };
