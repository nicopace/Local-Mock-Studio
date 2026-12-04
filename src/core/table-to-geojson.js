// Optional conversion of tabular rows with latitude/longitude columns to
// Point features. Used for KoboToolbox-style exports.

import { getGeometryColumns } from "./profiles.js";

export function rowsToPointGeoJSON(dataset) {
  const columns = dataset.geoColumns?.length
    ? dataset.geoColumns
    : getGeometryColumns(dataset.fields);
  const column = columns[0];
  if (!column) return null;

  const features = [];
  for (const row of dataset.records) {
    const lat = Number(row[column.lat]);
    const lon = Number(row[column.lon]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const coordinates = [lon, lat];
    if (column.altitude && Number.isFinite(Number(row[column.altitude]))) {
      coordinates.push(Number(row[column.altitude]));
    }

    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates },
      properties: { ...row },
    });
  }

  if (features.length === 0) return null;

  return {
    type: "FeatureCollection",
    name: dataset.name || "points",
    features,
  };
}

export function hasGeoColumns(dataset) {
  return Boolean((dataset.geoColumns?.length ? dataset.geoColumns : getGeometryColumns(dataset.fields)).length);
}
