import { yearOf, companyOf } from "./fiscal.js";
import { localDay } from "./values.js";
// Sequence (numbering) maintenance. Every numbered document type has a sequence
// record per company: auto or manual numbering, prefix/suffix, padding, editable
// next number, and the IRD tax-invoice serial format (YYMMM_QQQQ_XXXXX) with
// optional monthly or yearly restart. Numbers are taken inside the posting
// transaction, so a failed save never consumes a number.
import { fail } from "./db.js";
import { SEQ_ENTRIES } from "./journals.js";

const M = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
// code: [description, default prefix, legacy prefix, collection, number field, group]
export const SEQUENCES = {
  AR_INVOICE: ["AR invoice", "INV", "INV", "documents", "number", "Receivables"],
  AR_DEBIT_MEMO: ["AR debit memo", "DM", "DM", "documents", "number", "Receivables"],
  AR_CASH_SALE: ["Cash sale", "CS", "CS", "documents", "number", "Receivables"],
  AR_CREDIT_MEMO: ["AR credit memo", "CM", "CM", "credits", "number", "Receivables"],
  AR_RECEIPT: ["Customer receipt", "RCPT", "RCPT", "settlements", "number", "Receivables"],
  AR_PREPAYMENT: ["Customer prepayment", "PRE", "PRE", "advances", "number", "Receivables"],
  AR_APPLICATION: ["AR application", "APP", "APP", "applications", "number", "Receivables"],
  AP_BILL: ["AP invoice (supplier bill)", "SI", "BILL", "documents", "number", "Payables"],
  AP_CREDIT_ADJ: ["AP credit adjustment", "CADJ", "CADJ", "documents", "number", "Payables"],
  AP_DEBIT_MEMO: ["AP debit memo", "DADJ", "DADJ", "credits", "number", "Payables"],
  AP_PAYMENT: ["Supplier payment", "PAY", "PAY", "settlements", "number", "Payables"],
  AP_PREPAYMENT: ["Supplier prepayment", "SPRE", "SPRE", "advances", "number", "Payables"],
  AP_APPLICATION: ["AP application", "APA", "APP", "applications", "number", "Payables"],
  SALES_QUOTE: ["Sales quote", "QT", "QT", "orders", "number", "Sales"],
  SALES_ORDER: ["Sales order", "SO", "SO", "orders", "number", "Sales"],
  DELIVERY: ["Delivery / shipment", "DN", "DN", "fulfillments", "number", "Sales"],
  GOODS_ISSUE: ["Goods issue note (GIN)", "GIN", "GIN", "dispatches", "number", "Sales"],
  PURCHASE_REQUISITION: ["Purchase requisition", "PR", "PR", "requisitions", "number", "Purchasing"],
  PURCHASE_ORDER: ["Purchase order", "PO", "PO", "orders", "number", "Purchasing"],
  GOODS_RECEIPT: ["Goods receipt (GRN)", "GRN", "GRN", "fulfillments", "number", "Purchasing"],
  PRODUCTION: ["Production order", "MO", "PB", "productionBatches", "number", "Manufacturing"],
  PROJECT_JOB: ["Project / job", "JOB", null, "jobs", "number", "Projects"],
  IOU: ["Employee IOU", "IOU", null, "ious", "number", "Projects"],
  TIMESHEET: ["Timesheet", "TS", null, "timesheets", "number", "Projects"],
  JOB_ISSUE: ["Material issue to job", "MIJ", null, "jobIssues", "number", "Projects"],
  JOB_ALLOCATION: ["Job cost allocation", "JCA", null, "jobAllocations", "number", "Projects"],
  AR_WRITE_OFF: ["Balance write-off", "WO", null, "arWriteOffs", "number", "Receivables"],
  CASH_TRANSACTION: ["Cash transaction", "CT", null, "cashTransactions", "number", "Banking"],
  FUND_TRANSFER: ["Fund transfer", "FT", null, "fundTransfers", "number", "Banking"],
  FIXED_ASSET: ["Fixed asset number", "FA", null, "assets", "code", "Fixed assets"],
  FA_DEPRECIATION: ["Depreciation run", "DEP", null, "faDepreciationRuns", "number", "Fixed assets"],
  TAX_INVOICE: ["Tax invoice serial (IRD)", "", null, "documents", "taxInvoiceNumber", "Tax"],
  TAX_CREDIT_NOTE: ["Tax credit note serial (IRD)", "", null, "credits", "taxCreditNoteNumber", "Tax"],
  ...SEQ_ENTRIES,
};
// Older call sites pass these keys.
export const SERIES = {
  INVOICE: "AR_INVOICE", DEBIT_MEMO: "AR_DEBIT_MEMO", CASH_SALE: "AR_CASH_SALE", BILL: "AP_BILL", CREDIT_ADJ: "AP_CREDIT_ADJ",
  AR_CREDIT: "AR_CREDIT_MEMO", AP_CREDIT: "AP_DEBIT_MEMO", AR_RECEIPT: "AR_RECEIPT", AP_PAYMENT: "AP_PAYMENT",
  AR_ADVANCE: "AR_PREPAYMENT", AP_ADVANCE: "AP_PREPAYMENT", QUOTE: "SALES_QUOTE", SALES: "SALES_ORDER", PURCHASE: "PURCHASE_ORDER",
  REQUISITION: "PURCHASE_REQUISITION", AP_RECEIPT: "GOODS_RECEIPT", AR_DELIVERY: "DELIVERY", DISPATCH: "GOODS_ISSUE", BATCH: "PRODUCTION",
  APPLICATION: "AR_APPLICATION", AR_APPLICATION: "AR_APPLICATION", AP_APPLICATION: "AP_APPLICATION",
};
const TAX = new Set(["TAX_INVOICE", "TAX_CREDIT_NOTE"]);

async function legacyCounter(s, prefix) {
  if (!prefix) return 0;
  const r = await s.collection("numberSeries").findOne({ _id: `${s.companyId}:${prefix}` }, { session: s.session });
  return r?.value || 0;
}
// Default definition; a company that already numbered documents in 1.6 continues
// its old series (e.g. INV-000012 → INV-000013) instead of restarting.
export async function defaults(s, code) {
  const [name, prefix, legacy, collection, field, group] = SEQUENCES[code];
  const used = await legacyCounter(s, legacy);
  if (TAX.has(code))
    return { code, name, group, collection, field, mode: "AUTO", format: "IRD", prefix: "", suffix: "", padding: 5, nextNumber: 1, classCode: code === "TAX_INVOICE" ? "INV1" : "CRN1", reset: "YEARLY", period: "", isActive: true };
  return { code, name, group, collection, field, mode: "AUTO", format: "STANDARD", prefix: used ? `${legacy}-` : prefix, suffix: "", padding: used ? 6 : code.startsWith("JOURNAL_") ? 6 : 4, nextNumber: used + 1, classCode: "", reset: "NEVER", period: "", isActive: true };
}
export async function listSequences(s) {
  const saved = await s.all("sequences");
  const out = [];
  for (const code of Object.keys(SEQUENCES)) {
    const row = saved.find((x) => x.code === code) || { ...(await defaults(s, code)), id: null };
    out.push({ ...row, preview: format(row, row.nextNumber, localDay()) });
  }
  return out;
}
export function format(seq, n, when) {
  const pad = String(n).padStart(seq.padding || 1, "0");
  if (seq.format === "IRD") {
    const d = new Date((when || localDay()) + "T00:00:00Z");
    return `${String(d.getUTCFullYear()).slice(2)}${M[d.getUTCMonth()]}_${seq.classCode}_${pad}`;
  }
  return `${seq.prefix || ""}${pad}${seq.suffix || ""}`;
}
// a yearly series restarts with the financial year; tax serials keep the calendar year
const periodKey = (seq, when, company) => (seq.reset === "MONTHLY" ? when.slice(0, 7) : seq.reset === "YEARLY" ? (company ? String(yearOf(company, when)) : when.slice(0, 4)) : "");

async function load(s, code) {
  if (!SEQUENCES[code]) fail(`Unknown number sequence ${code}`);
  const row = (await s.all("sequences", { code }))[0];
  return row || (await s.add("sequences", await defaults(s, code)));
}
async function exists(s, seq, value) {
  return (await s.all(seq.collection)).some((r) => r[seq.field] === value);
}
export async function sequenceMode(s, code) {
  return (await s.all("sequences", { code }))[0]?.mode || "AUTO";
}
/** Returns the next number for a sequence; in MANUAL mode the user's number is validated and used. */
export async function nextNumber(s, code, opts = {}) {
  const seq = await load(s, code);
  if (seq.isActive === false) fail(`The ${seq.name} sequence is inactive. Activate it under Sequence numbering.`);
  if (seq.mode === "MANUAL" && !TAX.has(code)) {
    const value = String(opts.manual || "").trim();
    if (!value) fail(`${seq.name} numbering is manual: enter the document number`);
    if (value.length > 40 || /\s/.test(value)) fail("Document numbers have no spaces and at most 40 characters");
    if (await exists(s, seq, value)) fail(`${value} is already used`, 409);
    return value;
  }
  const when = String(opts.date || localDay()).slice(0, 10);
  let n = seq.nextNumber || 1;
  const key = periodKey(seq, when, seq.reset === "YEARLY" && !TAX.has(code) ? await companyOf(s) : null);
  if (key && seq.period && key !== seq.period) n = 1;
  let value = format(seq, n, when);
  for (let guard = 0; (await exists(s, seq, value)) && guard < 5000; guard++) value = format(seq, ++n, when);
  await s.set("sequences", seq.id, { nextNumber: n + 1, period: key || seq.period || "", lastNumber: value, lastUsedAt: new Date().toISOString() });
  return value;
}
export async function saveSequence(s, b) {
  if (!SEQUENCES[b.code]) fail("Unknown sequence");
  const current = (await s.all("sequences", { code: b.code }))[0];
  const base = current || (await defaults(s, b.code));
  const tax = TAX.has(b.code);
  const row = {
    mode: tax ? "AUTO" : b.mode === "MANUAL" ? "MANUAL" : "AUTO",
    format: tax ? "IRD" : b.format === "IRD" ? "IRD" : "STANDARD",
    prefix: String(b.prefix ?? base.prefix ?? "").trim(),
    suffix: String(b.suffix ?? base.suffix ?? "").trim(),
    padding: Number(b.padding ?? base.padding),
    nextNumber: Number(b.nextNumber ?? base.nextNumber),
    classCode: String(b.classCode ?? base.classCode ?? "").trim().toUpperCase(),
    reset: ["NEVER", "MONTHLY", "YEARLY"].includes(b.reset) ? b.reset : base.reset || "NEVER",
    isActive: b.isActive !== false,
  };
  if (/\s/.test(row.prefix + row.suffix) || row.prefix.length > 20 || row.suffix.length > 20) fail("Prefix and suffix: up to 20 characters, no spaces");
  if (!Number.isInteger(row.padding) || row.padding < 1 || row.padding > 10) fail("Digits must be between 1 and 10");
  if (!Number.isInteger(row.nextNumber) || row.nextNumber < 1) fail("Next number must be a whole number of 1 or more");
  if (row.format === "IRD" && !/^(?=.*\d)[A-Z0-9]{1,15}$/.test(row.classCode))
    fail("IRD classification code (QQQQ): 1–15 letters/digits with at least one digit, e.g. HO01");
  const preview = format({ ...base, ...row }, row.nextNumber, localDay());
  if (preview.length > 40) fail("The formatted number would exceed 40 characters");
  if (row.mode === "AUTO" && (await exists(s, base, preview))) fail(`${preview} is already used. Choose a higher next number.`, 409);
  const saved = current ? await s.set("sequences", current.id, row) : await s.add("sequences", { ...base, ...row });
  await s.audit("SEQUENCE_CHANGED", saved.id, { code: b.code, before: current ? { prefix: current.prefix, nextNumber: current.nextNumber, mode: current.mode } : null, after: { prefix: row.prefix, nextNumber: row.nextNumber, mode: row.mode } });
  return { ...saved, preview };
}
