import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { buildJsonSchema, buildPrompt } from "../../src/core/prompts.js";
import { buildResponseFormat } from "../../src/llm/webllm.js";
import { extractRows } from "../../src/core/extract.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

test("prompt excludes locally generated Kobo system fields", () => {
  const dataset = parseTextInput(fixture("kobo-submissions.csv"), { filename: "kobo.csv" });
  const messages = buildPrompt(dataset, 4);
  const body = messages.map((message) => message.content).join("\n");
  assert.match(body, /username/);
  assert.doesNotMatch(body, /_submission_time:/);
  assert.doesNotMatch(body, /point_latitude:/);
});

test("JSON schema is a string-serializable array of flat records", () => {
  const dataset = parseTextInput(fixture("kobo-submissions.csv"), { filename: "kobo.csv" });
  const schema = buildJsonSchema(dataset);
  assert.equal(schema.type, "array");
  assert.equal(schema.items.type, "object");
  assert.equal(schema.items.additionalProperties, false);
  const format = buildResponseFormat(schema);
  assert.equal(format.type, "json_object");
  assert.equal(typeof format.schema, "string");
  assert.doesNotThrow(() => JSON.parse(format.schema));
});

test("response format is omitted when there is no schema", () => {
  assert.equal(buildResponseFormat(null), null);
});

test("extractRows tolerates code fences, prose and trailing commas", () => {
  const text = 'Here you go:\n```json\n[{"a":1},{"a":2},]\n```\nHope that helps.';
  assert.deepEqual(extractRows(text), [{ a: 1 }, { a: 2 }]);
});

test("extractRows accepts a FeatureCollection wrapper", () => {
  const text = JSON.stringify({
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: { a: 1 }, geometry: null }],
  });
  assert.deepEqual(extractRows(text), [{ a: 1 }]);
});

test("extractRows throws a clear error for prose-only output", () => {
  assert.throws(() => extractRows("I cannot generate that."), /Could not find valid JSON/);
});
