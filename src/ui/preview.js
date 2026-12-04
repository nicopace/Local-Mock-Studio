// Turn datasets into small view models for tables, schemas and maps.

import { comparableFields } from "../core/profiles.js";
import { rowsToPointGeoJSON } from "../core/table-to-geojson.js";

export function formatCell(value) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function typeLabel(field) {
  if (field.enumValues?.length) return "category";
  if (field.format) return field.format;
  if (field.types.length === 0) return "null";
  return field.types.join(" | ");
}

function columnsFor(dataset, order = null) {
  const fields = comparableFields(dataset);
  const byName = new Map(fields.map((field) => [field.name, field]));
  const ordered = order
    ? order.map((name) => byName.get(name)).filter(Boolean)
    : fields;
  return ordered.map((field) => ({
    name: field.name,
    type: typeLabel(field),
    format: field.format ?? "",
    nullable: field.nullable,
    unique: field.unique,
    enumValues: field.enumValues ?? null,
    examples: field.examples?.slice(0, 3) ?? [],
    min: field.min,
    max: field.max,
    dateMin: field.dateMin,
    dateMax: field.dateMax,
  }));
}

export function paginateRows(rows, page = 0, pageSize = 10) {
  const safeSize = Math.max(1, pageSize);
  const pageCount = Math.max(1, Math.ceil(rows.length / safeSize));
  const safePage = Math.max(0, Math.min(page, pageCount - 1));
  return {
    page: safePage,
    pageSize: safeSize,
    pageCount,
    total: rows.length,
    rows: rows.slice(safePage * safeSize, (safePage + 1) * safeSize),
    start: rows.length === 0 ? 0 : safePage * safeSize + 1,
    end: Math.min(rows.length, (safePage + 1) * safeSize),
  };
}

export function datasetRows(dataset) {
  return dataset.kind === "geojson"
    ? dataset.records.map((feature) => feature.properties ?? {})
    : dataset.records;
}

export function buildPreviewModel(dataset, options = {}) {
  const page = options.page ?? 0;
  const pageSize = options.pageSize ?? 10;
  const rows = datasetRows(dataset);
  const columns = columnsFor(dataset, options.columnOrder ?? null);
  const paged = paginateRows(rows, page, pageSize);

  return {
    profile: dataset.profile,
    kind: dataset.kind,
    columns,
    rows: paged.rows.map((row, index) => ({
      number: paged.page * paged.pageSize + index + 1,
      values: Object.fromEntries(columns.map((column) => [column.name, formatCell(row[column.name])])),
      raw: row,
    })),
    page: paged.page,
    pageSize: paged.pageSize,
    pageCount: paged.pageCount,
    total: paged.total,
    start: paged.start,
    end: paged.end,
    geometry: geometrySummary(dataset),
  };
}

export function buildGeneratedPreview(source, generated, options = {}) {
  const sourceOrder = comparableFields(source).map((field) => field.name);
  return buildPreviewModel(generated, {
    ...options,
    columnOrder: sourceOrder,
  });
}

export function geometrySummary(dataset) {
  if (dataset.kind !== "geojson") {
    return {
      kind: "table",
      types: [],
      count: 0,
      nullCount: 0,
      bbox: null,
      label: "No geometry (table source)",
      hasGeometry: false,
    };
  }

  const types = Object.entries(dataset.geometry?.types ?? {}).map(([type, count]) => ({ type, count }));
  const nullCount = dataset.records.filter((feature) => !feature.geometry).length;
  return {
    kind: "geojson",
    types,
    count: dataset.records.length,
    nullCount,
    bbox: dataset.geometry?.bbox ?? null,
    label: types.length
      ? types.map((entry) => `${entry.type} (${entry.count})`).join(", ")
      : "No geometry",
    hasGeometry: types.length > 0,
  };
}

function eachPosition(geometry, callback) {
  if (!geometry) return;
  if (geometry.type === "Point") callback(geometry.coordinates);
  else if (geometry.type === "MultiPoint" || geometry.type === "LineString") {
    for (const position of geometry.coordinates ?? []) callback(position);
  } else if (geometry.type === "MultiLineString" || geometry.type === "Polygon") {
    for (const line of geometry.coordinates ?? []) {
      for (const position of line) callback(position);
    }
  } else if (geometry.type === "MultiPolygon") {
    for (const polygon of geometry.coordinates ?? []) {
      for (const ring of polygon) {
        for (const position of ring) callback(position);
      }
    }
  } else if (geometry.type === "GeometryCollection") {
    for (const child of geometry.geometries ?? []) eachPosition(child, callback);
  }
}

export function buildMapModel(dataset) {
  let features = [];
  let source = "geojson";

  if (dataset.kind === "geojson") {
    features = dataset.records.filter((feature) => feature?.geometry);
  } else {
    source = "table";
    const converted = rowsToPointGeoJSON(dataset);
    features = converted?.features ?? [];
  }

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  for (const feature of features) {
    eachPosition(feature.geometry, (position) => {
      if (!Array.isArray(position)) return;
      const [lon, lat] = position;
      if (typeof lon !== "number" || typeof lat !== "number") return;
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    });
  }

  const hasBounds = Number.isFinite(minLon);
  return {
    source,
    features,
    featureCount: features.length,
    bounds: hasBounds ? [minLon, minLat, maxLon, maxLat] : null,
    empty: features.length === 0,
  };
}
