// RFC 4180-ish CSV/TSV parsing and writing. No dependencies.

export function parseDelimited(text, delimiter = ",") {
  const input = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];

    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char === "\r") {
      if (input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function rowsFromDelimited(text, delimiter = ",") {
  const matrix = parseDelimited(text, delimiter).filter(
    (row) => row.some((cell) => String(cell).trim() !== ""),
  );
  if (matrix.length === 0) return [];

  const headers = matrix[0].map((header, index) => {
    const name = String(header).trim();
    return name || `column_${index + 1}`;
  });

  return matrix.slice(1).map((row) => {
    const record = {};
    headers.forEach((header, index) => {
      const value = row[index] ?? "";
      record[header] = value === "" ? null : value;
    });
    return record;
  });
}

function escapeCell(value) {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function toCsv(rows, fields) {
  const columns = fields?.length ? fields : Object.keys(rows[0] ?? {});
  const lines = [columns.map(escapeCell).join(",")];
  for (const row of rows) {
    lines.push(columns.map((column) => escapeCell(row[column])).join(","));
  }
  return lines.join("\r\n");
}

export function detectDelimiter(text) {
  const sample = String(text ?? "").split(/\r?\n/).slice(0, 5).join("\n");
  const commas = (sample.match(/,/g) ?? []).length;
  const tabs = (sample.match(/\t/g) ?? []).length;
  return tabs > commas ? "\t" : ",";
}
