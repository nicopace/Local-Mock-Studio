import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { rowsFromDelimited } from "../../src/core/csv.js";
import { parseXlsxInput, readWorkbook } from "../../src/core/xlsx.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

function makeWorkbook(rows, extraSheet = null) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "submissions");
  if (extraSheet) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(extraSheet), "other");
  }
  return XLSX.write(workbook, { type: "array", bookType: "xlsx" });
}

test("XLSX reader preserves Kobo rows and system columns", async () => {
  const rows = rowsFromDelimited(fixture("kobo-submissions.csv"));
  const buffer = makeWorkbook(rows);
  const parsed = await parseXlsxInput(buffer, { XLSX, filename: "kobo.xlsx" });
  assert.equal(parsed.dataset.profile, "kobo");
  assert.equal(parsed.dataset.records.length, rows.length);
  assert.equal(parsed.dataset.records[0]._id, rows[0]._id);
  assert.ok("point_latitude" in parsed.dataset.records[0]);
});

test("XLSX reader supports sheet selection and normalizes date cells", async () => {
  const rows = [
    { _id: 1, _uuid: "c7f0f0b0-9d7c-4d2c-8f63-3a0f0f3a1b11", _submission_time: new Date("2025-01-02T03:04:05Z"), name: "Ada" },
  ];
  const buffer = makeWorkbook([{ _id: 99, name: "Other" }], rows);
  const sheets = readWorkbook(XLSX, buffer);
  assert.equal(sheets.length, 2);
  const parsed = await parseXlsxInput(buffer, { XLSX, sheetName: "other" });
  assert.equal(parsed.sheetName, "other");
  assert.equal(parsed.dataset.records[0].name, "Ada");
  assert.match(parsed.dataset.records[0]._submission_time, /^2025-01-02T03:04:05/);
});

test("XLSX reader reports empty workbooks clearly", async () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([]), "empty");
  const buffer = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  await assert.rejects(() => parseXlsxInput(buffer, { XLSX }), /no rows|no sheets|contains no rows/i);
});
