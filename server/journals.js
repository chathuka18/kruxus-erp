// GL journal batches by module (2.4). Every posted journal carries the module
// that produced it (AR, AP, CA, FA, IN, MF, SV, PM, TX, GL) and a batch number
// from that module's sequence (AR000123 …). It resolves back to its source
// document, and the source document resolves to its journals.

export const MODULES = {
  AR: "Accounts receivable", PS: "Point of sale", AP: "Accounts payable", CA: "Cash management", FA: "Fixed assets",
  IN: "Inventory", MF: "Manufacturing", SV: "Service & repairs", PM: "Projects", TX: "Tax", GL: "General ledger",
};

// sourceType → [module, source tables to look in]
const SOURCES = {
  AR_INVOICE: [null, ["documents"]], AP_BILL: ["AP", ["documents"]], DOCUMENT: [null, ["documents"]], POS_SALE: ["PS", ["posSales", "documents"]],
  AR_RECEIPT: ["AR", ["settlements"]], AP_PAYMENT: ["AP", ["settlements"]], SETTLEMENT_REVERSAL: [null, ["settlements"]],
  CREDIT: [null, ["credits"]], CREDIT_REVERSAL: [null, ["credits"]], ADVANCE_REVERSAL: [null, ["advances"]], ADVANCE_APPLY_REVERSAL: [null, ["advances"]], DEPRECIATION_REVERSAL: ["FA", ["faDepreciationRuns"]], VAT_RETURN: ["TX", ["vatReturns"]], VAT_RETURN_REVERSAL: ["TX", ["vatReturns"]], CREDIT_REFUND: [null, ["credits"]], TAX_CREDIT_NOTE: ["AR", ["credits"]],
  ADVANCE: [null, ["advances"]], ADVANCE_APPLY: [null, ["advances", "applications"]], ADVANCE_REFUND: [null, ["advances"]],
  AR_WRITE_OFF: ["AR", ["arWriteOffs"]],
  AP_RECEIPT: ["IN", ["fulfillments"]], AR_DELIVERY: ["IN", ["fulfillments"]], GIN: ["IN", ["dispatches", "documents"]],
  STOCK_ADJUSTMENT: ["IN", ["counts", "stockAdjustments"]], ADJUSTMENT: ["IN", ["counts"]], INVENTORY_VALUE: ["IN", ["valueAdjustments", "counts"]], TRANSFER: ["IN", ["transfers"]],
  BANK_TRANSACTION: ["CA", ["expenses", "bankTransactions"]], CASH_TRANSACTION: ["CA", ["cashTransactions"]], CASH_TRANSACTION_REVERSAL: ["CA", ["cashTransactions"]],
  FUND_TRANSFER: ["CA", ["fundTransfers"]], BANK_MATCH_ADJUSTMENT: ["CA", ["bankLines", "bankReconSessions"]], BANK_LINE_ENTRY: ["CA", ["bankLines"]], BANK_LINE_ENTRY_REVERSAL: ["CA", ["bankLines"]],
  BANK_ADJUSTMENT_REVERSAL: ["CA", ["bankLines"]], SUSPENSE_RESOLUTION: ["CA", ["bankLines"]], RECONCILIATION: ["CA", ["bankReconciliations"]], BANK: ["CA", ["expenses"]], CASH: ["CA", ["expenses"]],
  ASSET_CAPITALIZATION: ["FA", ["assets"]], ASSET_DISPOSAL: ["FA", ["assets", "assetDisposals"]], DEPRECIATION: ["FA", ["faDepreciationRuns", "depreciationRuns"]],
  PRODUCTION_ISSUE: ["MF", ["productionBatches"]], PRODUCTION_COMPLETION: ["MF", ["productionBatches"]], PRODUCTION_CANCEL: ["MF", ["productionBatches"]], PRODUCTION_REOPEN: ["MF", ["productionBatches"]],
  REPAIR_PARTS: ["SV", ["repairs"]], REPAIR_PART_RETURN: ["SV", ["repairs"]], REPAIR_LABOUR: ["SV", ["repairs"]], REPAIR_COST: ["SV", ["repairs"]],
  JOB_TIMESHEET: ["PM", ["timesheets"]], JOB_MATERIAL_ISSUE: ["PM", ["jobIssues", "jobs"]], JOB_MATERIAL_RETURN: ["PM", ["jobIssues", "jobs"]], JOB_ALLOCATION: ["PM", ["jobAllocations"]], JOB_ALLOCATION_REVERSAL: ["PM", ["jobAllocations"]],
  IOU_DISBURSEMENT: ["PM", ["ious"]], IOU_SETTLEMENT: ["PM", ["ious"]], IOU_SETTLEMENT_REVERSAL: ["PM", ["ious"]], IOU_REFUND: ["PM", ["ious"]], IOU_WRITE_OFF: ["PM", ["ious"]],
  SSCL_ACCRUAL: ["TX", ["ssclAccruals"]],
  MANUAL_JOURNAL: ["GL", ["expenses"]], JOURNAL: ["GL", ["expenses"]], MANUAL_REVERSAL: ["GL", ["expenses", "journals"]], BANK_REVERSAL: ["CA", ["expenses"]], DOCUMENT_REVERSAL: [null, ["documents"]], OPENING_BALANCE: ["GL", ["documents", "imports"]], YEAR_CLOSE: ["GL", ["yearCloses"]], YEAR_CLOSE_REVERSAL: ["GL", ["yearCloses"]], RECURRING: ["GL", ["recurring"]],
  FX_REVALUATION: ["GL", ["revaluations"]], DEFERRAL_SETUP: ["GL", ["deferrals"]], DEFERRAL_RECOGNITION: ["GL", ["deferrals"]],
};
// where a record of a table opens in the interface
const VIEW = {
  documents: (r) => (r.kind === "AP_BILL" ? "ap-bills" : r.docType === "CASH_SALE" ? "ar-cash-sales" : "ar-invoices"), settlements: (r) => (r.kind === "AP_PAYMENT" ? "ap-payments" : "ar-receipts"),
  credits: (r) => (r.kind === "AP_CREDIT" ? "ap-debits" : "ar-credits"), advances: (r) => (String(r.kind || "").startsWith("AP") ? "ap-prepayments" : "ar-prepayments"),
  fulfillments: (r) => (r.kind === "AP_RECEIPT" || r.kind === "PURCHASE" ? "grn" : "fulfillments"), assets: () => "assets", productionBatches: () => "productionBatches", repairs: () => "repairs",
  cashTransactions: () => "cashTransactions", fundTransfers: () => "fundTransfers", expenses: (r) => (r.entityType === "BANK" ? "bankTransactions" : "journal"), counts: () => "counts", timesheets: () => "timesheets", ious: () => "ious",
  jobIssues: () => "jobIssues", jobAllocations: () => "jobAllocations", stockCounts: () => "stockCounts", stockAdjustments: () => "stockAdjustments", arWriteOffs: () => "arWriteOffs",
  vatReturns: () => "vatReturns",
  faDepreciationRuns: () => "faDepreciationRuns", ssclAccruals: () => "ssclAccruals", dispatches: () => "dispatches",
};
const PFX = { expenses: "JV-", counts: "ADJ-", journals: "JNL-", assets: "FA-", imports: "IMP-" };
const LABEL = (r, t) => r?.number || r?.code || r?.importRef || r?.reference || r?.bankReference || (!PFX[t] && r?.name) || (r?.fiscalYear ? `Year ${r.fiscalYear}` : "") || (r ? `${PFX[t] || "#"}${r.id}` : "");

const sideOf = (kind) => (/^AR_POS/.test(String(kind || "")) ? "PS" : /^AP|PURCHASE|SUPPLIER/.test(String(kind || "")) ? "AP" : "AR");

export async function moduleOf(s, sourceType, sourceId) {
  const [mod, tables] = SOURCES[sourceType] || [];
  if (mod) return mod;
  if (tables && sourceId) for (const t of tables) {
    const r = await s.get(t, Number(sourceId)).catch(() => null);
    if (r) return sideOf(r.kind);
  }
  if (/^AP_/.test(sourceType || "")) return "AP";
  if (/^AR_/.test(sourceType || "")) return "AR";
  return "GL";
}

// Records point at their journals (journalId, cogsJournalId, journalIds, issues[].journalId …);
// that pointer is the true source. Otherwise the journal's sourceId (ids are unique per company).
function pointers(r) {
  const out = [];
  for (const [k, v] of Object.entries(r)) {
    if (/journalId$/i.test(k) && typeof v === "number") out.push(v);
    else if (/journalIds$/i.test(k) && Array.isArray(v)) out.push(...v.filter((x) => typeof x === "number"));
    else if (Array.isArray(v) && v.length && typeof v[0] === "object") for (const x of v) if (x && typeof x.journalId === "number") out.push(x.journalId);
  }
  return out;
}
async function index(s, table, cache) {
  if (!cache.has(table)) {
    const m = new Map();
    for (const r of await s.all(table).catch(() => [])) for (const id of pointers(r)) if (!m.has(id)) m.set(id, r);
    cache.set(table, m);
  }
  return cache.get(table);
}
const DOC_TYPE = { INVOICE: "Invoice", DEBIT_MEMO: "Debit memo", CASH_SALE: "Cash sale", BILL: "Supplier invoice", CREDIT_ADJ: "Credit adjustment" };
const typeName = (t, r) => t === "documents" ? DOC_TYPE[r.docType] || (r.kind === "AP_BILL" ? "Supplier invoice" : "Invoice")
  : t === "settlements" ? (r.kind === "AP_PAYMENT" ? "Payment" : "Receipt") : t === "credits" ? (r.kind === "AP_CREDIT" ? "Debit memo" : "Credit memo")
  : t === "fulfillments" ? (r.kind === "AP_RECEIPT" ? "Goods receipt" : "Delivery") : t === "advances" ? "Prepayment" : t === "expenses" ? (r.entityType === "BANK" ? "Bank transaction" : "Journal voucher") : "";
const describe = (t, r) => ({ table: t, id: r.id, number: LABEL(r, t), typeName: typeName(t, r), view: VIEW[t]?.(r) || t, status: r.status || "", partyId: r.partyId || null, date: r.date || "" });
export async function resolveSource(s, j, cache = new Map()) {
  const [, tables = []] = SOURCES[j.sourceType] || [];
  for (const t of tables) { if (t === "journals") continue; const hit = (await index(s, t, cache)).get(j.id); if (hit) return describe(t, hit); }
  if (j.sourceId) for (const t of tables) {
    const r = await s.get(t, Number(j.sourceId)).catch(() => null);
    if (r) return describe(t, r);
  }
  return null;
}

// Journals of a source record (the reverse link).
export async function journalsOf(s, table, id) {
  const types = Object.entries(SOURCES).filter(([, [, ts]]) => ts.includes(table)).map(([k]) => k);
  const rec = await s.get(table, Number(id));
  const direct = new Set(pointers(rec));
  const all = await s.all("journals");
  return all.filter((j) => direct.has(j.id) || (types.includes(j.sourceType) && Number(j.sourceId) === Number(id)) || all.some((x) => direct.has(x.id) && x.reversalJournalId === j.id))
    .sort((a, b) => (a.entryDate + a.id).localeCompare(b.entryDate + b.id));
}

// The register of posted entries for a period: one row per journal line.
export async function register(s, q = {}) {
  const from = String(q.from || "0000-01-01"), to = String(q.to || "9999-12-31");
  const mod = String(q.module || "").toUpperCase(), acct = Number(q.accountId || 0), search = String(q.q || "").toLowerCase();
  const [journals, accounts] = await Promise.all([s.all("journals"), s.all("accounts")]);
  const A = new Map(accounts.map((a) => [a.id, a]));
  const rows = [];
  const idx = new Map();
  for (const j of journals) {
    if (j.entryDate < from || j.entryDate > to) continue;
    const m = j.module || (await moduleOf(s, j.sourceType, j.sourceId));
    if (mod && m !== mod) continue;
    const lines = (j.lines || []).filter((l) => !acct || l.accountId === acct);
    if (!lines.length) continue;
    const src = await resolveSource(s, j, idx);
    for (const l of lines) {
      const a = A.get(l.accountId);
      const row = {
        journalId: j.id, batchNumber: j.batchNumber || `#${j.id}`, module: m, date: j.entryDate, sourceType: j.sourceType,
        sourceNumber: src?.number || "", sourceView: src?.view || "", sourceTable: src?.table || "", sourceId: src?.id || null,
        accountCode: a?.code || "", accountName: a?.name || "", description: l.description || j.memo,
        debitMinor: l.debitMinor || 0, creditMinor: l.creditMinor || 0, memo: j.memo, reversed: !!j.reversalJournalId, userId: j.createdBy, postedAt: j.createdAt,
      };
      if (search && !`${row.batchNumber} ${row.sourceNumber} ${row.accountCode} ${row.accountName} ${row.description}`.toLowerCase().includes(search)) continue;
      rows.push(row);
    }
  }
  rows.sort((x, y) => (x.date + x.batchNumber).localeCompare(y.date + y.batchNumber) || x.journalId - y.journalId);
  return rows;
}

export const SEQ_ENTRIES = Object.fromEntries(Object.entries(MODULES).map(([k, v]) => [`JOURNAL_${k}`, [`GL batch – ${v}`, `${k}-`, null, "journals", "batchNumber", "GL batches"]]));

// Give older journals their module and batch number (upgrade).
export async function backfill(s, nextNumber) {
  const list = (await s.all("journals")).filter((j) => !j.batchNumber).sort((a, b) => (a.entryDate + String(a.id).padStart(9, "0")).localeCompare(b.entryDate + String(b.id).padStart(9, "0")));
  for (const j of list) {
    const m = j.module || (await moduleOf(s, j.sourceType, j.sourceId));
    await s.set("journals", j.id, { module: m, batchNumber: await nextNumber(s, `JOURNAL_${m}`, { date: j.entryDate }) });
  }
  return list.length;
}
