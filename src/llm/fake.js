// Deterministic engine used by Node integration tests. It accepts the same
// `complete()` interface as the real WebLLM adapter.

export function createFakeEngine(responses) {
  const queue = Array.isArray(responses) ? [...responses] : [responses];
  const requests = [];
  const stats = { llmCalls: 0 };

  return {
    model: "fake",
    requests,
    stats,
    async complete(request) {
      stats.llmCalls += 1;
      requests.push(request);
      if (queue.length === 0) throw new Error("Fake engine ran out of responses.");
      const response = queue.length > 1 ? queue.shift() : queue[0];
      const value = typeof response === "function" ? response(request) : response;
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return { text, usedJsonSchema: Boolean(request.jsonSchema), fellBack: false };
    },
  };
}
