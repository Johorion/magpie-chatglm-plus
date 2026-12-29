// 测试用：汇总内部模块，插件运行时不加载。
import * as constants from "./constants.mjs";
import * as sign from "./sign.mjs";
import * as cookies from "./cookies.mjs";
import * as http from "./http.mjs";
import * as auth from "./auth.mjs";
import * as models from "./models.mjs";
import * as prompt from "./prompt.mjs";
import * as stream from "./stream.mjs";
import * as files from "./files.mjs";
import * as chat from "./chat.mjs";
import * as browser from "./browser.mjs";
import * as plugin from "./plugin.mjs";

export { ChatGLMBridgePlugin } from "./plugin.mjs";
export const _qingyan = { ...constants, ...sign, ...cookies, ...http, ...auth, ...models, ...prompt, ...stream, ...files, ...chat, ...browser, ...plugin };
