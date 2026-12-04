import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { generateMockData } from "../../src/core/pipeline.js";
import {
  buildPreviewModel,
  buildGeneratedPreview,
  buildMapModel,
  paginateRows,
  formatCell,
  geometrySummary,
} from "../../src/ui/preview.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

test("preview model carries columns, rows and pagination", () => {
  const dataset = parseTextInput(fixture("partner-observations.geojson"), {
    filename: "partner.geojson",
  });
  const preview = buildPreviewModel(dataset, { page: 1, pageSize: 2 });
  assert.equal(preview.total, 6);
  assert.equal(preview.page, 1);
  assert.equal(preview.rows.length, 2);
  assert.equal(preview.rows[0].number, 3);
  assert.equal(preview.rows[0].values.site_id, "SITE-003");
  assert.ok(preview.columns.some((column) => column.name === "habitat" && column.type === "category"));
  assert.ok(preview.geometry.hasGeometry);
});

test("generated preview keeps source column order", async () => {
  const dataset = parseTextInput(fixture("table.json"), { filename: "table.json" });
  const result = await generateMockData({ dataset, count: 3, format: "json", seed: 4 });
  const preview = buildGeneratedPreview(dataset, result.dataset, { pageSize: 5 });
  assert.deepEqual(
    preview.columns.map((column) => column.name),
    ["user_id", "name", "email", "plan", "monthly_spend", "signup_date"],
  );
  assert.equal(preview.total, 3);
});

test("map model builds bounds from GeoJSON", () => {
  const dataset = parseTextInput(fixture("partner-observations.geojson"), {
    filename: "partner.geojson",
  });
  const model = buildMapModel(dataset);
  assert.equal(model.featureCount, 6);
  assert.equal(model.empty, false);
  assert.ok(model.bounds[0] <= 31.9037 && model.bounds[2] >= 31.9043);
});

test("map model converts Kobo lat/lon rows to points", () => {
  const dataset = parseTextInput(fixture("kobo-submissions.csv"), { filename: "kobo.csv" });
  const model = buildMapModel(dataset);
  assert.equal(model.source, "table");
  assert.equal(model.featureCount, 6);
  assert.ok(model.bounds[1] <= 14.718934 && model.bounds[3] >= 14.721004);
});

test("geometry summary reports types and null geometry", () => {
  const dataset = parseTextInput(fixture("comapeo-observations.geojson"), {
    filename: "comapeo.geojson",
  });
  const summary = geometrySummary(dataset);
  assert.equal(summary.types[0].type, "Point");
  assert.equal(summary.nullCount, 1);
  assert.match(summary.label, /Point/);
});

test("pagination clamps pages and formats cells", () => {
  const paged = paginateRows([1, 2, 3], 9, 2);
  assert.equal(paged.page, 1);
  assert.deepEqual(paged.rows, [3]);
  assert.equal(formatCell(null), "—");
  assert.equal(formatCell({ a: 1 }), '{"a":1}');
});
