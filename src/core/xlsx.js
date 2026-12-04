// XLSX support is loaded lazily. CSV/GeoJSON users never download SheetJS.

import { datasetFromRows } from "./parse.js";

const XLSX_CDN = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm";

let cachedLibrary = null;

export async function loadXlsxLibrary() {
  if (cachedLibrary) return cachedLibrary;
  if (globalThis.XLSX) {
    cachedLibrary = globalThis.XLSX;
    return cachedLibrary;
  }
  const module = await import(XLSX_CDN);
  cachedLibrary = module.default ?? module;
  return cachedLibrary;
}

function normalizeCell(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === "string" && value.trim() === "") return null;
  return value;
}

export function readWorkbook(XLSX, buffer) {
  const data = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
  const workbook = XLSX.read(data, { type: "array", cellDates: true });
  return workbook.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], {
      defval: null,
      raw: true,
      blankrows: false,
    });
    return {
      name,
      rows: rows.map((row) => {
        const clean = {};
        for (const [key, value] of Object.entries(row)) clean[key] = normalizeCell(value);
        return clean;
      }),
    };
  });
}

export async function parseXlsxInput(buffer, options = {}) {
  const XLSX = options.XLSX ?? (await loadXlsxLibrary());
  const sheets = readWorkbook(XLSX, buffer);
  if (sheets.length === 0) throw new Error("The workbook contains no sheets.");

  const selected = options.sheetName
    ? sheets.find((sheet) => sheet.name === options.sheetName)
    : sheets[0];

  if (!selected) throw new Error(`Sheet "${options.sheetName}" was not found.`);
  if (selected.rows.length === 0) throw new Error(`Sheet "${selected.name}" contains no rows.`);

  return {
    sheets,
    sheetName: selected.name,
    dataset: datasetFromRows(selected.rows, {
      filename: options.filename ?? "",
      name: selected.name,
      format: "xlsx",
    }),
  };
}
