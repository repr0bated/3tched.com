// The AI SDK's model provider inside the identity's container. The binary
// makes no model call itself: the bridge runs the whole command in one
// operation, makes each model call on the identity's own route, and runs the
// command again with the replies so far. A reply the bridge has not supplied
// yet stops the run with the request the bridge should answer.
const DEFAULT_OUTPUT_TOKENS = 4096;

export const NEED_MODEL = "OpdbusNeedModel";

export class NeedModel extends Error {
  constructor(request) {
    super("model reply required from the bridge");
    this.name = NEED_MODEL;
    this.request = request;
  }
}

let replies = [];
let next = 0;

export function setModelReplies(list) {
  replies = Array.isArray(list) ? list : [];
  next = 0;
}

// A provider may wrap what doGenerate throws; find our request inside it.
export function needModel(error) {
  for (let current = error, depth = 0; current && depth < 6; depth += 1) {
    if (current.name === NEED_MODEL) return current.request;
    const inner = current.errors?.find?.((item) => item?.name === NEED_MODEL);
    if (inner) return inner.request;
    current = current.lastError ?? current.cause;
  }
  return undefined;
}

// The bridge's text completion takes system, user and assistant text turns.
function textMessages(prompt) {
  const messages = [];
  for (const message of prompt) {
    if (!["system", "user", "assistant"].includes(message.role)) continue;
    const content = message.role === "system"
      ? message.content
      : message.content.filter((part) => part.type === "text").map((part) => part.text).join("");
    if (content.trim()) messages.push({ role: message.role, content });
  }
  if (messages.length === 0) throw new Error("prompt has no text for the model");
  return messages;
}

function outputTokens(requested) {
  return Number.isInteger(requested) && requested >= 1 ? Math.min(requested, 32768) : DEFAULT_OUTPUT_TOKENS;
}

function usage(raw) {
  return {
    inputTokens: { total: raw?.input_tokens, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: raw?.output_tokens, text: undefined, reasoning: undefined },
    raw,
  };
}

function languageModel(modelId) {
  const model = {
    specificationVersion: "v4",
    provider: "opdbus.ai_sdk",
    modelId,
    supportedUrls: {},
    async doGenerate(options) {
      const request = { messages: textMessages(options.prompt), max_output_tokens: outputTokens(options.maxOutputTokens) };
      if (next >= replies.length) throw new NeedModel(request);
      const reply = replies[next++];
      return {
        content: [{ type: "text", text: reply.content }],
        finishReason: { unified: reply.status === "truncated" ? "length" : "stop", raw: reply.status },
        usage: usage(reply.usage),
        warnings: [],
        response: { modelId: reply.model || modelId },
      };
    },
    async doStream(options) {
      const result = await model.doGenerate(options);
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "response-metadata", modelId: result.response.modelId });
            controller.enqueue({ type: "text-start", id: "0" });
            controller.enqueue({ type: "text-delta", id: "0", delta: result.content[0].text });
            controller.enqueue({ type: "text-end", id: "0" });
            controller.enqueue({ type: "finish", usage: result.usage, finishReason: result.finishReason });
            controller.close();
          },
        }),
      };
    },
  };
  return model;
}

function unsupported(kind) {
  return (modelId) => {
    throw new Error(`the identity's route offers no ${kind} model (${modelId})`);
  };
}

// The AI SDK's global provider: a model given as a string resolves here.
export const modelProvider = {
  specificationVersion: "v4",
  languageModel,
  embeddingModel: unsupported("embedding"),
  textEmbeddingModel: unsupported("embedding"),
  imageModel: unsupported("image"),
  transcriptionModel: unsupported("transcription"),
  speechModel: unsupported("speech"),
};
