// Spatial relocation. Generated features keep their relative positions,
// but the whole cluster is translated to a new random centroid.

import { getGeometryColumns } from "./profiles.js";

export function tableBounds(dataset) {
  const columns = getGeometryColumns(dataset.fields);
  if (columns.length === 0) return null;

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  for (const row of dataset.records) {
    for (const column of columns) {
      const lon = Number(row[column.lon]);
      const lat = Number(row[column.lat]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }
  }

  return Number.isFinite(minLon) ? [minLon, minLat, maxLon, maxLat] : null;
}

/**
 * Pick a new cluster centroid and a translation. The translation is large
 * enough to visibly differ from the source centroid, but still in the same
 * broad region and fully inside valid longitude/latitude bounds.
 */
export function createSpatialTransform(profile, rng) {
  const bbox = profile?.bbox;
  if (!bbox) return null;

  const [minLon, minLat, maxLon, maxLat] = bbox;
  const spanLon = maxLon - minLon;
  const spanLat = maxLat - minLat;
  const span = Math.max(spanLon, spanLat, 0.0005);

  const minDistance = Math.min(Math.max(span * 5, 0.02), 10);
  const maxDistance = Math.min(Math.max(span * 20, 1.5), 20);
  const distance = rng.float(minDistance, Math.max(minDistance * 1.2, maxDistance));
  const angle = rng.float(0, Math.PI * 2);

  let offsetLon = Math.cos(angle) * distance;
  let offsetLat = Math.sin(angle) * distance;

  const padLon = spanLon * 0.08 + 1e-6;
  const padLat = spanLat * 0.08 + 1e-6;
  const minOffsetLon = -180 - (minLon - padLon);
  const maxOffsetLon = 180 - (maxLon + padLon);
  const minOffsetLat = -90 - (minLat - padLat);
  const maxOffsetLat = 90 - (maxLat + padLat);

  offsetLon = Math.min(maxOffsetLon, Math.max(minOffsetLon, offsetLon));
  offsetLat = Math.min(maxOffsetLat, Math.max(minOffsetLat, offsetLat));

  const actualDistance = Math.hypot(offsetLon, offsetLat);
  if (actualDistance < 0.001) return null;

  return {
    offsetLon,
    offsetLat,
    distance: actualDistance,
    sourceBbox: bbox,
    bbox: [minLon + offsetLon, minLat + offsetLat, maxLon + offsetLon, maxLat + offsetLat],
  };
}

function translatePosition(position, transform) {
  return [
    position[0] + transform.offsetLon,
    position[1] + transform.offsetLat,
    ...position.slice(2),
  ];
}

export function translateGeometry(geometry, transform) {
  if (!geometry || !transform) return geometry;

  switch (geometry.type) {
    case "Point":
      return { type: "Point", coordinates: translatePosition(geometry.coordinates, transform) };
    case "MultiPoint":
    case "LineString":
      return {
        type: geometry.type,
        coordinates: geometry.coordinates.map((position) => translatePosition(position, transform)),
      };
    case "MultiLineString":
    case "Polygon":
      return {
        type: geometry.type,
        coordinates: geometry.coordinates.map((line) =>
          line.map((position) => translatePosition(position, transform)),
        ),
      };
    case "MultiPolygon":
      return {
        type: "MultiPolygon",
        coordinates: geometry.coordinates.map((polygon) =>
          polygon.map((ring) => ring.map((position) => translatePosition(position, transform))),
        ),
      };
    case "GeometryCollection":
      return {
        type: "GeometryCollection",
        geometries: geometry.geometries.map((child) => translateGeometry(child, transform)),
      };
    default:
      return geometry;
  }
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : String(value);
}

export function translateRows(rows, fields, transform) {
  if (!transform) return rows;
  const columns = getGeometryColumns(fields);
  if (columns.length === 0) return rows;

  return rows.map((row) => {
    const next = { ...row };
    for (const column of columns) {
      const lon = Number(row[column.lon]);
      const lat = Number(row[column.lat]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;

      const nextLon = lon + transform.offsetLon;
      const nextLat = lat + transform.offsetLat;
      next[column.lon] = nextLon;
      next[column.lat] = nextLat;

      if (column.raw) {
        const altitude = column.altitude ? row[column.altitude] ?? 0 : 0;
        const precision = column.precision ? row[column.precision] ?? 0 : 0;
        next[column.raw] = `${formatNumber(nextLat)} ${formatNumber(nextLon)} ${formatNumber(altitude)} ${formatNumber(precision)}`;
      }
    }
    return next;
  });
}
