// KRUXUS 1.9 — standard ERP structure: classes, cash management, fixed assets,
// write-offs, ageing, attachments and Excel/CSV master import.
//
// Everything here sits on the same store, journal and numbering services as the
// rest of the system, so each document still posts its own GL entry.
import * as bankReference from "./bank-reference.js";
import * as subledger from "./subledger.js";
import * as amap from "./accounts-map.js";
import { fail } from "./db.js";
import * as d from "./domain.js";
import { nextNumber } from "./numbering.js";
import { num, positive, text, date, round } from "./values.js";
import * as platform from "./platform.js";

// ---------------------------------------------------------------- helpers
const iso = (x) => String(x || "").slice(0, 10);
const monthOf = (x) => iso(x).slice(0, 7);
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m = 1..12
const monthEnd = (period) => {
  if (!/^\d{4}-\d{2}$/.test(String(period || ""))) fail("Choose a period as YYYY-MM");
  const [y, m] = period.split("-").map(Number);
  return `${period}-${String(dim(y, m)).padStart(2, "0")}`;
};
const yes = (v) => v === true || /^(y|yes|true|1)$/i.test(String(v ?? "").trim());
const lineSide = (accountId, value, debit, description) => ({
  accountId: Number(accountId),
  [debit ? "debitMinor" : "creditMinor"]: value,
  ...(description ? { description } : {}),
});
async function baseCurrency(s) {
  return (await s.collection("companies").findOne({ id: s.companyId })).baseCurrency;
}
async function byCode(s, kind, code, what) {
  const c = String(code ?? "").trim();
  if (!c) return null;
  const rows = await s.all(kind, { code: c });
  const hit = rows[0] || (await s.all(kind)).find((r) => String(r.code).toUpperCase() === c.toUpperCase());
  if (!hit) fail(`${what || kind} code ${c} does not exist`);
  return hit;
}
// GL balance (debit − credit) for an account up to a date, from posted journals.
async function glBalance(s, accountIds, asOf) {
  const ids = new Set(accountIds.map(Number));
  let n = 0;
  for (const j of await s.all("journals"))
    if (!asOf || j.entryDate <= asOf)
      for (const l of j.lines) if (ids.has(l.accountId)) n += (l.debitMinor || 0) - (l.creditMinor || 0);
  return n;
}

// ---------------------------------------------------------------- master hooks
// Called from domain.master: `pre` before built-in validation (to apply class
// defaults), `post` just before the row is saved (validation of new masters).
export const SIMPLE_MASTERS = {
  customerClasses: "SALES",
  vendorClasses: "PURCHASES",
  paymentMethods: "BANKING",
  entryTypes: "BANKING",
  reasonCodes: "INVENTORY",
  itemClasses: "INVENTORY",
  deferralCodes: "FINANCE",
};
export async function preMaster(s, kind, row, old, b) {
  if (kind === "customers" && row.classId) {
    const c = await d.active(s, "customerClasses", row.classId);
    row.classId = c.id;
    if (!old && !b.controlAccountId && c.arAccountId) row.controlAccountId = c.arAccountId;
    if (b.termsDays == null && !old) row.termsDays = c.termsDays || 0;
    if (b.creditLimitMinor == null && !old && c.creditLimitMinor != null) row.creditLimitMinor = c.creditLimitMinor;
    if (!row.category) row.category = c.name;
  }
  if (kind === "suppliers" && row.classId) {
    const c = await d.active(s, "vendorClasses", row.classId);
    row.classId = c.id;
    if (!old && !b.controlAccountId && c.apAccountId) row.controlAccountId = c.apAccountId;
    if (b.termsDays == null && !old) row.termsDays = c.termsDays || 0;
    if (!row.category) row.category = c.name;
  }
  if (kind === "items" && row.itemClassId) {
    const c = await d.active(s, "itemClasses", row.itemClassId);
    row.itemClassId = c.id;
    if (!old) {
      for (const k of ["itemType", "costingMethod", "trackingMode", "unitOfMeasure", "purchaseUom", "inventoryAccountId", "salesAccountId", "cogsAccountId", "expenseAccountId", "taxRateId"])
        if ((b[k] == null || b[k] === "") && c[k] != null && c[k] !== "") row[k] = c[k];
      if (!b.itemClass && c.nature) row.itemClass = c.nature;
      if (!row.category) row.category = c.name;
    }
  }
}
export async function postMaster(s, kind, row, old) {
  const acct = async (key, type, required = true) => {
    if (row[key] == null || row[key] === "") {
      if (required) fail(`Choose ${key.replace(/Id$/, "").replace(/([A-Z])/g, " $1").toLowerCase()}`);
      row[key] = null;
      return;
    }
    row[key] = (await d.account(s, row[key], type)).id;
  };
  if (kind === "customerClasses") {
    await acct("arAccountId", "ASSET");
    row.termsDays = num(row.termsDays || 0, "Terms");
    row.creditLimitMinor = row.creditLimitMinor === "" || row.creditLimitMinor == null ? null : num(row.creditLimitMinor);
  }
  if (kind === "vendorClasses") {
    await acct("apAccountId", "LIABILITY");
    row.termsDays = num(row.termsDays || 0, "Terms");
  }
  if (kind === "paymentMethods") {
    row.code = row.code.toUpperCase();
    row.means = row.means || "TRANSFER";
    if (!["CASH", "CHEQUE", "TRANSFER", "CARD", "DIRECT_DEBIT"].includes(row.means)) fail("Means must be CASH, CHEQUE, TRANSFER, CARD or DIRECT_DEBIT");
    row.useInAR = row.useInAR !== false;
    row.useInAP = row.useInAP !== false;
  }
  if (kind === "entryTypes") {
    row.code = row.code.toUpperCase();
    if (!["RECEIPT", "DISBURSEMENT"].includes(row.direction)) fail("Direction must be RECEIPT or DISBURSEMENT");
    await acct("offsetAccountId");
    const a = await s.get("accounts", row.offsetAccountId);
    if (a.isCashAccount) fail("Use a fund transfer to move money between cash accounts");
  }
  if (kind === "reasonCodes") {
    row.code = row.code.toUpperCase();
    row.usage = row.usage || "ADJUSTMENT";
    if (!["RECEIPT", "ISSUE", "ADJUSTMENT"].includes(row.usage)) fail("Usage must be RECEIPT, ISSUE or ADJUSTMENT");
    await acct("accountId");
  }
  if (kind === "itemClasses") {
    row.itemType = row.itemType || "STOCK";
    if (!["STOCK", "SERVICE"].includes(row.itemType)) fail("Item type must be STOCK or SERVICE");
    row.costingMethod = row.costingMethod || "WAC";
    if (!["WAC", "FIFO"].includes(row.costingMethod)) fail("Costing must be WAC or FIFO");
    row.trackingMode = row.trackingMode || "NONE";
    if (!["NONE", "LOT", "SERIAL"].includes(row.trackingMode)) fail("Invalid tracking mode");
    if (row.nature && !["RAW_MATERIAL", "PACKING", "FINISHED_GOOD", "TRADING", "CONSUMABLE", "SERVICE"].includes(row.nature)) fail("Invalid item nature");
    for (const [k, t] of [["inventoryAccountId", "ASSET"], ["salesAccountId", "INCOME"], ["cogsAccountId", "EXPENSE"], ["expenseAccountId", null]])
      await acct(k, t, false);
    if (row.taxRateId) await d.active(s, "taxRates", row.taxRateId);
    for (const k of ["unitOfMeasure", "purchaseUom"]) row[k] = row[k] ? String(row[k]).toUpperCase() : "";
  }
  if (kind === "deferralCodes") {
    row.kind = row.kind === "REVENUE" ? "REVENUE" : "EXPENSE";
    await acct("deferralAccountId", row.kind === "EXPENSE" ? "ASSET" : "LIABILITY");
    await acct("recognitionAccountId", row.kind === "EXPENSE" ? "EXPENSE" : "INCOME", false);
    row.method = row.method === "DAYS" ? "DAYS" : "EVEN";
  }
  if (kind === "assetCategories") {
    // Fixed asset class: defaults for every asset in the class.
    for (const [k, t] of [["gainLossAccountId", null], ["accrualAccountId", null]]) await acct(k, t, false);
    row.usefulLifeMonths = num(row.usefulLifeMonths || 0, "Useful life");
    row.depreciationMethod = row.depreciationMethod || "STRAIGHT_LINE";
    if (!["STRAIGHT_LINE", "REDUCING_BALANCE"].includes(row.depreciationMethod)) fail("Method must be STRAIGHT_LINE or REDUCING_BALANCE");
    row.depreciationRateBasisPoints = num(row.depreciationRateBasisPoints || 0, "Rate");
    row.taxUsefulLifeMonths = num(row.taxUsefulLifeMonths || 0, "Tax useful life");
    row.taxMethod = row.taxMethod || row.depreciationMethod;
    if (!["STRAIGHT_LINE", "REDUCING_BALANCE"].includes(row.taxMethod)) fail("Tax method must be STRAIGHT_LINE or REDUCING_BALANCE");
    row.taxRateBasisPoints = num(row.taxRateBasisPoints || 0, "Tax rate");
    row.depreciable = row.depreciable !== false && row.depreciable !== "false";
  }
  if (kind === "customers") row.writeOffAllowed = !!row.writeOffAllowed;
}

// ---------------------------------------------------------------- depreciation engine
// Months of service between the in-service date and `through` (inclusive),
// counting part months by calendar days, as the FA blueprint asks.
export function elapsedMonths(start, through) {
  start = iso(start);
  through = iso(through);
  if (!start || through < start) return 0;
  const [sy, sm, sd] = start.split("-").map(Number), [ty, tm, td] = through.split("-").map(Number);
  if (sy === ty && sm === tm) return (td - sd + 1) / dim(sy, sm);
  const first = (dim(sy, sm) - sd + 1) / dim(sy, sm);
  const full = (ty - sy) * 12 + (tm - sm) - 1;
  return first + full + td / dim(ty, tm);
}
// Accumulated depreciation that should exist at `through` for one book.
export function targetAccumulated(a, through, book = "GL") {
  const tax = book === "TAX";
  const method = tax ? a.taxMethod || a.depreciationMethod : a.depreciationMethod;
  const life = tax ? a.taxUsefulLifeMonths || a.usefulLifeMonths : a.usefulLifeMonths;
  const rate = tax ? a.taxRateBasisPoints || a.depreciationRateBasisPoints : a.depreciationRateBasisPoints;
  const base = a.costMinor - (a.salvageMinor || 0);
  if (a.depreciable === false || base <= 0 || !life) return 0;
  const start = a.depreciationStartDate || a.date;
  // Opening (migrated) assets: spread the remaining value over the remaining life.
  if (!tax && a.openingThroughDate) {
    const done = elapsedMonths(start, a.openingThroughDate), left = Math.max(0, life - done);
    const since = elapsedMonths(nextDay(a.openingThroughDate), through);
    const open = a.openingAccumulatedMinor || 0;
    if (!left || since >= left) return base;
    if (method === "REDUCING_BALANCE") {
      const nbv = (a.costMinor - open) * Math.pow(1 - rate / 120000, since);
      return Math.min(base, Math.max(open, Math.round(a.costMinor - Math.max(nbv, a.salvageMinor || 0))));
    }
    return Math.min(base, open + Math.round(((base - open) * since) / left));
  }
  const m = elapsedMonths(start, through);
  if (m >= life) return base;
  if (method === "REDUCING_BALANCE") {
    const nbv = a.costMinor * Math.pow(1 - rate / 120000, m);
    return Math.min(base, Math.max(0, Math.round(a.costMinor - Math.max(nbv, a.salvageMinor || 0))));
  }
  return Math.min(base, Math.round((base * m) / life));
}
function nextDay(x) {
  const t = new Date(iso(x) + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- fixed assets
async function faClass(s, id) {
  const c = await s.get("assetCategories", positive(id, "Asset class"));
  if (c.isActive === false) fail("Asset class is inactive");
  return c;
}
async function faTxn(s, assetId, type, when, amountMinor, extra = {}) {
  return s.add("faTransactions", { assetId, type, date: when, period: monthOf(when), amountMinor, ...extra });
}
// Create or edit a draft fixed asset (manual entry, purchase conversion or opening register).
export async function saveAsset(s, b, old) {
  b = Object.fromEntries(Object.entries(b || {}).filter(([, v]) => v !== "" && v !== null));
  if (old && old.status !== "DRAFT") fail("Only draft assets can be edited; use transfer, split or dispose");
  const c = await faClass(s, b.categoryId ?? b.classId ?? old?.categoryId);
  const when = iso(b.date || b.acquisitionDate || old?.date);
  date(when);
  const costMinor = num(b.costMinor ?? old?.costMinor, "Cost", 1);
  const salvageMinor = num(b.salvageMinor ?? old?.salvageMinor ?? 0);
  if (salvageMinor >= costMinor) fail("Salvage value must be below cost");
  const method = b.depreciationMethod || old?.depreciationMethod || c.depreciationMethod || "STRAIGHT_LINE";
  if (!["STRAIGHT_LINE", "REDUCING_BALANCE"].includes(method)) fail("Invalid depreciation method");
  const life = num(b.usefulLifeMonths || old?.usefulLifeMonths || c.usefulLifeMonths, "Useful life (months)", c.depreciable === false ? 0 : 1);
  if (life > 1200) fail("Useful life exceeds 100 years");
  const rate = num(b.depreciationRateBasisPoints || old?.depreciationRateBasisPoints || c.depreciationRateBasisPoints || 0);
  if (method === "REDUCING_BALANCE" && (!rate || rate > 10000)) fail("Enter an annual reducing-balance rate between 0.01% and 100%");
  const start = iso(b.depreciationStartDate || old?.depreciationStartDate || when);
  if (start < when) fail("Depreciation cannot start before acquisition");
  if (b.branchId) await d.active(s, "branches", b.branchId);
  const quantity = Number(b.quantity || old?.quantity || 1);
  if (!(quantity > 0)) fail("Quantity must be positive");
  const row = {
    name: text(b.name ?? old?.name, "Description"),
    categoryId: c.id,
    date: when,
    depreciationStartDate: start,
    costMinor,
    salvageMinor,
    usefulLifeMonths: life,
    depreciationMethod: method,
    depreciationRateBasisPoints: method === "REDUCING_BALANCE" ? rate : 0,
    taxMethod: c.taxMethod || method,
    taxUsefulLifeMonths: c.taxUsefulLifeMonths || life,
    taxRateBasisPoints: c.taxRateBasisPoints || rate,
    depreciable: c.depreciable !== false,
    quantity,
    branchId: b.branchId ? Number(b.branchId) : old?.branchId || null,
    location: String(b.location ?? old?.location ?? "").slice(0, 120),
    department: String(b.department ?? old?.department ?? "").slice(0, 120),
    custodian: String(b.custodian ?? old?.custodian ?? "").slice(0, 120),
    serialNumber: String(b.serialNumber ?? old?.serialNumber ?? "").slice(0, 120),
    supplierName: String(b.supplierName ?? old?.supplierName ?? "").slice(0, 160),
    offsetAccountId: b.offsetAccountId ? positive(b.offsetAccountId) : old?.offsetAccountId || null,
    sourceType: b.sourceType || old?.sourceType || "MANUAL",
  };
  if (old) {
    const saved = await s.set("assets", old.id, row);
    await s.audit("ASSET_EDITED", old.id);
    return saved;
  }
  const code = b.code ? text(b.code, "Asset number", 40) : await nextNumber(s, "FIXED_ASSET", { manual: b.number, date: when });
  if ((await s.all("assets", { code })).length) fail(`Asset number ${code} already exists`);
  const saved = await s.add("assets", { ...row, code, accumulatedMinor: 0, depreciationMonths: [], status: "DRAFT", lastDepreciatedThrough: null });
  await s.audit("ASSET_CREATED", saved.id);
  return saved;
}
// Place in service: post the acquisition (Dr asset cost / Cr offset or FA accrual).
export async function capitalize(s, id, b = {}) {
  const a = await s.get("assets", id);
  if (a.status !== "DRAFT") fail("Only a draft asset can be placed in service");
  const c = await faClass(s, a.categoryId);
  const offsetId = Number(b.offsetAccountId || a.offsetAccountId || c.accrualAccountId);
  if (!offsetId) fail("Choose the account the asset is paid or accrued from (for example FA accrual or bank)");
  const offset = await d.account(s, offsetId);
  const open = num(b.openingAccumulatedMinor ?? a.openingAccumulatedMinor ?? 0);
  if (open >= a.costMinor - (a.salvageMinor || 0) + 1) fail("Opening depreciation cannot exceed the depreciable amount");
  const lines = [lineSide(c.assetAccountId, a.costMinor, true, `${a.code} ${a.name}`)];
  if (open) lines.push(lineSide(c.accumulatedAccountId, open, false, `${a.code} opening depreciation`));
  lines.push(lineSide(offset.id, a.costMinor - open, false));
  const prior = s.bankReferenceInput;
  s.bankReferenceInput = { paymentMethod: b.paymentMethod || "TRANSFER", bankRef: String(b.bankRef || b.reference || a.code).slice(0, 35) };
  // Migrated (opening) assets are posted on the go-live date: the day after "depreciated up to".
  const openingThrough = iso(b.openingThroughDate || a.openingThroughDate || "");
  const postOn = a.sourceType === "OPENING" && openingThrough ? nextDay(openingThrough) : a.date;
  const j = await d.journal(s, postOn, `Fixed asset ${a.sourceType === "OPENING" ? "opening balance" : "acquisition"} ${a.code}`, lines, "ASSET_CAPITALIZATION", a.id);
  s.bankReferenceInput = prior;
  await faTxn(s, a.id, "ACQUISITION", postOn, a.costMinor, { journalId: j.id });
  if (open) await faTxn(s, a.id, "OPENING_DEPRECIATION", postOn, open, { journalId: j.id });
  await s.audit("ASSET_PLACED_IN_SERVICE", a.id);
  return s.set("assets", a.id, {
    status: "ACTIVE",
    journalId: j.id,
    offsetAccountId: offset.id,
    accumulatedMinor: open,
    ...(open ? { openingAccumulatedMinor: open, openingThroughDate: iso(b.openingThroughDate || a.openingThroughDate || a.date) } : {}),
  });
}
// Depreciation due for one asset through a date (posted amount not yet booked).
export function dueFor(a, through) {
  if (a.status !== "ACTIVE" || a.depreciable === false) return 0;
  if (a.lastDepreciatedThrough && through <= a.lastDepreciatedThrough) return 0;
  return Math.max(0, targetAccumulated(a, through) - (a.accumulatedMinor || 0));
}
export async function depreciationPreview(s, period, classId) {
  const through = monthEnd(period);
  const classes = await s.all("assetCategories");
  const rows = [];
  for (const a of await s.all("assets")) {
    if (classId && a.categoryId !== Number(classId)) continue;
    const amount = dueFor(a, through);
    if (!amount) continue;
    const c = classes.find((x) => x.id === a.categoryId);
    rows.push({ assetId: a.id, code: a.code, name: a.name, className: c?.name, costMinor: a.costMinor, accumulatedMinor: a.accumulatedMinor, amountMinor: amount, nbvAfterMinor: a.costMinor - a.accumulatedMinor - amount });
  }
  return { period, through, rows: rows.reverse(), totalMinor: rows.reduce((n, r) => n + r.amountMinor, 0) };
}
// Calculate depreciation: one run, one GL journal (expense / accumulated per class), one FA transaction per asset.
export async function runDepreciation(s, b) {
  const period = String(b.period || "");
  const through = monthEnd(period);
  const preview = await depreciationPreview(s, period, b.classId);
  if (!preview.rows.length) fail("No depreciation is due for this period");
  const totals = new Map();
  for (const r of preview.rows) {
    const a = await s.get("assets", r.assetId), c = await faClass(s, a.categoryId);
    const k = `${c.expenseAccountId}:${c.accumulatedAccountId}`;
    totals.set(k, (totals.get(k) || 0) + r.amountMinor);
  }
  const lines = [];
  for (const [k, v] of totals) {
    const [exp, acc] = k.split(":").map(Number);
    lines.push(lineSide(exp, v, true, `Depreciation ${period}`), lineSide(acc, v, false, `Depreciation ${period}`));
  }
  const number = await nextNumber(s, "FA_DEPRECIATION", { manual: b.number, date: through });
  const run = await s.add("faDepreciationRuns", { number, period, date: through, lines: preview.rows.map((r) => ({ assetId: r.assetId, amountMinor: r.amountMinor })), totalMinor: preview.totalMinor, status: "POSTED" });
  const j = await d.journal(s, through, `Depreciation run ${number} ${period}`, lines, "DEPRECIATION", run.id);
  for (const r of preview.rows) {
    const a = await s.get("assets", r.assetId);
    const acc = a.accumulatedMinor + r.amountMinor;
    await faTxn(s, a.id, "DEPRECIATION", through, r.amountMinor, { journalId: j.id, runId: run.id });
    await s.set("assets", a.id, {
      accumulatedMinor: acc,
      lastDepreciatedThrough: through,
      depreciationMonths: [...new Set([...(a.depreciationMonths || []), period])],
      lastDepreciationJournalId: j.id,
      status: acc >= a.costMinor - (a.salvageMinor || 0) ? "FULLY_DEPRECIATED" : "ACTIVE",
    });
  }
  await s.audit("DEPRECIATION_RUN_POSTED", run.id);
  return s.set("faDepreciationRuns", run.id, { journalId: j.id });
}
// Depreciate one asset through the end of the month of `date` (asset-level action).
export async function depreciateAsset(s, id, b) {
  const a = await s.get("assets", id);
  if (a.status !== "ACTIVE") fail("Asset must be in service to depreciate");
  const when = iso(b.date);
  date(when);
  const through = monthEnd(monthOf(when));
  if (a.lastDepreciatedThrough && through <= a.lastDepreciatedThrough) fail("Depreciation already recorded for this month", 409);
  const amount = dueFor(a, through);
  if (!amount) fail("No depreciation is due for this date", 409);
  const c = await faClass(s, a.categoryId);
  const j = await d.journal(s, through, `Depreciation ${a.code} ${monthOf(when)}`, [lineSide(c.expenseAccountId, amount, true), lineSide(c.accumulatedAccountId, amount, false)], "DEPRECIATION", a.id);
  await faTxn(s, a.id, "DEPRECIATION", through, amount, { journalId: j.id });
  const acc = a.accumulatedMinor + amount;
  return s.set("assets", a.id, { accumulatedMinor: acc, lastDepreciatedThrough: through, depreciationMonths: [...new Set([...(a.depreciationMonths || []), monthOf(when)])], lastDepreciationJournalId: j.id, status: acc >= a.costMinor - (a.salvageMinor || 0) ? "FULLY_DEPRECIATED" : "ACTIVE" });
}
export async function disposeAsset(s, id, b) {
  const a = await s.get("assets", id);
  if (!["ACTIVE", "FULLY_DEPRECIATED"].includes(a.status)) fail("Only an asset in service can be disposed");
  const when = iso(b.date);
  date(when);
  if (when < a.date) fail("Disposal cannot precede acquisition");
  if (a.lastDepreciatedThrough && when < a.lastDepreciatedThrough && b.allowEarlier !== true)
    fail(`Depreciation is already posted through ${a.lastDepreciatedThrough}; dispose on or after that date`);
  const c = await faClass(s, a.categoryId);
  const reason = text(b.reason || "Disposed", "Disposal reason", 500);
  const proceeds = num(b.proceedsMinor || 0);
  // Depreciate up to the disposal date first, so the gain or loss is right.
  let acc = a.accumulatedMinor;
  const catchUp = b.depreciateToDate === true ? dueFor(a, when) : 0;
  const lines = [];
  if (catchUp) {
    lines.push(lineSide(c.expenseAccountId, catchUp, true, `Depreciation to disposal ${a.code}`), lineSide(c.accumulatedAccountId, catchUp, false, `Depreciation to disposal ${a.code}`));
    acc += catchUp;
  }
  const nbv = a.costMinor - acc;
  const gain = proceeds - nbv;
  const gl = Number(b.gainLossAccountId || c.gainLossAccountId);
  if (gain && !gl) fail("Set the gain/loss on disposal account on the asset class");
  if (acc) lines.push(lineSide(c.accumulatedAccountId, acc, true, `Disposal ${a.code}`));
  if (proceeds) {
    const p = await d.account(s, positive(b.proceedsAccountId || b.cashAccountId, "Proceeds account"));
    lines.push(lineSide(p.id, proceeds, true, `Disposal proceeds ${a.code}`));
  }
  lines.push(lineSide(c.assetAccountId, a.costMinor, false, `Disposal ${a.code}`));
  if (gain) lines.push(lineSide(gl, Math.abs(gain), gain < 0, gain > 0 ? "Gain on disposal" : "Loss on disposal"));
  const prior = s.bankReferenceInput;
  s.bankReferenceInput = { paymentMethod: b.paymentMethod || "TRANSFER", bankRef: String(b.bankRef || b.reference || `DISP-${a.code}`).slice(0, 35) };
  const j = await d.journal(s, when, `Dispose ${a.code} ${a.name}`, lines, "ASSET_DISPOSAL", a.id);
  s.bankReferenceInput = prior;
  if (catchUp) await faTxn(s, a.id, "DEPRECIATION", when, catchUp, { journalId: j.id });
  await faTxn(s, a.id, "DISPOSAL", when, a.costMinor, { journalId: j.id, proceedsMinor: proceeds, gainLossMinor: gain, reason });
  await s.audit("ASSET_DISPOSED", a.id);
  return s.set("assets", a.id, { status: "DISPOSED", accumulatedMinor: acc, disposalDate: when, disposalReason: reason, proceedsMinor: proceeds, gainLossMinor: gain, disposalJournalId: j.id });
}
// Split units (e.g. 10 of 200 pallets) into a new asset carrying its share of cost and depreciation.
export async function splitAsset(s, id, b) {
  const a = await s.get("assets", id);
  if (!["ACTIVE", "FULLY_DEPRECIATED", "DRAFT"].includes(a.status)) fail("This asset cannot be split");
  const total = Number(a.quantity || 1);
  const part = Number(b.quantity);
  if (!(part > 0) || part >= total) fail(`Split quantity must be more than 0 and less than ${total}`);
  const share = (v) => Math.round(((v || 0) * part) / total);
  const when = iso(b.date || new Date().toISOString());
  date(when);
  const code = await nextNumber(s, "FIXED_ASSET", { date: when });
  const { id: _i, code: _c, version: _v, createdAt: _a, createdBy: _b, updatedAt: _u, ...rest } = a;
  const child = await s.add("assets", {
    ...rest,
    code,
    name: text(b.name || `${a.name} (split ${part})`, "Name"),
    quantity: part,
    costMinor: share(a.costMinor),
    salvageMinor: share(a.salvageMinor),
    accumulatedMinor: share(a.accumulatedMinor),
    openingAccumulatedMinor: share(a.openingAccumulatedMinor),
    splitFromId: a.id,
  });
  await s.set("assets", a.id, {
    quantity: total - part,
    costMinor: a.costMinor - child.costMinor,
    salvageMinor: (a.salvageMinor || 0) - child.salvageMinor,
    accumulatedMinor: a.accumulatedMinor - child.accumulatedMinor,
    openingAccumulatedMinor: (a.openingAccumulatedMinor || 0) - (child.openingAccumulatedMinor || 0),
  });
  await faTxn(s, a.id, "SPLIT_OUT", when, child.costMinor, { toAssetId: child.id, quantity: part });
  await faTxn(s, child.id, "SPLIT_IN", when, child.costMinor, { fromAssetId: a.id, quantity: part });
  // the depreciation already charged moves with the units
  if (child.accumulatedMinor) {
    await faTxn(s, a.id, "SPLIT_DEPRECIATION", when, -child.accumulatedMinor, { toAssetId: child.id });
    await faTxn(s, child.id, "SPLIT_DEPRECIATION", when, child.accumulatedMinor, { fromAssetId: a.id });
  }
  await s.audit("ASSET_SPLIT", a.id, { childId: child.id });
  return child;
}
export async function transferAsset(s, id, b) {
  const a = await s.get("assets", id);
  if (a.status === "DISPOSED") fail("A disposed asset cannot be transferred");
  const when = iso(b.date);
  date(when);
  if (b.branchId) await d.active(s, "branches", b.branchId);
  const patch = {};
  for (const k of ["location", "department", "custodian"]) if (b[k] != null && b[k] !== "") patch[k] = String(b[k]).slice(0, 120);
  if (b.branchId) patch.branchId = Number(b.branchId);
  if (!Object.keys(patch).length) fail("Enter the new branch, location, department or custodian");
  await faTxn(s, a.id, "TRANSFER", when, 0, { from: { branchId: a.branchId, location: a.location, department: a.department, custodian: a.custodian }, to: patch, reason: String(b.reason || "") });
  await s.audit("ASSET_TRANSFERRED", a.id);
  return s.set("assets", a.id, patch);
}
// Purchases that debited a fixed-asset accrual account and are not yet converted.
export async function purchaseCandidates(s) {
  const classes = await s.all("assetCategories");
  const accrual = new Set(classes.map((c) => c.accrualAccountId).filter(Boolean));
  const assets = await s.all("assets");
  const out = [];
  for (const j of await s.all("journals")) {
    if (j.sourceType === "ASSET_CAPITALIZATION") continue;
    j.lines.forEach((l, i) => {
      if (!accrual.has(l.accountId) || !(l.debitMinor > 0)) return;
      const used = assets.filter((a) => a.sourceJournalId === j.id && a.sourceLineIndex === i && a.status !== "VOID").reduce((n, a) => n + a.costMinor, 0);
      if (used >= l.debitMinor) return;
      out.push({ journalId: j.id, lineIndex: i, date: j.entryDate, memo: j.memo, description: l.description, accountId: l.accountId, amountMinor: l.debitMinor, convertedMinor: used, remainingMinor: l.debitMinor - used, sourceType: j.sourceType, sourceId: j.sourceId, classIds: classes.filter((c) => c.accrualAccountId === l.accountId).map((c) => c.id) });
    });
  }
  return out;
}
// Convert purchases to assets: draft asset from the accrual line, then place it in service (Dr asset / Cr accrual).
export async function convertPurchase(s, b) {
  const j = await s.get("journals", b.journalId);
  const i = num(b.lineIndex, "Line");
  const cand = (await purchaseCandidates(s)).find((x) => x.journalId === j.id && x.lineIndex === i);
  if (!cand) fail("This purchase line is already fully converted or is not on a fixed-asset accrual account");
  const cost = num(b.costMinor || cand.remainingMinor, "Cost", 1);
  if (cost > cand.remainingMinor) fail("Cost exceeds the unconverted purchase amount");
  const c = await faClass(s, b.categoryId);
  if (c.accrualAccountId !== cand.accountId) fail("Choose an asset class that uses this accrual account");
  let supplierName = "";
  for (const coll of ["documents", "fulfillments"]) {
    if (supplierName || !j.sourceId) break;
    const src = (await s.all(coll, { id: Number(j.sourceId) }))[0];
    if (src?.partyId && String(src.kind || "").startsWith("AP")) {
      const sup = (await s.all("suppliers", { id: src.partyId }))[0];
      if (sup) supplierName = `${sup.code} ${sup.name}`;
    }
  }
  const a = await saveAsset(s, { ...b, categoryId: c.id, costMinor: cost, date: b.date || cand.date, offsetAccountId: cand.accountId, sourceType: "PURCHASE", supplierName, name: b.name || cand.description || cand.memo });
  await s.set("assets", a.id, { sourceJournalId: j.id, sourceLineIndex: i });
  return capitalize(s, a.id, { offsetAccountId: cand.accountId });
}
// 2.5: accumulated depreciation of one asset at any date, from its transactions.
const DEPRECIATION_TYPES = ["DEPRECIATION", "OPENING_DEPRECIATION", "SPLIT_DEPRECIATION", "DEPRECIATION_REVERSAL"];
export const accumulatedAt = (a, txns, asOf) => txns.filter((t) => t.assetId === a.id && t.date <= asOf && DEPRECIATION_TYPES.includes(t.type)).reduce((n, t) => n + t.amountMinor, 0);
// The date an asset entered these books: a migrated asset keeps its old purchase date but is posted at go-live.
export function inBooksFrom(a, txns) {
  let x = a;
  const own = txns.find((t) => t.assetId === x.id && t.type === "ACQUISITION");
  if (own) return own.date;
  const split = txns.find((t) => t.assetId === x.id && t.type === "SPLIT_IN");
  const parent = split && txns.find((t) => t.assetId === split.fromAssetId && t.type === "ACQUISITION");
  return parent?.date || a.date;
}
// Reverse the latest depreciation run (wrong life, wrong class, asset added late) so it can be run again.
export async function reverseRun(s, id, b) {
  const run = await s.get("faDepreciationRuns", id);
  if (run.status !== "POSTED") fail("This run is already reversed", 409);
  const reason = text(b.reason, "Reason", 500);
  const later = (await s.all("faDepreciationRuns")).filter((r) => r.status === "POSTED" && r.period > run.period);
  const txns = await s.all("faTransactions"), assets = [];
  for (const l of run.lines) {
    const a = await s.get("assets", l.assetId);
    if (later.some((r) => r.lines.some((x) => x.assetId === a.id))) fail(`${a.code} has depreciation after ${run.period}; reverse the later run first`, 409);
    if (a.status === "DISPOSED" || txns.some((t) => t.assetId === a.id && t.id > run.id && ["DISPOSAL", "SPLIT_OUT", "SPLIT_IN"].includes(t.type))) fail(`${a.code} was disposed or split after this run, so the run cannot be reversed`, 409);
    assets.push([a, l.amountMinor]);
  }
  const when = iso(b.date || run.date);
  if (when < run.date) fail("The reversal cannot be dated before the run");
  const j = await d.journal(s, when, `Reverse depreciation ${run.number} ${run.period}: ${reason}`, d.mirror((await s.get("journals", run.journalId)).lines), "DEPRECIATION_REVERSAL", run.id);
  for (const [a, amount] of assets) {
    const prior = txns.filter((t) => t.assetId === a.id && t.type === "DEPRECIATION" && t.runId !== run.id && t.date < run.date).map((t) => t.date).sort().at(-1) || null;
    await faTxn(s, a.id, "DEPRECIATION_REVERSAL", when, -amount, { journalId: j.id, runId: run.id, reason });
    await s.set("assets", a.id, { accumulatedMinor: a.accumulatedMinor - amount, lastDepreciatedThrough: prior, depreciationMonths: (a.depreciationMonths || []).filter((m) => m !== run.period), status: "ACTIVE" });
  }
  await s.audit("DEPRECIATION_RUN_REVERSED", run.id, { reason });
  return s.set("faDepreciationRuns", run.id, { status: "REVERSED", reversalJournalId: j.id, reversalDate: when, reversalReason: reason });
}
export async function faReport(s, q) {
  const asOf = iso(q.asOf || new Date().toISOString());
  const classes = await s.all("assetCategories"), txns = await s.all("faTransactions");
  const assets = (await s.all("assets")).filter((a) => inBooksFrom(a, txns) <= asOf && a.status !== "VOID");
  const acc = (a) => accumulatedAt(a, txns, asOf);
  const disposed = (a) => a.status === "DISPOSED" && a.disposalDate <= asOf;
  const cls = (a) => classes.find((c) => c.id === a.categoryId) || {};
  const kind = q.kind || "register";
  if (kind === "register")
    return assets.filter((a) => a.status !== "DRAFT").map((a) => {
      const ad = Math.min(acc(a), a.costMinor), gone = disposed(a);
      return { code: a.code, name: a.name, className: cls(a).name, acquired: a.date, inService: a.depreciationStartDate || a.date, location: [a.location, a.department].filter(Boolean).join(" / "), custodian: a.custodian, quantity: a.quantity || 1, usefulLifeMonths: a.usefulLifeMonths, costMinor: gone ? 0 : a.costMinor, accumulatedMinor: gone ? 0 : ad, netBookValueMinor: gone ? 0 : a.costMinor - ad, status: gone ? "DISPOSED" : a.status };
    });
  if (kind === "by-gl") {
    // one row per ledger account: classes that share an account are compared together
    const out = [], names = new Map((await s.all("accounts")).map((x) => [x.id, `${x.code} ${x.name}`]));
    for (const [label, key, value, sign] of [["Cost", "assetAccountId", (x) => x.costMinor, 1], ["Accumulated depreciation", "accumulatedAccountId", (x) => Math.min(acc(x), x.costMinor), -1]])
      for (const id of [...new Set(classes.map((c) => c[key]).filter(Boolean))]) {
        const mine = classes.filter((c) => c[key] === id);
        const sub = assets.filter((x) => mine.some((c) => c.id === x.categoryId) && x.status !== "DRAFT" && !disposed(x)).reduce((n, x) => n + value(x), 0);
        const gl = sign * (await glBalance(s, [id], asOf));
        if (sub || gl) out.push({ className: mine.map((c) => c.name).join(", "), account: `${label} – ${names.get(id) || ""}`, subledgerMinor: sub, glMinor: gl, differenceMinor: gl - sub });
      }
    return out;
  }
  if (kind === "schedule") {
    const start = monthOf(asOf), rows = [];
    for (const a of assets.filter((x) => ["ACTIVE"].includes(x.status))) {
      let prev = Math.max(a.accumulatedMinor, 0);
      const row = { code: a.code, name: a.name, className: cls(a).name };
      let [y, m] = start.split("-").map(Number);
      for (let k = 0; k < 12; k++) {
        const p = `${y}-${String(m).padStart(2, "0")}`, t = targetAccumulated(a, monthEnd(p));
        row[p] = Math.max(0, t - prev);
        prev = Math.max(prev, t);
        if (++m > 12) { m = 1; y++; }
      }
      rows.push(row);
    }
    return rows;
  }
  if (kind === "tax")
    return assets.filter((a) => a.status !== "DRAFT" && !disposed(a)).map((a) => {
      const book = Math.min(acc(a), a.costMinor), tax = targetAccumulated(a, asOf, "TAX");
      return { code: a.code, name: a.name, className: cls(a).name, costMinor: a.costMinor, bookAccumulatedMinor: book, taxAccumulatedMinor: tax, bookNbvMinor: a.costMinor - book, taxWrittenDownMinor: a.costMinor - tax, temporaryDifferenceMinor: tax - book };
    });
  if (kind === "transactions")
    return txns.filter((t) => t.date <= asOf).map((t) => { const a = assets.find((x) => x.id === t.assetId) || {}; return { date: t.date, assetCode: a.code, assetName: a.name, type: t.type, amountMinor: t.amountMinor, journalId: t.journalId || null, detail: t.reason || (t.toAssetId ? `to asset ${t.toAssetId}` : t.fromAssetId ? `from asset ${t.fromAssetId}` : "") }; });
  fail("Unknown fixed asset report");
}

// ---------------------------------------------------------------- cash management
async function cashAccount(s, id) {
  const b = await d.active(s, "bankAccounts", id);
  return b;
}
export async function saveCashTransaction(s, b, old) {
  b = Object.fromEntries(Object.entries(b || {}).filter(([, v]) => v !== "" && v !== null));
  if (old && old.status !== "DRAFT") fail("Released transactions cannot be edited; void it instead");
  const bank = await cashAccount(s, b.bankAccountId);
  const et = await d.active(s, "entryTypes", b.entryTypeId);
  const when = iso(b.date);
  date(when);
  const row = {
    bankAccountId: bank.id,
    entryTypeId: et.id,
    direction: et.direction,
    date: when,
    amountMinor: num(b.amountMinor, "Amount", 1),
    offsetAccountId: Number(b.offsetAccountId || et.offsetAccountId),
    paymentMethod: String(b.paymentMethod || (et.direction === "RECEIPT" ? "TRANSFER" : "TRANSFER")).toUpperCase(),
    reference: String(b.reference || "").trim().slice(0, 60),
    payee: String(b.payee || "").slice(0, 160),
    description: text(b.description || et.name, "Description", 500),
    status: "DRAFT",
  };
  await d.account(s, row.offsetAccountId);
  if (old) return s.set("cashTransactions", old.id, row);
  const number = await nextNumber(s, "CASH_TRANSACTION", { manual: b.number, date: when });
  const saved = await s.add("cashTransactions", { ...row, number });
  if (b.release) return releaseCashTransaction(s, saved.id);
  return saved;
}
export async function releaseCashTransaction(s, id) {
  const t = await s.get("cashTransactions", id);
  if (t.status !== "DRAFT") fail("Only a draft cash transaction can be released");
  await d.approved(s, "CASH", t);
  const bank = await s.get("bankAccounts", t.bankAccountId);
  const receipt = t.direction === "RECEIPT";
  const prior = s.bankReferenceInput;
  s.bankReferenceInput = t.paymentMethod === "CHEQUE" && !receipt ? { paymentMethod: "CHEQUE" } : { paymentMethod: t.paymentMethod === "CHEQUE" ? "TRANSFER" : t.paymentMethod === "CASH" ? "CASH_DEPOSIT" : t.paymentMethod, bankRef: t.reference || t.number };
  const j = await d.journal(s, t.date, `${t.number} ${t.description}`, [lineSide(bank.glAccountId, t.amountMinor, receipt, t.description), lineSide(t.offsetAccountId, t.amountMinor, !receipt, t.description)], "CASH_TRANSACTION", t.id);
  s.bankReferenceInput = prior;
  const ref = (await s.all("bankReferences", { journalId: j.id }))[0];
  await s.audit("CASH_TRANSACTION_RELEASED", t.id);
  return s.set("cashTransactions", t.id, { status: "RELEASED", journalId: j.id, ...(ref?.chequeNumber ? { chequeNumber: ref.chequeNumber } : {}), bankRef: ref?.bank_ref || ref?.bankRef || t.reference });
}
export async function voidCashTransaction(s, id, b) {
  const t = await s.get("cashTransactions", id);
  if (t.status !== "RELEASED") fail("Only a released transaction can be voided");
  const reason = text(b.reason, "Void reason", 500);
  const when = iso(b.date || t.date);
  if (when < t.date) fail("Void date cannot precede the transaction");
  const bank = await s.get("bankAccounts", t.bankAccountId);
  const receipt = t.direction === "RECEIPT";
  const j = await d.journal(s, when, `Void ${t.number}: ${reason}`, [lineSide(bank.glAccountId, t.amountMinor, !receipt), lineSide(t.offsetAccountId, t.amountMinor, receipt)], "CASH_TRANSACTION_REVERSAL", t.id);
  await s.audit("CASH_TRANSACTION_VOIDED", t.id);
  await bankReference.assertJournalMutable(s, t.journalId);
  await bankReference.offsetPair(s, t.journalId, j.id, when);
  return s.set("cashTransactions", t.id, { status: "VOIDED", voidJournalId: j.id, voidReason: reason, voidDate: when });
}
export async function saveFundTransfer(s, b) {
  const from = await cashAccount(s, b.fromBankAccountId), to = await cashAccount(s, b.toBankAccountId);
  if (from.id === to.id) fail("Choose two different cash accounts");
  if ((from.currencyCode || "") !== (to.currencyCode || "")) fail("For cash accounts in different currencies use Banking › Bank transactions (transfer with rate)");
  const when = iso(b.date);
  date(when);
  const amountMinor = num(b.amountMinor, "Amount", 1);
  const number = await nextNumber(s, "FUND_TRANSFER", { manual: b.number, date: when });
  const reference = String(b.reference || number).trim().slice(0, 60);
  const t = await s.add("fundTransfers", { number, fromBankAccountId: from.id, toBankAccountId: to.id, date: when, amountMinor, reference, description: String(b.description || "Fund transfer").slice(0, 500), status: "RELEASED" });
  const prior = s.bankReferenceInput;
  s.bankReferenceInput = { paymentMethod: "TRANSFER", bankRef: reference };
  const j = await d.journal(s, when, `${number} ${from.code} → ${to.code}`, [lineSide(to.glAccountId, amountMinor, true), lineSide(from.glAccountId, amountMinor, false)], "FUND_TRANSFER", t.id);
  s.bankReferenceInput = prior;
  await s.audit("FUND_TRANSFER_RELEASED", t.id);
  return s.set("fundTransfers", t.id, { journalId: j.id });
}

// ---------------------------------------------------------------- receivables / payables
export async function writeOffCandidates(s, q) {
  const limit = num(q.limitMinor || 0);
  const base = await baseCurrency(s);
  const customers = await s.all("customers");
  return (await s.all("documents", { kind: "AR_INVOICE" }))
    .filter((x) => x.status === "POSTED" && x.outstandingMinor > 0 && x.outstandingMinor <= limit && (!x.currencyCode || x.currencyCode === base))
    .map((x) => { const c = customers.find((p) => p.id === x.partyId) || {}; return { documentId: x.id, number: x.number, date: x.date, dueDate: x.dueDate, customer: `${c.code} ${c.name}`, writeOffAllowed: !!c.writeOffAllowed, outstandingMinor: x.outstandingMinor }; })
    .filter((x) => x.writeOffAllowed);
}
export async function writeOff(s, b) {
  const when = iso(b.date);
  date(when);
  const acct = await d.account(s, positive(b.accountId, "Write-off account"));
  if (!Array.isArray(b.documentIds) || !b.documentIds.length) fail("Select the invoices to write off");
  const reason = text(b.reason, "Approval / reason", 500);
  const lines = [], out = [];
  let total = 0;
  for (const idx of b.documentIds) {
    const doc = await s.get("documents", idx);
    const party = await s.get("customers", doc.partyId);
    if (!party.writeOffAllowed) fail(`${party.code} is not enabled for write-off on the customer profile`);
    if (doc.kind !== "AR_INVOICE" || doc.status !== "POSTED" || !(doc.outstandingMinor > 0)) fail(`${doc.number} has no open balance`);
    if (when < doc.date) fail(`Write-off date precedes ${doc.number}`);
    const v = doc.outstandingMinor;
    lines.push(lineSide(party.controlAccountId, v, false, `Write-off ${doc.number}`));
    out.push({ documentId: doc.id, number: doc.number, partyId: party.id, amountMinor: v });
    total += v;
    await s.set("documents", doc.id, { outstandingMinor: 0, outstandingCurrencyMinor: 0, writtenOffMinor: (doc.writtenOffMinor || 0) + v });
  }
  lines.unshift(lineSide(acct.id, total, true, "Balance write-off"));
  const number = await nextNumber(s, "AR_WRITE_OFF", { manual: b.number, date: when });
  const r = await s.add("arWriteOffs", { number, date: when, accountId: acct.id, reason, lines: out, totalMinor: total, status: "POSTED" });
  const j = await d.journal(s, when, `Balance write-off ${number}`, lines, "AR_WRITE_OFF", r.id);
  await s.audit("AR_BALANCES_WRITTEN_OFF", r.id);
  return s.set("arWriteOffs", r.id, { journalId: j.id });
}
const days = (a, b) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 864e5);
export async function ageing(s, q) {
  const ar = (q.side || "AR") !== "AP";
  const asOf = iso(q.asOf || new Date().toISOString());
  const edges = String(q.brackets || "30,60,90,180,365").split(",").map(Number).filter((x) => x > 0).sort((a, b) => a - b);
  const labels = ["Current", ...edges.map((e, i) => `${i ? edges[i - 1] + 1 : 1}-${e}`), `Over ${edges.at(-1)}`];
  const parties = await s.all(ar ? "customers" : "suppliers");
  const rows = new Map();
  const open = await subledger.openItems(s, ar ? "AR" : "AP", asOf);
  const rowOf = (id) => { const p = parties.find((y) => y.id === id) || { id }; if (!rows.has(p.id)) rows.set(p.id, { code: p.code, name: p.name, ...Object.fromEntries(labels.map((l) => [l, 0])), totalMinor: 0, creditMemosMinor: 0, prepaymentsMinor: 0, unappliedMinor: 0 }); return rows.get(p.id); };
  for (const x of open.documents) {
    const r = rowOf(x.partyId), late = days(asOf, x.dueDate || x.date);
    const bucket = late <= 0 ? "Current" : labels[1 + edges.findIndex((e) => late <= e)] || labels.at(-1);
    r[late > edges.at(-1) ? labels.at(-1) : bucket] += x.outstandingMinor;
    r.totalMinor += x.outstandingMinor;
  }
  for (const c of open.credits) { const r = rowOf(c.partyId); r.creditMemosMinor += c.availableMinor; r.unappliedMinor += c.availableMinor; }
  for (const c of open.advances) { const r = rowOf(c.partyId); r.prepaymentsMinor += c.availableMinor; r.unappliedMinor += c.availableMinor; }
  return { labels, rows: [...rows.values()].map((r) => ({ ...r, netMinor: r.totalMinor - r.unappliedMinor })).sort((a, b) => b.totalMinor - a.totalMinor) };
}
// Subledger vs GL, per control account (AR or AP balance by GL account).
export async function balanceByGl(s, q) {
  const ar = (q.side || "AR") !== "AP";
  const asOf = iso(q.asOf || new Date().toISOString());
  const parties = await s.all(ar ? "customers" : "suppliers");
  const ids = [...new Set(parties.map((p) => p.controlAccountId).filter(Boolean))];
  const out = [];
  for (const id of ids) {
    const a = await s.get("accounts", id);
    const mine = new Set(parties.filter((p) => p.controlAccountId === id).map((p) => p.id));
    const items = await subledger.openItems(s, ar ? "AR" : "AP", asOf);
    const open = items.documents.filter((x) => mine.has(x.partyId)).reduce((n, x) => n + x.outstandingMinor, 0);
    const credits = items.credits.filter((c) => mine.has(c.partyId)).reduce((n, c) => n + c.availableMinor, 0);
    const gl = (ar ? 1 : -1) * (await glBalance(s, [id], asOf));
    out.push({ account: `${a.code} ${a.name}`, parties: mine.size, openDocumentsMinor: open, unappliedCreditsMinor: credits, subledgerMinor: open - credits, glMinor: gl, differenceMinor: gl - (open - credits) });
  }
  return out;
}
// Deferral codes: bulk "Run recognition" for every active schedule for a period.
export async function runRecognition(s, b, recognize) {
  const through = monthEnd(String(b.period || ""));
  const done = [];
  for (const r of await s.all("deferrals")) {
    if (r.status !== "ACTIVE" || r.date > through || r.runs.includes(b.period) || r.runs.length >= r.months) continue;
    if (b.deferralCodeId && r.deferralCodeId !== Number(b.deferralCodeId)) continue;
    await recognize(s, r.id, { date: through });
    done.push(r.id);
  }
  if (!done.length) fail("No recognition is due for this period");
  await s.audit("RECOGNITION_RUN", done.length);
  return { id: 0, period: b.period, count: done.length };
}

// ---------------------------------------------------------------- attachments
export const MAX_ATTACHMENT = 8 * 1024 * 1024;
export async function attach(s, b) {
  const kind = text(b.entityKind, "Record type", 60), entityId = positive(b.entityId, "Record");
  await s.get(kind === "expenses" ? "expenses" : kind, entityId);
  const name = text(b.fileName, "File name", 200).replace(/[\\/:*?"<>|]+/g, "_");
  const data = String(b.dataBase64 || "");
  if (!/^[A-Za-z0-9+/=]+$/.test(data)) fail("File content is not valid");
  const size = Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (!size) fail("The file is empty");
  if (size > MAX_ATTACHMENT) fail("Attachments are limited to 8 MB each");
  const row = await s.add("attachments", { entityKind: kind, entityId, fileName: name, mimeType: String(b.mimeType || "application/octet-stream").slice(0, 120), size, note: String(b.note || "").slice(0, 300), dataBase64: data });
  await s.audit("ATTACHMENT_ADDED", row.id, { entityKind: kind, entityId });
  const { dataBase64, ...meta } = row;
  return meta;
}
export async function attachments(s, kind, id) {
  return (await s.collection("attachments").find({ companyId: s.companyId, entityKind: kind, entityId: Number(id), deleted: { $ne: true } }, { projection: { _id: 0, dataBase64: 0 } }).sort({ id: -1 }).toArray());
}
export async function attachmentCounts(s) {
  const rows = await s.collection("attachments").find({ companyId: s.companyId, deleted: { $ne: true } }, { projection: { _id: 0, entityKind: 1, entityId: 1 } }).toArray();
  const out = {};
  for (const r of rows) out[`${r.entityKind}:${r.entityId}`] = (out[`${r.entityKind}:${r.entityId}`] || 0) + 1;
  return out;
}
export async function removeAttachment(s, id) {
  const r = await s.get("attachments", id);
  await s.audit("ATTACHMENT_REMOVED", r.id, { entityKind: r.entityKind, entityId: r.entityId, fileName: r.fileName });
  await s.set("attachments", r.id, { deleted: true, dataBase64: "" });
  return { id: r.id, deleted: true };
}

// ---------------------------------------------------------------- master import (Excel / CSV)
// One spec per master: the columns of the template, in order. `lookup` columns
// take a code and are resolved to the record id; `money` columns take normal
// amounts (1,500.00) and are stored in minor units.
const C = (key, label, o = {}) => ({ key, label, ...o });
export const IMPORT_SPECS = {
  accounts: { title: "Chart of accounts", module: "ACCOUNTING", columns: [C("code", "Account code", { required: true, example: "1210" }), C("name", "Account name", { required: true, example: "Raw material stock" }), C("accountType", "Type", { required: true, options: ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"], example: "ASSET" }), C("normalBalance", "Normal balance", { options: ["DEBIT", "CREDIT"], example: "DEBIT", hint: "Left blank: DEBIT for assets/expenses, CREDIT otherwise" }), C("parentCode", "Parent account code", { lookup: "accounts", field: "parentId" }), C("reportGroup", "Statement line", { options: ["CASH", "RECEIVABLES", "INVENTORY", "OTHER_CURRENT_ASSET", "NON_CURRENT_ASSET", "CURRENT_LIABILITY", "NON_CURRENT_LIABILITY", "EQUITY", "REVENUE", "OTHER_INCOME", "COST_OF_SALES", "SELLING_EXPENSE", "ADMIN_EXPENSE", "FINANCE_COST", "INCOME_TAX"], example: "INVENTORY" }), C("isCashAccount", "Cash / bank account", { type: "boolean", example: "No" }), C("description", "Description")] },
  customerClasses: { title: "Customer classes", module: "SALES", columns: [C("code", "Class code", { required: true, example: "THIRD" }), C("name", "Class name", { required: true, example: "Third party" }), C("arAccountCode", "AR account code", { required: true, lookup: "accounts", field: "arAccountId", example: "1100" }), C("termsDays", "Credit terms (days)", { type: "number", example: "30" }), C("creditLimit", "Default credit limit", { type: "money", field: "creditLimitMinor" })] },
  customers: { title: "Customers", module: "SALES", columns: [C("code", "Customer code", { required: true, example: "C-ABC" }), C("name", "Customer name", { required: true, example: "ABC Traders (Pvt) Ltd" }), C("classCode", "Customer class code", { lookup: "customerClasses", field: "classId" }), C("contactPerson", "Contact person"), C("email", "Email"), C("phone", "Phone"), C("address", "Address"), C("taxNumber", "VAT / tax number"), C("termsDays", "Credit terms (days)", { type: "number", example: "30" }), C("creditLimit", "Credit limit", { type: "money", field: "creditLimitMinor", example: "500000" }), C("controlAccountCode", "AR control account code", { lookup: "accounts", field: "controlAccountId", hint: "Blank: from the class, else 1100" }), C("currencyCode", "Currency"), C("salesRep", "Sales rep"), C("writeOffAllowed", "Allow write-off", { type: "boolean" })] },
  vendorClasses: { title: "Vendor classes", module: "PURCHASES", columns: [C("code", "Class code", { required: true, example: "LOCAL" }), C("name", "Class name", { required: true, example: "Third-party local" }), C("apAccountCode", "AP account code", { required: true, lookup: "accounts", field: "apAccountId", example: "2000" }), C("termsDays", "Payment terms (days)", { type: "number", example: "30" })] },
  suppliers: { title: "Suppliers (vendors)", module: "PURCHASES", columns: [C("code", "Supplier code", { required: true, example: "S-XYZ" }), C("name", "Supplier name", { required: true, example: "XYZ Suppliers" }), C("classCode", "Vendor class code", { lookup: "vendorClasses", field: "classId" }), C("contactPerson", "Contact person"), C("email", "Email"), C("phone", "Phone"), C("address", "Address"), C("taxNumber", "VAT / tax number"), C("termsDays", "Payment terms (days)", { type: "number" }), C("controlAccountCode", "AP control account code", { lookup: "accounts", field: "controlAccountId", hint: "Blank: from the class, else 2000" }), C("bankName", "Bank"), C("bankBranch", "Bank branch"), C("bankAccountNumber", "Bank account number"), C("currencyCode", "Currency")] },
  unitsOfMeasure: { title: "Units of measure", module: "INVENTORY", columns: [C("code", "UOM code", { required: true, example: "KG" }), C("name", "Name", { required: true, example: "Kilogram" }), C("uomType", "Type", { options: ["WEIGHT", "COUNT", "VOLUME", "LENGTH"], example: "WEIGHT" }), C("decimals", "Decimals", { type: "number", example: "3" }), C("factor", "Factor to base", { type: "number", example: "1" })] },
  warehouses: { title: "Warehouses / stores", module: "INVENTORY", columns: [C("code", "Store code", { required: true, example: "MAIN" }), C("name", "Store name", { required: true, example: "Main warehouse" }), C("storeType", "Store type", { options: ["GENERAL", "RAW_MATERIAL", "PRODUCTION", "FINISHED_GOODS", "HIGH_VALUE"], example: "GENERAL" })] },
  taxRates: { title: "Tax codes", module: "FINANCE", columns: [C("code", "Tax code", { required: true, example: "VAT18" }), C("name", "Name", { required: true, example: "VAT 18%" }), C("ratePercent", "Rate %", { required: true, type: "percent", field: "rateBasisPoints", example: "18" }), C("taxCategory", "Category", { options: ["VAT", "OTHER", "EXEMPT"], example: "VAT" }), C("pricingMode", "Prices are", { options: ["EXCLUSIVE", "INCLUSIVE"], example: "EXCLUSIVE" }), C("outputAccountCode", "Output tax account code", { lookup: "accounts", field: "outputAccountId" }), C("inputAccountCode", "Input tax account code", { lookup: "accounts", field: "inputAccountId" })] },
  itemClasses: { title: "Item classes", module: "INVENTORY", columns: [C("code", "Class code", { required: true, example: "SPARES" }), C("name", "Class name", { required: true, example: "Spare parts" }), C("itemType", "Stock or service", { options: ["STOCK", "SERVICE"], example: "STOCK" }), C("nature", "Item nature", { options: ["RAW_MATERIAL", "PACKING", "FINISHED_GOOD", "TRADING", "CONSUMABLE", "SERVICE"], example: "CONSUMABLE" }), C("costingMethod", "Valuation", { options: ["WAC", "FIFO"], example: "WAC" }), C("unitOfMeasure", "Base unit", { example: "UNIT" }), C("inventoryAccountCode", "Inventory account code", { lookup: "accounts", field: "inventoryAccountId" }), C("salesAccountCode", "Sales account code", { lookup: "accounts", field: "salesAccountId" }), C("cogsAccountCode", "COGS account code", { lookup: "accounts", field: "cogsAccountId" }), C("expenseAccountCode", "Expense account code", { lookup: "accounts", field: "expenseAccountId" })] },
  items: { title: "Items (stock and non-stock)", module: "INVENTORY", columns: [C("code", "Item code", { required: true, example: "SP-001" }), C("name", "Item name", { required: true, example: "Forklift brake pad" }), C("itemType", "Stock or service", { required: true, options: ["STOCK", "SERVICE"], example: "STOCK" }), C("itemClassCode", "Item class code", { lookup: "itemClasses", field: "itemClassId" }), C("itemClass", "Item nature", { options: ["RAW_MATERIAL", "PACKING", "FINISHED_GOOD", "TRADING", "CONSUMABLE", "SERVICE"], example: "CONSUMABLE" }), C("unitOfMeasure", "Base unit", { example: "UNIT" }), C("purchaseUom", "Purchase unit"), C("costingMethod", "Valuation", { options: ["WAC", "FIFO"] }), C("trackingMode", "Lot/serial", { options: ["NONE", "LOT", "SERIAL"] }), C("salesPrice", "Sales price", { type: "money", field: "salesPriceMinor" }), C("purchasePrice", "Purchase price", { type: "money", field: "purchasePriceMinor" }), C("reorderLevel", "Reorder level", { type: "number" }), C("barcode", "Barcode"), C("category", "Category"), C("defaultWarehouseCode", "Default store code", { lookup: "warehouses", field: "defaultWarehouseId" }), C("preferredSupplierCode", "Preferred supplier code", { lookup: "suppliers", field: "preferredSupplierId" }), C("taxRateCode", "Tax code", { lookup: "taxRates", field: "taxRateId" }), C("inventoryAccountCode", "Inventory account code", { lookup: "accounts", field: "inventoryAccountId" }), C("salesAccountCode", "Sales account code", { lookup: "accounts", field: "salesAccountId" }), C("cogsAccountCode", "COGS account code", { lookup: "accounts", field: "cogsAccountId" }), C("expenseAccountCode", "Expense account code", { lookup: "accounts", field: "expenseAccountId" }), C("description", "Description")] },
  reasonCodes: { title: "Reason codes", module: "INVENTORY", columns: [C("code", "Reason code", { required: true, example: "FORKLIFT" }), C("name", "Description", { required: true, example: "Forklift repairs" }), C("usage", "Usage", { options: ["RECEIPT", "ISSUE", "ADJUSTMENT"], example: "ISSUE" }), C("accountCode", "Account code", { required: true, lookup: "accounts", field: "accountId", example: "6100" })] },
  paymentMethods: { title: "Payment methods", module: "BANKING", columns: [C("code", "Code", { required: true, example: "CHQ" }), C("name", "Description", { required: true, example: "Cheque" }), C("means", "Means", { options: ["CASH", "CHEQUE", "TRANSFER", "CARD", "DIRECT_DEBIT"], example: "CHEQUE" }), C("useInAR", "Use for receipts", { type: "boolean", example: "Yes" }), C("useInAP", "Use for payments", { type: "boolean", example: "Yes" })] },
  entryTypes: { title: "Entry types", module: "BANKING", columns: [C("code", "Entry type", { required: true, example: "BANKCHG" }), C("name", "Description", { required: true, example: "Bank charges" }), C("direction", "Direction", { required: true, options: ["RECEIPT", "DISBURSEMENT"], example: "DISBURSEMENT" }), C("offsetAccountCode", "Offset account code", { required: true, lookup: "accounts", field: "offsetAccountId", example: "7100" })] },
  bankAccounts: { title: "Cash accounts (bank & petty cash)", module: "BANKING", columns: [C("code", "Cash account", { required: true, example: "BOC-CUR" }), C("name", "Description", { required: true, example: "BOC current account" }), C("accountNumber", "Bank account number", { required: true, example: "0001234567" }), C("glAccountCode", "GL cash account code", { required: true, lookup: "accounts", field: "glAccountId", example: "1010" }), C("bankName", "Bank"), C("branch", "Branch")] },
  assetCategories: { title: "Fixed asset classes", module: "ASSETS", columns: [C("code", "Class code", { required: true, example: "COMP" }), C("name", "Class name", { required: true, example: "Computer equipment" }), C("usefulLifeMonths", "Useful life (months)", { type: "number", required: true, example: "48" }), C("depreciationMethod", "Method", { options: ["STRAIGHT_LINE", "REDUCING_BALANCE"], example: "STRAIGHT_LINE" }), C("assetAccountCode", "Asset cost account code", { required: true, lookup: "accounts", field: "assetAccountId" }), C("accumulatedAccountCode", "Accumulated depreciation account code", { required: true, lookup: "accounts", field: "accumulatedAccountId" }), C("expenseAccountCode", "Depreciation expense account code", { required: true, lookup: "accounts", field: "expenseAccountId" }), C("gainLossAccountCode", "Gain/loss on disposal account code", { lookup: "accounts", field: "gainLossAccountId" }), C("accrualAccountCode", "FA accrual (clearing) account code", { lookup: "accounts", field: "accrualAccountId" }), C("taxUsefulLifeMonths", "Tax book life (months)", { type: "number" })] },
  assets: { title: "Fixed asset register (opening)", module: "ASSETS", columns: [C("code", "Asset number", { hint: "Blank: next FA number", example: "FA-0001" }), C("name", "Description", { required: true, example: "Dell laptop" }), C("classCode", "Asset class code", { required: true, lookup: "assetCategories", field: "categoryId", example: "COMP" }), C("date", "Acquisition date", { required: true, type: "date", example: "2024-04-15" }), C("cost", "Cost", { required: true, type: "money", field: "costMinor", example: "350000" }), C("accumulatedDepreciation", "Accumulated depreciation at go-live", { type: "money", field: "openingAccumulatedMinor", example: "120000" }), C("openingThroughDate", "Depreciated up to (go-live date)", { type: "date", example: "2026-03-31" }), C("usefulLifeMonths", "Useful life (months)", { type: "number", hint: "Blank: from the class" }), C("salvage", "Residual value", { type: "money", field: "salvageMinor" }), C("offsetAccountCode", "Opening balance offset account code", { required: true, lookup: "accounts", field: "offsetAccountId", example: "3000" }), C("location", "Location"), C("department", "Division / department"), C("custodian", "Custodian"), C("serialNumber", "Serial number"), C("quantity", "Units", { type: "number", example: "1" })] },
  arInvoices: { title: "AR invoices", module: "SALES", transactional: true, columns: [C("invoiceRef", "Invoice group reference", { required: true, example: "IMP-1001", hint: "Rows with the same value become one invoice" }), C("customerCode", "Customer code", { required: true, lookup: "customers", field: "partyId", example: "C-ABC" }), C("date", "Invoice date", { required: true, type: "date", example: "2026-12-14" }), C("dueDate", "Due date", { type: "date", hint: "Blank: invoice date + customer terms" }), C("itemCode", "Service / item code", { required: true, lookup: "items", field: "itemId", example: "STORAGE" }), C("description", "Line description", { example: "Pallet storage December" }), C("quantity", "Quantity", { required: true, type: "number", example: "120" }), C("unitPrice", "Unit price", { required: true, type: "money", field: "unitPriceMinor", example: "450" }), C("taxCode", "Tax code", { lookup: "taxRates", field: "taxRateId", hint: "Blank: the item's default tax" }), C("customerReference", "Customer reference / PO")] },
  journals: { title: "Journal transactions (GL)", module: "ACCOUNTING", journal: true, columns: [C("reference", "Journal reference", { required: true, example: "JV-2026-12-01", hint: "Rows with the same reference become one balanced journal" }), C("date", "Posting date", { required: true, type: "date", example: "2026-12-31" }), C("accountCode", "Account code", { required: true, lookup: "accounts", field: "accountId", example: "6100" }), C("description", "Line description", { example: "December accrual" }), C("debit", "Debit", { type: "money", field: "debitMinor", example: "25000" }), C("credit", "Credit", { type: "money", field: "creditMinor", example: "" }), C("costCenterCode", "Cost centre code", { lookup: "costCenters", field: "costCenterId" }), C("branchCode", "Branch code", { lookup: "branches", field: "branchId" }), C("memo", "Journal memo", { hint: "Taken from the first row of each journal" }), C("post", "Post", { type: "boolean", example: "Yes", hint: "Yes (default): post to the GL as a GL batch. No: leave as a draft journal" })] },
  glOpening: { title: "Opening GL trial balance", module: "ACCOUNTING", opening: "GL", columns: [C("date", "Opening date", { required: true, type: "date", example: "2026-04-01", hint: "Same date on every row: the go-live date" }), C("accountCode", "Account code", { required: true, lookup: "accounts", field: "account", example: "1010" }), C("debit", "Debit", { type: "money", field: "debitMinor", example: "250000" }), C("credit", "Credit", { type: "money", field: "creditMinor" }), C("description", "Description")] },
  arOpening: { title: "Opening customer balances (open invoices)", module: "SALES", opening: "AR", columns: [C("openingDate", "Go-live (posting) date", { required: true, type: "date", example: "2026-04-01", hint: "Same date as the GL opening; the invoice keeps its own date for ageing" }), C("customerCode", "Customer code", { required: true, lookup: "customers", field: "party", example: "C-ABC" }), C("reference", "Invoice number (old system)", { required: true, example: "INV-1029" }), C("date", "Invoice date", { required: true, type: "date", example: "2026-03-15" }), C("dueDate", "Due date", { type: "date", example: "2026-04-14" }), C("amount", "Open amount", { required: true, type: "money", field: "amountMinor", example: "125000" })] },
  apOpening: { title: "Opening supplier balances (open bills)", module: "PURCHASES", opening: "AP", columns: [C("openingDate", "Go-live (posting) date", { required: true, type: "date", example: "2026-04-01", hint: "Same date as the GL opening; the invoice keeps its own date for ageing" }), C("supplierCode", "Supplier code", { required: true, lookup: "suppliers", field: "party", example: "S-XYZ" }), C("reference", "Bill number (supplier)", { required: true, example: "B-5581" }), C("date", "Bill date", { required: true, type: "date", example: "2026-03-20" }), C("dueDate", "Due date", { type: "date" }), C("amount", "Open amount", { required: true, type: "money", field: "amountMinor", example: "84000" })] },
  stockOpening: { title: "Opening stock", module: "INVENTORY", opening: "STOCK", columns: [C("date", "Opening date", { required: true, type: "date", example: "2026-04-01" }), C("itemCode", "Item code", { required: true, lookup: "items", field: "item", example: "SP-001" }), C("warehouseCode", "Store code", { required: true, lookup: "warehouses", field: "warehouse", example: "MAIN" }), C("quantity", "Quantity", { required: true, type: "number", example: "40" }), C("value", "Total value", { required: true, type: "money", field: "valueMinor", example: "60000", hint: "Quantity × unit cost" })] },
  deferralCodes: { title: "Deferral codes", module: "FINANCE", columns: [C("code", "Deferral code", { required: true, example: "INSUR" }), C("name", "Description", { required: true, example: "Insurance prepaid" }), C("kind", "Expense or revenue", { options: ["EXPENSE", "REVENUE"], example: "EXPENSE" }), C("deferralAccountCode", "Deferral (prepaid / unearned) account code", { required: true, lookup: "accounts", field: "deferralAccountId" }), C("recognitionAccountCode", "Recognition account code", { lookup: "accounts", field: "recognitionAccountId" })] },
};
function convertCell(col, v) {
  if (v == null) return undefined;
  if (typeof v === "string") v = v.trim();
  if (v === "") return undefined;
  const t = col.type;
  if (t === "boolean") return yes(v);
  if (t === "number") {
    const n = Number(String(v).replace(/,/g, ""));
    if (!Number.isFinite(n)) throw Error(`${col.label}: "${v}" is not a number`);
    return n;
  }
  if (t === "money" || t === "percent") {
    const n = Number(String(v).replace(/,/g, ""));
    if (!Number.isFinite(n)) throw Error(`${col.label}: "${v}" is not an amount`);
    return Math.round(n * 100);
  }
  if (t === "date") {
    const x = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x)) throw Error(`${col.label}: use dates as YYYY-MM-DD`);
    return x;
  }
  if (col.options) {
    const u = String(v).toUpperCase().replace(/[\s-]+/g, "_");
    if (!col.options.includes(u)) throw Error(`${col.label}: "${v}" must be one of ${col.options.join(", ")}`);
    return u;
  }
  return String(v);
}
export class ImportResult extends Error {
  constructor(result) {
    super("Import preview");
    this.result = result;
  }
}
// Validate every row on its own; commit only when asked and when no row failed
// (or, with skipErrors, the valid rows only). Preview always rolls back.
export async function importMasters(s, b, saveMaster) {
  const spec = IMPORT_SPECS[b.kind];
  if (!spec) fail("Choose a master to import");
  if (!Array.isArray(b.records) || !b.records.length) fail("The file has no data rows");
  if (b.records.length > 2000) fail("Import at most 2,000 rows at a time");
  const results = [];
  const createdIds = [];
  if (spec.transactional) return importInvoices(s, b, spec);
  if (spec.journal) return importJournals(s, b, spec);
  if (spec.opening) return importOpening(s, b, spec, saveMaster);
  for (let i = 0; i < b.records.length; i++) {
    const raw = b.records[i] || {};
    const row = { rowNumber: Number(raw.__row || i + 2), code: String(raw.code ?? "").trim(), name: String(raw.name ?? "").trim() };
    try {
      const body = {};
      for (const col of spec.columns) {
        const v = convertCell(col, raw[col.key]);
        if (v === undefined) {
          if (col.required) throw Error(`${col.label} is required`);
          continue;
        }
        if (col.lookup) body[col.field] = (await byCode(s, col.lookup, v, col.label.replace(/ code$/, ""))).id;
        else body[col.field || col.key] = v;
      }
      if (b.kind === "accounts" && !body.normalBalance) body.normalBalance = ["ASSET", "EXPENSE"].includes(body.accountType) ? "DEBIT" : "CREDIT";
      if (b.kind === "items" && !body.itemClass && !body.itemClassId) body.itemClass = body.itemType === "SERVICE" ? "SERVICE" : "TRADING";
      if (body.code && b.kind !== "assets" && (await s.all(b.kind, { code: body.code })).length) throw Error(`Code ${body.code} already exists; imports add new records and never overwrite`);
      let saved;
      if (b.kind === "assets") {
        saved = await saveAsset(s, { ...body, sourceType: "OPENING" });
        saved = await capitalize(s, saved.id, { offsetAccountId: body.offsetAccountId, openingAccumulatedMinor: body.openingAccumulatedMinor || 0, openingThroughDate: body.openingThroughDate || body.date });
      } else saved = await saveMaster(s, b.kind, body);
      createdIds.push(saved.id);
      results.push({ ...row, code: saved.code || row.code, status: "OK", message: "Ready" });
    } catch (e) {
      results.push({ ...row, status: "ERROR", message: e.message });
      if (!b.preview && !b.skipErrors) break;
    }
  }
  const errors = results.filter((r) => r.status === "ERROR").length;
  const summary = { kind: b.kind, title: spec.title, total: b.records.length, valid: results.length - errors, errors, results };
  if (b.preview !== false || (errors && !b.skipErrors)) throw new ImportResult({ preview: true, committed: false, ...summary });
  if (errors && b.skipErrors) fail("Rows with errors cannot be skipped inside one import. Remove them from the file and import again.");
  const r = await s.add("imports", { kind: b.kind, count: createdIds.length, ids: createdIds, fileName: String(b.fileName || "").slice(0, 200), status: "COMMITTED" });
  await s.audit("MASTERS_IMPORTED", r.id, { kind: b.kind, count: createdIds.length });
  return { ...r, committed: true, ...summary };
}
export async function importLookups(s, kind) {
  const spec = IMPORT_SPECS[kind];
  if (!spec) fail("Unknown import");
  const out = {};
  for (const col of spec.columns.filter((c) => c.lookup)) {
    if (out[col.lookup]) continue;
    out[col.lookup] = (await s.all(col.lookup)).filter((r) => r.isActive !== false).map((r) => ({ code: r.code, name: r.name, ...(r.accountType ? { type: r.accountType } : {}) })).sort((a, b) => String(a.code).localeCompare(String(b.code)));
  }
  return out;
}

// AR invoices from a spreadsheet: rows grouped by "invoice group" into draft
// invoices; finance reviews and posts them as usual (AR blueprint 4.1).
async function importInvoices(s, b, spec) {
  const groups = new Map(), results = [];
  for (let i = 0; i < b.records.length; i++) {
    const raw = b.records[i] || {}, rowNumber = Number(raw.__row || i + 2);
    try {
      const v = {};
      for (const col of spec.columns) {
        const x = convertCell(col, raw[col.key]);
        if (x === undefined) { if (col.required) throw Error(`${col.label} is required`); continue; }
        v[col.field || col.key] = col.lookup ? (await byCode(s, col.lookup, x, col.label.replace(/ code$/, ""))).id : x;
      }
      const g = groups.get(v.invoiceRef) || { ref: v.invoiceRef, partyId: v.partyId, date: v.date, dueDate: v.dueDate, customerReference: v.customerReference, lines: [], rows: [] };
      if (g.partyId !== v.partyId || g.date !== v.date) throw Error(`Rows of ${v.invoiceRef} must share one customer and date`);
      g.lines.push({ itemId: v.itemId, description: v.description, quantity: String(v.quantity), unitPriceMinor: v.unitPriceMinor, ...(v.taxRateId ? { taxRateId: v.taxRateId } : {}) });
      g.rows.push(rowNumber);
      groups.set(v.invoiceRef, g);
      results.push({ rowNumber, code: String(v.invoiceRef), name: raw.description || "", status: "OK", message: "Ready" });
    } catch (e) {
      results.push({ rowNumber, code: String(raw.invoiceRef || ""), name: String(raw.customerCode || ""), status: "ERROR", message: e.message });
    }
  }
  const warehouse = (await s.all("warehouses")).find((w) => w.isActive !== false);
  const created = [];
  for (const g of groups.values()) {
    try {
      const party = await s.get("customers", g.partyId);
      const due = g.dueDate || new Date(Date.parse(g.date + "T00:00:00Z") + (party.termsDays || 0) * 864e5).toISOString().slice(0, 10);
      const doc = await d.document(s, { kind: "AR_INVOICE", docType: "INVOICE", partyId: g.partyId, date: g.date, dueDate: due, warehouseId: warehouse?.id, externalRef: String(g.customerReference || g.ref).slice(0, 60), notes: `Imported from ${b.fileName || "file"} (${g.ref})`, lines: g.lines }, null);
      created.push(doc.id);
      for (const r of results.filter((x) => g.rows.includes(x.rowNumber))) r.message = `Draft ${doc.number}`;
    } catch (e) {
      for (const r of results.filter((x) => g.rows.includes(x.rowNumber))) { r.status = "ERROR"; r.message = e.message; }
    }
  }
  const errors = results.filter((r) => r.status === "ERROR").length;
  const summary = { kind: b.kind, title: spec.title, total: b.records.length, valid: results.length - errors, errors, invoices: created.length, results };
  if (b.preview !== false || errors) throw new ImportResult({ preview: true, committed: false, ...summary });
  const r = await s.add("imports", { kind: b.kind, count: created.length, ids: created, fileName: String(b.fileName || "").slice(0, 200), status: "COMMITTED" });
  await s.audit("INVOICES_IMPORTED", r.id, { count: created.length });
  return { ...r, committed: true, ...summary };
}

// 2.4: journal transactions. Rows are grouped by reference into balanced
// journals, checked in full on preview, then created as manual journals and
// posted as GL-module batches (GL-000123) that link back to the journal.
async function importJournals(s, b, spec) {
  const groups = new Map(), results = [];
  for (let i = 0; i < b.records.length; i++) {
    const raw = b.records[i] || {}, rowNumber = Number(raw.__row || i + 2);
    try {
      const v = {};
      for (const col of spec.columns) {
        const x = convertCell(col, raw[col.key]);
        if (x === undefined) { if (col.required) throw Error(`${col.label} is required`); continue; }
        v[col.field || col.key] = col.lookup ? (await byCode(s, col.lookup, x, col.label.replace(/ code$/, ""))).id : x;
      }
      const dr = v.debitMinor || 0, cr = v.creditMinor || 0;
      if (dr < 0 || cr < 0) throw Error("Debit and credit cannot be negative");
      if ((dr > 0) === (cr > 0)) throw Error("Enter either a debit or a credit on each row");
      const acc = await s.get("accounts", v.accountId);
      if (acc.isActive === false) throw Error(`Account ${acc.code} is inactive`);
      const ref = String(v.reference);
      const g = groups.get(ref) || { ref, date: v.date, memo: v.memo, post: v.post !== false, lines: [], rows: [] };
      if (g.date !== v.date) throw Error(`All rows of ${ref} must have the same posting date`);
      g.lines.push({ accountId: v.accountId, debitMinor: dr, creditMinor: cr, description: v.description || "", ...(v.costCenterId ? { costCenterId: v.costCenterId } : {}), ...(v.branchId ? { branchId: v.branchId } : {}) });
      g.rows.push(rowNumber);
      groups.set(ref, g);
      results.push({ rowNumber, code: ref, name: `${acc.code} ${acc.name}`, status: "OK", message: "Ready" });
    } catch (e) {
      results.push({ rowNumber, code: String(raw.reference || ""), name: String(raw.accountCode || ""), status: "ERROR", message: e.message });
    }
  }
  const mark = (g, status, message) => { for (const r of results.filter((x) => g.rows.includes(x.rowNumber))) { if (status) r.status = status; r.message = message; } };
  const existing = new Set((await s.all("expenses")).map((x) => x.importRef).filter(Boolean));
  for (const g of groups.values()) {
    const dr = g.lines.reduce((n, l) => n + l.debitMinor, 0), cr = g.lines.reduce((n, l) => n + l.creditMinor, 0);
    if (g.lines.length < 2) mark(g, "ERROR", `${g.ref}: a journal needs at least two rows`);
    else if (dr !== cr) mark(g, "ERROR", `${g.ref} is out of balance: debits ${(dr / 100).toFixed(2)}, credits ${(cr / 100).toFixed(2)}`);
    else if (existing.has(g.ref)) mark(g, "ERROR", `${g.ref} was already imported`);
    else mark(g, null, `Balanced · ${(dr / 100).toFixed(2)}${g.post ? "" : " · draft"}`);
  }
  // Each balanced journal is created and posted inside the import transaction, on preview too
  // (a preview is rolled back), so open periods, approvals and control accounts are checked up front.
  const created = [], batches = [];
  const bad = new Set(results.filter((r) => r.status === "ERROR").map((r) => r.code));
  for (const g of groups.values()) {
    if (bad.has(g.ref)) continue;
    try {
      const draft = await d.journalDraft(s, { date: g.date, memo: g.memo || `Imported journal ${g.ref}`, lines: g.lines });
      await s.set("expenses", draft.id, { importRef: g.ref });
      created.push(draft.id);
      if (g.post) {
        const posted = await d.postJournalDraft(s, draft.id);
        const j = await s.get("journals", posted.journalId);
        batches.push(j.batchNumber);
        mark(g, null, b.preview !== false ? `Balanced · posts as a GL batch` : `Posted ${j.batchNumber}`);
      } else mark(g, null, b.preview !== false ? "Balanced · saved as draft" : "Draft journal created");
    } catch (e) { mark(g, "ERROR", `${g.ref}: ${e.message}`); }
  }
  const errors = results.filter((r) => r.status === "ERROR").length;
  const summary = { kind: b.kind, title: spec.title, total: b.records.length, valid: results.length - errors, errors, journals: groups.size, results };
  if (b.preview !== false || errors) throw new ImportResult({ preview: true, committed: false, ...summary });
  const r = await s.add("imports", { kind: b.kind, count: created.length, ids: created, fileName: String(b.fileName || "").slice(0, 200), status: "COMMITTED" });
  await s.audit("JOURNALS_IMPORTED", r.id, { count: created.length, batches });
  return { ...r, committed: true, ...summary, batches };
}

// Opening balances: rows are checked one by one; the GL trial balance becomes
// one journal, open items become posted documents, stock becomes adjustments.
// All post against 3900 Opening balance clearing.
async function importOpening(s, b, spec) {
  const results = [], ok = [];
  for (let i = 0; i < b.records.length; i++) {
    const raw = b.records[i] || {}, rowNumber = Number(raw.__row || i + 2);
    try {
      const v = { rowNumber };
      for (const col of spec.columns) {
        const x = convertCell(col, raw[col.key]);
        if (x === undefined) { if (col.required) throw Error(`${col.label} is required`); continue; }
        v[col.field || col.key] = col.lookup ? await byCode(s, col.lookup, x, col.label.replace(/ code$/, "")) : x;
      }
      if (spec.opening === "GL" && !v.debitMinor === !v.creditMinor) throw Error("Enter either a debit or a credit");
      if (v.amountMinor != null && v.amountMinor <= 0) throw Error("Open amount must be positive (enter customer/supplier credits as a credit memo)");
      ok.push(v);
      results.push({ rowNumber, code: String(raw.accountCode || raw.customerCode || raw.supplierCode || raw.itemCode || ""), name: String(raw.reference || raw.description || ""), status: "OK", message: "Ready" });
    } catch (e) {
      results.push({ rowNumber, code: String(raw.accountCode || raw.customerCode || raw.supplierCode || raw.itemCode || ""), name: String(raw.reference || ""), status: "ERROR", message: e.message });
    }
  }
  let summary = "";
  if (!results.some((r) => r.status === "ERROR")) {
    try {
      if (spec.opening === "GL") {
        const dates = new Set(ok.map((r) => r.date));
        if (dates.size !== 1) throw Error("Use one opening date for every row");
        const r = await platform.openingGl(s, ok.map((x) => ({ ...x, account: x.account })), [...dates][0]);
        summary = `Journal posted; ${r.clearingMinor ? (Math.abs(r.clearingMinor) / 100).toFixed(2) + " left in 3900 for open items and stock" : "balanced"}`;
      } else if (spec.opening === "STOCK") {
        const clear = (await amap.find(s, "3900")) || fail('Map the "Opening balance clearing" account under General ledger › Account mapping');
        for (const r of ok) await d.inventoryAdjustment(s, { itemId: r.item.id, warehouseId: r.warehouse.id, date: r.date, quantity: String(r.quantity), valueMinor: r.valueMinor, offsetAccountId: clear.id, reason: "Opening stock", opening: true });
      } else for (const r of ok) await platform.openingItem(s, spec.opening, r);
    } catch (e) {
      const row = results.find((x) => x.rowNumber === e.row) || results[0];
      row.status = "ERROR"; row.message = e.message;
    }
  }
  const errors = results.filter((r) => r.status === "ERROR").length;
  const out = { kind: b.kind, title: spec.title, total: b.records.length, valid: results.length - errors, errors, results, summary };
  if (b.preview !== false || errors) throw new ImportResult({ preview: true, committed: false, ...out });
  const r = await s.add("imports", { kind: b.kind, count: ok.length, fileName: String(b.fileName || "").slice(0, 200), status: "COMMITTED" });
  await s.audit("OPENING_BALANCES_IMPORTED", r.id, { kind: b.kind, count: ok.length });
  return { ...r, committed: true, ...out };
}
