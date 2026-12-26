import ExcelJS from "exceljs";
import { SaxesParser } from "saxes";
import { fail } from "./db.js";
import { date, scaled, hash } from "./values.js";
import { normalizeReference } from "./bank-reference.js";
export function money(v) {
  if (typeof v === "number") v = String(v);
  let t = String(v ?? "").trim();
  if (!t) return 0;
  const negative = t.startsWith("(") && t.endsWith(")");
  if (negative) t = "-" + t.slice(1, -1);
  if (t.includes(",") && !/^-?\d{1,3}(,\d{3})*(\.\d{1,2})?$/.test(t))
    fail("Invalid thousands grouping in amount");
  t = t.replace(/,/g, "");
  return scaled(t, 2);
}
export function parseDate(value, format = "YYYY-MM-DD") {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  let s = String(value ?? "").trim();
  if (format === "DD/MM/YYYY" || format === "MM/DD/YYYY") {
    const a = s.split(/[\/.\-]/);
    if (a.length !== 3) fail("Invalid mapped date");
    s = `${a[2]}-${String(a[format === "DD/MM/YYYY" ? 1 : 0]).padStart(2, "0")}-${String(a[format === "DD/MM/YYYY" ? 0 : 1]).padStart(2, "0")}`;
  }
  date(s);
  return s;
}
function csv(text) {
  let rows = [],
    row = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) fail("Unterminated CSV quote");
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
function xml(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    fail("XML DTD/entities are not allowed");
  const root = { name: "root", children: [], text: "" },
    stack = [root];
  const parser = new SaxesParser({ xmlns: true });
  let nodes = 0;
  parser.on("opentag", (n) => {
    if (++nodes > 100000 || stack.length > 40)
      fail("XML structure exceeds limits");
    const node = {
      name: n.local,
      attrs: Object.fromEntries(
        Object.values(n.attributes).map((a) => [a.local, a.value]),
      ),
      children: [],
      text: "",
    };
    stack.at(-1).children.push(node);
    stack.push(node);
  });
  parser.on("text", (t) => (stack.at(-1).text += t));
  parser.on("closetag", () => stack.pop());
  parser.write(text).close();
  return root;
}
const all = (n, name) =>
    n.children.flatMap((c) => [
      ...(c.name === name ? [c] : []),
      ...all(c, name),
    ]),
  first = (n, name) => all(n, name)[0],
  txt = (n, name) => first(n, name)?.text || "";
export function extractReferences(line, patterns = []) {
  const refs = [line.reference, line.chequeNumber];
  for (const pattern of patterns) {
    if (
      typeof pattern !== "string" ||
      pattern.length > 120 ||
      /[|*]/.test(pattern) ||
      /\)[+*{]|\([^)]*[+*][^)]*\)[+*{]/.test(pattern) ||
      /\(\?/.test(pattern)
    )
      fail("Unsafe reference regex: use a simple bounded capture");
    let re;
    try {
      re = new RegExp(pattern, "gi");
    } catch {
      fail("Invalid reference regex");
    }
    for (const m of String(line.description || "")
      .slice(0, 1000)
      .matchAll(re)) {
      refs.push(m[1] || m[0]);
      if (refs.length >= 50) break;
    }
  }
  for (const m of String(line.description || "").matchAll(
    /\bCHQ\s*[-/]?\s*(\d{6})\b/gi,
  ))
    refs.push(m[1]);
  for (const m of String(line.description || "").matchAll(
    /\b(?:PAY|INV|RCPT|RCT|TT|DS|CHQ)[\s\-/]*[A-Z0-9][A-Z0-9\-/]*/gi,
  ))
    refs.push(m[0]);
  return [...new Set(refs.filter(Boolean).map(normalizeReference))];
}
export function normalizedLine(bank, row) {
  date(row.date);
  if (!Number.isSafeInteger(row.amountMinor) || !row.amountMinor)
    fail("A nonzero signed amount is required");
  const narrative = String(row.description || "")
    .trim()
    .slice(0, 1000);
  if (!narrative) fail("Narrative is required");
  const line = {
    ...row,
    bankAccountId: bank.id,
    description: narrative,
    narrative_norm: narrative.toUpperCase().replace(/\s+/g, " "),
    reference: String(row.reference || "")
      .trim()
      .toUpperCase(),
    currencyCode: row.currencyCode || bank.currencyCode || "LKR",
    status: "UNMATCHED",
  };
  if (bank.currencyCode && line.currencyCode !== bank.currencyCode)
    fail("Statement currency differs from bank currency");
  line.extracted_refs = extractReferences(line, bank.referencePatterns || []);
  line.line_hash = hash([
    bank.id,
    line.date,
    line.amountMinor,
    line.narrative_norm,
    row.runningBalanceMinor ?? null,
  ]);
  line.fingerprint = line.line_hash;
  line.creditMinor = Math.max(0, line.amountMinor);
  line.debitMinor = Math.max(0, -line.amountMinor);
  return line;
}
export async function parseStatement(bank, b) {
  const format = String(b.format || "CSV").toUpperCase(),
    mapping = b.mapping || bank.columnMapping || {};
  let raw = [],
    opening = b.openingBalanceMinor,
    closing = b.closingBalanceMinor,
    accountCurrency = bank.currencyCode || "LKR";
  const bytes = b.fileBase64
    ? Buffer.from(b.fileBase64, "base64")
    : Buffer.from(String(b.content || ""));
  if (!bytes.length || bytes.length > 3 * 1024 * 1024)
    fail("Upload a statement no larger than 3 MiB");
  const content = bytes.toString("utf8").replace(/^\uFEFF/, "");
  if (["CSV", "XLSX"].includes(format)) {
    let matrix;
    if (format === "CSV") matrix = csv(content);
    else {
      let inflated = 0;
      for (let i = 0; i < bytes.length - 46; i++)
        if (bytes.readUInt32LE(i) === 0x02014b50)
          inflated += bytes.readUInt32LE(i + 24);
      if (inflated > 30 * 1024 * 1024)
        fail("Excel expanded contents exceed 30 MiB");
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(bytes);
      const sheet = book.getWorksheet(b.sheetName) || book.worksheets[0];
      if (!sheet) fail("Workbook has no sheets");
      matrix = [];
      sheet.eachRow((row) =>
        matrix.push(row.values.slice(1).map((v) => v?.result ?? v?.text ?? v)),
      );
    }
    if (matrix.length > 5001) fail("Import at most 5000 statement lines");
    const headers = matrix[0].map((x) => String(x || "").trim());
    const get = (row, key) => {
      const column = mapping[key] ?? key;
      const idx =
        typeof column === "number"
          ? column
          : headers.findIndex(
              (h) => h.toLowerCase() === String(column).toLowerCase(),
            );
      return row[idx];
    };
    raw = matrix.slice(1).map((row, i) => ({
      row: i + 2,
      _parse: () => {
        const debit = money(get(row, "debit")),
          credit = money(get(row, "credit"));
        if (debit < 0 || credit < 0 || (debit && credit))
          fail("Use one nonnegative Debit or Credit");
        return {
          date: parseDate(get(row, "date"), mapping.dateFormat || "YYYY-MM-DD"),
          valueDate: get(row, "valueDate")
            ? parseDate(
                get(row, "valueDate"),
                mapping.dateFormat || "YYYY-MM-DD",
              )
            : null,
          description: String(get(row, "description") || ""),
          reference: String(get(row, "reference") || ""),
          chequeNumber: String(get(row, "chequeNumber") || ""),
          amountMinor: mapping.amount
            ? money(get(row, "amount"))
            : credit - debit,
          runningBalanceMinor:
            get(row, "runningBalance") !== undefined &&
            get(row, "runningBalance") !== ""
              ? money(get(row, "runningBalance"))
              : null,
        };
      },
    }));
  } else if (["MT940", "MT942"].includes(format)) {
    let line;
    for (const field of content.split(/\r?\n(?=:)/)) {
      const m = field.match(/^:(\d{2}[A-Z]?):([\s\S]*)$/);
      if (!m) continue;
      const [_, tag, value] = m;
      if (/^6[02][FM]$/.test(tag)) {
        const x = value.match(/^([CD])(\d{6})([A-Z]{3})([\d,\.]+)/);
        if (!x) fail("Invalid MT balance");
        const amount = money(x[4].replace(",", ".")) * (x[1] === "D" ? -1 : 1);
        accountCurrency = x[3];
        if (tag.startsWith("60")) opening = amount;
        else closing = amount;
      }
      if (tag === "61") {
        const x = value.match(
          /^(\d{6})(?:\d{4})?(R?[CD])(?:[A-Z])?([\d,\.]+)(?:N|F)(.{3})([^\r\n]*)/,
        );
        if (!x) fail("Invalid MT transaction");
        const yy = Number(x[1].slice(0, 2)),
          dateText = `${yy >= 70 ? "19" : "20"}${x[1].slice(0, 2)}-${x[1].slice(2, 4)}-${x[1].slice(4, 6)}`;
        let sign = x[2].endsWith("C") ? 1 : -1;
        if (x[2].startsWith("R")) sign *= -1;
        line = {
          date: dateText,
          amountMinor: money(x[3].replace(",", ".")) * sign,
          reference: x[5].split("//")[0].trim(),
          description: x[4] + " " + x[5],
          currencyCode: accountCurrency,
        };
        raw.push({ row: raw.length + 1, _parse: () => ({ ...line }) });
        raw.at(-1)._parse = (
          (snapshot) => () =>
            snapshot
        )({ ...line });
      }
      if (tag === "86" && raw.length) {
        const r = raw.at(-1)._parse();
        r.description += " " + value.replace(/\r?\n/g, " ");
        raw.at(-1)._parse = () => r;
      }
    }
  } else if (["CAMT053", "CAMT.053"].includes(format)) {
    const tree = xml(content),
      statements = all(tree, "Stmt");
    if (statements.length !== 1)
      fail("Upload one CAMT statement/account at a time");
    const st = statements[0];
    accountCurrency = txt(first(st, "Acct") || st, "Ccy") || accountCurrency;
    for (const bal of all(st, "Bal")) {
      const code = txt(bal, "Cd"),
        amount =
          money(txt(bal, "Amt")) * (txt(bal, "CdtDbtInd") === "DBIT" ? -1 : 1);
      if (code === "OPBD") opening = amount;
      if (code === "CLBD") closing = amount;
    }
    raw = all(st, "Ntry").map((n, i) => ({
      row: i + 1,
      _parse: () => {
        const amount = first(n, "Amt"),
          credit = txt(n, "CdtDbtInd") === "CRDT";
        const booking = first(n, "BookgDt"),
          valueDate = first(n, "ValDt");
        return {
          date: (txt(booking || n, "Dt") || txt(booking || n, "DtTm")).slice(
            0,
            10,
          ),
          valueDate: (txt(valueDate || n, "Dt") || "").slice(0, 10) || null,
          amountMinor: money(amount?.text) * (credit ? 1 : -1),
          currencyCode: amount?.attrs.Ccy || accountCurrency,
          reference: txt(n, "AcctSvcrRef") || txt(n, "EndToEndId"),
          description:
            [
              ...all(n, "Ustrd").map((x) => x.text),
              txt(n, "AddtlNtryInf"),
              ...all(n, "Nm").map((x) => x.text),
              ...all(n, "EndToEndId").map((x) => x.text),
            ]
              .filter(Boolean)
              .join(" ") || txt(n, "AcctSvcrRef"),
        };
      },
    }));
  } else fail("Supported formats: CSV, XLSX, MT940, MT942, CAMT.053");
  if (!raw.length) fail("Statement contains no transactions");
  if (raw.length > 5000) fail("Import at most 5000 lines");
  const lines = [],
    errors = [];
  for (const row of raw)
    try {
      lines.push(normalizedLine(bank, { ...row._parse(), rowNumber: row.row }));
    } catch (e) {
      errors.push({ row: row.row, message: e.message });
    }
  // 2.5: two genuine transactions can look identical (same day, amount and narrative).
  // The second and later copies inside one file get their own identity; importing the same file again still finds nothing new.
  const seen = new Map();
  for (const l of lines) {
    const n = (seen.get(l.line_hash) || 0) + 1;
    seen.set(l.line_hash, n);
    if (n > 1) l.fingerprint = l.line_hash = hash([l.line_hash, n]);
  }
  if (opening != null && closing != null) {
    numBalance(opening);
    numBalance(closing);
    if (opening + lines.reduce((n, l) => n + l.amountMinor, 0) !== closing)
      fail(
        "Statement does not balance: opening + valid lines must equal closing",
      );
  }
  return {
    format,
    mapping,
    openingBalanceMinor: opening ?? null,
    closingBalanceMinor: closing ?? null,
    lines,
    errors,
    fileName: String(b.fileName || `statement.${format.toLowerCase()}`).slice(
      0,
      200,
    ),
    originalBase64: bytes.toString("base64"),
  };
}
function numBalance(n) {
  if (!Number.isSafeInteger(n)) fail("Balances must be integer minor units");
}
