// Tolerant extraction of JSON from model output. Small local models often
// wrap JSON in prose or code fences even when told not to.

export function stripCodeFences(text) {
  return String(text ?? "")
    .replace(/^\s*```(?:json|javascript)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();
}

function balancedJson(text) {
  const start = text.search(/[[{]/);
  if (start === -1) return null;

  const opening = text[start];
  const closing = opening === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === opening) {
      depth += 1;
    } else if (char === closing) {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }

  return null;
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    const cleaned = text.replace(/,\s*([}\]])/g, "$1");
    try {
      return JSON.parse(cleaned);
    } catch {
      return undefined;
    }
  }
}

export function extractJson(text) {
  const cleaned = stripCodeFences(text);
  const whole = tryParse(cleaned);
  if (whole !== undefined) return whole;

  const candidate = balancedJson(cleaned);
  if (candidate) {
    const parsed = tryParse(candidate);
    if (parsed !== undefined) return parsed;
  }

  throw new Error(`Could not find valid JSON in the model output: ${cleaned.slice(0, 160)}`);
}

export function extractRows(text) {
  const value = extractJson(text);
  if (Array.isArray(value)) return value;
  if (value?.type === "FeatureCollection" && Array.isArray(value.features)) {
    return value.features.map((feature) => feature.properties ?? {});
  }
  if (value?.type === "Feature") return [value.properties ?? {}];
  if (Array.isArray(value?.records)) return value.records;
  if (Array.isArray(value?.rows)) return value.rows;
  if (Array.isArray(value?.data)) return value.data;
  if (value && typeof value === "object") return [value];
  throw new Error("The model output was not a JSON array of records.");
}
