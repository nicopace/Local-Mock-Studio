// Progress, phase tracking and eta estimation. Pure enough to test with a fake clock.

export const PHASES = [
  { id: "parse", label: "Parse sample" },
  { id: "schema", label: "Infer schema" },
  { id: "model", label: "Load model" },
  { id: "generate", label: "Generate records" },
  { id: "validate", label: "Validate output" },
  { id: "export", label: "Export data" },
];

const CALIBRATION_KEY = "mock-studio.calibration.v1";

export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return "<1s";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return `${minutes}m ${String(rest).padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function formatEta(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "calculating…";
  if (ms <= 1000) return "almost done";
  return `~${formatDuration(ms)}`;
}

export function formatPercent(progress) {
  if (progress === null || progress === undefined || !Number.isFinite(progress)) return "";
  return `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
}

function clampProgress(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(1, value));
}

export function createProgressTracker({ now = () => performance.now() } = {}) {
  const phases = PHASES.map((phase) => ({
    ...phase,
    status: "pending",
    message: "",
    elapsedMs: 0,
    segmentStartedAt: null,
  }));
  let startedAt = null;
  let activePhase = null;
  let phaseStartedAt = null;
  let progress = null;
  let samples = [];
  let log = [];

  function phase(id) {
    return phases.find((entry) => entry.id === id);
  }

  function addLog(message, type = "info") {
    if (!message) return;
    log = [...log, { time: now(), message, type }].slice(-24);
  }

  function finishActive(status = "done") {
    if (!activePhase) return;
    const entry = phase(activePhase);
    if (entry) {
      if (entry.segmentStartedAt !== null) {
        entry.elapsedMs += now() - entry.segmentStartedAt;
        entry.segmentStartedAt = null;
      }
      entry.status = status;
      if (status === "done") entry.message ||= "Complete";
    }
  }

  function start(id, options = {}) {
    if (startedAt === null) startedAt = now();
    finishActive("done");
    activePhase = id;
    phaseStartedAt = now();
    progress = clampProgress(options.progress ?? null);
    samples = [];
    const entry = phase(id);
    if (entry) {
      entry.status = "active";
      entry.segmentStartedAt = now();
      entry.message = options.message ?? entry.message ?? "";
    }
    addLog(options.message ?? `Started: ${entry?.label ?? id}`);
  }

  function update({ progress: nextProgress, message, log: shouldLog = false } = {}) {
    const value = clampProgress(nextProgress);
    if (value !== null) {
      progress = value;
      samples = [...samples, { time: now(), progress: value }].slice(-24);
    }
    if (message) {
      const entry = phase(activePhase);
      if (entry) entry.message = message;
      if (shouldLog) addLog(message);
    }
  }

  function complete(id = activePhase, message = "Complete") {
    if (!id) return;
    const entry = phase(id);
    if (!entry) return;
    if (entry.segmentStartedAt !== null) {
      entry.elapsedMs += now() - entry.segmentStartedAt;
      entry.segmentStartedAt = null;
    }
    entry.status = "done";
    entry.message = message;
    if (activePhase === id) {
      activePhase = null;
      progress = 1;
      phaseStartedAt = null;
    }
    addLog(`${entry.label}: ${message}`);
  }

  function fail(id = activePhase, message = "Failed") {
    if (!id) return;
    const entry = phase(id);
    if (!entry) return;
    if (entry.segmentStartedAt !== null) {
      entry.elapsedMs += now() - entry.segmentStartedAt;
      entry.segmentStartedAt = null;
    }
    entry.status = "error";
    entry.message = message;
    if (activePhase === id) activePhase = null;
    addLog(`${entry.label}: ${message}`, "error");
  }

  function reset() {
    for (const entry of phases) {
      entry.status = "pending";
      entry.message = "";
      entry.elapsedMs = 0;
      entry.segmentStartedAt = null;
    }
    startedAt = null;
    activePhase = null;
    phaseStartedAt = null;
    progress = null;
    samples = [];
    log = [];
  }

  function etaMs() {
    if (activePhase === null && progress === 1) return 0;
    if (progress === null) return null;
    if (progress >= 1) return 0;

    const current = now();
    if (samples.length >= 2) {
      const first = samples[0];
      const last = samples[samples.length - 1];
      const deltaTime = last.time - first.time;
      const deltaProgress = last.progress - first.progress;
      if (deltaTime > 100 && deltaProgress > 0.001) {
        return Math.max(0, ((1 - last.progress) / deltaProgress) * deltaTime);
      }
    }

    if (phaseStartedAt !== null && current - phaseStartedAt > 500 && progress > 0.01) {
      return Math.max(0, ((current - phaseStartedAt) * (1 - progress)) / progress);
    }
    return null;
  }

  function snapshot() {
    const current = now();
    const completed = phases.filter((entry) => entry.status === "done").length;
    const active = activePhase ? phase(activePhase) : null;
    const activeProgress = active ? progress ?? 0 : 0;
    const phasesSnapshot = phases.map((entry) => ({
      ...entry,
      elapsedMs:
        entry.elapsedMs + (entry.segmentStartedAt !== null ? current - entry.segmentStartedAt : 0),
    }));
    return {
      phases: phasesSnapshot,
      activePhase,
      activeLabel: active?.label ?? "",
      activeMessage: active?.message ?? "",
      progress,
      progressPercent: formatPercent(progress),
      etaMs: etaMs(),
      etaLabel: activePhase ? formatEta(etaMs()) : null,
      elapsedMs: startedAt === null ? 0 : current - startedAt,
      elapsedLabel: startedAt === null ? "0s" : formatDuration(current - startedAt),
      phaseElapsedMs: active
        ? phasesSnapshot.find((entry) => entry.id === active.id)?.elapsedMs ?? 0
        : 0,
      overallProgress: phases.length ? (completed + activeProgress) / phases.length : 0,
      overallPercent: formatPercent(phases.length ? (completed + activeProgress) / phases.length : 0),
      log: log.map((entry) => ({
        ...entry,
        ageMs: current - entry.time,
      })),
    };
  }

  return { start, update, complete, fail, reset, snapshot, phases };
}

export function emptyCalibration() {
  return { models: {} };
}

export function readCalibration(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(CALIBRATION_KEY);
    if (!raw) return emptyCalibration();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.models !== "object") {
      return emptyCalibration();
    }
    return parsed;
  } catch {
    return emptyCalibration();
  }
}

export function writeCalibration(calibration, storage = globalThis.localStorage) {
  try {
    storage?.setItem(CALIBRATION_KEY, JSON.stringify(calibration));
  } catch {
    // Storage may be unavailable in private modes.
  }
}

export function recordCalibration({
  model,
  profile,
  loadMs = null,
  chars = null,
  records = null,
  generationMs = null,
  storage = globalThis.localStorage,
} = {}) {
  if (!model) return readCalibration(storage);
  const calibration = readCalibration(storage);
  const modelEntry = calibration.models[model] ?? {};
  const profileEntry = modelEntry[profile ?? "default"] ?? {};

  if (Number.isFinite(loadMs)) profileEntry.loadMs = Math.round(loadMs);
  if (Number.isFinite(chars) && Number.isFinite(generationMs) && generationMs > 0) {
    profileEntry.charsPerMs = chars / generationMs;
    profileEntry.samples = (profileEntry.samples ?? 0) + 1;
    if (Number.isFinite(records) && records > 0) {
      profileEntry.charsPerRecord = chars / records;
    }
  }

  modelEntry[profile ?? "default"] = profileEntry;
  calibration.models[model] = modelEntry;
  writeCalibration(calibration, storage);
  return calibration;
}

export function estimateCharsPerRecord({
  calibration = emptyCalibration(),
  model,
  profile,
  fallback = 36,
} = {}) {
  const entry = calibration.models?.[model]?.[profile ?? "default"];
  return Number.isFinite(entry?.charsPerRecord) && entry.charsPerRecord > 0
    ? entry.charsPerRecord
    : fallback;
}

export function estimateGenerationMs({
  calibration = emptyCalibration(),
  model,
  profile,
  expectedChars,
} = {}) {
  const entry = calibration.models?.[model]?.[profile ?? "default"];
  if (!entry || !Number.isFinite(entry.charsPerMs) || entry.charsPerMs <= 0) return null;
  if (!Number.isFinite(expectedChars) || expectedChars <= 0) return null;
  return expectedChars / entry.charsPerMs;
}

export function estimateModelLoadMs({
  calibration = emptyCalibration(),
  model,
  profile,
} = {}) {
  const entry = calibration.models?.[model]?.[profile ?? "default"];
  return Number.isFinite(entry?.loadMs) ? entry.loadMs : null;
}
