import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { generateMockData } from "../../src/core/pipeline.js";
import { createFakeEngine } from "../../src/llm/fake.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

function parse(file, filename = file) {
  return parseTextInput(fixture(file), { filename });
}

const tableRows = [
  {
    user_id: "USR-9901",
    name: "Nova Ibarra",
    email: "nova.ibarra@example.org",
    plan: "pro",
    monthly_spend: 80,
    signup_date: "2025-12-21",
  },
  {
    user_id: "USR-9902",
    name: "Rafael Mensah",
    email: "rafael.mensah@example.org",
    plan: "free",
    monthly_spend: 15,
    signup_date: "2026-01-05",
  },
  {
    user_id: "USR-9903",
    name: "Sana Quintero",
    email: "sana.quintero@example.net",
    plan: "team",
    monthly_spend: 100,
    signup_date: "2025-09-30",
  },
];

const koboRows = [
  { username: "Nadia Okafor", village: "Alder Creek", crop: "Maize", notes: "New maize plot mapped with the field team." },
  { username: "Dara Silva", village: "Blue Ridge", crop: "Rice", notes: "Rice field was measured after the morning survey." },
  { username: "Omar Toure", village: "Cedar Hollow", crop: "Cassava", notes: "Cassava rows were healthy and evenly spaced." },
];

const comapeoRows = [
  { $category: "Water", $author: "Dara Mensah", $updateAuthor: "Dara Mensah", name: "Kigelia", count: 4, notes: "Kigelia tree recorded during the transect walk." },
  { $category: "Forest", $author: "Elena Kone", $updateAuthor: "Elena Kone", name: "Shea", count: 2, notes: "Shea tree located beside the community path." },
  { $category: "Threat", $author: "Omar Diallo", $updateAuthor: "Omar Diallo", name: "Sausage tree", count: 1, notes: "Evidence of cutting near the northern boundary." },
];

const partnerRows = [
  { site_id: "SITE-901", site_name: "Juniper Bend", habitat: "Wetland", species: "Crane", count: 5, observed_at: "2025-03-20", protected: true, area_ha: 14.2, notes: "New wetland plot mapped by the partner team." },
  { site_id: "SITE-902", site_name: "Granite Hill", habitat: "Forest", species: "Leopard", count: 2, observed_at: "2025-03-21", protected: false, area_ha: 7.8, notes: "Leopard tracks found along the forest edge." },
  { site_id: "SITE-903", site_name: "Lakeview", habitat: "Grassland", species: "Antelope", count: 9, observed_at: "2025-03-22", protected: true, area_ha: 22.1, notes: "Antelope herd observed moving north." },
];

test("table prompt -> fake model -> validation -> JSON", async () => {
  const dataset = parse("table.json");
  const engine = createFakeEngine([tableRows]);
  const result = await generateMockData({ dataset, count: 3, format: "json", engine, seed: 11 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.ok(result.modelValues > 0);
  assert.equal(result.llmCalls, 1);
  assert.equal(JSON.parse(result.output).length, 3);
});

test("Kobo table uses local system fields and model semantic fields", async () => {
  const dataset = parse("kobo-submissions.csv");
  const engine = createFakeEngine([koboRows]);
  const result = await generateMockData({ dataset, count: 3, format: "csv", engine, seed: 13 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.ok(result.modelValues > 0);
  const ids = result.dataset.records.map((row) => row._id);
  assert.equal(new Set(ids).size, ids.length);
  for (const row of result.dataset.records) {
    const parts = row.point.split(/\s+/).map(Number);
    assert.ok(Math.abs(parts[0] - row.point_latitude) < 1e-6);
    assert.ok(Math.abs(parts[1] - row.point_longitude) < 1e-6);
  }
});

test("CoMapeo observations preserve real exporter fields and geometry", async () => {
  const dataset = parse("comapeo-observations.geojson");
  const engine = createFakeEngine([comapeoRows]);
  const result = await generateMockData({ dataset, count: 3, format: "geojson", engine, seed: 17 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.ok(result.modelValues > 0);
  for (const feature of result.dataset.records) {
    assert.equal(feature.type, "Feature");
    assert.ok(feature.properties.$id);
    assert.equal("$comapeo" in feature.properties, false);
    assert.ok(feature.geometry === null || feature.geometry.type === "Point");
  }
});

test("CoMapeo tracks generate LineStrings", async () => {
  const dataset = parse("comapeo-tracks.geojson");
  const engine = createFakeEngine([
    ["North ridge walk", "South gully walk", "Eastern boundary walk"].map((name, index) => ({
      $category: "Trail",
      $author: `Author ${index + 1}`,
      $updateAuthor: `Author ${index + 1}`,
      $observations: `obs-${index + 1}`,
      name,
      distance: String(1.5 + index),
    })),
  ]);
  const result = await generateMockData({ dataset, count: 3, format: "geojson", engine, seed: 19 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  for (const feature of result.dataset.records) {
    assert.equal(feature.geometry.type, "LineString");
  }
});

test("partner GeoJSON generates mixed geometry and nested properties", async () => {
  const dataset = parse("partner-observations.geojson");
  const engine = createFakeEngine([partnerRows]);
  const result = await generateMockData({ dataset, count: 3, format: "geojson", engine, seed: 23 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.ok(result.modelValues > 0);
  for (const feature of result.dataset.records) {
    assert.ok(["Point", "LineString", "Polygon", "MultiPoint"].includes(feature.geometry.type));
    assert.equal(typeof feature.properties.tags, "object");
  }
});

test("copied model values are repaired locally before validation", async () => {
  const dataset = parse("table.json");
  const copied = tableRows.map((row) => ({ ...row }));
  copied[0].name = "Elena Rostova";
  copied[1].name = "Marcus Vance";
  copied[2].name = "Priya Nair";
  const engine = createFakeEngine([copied]);
  const result = await generateMockData({ dataset, count: 3, format: "json", engine, seed: 29 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.equal(result.llmCalls, 1);
  assert.equal(result.localRepair, false);
  const names = result.dataset.records.map((row) => row.name);
  assert.ok(!names.includes("Elena Rostova"));
  assert.ok(!names.includes("Marcus Vance"));
  assert.ok(!names.includes("Priya Nair"));
});

test("engine failure still returns locally repaired, valid mock data", async () => {
  const dataset = parse("partner-observations.geojson");
  const engine = {
    model: "broken",
    stats: { llmCalls: 0 },
    async complete() {
      throw new Error("simulated engine failure");
    },
  };
  const result = await generateMockData({ dataset, count: 3, format: "geojson", engine, seed: 31 });
  assert.equal(result.report.ok, true, result.report.errors.map((error) => error.message).join("; "));
  assert.equal(result.modelValues, 0);
  assert.match(result.llmError, /simulated engine failure/);
});
