// Serialize the generated Dataset to the formats offered by the UI.

import { toCsv } from "./csv.js";
import { rowsToPointGeoJSON } from "./table-to-geojson.js";
import { comparableFields } from "./profiles.js";

export function datasetRows(dataset) {
  if (dataset.kind === "geojson") {
    return dataset.records.map((feature) => feature.properties ?? {});
  }
  return dataset.records;
}

export function datasetFieldNames(dataset) {
  return comparableFields(dataset)
    .map((field) => field.name)
    .filter((name) => !(dataset.profile === "comapeo" && name === "$comapeo"));
}

export function exportDataset(dataset, format) {
  const rows = datasetRows(dataset);
  const fields = datasetFieldNames(dataset);

  if (format === "geojson") {
    if (dataset.kind === "geojson") {
      return JSON.stringify(
        { type: "FeatureCollection", name: dataset.name, features: dataset.records },
        null,
        2,
      );
    }
    const converted = rowsToPointGeoJSON({ ...dataset, records: rows });
    if (!converted) throw new Error("No latitude/longitude columns were found for GeoJSON export.");
    return JSON.stringify(converted, null, 2);
  }

  if (format === "csv") {
    return toCsv(rows, fields);
  }

  return JSON.stringify(rows, null, 2);
}

export function outputFormats(dataset) {
  if (dataset.kind === "geojson") {
    return [
      { value: "geojson", label: "GeoJSON" },
      { value: "json", label: "JSON (properties)" },
      { value: "csv", label: "CSV (attributes)" },
    ];
  }

  const formats = [
    { value: "csv", label: "CSV" },
    { value: "json", label: "JSON" },
  ];
  if (dataset.geoColumns?.length) {
    formats.push({ value: "geojson", label: "GeoJSON (points)" });
  }
  return formats;
}

export function defaultOutputFormat(dataset) {
  return dataset.kind === "geojson" ? "geojson" : "csv";
}
