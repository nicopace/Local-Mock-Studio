import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { generateMockData } from "../../src/core/pipeline.js";
import { exportDataset, outputFormats } from "../../src/core/exporters.js";
import { rowsFromDelimited } from "../../src/core/csv.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

test("table CSV export round-trips through the CSV parser", async () => {
  const dataset = parseTextInput(fixture("kobo-submissions.csv"), { filename: "kobo.csv" });
  const result = await generateMockData({ dataset, count: 3, format: "csv", seed: 5 });
  const rows = rowsFromDelimited(result.output);
  assert.equal(rows.length, 3);
  assert.ok("_submission_time" in rows[0]);
  assert.ok("point_latitude" in rows[0]);
});

test("Kobo table can be exported as Point GeoJSON", async () => {
  const dataset = parseTextInput(fixture("kobo-submissions.csv"), { filename: "kobo.csv" });
  const result = await generateMockData({ dataset, count: 2, format: "geojson", seed: 6 });
  const value = JSON.parse(result.output);
  assert.equal(value.type, "FeatureCollection");
  assert.equal(value.features.length, 2);
  assert.equal(value.features[0].geometry.type, "Point");
  assert.ok(outputFormats(dataset).some((format) => format.value === "geojson"));
});

test("GeoJSON export keeps features and properties", async () => {
  const dataset = parseTextInput(fixture("partner-observations.geojson"), {
    filename: "partner.geojson",
  });
  const result = await generateMockData({ dataset, count: 2, format: "geojson", seed: 7 });
  const value = JSON.parse(exportDataset(result.dataset, "geojson"));
  assert.equal(value.type, "FeatureCollection");
  assert.equal(value.features.length, 2);
  assert.ok(value.features[0].properties.site_id);
});
