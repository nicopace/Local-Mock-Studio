// WebLLM adapter. The rest of the app only sees `complete()`.

export const WEBLLM_VERSION = "0.2.89";
export const WEBLLM_CDN = `https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@${WEBLLM_VERSION}/+esm`;

export const DEFAULT_MODEL = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
export const SMALL_MODEL = "Qwen2.5-0.5B-Instruct-q4f16_1-MLC";

function contentFromReply(reply) {
  const message = reply?.choices?.[0]?.message;
  if (typeof message?.content === "string") return message.content;
  if (Array.isArray(message?.content)) {
    return message.content.map((part) => part?.text ?? "").join("");
  }
  if (typeof reply?.choices?.[0]?.text === "string") return reply.choices[0].text;
  return "";
}

// WebLLM's json_object mode compiles `response_format.schema`. Passing
// `{ type: "json_object" }` without a schema is the cause of the
// GrammarMatcherInitError crash, so a schema string is mandatory here.
export function buildResponseFormat(jsonSchema) {
  if (!jsonSchema) return null;
  return {
    type: "json_object",
    schema: JSON.stringify(jsonSchema),
  };
}

export async function createWebLLMEngine({ model = DEFAULT_MODEL, onProgress } = {}) {
  if (!globalThis.navigator?.gpu) {
    throw new Error("WebGPU is not available in this browser. Use Chrome, Edge, or Brave.");
  }

  const webllm = await import(WEBLLM_CDN);
  const appConfig = { ...webllm.prebuiltAppConfig, cacheBackend: "cache" };

  if (globalThis.navigator?.storage?.persist) {
    try {
      await globalThis.navigator.storage.persist();
    } catch {
      // Persistence is best-effort; generation still works without it.
    }
  }

  const cachedBefore = await webllm.hasModelInCache(model, appConfig);
  const loadStarted = performance.now();

  const engine = await webllm.CreateMLCEngine(model, {
    appConfig,
    initProgressCallback: (report) => onProgress?.(report),
  });

  const loadMs = performance.now() - loadStarted;
  const stats = { llmCalls: 0, grammarFallbacks: 0, lastGrammarError: null };

  async function complete({
    messages,
    temperature = 0.2,
    maxTokens = 2048,
    jsonSchema = null,
    seed = 42,
    onToken = null,
  }) {
    const request = {
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: Boolean(onToken),
      seed,
    };

    const responseFormat = buildResponseFormat(jsonSchema);
    if (responseFormat) request.response_format = responseFormat;

    stats.llmCalls += 1;

    async function run(useSchema) {
      if (!useSchema) delete request.response_format;
      let text = "";
      if (request.stream) {
        const chunks = await engine.chat.completions.create(request);
        for await (const chunk of chunks) {
          const delta = chunk?.choices?.[0]?.delta?.content ?? "";
          if (!delta) continue;
          text += delta;
          onToken?.({ delta, chars: text.length });
        }
        return text;
      }
      const reply = await engine.chat.completions.create(request);
      text = contentFromReply(reply);
      return text;
    }

    try {
      const text = await run(Boolean(responseFormat));
      return { text, usedJsonSchema: Boolean(jsonSchema), fellBack: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const grammarFailure = /grammar|GrammarMatcher|non-string to std::string/i.test(message);
      if (!grammarFailure || !jsonSchema) throw error;

      // Some WebLLM/model combinations reject a compiled schema. Retrying
      // without response_format keeps generation alive; validation still runs.
      stats.grammarFallbacks += 1;
      stats.lastGrammarError = message;
      const text = await run(false);
      return { text, usedJsonSchema: false, fellBack: true, error: message };
    }
  }

  return {
    model,
    engine,
    webllm,
    appConfig,
    cachedBefore,
    loadMs,
    complete,
    stats,
    async isCached() {
      return webllm.hasModelInCache(model, appConfig);
    },
  };
}

export async function hasModelInCache(model = DEFAULT_MODEL) {
  const webllm = await import(WEBLLM_CDN);
  const appConfig = { ...webllm.prebuiltAppConfig, cacheBackend: "cache" };
  return webllm.hasModelInCache(model, appConfig);
}
