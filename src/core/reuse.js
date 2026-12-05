// Small helpers for reusing the last successful generation.

export function cacheMatches(cache, { sourceKey, model, profile } = {}) {
  return Boolean(
    cache &&
      sourceKey &&
      cache.sourceKey === sourceKey &&
      cache.model === model &&
      cache.profile === profile,
  );
}

export function mergeDatasets(base, extra) {
  if (!base || !extra) throw new Error("Both datasets are required for merging.");
  if (base.kind !== extra.kind) throw new Error("Cannot merge different dataset kinds.");
  return {
    ...base,
    records: [...base.records, ...extra.records],
    count: base.records.length + extra.records.length,
  };
}

export function truncateDataset(dataset, count) {
  const safeCount = Math.max(1, Math.floor(count));
  return {
    ...dataset,
    records: dataset.records.slice(0, safeCount),
    count: Math.min(dataset.records.length, safeCount),
  };
}

export function reuseMode(cache, count) {
  if (!cache?.dataset) return "none";
  const cachedCount = cache.dataset.records.length;
  if (count === cachedCount) return "exact";
  if (count < cachedCount) return "truncate";
  if (count > cachedCount) return "delta";
  return "none";
}
