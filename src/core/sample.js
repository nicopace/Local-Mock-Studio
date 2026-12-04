// Local value sampler. It fills structural/system fields and repairs any value
// the model failed to produce in the right shape.

import { randomDateBetween, formatDateLike } from "./dates.js";
import { isIdentifierField } from "./rules.js";

const FIRST_NAMES = [
  "Amara", "Bilal", "Chiara", "Dara", "Elena", "Farah", "Gabriel", "Hana",
  "Ibrahim", "Juno", "Kai", "Leila", "Mateo", "Nadia", "Omar", "Priya",
  "Quinn", "Rosa", "Samir", "Tara", "Umar", "Vera", "Wren", "Yara",
];

const LAST_NAMES = [
  "Abara", "Bello", "Costa", "Diallo", "Eriksen", "Fischer", "Gomez",
  "Hassan", "Ivanov", "Jansen", "Khan", "Lopez", "Mensah", "Novak",
  "Okafor", "Patel", "Quintero", "Rossi", "Silva", "Toure", "Ueda",
  "Vargas", "Wambui", "Yilmaz",
];

const PLACES = [
  "Alder Creek", "Blue Ridge", "Cedar Hollow", "Dune Valley", "East Point",
  "Fern Basin", "Granite Hill", "Harbor Flats", "Ironwood", "Juniper Bend",
  "Kestrel Field", "Lakeview", "Mango Grove", "North Fork", "Oak Terrace",
];

const CATEGORIES = [
  "Water quality", "Wildlife", "Land use", "Threat", "Restoration",
  "Community", "Infrastructure", "Agriculture", "Forest", "Coastal",
];

const CROPS = ["Maize", "Cassava", "Rice", "Millet", "Beans", "Sorghum", "Groundnut"];
const SPECIES = ["Elephant", "Antelope", "Crane", "Turtle", "Leopard", "Bee-eater"];
const NOTES = [
  "Observed during the morning survey.",
  "Community members confirmed the location.",
  "Follow-up visit is recommended.",
  "Recent signs of activity were recorded.",
  "The area was accessible and clearly visible.",
];

function pickNovel(candidates, field, options, makeValue) {
  const forbidden = options.forbidden ?? new Set();
  const used = options.used ?? new Set();
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const value = makeValue(attempt);
    const key = String(value);
    if (forbidden.has(key) && !field.enumValues) continue;
    if (field.unique && used.has(key)) continue;
    if (used.has(key)) continue;
    return value;
  }
  return makeValue(31);
}

function humanString(field, rng) {
  const name = field.name.toLowerCase();
  const first = rng.pick(FIRST_NAMES);
  const last = rng.pick(LAST_NAMES);

  if (name.includes("email")) {
    return `${first.toLowerCase()}.${last.toLowerCase()}@example.org`;
  }
  if (/user|name|author|owner|submitted|contact|person/i.test(name)) {
    return `${first} ${last}`;
  }
  if (/village|town|site|place|location|district|region/i.test(name)) {
    return `${rng.pick(PLACES)}`;
  }
  if (/crop|species|plant|tree|animal/i.test(name)) {
    return rng.pick(CROPS);
  }
  if (/note|desc|comment|observation|detail|message/i.test(name)) {
    return rng.pick(NOTES);
  }
  if (/categ|type|status|plan|class/i.test(name)) {
    return rng.pick(CATEGORIES);
  }
  return `${rng.pick(CATEGORIES)} ${rng.int(10, 99)}`;
}

function idString(field, rng, attempt = 0) {
  const pattern = field.idPattern;
  if (field.format === "uuid" || /uuid/i.test(field.name)) return rng.uuid();

  const prefix = pattern?.prefix ?? (field.name.startsWith("$") ? `${field.name.slice(1)}_` : "rec_");
  const width = pattern?.width ?? 6;
  if (pattern?.alnum) {
    const suffix = (attempt + rng.int(1, 36 ** Math.min(width, 6))).toString(36).padStart(width, "0");
    return `${prefix}${suffix}`;
  }
  return `${prefix}${String(attempt + rng.int(10 ** (width - 2), 10 ** width - 1)).padStart(width, "0")}`;
}

function numberValue(field, rng, attempt = 0) {
  const min = Number.isFinite(field.min) ? field.min : 0;
  const max = Number.isFinite(field.max) ? field.max : 100;
  const isId = isIdentifierField(field);

  if (field.integer) {
    if (isId && field.unique && max - min < 50) return max + 1 + attempt;
    return rng.int(min, max);
  }
  return rng.float(min, max);
}

function dateValue(field, rng) {
  const min = field.dateMin ?? new Date(Date.now() - 365 * 86400000);
  const max = field.dateMax ?? new Date();
  const date = randomDateBetween(rng, min, max);
  const sample = field.dateSample ?? (field.format === "date" ? "2025-01-01" : "2025-01-01T12:00:00");
  return formatDateLike(date, sample);
}

function coordinatesValue(field, rng) {
  const [minLon, minLat, maxLon, maxLat] = field.bbox ?? [-10, -10, 10, 10];
  const lon = rng.float(minLon, maxLon).toFixed(6);
  const lat = rng.float(minLat, maxLat).toFixed(6);
  return `${lat} ${lon} 0 0`;
}

function nestedValue(value, field, rng, attempt = 0) {
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    return [nestedValue(value[0], field, rng, attempt)];
  }
  if (value && typeof value === "object") {
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = nestedValue(child, { ...field, name: key }, rng, attempt);
    }
    return result;
  }
  if (typeof value === "number") return rng.int(1, 100);
  if (typeof value === "boolean") return rng.chance(0.5);
  if (typeof value === "string") return humanString({ ...field, name: field.name }, rng);
  return value;
}

export function sampleValue(field, rng, options = {}) {
  if (field.types.length === 0) return null;
  if (field.enumValues?.length) {
    return rng.pick(field.enumValues);
  }

  if (field.format === "uuid") return pickNovel([], field, options, () => rng.uuid());
  if (field.format === "email") {
    return pickNovel([], field, options, () => humanString(field, rng));
  }
  if (field.format === "date" || field.format === "datetime") {
    return pickNovel([], field, options, () => dateValue(field, rng));
  }
  if (field.format === "coordinates") {
    return pickNovel([], field, options, () => coordinatesValue(field, rng));
  }
  if (field.format === "id" && field.types.includes("string")) {
    return pickNovel([], field, options, (attempt) => idString(field, rng, attempt));
  }

  const types = field.types;
  if (types.includes("boolean") && types.length === 1) return rng.chance(0.5);
  if (types.includes("integer") || types.includes("number")) {
    return pickNovel([], field, options, (attempt) => numberValue(field, rng, attempt));
  }
  if (types.includes("object") || types.includes("array")) {
    const example = field.examples[0];
    return nestedValue(example ?? {}, field, rng);
  }

  if (isIdentifierField(field)) return idString(field, rng);

  return pickNovel([], field, options, () => humanString(field, rng));
}
