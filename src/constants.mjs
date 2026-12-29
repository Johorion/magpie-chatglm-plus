// 智谱清言网页版（chatglm.cn）供应商常量。

export const ID = "chatglm-bridge";
export const NAME = "ChatGLM Bridge（智谱清言网页版）";
export const BASE = "https://chatglm.cn";
export const NPM = "@ai-sdk/openai-compatible";
export const WEBSITE = "https://chatglm.cn/";
export const ICON = "https://chatglm.cn/favicon.ico";
export const DEFAULT_MODEL = "glm-5.3-flash";
export const DEFAULT_ASSISTANT_ID = "65940acff94777010aa6b796";
export const REASONING_FIELD = "reasoning_content";
export const SIGN_SECRET = "8a1317a7468aa3ad86e997d08f3f31cb";
export const DEFAULT_TIMEOUT_MS = 20_000;
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 120_000;
export const DEFAULT_BROWSER_LOGIN_TIMEOUT_MS = 300_000;
export const MIN_BROWSER_LOGIN_TIMEOUT_MS = 30_000;
export const MAX_BROWSER_LOGIN_TIMEOUT_MS = 900_000;
export const DEFAULT_BROWSER_POLL_MS = 1_000;
export const MIN_BROWSER_POLL_MS = 250;
export const MAX_BROWSER_POLL_MS = 10_000;
export const DEFAULT_BROWSER_LAUNCH_TIMEOUT_MS = 15_000;
export const BROWSER_RETRY_MS = 5_000;
export const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
export const REFRESH_LEAD_MS = 10 * 60 * 1000;
export const MAX_TOOL_PROMPT_CHARS = 20_000;
export const MAX_PROMPT_CHARS = 1_500_000;

export const AUTH_CODES = new Set([401, 40102, 40103]);
export const RATE_CODES = new Set([40012, 429]);
export const BUSINESS_COOKIES = new Set(["chatglm_token", "chatglm_refresh_token", "chatglm_user_id"]);

export const WEB_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

export const WEB_CLIENT_HEADERS = Object.freeze({
  "Accept-Language": "zh-CN",
  "App-Name": "chatglm",
  "X-App-Platform": "pc",
  "X-App-Version": "0.0.1",
});

export const ENDPOINTS = Object.freeze({
  refresh: "/chatglm/user-api/user/refresh",
  userInfo: "/chatglm/user-api/user/info",
  chatStream: "/chatglm/backend-api/assistant/stream",
  deleteConversations: "/chatglm/mainchat-api/conversation/bulk_delete",
  checkin: "/chatglm/member-api/member/daily_login_score",
});

export const EFFORT_KEYS = ["low", "high", "max"];
export const WEB_EFFORT_FOR = Object.freeze({
  low: "",
  high: "thinking",
  max: "deep_thinking",
});

const BASE_SPEC = {
  context: 128_000,
  output: 8_192,
  tool: true,
  efforts: EFFORT_KEYS,
};

// 与清言网页的模型菜单一致；清言会把不认识的模型名悄悄换成 Flash，所以只收这三个。
export const MODEL_SPECS = [
  { ...BASE_SPEC, id: "glm-5.4", name: "GLM-5.4", description: "清言网页的最新模型" },
  { ...BASE_SPEC, id: "glm-5.3", name: "GLM-5.3", description: "清言网页的 GLM-5.3" },
  { ...BASE_SPEC, id: "glm-5.3-flash", name: "GLM-5.3-Flash", description: "清言网页的快速模型，积分消耗较低" },
];

export const DEFAULT_OPTIONS = Object.freeze({
  autoDeleteConversations: true,
});
