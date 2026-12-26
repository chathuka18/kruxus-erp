// 2.6: reads a bank statement as the bank exports it. The file type, the heading
// row, the columns, the date style and the balances are worked out from the file.
import ExcelJS from "exceljs";
import { fail } from "./db.js";

const WORDS = {
  date: ["transaction date", "txn date", "tran date", "trans date", "posting date", "post date", "entry date", "booking date", "date"],
  valueDate: ["value date", "val date", "effective date"],
  description: ["transaction description", "transaction details", "description", "particulars", "narration", "narrative", "details", "remarks", "transaction"],
  reference: ["reference no", "reference number", "ref no", "ref number", "transaction ref", "reference", "ref", "instrument no", "transaction id"],
  chequeNumber: ["cheque no", "cheque number", "chq no", "chq number", "check no", "cheque", "chq"],
  debit: ["debit amount", "withdrawal amount", "debit", "withdrawals", "withdrawal", "money out", "paid out", "payments", "dr amount", "dr"],
  credit: ["credit amount", "deposit amount", "credit", "deposits", "deposit", "money in", "paid in", "receipts", "cr amount", "cr"],
  amount: ["transaction amount", "txn amount", "amount"],
  sign: ["dr/cr", "cr/dr", "debit/credit", "type", "d/c", "dc", "indicator"],
  balance: ["running balance", "closing balance", "available balance", "ledger balance", "book balance", "balance"],
};
const clean = (v) => String(v instanceof Date ? v.toISOString().slice(0, 10) : v ?? "").replace(/\s+/g, " ").trim();
const head = (v) => clean(v).toLowerCase().replace(/\((lkr|rs\.?|usd|[a-z]{3})\)/g, "").replace(/[.:*#]/g, "").trim();
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, "0");

export function sniff(bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return "XLSX";
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) fail("This is an old Excel file (.xls). Save it as .xlsx or CSV and try again");
  if (bytes.subarray(0, 5).toString() === "%PDF-") fail("A PDF statement cannot be read. Download the statement from the bank as Excel or CSV");
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  if (/(^|\n):(20|25|60F|60M):/.test(text)) return /(^|\n):6[02][FM]:/.test(text) ? "MT940" : "MT942";
  if (/<(\w+:)?BkToCstmrStmt/.test(text)) return "CAMT053";
  return "CSV";
}
export function table(text) {
  const sample = text.split(/\r?\n/).slice(0, 40).join("\n");
  const sep = [",", ";", "\t", "|"].map((c) => [c, sample.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (c === sep && !quoted) { row.push(cell); cell = ""; }
    else if ((c === "\n" || c === "\r") && !quoted) { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows;
}
async function workbook(bytes) {
  let inflated = 0;
  for (let i = 0; i < bytes.length - 46; i++) if (bytes.readUInt32LE(i) === 0x02014b50) inflated += bytes.readUInt32LE(i + 24);
  if (inflated > 30 * 1024 * 1024) fail("The expanded Excel file is larger than 30 MiB");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const value = (v) => (v && typeof v === "object" && !(v instanceof Date) ? v.result ?? v.text ?? (v.richText || []).map((x) => x.text).join("") : v);
  return book.worksheets.map((ws) => { const rows = []; ws.eachRow((r) => rows.push(Array.from({ length: r.cellCount }, (_, i) => value(r.getCell(i + 1).value)))); return rows; }).sort((a, b) => b.length - a.length)[0] || [];
}
// 1,250.00 · (1,250.00) · 1250.00 DR · LKR 1,250 · -1,250.00 · 1.250,00
export function amount(v) {
  if (typeof v === "number") return Math.round(v * 100);
  let t = clean(v).toUpperCase();
  if (!t || /^[-–—]+$/.test(t)) return null;
  const minus = /^\(.*\)$/.test(t) || /-$/.test(t) || /^-/.test(t) || /\bDR\.?$/.test(t);
  t = t.replace(/[()\s]/g, "").replace(/(DR|CR)\.?$/, "").replace(/^[+-]|-$/g, "").replace(/^(LKR|RS\.?|USD|EUR|GBP|AUD|SGD|INR)/, "").replace(/^[+-]/, "");
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d+,\d{1,2}$/.test(t) && !/^\d{1,3},\d{3}$/.test(t)) t = t.replace(",", ".");
  else t = t.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined;
  const n = Math.round(Number(t) * 100);
  return minus ? -n : n;
}
function parts(v) {
  if (v instanceof Date) return { iso: v.toISOString().slice(0, 10) };
  if (typeof v === "number" && v > 30000 && v < 80000) return { iso: new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10) };
  const t = clean(v).replace(/[T ]\d{1,2}:\d{2}.*$/, "");
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/) || t.match(/^(20\d{2})(\d{2})(\d{2})$/);
  if (m) return { y: +m[1], a: +m[2], b: +m[3], order: "YMD" };
  m = t.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/., ]*(\d{2,4})$/);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return { y: +m[3], m: MONTHS[m[2].slice(0, 3).toLowerCase()], d: +m[1] };
  m = t.match(/^([A-Za-z]{3,9})[-/. ](\d{1,2})[-/., ]+(\d{2,4})$/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return { y: +m[3], m: MONTHS[m[1].slice(0, 3).toLowerCase()], d: +m[2] };
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) return { y: +m[3], a: +m[1], b: +m[2] };
  return null;
}
function iso(p, monthFirst) {
  if (!p) return null;
  if (p.iso) return p.iso;
  const y = p.y < 100 ? 2000 + p.y : p.y;
  const [m, d] = p.m ? [p.m, p.d] : p.order === "YMD" ? [p.a, p.b] : monthFirst ? [p.a, p.b] : [p.b, p.a];
  if (m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
export function columns(rows) {
  let best = null;
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const cells = (rows[i] || []).map(head), map = {}, taken = new Set();
    // the most specific heading wins: "Transaction Date" before "Date", "Value Date" never becomes the date
    for (const key of ["valueDate", "chequeNumber", "sign", "date", "reference", "debit", "credit", "balance", "amount", "description"]) {
      let at = -1;
      for (const w of WORDS[key]) { at = cells.findIndex((c, n) => c === w && !taken.has(n)); if (at >= 0) break; }
      if (at < 0) for (const w of WORDS[key].filter((x) => x.length > 3)) { at = cells.findIndex((c, n) => c && c.length < 40 && !taken.has(n) && (c.startsWith(w) || c.endsWith(w))); if (at >= 0) break; }
      if (at >= 0) { map[key] = at; taken.add(at); }
    }
    if (map.date === undefined && map.valueDate !== undefined) { map.date = map.valueDate; delete map.valueDate; }
    if (map.description === undefined && map.reference !== undefined) { map.description = map.reference; }
    const money = map.debit !== undefined && map.credit !== undefined ? 3 : map.amount !== undefined ? 2 : 0;
    const score = map.date === undefined || !money || map.description === undefined ? 0 : 4 + money + Object.keys(map).length;
    if (score > (best?.score || 0)) best = { score, row: i, map };
  }
  return best;
}
// Every transaction as { date, description, reference, chequeNumber, amountMinor, balanceMinor }.
export function readTable(rows, given) {
  const found = given ? { row: given.headerRow ?? 0, map: given.map } : columns(rows);
  if (!found) return null;
  const { map } = found, body = rows.slice(found.row + 1), dates = body.map((r) => parts(r?.[map.date])).filter((p) => p && p.a !== undefined && p.order !== "YMD");
  // day first unless the file itself proves otherwise
  const monthFirst = dates.some((p) => p.b > 12) && !dates.some((p) => p.a > 12);
  const out = [], skipped = [];
  body.forEach((r, i) => {
    if (!r || !r.some((c) => clean(c))) return;
    const n = found.row + 2 + i, when = iso(parts(r[map.date]), monthFirst), text = clean(r[map.description]);
    const debit = map.debit === undefined ? null : amount(r[map.debit]), credit = map.credit === undefined ? null : amount(r[map.credit]);
    let value = map.debit !== undefined && map.credit !== undefined ? (credit ? Math.abs(credit) : 0) - (debit ? Math.abs(debit) : 0) : amount(r[map.amount]);
    if (value && map.sign !== undefined && map.debit === undefined) { const g = clean(r[map.sign]).toUpperCase(); if (/^(D|DR|DEBIT|W|WITHDRAWAL)/.test(g)) value = -Math.abs(value); else if (/^(C|CR|CREDIT|DEPOSIT)/.test(g)) value = Math.abs(value); }
    const balance = map.balance === undefined ? null : amount(r[map.balance]);
    if (!when) {
      // the narrative continues on the next row, or this is a heading, total or footer
      if (text && !value && !balance && out.length && clean(r[map.date]) === "") out.at(-1).description = (out.at(-1).description + " " + text).slice(0, 1000);
      else if (value) skipped.push({ row: n, message: `No date: ${text || clean(r[map.date])}` });
      return;
    }
    if (!value) { if (/^(opening|balance b|brought forward|b\/f)/i.test(text) && balance != null) out.openingMinor = balance; else if (value === undefined) skipped.push({ row: n, message: `Amount not readable: ${text}` }); return; }
    out.push({ rowNumber: n, date: when, description: text || clean(r[map.reference]) || "Bank transaction", reference: clean(r[map.reference]), chequeNumber: clean(r[map.chequeNumber]).replace(/^0+$/, ""), amountMinor: value, balanceMinor: balance ?? null });
  });
  if (!out.length) return null;
  // oldest first, whatever order the bank uses
  if (out[0].date > out.at(-1).date || (out.length > 1 && out[0].date === out.at(-1).date && follows([...out].reverse()) && !follows(out))) { const o = out.openingMinor; out.reverse(); out.openingMinor = o; }
  const checked = follows(out);
  return { lines: out, skipped, map, headerRow: found.row, monthFirst, openingMinor: out[0].balanceMinor != null && checked ? out[0].balanceMinor - out[0].amountMinor : out.openingMinor ?? null, closingMinor: checked ? out.at(-1).balanceMinor : null, headers: (rows[found.row] || []).map(clean) };
}
const follows = (l) => l.every((x) => x.balanceMinor != null) && l.every((x, i) => !i || l[i - 1].balanceMinor + x.amountMinor === x.balanceMinor);

// Account numbers printed on the statement, to be sure it belongs to the account it is loaded into.
export function accountNumbers(text) { return [...new Set((String(text).match(/\d[\d\- ]{6,22}\d/g) || []).map((x) => x.replace(/\D/g, "")).filter((x) => x.length >= 8))]; }

export async function read(bytes, given) {
  if (!bytes.length || bytes.length > 3 * 1024 * 1024) fail("The statement file must not be larger than 3 MiB");
  const format = sniff(bytes);
  if (!["CSV", "XLSX"].includes(format)) {
    const text = bytes.toString("utf8");
    const own = format.startsWith("MT") ? text.match(/(^|\n):25:([^\r\n]+)/)?.[2] || "" : [...text.matchAll(/<(?:\w+:)?(?:IBAN|Id)>([^<]{6,34})</g)].map((m) => m[1]).slice(0, 4).join(" , ");
    return { format, accounts: accountNumbers(own) };
  }
  const rows = format === "XLSX" ? await workbook(bytes) : table(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  if (rows.length > 5100) fail("Import at most 5,000 statement lines at a time");
  const t = readTable(rows, given);
  const top = rows.slice(0, t ? t.headerRow : 15).map((r) => (r || []).map((c) => (typeof c === "number" ? String(c) : clean(c))).join(" , ")).join("\n");
  return { format, accounts: accountNumbers(top), table: t, sample: rows.slice(0, 12).map((r) => (r || []).slice(0, 12).map(clean)) };
}
