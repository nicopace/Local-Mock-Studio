import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { generateMockData } from "../../src/core/pipeline.js";
import { createRng } from "../../src/core/rng.js";
import { mergeDatasets } from "../../src/core/reuse.js";
import { validateDataset } from "../../src/core/validate.js";
import {
  createSpatialTransform,
  translateGeometry,
  translateRows,
} from "../../src/core/spatial.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

test("spatial transform moves a cluster and preserves its span", () => {
  const bbox = [31.9, 0.17, 31.91, 0.18];
  const transform = createSpatialTransform({ bbox }, createRng("relocate"));
  assert.ok(transform);
  assert.ok(transform.distance >= 0.019);
  assert.ok(transform.bbox[0] >= -180);
  assert.ok(transform.bbox[2] <= 180);
  assert.ok(transform.bbox[1] >= -90);
  assert.ok(transform.bbox[3] <= 90);
  assert.ok(Math.abs(transform.bbox[2] - transform.bbox[0] - 0.01) < 1e-9);
  assert.ok(Math.abs(transform.bbox[3] - transform.bbox[1] - 0.01) < 1e-9);
});

test("geometry translation preserves relative distances and polygon closure", () => {
  const transform = { offsetLon: 2, offsetLat: -1 };
  const line = { type: "LineString", coordinates: [[10, 20], [11, 20], [12, 21]] };
  const moved = translateGeometry(line, transform);
  assert.deepEqual(moved.coordinates[0], [12, 19]);
  assert.equal(
    distance(moved.coordinates[0], moved.coordinates[2]),
    distance(line.coordinates[0], line.coordinates[2]),
  );

  const polygon = {
    type: "Polygon",
    coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
  };
  const movedPolygon = translateGeometry(polygon, transform);
  const ring = movedPolygon.coordinates[0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
});

test("table row translation updates coordinates and raw point strings", () => {
  const rows = [
    { point: "14.719783 -17.459261 0 0", point_latitude: 14.719783, point_longitude: -17.459261 },
  ];
  const fields = [
    { name: "point", types: ["string"] },
    { name: "point_latitude", types: ["number"] },
    { name: "point_longitude", types: ["number"] },
  ];
  const moved = translateRows(rows, fields, { offsetLon: 1, offsetLat: 2 });
  assert.equal(moved[0].point_latitude, 16.719783);
  assert.equal(moved[0].point_longitude, -16.459261);
  assert.match(moved[0].point, /^16\.719783 -16\.459261/);
});

test("generated GeoJSON cluster is relocated but keeps its spatial relationship", async () => {
  const dataset = parseTextInput(fixture("partner-observations.geojson"), {
    filename: "partner.geojson",
  });
  const result = await generateMockData({ dataset, count: 4, format: "geojson", seed: 8 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.ok(result.dataset.spatialTransform);
  assert.ok(result.dataset.spatialTransform.distance >= 0.019);
  assert.equal(result.dataset.geometry.bbox.length, 4);
  assert.ok(
    result.dataset.geometry.bbox[0] !== dataset.geometry.bbox[0] ||
      result.dataset.geometry.bbox[1] !== dataset.geometry.bbox[1],
  );
});

test("generated Kobo points are relocated while raw points stay consistent", async () => {
  const dataset = parseTextInput(fixture("kobo-submissions.csv"), { filename: "kobo.csv" });
  const result = await generateMockData({ dataset, count: 4, format: "csv", seed: 9 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.ok(result.dataset.spatialTransform);

  const sourceLat = dataset.records.reduce((sum, row) => sum + Number(row.point_latitude), 0) / dataset.records.length;
  const generatedLat =
    result.dataset.records.reduce((sum, row) => sum + Number(row.point_latitude), 0) /
    result.dataset.records.length;
  assert.ok(Math.abs(generatedLat - sourceLat) > 0.01);

  for (const row of result.dataset.records) {
    const parts = row.point.split(/\s+/).map(Number);
    assert.ok(Math.abs(parts[0] - row.point_latitude) < 1e-9);
    assert.ok(Math.abs(parts[1] - row.point_longitude) < 1e-9);
  }
});

test("delta reuse keeps the existing cluster translation", async () => {
  const dataset = parseTextInput(fixture("partner-observations.geojson"), {
    filename: "partner.geojson",
  });
  const first = await generateMockData({ dataset, count: 2, format: "geojson", seed: 10 });
  const transform = first.dataset.spatialTransform;
  assert.ok(transform);

  const delta = await generateMockData({
    dataset,
    count: 2,
    format: "geojson",
    seed: 11,
    existingRows: first.dataset.records,
    spatialTransform: transform,
  });
  const merged = mergeDatasets(first.dataset, delta.dataset);
  const report = validateDataset(dataset, merged, { expectedCount: 4 });

  assert.equal(delta.dataset.spatialTransform.offsetLon, transform.offsetLon);
  assert.equal(delta.dataset.spatialTransform.offsetLat, transform.offsetLat);
  assert.equal(report.ok, true, report.errors.map((error) => error.message).join("; "));
});
