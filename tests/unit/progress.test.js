import test from "node:test";
import assert from "node:assert/strict";
import {
  createProgressTracker,
  formatDuration,
  formatEta,
  recordCalibration,
  readCalibration,
  estimateCharsPerRecord,
  estimateGenerationMs,
  estimateModelLoadMs,
} from "../../src/ui/progress.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

test("duration and eta formatting", () => {
  assert.equal(formatDuration(500), "<1s");
  assert.equal(formatDuration(12_000), "12s");
  assert.equal(formatDuration(65_000), "1m 05s");
  assert.equal(formatDuration(3_725_000), "1h 02m");
  assert.equal(formatEta(null), "calculating…");
  assert.equal(formatEta(500), "almost done");
  assert.equal(formatEta(45_000), "~45s");
});

test("tracker moves through phases and exposes an eta", () => {
  let time = 0;
  const tracker = createProgressTracker({ now: () => time });

  tracker.start("generate");
  time = 1_000;
  tracker.update({ progress: 0.25 });
  time = 2_000;
  tracker.update({ progress: 0.5 });

  const snapshot = tracker.snapshot();
  assert.equal(snapshot.activePhase, "generate");
  assert.equal(snapshot.progress, 0.5);
  assert.ok(snapshot.etaMs > 1_000 && snapshot.etaMs < 4_000);
  assert.equal(snapshot.phases.find((phase) => phase.id === "generate").status, "active");

  tracker.complete("generate");
  assert.equal(tracker.snapshot().overallPercent, "17%");
  assert.equal(tracker.snapshot().phases.find((phase) => phase.id === "generate").status, "done");
});

test("each phase keeps its own elapsed time and accumulates reruns", () => {
  let time = 0;
  const tracker = createProgressTracker({ now: () => time });

  tracker.start("parse");
  time = 1_000;
  tracker.complete("parse");

  tracker.start("generate");
  time = 4_000;
  let snapshot = tracker.snapshot();
  assert.equal(snapshot.phases.find((phase) => phase.id === "generate").elapsedMs, 3_000);

  tracker.complete("generate");
  time = 5_000;
  tracker.start("generate");
  time = 7_000;
  tracker.complete("generate");
  snapshot = tracker.snapshot();
  assert.equal(snapshot.phases.find((phase) => phase.id === "generate").elapsedMs, 5_000);
  assert.equal(snapshot.phaseElapsedMs, 0);
});

test("tracker records failures and resets", () => {
  const tracker = createProgressTracker({ now: () => 0 });
  tracker.start("model");
  tracker.fail("model", "No WebGPU");
  assert.equal(tracker.snapshot().phases.find((phase) => phase.id === "model").status, "error");
  assert.equal(tracker.snapshot().log.at(-1).type, "error");
  tracker.reset();
  assert.equal(tracker.snapshot().activePhase, null);
  assert.ok(tracker.snapshot().phases.every((phase) => phase.status === "pending"));
});

test("calibration round-trips and estimates generation time", () => {
  const storage = memoryStorage();
  assert.deepEqual(readCalibration(storage), { models: {} });

  recordCalibration({
    model: "qwen",
    profile: "kobo",
    loadMs: 2_000,
    chars: 1_000,
    records: 10,
    generationMs: 500,
    storage,
  });

  assert.equal(estimateModelLoadMs({ calibration: readCalibration(storage), model: "qwen", profile: "kobo" }), 2_000);
  assert.equal(estimateCharsPerRecord({ calibration: readCalibration(storage), model: "qwen", profile: "kobo" }), 100);
  const estimate = estimateGenerationMs({
    calibration: readCalibration(storage),
    model: "qwen",
    profile: "kobo",
    expectedChars: 2_000,
  });
  assert.equal(estimate, 1_000);
});
