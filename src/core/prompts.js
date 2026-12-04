// Prompt construction. The model only sees a compact schema digest and a few
// examples, not the entire source dataset.

import { llmFields, profileLabel } from "./profiles.js";

function truncate(value, length = 80) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text.length <= length) return text;
  return `${text.slice(0, length)}…`;
}

function fieldDescription(field) {
  const parts = [`- ${field.name}: ${field.types.join(" | ") || "string"}`];
  if (!field.nullable) parts.push("required");
  if (field.enumValues?.length) parts.push(`one of ${JSON.stringify(field.enumValues)}`);
  if (field.format && field.format !== "id") parts.push(`format ${field.format}`);
  if (Number.isFinite(field.min) || Number.isFinite(field.max)) {
    parts.push(`range ${field.min ?? "?"} to ${field.max ?? "?"}`);
  }
  if (field.examples?.length) {
    parts.push(`examples ${field.examples.map((value) => JSON.stringify(truncate(value, 40))).join(", ")}`);
  }
  return parts.join("; ");
}

function exampleRows(dataset, fields, limit = 2) {
  const rows = dataset.kind === "geojson"
    ? dataset.records.map((feature) => feature.properties ?? {})
    : dataset.records;
  return rows.slice(0, limit).map((row) => {
    const compact = {};
    for (const field of fields) {
      if (row[field.name] !== undefined && row[field.name] !== null) {
        compact[field.name] = truncate(row[field.name], 120);
      }
    }
    return compact;
  });
}

export function buildPrompt(dataset, count) {
  const fields = llmFields(dataset);
  if (fields.length === 0) return null;

  const geometry = dataset.geometry
    ? `Geometry is handled locally. Source geometry types: ${Object.keys(dataset.geometry.types).join(", ") || "null"}.`
    : "";

  const rules = [
    `Generate exactly ${count} new records.`,
    "Return ONLY a JSON array of objects. No markdown, no code fences, no commentary.",
    "Use the same property names and value types as the schema.",
    "Invent new values. Do not copy values from the examples, except for category/enum fields.",
    "For enum fields, use only the listed values.",
    "Keep dates in the same format as the examples.",
    geometry,
  ].filter(Boolean);

  return [
    {
      role: "system",
      content:
        "You are a synthetic data generator. You output strict JSON only, following the requested schema.",
    },
    {
      role: "user",
      content: [
        `Dataset: ${profileLabel(dataset.profile)}`,
        `Schema fields:`,
        ...fields.map(fieldDescription),
        `Examples:`,
        JSON.stringify(exampleRows(dataset, fields), null, 2),
        `Rules:`,
        ...rules.map((rule) => `- ${rule}`),
      ].join("\n"),
    },
  ];
}

export function buildJsonSchema(dataset) {
  const fields = llmFields(dataset);
  if (fields.length === 0) return null;

  const properties = {};
  const required = [];
  for (const field of fields) {
    const type = field.types.includes("integer")
      ? "integer"
      : field.types.includes("number")
        ? "number"
        : field.types.includes("boolean")
          ? "boolean"
          : "string";

    const schema = { type };
    if (field.enumValues?.length) schema.enum = field.enumValues;
    if (type === "number" || type === "integer") {
      if (Number.isFinite(field.min)) schema.minimum = field.min;
      if (Number.isFinite(field.max)) schema.maximum = field.max;
    }
    properties[field.name] = schema;
    if (!field.nullable) required.push(field.name);
  }

  return {
    type: "array",
    items: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}

export function buildRepairPrompt(dataset, count, previousOutput, report) {
  const fields = llmFields(dataset);
  const errors = report.errors
    .slice(0, 8)
    .map((check) => `- ${check.message}${check.examples ? ` (${JSON.stringify(check.examples)})` : ""}`)
    .join("\n");

  return [
    {
      role: "system",
      content:
        "You repair synthetic data. Return the complete corrected JSON array and nothing else.",
    },
    {
      role: "user",
      content: [
        `The previous output did not match the source schema.`,
        `Validation errors:`,
        errors || "- unknown validation failure",
        `Return exactly ${count} corrected records as a JSON array.`,
        `Fields:`,
        ...fields.map(fieldDescription),
        `Previous output:`,
        String(previousOutput).slice(0, 4000),
      ].join("\n"),
    },
  ];
}
