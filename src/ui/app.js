import { parseTextInput } from "../core/parse.js";
import { parseXlsxInput } from "../core/xlsx.js";
import { generateMockData } from "../core/pipeline.js";
import { outputFormats, defaultOutputFormat, exportDataset } from "../core/exporters.js";
import { comparableFields, llmFields, profileLabel } from "../core/profiles.js";
import { validateDataset } from "../core/validate.js";
import { cacheMatches, mergeDatasets, truncateDataset, reuseMode } from "../core/reuse.js";
import { hashString } from "../core/rng.js";
import { createWebLLMEngine, DEFAULT_MODEL, WEBLLM_VERSION } from "../llm/webllm.js";
import {
  createProgressTracker,
  estimateCharsPerRecord,
  estimateGenerationMs,
  estimateModelLoadMs,
  formatDuration,
  readCalibration,
  recordCalibration,
} from "./progress.js";
import {
  buildGeneratedPreview,
  buildMapModel,
  buildPreviewModel,
  formatCell,
} from "./preview.js";
import { destroyMap, renderMap } from "./map.js";

const $ = (id) => document.getElementById(id);

const elements = {
  themeToggle: $("themeToggle"),
  topModelPill: $("topModelPill"),
  stepper: $("stepper"),
  modelCardTitle: $("modelCardTitle"),
  modelCardDetail: $("modelCardDetail"),
  modelStatusDot: $("modelStatusDot"),
  modelLoadBtn: $("modelLoadBtn"),
  sideValidationBadge: $("sideValidationBadge"),
  sideValidationText: $("sideValidationText"),

  sourceBadge: $("sourceBadge"),
  dropzone: $("dropzone"),
  browseBtn: $("browseBtn"),
  fileInput: $("fileInput"),
  sourceKind: $("sourceKind"),
  sourceCount: $("sourceCount"),
  sourceGeometry: $("sourceGeometry"),
  sheetWrap: $("sheetWrap"),
  sheetSelect: $("sheetSelect"),
  sourceChips: $("sourceChips"),
  pasteDetails: $("pasteDetails"),
  sampleInput: $("sampleInput"),
  sourceTabs: $("sourceTabs"),
  sourceDataPanel: $("sourceDataPanel"),
  sourceSchemaPanel: $("sourceSchemaPanel"),
  sourceMapPanel: $("sourceMapPanel"),
  sourceRawPanel: $("sourceRawPanel"),
  sourcePreview: $("sourcePreview"),
  sourcePager: $("sourcePager"),
  sourceSchema: $("sourceSchema"),
  sourceMap: $("sourceMap"),
  sourceMapSummary: $("sourceMapSummary"),
  sourceBasemapToggle: $("sourceBasemapToggle"),
  sourceRaw: $("sourceRaw"),

  modelSelect: $("modelSelect"),
  rowCount: $("rowCount"),
  formatSelect: $("formatSelect"),
  estimateHint: $("estimateHint"),
  estimateDetail: $("estimateDetail"),
  optionProfileBadge: $("optionProfileBadge"),
  optionGeometryBadge: $("optionGeometryBadge"),

  progressPanel: $("progressPanel"),
  progressStatus: $("progressStatus"),
  phaseList: $("phaseList"),
  progressTitle: $("progressTitle"),
  progressPercent: $("progressPercent"),
  progressBar: $("progressBar"),
  progressFill: $("progressFill"),
  progressElapsed: $("progressElapsed"),
  progressEta: $("progressEta"),
  activityLog: $("activityLog"),

  reviewPanel: $("reviewPanel"),
  reviewBadge: $("reviewBadge"),
  reviewSummary: $("reviewSummary"),
  reviewTabs: $("reviewTabs"),
  reviewTablePanel: $("reviewTablePanel"),
  reviewMapPanel: $("reviewMapPanel"),
  reviewRawPanel: $("reviewRawPanel"),
  generatedRaw: $("generatedRaw"),
  originalPreview: $("originalPreview"),
  originalPager: $("originalPager"),
  originalCount: $("originalCount"),
  generatedPreview: $("generatedPreview"),
  generatedPager: $("generatedPager"),
  generatedCount: $("generatedCount"),
  originalMap: $("originalMap"),
  generatedMap: $("generatedMap"),
  originalMapCount: $("originalMapCount"),
  generatedMapCount: $("generatedMapCount"),
  reviewMapSummary: $("reviewMapSummary"),
  reviewBasemapToggle: $("reviewBasemapToggle"),
  validationList: $("validationList"),
  validationSummary: $("validationSummary"),
  copyBtn: $("copyBtn"),
  downloadBtn: $("downloadBtn"),
  regenerateBtn: $("regenerateBtn"),

  statusText: $("statusText"),
  actionDot: $("actionDot"),
  etaPill: $("etaPill"),
  generateBtn: $("generateBtn"),
  loadBtn: $("loadBtn"),
};

const tracker = createProgressTracker();

const state = {
  dataset: null,
  sourceText: "",
  filename: "",
  inputSource: "text",
  xlsxBuffer: null,
  sheets: [],
  sheetName: null,
  engine: null,
  model: null,
  diagnostics: {},
  lastResult: null,
  busy: false,
  activeStep: "source",
  sourceTab: "data",
  reviewTab: "table",
  sourcePage: 0,
  originalPage: 0,
  generatedPage: 0,
  pageSize: 10,
  progressVisible: false,
  ticker: null,
  generationChars: 0,
  generationStartedAt: null,
  sourceKey: null,
  generationCache: null,
  resetFormat: true,
  theme: readTheme(),
};

function readTheme() {
  try {
    return localStorage.getItem("mock-studio.theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function applyTheme(theme) {
  state.theme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = state.theme;
  try {
    localStorage.setItem("mock-studio.theme", state.theme);
  } catch {
    // Theme persistence is optional.
  }
  elements.themeToggle.innerHTML =
    state.theme === "dark"
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3 6.5 6.5 0 0 0 21 12.8Z"/></svg>';
  elements.themeToggle.title = state.theme === "dark" ? "Use light mode" : "Use dark mode";
}

function setStatus(text, kind = "info") {
  elements.statusText.textContent = text;
  elements.actionDot.className = "status-dot";
  if (kind === "busy") elements.actionDot.classList.add("busy");
  else if (kind === "ok") elements.actionDot.classList.add("ready");
  else if (kind === "error") elements.actionDot.classList.add("error");
}

function setBusy(busy) {
  state.busy = busy;
  elements.generateBtn.disabled = busy;
  elements.loadBtn.disabled = busy;
  elements.modelLoadBtn.disabled = busy;
  elements.fileInput.disabled = busy;
  elements.etaPill.textContent = busy ? "working" : state.lastResult ? "complete" : "ready";
  if (busy) startTicker();
  else stopTicker();
  renderStepper();
}

function startTicker() {
  if (state.ticker) return;
  state.ticker = setInterval(() => {
    if (!state.busy) return;
    renderProgress();
    elements.etaPill.textContent = tracker.snapshot().etaLabel ?? "working";
  }, 250);
}

function stopTicker() {
  if (!state.ticker) return;
  clearInterval(state.ticker);
  state.ticker = null;
}

function showProgress() {
  state.progressVisible = true;
  elements.progressPanel.classList.remove("hidden");
}

function hideProgress() {
  state.progressVisible = false;
  elements.progressPanel.classList.add("hidden");
}

function startPhase(id, message = "") {
  showProgress();
  tracker.start(id, { message });
  renderProgress();
}

function updatePhase(message, progress) {
  tracker.update({ progress, message });
  renderProgress();
}

function completePhase(id, message = "Complete") {
  tracker.complete(id, message);
  renderProgress();
}

function failPhase(id, message) {
  tracker.fail(id, message);
  renderProgress();
}

function completeIfNeeded(id, message) {
  const entry = tracker.snapshot().phases.find((phase) => phase.id === id);
  if (entry?.status !== "done") completePhase(id, message);
}

function renderStepper() {
  const summaries = {
    source: state.dataset
      ? `${profileLabel(state.dataset.profile)} · ${state.dataset.records.length} records`
      : "Choose or paste data",
    options: state.dataset
      ? `${elements.rowCount.value || 10} records · ${elements.formatSelect.value || "output"}`
      : "Model, count and output",
    generate: state.busy
      ? "Running and validating…"
      : state.lastResult
        ? "Complete"
        : "Run and validate",
    review: state.lastResult
      ? `${state.lastResult.report.ok ? "Passed" : "Needs attention"} · ${
          state.lastResult.cached
            ? "cached"
            : state.lastResult.reusedCount
              ? `reused ${state.lastResult.reusedCount}`
              : `${state.lastResult.dataset.records.length} rows`
        }`
      : "Compare and download",
  };

  $("stepSourceSummary").textContent = summaries.source;

  for (const step of elements.stepper.querySelectorAll(".step")) {
    const name = step.dataset.step;
    const complete =
      (name === "source" && Boolean(state.dataset)) ||
      (name === "options" && Boolean(state.dataset)) ||
      (name === "generate" && Boolean(state.lastResult)) ||
      (name === "review" && Boolean(state.lastResult));
    step.classList.toggle("active", state.activeStep === name);
    step.classList.toggle("complete", complete && state.activeStep !== name);
    step.querySelector(".step-state").textContent = complete ? "✓" : "";
    const small = step.querySelector("small");
    if (small) small.textContent = summaries[name];
  }
}

function setActiveStep(step) {
  state.activeStep = step;
  renderStepper();
}

function scrollToStep(step) {
  const target =
    step === "source"
      ? $("sourcePanel")
      : step === "options"
        ? $("optionsPanel")
        : step === "generate"
          ? state.progressVisible
            ? elements.progressPanel
            : $("optionsPanel")
          : state.lastResult
            ? elements.reviewPanel
            : $("optionsPanel");
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function setModelUI(status) {
  const model = state.model ?? elements.modelSelect.value;
  const short = model.replace("-Instruct-q4f16_1-MLC", "").replace("-q4f16_1-MLC", "");
  elements.topModelPill.textContent =
    status === "ready"
      ? `Model ready · ${short}`
      : status === "loading"
        ? `Loading ${short}…`
        : status === "error"
          ? "Model unavailable"
          : "Model not loaded";

  elements.modelStatusDot.className = "status-dot";
  elements.modelCardTitle.textContent =
    status === "ready" ? short : status === "loading" ? "Loading model…" : "Not loaded";
  elements.modelCardDetail.textContent =
    status === "ready"
      ? `Cached locally · ${state.diagnostics.loadMs ? `${formatDuration(state.diagnostics.loadMs)} load` : "ready"}`
      : status === "loading"
        ? "Downloading or restoring model weights. This only happens once."
        : "The model downloads once, then loads from browser cache.";
  if (status === "ready") elements.modelStatusDot.classList.add("ready");
  if (status === "loading") elements.modelStatusDot.classList.add("busy");
  if (status === "error") elements.modelStatusDot.classList.add("error");
  elements.modelLoadBtn.textContent = status === "ready" ? "Reload model" : status === "loading" ? "Loading…" : "Load model";
}

function datasetPreviewOrder() {
  return comparableFields(state.dataset).map((field) => field.name);
}

function renderSource() {
  const dataset = state.dataset;
  if (!dataset) {
    elements.sourceBadge.textContent = "Nothing loaded";
    elements.sourceBadge.className = "badge";
    elements.sourceKind.textContent = "—";
    elements.sourceCount.textContent = "—";
    elements.sourceGeometry.textContent = "—";
    elements.sourceChips.replaceChildren();
    elements.sourcePreview.replaceChildren(emptyState("Load a sample to preview it here."));
    elements.sourceSchema.replaceChildren(emptyState("Load a sample to inspect its schema."));
    elements.sourceMapSummary.textContent = "No map yet.";
    elements.sourceRaw.textContent = "";
    elements.optionProfileBadge.textContent = "Auto-detect";
    renderStepper();
    updateEstimate();
    return;
  }

  const geometry = dataset.kind === "geojson"
    ? dataset.geometry?.types
      ? Object.entries(dataset.geometry.types).map(([type, count]) => `${type} (${count})`).join(", ")
      : "No geometry"
    : dataset.geoColumns?.length
      ? "Point columns available"
      : "Table only";

  elements.sourceBadge.textContent = profileLabel(dataset.profile);
  elements.sourceBadge.className = "badge ok";
  elements.sourceKind.textContent =
    dataset.kind === "geojson" ? "GeoJSON" : String(dataset.format || "table").toUpperCase();
  elements.sourceCount.textContent = String(dataset.records.length);
  elements.sourceGeometry.textContent = geometry;

  const chips = [
    chip(`${dataset.fields.length} fields`),
    chip(`${dataset.records.length} source records`),
  ];
  if (dataset.geoColumns?.length) chips.push(chip("Point GeoJSON available", "geo"));
  if (dataset.kind === "geojson" && dataset.geometry?.nullRatio > 0) {
    chips.push(chip(`${Math.round(dataset.geometry.nullRatio * 100)}% null geometry`, "warn"));
  }
  if (dataset.profile === "comapeo") chips.push(chip("$comapeo metadata ignored", "warn"));
  elements.sourceChips.replaceChildren(...chips);

  elements.optionProfileBadge.textContent = profileLabel(dataset.profile);
  elements.optionGeometryBadge.textContent = geometry;

  const formats = outputFormats(dataset);
  const currentFormat = elements.formatSelect.value;
  elements.formatSelect.replaceChildren(
    ...formats.map((format) => {
      const option = document.createElement("option");
      option.value = format.value;
      option.textContent = format.label;
      return option;
    }),
  );
  elements.formatSelect.value = state.resetFormat
    ? defaultOutputFormat(dataset)
    : formats.some((format) => format.value === currentFormat)
      ? currentFormat
      : defaultOutputFormat(dataset);
  state.resetFormat = false;

  if (elements.sheetWrap && state.sheets.length > 1) elements.sheetWrap.classList.remove("hidden");
  else elements.sheetWrap.classList.add("hidden");
  if (state.sheets.length > 0) {
    elements.sheetSelect.replaceChildren(
      ...state.sheets.map((sheet) => {
        const option = document.createElement("option");
        option.value = sheet.name;
        option.textContent = sheet.name;
        option.selected = sheet.name === state.sheetName;
        return option;
      }),
    );
  }

  renderSourcePreview();
  renderStepper();
  updateEstimate();
}

function chip(text, kind = "") {
  const span = document.createElement("span");
  span.className = `chip ${kind}`.trim();
  span.textContent = text;
  return span;
}

function emptyState(text) {
  const p = document.createElement("p");
  p.className = "empty-state";
  p.textContent = text;
  return p;
}

function renderSourcePreview() {
  const dataset = state.dataset;
  if (!dataset) return;

  elements.sourceDataPanel.classList.toggle("hidden", state.sourceTab !== "data");
  elements.sourceSchemaPanel.classList.toggle("hidden", state.sourceTab !== "schema");
  elements.sourceMapPanel.classList.toggle("hidden", state.sourceTab !== "map");
  elements.sourceRawPanel.classList.toggle("hidden", state.sourceTab !== "raw");

  if (state.sourceTab === "data") {
    const model = buildPreviewModel(dataset, {
      page: state.sourcePage,
      pageSize: state.pageSize,
    });
    renderTable(elements.sourcePreview, model, {
      onPage: (page) => {
        state.sourcePage = page;
        renderSourcePreview();
      },
      pager: elements.sourcePager,
    });
  } else if (state.sourceTab === "schema") {
    renderSchema(elements.sourceSchema, dataset);
  } else if (state.sourceTab === "raw") {
    elements.sourceRaw.textContent =
      state.inputSource === "xlsx"
        ? JSON.stringify(dataset.records.slice(0, 50), null, 2)
        : state.sourceText || JSON.stringify(dataset.records.slice(0, 50), null, 2);
  } else if (state.sourceTab === "map") {
    renderSourceMap();
  }
}

function cellClass(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "";
}

function renderTable(container, model, { generated = false, onPage, pager } = {}) {
  container.classList.toggle("generated", generated);
  container.replaceChildren();

  if (model.rows.length === 0) {
    container.append(emptyState("No rows to preview."));
    if (pager) pager.replaceChildren();
    return;
  }

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  const numberTh = document.createElement("th");
  numberTh.textContent = "#";
  numberTh.className = "row-number";
  headRow.append(numberTh);
  for (const column of model.columns) {
    const th = document.createElement("th");
    th.textContent = column.name;
    th.title = `${column.name} · ${column.type}`;
    headRow.append(th);
  }
  thead.append(headRow);
  table.append(thead);

  const tbody = document.createElement("tbody");
  for (const row of model.rows) {
    const tr = document.createElement("tr");
    const numberTd = document.createElement("td");
    numberTd.className = "row-number";
    numberTd.textContent = String(row.number);
    tr.append(numberTd);
    for (const column of model.columns) {
      const td = document.createElement("td");
      const raw = row.raw?.[column.name];
      td.className = cellClass(raw);
      td.textContent = formatCell(row.raw?.[column.name]);
      td.title = td.textContent;
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(tbody);
  container.append(table);

  if (pager) renderPager(pager, model, onPage);
}

function renderPager(container, model, onPage) {
  container.replaceChildren();
  const label = document.createElement("span");
  label.textContent = model.total
    ? `Showing ${model.start}–${model.end} of ${model.total}`
    : "No rows";
  container.append(label);

  const actions = document.createElement("div");
  actions.className = "pager-actions";

  const size = document.createElement("select");
  size.setAttribute("aria-label", "Rows per page");
  for (const value of [10, 25, 50]) {
    const option = document.createElement("option");
    option.value = String(value);
    option.textContent = `${value} / page`;
    option.selected = model.pageSize === value;
    size.append(option);
  }
  size.addEventListener("change", () => {
    state.pageSize = Number(size.value);
    state.sourcePage = 0;
    state.originalPage = 0;
    state.generatedPage = 0;
    renderSourcePreview();
    if (state.lastResult) renderReview();
  });
  actions.append(size);

  const previous = document.createElement("button");
  previous.textContent = "←";
  previous.title = "Previous page";
  previous.disabled = model.page === 0;
  previous.addEventListener("click", () => onPage?.(model.page - 1));
  actions.append(previous);

  const next = document.createElement("button");
  next.textContent = "→";
  next.title = "Next page";
  next.disabled = model.page >= model.pageCount - 1;
  next.addEventListener("click", () => onPage?.(model.page + 1));
  actions.append(next);
  container.append(actions);
}

function renderSchema(container, dataset) {
  const model = buildPreviewModel(dataset, { pageSize: 1 });
  container.replaceChildren();
  const table = document.createElement("table");
  table.className = "schema-table";
  const thead = document.createElement("thead");
  const head = document.createElement("tr");
  for (const label of ["Field", "Type", "Nullable", "Unique", "Details", "Examples"]) {
    const th = document.createElement("th");
    th.textContent = label;
    head.append(th);
  }
  thead.append(head);
  table.append(thead);

  const body = document.createElement("tbody");
  for (const column of model.columns) {
    const tr = document.createElement("tr");
    const values = [
      column.name,
      column.type,
      column.nullable ? "yes" : "no",
      column.unique ? "yes" : "no",
      column.enumValues?.length
        ? `Categories: ${column.enumValues.slice(0, 8).join(", ")}`
        : column.format
          ? `Format: ${column.format}`
          : Number.isFinite(column.min)
            ? `Range: ${column.min} – ${column.max}`
            : "—",
      column.examples.map((value) => formatCell(value)).join(" · ") || "—",
    ];
    for (const value of values) {
      const td = document.createElement("td");
      td.textContent = value;
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body);
  container.append(table);
}

async function renderSourceMap() {
  const dataset = state.dataset;
  if (!dataset) return;
  const model = buildMapModel(dataset);
  elements.sourceMapSummary.textContent = model.empty
    ? "No mappable geometry in this sample."
    : `${model.featureCount} feature(s) · ${model.bounds ? "bounds fitted" : "no bounds"}`;

  if (model.empty) {
    destroyMap(elements.sourceMap);
    elements.sourceMap.replaceChildren(emptyState("No mappable geometry. Table preview is still available."));
    return;
  }

  try {
    await renderMap(elements.sourceMap, model, {
      basemap: elements.sourceBasemapToggle.checked,
    });
  } catch (error) {
    elements.sourceMap.replaceChildren(emptyState(`Map unavailable: ${error.message}`));
  }
}

function renderReview() {
  const result = state.lastResult;
  if (!result) {
    elements.reviewPanel.classList.add("hidden");
    return;
  }

  elements.reviewPanel.classList.remove("hidden");
  elements.reviewBadge.textContent = result.report.ok ? "Passed" : "Needs attention";
  elements.reviewBadge.className = `badge ${result.report.ok ? "ok" : "fail"}`;

  const summaryChips = [
    chip(profileLabel(result.dataset.profile)),
    chip(`${result.dataset.records.length} records`),
    chip(result.format.toUpperCase()),
    result.cached
      ? chip("cached result", "geo")
      : result.reusedCount
        ? chip(`reused ${result.reusedCount}`, "geo")
        : chip("fresh run"),
    chip(result.modelValues ? `${result.modelValues} model values` : "local schema"),
    chip(result.repairRounds ? `${result.repairRounds} repair round(s)` : "no repair"),
    result.localRepair ? chip("local fallback used", "warn") : chip("validated", "geo"),
    result.dataset.spatialTransform
      ? chip(`relocated ${result.dataset.spatialTransform.distance.toFixed(2)}°`, "geo")
      : null,
  ].filter(Boolean);
  elements.reviewSummary.replaceChildren(...summaryChips);

  elements.reviewTablePanel.classList.toggle("hidden", state.reviewTab !== "table");
  elements.reviewMapPanel.classList.toggle("hidden", state.reviewTab !== "map");
  elements.reviewRawPanel.classList.toggle("hidden", state.reviewTab !== "raw");

  if (state.reviewTab === "table") {
    const original = buildPreviewModel(state.dataset, {
      page: state.originalPage,
      pageSize: state.pageSize,
    });
    const generated = buildGeneratedPreview(state.dataset, result.dataset, {
      page: state.generatedPage,
      pageSize: state.pageSize,
    });

    elements.originalCount.textContent = `${original.total} source records`;
    elements.generatedCount.textContent = `${generated.total} generated records`;
    renderTable(elements.originalPreview, original, {
      onPage: (page) => {
        state.originalPage = page;
        renderReview();
      },
      pager: elements.originalPager,
    });
    renderTable(elements.generatedPreview, generated, {
      generated: true,
      onPage: (page) => {
        state.generatedPage = page;
        renderReview();
      },
      pager: elements.generatedPager,
    });
  } else if (state.reviewTab === "map") {
    renderReviewMaps();
  } else {
    elements.generatedRaw.textContent = result.output;
  }

  renderValidation(result.report);
}

async function renderReviewMaps() {
  const result = state.lastResult;
  if (!result) return;
  const original = buildMapModel(state.dataset);
  const generated = buildMapModel(result.dataset);
  const relocated = Boolean(result.dataset.spatialTransform);
  const sharedBounds = original.bounds ?? generated.bounds;

  elements.originalMapCount.textContent = original.empty ? "no features" : `${original.featureCount} features`;
  elements.generatedMapCount.textContent = generated.empty ? "no features" : `${generated.featureCount} features`;
  elements.reviewMapSummary.textContent =
    original.empty && generated.empty
      ? "No mappable geometry in this dataset."
      : relocated
        ? `Maps fit each dataset independently. The generated cluster was relocated by ${result.dataset.spatialTransform.distance.toFixed(2)}°.`
        : "Both maps use the same bounds for comparison.";

  const renderPane = async (container, model, bounds) => {
    if (model.empty) {
      destroyMap(container);
      container.replaceChildren(emptyState("No mappable geometry."));
      return;
    }
    try {
      await renderMap(container, model, {
        bounds,
        basemap: elements.reviewBasemapToggle.checked,
      });
    } catch (error) {
      container.replaceChildren(emptyState(`Map unavailable: ${error.message}`));
    }
  };

  await renderPane(elements.originalMap, original, original.bounds ?? sharedBounds);
  await renderPane(elements.generatedMap, generated, generated.bounds ?? sharedBounds);
}

function resetValidationUI() {
  elements.sideValidationBadge.textContent = "Not run";
  elements.sideValidationBadge.className = "badge";
  elements.sideValidationText.textContent =
    "Generated data is compared with the source before it is shown.";
  elements.validationList.replaceChildren();
  elements.validationSummary.textContent = "";
}

function renderValidation(report) {
  elements.sideValidationBadge.textContent = report.ok ? "Passed" : "Needs attention";
  elements.sideValidationBadge.className = `badge ${report.ok ? "ok" : "fail"}`;
  elements.sideValidationText.textContent = report.ok
    ? `${report.checks.length} checks passed against the original sample.`
    : `${report.errors.length} issue(s) found. Review the details before downloading.`;

  elements.validationSummary.textContent = `${report.checks.length} checks · ${report.errors.length} issue(s)`;
  const checks = report.errors.length
    ? [...report.errors, ...report.checks.filter((check) => check.ok)]
    : report.checks;
  elements.validationList.replaceChildren(
    ...checks.slice(0, 24).map((check) => {
      const li = document.createElement("li");
      const mark = document.createElement("span");
      mark.className = `mark ${check.ok ? "ok" : "fail"}`;
      mark.textContent = check.ok ? "✓" : "✕";
      const text = document.createElement("span");
      text.textContent = check.message;
      li.append(mark, text);
      return li;
    }),
  );
}

function renderProgress() {
  if (!state.progressVisible) return;
  const snapshot = tracker.snapshot();
  const active = snapshot.activePhase;
  const status =
    snapshot.phases.some((phase) => phase.status === "error")
      ? "Needs attention"
      : active
        ? "Working"
        : snapshot.phases.every((phase) => phase.status === "done")
          ? "Complete"
          : "Ready";
  elements.progressStatus.textContent = status;
  elements.progressStatus.className = `badge ${
    status === "Needs attention" ? "fail" : active ? "working" : "ok"
  }`;

  elements.phaseList.replaceChildren(
    ...snapshot.phases.map((phase) => {
      const item = document.createElement("div");
      item.className = `phase ${phase.status}`;
      const icon = document.createElement("span");
      icon.className = "phase-icon";
      icon.textContent = phase.status === "done" ? "✓" : phase.status === "error" ? "✕" : phase.status === "active" ? "●" : "·";
      const label = document.createElement("span");
      label.textContent = phase.label;
      const stateLabel = document.createElement("span");
      stateLabel.className = "phase-status";
      stateLabel.textContent =
        phase.status === "done" ? "done" : phase.status === "error" ? "failed" : phase.status === "active" ? "active" : "";
      item.append(icon, label, stateLabel);
      return item;
    }),
  );

  const phase = snapshot.phases.find((entry) => entry.id === active);
  const allDone = snapshot.phases.every((entry) => entry.status === "done");
  const displayProgress = active
    ? snapshot.progress
    : allDone
      ? 1
      : snapshot.overallProgress;
  elements.progressTitle.textContent = active
    ? snapshot.activeMessage || phase?.label || "Working"
    : allDone
      ? "Complete"
      : "Ready";
  elements.progressPercent.textContent =
    active && (snapshot.progress === null || snapshot.progress === undefined)
      ? "Working"
      : snapshot.progress === null || snapshot.progress === undefined
        ? snapshot.overallPercent
        : snapshot.progressPercent;
  elements.progressFill.style.width =
    displayProgress === null || displayProgress === undefined
      ? ""
      : `${Math.round(displayProgress * 100)}%`;
  elements.progressBar.classList.toggle(
    "indeterminate",
    Boolean(active) && (snapshot.progress === null || snapshot.progress === undefined),
  );
  elements.progressBar.setAttribute(
    "aria-valuenow",
    displayProgress === null || displayProgress === undefined ? "0" : String(Math.round(displayProgress * 100)),
  );
  elements.progressElapsed.textContent = `${snapshot.elapsedLabel} elapsed`;
  elements.progressEta.textContent = active ? snapshot.etaLabel ?? "calculating…" : allDone ? "done" : "waiting";
  elements.activityLog.replaceChildren(
    ...snapshot.log.slice(-7).map((entry) => {
      const li = document.createElement("li");
      const time = document.createElement("time");
      time.textContent = formatDuration(entry.ageMs);
      const message = document.createElement("span");
      message.textContent = entry.message;
      li.append(time, message);
      return li;
    }),
  );
}

function updateEstimate() {
  const dataset = state.dataset;
  if (!dataset) {
    elements.estimateHint.textContent = "calculating…";
    elements.estimateDetail.textContent = "Load a sample to estimate generation time.";
    return;
  }

  const count = Number(elements.rowCount.value) || 10;
  const model = elements.modelSelect.value || DEFAULT_MODEL;
  const profile = dataset.profile;
  const llmCount = llmFields(dataset).length;
  const calibration = readCalibration();
  const cache = state.generationCache;
  const canReuse = cacheMatches(cache, {
    sourceKey: state.sourceKey,
    model,
    profile,
  });
  const cachedCount = cache?.dataset?.records.length ?? 0;
  let generationCount = count;
  let reusePrefix = "";

  if (canReuse) {
    const mode = reuseMode(cache, count);
    if (mode === "exact" || mode === "truncate") {
      elements.estimateHint.textContent = "instant";
      elements.estimateDetail.textContent =
        mode === "exact"
          ? `Reuse all ${cachedCount} cached records. Use Regenerate for fresh values.`
          : `Reuse the first ${count} of ${cachedCount} cached records.`;
      return;
    }
    if (mode === "delta") {
      generationCount = count - cachedCount;
      reusePrefix = `Reuse ${cachedCount} · `;
    }
  }

  const charsPerRecord = estimateCharsPerRecord({
    calibration,
    model,
    profile,
    fallback: Math.max(1, llmCount) * 36,
  });
  const estimatedChars = Math.max(400, generationCount * charsPerRecord);
  const generation = estimateGenerationMs({
    calibration,
    model,
    profile,
    expectedChars: estimatedChars,
  });
  const modelReady = state.engine && state.model === model;
  const modelLoad = modelReady
    ? 0
    : estimateModelLoadMs({ calibration, model, profile });

  if (llmCount === 0) {
    elements.estimateHint.textContent = canReuse ? "instant / local" : "fast (local)";
    elements.estimateDetail.textContent = "No textual fields need the model; structure is generated locally.";
    return;
  }

  if (generation === null) {
    elements.estimateHint.textContent = modelReady
      ? "calculating…"
      : modelLoad !== null
        ? `~${formatDuration(modelLoad)} model`
        : "calculating…";
    elements.estimateDetail.textContent = canReuse
      ? `${reusePrefix}generation speed is calibrated after the first run.`
      : modelReady
        ? "Generation speed is calibrated after the first run."
        : "The first run downloads the model and calibrates generation speed.";
    return;
  }

  const total = generation + (modelLoad ?? 0);
  elements.estimateHint.textContent = total < 1000 ? "<1s" : `~${formatDuration(total)}`;
  elements.estimateDetail.textContent = modelReady
    ? `${reusePrefix}generation ~${formatDuration(generation)} · model cached`
    : modelLoad !== null
      ? `${reusePrefix}model ~${formatDuration(modelLoad)} + generation ~${formatDuration(generation)}`
      : `${reusePrefix}generation ~${formatDuration(generation)} + model load on first run`;
}

async function loadModel() {
  const model = elements.modelSelect.value || DEFAULT_MODEL;
  if (state.engine && state.model === model) {
    setModelUI("ready");
    setStatus("Model is already loaded. New generations will reuse it.", "ok");
    return state.engine;
  }

  setModelUI("loading");
  elements.topModelPill.textContent = `Loading ${model}…`;
  setActiveStep("generate");
  startPhase("model", "Loading model weights");
  elements.progressPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  setStatus("Loading the local model. The first run downloads model weights once.", "busy");

  try {
    const engine = await createWebLLMEngine({
      model,
      onProgress: (report) => {
        const text = typeof report === "string" ? report : report?.text ?? "Loading model…";
        const progress =
          typeof report?.progress === "number" && Number.isFinite(report.progress)
            ? report.progress
            : null;
        updatePhase(text, progress);
        setStatus(text, "busy");
      },
    });

    state.engine = engine;
    state.model = model;
    const cached = await engine.isCached();
    state.diagnostics = {
      model,
      webllmVersion: WEBLLM_VERSION,
      cachedBeforeLoad: engine.cachedBefore,
      modelCached: cached,
      loadMs: Math.round(engine.loadMs),
      grammarFallbacks: engine.stats.grammarFallbacks,
    };

    completePhase("model", cached ? "Loaded from cache" : "Downloaded and cached");
    setModelUI("ready");
    setStatus(`Model ready${cached ? " from cache" : ""} in ${formatDuration(engine.loadMs)}.`, "ok");
    recordCalibration({
      model,
      profile: state.dataset?.profile ?? "default",
      loadMs: engine.loadMs,
    });
    updateEstimate();
    return engine;
  } catch (error) {
    failPhase("model", error.message);
    setModelUI("error");
    setStatus(`Model unavailable: ${error.message}`, "error");
    throw error;
  }
}

function hashBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  let hash = 2166136261;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function xlsxSourceKey(buffer, filename, sheetName) {
  return `xlsx:${filename}:${sheetName}:${hashBuffer(buffer)}`;
}

async function parseCurrentText() {
  const text = elements.sampleInput.value.trim();
  if (!text) throw new Error("Paste a sample or upload a file first.");
  const key = `text:${state.filename}:${hashString(text)}`;

  if (
    state.dataset &&
    state.inputSource === "text" &&
    state.sourceKey === key &&
    state.sourceText === text
  ) {
    return state.dataset;
  }

  const changed = state.sourceKey !== key || text !== state.sourceText;
  const dataset = parseTextInput(text, { filename: state.filename });
  state.dataset = dataset;
  state.sourceText = text;
  state.inputSource = "text";
  state.xlsxBuffer = null;
  state.sheets = [];
  state.sheetName = null;
  state.sourceKey = key;
  if (changed) {
    state.sourcePage = 0;
    state.originalPage = 0;
    state.generatedPage = 0;
    state.resetFormat = true;
    state.generationCache = null;
  }
  return dataset;
}

function setSample(text, filename = "") {
  state.filename = filename;
  elements.sampleInput.value = text;
  try {
    const dataset = parseCurrentText();
    state.lastResult = null;
    elements.reviewPanel.classList.add("hidden");
    hideProgress();
    resetValidationUI();
    state.activeStep = "source";
    renderSource();
    setStatus(`Loaded ${profileLabel(dataset.profile)} sample.`, "ok");
    return dataset;
  } catch (error) {
    state.dataset = null;
    renderSource();
    setStatus(`Could not parse the sample: ${error.message}`, "error");
    throw error;
  }
}

async function setXlsxBuffer(buffer, filename = "") {
  state.filename = filename;
  state.inputSource = "xlsx";
  state.xlsxBuffer = buffer;
  elements.sampleInput.value = "";
  const parsed = await parseXlsxInput(buffer, { filename });
  state.sheets = parsed.sheets;
  state.sheetName = parsed.sheetName;
  state.dataset = parsed.dataset;
  state.sourceText = "";
  state.sourceKey = xlsxSourceKey(buffer, filename, parsed.sheetName);
  state.lastResult = null;
  state.sourcePage = 0;
  state.originalPage = 0;
  state.generatedPage = 0;
  state.resetFormat = true;
  state.generationCache = null;
  elements.reviewPanel.classList.add("hidden");
  hideProgress();
  resetValidationUI();
  state.activeStep = "source";
  renderSource();
  setStatus(`Loaded ${parsed.sheets.length} sheet(s) from ${filename || "workbook"}.`, "ok");
  return parsed.dataset;
}

async function selectSheet(sheetName) {
  if (!state.xlsxBuffer) return;
  const parsed = await parseXlsxInput(state.xlsxBuffer, {
    filename: state.filename,
    sheetName,
  });
  state.dataset = parsed.dataset;
  state.sheetName = parsed.sheetName;
  state.sourceKey = xlsxSourceKey(state.xlsxBuffer, state.filename, parsed.sheetName);
  state.lastResult = null;
  state.originalPage = 0;
  state.generatedPage = 0;
  state.resetFormat = true;
  state.generationCache = null;
  elements.reviewPanel.classList.add("hidden");
  resetValidationUI();
  renderSource();
  setStatus(`Loaded sheet "${parsed.sheetName}".`, "ok");
}

async function readFile(file) {
  if (!file) return;
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const buffer = await file.arrayBuffer();
    await setXlsxBuffer(buffer, file.name);
  } else {
    const text = await file.text();
    setSample(text, file.name);
  }
}

function expectedGenerationChars(count) {
  const llmCount = llmFields(state.dataset).length;
  const calibration = readCalibration();
  const charsPerRecord = estimateCharsPerRecord({
    calibration,
    model: elements.modelSelect.value || DEFAULT_MODEL,
    profile: state.dataset.profile,
    fallback: Math.max(1, llmCount) * 36,
  });
  return Math.max(400, count * charsPerRecord);
}

function makeBatchCallbacks(expectedChars) {
  return {
    onPhase: ({ phase, message }) => {
      if (phase === "generate") {
        if (tracker.snapshot().activePhase !== "generate") startPhase("generate", message);
        else updatePhase(message);
        setStatus("Generating records with the local model.", "busy");
      } else if (phase === "normalize") {
        updatePhase(message);
      } else if (phase === "validate") {
        completePhase("generate", "Records received");
        if (tracker.snapshot().activePhase !== "validate") startPhase("validate", message);
        else updatePhase(message);
        setStatus("Validating generated data against the sample.", "busy");
      } else if (phase === "repair") {
        updatePhase(message);
        setStatus("Repairing the generated output.", "busy");
      } else if (phase === "export") {
        completePhase("validate", "Validation complete");
        startPhase("export", message);
        setStatus("Preparing the output file.", "busy");
      }
    },
    onToken: ({ chars }) => {
      if (tracker.snapshot().activePhase !== "generate") return;
      state.generationChars = Math.max(state.generationChars, chars);
      updatePhase(`${chars} characters`, Math.min(0.97, chars / expectedChars));
    },
  };
}

async function generateBatch({ count, existingRows = [], expectedChars, spatialTransform = undefined }) {
  return generateMockData({
    dataset: state.dataset,
    count,
    format: elements.formatSelect.value || defaultOutputFormat(state.dataset),
    engine: state.engine,
    seed: (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0,
    useJsonSchema: false,
    existingRows,
    spatialTransform,
    ...makeBatchCallbacks(expectedChars),
  });
}

function summarizeResult(result, extras = {}) {
  const spatialTransform = result.dataset.spatialTransform ?? result.dataset.geometry?.spatialTransform;
  return {
    ok: result.report.ok,
    errors: result.report.errors.map((error) => error.message),
    checks: result.report.checks.map((check) => ({ ok: check.ok, message: check.message })),
    output: result.output,
    format: result.format,
    profile: result.dataset.profile,
    kind: result.dataset.kind,
    records: result.dataset.records.length,
    llmCalls: result.llmCalls ?? 0,
    modelValues: result.modelValues ?? 0,
    grammarFallback: result.grammarFallback ?? false,
    repairRounds: result.repairRounds ?? 0,
    localRepair: result.localRepair ?? false,
    llmError: result.llmError ?? null,
    generationMs: result.generationMs ?? 0,
    chars: result.chars ?? state.generationChars,
    cached: Boolean(result.cached),
    reusedCount: result.reusedCount ?? 0,
    relocated: Boolean(spatialTransform),
    relocationDistance: spatialTransform?.distance ?? 0,
    ...extras,
  };
}

function finishCachedResult(cache, count, format) {
  const mode = reuseMode(cache, count);
  let dataset;
  let report;

  if (mode === "exact") {
    dataset = cache.dataset;
    report = cache.report ?? cache.result?.report;
  } else if (mode === "truncate") {
    dataset = truncateDataset(cache.dataset, count);
    report = validateDataset(state.dataset, dataset, { expectedCount: count });
  } else {
    return null;
  }

  if (!report.ok) return null;

  const result = {
    ...cache.result,
    dataset,
    report,
    output: exportDataset(dataset, format),
    format,
    cached: true,
    reusedCount: dataset.records.length,
    llmCalls: 0,
    generationMs: 0,
    chars: 0,
  };

  state.lastResult = result;
  state.activeStep = "review";
  hideProgress();
  renderReview();
  renderStepper();
  elements.reviewPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  elements.etaPill.textContent = "cached";
  setStatus(
    mode === "exact"
      ? `Reused cached result: ${dataset.records.length} records. Use Regenerate for fresh values.`
      : `Reused ${dataset.records.length} of ${cache.dataset.records.length} cached records.`,
    "ok",
  );
  updateEstimate();
  return summarizeResult(result);
}

async function runGeneration({ force = false } = {}) {
  if (state.busy) return null;

  try {
    if (state.inputSource === "xlsx" && state.xlsxBuffer) {
      if (!state.dataset) {
        const parsed = await parseXlsxInput(state.xlsxBuffer, {
          filename: state.filename,
          sheetName: state.sheetName,
        });
        state.dataset = parsed.dataset;
      }
    } else {
      await parseCurrentText();
    }
    renderSource();

    const count = Number(elements.rowCount.value) || 10;
    const format = elements.formatSelect.value || defaultOutputFormat(state.dataset);
    const selectedModel = elements.modelSelect.value || DEFAULT_MODEL;
    const cache = state.generationCache;
    const canReuse =
      !force &&
      cacheMatches(cache, {
        sourceKey: state.sourceKey,
        model: selectedModel,
        profile: state.dataset.profile,
      });

    if (canReuse) {
      const reused = finishCachedResult(cache, count, format);
      if (reused) return reused;
    }

    const reuseBase =
      canReuse && cache && count > cache.dataset.records.length ? cache : null;
    const batchCount = reuseBase ? count - reuseBase.dataset.records.length : count;

    tracker.reset();
    state.progressVisible = true;
    elements.progressPanel.classList.remove("hidden");
    elements.progressPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    state.lastResult = null;
    elements.reviewPanel.classList.add("hidden");
    resetValidationUI();
    state.activeStep = "generate";
    setBusy(true);
    setStatus("Preparing the sample and schema.", "busy");

    startPhase("parse", "Reading the sample");
    completePhase("parse", "Sample parsed");
    startPhase("schema", "Inferring field types");
    completePhase("schema", `${state.dataset.fields.length} fields inferred`);

    let engine = state.engine;
    if (!engine || state.model !== elements.modelSelect.value) {
      try {
        engine = await loadModel();
      } catch {
        engine = null;
        completePhase("model", "Skipped — local fallback");
      }
    } else {
      completePhase("model", "Loaded from cache");
    }

    if (!engine) {
      setStatus("Model unavailable. Generating with the local schema engine.", "error");
    }

    startPhase(
      "generate",
      reuseBase ? `Generating ${batchCount} new records` : "Generating records",
    );
    state.generationChars = 0;
    state.generationStartedAt = performance.now();

    let batch = await generateBatch({
      count: batchCount,
      existingRows: reuseBase ? reuseBase.dataset.records : [],
      expectedChars: expectedGenerationChars(batchCount),
      spatialTransform: reuseBase?.dataset.spatialTransform,
    });
    let reusedCount = 0;
    let result = batch;

    if (reuseBase) {
      const mergedDataset = mergeDatasets(reuseBase.dataset, batch.dataset);
      const mergedReport = validateDataset(state.dataset, mergedDataset, {
        expectedCount: count,
      });

      if (mergedReport.ok) {
        reusedCount = reuseBase.dataset.records.length;
        result = {
          ...batch,
          dataset: mergedDataset,
          report: mergedReport,
          output: exportDataset(mergedDataset, format),
          format,
          reusedCount,
        };
        completeIfNeeded("generate", "Delta received");
        completeIfNeeded("validate", "Merged output passed");
        completeIfNeeded("export", "Ready");
      } else {
        startPhase("generate", "Merged validation failed; rebuilding all records");
        state.generationChars = 0;
        state.generationStartedAt = performance.now();
        batch = await generateBatch({
          count,
          existingRows: [],
          expectedChars: expectedGenerationChars(count),
        });
        result = batch;
        reusedCount = 0;
      }
    }

    const generationMs = performance.now() - state.generationStartedAt;
    result = {
      ...result,
      dataset: result.dataset,
      output: exportDataset(result.dataset, format),
      format,
      generationMs,
      reusedCount,
      cached: false,
    };

    state.lastResult = result;
    completeIfNeeded("generate", "Records received");
    completeIfNeeded("validate", result.report.ok ? "Passed" : "Issues reported");
    completeIfNeeded("export", "Ready");
    state.activeStep = "review";
    state.generationCache = result.report.ok
      ? {
          sourceKey: state.sourceKey,
          model: engine ? selectedModel : "local",
          profile: state.dataset.profile,
          dataset: result.dataset,
          result,
        }
      : null;

    recordCalibration({
      model: engine ? state.model : "local",
      profile: state.dataset.profile,
      chars: state.generationChars || result.output.length,
      records: Math.max(1, result.dataset.records.length - reusedCount),
      generationMs,
    });

    renderSource();
    renderReview();
    renderStepper();
    elements.reviewPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    setStatus(
      result.report.ok
        ? reusedCount
          ? `Reused ${reusedCount} records and generated ${result.dataset.records.length - reusedCount} new records in ${formatDuration(generationMs)}.`
          : `Done. ${result.dataset.records.length} records generated and validated in ${formatDuration(generationMs)}${engine ? "" : " using the local schema fallback"}.`
        : `Generated data has ${result.report.errors.length} validation issue(s).`,
      result.report.ok ? "ok" : "error",
    );

    return summarizeResult(result, { generationMs });
  } catch (error) {
    failPhase(tracker.snapshot().activePhase ?? "generate", error.message);
    setStatus(`Error: ${error.message}`, "error");
    throw error;
  } finally {
    setBusy(false);
    renderProgress();
    elements.etaPill.textContent = state.lastResult ? "complete" : "ready";
    updateEstimate();
  }
}

function download() {
  const result = state.lastResult;
  if (!result) return;
  const extension = result.format === "geojson" ? "geojson" : result.format;
  const blob = new Blob([result.output], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `mock-${result.dataset.profile}.${extension}`;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function copy() {
  if (!state.lastResult) return;
  await navigator.clipboard.writeText(state.lastResult.output);
  elements.copyBtn.textContent = "Copied!";
  setTimeout(() => {
    elements.copyBtn.textContent = "Copy";
  }, 1200);
}

function diagnostics() {
  return {
    ready: true,
    engineReady: Boolean(state.engine),
    model: state.model,
    theme: state.theme,
    dataset: state.dataset
      ? {
          profile: state.dataset.profile,
          kind: state.dataset.kind,
          records: state.dataset.records.length,
          fields: state.dataset.fields.length,
        }
      : null,
    lastResult: state.lastResult
      ? {
          ok: state.lastResult.report.ok,
          format: state.lastResult.format,
          records: state.lastResult.dataset.records.length,
          llmCalls: state.lastResult.llmCalls,
          modelValues: state.lastResult.modelValues,
          grammarFallback: state.lastResult.grammarFallback,
          repairRounds: state.lastResult.repairRounds,
          localRepair: state.lastResult.localRepair,
          cached: Boolean(state.lastResult.cached),
          reusedCount: state.lastResult.reusedCount ?? 0,
          relocated: Boolean(state.lastResult.dataset.spatialTransform),
          relocationDistance: state.lastResult.dataset.spatialTransform?.distance ?? 0,
        }
      : null,
    progress: tracker.snapshot(),
    ...state.diagnostics,
  };
}

// Events -------------------------------------------------------------------

elements.themeToggle.addEventListener("click", () => {
  applyTheme(state.theme === "dark" ? "light" : "dark");
});

for (const step of elements.stepper.querySelectorAll(".step")) {
  step.addEventListener("click", () => {
    setActiveStep(step.dataset.step);
    scrollToStep(step.dataset.step);
  });
}

elements.dropzone.addEventListener("click", () => elements.fileInput.click());
elements.dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    elements.fileInput.click();
  }
});
elements.dropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  elements.dropzone.classList.add("dragging");
});
elements.dropzone.addEventListener("dragleave", () => elements.dropzone.classList.remove("dragging"));
elements.dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  elements.dropzone.classList.remove("dragging");
  readFile(event.dataTransfer?.files?.[0]).catch((error) =>
    setStatus(`Could not read the file: ${error.message}`, "error"),
  );
});
elements.browseBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  elements.fileInput.click();
});
elements.fileInput.addEventListener("change", (event) => {
  readFile(event.target.files?.[0]).catch((error) =>
    setStatus(`Could not read the file: ${error.message}`, "error"),
  );
});

elements.sheetSelect.addEventListener("change", (event) => {
  selectSheet(event.target.value).catch((error) =>
    setStatus(`Could not read the sheet: ${error.message}`, "error"),
  );
});

elements.sampleInput.addEventListener("input", () => {
  if (state.inputSource === "xlsx") {
    state.inputSource = "text";
    state.xlsxBuffer = null;
    state.sheets = [];
    state.sheetName = null;
    elements.sheetWrap.classList.add("hidden");
  }
});
elements.sampleInput.addEventListener("change", () => {
  if (state.inputSource === "xlsx") return;
  try {
    parseCurrentText();
    state.lastResult = null;
    elements.reviewPanel.classList.add("hidden");
    hideProgress();
    resetValidationUI();
    state.activeStep = "source";
    renderSource();
    setStatus("Sample updated.", "ok");
  } catch (error) {
    setStatus(`Could not parse the sample: ${error.message}`, "error");
  }
});

for (const tab of elements.sourceTabs.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    state.sourceTab = tab.dataset.sourceTab;
    for (const button of elements.sourceTabs.querySelectorAll(".tab")) {
      button.classList.toggle("active", button === tab);
    }
    renderSourcePreview();
  });
}

for (const tab of elements.reviewTabs.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    state.reviewTab = tab.dataset.reviewTab;
    for (const button of elements.reviewTabs.querySelectorAll(".tab")) {
      button.classList.toggle("active", button === tab);
    }
    renderReview();
  });
}

elements.sourceBasemapToggle.addEventListener("change", () => renderSourceMap());
elements.reviewBasemapToggle.addEventListener("change", () => renderReviewMaps());

elements.modelSelect.addEventListener("change", () => {
  state.engine = null;
  state.model = null;
  state.generationCache = null;
  setModelUI("idle");
  updateEstimate();
});
elements.rowCount.addEventListener("input", updateEstimate);

elements.generateBtn.addEventListener("click", () => {
  runGeneration().catch(() => {});
});
elements.loadBtn.addEventListener("click", () => {
  setBusy(true);
  loadModel()
    .catch(() => {})
    .finally(() => setBusy(false));
});
elements.modelLoadBtn.addEventListener("click", () => {
  setBusy(true);
  loadModel()
    .catch(() => {})
    .finally(() => setBusy(false));
});
elements.copyBtn.addEventListener("click", () => {
  copy().catch((error) => setStatus(`Copy failed: ${error.message}`, "error"));
});
elements.downloadBtn.addEventListener("click", download);
elements.regenerateBtn.addEventListener("click", () => {
  runGeneration({ force: true }).catch(() => {});
});

// Test and automation API --------------------------------------------------

window.mockStudio = {
  state,
  setSample,
  setXlsxBuffer,
  readFile,
  selectSheet,
  loadModel,
  generate: runGeneration,
  diagnostics,
  parseTextInput,
  setEngine(engine, model = "fake") {
    state.engine = engine;
    state.model = model;
    setModelUI("ready");
  },
};

applyTheme(state.theme);
setModelUI("idle");
renderStepper();
hideProgress();

try {
  const dataset = parseCurrentText();
  renderSource();
  setStatus(`Loaded ${profileLabel(dataset.profile)} example.`, "ok");
} catch (error) {
  setStatus(`Could not parse the default sample: ${error.message}`, "error");
}
