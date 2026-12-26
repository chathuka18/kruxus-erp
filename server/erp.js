// KRUXUS 1.6 ERP workflows: company upgrade, control settings, master deletion,
// price lists, AR/AP applications, bill-from-GRN, production batches, GIN dispatch
// and the month-end close checklist. Every stock movement posts its own journal.
import * as fiscal from "./fiscal.js";
import { APPROVAL_TYPES } from "./platform.js";
import * as amap from "./accounts-map.js";
import { fail } from "./db.js";
import { num, positive, text, date, scaled, round, today, version } from "./values.js";
import * as d from "./domain.js";
import * as enterprise from "./enterprise.js";
import { nextNumber, SERIES } from "./numbering.js";
import * as jmod from "./journals.js";

export const SCHEMA_VERSION = 25;
// Business profiles switch whole areas on or off; every flag can be changed afterwards.
export const BUSINESS = {
  GENERAL: { enableInventory: true, enableManufacturing: false, enablePos: false, enableService: false, enableDispatch: false, enableBatches: true },
  RETAIL: { enableInventory: true, enableManufacturing: false, enablePos: true, enableService: false, enableDispatch: false, enableBatches: false },
  DISTRIBUTION: { enableInventory: true, enableManufacturing: false, enablePos: false, enableService: false, enableDispatch: true, enableBatches: true },
  MANUFACTURING: { enableInventory: true, enableManufacturing: true, enablePos: false, enableService: false, enableDispatch: true, enableBatches: true },
  SERVICES: { enableInventory: false, enableManufacturing: false, enablePos: false, enableService: true, enableDispatch: false, enableBatches: false },
};
const FLAGS = Object.keys(BUSINESS.GENERAL);

const ACCOUNTS = [
  // code, name, type, normal, parentCode, reportGroup, cash
  ["1010", "Petty cash", "ASSET", "DEBIT", null, "CASH", true],
  ["1210", "Inventory - Raw materials", "ASSET", "DEBIT", "1200", "INVENTORY"],
  ["1220", "Inventory - Packing material", "ASSET", "DEBIT", "1200", "INVENTORY"],
  ["1230", "Inventory - Finished goods", "ASSET", "DEBIT", "1200", "INVENTORY"],
  ["1240", "Work in progress - Production", "ASSET", "DEBIT", "1200", "INVENTORY"],
  ["1250", "Inventory - High-value items", "ASSET", "DEBIT", "1200", "INVENTORY"],
  ["4100", "Sales returns and allowances", "INCOME", "DEBIT", "4000", "REVENUE"],
  ["4900", "Other income", "INCOME", "CREDIT", null, "OTHER_INCOME"],
  ["6300", "Production labour and overheads", "EXPENSE", "DEBIT", null, "COST_OF_SALES"],
  ["6400", "Selling and distribution expenses", "EXPENSE", "DEBIT", null, "SELLING_EXPENSE"],
  ["6500", "Administrative expenses", "EXPENSE", "DEBIT", null, "ADMIN_EXPENSE"],
  ["6600", "Finance costs", "EXPENSE", "DEBIT", null, "FINANCE_COST"],
  ["6700", "Income tax expense", "EXPENSE", "DEBIT", null, "INCOME_TAX"],
  ["2500", "Income tax payable", "LIABILITY", "CREDIT", null, "CURRENT_LIABILITY"],
  ["2600", "Long-term borrowings", "LIABILITY", "CREDIT", null, "NON_CURRENT_LIABILITY"],
  ["1590", "Fixed asset clearing (FA accrual)", "ASSET", "DEBIT", null, "NON_CURRENT_ASSET"],
  ["1520", "Prepaid expenses (deferred)", "ASSET", "DEBIT", null, "OTHER_CURRENT_ASSET"],
  ["1550", "Employee IOUs and advances", "ASSET", "DEBIT", null, "OTHER_CURRENT_ASSET"],
  ["2110", "VAT payable (returns filed)", "LIABILITY", "CREDIT", null, "CURRENT_LIABILITY"],
  ["2350", "Withholding tax payable", "LIABILITY", "CREDIT", null, "CURRENT_LIABILITY"],
  ["2360", "SSCL payable", "LIABILITY", "CREDIT", null, "CURRENT_LIABILITY"],
  ["6720", "Social security contribution levy (SSCL)", "EXPENSE", "DEBIT", null, "ADMIN_EXPENSE"],
  ["2450", "Refundable deposits", "LIABILITY", "CREDIT", null, "CURRENT_LIABILITY"],
  ["2700", "Deferred revenue", "LIABILITY", "CREDIT", null, "CURRENT_LIABILITY"],
  ["4950", "Gain / loss on disposal of fixed assets", "INCOME", "CREDIT", null, "OTHER_INCOME"],
  ["6250", "Bad debts written off", "EXPENSE", "DEBIT", null, "ADMIN_EXPENSE"],
  ["6650", "Bank charges", "EXPENSE", "DEBIT", "6600", "FINANCE_COST"],
  ["6660", "Stamp duty", "EXPENSE", "DEBIT", "6600", "FINANCE_COST"],
  ["3900", "Opening balance clearing", "EQUITY", "CREDIT", null, "EQUITY"],
];
// 1.9 standard set-up records, added once per company (never overwritten).
const STANDARD_MASTERS = {
  paymentMethods: [["CASH", "Cash", { means: "CASH" }], ["CHEQUE", "Cheque", { means: "CHEQUE" }], ["TRANSFER", "Fund / bank transfer", { means: "TRANSFER" }], ["CARD", "Card", { means: "CARD" }]],
  entryTypes: [["BANKCHG", "Bank charges", { direction: "DISBURSEMENT", acct: "6650" }], ["STAMP", "Stamp duty", { direction: "DISBURSEMENT", acct: "6660" }], ["INTEXP", "Interest expense", { direction: "DISBURSEMENT", acct: "6600" }], ["INTINC", "Interest income", { direction: "RECEIPT", acct: "4900" }], ["OTHPAY", "Other payment (choose the account)", { direction: "DISBURSEMENT", acct: "6000" }], ["OTHREC", "Other receipt (choose the account)", { direction: "RECEIPT", acct: "4900" }]],
  reasonCodes: [["ADJUST", "Stock count / adjustment", { usage: "ADJUSTMENT", acct: "6100" }], ["ISSUE", "Issue to expense", { usage: "ISSUE", acct: "6000" }], ["RECEIPT", "Manual receipt", { usage: "RECEIPT", acct: "6100" }]],
  customerClasses: [["THIRD", "Third party", { acct: "1100", key: "arAccountId", termsDays: 30 }], ["RELATED", "Related party", { acct: "1100", key: "arAccountId", termsDays: 30 }]],
  vendorClasses: [["LOCAL", "Third-party local", { acct: "2000", key: "apAccountId", termsDays: 30 }], ["FOREIGN", "Third-party foreign", { acct: "2000", key: "apAccountId", termsDays: 60 }], ["RELATED", "Related party", { acct: "2000", key: "apAccountId", termsDays: 30 }]],
  deferralCodes: [["PREPAID", "Prepaid expense", { kind: "EXPENSE", acct: "1520", key: "deferralAccountId" }], ["UNEARNED", "Revenue received in advance", { kind: "REVENUE", acct: "2700", key: "deferralAccountId" }]],
};
const GROUP_BY_CODE = {
  1000: "CASH", 1100: "RECEIVABLES", 1200: "INVENTORY", 1300: "OTHER_CURRENT_ASSET",
  1400: "NON_CURRENT_ASSET", 1450: "OTHER_CURRENT_ASSET", 1490: "NON_CURRENT_ASSET",
  1500: "OTHER_CURRENT_ASSET", 2000: "CURRENT_LIABILITY", 2100: "CURRENT_LIABILITY",
  2200: "CURRENT_LIABILITY", 2300: "CURRENT_LIABILITY", 2400: "CURRENT_LIABILITY",
  3000: "EQUITY", 3100: "EQUITY", 4000: "REVENUE", 5000: "COST_OF_SALES",
  6000: "ADMIN_EXPENSE", 6100: "COST_OF_SALES", 6200: "ADMIN_EXPENSE",
};
const UOMS = [
  ["KG", "Kilogram", "WEIGHT", 3, 1],
  ["G", "Gram", "WEIGHT", 1, 0.001],
  ["PACK", "Pack", "COUNT", 0, 1],
  ["PCS", "Pieces", "COUNT", 0, 1],
  ["BOX", "Box / carton", "COUNT", 0, 1],
  ["UNIT", "Unit", "COUNT", 2, 1],
  ["L", "Litre", "VOLUME", 3, 1],
  ["ML", "Millilitre", "VOLUME", 0, 0.001],
];
const CURRENCIES = [
  ["LKR", "Sri Lankan rupee", "Rs"], ["USD", "US dollar", "$"], ["EUR", "Euro", "€"],
  ["GBP", "Pound sterling", "£"], ["INR", "Indian rupee", "₹"], ["AUD", "Australian dollar", "A$"],
  ["AED", "UAE dirham", "AED"], ["SGD", "Singapore dollar", "S$"], ["JPY", "Japanese yen", "¥"],
  ["CNY", "Chinese yuan", "¥"],
];
const STORES = [
  ["MAIN", "Main store", "GENERAL"],
];

export async function upgrade(s) {
  const company = await s.collection("companies").findOne({ id: s.companyId }, { session: s.session });
  const changes = [];
  // 2.3: a clean company gets only reference data (units, currencies, settings).
  const clean = company?.setupMode === "CLEAN";
  const accounts = await s.all("accounts");
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  for (const [code, name, accountType, normalBalance, parentCode, reportGroup, cash] of clean ? [] : ACCOUNTS) {
    if (byCode.has(code)) continue;
    const parent = parentCode ? byCode.get(parentCode) : null;
    const row = await s.add("accounts", {
      code, name, accountType, normalBalance, isActive: true, isCashAccount: !!cash,
      parentId: parent && parent.accountType === accountType ? parent.id : null, reportGroup, description: "",
    });
    byCode.set(code, row);
    changes.push(`Account ${code} ${name}`);
  }
  for (const a of accounts) {
    if (!a.reportGroup && GROUP_BY_CODE[a.code]) await s.set("accounts", a.id, { reportGroup: GROUP_BY_CODE[a.code] });
    if (a.code === "1250" && a.name === "Inventory - High-value spices") await s.set("accounts", a.id, { name: "Inventory - High-value items" });
  }
  for (const [kind, list] of clean ? [] : Object.entries(STANDARD_MASTERS)) {
    const have = await s.all(kind);
    for (const [code, name, o] of list) {
      if (have.some((r) => r.code === code)) continue;
      const { acct, key, ...rest } = o;
      const a = acct && byCode.get(acct);
      if (acct && !a) continue;
      await s.add(kind, { code, name, ...rest, ...(a ? { [key || (kind === "reasonCodes" ? "accountId" : "offsetAccountId")]: a.id } : {}), isActive: true });
      changes.push(`${kind} ${code}`);
    }
  }
  if (clean) {} else if (!(await s.all("assetCategories")).length && byCode.get("1400") && byCode.get("1490") && byCode.get("6200")) {
    await s.add("assetCategories", { code: "GENERAL", name: "General fixed assets", assetAccountId: byCode.get("1400").id, accumulatedAccountId: byCode.get("1490").id, expenseAccountId: byCode.get("6200").id, gainLossAccountId: byCode.get("4950")?.id || null, accrualAccountId: byCode.get("1590")?.id || null, usefulLifeMonths: 60, depreciationMethod: "STRAIGHT_LINE", depreciationRateBasisPoints: 0, depreciable: true, taxUsefulLifeMonths: 60, taxMethod: "STRAIGHT_LINE", taxRateBasisPoints: 0, isActive: true });
    changes.push("Fixed asset class GENERAL");
  } else
    for (const c of await s.all("assetCategories"))
      if (c.accrualAccountId === undefined && byCode.get("1590")) await s.set("assetCategories", c.id, { accrualAccountId: byCode.get("1590").id, gainLossAccountId: c.gainLossAccountId || byCode.get("4950")?.id || null, usefulLifeMonths: c.usefulLifeMonths || 60, depreciationMethod: c.depreciationMethod || "STRAIGHT_LINE", depreciable: true });
  const uoms = await s.all("unitsOfMeasure");
  for (const [code, name, uomType, decimals, factor] of UOMS)
    if (!uoms.some((u) => u.code === code)) {
      await s.add("unitsOfMeasure", { code, name, uomType, decimals, factor, isActive: true });
      changes.push(`UOM ${code}`);
    }
  const currencies = await s.all("currencies");
  for (const [code, name, symbol] of CURRENCIES)
    if (!currencies.some((c) => c.code === code))
      await s.add("currencies", { code, name, symbol, isActive: true });
  if (!currencies.some((c) => c.code === company.baseCurrency) && !CURRENCIES.some((c) => c[0] === company.baseCurrency))
    await s.add("currencies", { code: company.baseCurrency, name: company.baseCurrency, symbol: company.baseCurrency, isActive: true });
  const stores = await s.all("warehouses");
  for (const [code, name, storeType] of stores.length || clean ? [] : STORES)
    if (!stores.some((w) => w.code === code)) {
      await s.add("warehouses", { code, name, storeType, isHighValue: storeType === "HIGH_VALUE", isActive: true });
      changes.push(`Store ${code}`);
    }
  const settings = await s.all("controlSettings");
  if (!settings.length) {
    const gen = { ...BUSINESS.GENERAL };
    // 2.3: a clean company starts with every module off; the system administrator chooses.
    if (clean) for (const k of [...Object.keys(gen), "enableSales", "enablePurchasing", "enableBanking", "enableInventory", "enableFixedAssets", "enablePos", "enableService", "enableProjects", "enableBidding", "enableDeferrals", "enableApprovalMaps", "enableAutomation", "enableMultiCurrency", "enableDispatch", "enableBatches", "enableManufacturing"]) if (k.startsWith("enable")) gen[k] = false;
    await s.add("controlSettings", {
      ...gen,
      businessType: "GENERAL",
      invoiceStockMode: "ON_INVOICE",
      billFromGrn: true,
      creditLimitMode: "BLOCK",
      poApprovalLimitMinor: null,
      defaultCurrency: company.baseCurrency,
      priceCategories: ["STANDARD", "WHOLESALE", "RETAIL", "CORPORATE"],
      customerCategories: ["RETAIL", "WHOLESALE", "CORPORATE", "GOVERNMENT", "EXPORT"],
    });
    changes.push("Control settings");
  }
  else if (!settings[0].businessType) await s.set("controlSettings", settings[0].id, { businessType: "GENERAL", ...BUSINESS.GENERAL, ...(settings[0].invoiceStockMode === "ON_GIN" ? { enableDispatch: true } : {}) });
  // 2.4: every posted journal gets its module and a batch number from that module's sequence.
  const numbered = await jmod.backfill(s, nextNumber);
  if (numbered) changes.push(`${numbered} journals numbered by module`);
  // 2.5: assets split before this release: record the depreciation that moved with the units.
  const fa = await s.all("faTransactions");
  for (const t of fa.filter((x) => x.type === "SPLIT_IN" && !fa.some((y) => y.type === "SPLIT_DEPRECIATION" && y.assetId === x.assetId))) {
    const child = (await s.all("assets", { id: t.assetId }))[0];
    if (!child) continue;
    const own = fa.filter((y) => y.assetId === child.id && ["DEPRECIATION", "OPENING_DEPRECIATION", "DEPRECIATION_REVERSAL"].includes(y.type)).reduce((n, y) => n + y.amountMinor, 0);
    const grand = fa.filter((y) => y.type === "SPLIT_OUT" && y.assetId === child.id).length;
    const moved = grand ? 0 : (child.accumulatedMinor || 0) - own;
    if (moved <= 0) continue;
    await s.add("faTransactions", { assetId: t.fromAssetId, type: "SPLIT_DEPRECIATION", date: t.date, amountMinor: -moved, toAssetId: child.id });
    await s.add("faTransactions", { assetId: child.id, type: "SPLIT_DEPRECIATION", date: t.date, amountMinor: moved, fromAssetId: t.fromAssetId });
    changes.push(`Split asset ${child.code}`);
  }
  // 2.7: monthly periods take the number of the financial year (April 2026 = 01-2026); dates and status stay.
  let named = 0;
  for (const p of await s.all("periods")) {
    const m = fiscal.slotOf(company, p.startDate);
    if (m.startDate !== p.startDate || m.endDate !== p.endDate || p.fiscalYear) continue;
    await s.set("periods", p.id, { code: m.code, name: m.name, periodNo: m.number, fiscalYear: m.fiscalYear });
    named++;
  }
  if (named) changes.push(`${named} fiscal periods numbered`);
  // 2.7: approval policies that listed user numbers become approval flows with named people.
  const policies = (await s.all("approvalPolicies")).filter((p) => p.isActive !== false && !p.replacedBy);
  for (const p of policies) {
    const made = [];
    for (const [type, t] of Object.entries(APPROVAL_TYPES).filter(([, t]) => t.legacy === p.entityType)) {
      const code = `${p.code}-${type}`.slice(0, 40);
      if ((await s.all("approvalMaps", { code })).length) continue;
      made.push((await s.add("approvalMaps", { code, name: `${p.name}: ${t.label}`.slice(0, 120), documentType: type, steps: p.approverIds.map((id, i) => ({ name: `Step ${i + 1}`, mode: "ANY", approverIds: [id], roleId: null, minAmountMinor: null, maxAmountMinor: null, branchId: null, partyIds: [] })), skipRepeatedApprover: true, isActive: true, description: "" })).id);
    }
    await s.set("approvalPolicies", p.id, { isActive: false, replacedBy: made });
    changes.push(`Approval policy ${p.code} is now an approval flow`);
  }
  if (policies.length) for (const c of await s.all("controlSettings")) if (c.enableApprovalMaps === false) await s.set("controlSettings", c.id, { enableApprovalMaps: true });
  await s.collection("companies").updateOne({ id: s.companyId }, { $set: { schemaVersion: SCHEMA_VERSION } }, { session: s.session });
  await s.audit("COMPANY_UPGRADED_1_6", s.companyId, { changes });
  return { upgraded: true, schemaVersion: SCHEMA_VERSION, changes };
}

export async function saveSettings(s, b) {
  const current = (await s.all("controlSettings"))[0];
  if (current) version(current, b);
  const businessType = BUSINESS[b.businessType] ? b.businessType : current?.businessType || "GENERAL";
  const switched = businessType !== current?.businessType;
  const flags = Object.fromEntries(FLAGS.map((k) => [k, b[k] === undefined ? (switched ? BUSINESS[businessType][k] : current?.[k] ?? BUSINESS[businessType][k]) : !!b[k]]));
  const row = {
    businessType,
    ...flags,
    defaultTaxRateId: b.defaultTaxRateId ? Number(b.defaultTaxRateId) : null,
    placeOfSupply: String(b.placeOfSupply ?? current?.placeOfSupply ?? "").slice(0, 120),
    invoiceFooter: String(b.invoiceFooter ?? current?.invoiceFooter ?? "").slice(0, 500),
    invoiceStockMode: ["ON_GIN", "ON_INVOICE"].includes(b.invoiceStockMode) ? b.invoiceStockMode : "ON_INVOICE",
    billFromGrn: b.billFromGrn !== false,
    creditLimitMode: b.creditLimitMode === "WARN" ? "WARN" : "BLOCK",
    poApprovalLimitMinor: b.poApprovalLimitMinor === "" || b.poApprovalLimitMinor == null ? null : num(b.poApprovalLimitMinor, "PO approval limit"),
    defaultCurrency: String(b.defaultCurrency || current?.defaultCurrency || "LKR").toUpperCase(),
    priceCategories: list(b.priceCategories, current?.priceCategories),
    customerCategories: list(b.customerCategories, current?.customerCategories),
    jobCategories: list(b.jobCategories, current?.jobCategories || []),
    projectBudgetControl: ["NONE", "WARN", "BLOCK"].includes(b.projectBudgetControl) ? b.projectBudgetControl : current?.projectBudgetControl || "WARN",
    iouSettleDays: b.iouSettleDays === undefined || b.iouSettleDays === "" ? current?.iouSettleDays ?? 14 : num(Number(b.iouSettleDays), "IOU settlement days"),
  };
  if (!/^[A-Z]{3}$/.test(row.defaultCurrency)) fail("Default currency must be a three-letter code");
  const saved = current ? await s.set("controlSettings", current.id, row) : await s.add("controlSettings", row);
  await s.audit("CONTROL_SETTINGS_SAVED", saved.id);
  return saved;
}
const list = (v, fallback = []) =>
  (Array.isArray(v) ? v : String(v ?? fallback.join(",")).split(/[,;\n]/))
    .map((x) => String(x).trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 50);

// ---------- deletion: anything not posted to the general ledger ----------
const PROTECTED = new Set(["journals", "audit", "stockMoves", "stocks", "stockTags", "bankReferences", "idempotency", "requests", "numberSeries", "sessions"]);
const POSTED_STATUSES = new Set(["POSTED", "REVERSED", "CAPITALIZED", "DISPOSED", "COMPLETED", "CLEARED", "BOUNCED", "CLOSED"]);
export function postedToLedger(r) {
  return Boolean(r.journalId || r.reversalJournalId || r.completionJournalId || r.postedJournalId || (r.issues || []).some((x) => x.journalId) || POSTED_STATUSES.has(r.status));
}
// Fields that point at each master.
const REF_FIELDS = {
  customers: { keys: ["customerId"], party: "AR" }, suppliers: { keys: ["supplierId", "preferredSupplierId"], party: "AP" },
  items: { keys: ["itemId", "fgItemId"] }, warehouses: { keys: ["warehouseId", "outputWarehouseId", "defaultWarehouseId", "fromWarehouseId", "toWarehouseId"] },
  taxRates: { keys: ["taxRateId"] }, branches: { keys: ["branchId"] }, costCenters: { keys: ["costCenterId"] }, bankAccounts: { keys: ["bankAccountId"] },
  assetCategories: { keys: ["categoryId", "assetCategoryId"] }, accounts: { keys: ["accountId", "parentId", "controlAccountId", "cashAccountId", "inventoryAccountId", "cogsAccountId", "salesAccountId", "expenseAccountId", "glAccountId", "taxAccountId", "withholdingAccountId", "gainLossAccountId"] },
  jobs: { keys: ["jobId", "parentId"] }, resources: { keys: ["resourceId"] }, jobCostCategories: { code: ["costCategory", "category"] },
  unitsOfMeasure: { code: ["unitOfMeasure", "purchaseUom", "packWeightUom"] }, currencies: { code: ["currencyCode"] },
};
const partyAP = (r) => String(r.kind || "").startsWith("AP") || r.kind === "PURCHASE";
function refers(r, kind, row) {
  const spec = REF_FIELDS[kind];
  if (!spec) return false;
  const hit = (o) => {
    if (!o || typeof o !== "object") return false;
    if (spec.keys?.some((k) => Number(o[k]) === row.id && o !== row)) return true;
    if (spec.code?.some((k) => o[k] && o[k] === row.code)) return true;
    return false;
  };
  if (spec.party && Number(r.partyId) === row.id && (spec.party === "AP" ? partyAP(r) : !partyAP(r) && r.kind)) return true;
  if (hit(r)) return true;
  for (const v of Object.values(r)) if (Array.isArray(v) && v.some(hit)) return true;
  return false;
}
export async function releaseOrderLines(s, doc) {
  if (!doc.orderId) return;
  const o = await s.get("orders", doc.orderId);
  const lines = o.lines.map((l, i) => {
    const q = (doc.lines || []).filter((x) => x.orderLineIndex === i).reduce((n, x) => n + x.quantity4, 0);
    return q ? { ...l, invoicedQuantity4: Math.max(0, (l.invoicedQuantity4 || 0) - q) } : l;
  });
  const any = lines.some((l) => l.invoicedQuantity4 > 0);
  await s.set("orders", o.id, { lines, status: any ? "PARTIALLY_INVOICED" : "CONFIRMED", invoiceIds: (o.invoiceIds || []).filter((x) => x !== doc.id) });
}
// Where a master record is used: ["3 documents", "1 stocks", …]; empty when nothing points at it.
export async function usage(s, kind, row) {
  const found = [];
  const collections = [...new Set([...Object.keys(d.TYPES), "expenses", "journals", "stockMoves", "boms", "sequences"])].filter((c) => c !== "audit");
  for (const collection of collections) {
    if (collection === kind && kind !== "accounts") continue;
    const rows = await s.all(collection).catch(() => []);
    const n = rows.filter((r) => !(collection === kind && r.id === row.id) && refers(r, kind, row)).length;
    if (n) found.push(`${n} ${collection}`);
  }
  return [...new Set(found)];
}
d.masterHooks.usage = usage;
export async function deleteRecord(s, kind, id, b = {}) {
  if (PROTECTED.has(kind)) fail("Ledger, stock movements and the audit trail cannot be deleted; post a correction instead", 405);
  const row = await s.get(kind, id);
  if (postedToLedger(row))
    fail(`${row.number || row.code || "This record"} is posted to the general ledger. Reverse it or raise a credit/debit memo instead of deleting.`, 409);
  if (kind === "periods" && (await s.all("journals")).some((j) => j.entryDate >= row.startDate && j.entryDate <= row.endDate))
    fail("This fiscal period has postings and cannot be deleted", 409);
  if (kind === "orders" && ((row.invoiceIds || []).length || (await s.all("fulfillments", { orderId: row.id })).length))
    fail("Delete or void the invoices and deliveries created from this order first", 409);
  if (REF_FIELDS[kind]) {
    const found = await usage(s, kind, row);
    if (found.length) fail(`${row.code || row.name || "This record"} is used by ${found.join(", ")}. Delete those drafts first, or mark it inactive.`, 409);
  }
  if (kind === "documents") { await domainInvalidate(s, row); await releaseOrderLines(s, row); }
  if (kind === "fulfillments" || kind === "dispatches") fail("Posted receipts and issues are corrected with a reversal or return", 409);
  await s.collection(kind).deleteOne({ companyId: s.companyId, id: row.id }, { session: s.session });
  await s.audit(`${kind.toUpperCase()}_DELETED`, row.id, { snapshot: { number: row.number, code: row.code, name: row.name, status: row.status }, reason: String(b.reason || "") });
  return { deleted: true, id: row.id, kind };
}
async function domainInvalidate(s, row) {
  try { await d.invalidate(s, "DOCUMENT", row.id); } catch { /* no approvals */ }
}
export const deleteMaster = deleteRecord;

// ---------- price lists ----------
export async function priceList(s, b, old) {
  if (old) {
    version(old, b);
    if (old.status === "APPROVED") fail("Approved prices are not edited; add a new price with a later effective date", 409);
  }
  const item = await d.active(s, "items", b.itemId);
  const row = {
    itemId: item.id,
    itemCode: item.code,
    priceCategory: text(String(b.priceCategory || "").toUpperCase(), "Price category", 40),
    unitPriceMinor: num(b.unitPriceMinor, "Price", 1),
    effectiveFrom: date(b.effectiveFrom || today()),
    currencyCode: String(b.currencyCode || "").toUpperCase() || null,
    status: "DRAFT",
    notes: String(b.notes || "").slice(0, 500),
  };
  const saved = old ? await s.set("priceLists", old.id, row) : await s.add("priceLists", row);
  await s.audit("PRICE_LIST_SAVED", saved.id);
  return saved;
}
export async function priceListAction(s, id, action, b) {
  const p = await s.get("priceLists", id);
  if (action === "approve") {
    if (p.status !== "DRAFT") fail("Only draft prices can be approved", 409);
    if (p.createdBy === s.userId && s.authUser?.role !== "ADMIN") fail("A different user must approve a price change", 403);
    const superseded = (await s.all("priceLists", { itemId: p.itemId, priceCategory: p.priceCategory, status: "APPROVED" })).filter((x) => x.effectiveFrom <= p.effectiveFrom);
    for (const x of superseded) await s.set("priceLists", x.id, { status: "SUPERSEDED", supersededBy: p.id });
    await s.audit("PRICE_LIST_APPROVED", id);
    return s.set("priceLists", id, { status: "APPROVED", approvedBy: s.userId, approvedAt: new Date().toISOString() });
  }
  if (action === "cancel") {
    if (p.status !== "DRAFT") fail("Only draft prices can be cancelled", 409);
    return s.set("priceLists", id, { status: "CANCELLED" });
  }
  fail("Unknown price list action", 404);
}

// ---------- applications of credit memos and prepayments ----------
export async function applyDocuments(s, b) {
  const ar = b.kind !== "AP";
  const party = await d.active(s, ar ? "customers" : "suppliers", b.partyId);
  date(b.date);
  if (!Array.isArray(b.applications) || !b.applications.length) fail("Choose at least one credit or prepayment to apply");
  const applied = [];
  for (const a of b.applications) {
    const amountMinor = num(a.amountMinor, "Amount", 0);
    if (!amountMinor) continue;
    const doc = await s.get("documents", a.documentId);
    if (doc.partyId !== party.id) fail("Documents must belong to the selected party");
    if (a.sourceType === "credit") {
      const c = await s.get("credits", a.sourceId);
      if (c.partyId !== party.id || c.kind !== (ar ? "AR_CREDIT" : "AP_CREDIT")) fail("Credit memo does not belong to this party");
      await enterprise.creditAction(s, c.id, "apply", { date: b.date, documentId: doc.id, amountMinor });
      applied.push({ sourceType: "credit", sourceId: c.id, sourceNumber: c.number, documentId: doc.id, documentNumber: doc.number, amountMinor });
    } else if (a.sourceType === "advance") {
      const adv = await s.get("advances", a.sourceId);
      if (adv.partyId !== party.id || adv.kind !== (ar ? "AR_ADVANCE" : "AP_ADVANCE")) fail("Prepayment does not belong to this party");
      await enterprise.advanceAction(s, adv.id, "apply", { date: b.date, documentId: doc.id, amountMinor });
      applied.push({ sourceType: "advance", sourceId: adv.id, sourceNumber: adv.number, documentId: doc.id, documentNumber: doc.number, amountMinor });
    } else fail("Unknown application source");
  }
  if (!applied.length) fail("Enter an amount to apply");
  const row = await s.add("applications", {
    kind: ar ? "AR_APPLICATION" : "AP_APPLICATION",
    number: await nextNumber(s, ar ? "AR_APPLICATION" : "AP_APPLICATION", { manual: b.number, date: b.date }),
    partyId: party.id,
    date: b.date,
    lines: applied,
    totalMinor: applied.reduce((n, x) => n + x.amountMinor, 0),
    status: "POSTED",
  });
  await s.audit("DOCUMENTS_APPLIED", row.id);
  return row;
}

// ---------- supplier bill from GRN ----------
export async function billFromGrn(s, b) {
  const ids = [...new Set((b.fulfillmentIds || []).map((x) => positive(x, "GRN")))];
  if (!ids.length) fail("Choose at least one goods receipt (GRN)");
  const grns = [];
  for (const id of ids) grns.push(await s.get("fulfillments", id));
  const partyId = grns[0].partyId;
  for (const g of grns) {
    if (g.kind !== "AP_RECEIPT" || g.partyId !== partyId) fail("All GRNs must be supplier receipts for the same supplier");
    if (g.documentId || g.billingStatus === "BILLED") fail(`${g.number || "GRN " + g.id} is already billed`, 409);
  }
  const supplier = await d.active(s, "suppliers", partyId);
  const externalRef = text(b.externalRef, "Supplier invoice number", 80);
  date(b.date);
  const dueDate = b.dueDate ? date(b.dueDate) : new Date(Date.parse(b.date) + (supplier.termsDays || 0) * 86400000).toISOString().slice(0, 10);
  const order = await s.get("orders", grns[0].orderId);
  const lines = grns.flatMap((g) => g.lines.map((l) => ({ ...l, grnId: g.id, grnNumber: g.number })));
  const draft = await d.document(
    s,
    {
      kind: "AP_BILL",
      docType: "BILL",
      currencyCode: order.currencyCode,
      partyId,
      date: b.date,
      dueDate,
      warehouseId: grns[0].warehouseId,
      externalRef,
      notes: `Supplier invoice dated ${b.supplierInvoiceDate || b.date} for ${grns.map((g) => g.number || g.id).join(", ")}`,
      jobId: order.jobId || undefined,
      costCategory: order.costCategory || undefined,
      lines: lines.map((l) => ({
        itemId: l.itemId, description: l.description, quantity: String(l.quantity4 / 10000), unitPriceMinor: l.unitPriceMinor,
        discountBasisPoints: l.discountBasisPoints || 0, taxRateId: l.taxRateId, accountId: l.accountId,
      })),
    },
    null,
  );
  await s.set("documents", draft.id, {
    fulfillmentId: grns[0].id,
    fulfillmentIds: ids,
    supplierInvoiceDate: b.supplierInvoiceDate ? date(b.supplierInvoiceDate) : b.date,
    totalCurrencyMinor: lines.reduce((n, l) => n + (l.totalCurrencyMinor ?? l.totalMinor), 0),
    lines,
    netMinor: lines.reduce((n, l) => n + l.netMinor, 0),
    taxMinor: lines.reduce((n, l) => n + l.taxMinor, 0),
    totalMinor: lines.reduce((n, l) => n + l.totalMinor, 0),
  });
  for (const g of grns) await s.set("fulfillments", g.id, { documentId: draft.id, billingStatus: "BILLED", billNumber: draft.number });
  await s.audit("BILL_CREATED_FROM_GRN", draft.id);
  return b.post === false ? s.get("documents", draft.id) : d.postDocument(s, draft.id);
}

// ---------- weights and FEFO ----------
async function uomMap(s) {
  return new Map((await s.all("unitsOfMeasure")).map((u) => [u.code, u]));
}
export function kgOf(item, quantity4, uoms) {
  const q = quantity4 / 10000;
  const u = uoms.get(item.unitOfMeasure);
  if (u?.uomType === "WEIGHT") return q * (u.factor || 1);
  if (item.unitOfMeasure === "KG") return q;
  if (item.unitOfMeasure === "G") return q / 1000;
  if (item.packWeight) return q * item.packWeight * (item.packWeightUom === "KG" ? 1 : 0.001);
  return 0;
}
export const fefo = (...args) => d.fefo(...args);
const r3 = (x) => Math.round(x * 1000) / 1000;
const r1 = (x) => Math.round(x * 10) / 10;
const wipAccount = (s) => amap.id(s, "1240");

// ---------- production batches ----------
export async function batch(s, b, old) {
  if (old) {
    version(old, b);
    if (old.status !== "DRAFT") fail("Only draft batches can be edited", 409);
  }
  date(b.date);
  const fg = await d.active(s, "items", b.fgItemId);
  if (fg.itemType !== "STOCK") fail("Choose a stock item to produce");
  const rmLines = [];
  for (const l of b.rmLines || []) {
    if (!l.itemId) continue;
    const item = await d.active(s, "items", l.itemId);
    if (item.itemType !== "STOCK") fail("Raw material lines need stock items");
    const quantity4 = scaled(String(l.quantity));
    if (quantity4 <= 0) fail("Raw material quantity must be positive");
    await d.active(s, "warehouses", l.warehouseId);
    rmLines.push({ itemId: item.id, itemCode: item.code, warehouseId: Number(l.warehouseId), quantity4, quantity: quantity4 / 10000 });
  }
  if (!rmLines.length) fail("Add at least one material line");
  const row = {
    date: b.date,
    fgItemId: fg.id,
    fgItemCode: fg.code,
    fgItemName: fg.name,
    bomId: b.bomId ? Number(b.bomId) : null,
    plannedPacks: num(b.plannedPacks || b.plannedQuantity || 0, "Planned quantity"),
    rmLines,
    notes: String(b.notes || "").slice(0, 1000),
    status: "DRAFT",
    issues: [],
    rmCostMinor: 0,
    issuedKg: 0,
  };
  if (!old) row.number = await nextNumber(s, SERIES.BATCH, { manual: b.number, date: b.date });
  const saved = old ? await s.set("productionBatches", old.id, row) : await s.add("productionBatches", row);
  await s.audit("PRODUCTION_BATCH_SAVED", saved.id);
  return saved;
}
export async function batchAction(s, id, action, b) {
  const pb = await s.get("productionBatches", id);
  const uoms = await uomMap(s);
  if (action === "cancel") {
    if (pb.status === "DRAFT") return s.set("productionBatches", id, { status: "CANCELLED" });
    if (pb.status !== "IN_PROGRESS") fail("Reopen the completed order first", 409);
    // 2.5: everything issued goes back to its store at the cost it left with
    const when = date(b.date || today()), reason = text(b.reason, "Reason", 500), entries = [];
    for (const i of pb.issues || []) {
      const item = await s.get("items", i.itemId);
      await d.moveStock(s, i.itemId, i.warehouseId, i.quantity4, i.costMinor, when, `${pb.number} material returned`, false, i.tags || []);
      if (i.costMinor) entries.push({ accountId: item.inventoryAccountId, debitMinor: i.costMinor, description: `${pb.number} ${item.code}` });
    }
    if (pb.rmCostMinor) entries.push({ accountId: await wipAccount(s), creditMinor: pb.rmCostMinor, description: `${pb.number} material returned` });
    const j = entries.length ? await d.journal(s, when, `${pb.number} cancelled: ${reason}`, entries, "PRODUCTION_CANCEL", pb.id) : null;
    await s.audit("PRODUCTION_CANCELLED", pb.id, { reason });
    return s.set("productionBatches", id, { status: "CANCELLED", cancelReason: reason, cancelJournalId: j?.id || null, rmCostMinor: 0, issuedKg: 0 });
  }
  if (action === "reopen") {
    if (pb.status !== "COMPLETED") fail("Only a completed order can be reopened", 409);
    const when = date(b.date || today()), reason = text(b.reason, "Reason", 500), entries = [];
    const fg = await s.get("items", pb.fgItemId), quantity4 = scaled(String(pb.packsProduced));
    const tags = (fg.trackingMode || "NONE") === "LOT" ? [{ tag: pb.number, quantity: String(pb.packsProduced) }] : [];
    const out = await d.moveStock(s, fg.id, pb.outputWarehouseId, quantity4, 0, when, `${pb.number} completion undone`, true, tags, true);
    if (out) entries.push({ accountId: fg.inventoryAccountId, creditMinor: out, description: `${pb.number} ${fg.code}` });
    for (const l of pb.packingLines || []) {
      const item = await s.get("items", l.itemId);
      await d.moveStock(s, l.itemId, l.warehouseId, l.quantity4, l.costMinor, when, `${pb.number} packing returned`, false, l.tags || []);
      if (l.costMinor) entries.push({ accountId: item.inventoryAccountId, debitMinor: l.costMinor, description: `${pb.number} packing ${item.code}` });
    }
    if (pb.conversionCostMinor) entries.push({ accountId: await amap.id(s, "6300"), debitMinor: pb.conversionCostMinor, description: `${pb.number} labour and overhead` });
    if (pb.rmCostMinor) entries.push({ accountId: await wipAccount(s), debitMinor: pb.rmCostMinor, description: `${pb.number} back to work in progress` });
    // stock may have been averaged with other receipts since completion
    const gap = pb.batchCostMinor - out;
    if (gap) entries.push({ accountId: await amap.id(s, "6100"), ...(gap > 0 ? { creditMinor: gap } : { debitMinor: -gap }), description: `${pb.number} average cost difference` });
    const j = await d.journal(s, when, `${pb.number} reopened: ${reason}`, entries, "PRODUCTION_REOPEN", pb.id);
    await s.audit("PRODUCTION_REOPENED", pb.id, { reason });
    return s.set("productionBatches", id, { status: "IN_PROGRESS", startedDate: when, completedDate: null, packsProduced: 0, outputKg: 0, wastageKg: 0, yieldPct: 0, wastagePct: 0, packingLines: [], packingCostMinor: 0, conversionCostMinor: 0, batchCostMinor: 0, costPerPackMinor: 0, reopenJournalId: j.id });
  }
  if (action === "issue") {
    if (!["DRAFT", "IN_PROGRESS"].includes(pb.status)) fail("Materials can only be issued to an open batch", 409);
    const when = date(b.date || pb.date);
    if (when < pb.date) fail("Issue date cannot precede the batch date");
    const source = Array.isArray(b.lines) && b.lines.length ? b.lines : pb.status === "DRAFT" ? pb.rmLines.map((l) => ({ ...l, quantity: l.quantity })) : [];
    if (!source.length) fail("Enter the additional raw material to issue");
    const wip = await wipAccount(s);
    const entries = [], issues = [];
    let cost = 0, kg = 0;
    for (const l of source) {
      const item = await d.active(s, "items", l.itemId);
      const quantity4 = l.quantity4 || scaled(String(l.quantity));
      if (quantity4 <= 0) fail("Issue quantity must be positive");
      const tags = l.tags?.length ? l.tags : await fefo(s, item, l.warehouseId, quantity4, when);
      const c = await d.moveStock(s, item.id, l.warehouseId, quantity4, 0, when, `${pb.number} material issue`, true, tags);
      if (c) entries.push({ accountId: wip, debitMinor: c, description: `${pb.number} ${item.code}` }, { accountId: item.inventoryAccountId, creditMinor: c, description: `${pb.number} ${item.code}` });
      const lineKg = kgOf(item, quantity4, uoms);
      issues.push({ date: when, itemId: item.id, itemCode: item.code, warehouseId: Number(l.warehouseId), quantity4, quantity: quantity4 / 10000, kg: r3(lineKg), costMinor: c, tags });
      cost += c;
      kg += lineKg;
    }
    const j = entries.length ? await d.journal(s, when, `${pb.number} raw material issue to production`, entries, "PRODUCTION_ISSUE", pb.id) : null;
    await s.audit("PRODUCTION_MATERIAL_ISSUED", pb.id);
    return s.set("productionBatches", id, {
      status: "IN_PROGRESS",
      issues: [...(pb.issues || []), ...issues.map((x) => ({ ...x, journalId: j?.id || null }))],
      rmCostMinor: (pb.rmCostMinor || 0) + cost,
      issuedKg: r3((pb.issuedKg || 0) + kg),
      startedDate: pb.startedDate || when,
    });
  }
  if (action === "complete") {
    if (pb.status !== "IN_PROGRESS") fail("Issue raw materials before completing the batch", 409);
    const when = date(b.date || today());
    if (when < (pb.startedDate || pb.date)) fail("Completion date cannot precede the material issue");
    const fg = await d.active(s, "items", pb.fgItemId);
    const packs4 = scaled(String(b.quantityProduced ?? b.packsProduced));
    if (packs4 <= 0) fail("Enter the quantity produced");
    const weighed = b.wastageKg !== undefined && b.wastageKg !== null && b.wastageKg !== "";
    const wastageKg = Number(b.wastageKg || 0);
    if (!Number.isFinite(wastageKg) || wastageKg < 0) fail("Scrap weight must be zero or positive");
    const outputStore = await d.active(s, "warehouses", b.outputWarehouseId);
    // Output is entered in the finished item's own unit (pieces, packs, kg …).
    const fgQuantity4 = packs4;
    const outputKg = kgOf(fg, packs4, uoms);
    const measurable = weighed && outputKg > 0 && (pb.issuedKg || 0) > 0;
    const unaccountedKg = measurable ? r3((pb.issuedKg || 0) - outputKg - wastageKg) : 0;
    if (measurable && Math.abs(unaccountedKg) >= 0.001 && !String(b.varianceReason || "").trim())
      fail(`Weights do not add up: ${unaccountedKg} kg is unaccounted. Re-check the weighed figures or enter a variance reason.`);
    const conversion = num(b.conversionCostMinor || 0, "Labour and overhead");
    const wip = await wipAccount(s);
    const entries = [], packing = [];
    let packingCost = 0;
    for (const l of b.packingLines || []) {
      if (!l.itemId || !Number(l.quantity)) continue;
      const item = await d.active(s, "items", l.itemId);
      const quantity4 = scaled(String(l.quantity));
      const tags = l.tags?.length ? l.tags : await fefo(s, item, l.warehouseId, quantity4, when);
      const c = await d.moveStock(s, item.id, l.warehouseId, quantity4, 0, when, `${pb.number} packing material`, true, tags);
      if (c) entries.push({ accountId: item.inventoryAccountId, creditMinor: c, description: `${pb.number} packing ${item.code}` });
      packing.push({ itemId: item.id, itemCode: item.code, warehouseId: Number(l.warehouseId), quantity4, quantity: quantity4 / 10000, costMinor: c, tags });
      packingCost += c;
    }
    const rmCost = pb.rmCostMinor || 0;
    const fgCost = rmCost + packingCost + conversion;
    if (conversion) {
      const absorb = { id: await amap.id(s, "6300") };
      entries.push({ accountId: absorb.id, creditMinor: conversion, description: `${pb.number} labour and overhead absorbed` });
    }
    if (fgCost <= 0) fail("The batch has no cost. Issue costed raw materials first.");
    const expiryDate = b.expiryDate ? date(b.expiryDate) : fg.shelfLifeDays ? new Date(Date.parse(when) + fg.shelfLifeDays * 86400000).toISOString().slice(0, 10) : null;
    const tags = (fg.trackingMode || "NONE") === "LOT" ? [{ tag: pb.number, quantity: String(fgQuantity4 / 10000), ...(expiryDate ? { expiryDate } : {}) }] : [];
    if (fg.trackingMode === "SERIAL") fail("Finished goods cannot be serial-tracked in production batches");
    await d.moveStock(s, fg.id, outputStore.id, fgQuantity4, fgCost, when, `${pb.number} finished goods`, false, tags);
    if (rmCost) entries.push({ accountId: wip, creditMinor: rmCost, description: `${pb.number} WIP to finished goods` });
    entries.unshift({ accountId: fg.inventoryAccountId, debitMinor: fgCost, description: `${pb.number} ${fg.code} ${packs4 / 10000} packs` });
    const j = await d.journal(s, when, `${pb.number} production completion ${fg.code}`, entries, "PRODUCTION_COMPLETION", pb.id);
    const issued = pb.issuedKg || 0;
    await s.audit("PRODUCTION_BATCH_COMPLETED", pb.id);
    return s.set("productionBatches", id, {
      status: "COMPLETED",
      completedDate: when,
      packsProduced: packs4 / 10000,
      outputWarehouseId: outputStore.id,
      outputKg: r3(outputKg),
      wastageKg: r3(wastageKg),
      unaccountedKg,
      yieldPct: issued && outputKg ? r1((outputKg / issued) * 100) : 0,
      wastagePct: issued && weighed ? r1((wastageKg / issued) * 100) : 0,
      packingLines: packing,
      packingCostMinor: packingCost,
      conversionCostMinor: conversion,
      batchCostMinor: fgCost,
      costPerPackMinor: Math.round(fgCost / (packs4 / 10000)),
      expiryDate,
      varianceReason: String(b.varianceReason || ""),
      completionJournalId: j.id,
    });
  }
  fail("Unknown batch action", 404);
}

// ---------- goods issue note (GIN) against a sales invoice ----------
export function remaining(l) {
  return Math.max(0, l.quantity4 - (l.dispatchedQuantity4 || 0) - (l.creditedQuantity4 || 0));
}
export async function dispatch(s, b) {
  const inv = await s.get("documents", b.documentId);
  if (inv.kind !== "AR_INVOICE" || inv.status !== "POSTED") fail("Choose a posted sales invoice");
  if (!inv.lines.some((l) => l.stockDeferred && remaining(l) > 0)) fail("Everything on this invoice has already been dispatched", 409);
  const when = date(b.date);
  if (when < inv.date) fail("GIN date cannot precede the invoice date");
  const store = await d.active(s, "warehouses", b.warehouseId || inv.warehouseId);
  const wanted = Array.isArray(b.lines) && b.lines.length
    ? b.lines
    : inv.lines.map((l, i) => ({ lineIndex: i, quantity: String(remaining(l) / 10000) })).filter((x, i) => inv.lines[i].stockDeferred && Number(x.quantity) > 0);
  const lines = inv.lines.map((l) => ({ ...l }));
  const out = [], entries = [];
  let totalCost = 0;
  const number = await nextNumber(s, SERIES.DISPATCH, { manual: b.number, date: b.date });
  for (const w of wanted) {
    const i = num(w.lineIndex, "Line index");
    const l = lines[i];
    if (!l || !l.stockDeferred) fail("Choose an invoice line that is waiting for dispatch");
    const q = scaled(String(w.quantity || 0));
    if (!q) continue;
    if (q < 0 || q > remaining(l)) fail(`Line ${i + 1}: dispatch quantity exceeds the quantity still to dispatch`);
    const item = await d.active(s, "items", l.itemId);
    const tags = w.tags?.length ? w.tags : await fefo(s, item, store.id, q, when);
    const cost = await d.moveStock(s, item.id, store.id, q, 0, when, `${number} for ${inv.number}`, true, tags);
    if (cost) entries.push({ accountId: item.cogsAccountId, debitMinor: cost, description: `${number} ${item.code}`, ...(l.jobId || inv.jobId ? { jobId: l.jobId || inv.jobId, costCategory: "MATERIALS" } : {}) }, { accountId: item.inventoryAccountId, creditMinor: cost, description: `${number} ${item.code}` });
    l.dispatchedQuantity4 = (l.dispatchedQuantity4 || 0) + q;
    l.costMinor = (l.costMinor || 0) + cost;
    out.push({ lineIndex: i, itemId: item.id, itemCode: item.code, description: l.description, quantity4: q, quantity: q / 10000, unitOfMeasure: item.unitOfMeasure, costMinor: cost, batches: tags.map((t) => t.tag).join(", "), tags });
    totalCost += cost;
  }
  if (!out.length) fail("Enter at least one quantity to dispatch");
  const j = entries.length ? await d.journal(s, when, `${number} goods issue for ${inv.number}`, entries, "GIN", inv.id) : await d.openPeriod(s, when);
  const pending = lines.some((l) => l.stockDeferred && remaining(l) > 0);
  await s.set("documents", inv.id, { lines, dispatchStatus: pending ? "PARTIAL" : "DISPATCHED" });
  const row = await s.add("dispatches", {
    kind: "AR_DISPATCH",
    number,
    documentId: inv.id,
    invoiceNumber: inv.number,
    partyId: inv.partyId,
    date: when,
    warehouseId: store.id,
    lines: out,
    totalCostMinor: totalCost,
    vehicle: String(b.vehicle || "").slice(0, 80),
    notes: String(b.notes || "").slice(0, 500),
    journalId: j?.id || null,
    status: "POSTED",
  });
  await s.audit("GIN_POSTED", row.id);
  return row;
}

// ---------- month-end close checklist ----------
export async function monthEnd(s, q) {
  const to = date(q.to || today());
  const from = date(q.from || to.slice(0, 8) + "01");
  const inMonth = (x) => x >= from && x <= to;
  const grns = (await s.all("fulfillments", { kind: "AP_RECEIPT" })).filter((g) => g.date <= to && g.billingStatus === "UNBILLED");
  const docs = await s.all("documents");
  const notDispatched = docs.filter((x) => x.kind === "AR_INVOICE" && x.status === "POSTED" && ["PENDING", "PARTIAL"].includes(x.dispatchStatus) && x.date <= to);
  const batches = (await s.all("productionBatches")).filter((x) => ["DRAFT", "IN_PROGRESS"].includes(x.status) && x.date <= to);
  const counts = (await s.all("stockCounts")).filter((x) => inMonth(x.date));
  const stores = (await s.all("warehouses")).filter((w) => w.isActive !== false);
  const stocked = new Set((await s.all("stocks")).filter((x) => x.quantity4 > 0).map((x) => x.warehouseId));
  const uncounted = stores.filter((w) => stocked.has(w.id) && !counts.some((c) => c.warehouseId === w.id && c.status === "POSTED"));
  const recon = await enterprise.reporting(s, "inventory-reconciliation", { to });
  const invDiff = recon.rows.reduce((n, r) => n + Math.abs(r.differenceMinor), 0);
  const banks = await s.all("bankAccounts");
  const sessions = await s.all("bankReconSessions");
  const legacy = await s.all("bankReconciliations");
  const simple = (await s.all("bankRecs")).filter((x) => x.status === "COMPLETED");
  const unreconciled = banks.filter((bk) => bk.isActive !== false && !simple.some((x) => x.accountId === bk.glAccountId && x.statementDate >= to) && !sessions.some((x) => x.bankAccountId === bk.id && x.status === "APPROVED" && x.periodTo >= to) && !legacy.some((x) => x.bankAccountId === bk.id && x.status === "COMPLETED" && x.date >= to));
  const drafts = docs.filter((x) => x.status === "DRAFT" && inMonth(x.date)).length + (await s.all("expenses", { status: "DRAFT" })).filter((x) => inMonth(x.date)).length;
  const period = (await s.all("periods")).find((p) => p.startDate <= to && p.endDate >= to);
  const check = (key, title, ok, detail, screen, count, valueMinor) => ({ key, title, status: ok ? "OK" : "ATTENTION", detail, screen, count, valueMinor });
  const checks = [
    check("grni", "Unbilled goods receipts (GRNI)", !grns.length, grns.length ? `${grns.length} GRN(s) received but not billed` : "All GRNs are billed", "bill-from-grn", grns.length, grns.reduce((n, g) => n + (g.totalMinor || 0), 0)),
    check("gin", "Invoiced but not dispatched", !notDispatched.length, notDispatched.length ? `${notDispatched.length} invoice(s) still waiting for a GIN` : "Every invoice has its GIN", "dispatches", notDispatched.length),
    check("batches", "Open production batches", !batches.length, batches.length ? `${batches.length} batch(es) not completed` : "No open batches", "productionBatches", batches.length),
    check("count", "Stock count vs book", !uncounted.length && !invDiff, `${uncounted.length ? `No posted count this month for: ${uncounted.map((w) => w.code).join(", ")}. ` : "Counts posted for every stocked store. "}${invDiff ? "Stock ledger and GL inventory differ." : "Stock ledger agrees with GL."}`, "stockCounts", uncounted.length, invDiff),
    check("bank", "Bank reconciliation", !unreconciled.length, unreconciled.length ? `Not reconciled to ${to}: ${unreconciled.map((x) => x.code).join(", ")}` : "All bank accounts reconciled", "bank-rec", unreconciled.length),
    check("drafts", "Unposted drafts in the month", !drafts, drafts ? `${drafts} draft document(s) or journal(s)` : "No drafts", "ar-invoices", drafts),
  ];
  return { from, to, period: period ? { id: period.id, code: period.code, status: period.status } : null, ready: checks.every((c) => c.status === "OK"), checks };
}

// ---------- bills of materials ----------
export async function bom(s, b, old) {
  if (old) version(old, b);
  const item = await d.active(s, "items", b.itemId);
  if (item.itemType !== "STOCK") fail("A bill of materials produces a stock item");
  const outputQuantity = Number(b.outputQuantity || 1);
  if (!(outputQuantity > 0)) fail("Output quantity must be positive");
  const components = [];
  for (const c of b.components || []) {
    if (!c.itemId) continue;
    const it = await d.active(s, "items", c.itemId);
    if (it.id === item.id) fail("An item cannot be a component of itself");
    const quantity = Number(c.quantity);
    if (!(quantity > 0)) fail("Component quantities must be positive");
    components.push({ itemId: it.id, itemCode: it.code, quantity, stage: c.stage === "COMPLETION" ? "COMPLETION" : "ISSUE" });
  }
  if (!components.length) fail("Add at least one component");
  const row = { code: text(String(b.code || item.code).toUpperCase(), "BOM code", 40), name: String(b.name || item.name).slice(0, 120), itemId: item.id, itemCode: item.code, outputQuantity, components, notes: String(b.notes || "").slice(0, 500), isActive: b.isActive !== false };
  const dup = (await s.all("boms")).find((x) => x.code === row.code && x.id !== old?.id);
  if (dup) fail("BOM code already exists", 409);
  const saved = old ? await s.set("boms", old.id, row) : await s.add("boms", row);
  await s.audit("BOM_SAVED", saved.id);
  return saved;
}

// ---------- simple bank reconciliation ----------
// One screen: pick the bank (cash GL) account and statement date, tick what the
// statement shows, and finish when the difference is zero.
const lineKey = (j, i) => `${j.id}:${i}`;
async function clearedKeys(s, accountId, exceptId) {
  const done = (await s.all("bankRecs", { accountId: Number(accountId) })).filter((r) => r.status === "COMPLETED" && r.id !== exceptId);
  return new Set(done.flatMap((r) => r.clearedKeys || []));
}
export async function bankRecView(s, q) {
  const account = await s.get("accounts", q.accountId);
  if (!account.isCashAccount) fail("Choose a cash or bank account");
  const to = date(q.to || today());
  const recs = (await s.all("bankRecs", { accountId: account.id })).sort((a, b) => b.statementDate.localeCompare(a.statementDate) || b.id - a.id);
  const draft = recs.find((r) => r.status === "DRAFT");
  const last = recs.find((r) => r.status === "COMPLETED");
  const cleared = await clearedKeys(s, account.id, draft?.id);
  const lines = [];
  let book = 0;
  for (const j of (await s.all("journals")).sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.id - b.id)) {
    if (j.entryDate > to) continue;
    j.lines.forEach((l, i) => {
      if (l.accountId !== account.id) return;
      const amount = l.debitMinor - l.creditMinor;
      book += amount;
      const key = lineKey(j, i);
      if (cleared.has(key)) return;
      lines.push({ key, journalId: j.id, date: j.entryDate, reference: j.memo, description: l.description || j.memo, sourceType: j.sourceType, depositMinor: amount > 0 ? amount : 0, withdrawalMinor: amount < 0 ? -amount : 0, amountMinor: amount, ticked: (draft?.clearedKeys || []).includes(key) });
    });
  }
  return { account: { id: account.id, code: account.code, name: account.name }, to, bookBalanceMinor: book, openingMinor: last?.statementBalanceMinor || 0, lastStatementDate: last?.statementDate || null, draft: draft || null, history: recs.slice(0, 12), lines };
}
export async function saveBankRec(s, b) {
  const account = await s.get("accounts", b.accountId);
  if (!account.isCashAccount) fail("Choose a cash or bank account");
  const statementDate = date(b.statementDate);
  const statementBalanceMinor = Number(b.statementBalanceMinor);
  if (!Number.isInteger(statementBalanceMinor)) fail("Enter the statement closing balance");
  const recs = await s.all("bankRecs", { accountId: account.id });
  const last = recs.filter((r) => r.status === "COMPLETED").sort((a, b) => b.statementDate.localeCompare(a.statementDate))[0];
  if (last && statementDate < last.statementDate) fail(`The last completed reconciliation is dated ${last.statementDate}`);
  const draft = recs.find((r) => r.status === "DRAFT");
  const view = await bankRecView(s, { accountId: account.id, to: statementDate });
  const open = new Map(view.lines.map((l) => [l.key, l]));
  const keys = [...new Set(b.clearedKeys || [])];
  for (const k of keys) if (!open.has(k)) fail("A ticked line is no longer open; refresh the screen");
  const opening = last?.statementBalanceMinor || 0;
  const clearedMinor = keys.reduce((n, k) => n + open.get(k).amountMinor, 0);
  const differenceMinor = statementBalanceMinor - (opening + clearedMinor);
  const finish = b.finish === true;
  if (finish && differenceMinor !== 0) fail("The difference must be zero to finish the reconciliation");
  const row = { accountId: account.id, statementDate, statementBalanceMinor, openingMinor: opening, clearedMinor, differenceMinor, clearedKeys: keys, status: finish ? "COMPLETED" : "DRAFT", ...(finish ? { completedBy: s.userId, completedAt: new Date().toISOString() } : {}) };
  const saved = draft ? await s.set("bankRecs", draft.id, row) : await s.add("bankRecs", row);
  await s.audit(finish ? "BANK_RECONCILED" : "BANK_REC_SAVED", saved.id);
  return saved;
}
export async function undoBankRec(s, id) {
  const r = await s.get("bankRecs", id);
  if (r.status !== "COMPLETED") fail("Only a completed reconciliation can be reopened", 409);
  const later = (await s.all("bankRecs", { accountId: r.accountId })).some((x) => x.status === "COMPLETED" && x.statementDate > r.statementDate);
  if (later) fail("Reopen the latest reconciliation first", 409);
  if ((await s.all("bankRecs", { accountId: r.accountId })).some((x) => x.status === "DRAFT")) fail("Delete the open draft for this account first", 409);
  await s.audit("BANK_REC_REOPENED", id);
  return s.set("bankRecs", id, { status: "DRAFT" });
}
