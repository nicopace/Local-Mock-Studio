import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { generateMockData } from "../../src/core/pipeline.js";
import { cacheMatches, mergeDatasets, truncateDataset, reuseMode } from "../../src/core/reuse.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

test("cache matching includes source, model and profile", () => {
  const cache = { sourceKey: "abc", model: "qwen", profile: "kobo" };
  assert.equal(cacheMatches(cache, { sourceKey: "abc", model: "qwen", profile: "kobo" }), true);
  assert.equal(cacheMatches(cache, { sourceKey: "other", model: "qwen", profile: "kobo" }), false);
  assert.equal(cacheMatches(cache, { sourceKey: "abc", model: "other", profile: "kobo" }), false);
  assert.equal(cacheMatches(cache, { sourceKey: "abc", model: "qwen", profile: "partner" }), false);
});

test("merge and truncate table datasets", async () => {
  const dataset = parseTextInput(fixture("table.json"), { filename: "table.json" });
  const first = await generateMockData({ dataset, count: 2, format: "json", seed: 1 });
  const second = await generateMockData({ dataset, count: 3, format: "json", seed: 2 });
  const merged = mergeDatasets(first.dataset, second.dataset);
  assert.equal(merged.records.length, 5);
  assert.equal(merged.count, 5);
  assert.equal(truncateDataset(merged, 2).records.length, 2);
  assert.equal(reuseMode({ dataset: merged }, 5), "exact");
  assert.equal(reuseMode({ dataset: merged }, 2), "truncate");
  assert.equal(reuseMode({ dataset: merged }, 7), "delta");
});

test("delta normalization avoids unique values from reused rows", async () => {
  const dataset = parseTextInput(fixture("table.json"), { filename: "table.json" });
  const first = await generateMockData({ dataset, count: 2, format: "json", seed: 3 });
  const delta = await generateMockData({
    dataset,
    count: 2,
    format: "json",
    seed: 4,
    existingRows: first.dataset.records,
  });
  const ids = [...first.dataset.records, ...delta.dataset.records].map((row) => row.user_id);
  assert.equal(new Set(ids).size, ids.length);
});
