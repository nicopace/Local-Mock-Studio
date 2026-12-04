// Infer a small, human-readable schema from sample rows.
// Every field keeps enough information to both generate a value and validate it.

import {
  isDateOnly,
  isDateTime,
  parseDateValue,
} from "./dates.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NUMERIC = /^-?(?:\d+\.?\d*|\.\d+)$/;
const COORDINATES = /^-?\d+(?:\.\d+)?(?:\s+-?\d+(?:\.\d+)?){1,3}$/;

export function cleanValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  return value;
}

export function stableKey(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function numericValue(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && NUMERIC.test(value.trim())) return Number(value);
  return null;
}

function inferIdPattern(values) {
  if (values.length === 0) return null;
  const textValues = values.map(String);
  const numericSuffix = textValues.map((value) => value.match(/^(.*?)(\d+)$/));
  if (numericSuffix.every(Boolean)) {
    const prefixes = new Set(numericSuffix.map((match) => match[1]));
    if (prefixes.size === 1) {
      return {
        prefix: numericSuffix[0][1],
        width: Math.max(...numericSuffix.map((match) => match[2].length)),
        alnum: false,
      };
    }
  }

  const shared = textValues[0].split("").findIndex((char, index) =>
    textValues.some((value) => value[index] !== char),
  );
  const prefixLength = shared === -1 ? textValues[0].length : shared;
  const prefix = textValues[0].slice(0, prefixLength);
  if (prefix.length >= 2 && textValues.every((value) => value.startsWith(prefix))) {
    return { prefix, width: 8, alnum: true };
  }
  return null;
}

function isIdName(name) {
  return /(^|[_$])(id|uuid|code|key|ref)$/i.test(name) || /id$/i.test(name);
}

function isCategoricalName(name) {
  return /categ|type|status|plan|class|group|habitat|species|crop|village|district|region|country|role|level|unit|source|method|valid|approved|protected/i.test(name);
}

function inferFormat(name, values) {
  const strings = values.filter((value) => typeof value === "string");
  if (strings.length !== values.length || strings.length === 0) return null;

  if (strings.every((value) => UUID.test(value))) return "uuid";
  if (strings.every((value) => EMAIL.test(value))) return "email";
  if (strings.every((value) => isDateTime(value))) return "datetime";
  if (strings.every((value) => isDateOnly(value))) return "date";
  if (strings.every((value) => COORDINATES.test(value.trim()))) return "coordinates";
  if (isIdName(name) || strings.every((value) => /^[A-Za-z][A-Za-z0-9_-]*\d+$/.test(value))) {
    const pattern = inferIdPattern(strings);
    if (pattern) return "id";
  }
  return null;
}

export function inferField(name, rawValues) {
  const values = rawValues.map(cleanValue);
  const nonNull = values.filter((value) => value !== null);
  const nullable = nonNull.length !== values.length;

  const types = new Set();
  let allNumericStrings = nonNull.length > 0;
  for (const value of nonNull) {
    if (typeof value === "boolean") {
      types.add("boolean");
      allNumericStrings = false;
    } else if (typeof value === "number") {
      types.add(Number.isInteger(value) ? "integer" : "number");
      allNumericStrings = false;
    } else if (typeof value === "string") {
      if (NUMERIC.test(value.trim())) {
        types.add(Number.isInteger(Number(value)) ? "integer" : "number");
      } else {
        types.add("string");
        allNumericStrings = false;
      }
    } else if (Array.isArray(value)) {
      types.add("array");
      allNumericStrings = false;
    } else if (typeof value === "object") {
      types.add("object");
      allNumericStrings = false;
    } else {
      types.add("string");
      allNumericStrings = false;
    }
  }

  const numericValues = nonNull.map(numericValue).filter((value) => value !== null);
  if (allNumericStrings && numericValues.length === nonNull.length && nonNull.length > 0) {
    types.clear();
    types.add(numericValues.every(Number.isInteger) ? "integer" : "number");
  }

  const typeList = [...types];
  const numeric = typeList.length > 0 && typeList.every((type) => type === "integer" || type === "number");
  const integer = numeric && numericValues.every(Number.isInteger);

  const sourceValues = nonNull
    .filter((value) => typeof value !== "object")
    .map((value) => String(value))
    .slice(0, 500);
  const distinct = [...new Set(sourceValues)];
  const distinctValues = [
    ...new Map(nonNull.map((value) => [stableKey(value), value])).values(),
  ];
  const unique = nonNull.length >= 2 && distinct.length === nonNull.length;

  const format = inferFormat(name, nonNull);
  const dateValues = nonNull
    .map(parseDateValue)
    .filter((value) => value instanceof Date);
  const dateMin = dateValues.length ? new Date(Math.min(...dateValues.map((d) => d.getTime()))) : null;
  const dateMax = dateValues.length ? new Date(Math.max(...dateValues.map((d) => d.getTime()))) : null;

  let enumValues = null;
  const enumEligible = typeList.length === 1 && (typeList[0] === "string" || typeList[0] === "boolean");
  if (enumEligible && distinct.length >= 1 && distinct.length <= 12) {
    const ratio = distinct.length / Math.max(nonNull.length, 1);
    if (distinct.length === 1 || ratio <= 0.5 || isCategoricalName(name)) {
      enumValues = distinctValues;
    }
  }

  const dateLike = format === "date" || format === "datetime";
  const uniqueValue = unique && !enumValues && !dateLike;

  const stringValues = nonNull.filter((value) => typeof value === "string");
  const lengths = stringValues.map((value) => value.length);

  return {
    name,
    types: typeList,
    nullable,
    unique: uniqueValue,
    format,
    enumValues,
    integer,
    min: numeric && numericValues.length ? Math.min(...numericValues) : null,
    max: numeric && numericValues.length ? Math.max(...numericValues) : null,
    minLength: lengths.length ? Math.min(...lengths) : null,
    maxLength: lengths.length ? Math.max(...lengths) : null,
    dateMin,
    dateMax,
    dateSample: dateValues.length ? String(nonNull.find((value) => parseDateValue(value))) : null,
    idPattern: format === "id" ? inferIdPattern(nonNull.map(String)) : null,
    examples: nonNull.slice(0, 3),
    sourceValues: distinct,
    sourceCount: nonNull.length,
  };
}

export function inferFields(rows) {
  const keys = [];
  const seen = new Set();
  for (const row of rows) {
    for (const key of Object.keys(row ?? {})) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }

  return keys.map((name) => inferField(name, rows.map((row) => row?.[name])));
}

export function coerceValue(value, field) {
  if (value === null || value === undefined) return null;
  if (field.types.includes("number") || field.types.includes("integer")) {
    const numeric = numericValue(value);
    if (numeric !== null && (typeof value === "string" || typeof value === "number")) {
      return field.integer ? Math.round(numeric) : numeric;
    }
  }
  return value;
}
