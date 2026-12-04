import test from "node:test";
import assert from "node:assert/strict";
import { formatDateLike, parseDateValue } from "../../src/core/dates.js";

test("naive datetimes are parsed as UTC", () => {
  const date = parseDateValue("2023-04-22T12:07:29");
  assert.equal(date.toISOString(), "2023-04-22T12:07:29.000Z");
});

test("date and datetime formatting follow the sample shape", () => {
  const date = new Date("2025-03-14T12:34:56.789Z");
  assert.equal(formatDateLike(date, "2025-01-01"), "2025-03-14");
  assert.equal(formatDateLike(date, "2025-01-01T00:00:00.000Z"), "2025-03-14T12:34:56.789Z");
  assert.equal(
    formatDateLike(date, "2025-01-01T00:00:00.000-07:00"),
    "2025-03-14T05:34:56.789-07:00",
  );
  assert.equal(formatDateLike(date, "2025-01-01T00:00:00"), "2025-03-14T12:34:56");
});
