import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { inferFields } from "../../src/core/schema.js";
import { getGeometryColumns, llmFields, comparableFields } from "../../src/core/profiles.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

test("schema inference detects types, enums, IDs and date formats", () => {
  const fields = inferFields([
    { user_id: "USR-8841", name: "Elena Rostova", plan: "pro", spend: "49.99", joined: "2025-11-04" },
    { user_id: "USR-8842", name: "Marcus Vance", plan: "free", spend: "0", joined: "2026-01-19" },
    { user_id: "USR-8843", name: "Priya Nair", plan: "team", spend: "129.5", joined: "2025-08-27" },
  ]);
  const byName = Object.fromEntries(fields.map((field) => [field.name, field]));
  assert.equal(byName.user_id.format, "id");
  assert.equal(byName.user_id.unique, true);
  assert.equal(byName.plan.enumValues.length, 3);
  assert.equal(byName.spend.types[0], "number");
  assert.equal(byName.joined.format, "date");
});

test("Kobo CSV is recognized as a Kobo table with geometry columns", () => {
  const dataset = parseTextInput(fixture("kobo-submissions.csv"), { filename: "kobo.csv" });
  assert.equal(dataset.kind, "table");
  assert.equal(dataset.profile, "kobo");
  assert.equal(dataset.records.length, 6);
  const names = dataset.fields.map((field) => field.name);
  assert.ok(names.includes("_submission_time"));
  assert.ok(names.includes("point_latitude"));
  assert.equal(getGeometryColumns(dataset.fields)[0].base, "point");
  assert.ok(llmFields(dataset).some((field) => field.name === "username"));
  assert.ok(comparableFields(dataset).every((field) => field.name !== "$comapeo"));
});

test("CoMapeo GeoJSON is recognized and $comapeo is ignored for generation", () => {
  const dataset = parseTextInput(fixture("comapeo-observations.geojson"), {
    filename: "comapeo.geojson",
  });
  assert.equal(dataset.kind, "geojson");
  assert.equal(dataset.profile, "comapeo");
  assert.equal(dataset.records.length, 4);
  assert.ok(dataset.fields.some((field) => field.name === "$comapeo"));
  assert.ok(comparableFields(dataset).every((field) => field.name !== "$comapeo"));
  assert.equal(dataset.geometry.nullRatio, 0.25);
});

test("partner GeoJSON keeps mixed geometry types and nested attributes", () => {
  const dataset = parseTextInput(fixture("partner-observations.geojson"), {
    filename: "partner.geojson",
  });
  assert.equal(dataset.profile, "partner");
  assert.deepEqual(Object.keys(dataset.geometry.types).sort(), [
    "LineString",
    "MultiPoint",
    "Point",
    "Polygon",
  ]);
  assert.ok(dataset.fields.some((field) => field.name === "tags" && field.types.includes("object")));
});

test("empty and malformed GeoJSON fail with clear messages", () => {
  assert.throws(
    () => parseTextInput(fixture("empty.geojson"), { filename: "empty.geojson" }),
    /no features/i,
  );
  assert.throws(
    () => parseTextInput(fixture("malformed.geojson"), { filename: "bad.geojson" }),
    /Invalid JSON/,
  );
});
