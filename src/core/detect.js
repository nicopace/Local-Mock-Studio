// Decide what kind of data the user pasted or uploaded.

import { detectDelimiter } from "./csv.js";

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON: ${message}`);
  }
}

export function isGeoJSONValue(value) {
  if (!value || typeof value !== "object") return false;
  return (
    value.type === "FeatureCollection" ||
    value.type === "Feature" ||
    value.type === "GeometryCollection"
  );
}

export function detectFormat(text, filename = "") {
  const name = String(filename).toLowerCase();
  const trimmed = String(text ?? "").replace(/^\uFEFF/, "").trim();

  if (!trimmed) throw new Error("The input is empty.");

  if (name.endsWith(".geojson")) return { kind: "geojson", format: "geojson" };
  if (name.endsWith(".json")) {
    const value = parseJson(trimmed);
    return isGeoJSONValue(value)
      ? { kind: "geojson", format: "geojson" }
      : { kind: "table", format: "json" };
  }
  if (name.endsWith(".tsv") || name.endsWith(".tab")) {
    return { kind: "table", format: "tsv", delimiter: "\t" };
  }
  if (name.endsWith(".csv")) {
    return { kind: "table", format: "csv", delimiter: detectDelimiter(trimmed) };
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const value = parseJson(trimmed);
    return isGeoJSONValue(value)
      ? { kind: "geojson", format: "geojson" }
      : { kind: "table", format: "json" };
  }

  const delimiter = detectDelimiter(trimmed);
  return {
    kind: "table",
    format: delimiter === "\t" ? "tsv" : "csv",
    delimiter,
  };
}
