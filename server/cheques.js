// Cheque printing: layouts per bank (positions in millimetres), amount in
// words, print / reprint control and the link to the cheque register.
// A cheque is printed only for an outgoing payment whose payment method is
// CHEQUE and whose number was issued from the bank account's cheque book.
import { fail } from "./db.js";
import * as d from "./domain.js";
import { text, num, localDay } from "./values.js";

// ---------------------------------------------------------------- amount in words
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function under1000(n) {
  const h = Math.floor(n / 100), r = n % 100, out = [];
  if (h) out.push(`${ONES[h]} Hundred`);
  if (r) out.push(r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? "-" + ONES[r % 10] : ""));
  return out.join(" ");
}
export function words(n) {
  n = Math.floor(n);
  if (n === 0) return "Zero";
  const parts = [];
  for (const [size, name] of [[1e12, "Trillion"], [1e9, "Billion"], [1e6, "Million"], [1e3, "Thousand"], [1, ""]]) {
    const q = Math.floor(n / size);
    if (q) { parts.push(`${under1000(q)}${name ? " " + name : ""}`); n -= q * size; }
  }
  return parts.join(" ");
}
// "Fifty-Five Thousand One Hundred Only", "… and Cents Twenty-Five Only"
export function amountInWords(minor) {
  if (!Number.isInteger(minor) || minor <= 0) fail("Cheque amount must be positive");
  const major = Math.floor(minor / 100), cents = minor % 100;
  return `${words(major)}${cents ? ` and Cents ${words(cents)}` : ""} Only`;
}
const figures = (minor) => (minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------------------------------------------------------------- layouts
// Default: the standard Sri Lankan CTS cheque leaf, 174 × 89 mm. Date in
// boxes DD MM YY (the "20" of the year is pre-printed), A/C PAYEE crossing,
// payee line, amount in words, amount in figures, drawer name, voucher number
// and signature line. Every position can be moved per bank and calibrated
// with the X/Y offsets.
export const DEFAULT_LAYOUT = {
  code: "LK-CTS", name: "Sri Lanka CTS cheque 174 × 89 mm",
  widthMm: 174, heightMm: 89, offsetXmm: 0, offsetYmm: 0, fontSizePt: 10, dateFontSizePt: 12,
  dateXmm: 122, dateYmm: 7.5, datePitchMm: 6.35, yearXmm: 160.6, dateFormat: "DDMMYY",
  crossingXmm: 69.8, crossingYmm: 10.7, crossingWidthMm: 21, printCrossing: true, crossingText: "A/C PAYEE",
  payeeXmm: 15.1, payeeYmm: 20.2, payeeWidthMm: 140,
  wordsXmm: 20.1, wordsYmm: 30.3, wordsWidthMm: 118, words2Xmm: 6, words2Ymm: 36.6,
  figuresXmm: 161.6, figuresYmm: 36.7,
  drawerXmm: 138.3, drawerYmm: 49.7, printDrawer: true,
  voucherYmm: 53.6, printVoucher: true,
  signatureXmm: 134.8, signatureYmm: 66.4, signatureWidthMm: 52.6, signatureLabelXmm: 143.6, printSignature: true, signatureLabel: "Authorised Signatories",
  isActive: true,
};
const NUMERIC = Object.keys(DEFAULT_LAYOUT).filter((k) => typeof DEFAULT_LAYOUT[k] === "number");
const FLAGS = ["printCrossing", "printDrawer", "printVoucher", "printSignature"];
export async function seedLayout(s) {
  if ((await s.all("chequeLayouts")).length) return null;
  return s.add("chequeLayouts", { ...DEFAULT_LAYOUT });
}
export async function saveLayout(s, b, old) {
  const base = old || DEFAULT_LAYOUT;
  const row = { code: text(b.code ?? base.code, "Layout code", 40).toUpperCase(), name: text(b.name ?? base.name, "Layout name", 120), dateFormat: ["DDMMYY", "DDMMYYYY"].includes(b.dateFormat ?? base.dateFormat) ? b.dateFormat ?? base.dateFormat : "DDMMYY", crossingText: String(b.crossingText ?? base.crossingText).slice(0, 40), signatureLabel: String(b.signatureLabel ?? base.signatureLabel).slice(0, 60), isActive: (b.isActive ?? base.isActive) !== false };
  for (const k of NUMERIC) {
    const v = Number(b[k] ?? base[k]);
    if (!Number.isFinite(v) || v < -50 || v > 300) fail(`${k} must be a measurement in millimetres`);
    row[k] = Math.round(v * 100) / 100;
  }
  if (row.widthMm < 100 || row.heightMm < 50) fail("A cheque leaf is at least 100 × 50 mm");
  for (const k of FLAGS) row[k] = (b[k] ?? base[k]) !== false;
  if (!old && (await s.all("chequeLayouts", { code: row.code })).length) fail("A layout with this code exists");
  const saved = old ? await s.set("chequeLayouts", old.id, row) : await s.add("chequeLayouts", row);
  await s.audit(old ? "CHEQUE_LAYOUT_CHANGED" : "CHEQUE_LAYOUT_CREATED", saved.id);
  return saved;
}
async function layoutFor(s, bank) {
  if (bank?.chequeLayoutId) {
    const l = (await s.all("chequeLayouts", { id: Number(bank.chequeLayoutId) }))[0];
    if (l && l.isActive !== false) return l;
  }
  return (await s.all("chequeLayouts")).find((l) => l.isActive !== false) || DEFAULT_LAYOUT;
}

// ---------------------------------------------------------------- what can be printed
const SOURCES = {
  settlements: { label: "Supplier payment", ok: (r) => r.kind === "AP_PAYMENT" && r.status === "POSTED", party: "suppliers", amount: (r) => r.cashMinor ?? r.totalMinor - (r.withholdingMinor || 0), number: (r) => r.number },
  advances: { label: "Supplier prepayment", ok: (r) => r.kind === "AP_ADVANCE" && r.status !== "REVERSED", party: "suppliers", amount: (r) => r.totalMinor, number: (r) => r.number || `ADV-${r.id}` },
  cashTransactions: { label: "Cash transaction", ok: (r) => r.direction === "DISBURSEMENT" && r.status === "RELEASED", party: null, amount: (r) => r.amountMinor, number: (r) => r.number },
};
export async function chequeData(s, sourceType, id) {
  const src = SOURCES[sourceType];
  if (!src) fail("Cheques print from supplier payments, supplier prepayments or cash transactions");
  const r = await s.get(sourceType, id);
  if (!src.ok(r)) fail(`This ${src.label.toLowerCase()} is not a posted outgoing payment`);
  const ref = (r.bankReferenceId && (await s.all("bankReferences", { id: r.bankReferenceId }))[0]) || (await s.all("bankReferences", { journalId: r.journalId }))[0];
  if (!ref || ref.paymentMethod !== "CHEQUE" || !ref.chequeNumber) fail("Only payments made with the payment method CHEQUE have a cheque to print");
  const bank = ref.bankAccountId ? await s.get("bankAccounts", ref.bankAccountId) : null;
  if (!bank) fail("Cheques print only from a registered bank account");
  let payee = r.payee || "";
  if (src.party) {
    const p = await s.get(src.party, r.partyId);
    payee = p.chequePayeeName || p.name;
  }
  if (!payee) fail("Enter the payee (Paid to) on the transaction");
  const company = await s.db.collection("companies").findOne({ id: s.companyId });
  const amountMinor = src.amount(r);
  const prints = (await s.all("chequePrints", { sourceType, sourceId: r.id })).sort((a, b) => a.id - b.id);
  return {
    sourceType, sourceId: r.id, sourceLabel: src.label, voucherNumber: src.number(r), version: r.version,
    chequeNumber: ref.chequeNumber, bankAccount: { id: bank.id, code: bank.code, name: bank.name, accountNumber: bank.accountNumber },
    date: r.chequeDate || r.date, payee, amountMinor, amountWords: amountInWords(amountMinor), amountFigures: figures(amountMinor),
    drawer: (company.legalName || company.name || "").toUpperCase(), layout: await layoutFor(s, bank),
    prints: prints.map((p) => ({ id: p.id, at: p.createdAt, by: p.createdBy, reason: p.reason || "", crossed: p.crossed })),
    status: r.chequeStatus || (prints.length ? "PRINTED" : "NOT_PRINTED"),
  };
}
// Record a print. The first print needs banking write rights; a reprint also
// needs a reason and banking approval rights. A cancelled cheque never prints.
// When an approval map covers supplier payments, the payment must be approved first.
export async function recordPrint(s, b, { canApprove, gate }) {
  const data = await chequeData(s, b.sourceType, b.sourceId);
  const src = await s.get(b.sourceType, b.sourceId);
  const register = b.sourceType === "settlements" ? (await s.all("cheques", { settlementId: src.id }))[0] : null;
  if (register && ["CANCELLED", "BOUNCED"].includes(register.status)) fail(`Cheque ${data.chequeNumber} is ${register.status.toLowerCase()} and cannot be printed`);
  if (gate) await gate(s, src);
  const reprint = data.prints.length > 0;
  if (reprint) {
    if (!canApprove) fail("Reprinting a cheque needs banking approval rights", 403);
    text(b.reason, "Reason for reprinting (e.g. printer jam, leaf spoilt)", 300);
  }
  const chequeDate = b.chequeDate ? String(b.chequeDate).slice(0, 10) : data.date;
  if (chequeDate < String(src.date)) fail("A cheque cannot be dated before its payment");
  const crossed = b.crossed !== false;
  const p = await s.add("chequePrints", { sourceType: b.sourceType, sourceId: src.id, chequeNumber: data.chequeNumber, bankAccountId: data.bankAccount.id, amountMinor: data.amountMinor, payee: data.payee, chequeDate, crossed, reason: reprint ? String(b.reason).slice(0, 300) : "", reprint });
  if (b.sourceType === "settlements" && !register)
    await s.add("cheques", { bankAccountId: data.bankAccount.id, settlementId: src.id, number: data.chequeNumber, payee: data.payee, date: chequeDate, amountMinor: data.amountMinor, status: "ISSUED" });
  await s.set(b.sourceType, src.id, { chequeStatus: "PRINTED", chequeDate, chequePrintCount: data.prints.length + 1, chequeApproved: true });
  await s.audit(reprint ? "CHEQUE_REPRINTED" : "CHEQUE_PRINTED", p.id, { chequeNumber: data.chequeNumber, sourceType: b.sourceType, sourceId: src.id, reason: p.reason });
  return { id: p.id, ...data, date: chequeDate, crossed, printNumber: data.prints.length + 1 };
}
export function testCheque(layout, company) {
  return { sourceLabel: "Test print", voucherNumber: "PV-TEST", chequeNumber: "000000", date: localDay(), payee: "SAMPLE PAYEE (PVT) LTD", amountMinor: 5510000, amountWords: amountInWords(5510000), amountFigures: figures(5510000), drawer: (company.legalName || company.name || "").toUpperCase(), layout, crossed: true, test: true };
}

// ---------------------------------------------------------------- register (2.5)
// Every cheque issued and received, read from the bank references of posted
// payments and receipts, so nothing has to be entered a second time.
export async function register(s, q = {}) {
  const dir = q.direction === "IN" ? "IN" : "OUT";
  const [refs, banks, journals, prints, entries, matches, suppliers, customers, lines] = await Promise.all(["bankReferences", "bankAccounts", "journals", "chequePrints", "cheques", "bankMatches", "suppliers", "customers", "bankLines"].map((k) => s.all(k)));
  const J = new Map(journals.map((j) => [j.id, j])), B = new Map(banks.map((x) => [x.id, x])), tables = {};
  for (const k of ["settlements", "advances", "cashTransactions"]) tables[k] = await s.all(k);
  const out = [];
  for (const r of refs.filter((x) => x.paymentMethod === "CHEQUE" && x.chequeNumber && x.direction === dir && x.journalId)) {
    let table = null, src = null;
    for (const [k, rows] of Object.entries(tables)) if ((src = rows.find((x) => x.bankReferenceId === r.id || (x.journalId === r.journalId && r.journalId)))) { table = k; break; }
    const party = src?.partyId && (dir === "OUT" ? suppliers : customers).find((x) => x.id === src.partyId);
    const match = matches.find((m) => m.status === "ACTIVE" && (m.erpItems || []).some((i) => i.journalId === r.journalId));
    const printed = prints.filter((p) => p.sourceType === table && p.sourceId === src?.id), entry = table === "settlements" ? entries.find((c) => c.settlementId === src.id) : null;
    const undone = r.status === "REVERSED" || ["REVERSED", "VOID", "VOIDED"].includes(src?.status);
    const status = dir === "OUT"
      ? entry?.status === "BOUNCED" ? "RETURNED" : undone ? "CANCELLED" : match ? "CLEARED" : printed.length ? "PRINTED" : "TO_PRINT"
      : undone ? (src?.returnedByBank ? "RETURNED" : "CANCELLED") : match ? "CLEARED" : "DEPOSITED";
    const row = { id: r.id, number: r.chequeNumber, date: printed.at(-1)?.chequeDate || src?.chequeDate || r.date, bankCode: B.get(r.bankAccountId)?.code || "", draweeBank: r.draweeBankCode || "", party: src?.payee || (dir === "OUT" && party?.chequePayeeName) || party?.name || J.get(r.journalId)?.memo || "", amountMinor: r.baseAmountMinor ?? r.amountMinor, status, clearedDate: (match && !undone && lines.find((l) => (match.bankLineIds || []).includes(l.id))?.date) || "", prints: printed.length, document: src?.number || J.get(r.journalId)?.batchNumber || "", sourceType: table, sourceId: src?.id || null };
    if ((!q.from || row.date >= q.from) && (!q.to || row.date <= q.to)) out.push(row);
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || String(b.number).localeCompare(String(a.number)));
}
