// Date helpers shared by schema inference, value generation and validation.

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

export function isDateOnly(value) {
  return typeof value === "string" && DATE_ONLY.test(value.trim());
}

export function isDateTime(value) {
  return typeof value === "string" && DATETIME.test(value.trim());
}

export function parseDateValue(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!isDateOnly(text) && !isDateTime(text)) return null;
  // Naive datetimes (Kobo `_submission_time`) should not shift with the
  // machine timezone. Treat them as UTC so generated values compare cleanly.
  const normalized =
    isDateTime(text) && !/(Z|[+-]\d{2}:?\d{2})$/.test(text)
      ? `${text.replace(" ", "T")}Z`
      : text;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function pad(value, size = 2) {
  return String(value).padStart(size, "0");
}

function formatOffset(date, offsetText) {
  const normalized = offsetText.replace(":", "");
  const sign = normalized.startsWith("-") ? -1 : 1;
  const hours = Number(normalized.slice(1, 3));
  const minutes = Number(normalized.slice(3, 5));
  const offsetMinutes = sign * (hours * 60 + minutes);
  const shifted = new Date(date.getTime() + offsetMinutes * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}${offsetText}`;
}

/**
 * Format a date so it looks like the sample value. This is what lets a
 * generated `_submission_time` keep Kobo's no-timezone format while an
 * ISO timestamp keeps its original shape.
 */
export function formatDateLike(date, sample) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const text = typeof sample === "string" ? sample.trim() : "";

  if (DATE_ONLY.test(text)) {
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  }

  if (!text.includes("T") && !text.includes(" ")) {
    return date.toISOString();
  }

  const separator = text.includes("T") ? "T" : " ";
  const millis = /\.\d+/.test(text);
  const timezone = text.match(/(Z|[+-]\d{2}:?\d{2})$/)?.[1];
  const hasSeconds = /:\d{2}:\d{2}/.test(text);

  if (timezone && timezone !== "Z") {
    const base = formatOffset(date, timezone);
    if (!hasSeconds) return base.replace(/:\d{2}(?=[+-])/, "");
    if (!millis) return base;
    const offset = base.slice(-timezone.length);
    return `${base.slice(0, -timezone.length)}.${pad(date.getUTCMilliseconds(), 3)}${offset}`;
  }

  const iso = date.toISOString();
  let result = `${iso.slice(0, 10)}${separator}${iso.slice(11, hasSeconds ? 19 : 16)}`;
  if (millis && hasSeconds) result += `.${iso.slice(20, 23)}`;
  if (timezone === "Z") result += "Z";
  return result;
}

export function randomDateBetween(rng, min, max) {
  const start = min instanceof Date ? min.getTime() : Date.now() - 30 * 86400000;
  const end = max instanceof Date ? max.getTime() : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return new Date();
  const low = Math.min(start, end);
  const high = Math.max(start, end);
  if (high === low) return new Date(low);
  return new Date(low + Math.floor(rng.next() * (high - low)));
}
