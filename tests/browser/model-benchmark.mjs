// Manual benchmark for candidate SLMs. Not part of `npm run test:all` because
// it downloads and runs multiple models.
//
//   node tests/browser/model-benchmark.mjs
//
// Results are written to test-results/model-benchmark.json.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { launchBrowser, openApp } from "./browser.mjs";
import { startServer } from "./server.mjs";

const REQUESTED = process.argv.slice(2);
const CANDIDATES = REQUESTED.length
  ? REQUESTED
  : [
      "Qwen2.5-1.5B-Instruct-q4f16_1-MLC",
      "Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC",
      "Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC",
      "LFM2.5-1.2B-Instruct-q4f16_1-MLC",
      "MiniCPM5-2B-q4f16_1-MLC",
      "Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
    ];

const CASES = [
  { name: "table.json", fixture: "table.json", format: "json", count: 3 },
  { name: "kobo-submissions.csv", fixture: "kobo-submissions.csv", format: "csv", count: 3 },
  {
    name: "partner-observations.geojson",
    fixture: "partner-observations.geojson",
    format: "geojson",
    count: 3,
  },
];

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms),
    ),
  ]);
}

async function runModel(server, model) {
  const record = { model, loaded: false, loadMs: null, cachedBefore: null, cases: [], error: null };
  const context = await launchBrowser();
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  try {
    await openApp(page, server.url);
    await page.selectOption("#modelSelect", model);
    const load = await withTimeout(
      page.evaluate(async () => {
        await window.mockStudio.loadModel();
        return window.mockStudio.diagnostics();
      }),
      900000,
      `${model} load`,
    );
    record.loaded = true;
    record.loadMs = load.loadMs;
    record.cachedBefore = load.cachedBeforeLoad;

    for (const testCase of CASES) {
      const started = Date.now();
      const result = await withTimeout(
        page.evaluate(
          async ({ text, filename, format, count }) => {
            window.mockStudio.setSample(text, filename);
            document.getElementById("rowCount").value = String(count);
            document.getElementById("formatSelect").value = format;
            return window.mockStudio.generate();
          },
          {
            text: fixture(testCase.fixture),
            filename: testCase.fixture,
            format: testCase.format,
            count: testCase.count,
          },
        ),
        240000,
        `${model} ${testCase.name}`,
      );
      record.cases.push({
        fixture: testCase.name,
        ok: result.ok,
        errors: result.errors,
        records: result.records,
        llmCalls: result.llmCalls,
        modelValues: result.modelValues,
        repairRounds: result.repairRounds,
        localRepair: result.localRepair,
        generationMs: Math.round(result.generationMs ?? Date.now() - started),
        outputLength: result.output?.length ?? 0,
      });
      console.log(
        `${model} · ${testCase.name} · ok=${result.ok} · ${Math.round(result.generationMs)}ms · values=${result.modelValues} · repairs=${result.repairRounds} · local=${result.localRepair}`,
      );
    }
  } catch (error) {
    record.error = error.message;
    record.consoleErrors = consoleErrors.slice(-8);
    console.log(`${model} · FAILED · ${error.message}`);
  } finally {
    await context.close();
  }

  return record;
}

mkdirSync(new URL("../../test-results", import.meta.url), { recursive: true });
const server = await startServer(8766);
const results = [];

try {
  for (const model of CANDIDATES) {
    console.log(`\n=== ${model} ===`);
    results.push(await runModel(server, model));
  }
} finally {
  await server.close();
}

writeFileSync(
  new URL(
    REQUESTED.length
      ? "../../test-results/model-benchmark-selected.json"
      : "../../test-results/model-benchmark.json",
    import.meta.url,
  ),
  JSON.stringify(results, null, 2),
);

console.log("\nSummary:");
for (const result of results) {
  const passed = result.cases.filter((entry) => entry.ok).length;
  const avg = result.cases.length
    ? Math.round(result.cases.reduce((sum, entry) => sum + entry.generationMs, 0) / result.cases.length)
    : null;
  console.log(
    `${result.model}: loaded=${result.loaded} load=${result.loadMs}ms cases=${passed}/${result.cases.length} avg=${avg}ms error=${result.error ?? "none"}`,
  );
}
