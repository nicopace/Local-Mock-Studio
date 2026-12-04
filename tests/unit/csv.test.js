import test from "node:test";
import assert from "node:assert/strict";
import { parseDelimited, rowsFromDelimited, toCsv } from "../../src/core/csv.js";
import { detectFormat } from "../../src/core/detect.js";

test("CSV parser handles quotes, commas, escaping and newlines", () => {
  const text = 'name,notes\r\n"Ada, Lovelace","Line one\nLine two"\r\n"Grace","She said ""hello"""';
  const rows = rowsFromDelimited(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "Ada, Lovelace");
  assert.equal(rows[0].notes, "Line one\nLine two");
  assert.equal(rows[1].notes, 'She said "hello"');
});

test("CSV parser accepts tabs and BOMs", () => {
  const rows = rowsFromDelimited("\uFEFFa\tb\n1\t2", "\t");
  assert.deepEqual(rows, [{ a: "1", b: "2" }]);
});

test("CSV writer quotes cells and round-trips", () => {
  const rows = [{ name: "Ada, Lovelace", notes: 'A "quote"\nand newline' }];
  const text = toCsv(rows, ["name", "notes"]);
  assert.match(text, /"Ada, Lovelace"/);
  assert.match(text, /"A ""quote""\nand newline"/);
  assert.deepEqual(rowsFromDelimited(text), rows);
});

test("detectFormat distinguishes GeoJSON, JSON tables and delimited tables", () => {
  assert.equal(detectFormat('{"type":"FeatureCollection","features":[]}').kind, "geojson");
  assert.equal(detectFormat('[{"a":1}]').kind, "table");
  assert.equal(detectFormat("a,b\n1,2").format, "csv");
  assert.equal(detectFormat("a\tb\n1\t2").format, "tsv");
  assert.equal(detectFormat('[{"a":1}]', "data.geojson").kind, "geojson");
});

test("detectFormat reports useful JSON errors", () => {
  assert.throws(() => detectFormat('{"type": }'), /Invalid JSON/);
});
