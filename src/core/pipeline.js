// End-to-end generation pipeline:
// prompt -> model -> parse -> normalize -> validate -> repair -> export.

import { createRng } from "./rng.js";
import { llmFields } from "./profiles.js";
import { buildPrompt, buildJsonSchema, buildRepairPrompt } from "./prompts.js";
import { extractRows } from "./extract.js";
import { normalizeRows, assembleDataset } from "./normalize.js";
import { validateDataset } from "./validate.js";
import { exportDataset, defaultOutputFormat } from "./exporters.js";

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export async function generateMockData({
  dataset,
  count = 10,
  format = null,
  engine = null,
  seed = 1,
  maxRepairRounds = 2,
  useJsonSchema = false,
  existingRows = [],
  spatialTransform = undefined,
  onPhase = null,
  onToken = null,
} = {}) {
  if (!dataset) throw new Error("A parsed dataset is required.");
  const requested = Math.max(1, Math.min(100, Number(count) || 1));
  const rng = createRng(seed);
  const fields = llmFields(dataset);
  const prompt = buildPrompt(dataset, requested);
  const jsonSchema = useJsonSchema ? buildJsonSchema(dataset) : null;

  let llmCalls = 0;
  let llmError = null;
  let grammarFallback = false;
  let repairRounds = 0;
  let modelValues = 0;
  let lastText = "";
  let rawRows = [];

  if (engine && prompt) {
    try {
      onPhase?.({ phase: "generate", message: "Asking the local model for records" });
      const response = await engine.complete({
        messages: prompt,
        jsonSchema,
        maxTokens: Math.min(4096, 500 + requested * 220),
        onToken,
      });
      llmCalls += 1;
      grammarFallback = Boolean(response.fellBack);
      lastText = response.text;
      rawRows = extractRows(response.text);
    } catch (error) {
      llmError = errorMessage(error);
      rawRows = [];
    }
  }

  onPhase?.({ phase: "normalize", message: "Normalizing records to the source schema" });
  let normalized = normalizeRows(rawRows, dataset, rng, requested, { existingRows });
  modelValues += normalized.modelValues;
  let generated = assembleDataset(dataset, normalized.rows, rng, { spatialTransform });
  onPhase?.({ phase: "validate", message: "Comparing generated data with the source" });
  let report = validateDataset(dataset, generated, { expectedCount: requested });

  while (!report.ok && engine && prompt && repairRounds < maxRepairRounds) {
    repairRounds += 1;
    try {
      onPhase?.({
        phase: "repair",
        message: `Validation found ${report.errors.length} issue(s); asking the model for a repair`,
      });
      const response = await engine.complete({
        messages: buildRepairPrompt(dataset, requested, lastText, report),
        jsonSchema,
        maxTokens: Math.min(4096, 500 + requested * 220),
        onToken,
      });
      llmCalls += 1;
      grammarFallback = grammarFallback || Boolean(response.fellBack);
      lastText = response.text;
      rawRows = extractRows(response.text);
      normalized = normalizeRows(rawRows, dataset, rng, requested, { existingRows });
      modelValues += normalized.modelValues;
      generated = assembleDataset(dataset, normalized.rows, rng, { spatialTransform });
      onPhase?.({ phase: "validate", message: "Re-validating the repaired output" });
      report = validateDataset(dataset, generated, { expectedCount: requested });
    } catch (error) {
      llmError = errorMessage(error);
      break;
    }
  }

  let localRepair = false;
  let lastModelReport = null;
  let lastModelRecords = null;
  if (!report.ok) {
    // Guarantee a valid result even if the model is unavailable or keeps
    // returning unusable output. The report records that a local repair ran.
    localRepair = true;
    lastModelReport = report;
    lastModelRecords = generated.records;
    onPhase?.({ phase: "validate", message: "Applying a local schema repair" });
    const repairRng = createRng(`${seed}:local-repair`);
    normalized = normalizeRows([], dataset, repairRng, requested, { existingRows });
    generated = assembleDataset(dataset, normalized.rows, repairRng, { spatialTransform });
    report = validateDataset(dataset, generated, { expectedCount: requested });
  }

  let outputFormat = format ?? defaultOutputFormat(dataset);
  let output;
  onPhase?.({ phase: "export", message: `Serializing ${outputFormat.toUpperCase()}` });
  try {
    output = exportDataset(generated, outputFormat);
  } catch {
    outputFormat = defaultOutputFormat(dataset);
    output = exportDataset(generated, outputFormat);
  }

  return {
    dataset: generated,
    report,
    output,
    format: outputFormat,
    requestedCount: requested,
    attempts: llmCalls,
    llmCalls,
    llmError,
    grammarFallback,
    repairRounds,
    localRepair,
    modelValues,
    lastModelReport,
    lastModelRecords,
    promptUsed: Boolean(prompt),
  };
}
