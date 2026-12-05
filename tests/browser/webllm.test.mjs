import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { launchBrowser, openApp } from "./browser.mjs";
import { startServer } from "./server.mjs";
import { rowsFromDelimited } from "../../src/core/csv.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const fixturePath = (name) =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

let server;
let context;
let page;
const tileRequests = [];

async function setSample(name) {
  await page.evaluate(
    ({ text, filename }) => window.mockStudio.setSample(text, filename),
    { text: fixture(name), filename: name },
  );
}

async function generate() {
  return page.evaluate(async () => window.mockStudio.generate());
}

async function waitForReview() {
  await page.waitForFunction(
    () => !document.getElementById("reviewPanel").classList.contains("hidden"),
    null,
    { timeout: 180000 },
  );
}

before(async () => {
  server = await startServer(8766);
  context = await launchBrowser();
  page = await context.newPage();
  page.on("pageerror", (error) => console.error("PAGE ERROR:", error.message));
  page.on("console", (message) => {
    if (message.type() === "error") console.error("CONSOLE ERROR:", message.text());
  });
  page.on("request", (request) => {
    if (request.url().includes("tile.openstreetmap.org")) tileRequests.push(request.url());
  });
  await openApp(page, server.url);

  const gpu = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
  assert.equal(gpu, true, "WebGPU adapter is required for the browser integration suite.");

  await page.evaluate(async () => {
    await window.mockStudio.loadModel();
  });
});

after(async () => {
  await context?.close();
  await server?.close();
});

test("model is loaded and cached", async () => {
  const diagnostics = await page.evaluate(() => window.mockStudio.diagnostics());
  assert.equal(diagnostics.engineReady, true);
  assert.equal(diagnostics.modelCached, true);
  assert.ok(diagnostics.loadMs >= 0);
});

test("bundled Kobo sample button and single model control", async () => {
  assert.equal(await page.evaluate(() => window.mockStudio.state.dataset), null);
  await page.click("#loadSampleBtn");
  await page.waitForFunction(() => window.mockStudio.state.dataset?.profile === "kobo");
  assert.equal(await page.locator("#modelSelect").inputValue(), "Qwen2.5-1.5B-Instruct-q4f16_1-MLC");
  assert.equal(await page.locator("#topModelPill").count(), 0);
  assert.equal(await page.locator("#modelCardTitle").count(), 0);
  assert.equal(await page.locator("#loadBtn").count(), 0);
  assert.equal(await page.locator("#modelLoadBtn").count(), 1);
  assert.equal(await page.locator("#sourcePreview tbody tr").count(), 4);
  assert.equal(await page.locator("#formatSelect").inputValue(), "csv");
});

test("Kobo CSV: generate, validate and export CSV", async () => {
  await setSample("kobo-submissions.csv");
  await page.evaluate(() => {
    document.getElementById("rowCount").value = "3";
    document.getElementById("formatSelect").value = "csv";
  });
  const result = await generate();
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.equal(result.profile, "kobo");
  assert.ok(result.llmCalls >= 1);
  assert.ok(result.modelValues > 0);
  assert.equal(result.llmError, null);
  assert.equal(result.relocated, true);
  assert.ok(result.relocationDistance > 0.001);
  assert.equal(result.format, "csv");
  const rows = rowsFromDelimited(result.output);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    const parts = row.point.split(/\s+/).map(Number);
    assert.ok(Math.abs(parts[0] - Number(row.point_latitude)) < 1e-6);
    assert.ok(Math.abs(parts[1] - Number(row.point_longitude)) < 1e-6);
  }
});

test("Kobo XLSX: upload workbook, generate and validate", async () => {
  await page.setInputFiles("#fileInput", fixturePath("kobo-submissions.xlsx"));
  await page.waitForFunction(
    () => window.mockStudio.state.dataset?.profile === "kobo" && window.mockStudio.state.sheets.length > 0,
    null,
    { timeout: 30000 },
  );
  await page.evaluate(() => {
    document.getElementById("rowCount").value = "2";
    document.getElementById("formatSelect").value = "csv";
  });
  const result = await generate();
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.equal(result.profile, "kobo");
  assert.ok(result.modelValues > 0);
  assert.equal(rowsFromDelimited(result.output).length, 2);
});

test("partner GeoJSON: mixed geometry generation and validation", async () => {
  await setSample("partner-observations.geojson");
  await page.evaluate(() => {
    document.getElementById("rowCount").value = "3";
    document.getElementById("formatSelect").value = "geojson";
  });
  const result = await generate();
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.equal(result.profile, "partner");
  assert.ok(result.modelValues > 0);
  assert.equal(result.llmError, null);
  assert.equal(result.relocated, true);
  const value = JSON.parse(result.output);
  assert.equal(value.type, "FeatureCollection");
  assert.equal(value.features.length, 3);
  for (const feature of value.features) {
    assert.equal(feature.type, "Feature");
    assert.ok(feature.geometry);
  }
});

test("CoMapeo observations: real exporter shape, no $comapeo in output", async () => {
  await setSample("comapeo-observations.geojson");
  await page.evaluate(() => {
    document.getElementById("rowCount").value = "3";
    document.getElementById("formatSelect").value = "geojson";
  });
  const result = await generate();
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.equal(result.profile, "comapeo");
  assert.ok(result.modelValues > 0);
  assert.equal(result.llmError, null);
  assert.equal(result.relocated, true);
  const value = JSON.parse(result.output);
  assert.equal(value.features.length, 3);
  for (const feature of value.features) {
    assert.ok(feature.properties.$id);
    assert.equal("$comapeo" in feature.properties, false);
  }
});

test("CoMapeo tracks: LineString output", async () => {
  await setSample("comapeo-tracks.geojson");
  await page.evaluate(() => {
    document.getElementById("rowCount").value = "2";
    document.getElementById("formatSelect").value = "geojson";
  });
  const result = await generate();
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.ok(result.modelValues > 0);
  assert.equal(result.relocated, true);
  const value = JSON.parse(result.output);
  for (const feature of value.features) {
    assert.equal(feature.geometry.type, "LineString");
  }
});

test("source preview, schema and raw tabs render", async () => {
  await setSample("kobo-submissions.csv");
  assert.equal(await page.locator("#formatSelect").inputValue(), "csv");
  await setSample("partner-observations.geojson");
  assert.equal(await page.locator("#formatSelect").inputValue(), "geojson");
  await page.waitForFunction(() => document.querySelectorAll("#sourcePreview tbody tr").length > 0);
  const dataRows = await page.locator("#sourcePreview tbody tr").count();
  assert.ok(dataRows > 0);

  await page.click("[data-source-tab=schema]");
  await page.waitForSelector("#sourceSchema table");
  assert.ok((await page.locator("#sourceSchema tbody tr").count()) > 5);

  await page.click("[data-source-tab=raw]");
  const raw = await page.locator("#sourceRaw").textContent();
  assert.match(raw, /FeatureCollection/);

  await page.click("[data-source-tab=data]");
});

test("source map renders without external tiles by default", async () => {
  await setSample("partner-observations.geojson");
  await page.click("[data-source-tab=map]");
  await page.waitForSelector("#sourceMap.leaflet-container", { timeout: 30000 });
  const summary = await page.locator("#sourceMapSummary").textContent();
  assert.match(summary, /6 feature/);
  assert.equal(tileRequests.length, 0);
  await page.click("[data-source-tab=data]");
});

test("generation shows progress phases and both review previews", async () => {
  await setSample("partner-observations.geojson");
  await page.evaluate(() => {
    document.getElementById("rowCount").value = "3";
    document.getElementById("formatSelect").value = "geojson";
  });

  await page.click("#generateBtn");
  await page.waitForSelector("#progressPanel:not(.hidden)", { timeout: 30000 });
  assert.equal(await page.locator("#phaseList .phase").count(), 6);
  assert.ok(await page.locator("#progressBar").getAttribute("role") === "progressbar");
  assert.ok((await page.locator("#progressEta").textContent()).length > 0);

  await waitForReview();
  assert.ok((await page.locator("#originalPreview tbody tr").count()) > 0);
  assert.ok((await page.locator("#generatedPreview tbody tr").count()) > 0);
  const badge = await page.locator("#reviewBadge").textContent();
  assert.match(badge, /Passed|Needs attention/);

  await page.click("[data-review-tab=map]");
  await page.waitForSelector("#originalMap.leaflet-container", { timeout: 30000 });
  await page.waitForSelector("#generatedMap.leaflet-container", { timeout: 30000 });
  assert.match(await page.locator("#reviewMapSummary").textContent(), /relocated|independently/i);
  assert.equal(tileRequests.length, 0);

  const phaseTimes = await page.locator("#phaseList .phase-time").allTextContents();
  assert.ok(phaseTimes.some((value) => value && value !== "—"));
  assert.ok(phaseTimes.every((value) => value.length > 0));

  await page.click("[data-review-tab=raw]");
  const generatedRaw = await page.locator("#generatedRaw").textContent();
  assert.match(generatedRaw, /FeatureCollection/);
  await page.click("[data-review-tab=table]");
});

test("repeated generation on the same sample works and reuses rows", async () => {
  await setSample("table.json");
  await page.evaluate(() => {
    document.getElementById("rowCount").value = "2";
    document.getElementById("formatSelect").value = "json";
  });
  const first = await generate();
  assert.equal(first.ok, true, first.errors.join("; "));
  assert.equal(first.records, 2);

  await page.evaluate(() => {
    document.getElementById("rowCount").value = "5";
  });
  const increased = await generate();
  assert.equal(increased.ok, true, increased.errors.join("; "));
  assert.equal(increased.records, 5);
  assert.equal(increased.cached, false);
  assert.equal(increased.reusedCount, 2);

  const cached = await generate();
  assert.equal(cached.ok, true, cached.errors.join("; "));
  assert.equal(cached.cached, true);
  assert.equal(cached.records, 5);
  assert.equal(cached.llmCalls, 0);

  await page.evaluate(() => {
    document.getElementById("rowCount").value = "2";
  });
  const truncated = await generate();
  assert.equal(truncated.cached, true);
  assert.equal(truncated.records, 2);
});

test("Regenerate forces a fresh run", async () => {
  await page.click("#regenerateBtn");
  await page.waitForFunction(
    () => {
      const diagnostics = window.mockStudio.diagnostics();
      return (
        !document.getElementById("generateBtn").disabled &&
        diagnostics.lastResult &&
        diagnostics.lastResult.cached === false
      );
    },
    null,
    { timeout: 180000 },
  );
  const summary = await page.evaluate(() => window.mockStudio.diagnostics().lastResult);
  assert.equal(summary.records, 2);
  assert.equal(summary.cached, false);
  assert.ok(summary.llmCalls > 0);
});

test("theme toggle switches between light and dark", async () => {
  const initial = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.click("#themeToggle");
  const toggled = await page.evaluate(() => document.documentElement.dataset.theme);
  assert.notEqual(toggled, initial);
  await page.click("#themeToggle");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), initial);
});

test("model cache is reused after a page reload", async () => {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(window.mockStudio), null, { timeout: 30000 });
  const diagnostics = await page.evaluate(async () => {
    await window.mockStudio.loadModel();
    return window.mockStudio.diagnostics();
  });
  assert.equal(diagnostics.modelCached, true);
  assert.equal(diagnostics.cachedBeforeLoad, true);
});
