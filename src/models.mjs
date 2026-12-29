// 固定的三个模型：GLM-5.4、GLM-5.3、GLM-5.3-Flash。

import {
  DEFAULT_MODEL,
  EFFORT_KEYS,
  MODEL_SPECS,
  NPM,
  REASONING_FIELD,
} from "./constants.mjs";
import { QingyanError } from "./http.mjs";

const MODEL_BY_ID = new Map(MODEL_SPECS.map((spec) => [spec.id, spec]));

export function variantsFor(spec) {
  const efforts = Array.isArray(spec.efforts) && spec.efforts.length ? spec.efforts : EFFORT_KEYS;
  return Object.fromEntries(efforts.map((effort) => [effort, { reasoningEffort: effort }]));
}

export function modelConfig(spec) {
  const efforts = Array.isArray(spec.efforts) && spec.efforts.length ? spec.efforts : EFFORT_KEYS;
  const interleaved = { field: REASONING_FIELD };
  return {
    id: spec.id,
    name: spec.name,
    description: spec.description ?? "",
    limit: { context: spec.context, output: spec.output },
    reasoning: true,
    tool_call: spec.tool !== false,
    attachment: true,
    temperature: false,
    structured_output: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    interleaved,
    capabilities: {
      temperature: false,
      reasoning: true,
      attachment: true,
      toolcall: spec.tool !== false,
      input: { text: true, image: true, audio: false, video: false, pdf: false },
      output: { text: true, image: false, audio: false, video: false, pdf: false },
      interleaved,
    },
    cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
    release_date: spec.release ?? "",
    variants: variantsFor(spec),
    reasoning_options: [{ type: "effort", values: [...efforts] }],
    status: "active",
  };
}

export function providerModel(spec, baseURL) {
  const model = modelConfig(spec);
  return {
    ...model,
    api: { id: spec.id, url: baseURL, npm: NPM },
    cost: { ...model.cost, cache: { read: 0, write: 0 } },
  };
}

export function modelCatalog(baseURL) {
  const out = Object.fromEntries(MODEL_SPECS.map((spec) => [spec.id, modelConfig(spec)]));
  if (baseURL) {
    for (const model of Object.values(out)) {
      model.api = { id: model.id, url: baseURL, npm: NPM };
    }
  }
  return out;
}

export function canonicalModelID(model) {
  const raw = String(model ?? "").trim();
  if (!raw) return DEFAULT_MODEL;
  const bare = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
  return bare || DEFAULT_MODEL;
}

export function specForModel(model) {
  const id = canonicalModelID(model);
  const spec = MODEL_BY_ID.get(id.toLowerCase());
  if (spec) return spec;
  throw new QingyanError(`没有 ${id} 这个模型，可用的有：${MODEL_SPECS.map((item) => item.id).join("、")}。`, {
    kind: "invalid",
    status: 404,
    code: "model_not_found",
  });
}

export function providerModelsFromSpecs(specs, baseURL) {
  return Object.fromEntries(specs.map((spec) => [spec.id, providerModel(spec, baseURL)]));
}
