// Reconcile model output with the source schema. Missing or malformed values
// are filled locally; valid model values are kept.

import { isDateOnly, isDateTime, parseDateValue } from "./dates.js";
import { coerceValue } from "./schema.js";
import {
  comparableFields,
  fieldPolicy,
  getGeometryColumns,
} from "./profiles.js";
import { generateGeometry } from "./geometry.js";
import { sampleValue } from "./sample.js";
import { needsNovelty, isCoordinateField } from "./rules.js";
import {
  createSpatialTransform,
  tableBounds,
  translateGeometry,
  translateRows,
} from "./spatial.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COORDINATES = /^-?\d+(?:\.\d+)?(?:\s+-?\d+(?:\.\d+)?){1,3}$/;

export function isValidValue(value, field) {
  if (value === null || value === undefined || value === "") return field.nullable;
  if (!field.types.includes("object") && !field.types.includes("array") && typeof value === "object") {
    return false;
  }

  const types = field.types;
  const typeOk =
    (types.includes("string") && typeof value === "string") ||
    (types.includes("number") && typeof value === "number" && Number.isFinite(value)) ||
    (types.includes("integer") && typeof value === "number" && Number.isInteger(value)) ||
    (types.includes("boolean") && typeof value === "boolean") ||
    (types.includes("array") && Array.isArray(value)) ||
    (types.includes("object") && value && typeof value === "object" && !Array.isArray(value));

  if (!typeOk) return false;

  if (field.enumValues?.length) {
    if (!field.enumValues.map(String).includes(String(value))) return false;
  }

  if (field.format === "uuid" && !UUID.test(String(value))) return false;
  if (field.format === "email" && !EMAIL.test(String(value))) return false;
  if (field.format === "date" && !isDateOnly(String(value))) return false;
  if (field.format === "datetime" && !isDateTime(String(value))) return false;
  if (field.format === "coordinates" && !COORDINATES.test(String(value).trim())) return false;
  if (field.format === "date" || field.format === "datetime") {
    const date = parseDateValue(value);
    if (!date) return false;
    if (field.dateMin && date < field.dateMin) return false;
    if (field.dateMax && date > field.dateMax) return false;
  }

  if (typeof value === "number") {
    if (isCoordinateField(field.name)) {
      if (/(latitude|lat)$/i.test(field.name) && Math.abs(value) > 90) return false;
      if (/(longitude|lon)$/i.test(field.name) && Math.abs(value) > 180) return false;
    } else {
      const identifier = /(^|[_$])(id|uuid|code|key|ref)$/i.test(field.name) || /id$/i.test(field.name);
      if (!identifier && Number.isFinite(field.min) && value < field.min) return false;
      if (!identifier && Number.isFinite(field.max) && value > field.max) return false;
    }
    if (field.integer && !Number.isInteger(value)) return false;
  }

  return true;
}

function uniqueKey(value) {
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : String(value);
}

export function normalizeRows(rawRows, dataset, rng, count, options = {}) {
  const fields = comparableFields(dataset);
  const rows = [];
  const used = new Map();
  let filled = 0;
  let modelValues = 0;

  // When generating only the delta for an increased record count, reserve
  // unique values already used by the reused rows.
  const existingRows = Array.isArray(options.existingRows) ? options.existingRows : [];
  if (existingRows.length > 0) {
    for (const field of fields) {
      if (!field.unique) continue;
      const set = new Set();
      for (const existing of existingRows) {
        const properties = existing?.properties ?? existing;
        const value = properties?.[field.name];
        if (value !== null && value !== undefined) set.add(uniqueKey(value));
      }
      if (set.size > 0) used.set(field.name, set);
    }
  }

  const input = Array.isArray(rawRows) ? rawRows : [];

  for (let index = 0; index < count; index += 1) {
    const source = input[index];
    const raw = source && typeof source === "object" && source.properties ? source.properties : source;
    const row = {};

    for (const field of fields) {
      const policy = fieldPolicy(dataset.profile, field);
      if (policy === "ignore") continue;

      let value = raw && typeof raw === "object" ? raw[field.name] : undefined;
      value = coerceValue(value, field);

      if (policy === "local" || !isValidValue(value, field)) {
        if (value !== undefined && value !== null) filled += 1;
        value = sampleValue(field, rng, {
          forbidden: new Set(field.sourceValues ?? []),
          used: field.unique ? used.get(field.name) : undefined,
        });
      } else {
        modelValues += 1;
      }

      // A model value can be structurally valid but still copied from the
      // sample. Replace those locally so novelty validation passes.
      if (
        policy !== "local" &&
        needsNovelty(field) &&
        new Set(field.sourceValues ?? []).has(String(value))
      ) {
        value = sampleValue(field, rng, {
          forbidden: new Set(field.sourceValues ?? []),
          used: field.unique ? used.get(field.name) : undefined,
        });
        modelValues = Math.max(0, modelValues - 1);
        filled += 1;
      }

      if (field.unique) {
        const set = used.get(field.name) ?? new Set();
        used.set(field.name, set);
        let key = uniqueKey(value);
        let attempts = 0;
        while (set.has(key) && attempts < 20) {
          value = sampleValue(field, rng, {
            forbidden: new Set(field.sourceValues ?? []),
            used: set,
          });
          key = uniqueKey(value);
          attempts += 1;
        }
        if (set.has(key)) {
          if (typeof value === "number") {
            let next = value;
            while (set.has(String(next))) next += 1;
            value = next;
          } else {
            value = `${value}-${index + 1}`;
          }
          key = uniqueKey(value);
        }
        set.add(key);
      }

      row[field.name] = value;
    }

    for (const column of getGeometryColumns(fields)) {
      if (column.raw && column.knownRaw) {
        const lat = row[column.lat];
        const lon = row[column.lon];
        if (typeof lat === "number" && typeof lon === "number") {
          const altitude = column.altitude ? row[column.altitude] ?? 0 : 0;
          const precision = column.precision ? row[column.precision] ?? 0 : 0;
          row[column.raw] = `${formatNumber(lat)} ${formatNumber(lon)} ${formatNumber(altitude)} ${formatNumber(precision)}`;
        }
      }
    }

    rows.push(row);
  }

  return { rows, filled, modelValues };
}

export function assembleDataset(source, rows, rng, options = {}) {
  if (source.kind === "table") {
    const bounds = tableBounds(source);
    const spatialTransform =
      options.spatialTransform !== undefined
        ? options.spatialTransform
        : bounds
          ? createSpatialTransform({ bbox: bounds }, rng)
          : null;
    return {
      ...source,
      records: translateRows(rows, source.fields, spatialTransform),
      count: rows.length,
      spatialTransform,
    };
  }

  const spatialTransform = source.geometry?.bbox
    ? options.spatialTransform !== undefined
      ? options.spatialTransform
      : createSpatialTransform(source.geometry, rng)
    : null;

  const features = rows.map((properties) => ({
    type: "Feature",
    properties,
    geometry: translateGeometry(generateGeometry(source.geometry, rng), spatialTransform),
  }));

  return {
    ...source,
    records: features,
    count: features.length,
    spatialTransform,
    geometry: source.geometry
      ? {
          ...source.geometry,
          bbox: spatialTransform?.bbox ?? source.geometry.bbox,
          spatialTransform,
        }
      : source.geometry,
  };
}
