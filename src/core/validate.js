// Compare generated mock data with the original sample. This is the
// "double-check its work" step: every rule produces a readable check result.

import { parseDateValue, isDateOnly, isDateTime } from "./dates.js";
import { comparableFields, getGeometryColumns } from "./profiles.js";
import { isValidValue } from "./normalize.js";
import { validateGeometry } from "./geometry.js";
import { isIdentifierField as isIdentifier, needsNovelty, isCoordinateField } from "./rules.js";

function stable(value) {
  if (value === null || value === undefined) return "null";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function rowsOf(dataset) {
  return dataset.kind === "geojson"
    ? dataset.records.map((feature) => feature.properties ?? {})
    : dataset.records;
}

function makeCheck(id, ok, message, extra = {}) {
  return { id, ok, message, ...extra };
}

function validateField(field, values) {
  const checks = [];
  const nonNull = values.filter((value) => value !== null && value !== undefined);

  if (!field.nullable && nonNull.length !== values.length) {
    checks.push(
      makeCheck(
        `field:${field.name}:null`,
        false,
        `${field.name} must not contain null values`,
        { field: field.name, count: values.length - nonNull.length },
      ),
    );
  }

  const invalid = values.filter((value) => value !== null && value !== undefined && !isValidValue(value, field));
  if (invalid.length > 0) {
    checks.push(
      makeCheck(
        `field:${field.name}:type`,
        false,
        `${field.name} has ${invalid.length} value(s) that do not match its inferred type or format`,
        { field: field.name, examples: invalid.slice(0, 3).map(String) },
      ),
    );
  }

  if (field.enumValues?.length) {
    const allowed = new Set(field.enumValues.map(String));
    const outside = nonNull.filter((value) => !allowed.has(String(value)));
    if (outside.length > 0) {
      checks.push(
        makeCheck(
          `field:${field.name}:enum`,
          false,
          `${field.name} contains values outside the observed category set`,
          { field: field.name, examples: outside.slice(0, 3).map(String) },
        ),
      );
    }
  }

  if (field.format === "date" || field.format === "datetime") {
    const outOfRange = nonNull.filter((value) => {
      if (isDateOnly(String(value)) || isDateTime(String(value))) {
        const date = parseDateValue(value);
        if (!date) return true;
        if (field.dateMin && date < field.dateMin) return true;
        if (field.dateMax && date > field.dateMax) return true;
        return false;
      }
      return true;
    });
    if (outOfRange.length > 0) {
      checks.push(
        makeCheck(
          `field:${field.name}:date`,
          false,
          `${field.name} has date values outside the source range or format`,
          { field: field.name, examples: outOfRange.slice(0, 3).map(String) },
        ),
      );
    }
  }

  if (typeof nonNull[0] === "number" && !isIdentifier(field) && !isCoordinateField(field.name)) {
    const outOfRange = nonNull.filter((value) => {
      if (Number.isFinite(field.min) && value < field.min) return true;
      if (Number.isFinite(field.max) && value > field.max) return true;
      return false;
    });
    if (outOfRange.length > 0) {
      checks.push(
        makeCheck(
          `field:${field.name}:range`,
          false,
          `${field.name} has values outside the source numeric range`,
          { field: field.name, examples: outOfRange.slice(0, 3) },
        ),
      );
    }
  }

  if (field.unique) {
    const keys = nonNull.map(stable);
    if (new Set(keys).size !== keys.length) {
      checks.push(
        makeCheck(`field:${field.name}:unique`, false, `${field.name} contains duplicate values`, {
          field: field.name,
        }),
      );
    }
  }

  const stringLike = field.types.includes("string") || isIdentifier(field);
  const shouldBeNovel = stringLike && needsNovelty(field);

  if (shouldBeNovel) {
    const source = new Set(field.sourceValues);
    const copied = nonNull.filter((value) => source.has(String(value)));
    if (copied.length > 0) {
      checks.push(
        makeCheck(
          `field:${field.name}:novel`,
          false,
          `${field.name} contains values copied from the source sample`,
          { field: field.name, examples: copied.slice(0, 3).map(String) },
        ),
      );
    }
  }

  return checks;
}

function validateTableGeometry(dataset, rows) {
  const checks = [];
  const fields = comparableFields(dataset);
  for (const column of getGeometryColumns(fields)) {
    const latValues = rows.map((row) => row[column.lat]);
    const lonValues = rows.map((row) => row[column.lon]);

    const badLat = latValues.filter((value) => value !== null && (typeof value !== "number" || value < -90 || value > 90));
    const badLon = lonValues.filter((value) => value !== null && (typeof value !== "number" || value < -180 || value > 180));

    checks.push(
      makeCheck(
        `geometry:${column.base}:range`,
        badLat.length === 0 && badLon.length === 0,
        badLat.length || badLon.length
          ? `${column.base} has latitude/longitude values outside the valid range`
          : `${column.base} latitude/longitude values are in range`,
        { field: column.base },
      ),
    );

    if (column.raw) {
      const mismatched = [];
      for (const row of rows) {
        if (typeof row[column.raw] !== "string") continue;
        const parts = row[column.raw].trim().split(/\s+/).map(Number);
        if (parts.length < 2) continue;
        if (Math.abs(parts[0] - row[column.lat]) > 1e-6 || Math.abs(parts[1] - row[column.lon]) > 1e-6) {
          mismatched.push(row[column.raw]);
        }
      }
      checks.push(
        makeCheck(
          `geometry:${column.base}:raw`,
          mismatched.length === 0,
          mismatched.length
            ? `${column.raw} does not agree with ${column.lat}/${column.lon}`
            : `${column.raw} agrees with the split latitude/longitude columns`,
          { field: column.raw },
        ),
      );
    }
  }
  return checks;
}

export function validateDataset(source, generated, options = {}) {
  const checks = [];
  const sourceRows = rowsOf(source);
  const generatedRows = rowsOf(generated);
  const sourceFields = comparableFields(source);
  const generatedFieldNames = new Set(
    generatedRows.flatMap((row) => Object.keys(row ?? {})),
  );

  checks.push(
    makeCheck(
      "dataset:kind",
      source.kind === generated.kind,
      source.kind === generated.kind
        ? `Output is a ${source.kind} dataset`
        : `Expected a ${source.kind} dataset but received ${generated.kind}`,
    ),
  );

  const expectedCount = options.expectedCount ?? generatedRows.length;
  checks.push(
    makeCheck(
      "dataset:count",
      generatedRows.length === expectedCount,
      `Generated ${generatedRows.length} of ${expectedCount} requested records`,
    ),
  );

  for (const field of sourceFields) {
    if (!generatedFieldNames.has(field.name)) {
      checks.push(
        makeCheck(`field:${field.name}:missing`, false, `${field.name} is missing from the output`, {
          field: field.name,
        }),
      );
      continue;
    }
    const values = generatedRows.map((row) => row[field.name] ?? null);
    checks.push(...validateField(field, values));
  }

  const sourceNames = new Set(sourceFields.map((field) => field.name));
  const extra = [...generatedFieldNames].filter((name) => !sourceNames.has(name));
  if (extra.length > 0) {
    checks.push(
      makeCheck("dataset:extra-fields", false, `Output contains fields not present in the source: ${extra.join(", ")}`),
    );
  }

  if (source.kind === "geojson") {
    const badFeatures = generated.records.filter(
      (feature) => feature?.type !== "Feature" || !feature.properties || typeof feature.properties !== "object",
    );
    checks.push(
      makeCheck(
        "geojson:features",
        badFeatures.length === 0,
        badFeatures.length
          ? `${badFeatures.length} output feature(s) are not valid GeoJSON features`
          : "All output features have a properties object",
      ),
    );

    const geometryErrors = [];
    const geometryProfile = generated.geometry ?? source.geometry;
    for (const feature of generated.records) {
      const errors = validateGeometry(feature.geometry, geometryProfile);
      if (errors.length) geometryErrors.push(...errors);
    }
    checks.push(
      makeCheck(
        "geojson:geometry",
        geometryErrors.length === 0,
        geometryErrors.length
          ? `Geometry validation failed: ${[...new Set(geometryErrors)].slice(0, 3).join("; ")}`
          : "Geometry types, coordinates, bounding box and rings are valid",
        { examples: [...new Set(geometryErrors)].slice(0, 5) },
      ),
    );

    if (generated.spatialTransform || generated.geometry?.spatialTransform) {
      const transform = generated.spatialTransform ?? generated.geometry.spatialTransform;
      checks.push(
        makeCheck(
          "geojson:relocated",
          true,
          `Generated cluster was relocated by ${transform.distance.toFixed(2)}° while preserving relative positions`,
        ),
      );
    }
  } else if (source.geoColumns?.length) {
    checks.push(...validateTableGeometry(source, generatedRows));
    if (generated.spatialTransform) {
      checks.push(
        makeCheck(
          "table:relocated",
          true,
          `Generated points were relocated by ${generated.spatialTransform.distance.toFixed(2)}° while preserving relative positions`,
        ),
      );
    }
  }

  // Successful field checks are useful in the UI, but keep the report short.
  const fieldChecks = checks.filter((check) => check.id.startsWith("field:"));
  const grouped = [];
  const seen = new Set();
  for (const check of fieldChecks) {
    if (check.ok) {
      const field = check.field;
      const key = `field:${field}:ok`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    grouped.push(check);
  }
  const finalChecks = [
    ...checks.filter((check) => !check.id.startsWith("field:")),
    ...grouped,
  ];

  if (!finalChecks.some((check) => check.id.startsWith("field:") && !check.ok)) {
    finalChecks.push(
      makeCheck(
        "fields:ok",
        true,
        "All fields match the source schema (types, enums, ranges, dates, uniqueness and novelty)",
      ),
    );
  }

  const errors = finalChecks.filter((check) => !check.ok);
  return {
    ok: errors.length === 0,
    checks: finalChecks,
    errors,
    stats: {
      records: generatedRows.length,
      fields: sourceFields.length,
      kind: generated.kind,
      profile: generated.profile,
    },
  };
}
