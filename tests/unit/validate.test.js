import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { generateMockData } from "../../src/core/pipeline.js";
import { validateDataset } from "../../src/core/validate.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

test("valid generated table passes all checks", async () => {
  const dataset = parseTextInput(fixture("table.json"), { filename: "table.json" });
  const result = await generateMockData({ dataset, count: 4, format: "json", seed: 2 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.ok(result.report.checks.length > 0);
});

test("validator catches missing fields, bad types and copied values", async () => {
  const dataset = parseTextInput(fixture("table.json"), { filename: "table.json" });
  const generated = {
    ...dataset,
    records: [
      { user_id: "USR-8841", name: "Elena Rostova", plan: "pro", monthly_spend: "not-a-number" },
      { user_id: "USR-8842", name: "Marcus Vance", plan: "free", monthly_spend: 1 },
    ],
  };
  const report = validateDataset(dataset, generated, { expectedCount: 2 });
  assert.equal(report.ok, false);
  const messages = report.errors.map((error) => error.message).join(" ");
  assert.match(messages, /signup_date is missing/);
  assert.match(messages, /email is missing/);
  assert.match(messages, /monthly_spend/);
  assert.match(messages, /copied from the source/);
});

test("validator catches broken geometry", async () => {
  const dataset = parseTextInput(fixture("partner-observations.geojson"), {
    filename: "partner.geojson",
  });
  const result = await generateMockData({ dataset, count: 2, format: "geojson", seed: 3 });
  const broken = {
    ...result.dataset,
    records: result.dataset.records.map((feature, index) =>
      index === 0
        ? { ...feature, geometry: { type: "Point", coordinates: [0, 0] } }
        : feature,
    ),
  };
  const report = validateDataset(dataset, broken, { expectedCount: 2 });
  assert.equal(report.ok, false);
  assert.match(report.errors.map((error) => error.message).join(" "), /Geometry validation failed/);
});
