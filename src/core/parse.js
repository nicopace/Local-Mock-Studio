// Parse text or GeoJSON into the normalized Dataset model used by the rest of
// the application.

import { detectFormat, parseJson } from "./detect.js";
import { rowsFromDelimited } from "./csv.js";
import { inferFields } from "./schema.js";
import { inferGeometryProfile } from "./geometry.js";
import { detectProfile, getGeometryColumns } from "./profiles.js";

function asRows(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.records)) return value.records;
  if (value && Array.isArray(value.rows)) return value.rows;
  if (value && Array.isArray(value.data)) return value.data;
  if (value && typeof value === "object") return [value];
  return [];
}

export function datasetFromRows(rows, meta = {}) {
  const cleanRows = asRows(rows).filter(
    (row) => row && typeof row === "object" && !Array.isArray(row),
  );
  if (cleanRows.length === 0) throw new Error("No rows were found in the sample.");

  const fields = inferFields(cleanRows);
  const profile = detectProfile("table", cleanRows, fields);
  const geoColumns = getGeometryColumns(fields);

  return {
    kind: "table",
    profile,
    format: meta.format ?? "json",
    filename: meta.filename ?? "",
    name: meta.name ?? "table",
    fields,
    records: cleanRows,
    count: cleanRows.length,
    geometry: null,
    geoColumns,
  };
}

export function normalizeFeatures(value) {
  if (!value || typeof value !== "object") throw new Error("The GeoJSON value is not an object.");

  if (value.type === "FeatureCollection") {
    if (!Array.isArray(value.features)) throw new Error("FeatureCollection.features must be an array.");
    return value.features;
  }

  if (value.type === "Feature") return [value];

  if (value.type === "GeometryCollection") {
    return (value.geometries ?? []).map((geometry) => ({
      type: "Feature",
      properties: {},
      geometry,
    }));
  }

  throw new Error("Expected a GeoJSON FeatureCollection, Feature, or GeometryCollection.");
}

export function datasetFromGeoJSON(value, meta = {}) {
  const features = normalizeFeatures(value);
  if (features.length === 0) throw new Error("The GeoJSON collection has no features.");

  const cleanFeatures = features.map((feature) => {
    const properties = {
      ...(feature.properties && typeof feature.properties === "object" ? feature.properties : {}),
    };
    // CoMapeo puts `$comapeo` beside `properties`, not inside it. Merge it for
    // inference so the profile and ignore policy can see it.
    if (feature.$comapeo !== undefined && properties.$comapeo === undefined) {
      properties.$comapeo = feature.$comapeo;
    }
    return {
      ...feature,
      type: "Feature",
      properties,
    };
  });

  const fields = inferFields(cleanFeatures.map((feature) => feature.properties));
  const profile = detectProfile("geojson", cleanFeatures, fields);
  const geometry = inferGeometryProfile(cleanFeatures);

  return {
    kind: "geojson",
    profile,
    format: "geojson",
    filename: meta.filename ?? "",
    name: meta.name ?? value.name ?? "features",
    fields,
    records: cleanFeatures,
    count: cleanFeatures.length,
    geometry,
    geoColumns: [],
  };
}

export function parseTextInput(text, options = {}) {
  const info = detectFormat(text, options.filename);
  if (info.kind === "geojson") {
    return datasetFromGeoJSON(parseJson(String(text).trim()), options);
  }

  if (info.format === "csv" || info.format === "tsv") {
    const rows = rowsFromDelimited(text, info.delimiter ?? ",");
    return datasetFromRows(rows, { ...options, format: info.format });
  }

  const value = parseJson(String(text).trim());
  return datasetFromRows(asRows(value), { ...options, format: "json" });
}

export function profileSummary(dataset) {
  if (dataset.kind === "geojson") {
    const types = Object.entries(dataset.geometry?.types ?? {})
      .map(([type, count]) => `${type}: ${count}`)
      .join(", ");
    return `${dataset.records.length} features · ${types || "no geometry"}`;
  }
  return `${dataset.records.length} rows · ${dataset.fields.length} columns`;
}
