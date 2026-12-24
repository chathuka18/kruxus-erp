import * as bankReference from './bank-reference.js';
import { fail } from "./db.js";
import { rate, convert } from "./currency.js";
import { track } from "./tracking.js";
import * as bins from "./bins.js";
import * as amap from "./accounts-map.js";
import { nextNumber, SERIES } from "./numbering.js";
import * as projects from "./projects.js";
import * as jmod from "./journals.js";
import {
  num,
  positive,
  text,
  date,
  scaled,
  round,
  amount,
  version,
  today,
  hash,
} from "./values.js";
export const TYPES = {
  accounts: {
    module: "ACCOUNTING",
    fields: [
      "code",
      "name",
      "accountType",
      "normalBalance",
      "isCashAccount",
      "isActive",
      "parentId",
      "reportGroup",
      "description",
    ],
  },
  periods: {
    module: "ACCOUNTING",
    fields: ["code", "name", "startDate", "endDate"],
  },
  customers: {
    module: "SALES",
    fields: [
      "code",
      "name",
      "email",
      "phone",
      "address",
      "taxNumber",
      "termsDays", "mandateNumber", "bankPayerNames",
      "creditLimitMinor",
      "controlAccountId",
      "isActive",
      "category",
      "priceCategory",
      "salesRep",
      "currencyCode",
      "contactPerson",
      "classId",
      "writeOffAllowed",
    ],
  },
  suppliers: {
    module: "PURCHASES",
    fields: [
      "code",
      "name",
      "email",
      "phone",
      "address",
      "taxNumber",
      "termsDays", "mandateNumber", "bankPayerNames", "bankAccountNumber",
      "controlAccountId",
      "isActive",
      "itemsSupplied",
      "bankName",
      "bankBranch",
      "currencyCode",
      "contactPerson",
      "classId",
      "chequePayeeName",
    ],
  },
  items: {
    module: "INVENTORY",
    fields: [
      "code",
      "name",
      "itemType",
      "costingMethod",
      "trackingMode",
      "expiryRequired",
      "barcode",
      "reorderLevel",
      "brand",
      "warrantyMonths",
      "preferredSupplierId",
      "unitOfMeasure",
      "salesPriceMinor",
      "inventoryAccountId",
      "cogsAccountId",
      "salesAccountId",
      "expenseAccountId",
      "taxRateId",
      "isActive",
      "itemClass",
      "category",
      "description",
      "packWeight",
      "packWeightUom",
      "highValue",
      "shelfLifeDays",
      "purchasePriceMinor",
      "defaultWarehouseId",
      "purchaseUom",
      "itemClassId",
    ],
  },
  warehouses: { module: "INVENTORY", fields: ["code", "name", "isActive", "storeType", "isHighValue"] },
  unitsOfMeasure: { module: "INVENTORY", fields: ["code", "name", "uomType", "decimals", "factor", "isActive"] },
  currencies: { module: "FINANCE", fields: ["code", "name", "symbol", "isActive"] },
  priceLists: { module: "SALES" },
  productionBatches: { module: "INVENTORY" },
  dispatches: { module: "INVENTORY" },
  applications: { module: "TRADE" },
  boms: { module: "INVENTORY" },
  bankRecs: { module: "BANKING" },
  taxRates: {
    module: "FINANCE",
    fields: [
      "code",
      "name",
      "taxCategory",
      "rateBasisPoints",
      "pricingMode",
      "outputAccountId",
      "inputAccountId",
      "isActive",
    ],
  },
  bankAccounts: {
    module: "BANKING",
    fields: ["code", "name", "accountNumber", "glAccountId", "isActive", "nextChequeNumber", "lastChequeNumber", "chequeLayoutId", "currencyCode", "bankName", "branch", "chargesAccountId", "interestAccountId", "suspenseAccountId", "fxAccountId", "clearingAccountId", "openingReconciledDate", "openingReconciledBalanceMinor", "amountToleranceMinor", "dateWindowDays", "chequeWindowDays", "autoConfirmScore", "suggestScore", "maxGroupItems", "columnMapping", "referencePatterns"],
  },
  documents: { module: "TRADE" },
  settlements: { module: "TRADE" },
  orders: { module: "TRADE" },
  fulfillments: { module: "TRADE" },
  journals: { module: "ACCOUNTING" },
  stocks: { module: "INVENTORY" },
  stockMoves: { module: "INVENTORY" },
  counts: { module: "INVENTORY" },
  stockTags: { module: "INVENTORY" },
  bankLines: { module: "BANKING" },
  bankReconciliations: { module: "BANKING" },
  assets: { module: "ASSETS" },
  assetCategories: {
    module: "ASSETS",
    fields: [
      "code",
      "name",
      "assetAccountId",
      "accumulatedAccountId",
      "expenseAccountId",
      "gainLossAccountId",
      "accrualAccountId",
      "usefulLifeMonths",
      "depreciationMethod",
      "depreciationRateBasisPoints",
      "depreciable",
      "taxUsefulLifeMonths",
      "taxMethod",
      "taxRateBasisPoints",
      "isActive",
    ],
  },
  faTransactions: { module: "ASSETS" },
  faDepreciationRuns: { module: "ASSETS" },
  customerClasses: { module: "SALES", fields: ["code", "name", "arAccountId", "termsDays", "creditLimitMinor", "description", "isActive"] },
  vendorClasses: { module: "PURCHASES", fields: ["code", "name", "apAccountId", "termsDays", "description", "isActive"] },
  paymentMethods: { module: "BANKING", fields: ["code", "name", "means", "useInAR", "useInAP", "isActive"] },
  entryTypes: { module: "BANKING", fields: ["code", "name", "direction", "offsetAccountId", "description", "isActive"] },
  reasonCodes: { module: "INVENTORY", fields: ["code", "name", "usage", "accountId", "isActive"] },
  itemClasses: { module: "INVENTORY", fields: ["code", "name", "itemType", "nature", "costingMethod", "trackingMode", "unitOfMeasure", "purchaseUom", "inventoryAccountId", "salesAccountId", "cogsAccountId", "expenseAccountId", "taxRateId", "isActive"] },
  deferralCodes: { module: "FINANCE", fields: ["code", "name", "kind", "method", "deferralAccountId", "recognitionAccountId", "isActive"] },
  cashTransactions: { module: "BANKING" },
  fundTransfers: { module: "BANKING" },
  arWriteOffs: { module: "SALES" },
  approvalPolicies: {
    module: "CONTROLS",
    fields: ["code", "name", "entityType", "approverIds", "isActive"],
  },
  approvals: { module: "CONTROLS" },
  roles: { module: "CONTROLS" },
  approvalMaps: { module: "CONTROLS" },
  approvalDelegations: { module: "CONTROLS" },
  automationSchedules: { module: "CONTROLS" },
  automationRuns: { module: "CONTROLS" },
  chequeLayouts: { module: "BANKING" },
  bins: { module: "INVENTORY" },
  binStocks: { module: "INVENTORY" },
  binMoves: { module: "INVENTORY" },
  stockAdjustments: { module: "INVENTORY" },
  ssclAccruals: { module: "FINANCE" },
  accountMappings: { module: "ACCOUNTING" },
  chequePrints: { module: "BANKING" },
  recurring: { module: "FINANCE" },
  deferrals: { module: "FINANCE" },
  repairs: { module: "REPAIRS" },
  rfqs: { module: "PURCHASES" },
  supplierQuotes: { module: "PURCHASES" },
  audit: { module: "CONTROLS" },
  jobs: { module: "PROJECTS" },
  jobBudgets: { module: "PROJECTS" },
  ious: { module: "PROJECTS" },
  timesheets: { module: "PROJECTS" },
  jobIssues: { module: "PROJECTS" },
  jobAllocations: { module: "PROJECTS" },
  resources: { module: "PROJECTS", fields: ["code", "name", "resourceType", "costRateMinor", "billRateMinor", "department", "email", "phone", "isActive"] },
  jobCostCategories: { module: "PROJECTS", fields: ["code", "name", "accountId", "kind", "isActive"] },
};
// Hooks set by structure.js (class defaults and validation of the 1.9 masters).
export const masterHooks = { pre: null, post: null };
export const approvalHooks = { gate: null };
export const moduleFor = (kind, body = {}) =>
  TYPES[kind]?.module === "TRADE"
    ? String(body.kind || "").startsWith("AP") || body.kind === "PURCHASE"
      ? "PURCHASES"
      : "SALES"
    : TYPES[kind]?.module;
// 2.3: the account mapped for a posting role (General ledger › Account mapping).
export async function standard(s, code) {
  return amap.id(s, code);
}
export async function faAccrual(s, id) {
  return (await s.all("assetCategories")).some((c) => c.accrualAccountId === Number(id));
}
export async function account(s, id, type) {
  const a = await s.get("accounts", positive(id));
  if (a.isActive === false || (type && a.accountType !== type))
    fail(`Select an active ${type || "GL"} account`);
  return a;
}
export async function active(s, kind, id) {
  const r = await s.get(kind, positive(id));
  if (r.isActive === false) fail("Selected master record is inactive");
  return r;
}
export async function openPeriod(s, when) {
  date(when);
  const periods = await s.all("periods");
  const period = periods.find((p) => p.startDate <= when && p.endDate >= when);
  if (!period || period.status !== "OPEN")
    fail("The posting date must be in an open fiscal period", 409);
}
export async function journal(s, when, memo, lines, sourceType, sourceId) {
  await openPeriod(s, when);
  if (!Array.isArray(lines) || lines.length < 2)
    fail("At least two journal lines are required");
  const completed = [...await s.all("bankReconciliations", { status: "COMPLETED" }),...await s.all("bankReconSessions",{status:"APPROVED"})];
  for (const reconciliation of completed)
    if (when <= (reconciliation.date||reconciliation.periodTo)) {
      const bank = await s.get("bankAccounts", reconciliation.bankAccountId);
      if (lines.some((l) => Number(l.accountId) === bank.glAccountId))
        fail(
          "This bank date is reconciled; reopen the reconciliation first",
          409,
        );
    }
  let debit = 0,
    credit = 0;
  const rows = [];
  for (const line of lines) {
    const dr = num(line.debitMinor || 0),
      cr = num(line.creditMinor || 0);
    if (dr > 0 === cr > 0)
      fail("Each journal line needs either a debit or credit");
    await account(s, line.accountId);
    debit += dr;
    credit += cr;
    if (line.costCenterId) await active(s, "costCenters", line.costCenterId);
    if (line.branchId) await active(s, "branches", line.branchId);
    if (line.jobId) await projects.assertPostable(s, line.jobId, sourceType, when);
    rows.push({
      ...(line.jobId ? { jobId: Number(line.jobId) } : {}),
      ...(line.jobId && line.costCategory ? { costCategory: String(line.costCategory).toUpperCase() } : {}),
      ...(line.costCenterId ? { costCenterId: Number(line.costCenterId) } : {}),
      ...(line.branchId ? { branchId: Number(line.branchId) } : {}),
      accountId: Number(line.accountId),
      debitMinor: dr,
      creditMinor: cr,
      description: String(line.description || memo).slice(0, 500),
    });
  }
  if(!lines.some(l=>l.debitMinor||l.creditMinor))fail('Journal has no amount');
  if (rows.some((r) => r.jobId)) await projects.budgetGuard(s, rows);
  if (!Number.isSafeInteger(debit) || debit !== credit)
    fail("Journal debits must equal credits");
  const bankRefs=await bankReference.journalReferences(s,when,rows,sourceType,sourceId);
  const module = await jmod.moduleOf(s, sourceType, sourceId);
  const batchNumber = await nextNumber(s, `JOURNAL_${module}`, { date: when });
  const entry = await s.add("journals", {
    entryDate: when,
    module,
    batchNumber,
    memo: text(memo, "Memo", 1000),
    lines: rows,
    sourceType,
    sourceId,
    status: "POSTED",
    totalMinor: debit,
  });
  for(const ref of bankRefs)await s.set("bankReferences",ref.id,{journalId:entry.id,status:"POSTED"});
  s.createdJournalIds=[...(s.createdJournalIds||[]),entry.id];
  s.affectedBankIds=[...new Set([...(s.affectedBankIds||[]),...bankRefs.map(r=>r.bankAccountId).filter(Boolean)])];
  await s.audit("JOURNAL_POSTED", entry.id);
  return entry;
}
export async function stock(s, itemId, warehouseId) {
  const rows = await s.all("stocks", {
    itemId: Number(itemId),
    warehouseId: Number(warehouseId),
  });
  return (
    rows[0] ||
    (await s.add("stocks", {
      itemId: Number(itemId),
      warehouseId: Number(warehouseId),
      quantity4: 0,
      valueMinor: 0,
      layers: [],
    }))
  );
}
export async function moveStock(
  s,
  itemId,
  warehouseId,
  quantity4,
  valueMinor,
  when,
  reference,
  issue = false,
  tags = [],
  allowExpired = false,
) {
  const item = await active(s, "items", itemId);
  if (item.itemType !== "STOCK") fail("Select a stock item");
  const store = await active(s, "warehouses", warehouseId);
  if (item.highValue && !store.isHighValue && (await s.all("warehouses", { isHighValue: true })).length)
    fail(`${item.code} is a high-value item and can only be received or issued in the High-value store`);
  const priorMoves = await s.all("stockMoves", {
    itemId: Number(itemId),
    warehouseId: Number(warehouseId),
  });
  if (priorMoves.some((m) => m.date > when))
    fail(
      "Backdated stock movement needs recosting. Use a date on or after the latest stock movement.",
      409,
    );
  await track(s, item, warehouseId, quantity4, when, issue, tags, allowExpired);
  await bins.apply(s, item, warehouseId, quantity4, issue, tags, when, reference);
  const balance = await stock(s, itemId, warehouseId);
  let cost = num(valueMinor || 0);
  let layers = structuredClone(balance.layers);
  if (quantity4 <= 0 || !Number.isSafeInteger(quantity4))
    fail("Quantity must be positive");
  if (issue) {
    const held = (
      await s.all("repairReservations", {
        itemId: Number(itemId),
        warehouseId: Number(warehouseId),
        status: "ACTIVE",
      })
    ).reduce((n, r) => n + r.quantity4, 0);
    if (balance.quantity4 - held < quantity4)
      fail("Insufficient unreserved stock", 409);
    let left = quantity4;
    cost = 0;
    if (item.costingMethod === "FIFO") {
      for (const layer of layers) {
        if (left === 0) break;
        const take = Math.min(layer.quantity4, left),
          part =
            take === layer.quantity4
              ? layer.valueMinor
              : round(BigInt(layer.valueMinor) * BigInt(take), layer.quantity4);
        layer.quantity4 -= take;
        layer.valueMinor -= part;
        cost += part;
        left -= take;
      }
      if (left) fail("Stock cost layers are inconsistent", 409);
      layers = layers.filter((l) => l.quantity4 > 0);
    } else {
      cost =
        quantity4 === balance.quantity4
          ? balance.valueMinor
          : round(
              BigInt(balance.valueMinor) * BigInt(quantity4),
              balance.quantity4,
            );
      layers = [];
    }
  } else if (item.costingMethod === "FIFO")
    layers.push({ quantity4, valueMinor: cost, date: when });
  const sign = issue ? -1 : 1;
  num(balance.quantity4 + sign * quantity4, "Stock quantity");
  num(balance.valueMinor + sign * cost, "Stock value");
  await s.set("stocks", balance.id, {
    quantity4: balance.quantity4 + sign * quantity4,
    valueMinor: balance.valueMinor + sign * cost,
    layers,
  });
  await s.add("stockMoves", {
    itemId: Number(itemId),
    warehouseId: Number(warehouseId),
    quantity4: sign * quantity4,
    valueMinor: sign * cost,
    date: when,
    reference,
  });
  return cost;
}
export async function master(s, kind, b, old) {
  const def = TYPES[kind];
  if (!def?.fields) fail("This record uses a workflow action");
  const row = old ? { ...old } : {};
  for (const key of def.fields) if (b[key] !== undefined) row[key] = b[key];
  if (masterHooks.pre) await masterHooks.pre(s, kind, row, old, b);
  row.code = text(row.code, "Code", 80);
  row.name = text(row.name || row.code, "Name");
  row.isActive = row.isActive !== false;
  if (old) {
    version(old, b);
    if (old.code !== row.code) fail("Existing master codes are immutable");
  }
  if (kind === "resources") {
    if (!["EMPLOYEE", "EQUIPMENT", "VEHICLE", "SUBCONTRACTOR"].includes(row.resourceType)) row.resourceType = "EMPLOYEE";
    row.costRateMinor = num(row.costRateMinor || 0, "Cost rate");
    row.billRateMinor = num(row.billRateMinor || 0, "Billing rate");
  }
  if (kind === "jobCostCategories") {
    row.code = row.code.toUpperCase();
    row.accountId = (await account(s, row.accountId, "EXPENSE")).id;
    row.kind = row.kind === "OVERHEAD" ? "OVERHEAD" : "DIRECT";
  }
  if (kind === "accounts") {
    if (
      !["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"].includes(
        row.accountType,
      ) ||
      !["DEBIT", "CREDIT"].includes(row.normalBalance)
    )
      fail("Invalid account classification");
    if (
      row.isCashAccount &&
      (row.accountType !== "ASSET" || row.normalBalance !== "DEBIT")
    )
      fail("Cash GL accounts must be debit-normal assets");
    if (
      old &&
      (old.accountType !== row.accountType ||
        old.normalBalance !== row.normalBalance ||
        !!old.isCashAccount !== !!row.isCashAccount)
    )
      fail("Account classification is immutable; create a new account");
  }
  if (kind === "accounts") {
    row.parentId = row.parentId ? Number(row.parentId) : null;
    if (row.parentId) {
      const parent = await s.get("accounts", row.parentId);
      if (parent.accountType !== row.accountType)
        fail("A sub-account must have the same type as its parent account");
      if (old && parent.id === old.id) fail("An account cannot be its own parent");
      let cursor = parent, depth = 0;
      while (cursor.parentId && depth < 10) {
        if (old && cursor.parentId === old.id) fail("Circular account hierarchy");
        cursor = await s.get("accounts", cursor.parentId);
        depth++;
      }
    }
    const groups = ["", "CASH", "RECEIVABLES", "INVENTORY", "OTHER_CURRENT_ASSET", "NON_CURRENT_ASSET", "CURRENT_LIABILITY", "NON_CURRENT_LIABILITY", "EQUITY", "REVENUE", "OTHER_INCOME", "COST_OF_SALES", "SELLING_EXPENSE", "ADMIN_EXPENSE", "FINANCE_COST", "INCOME_TAX"];
    row.reportGroup = String(row.reportGroup || "");
    if (!groups.includes(row.reportGroup)) fail("Invalid statement line");
    row.description = String(row.description || "").slice(0, 500);
  }
  if (kind === "warehouses") {
    row.storeType = row.storeType || "GENERAL";
    if (!["GENERAL", "RAW_MATERIAL", "PRODUCTION", "FINISHED_GOODS", "HIGH_VALUE"].includes(row.storeType))
      fail("Invalid store type");
    row.isHighValue = row.storeType === "HIGH_VALUE" || !!row.isHighValue;
  }
  if (kind === "unitsOfMeasure") {
    row.code = row.code.toUpperCase();
    if (!/^[A-Z0-9]{1,10}$/.test(row.code)) fail("UOM code uses 1-10 letters or digits");
    row.uomType = row.uomType || "COUNT";
    if (!["WEIGHT", "COUNT", "VOLUME", "LENGTH"].includes(row.uomType)) fail("Invalid UOM type");
    row.decimals = num(row.decimals ?? 2, "Decimals");
    if (row.decimals > 4) fail("At most four decimals are supported");
    row.factor = Number(row.factor || 1);
    if (!(row.factor > 0)) fail("Conversion factor must be positive");
  }
  if (kind === "currencies") {
    row.code = row.code.toUpperCase();
    if (!/^[A-Z]{3}$/.test(row.code)) fail("Currency code must have three letters");
    row.symbol = String(row.symbol || row.code).slice(0, 5);
  }
  if (kind === "periods") {
    date(row.startDate);
    date(row.endDate);
    if (row.endDate < row.startDate) fail("Period ends before it starts");
    const others = await s.all("periods");
    if (
      others.some(
        (p) =>
          p.id !== old?.id &&
          p.startDate <= row.endDate &&
          p.endDate >= row.startDate,
      )
    )
      fail("Fiscal periods must not overlap");
    if (old) fail("Existing periods use close/reopen actions");
    row.status = "OPEN";
  }
  if (["customers", "suppliers"].includes(kind)) {
    row.termsDays = num(row.termsDays || 0, "Terms");
    row.controlAccountId = Number(
      row.controlAccountId ||
        (await standard(s, kind === "customers" ? "1100" : "2000")),
    );
    const control = await account(
      s,
      row.controlAccountId,
      kind === "customers" ? "ASSET" : "LIABILITY",
    );
    if (
      control.isCashAccount ||
      control.normalBalance !== (kind === "customers" ? "DEBIT" : "CREDIT")
    )
      fail(
        "Choose a non-cash AR/AP control account with the appropriate normal balance",
      );
    if (row.creditLimitMinor !== "" && row.creditLimitMinor != null)
      row.creditLimitMinor = num(row.creditLimitMinor);
    else row.creditLimitMinor = null;
    if (old && row.controlAccountId !== old.controlAccountId)
      fail("Control account cannot be changed on an existing party");
  }
  if (["customers", "suppliers"].includes(kind)) {
    for (const key of ["category", "priceCategory", "salesRep", "contactPerson", "itemsSupplied", "bankName", "bankBranch"])
      if (row[key] != null) row[key] = String(row[key]).trim().slice(0, 200);
    row.currencyCode = String(row.currencyCode || "").toUpperCase();
    if (row.currencyCode && !/^[A-Z]{3}$/.test(row.currencyCode)) fail("Invalid party currency");
    if (kind === "suppliers" && old && ["bankAccountNumber", "bankName", "bankBranch"].some((k) => b[k] !== undefined && String(b[k] || "") !== String(old[k] || "")))
      await s.audit("SUPPLIER_BANK_DETAILS_CHANGED", old.id, { before: { bankAccountNumber: old.bankAccountNumber, bankName: old.bankName }, after: { bankAccountNumber: b.bankAccountNumber, bankName: b.bankName } });
  }
  if(['customers','suppliers'].includes(kind)){for(const key of ['mandateNumber','bankPayerNames','bankAccountNumber']){if(row[key]!=null&&typeof row[key]!=='string')fail(key+' must be text');row[key]=String(row[key]||'').trim().slice(0,key==='bankPayerNames'?2000:35);}}
  if (kind === "items") {
    if (!["STOCK", "SERVICE"].includes(row.itemType))
      fail("Item type must be STOCK or SERVICE");
    row.trackingMode = row.trackingMode || "NONE";
    if (!["NONE", "LOT", "SERIAL"].includes(row.trackingMode))
      fail("Invalid tracking mode");
    if (old && row.trackingMode !== (old.trackingMode || "NONE"))
      fail("Tracking policy is immutable");
    row.barcode = String(row.barcode || "").trim();
    if (
      row.barcode &&
      (await s.all("items", { barcode: row.barcode })).some(
        (r) => r.id !== old?.id,
      )
    )
      fail("Barcode already belongs to another item");
    row.reorderLevel = scaled(row.reorderLevel || 0) / 10000;
    if (row.reorderLevel < 0) fail("Reorder level cannot be negative");
    if (row.preferredSupplierId)
      await active(s, "suppliers", row.preferredSupplierId);
    row.costingMethod = row.costingMethod || "WAC";
    if (!["WAC", "FIFO"].includes(row.costingMethod))
      fail("Costing must be WAC or FIFO");
    row.salesPriceMinor = num(row.salesPriceMinor || 0);
    row.purchasePriceMinor = num(row.purchasePriceMinor || 0);
    row.unitOfMeasure = String(row.unitOfMeasure || "UNIT").trim().toUpperCase();
    row.purchaseUom = String(row.purchaseUom || row.unitOfMeasure).trim().toUpperCase();
    const classes = ["RAW_MATERIAL", "PACKING", "FINISHED_GOOD", "TRADING", "CONSUMABLE", "SERVICE"];
    row.itemClass = row.itemClass || (row.itemType === "SERVICE" ? "SERVICE" : "TRADING");
    if (!classes.includes(row.itemClass)) fail("Choose a valid item class");
    if (row.itemType === "SERVICE" && row.itemClass !== "SERVICE") fail("Service items use the SERVICE class");
    if (row.itemType === "STOCK" && row.itemClass === "SERVICE") fail("Stock items cannot use the SERVICE class");
    row.highValue = !!row.highValue;
    row.category = String(row.category || "").trim().slice(0, 80);
    row.description = String(row.description || "").trim().slice(0, 1000);
    const uoms = await s.all("unitsOfMeasure");
    if (uoms.length) {
      for (const key of ["unitOfMeasure", "purchaseUom"])
        if (!uoms.some((u) => u.code === row[key] && u.isActive !== false))
          fail(`Unit of measure ${row[key]} is not defined. Add it under Units of measure first.`);
    }
    const uom = uoms.find((u) => u.code === row.unitOfMeasure);
    if (row.packWeight !== undefined && row.packWeight !== null && row.packWeight !== "") {
      row.packWeight = Number(row.packWeight);
      if (!Number.isFinite(row.packWeight) || row.packWeight < 0) fail("Pack weight must be zero or positive");
    } else row.packWeight = 0;
    row.packWeightUom = String(row.packWeightUom || (row.packWeight ? "G" : "")).toUpperCase();
    if (row.itemClass === "FINISHED_GOOD") {
      if (!(row.packWeight > 0)) fail("Finished goods need a pack weight (for example 250 G)");
      if (!["G", "KG"].includes(row.packWeightUom)) fail("Pack weight unit must be G or KG");
    }
    if (row.highValue && uom && uom.uomType !== "WEIGHT")
      fail("High-value items must be stocked in a weight unit (G or KG)");
    row.shelfLifeDays = num(row.shelfLifeDays || 0, "Shelf life days");
    if (row.defaultWarehouseId) await active(s, "warehouses", row.defaultWarehouseId);
    else row.defaultWarehouseId = null;
    if (!b.inventoryAccountId && !old) {
      const preferred = row.highValue ? "1250" : { RAW_MATERIAL: "1210", PACKING: "1220", FINISHED_GOOD: "1230" }[row.itemClass];
      const found = preferred && (await amap.find(s, preferred));
      if (found) row.inventoryAccountId = found.id;
    }
    if (
      old &&
      (row.itemType !== old.itemType || row.costingMethod !== old.costingMethod)
    )
      fail("Item type/costing is immutable");
    for (const [key, code, type] of [
      ["inventoryAccountId", "1200", "ASSET"],
      ["salesAccountId", "4000", "INCOME"],
      ["cogsAccountId", "5000", "EXPENSE"],
      ["expenseAccountId", "6000", "EXPENSE"],
    ]) {
      // 2.3: stock items need inventory, sales and cost of sales; services need sales and expense.
      const needed = row.itemType === "STOCK" ? key !== "expenseAccountId" : ["salesAccountId", "expenseAccountId"].includes(key);
      const value = Number(row[key] || 0) || (await amap.find(s, code))?.id || null;
      if (!value) {
        if (needed) fail(`Choose the ${key.replace("AccountId", "")} account for this item, or map a default under General ledger › Account mapping`);
        row[key] = null;
        continue;
      }
      row[key] = value;
      // A non-stock "fixed asset purchase" item may post to a fixed-asset accrual account.
      if (key === "expenseAccountId" && row.itemType === "SERVICE" && (await faAccrual(s, row[key]))) await account(s, row[key]);
      else await account(s, row[key], type);
    }
    if (
      old &&
      row.inventoryAccountId !== old.inventoryAccountId &&
      (await s.all("stockMoves", { itemId: old.id })).length
    )
      fail("Inventory account is immutable once stock has moved");
    if (row.taxRateId) await active(s, "taxRates", row.taxRateId);
  }
  if (kind === "taxRates") {
    row.taxCategory = row.taxCategory || "VAT";
    if (!["VAT", "OTHER", "EXEMPT"].includes(row.taxCategory))
      fail("Invalid tax category");
    row.rateBasisPoints = num(row.rateBasisPoints, "Tax basis points");
    if (row.rateBasisPoints > 100000) fail("Invalid tax rate");
    row.pricingMode = row.pricingMode || "EXCLUSIVE";
    if (!["INCLUSIVE", "EXCLUSIVE"].includes(row.pricingMode))
      fail("Invalid tax pricing");
    row.outputAccountId = Number(
      row.outputAccountId || (await standard(s, "2100")),
    );
    row.inputAccountId = Number(
      row.inputAccountId || (await standard(s, "1300")),
    );
    await account(s, row.outputAccountId, "LIABILITY");
    await account(s, row.inputAccountId, "ASSET");
    if (
      old &&
      (old.rateBasisPoints !== row.rateBasisPoints ||
        old.pricingMode !== row.pricingMode)
    ) {
      const used = await s.all("documents");
      if (used.some((d) => d.lines.some((l) => l.taxRateId === old.id)))
        fail("Used tax rates are immutable; create a new rate");
    }
  }
  if (kind === "bankAccounts") {
    row.currencyCode=old?.currencyCode||(await s.collection('companies').findOne({id:s.companyId})).baseCurrency;
    if(old&&String(row.accountNumber||'').startsWith('••••'))row.accountNumber=old.accountNumber;
    const controlled=["nextChequeNumber","lastChequeNumber","currencyCode","chargesAccountId","interestAccountId","suspenseAccountId","fxAccountId","clearingAccountId","openingReconciledDate","openingReconciledBalanceMinor","amountToleranceMinor","dateWindowDays","chequeWindowDays","autoConfirmScore","suggestScore","maxGroupItems","columnMapping","referencePatterns"];
    if(controlled.some(k=>b[k]!=null))fail("Use Bank reconciliation settings for controlled bank configuration");
    row.glAccountId = Number(row.glAccountId);
    const a = await account(s, row.glAccountId, "ASSET");
    if (!a.isCashAccount) fail("Select a cash-enabled GL account");
    if (old && old.glAccountId !== row.glAccountId)
      fail("Bank GL is immutable");
    if (
      (await s.all("bankAccounts", { glAccountId: row.glAccountId })).some(
        (r) => r.id !== old?.id,
      )
    )
      fail("This GL account is already assigned to another bank");
  }
  if (
    kind === "assetCategories" &&
    old &&
    (await s.all("assets", { categoryId: old.id })).length &&
    ["assetAccountId", "accumulatedAccountId", "expenseAccountId"].some(
      (k) => Number(row[k]) !== Number(old[k]),
    )
  )
    fail("Used asset category accounts are immutable");
  if (kind === "assetCategories")
    for (const [key, type] of [
      ["assetAccountId", "ASSET"],
      ["accumulatedAccountId", "ASSET"],
      ["expenseAccountId", "EXPENSE"],
    ]) {
      row[key] = positive(row[key]);
      await account(s, row[key], type);
    }
  if (kind === "approvalPolicies") {
    if (
      !["DOCUMENT", "ORDER", "JOURNAL", "BANK", "RECONCILIATION"].includes(
        row.entityType,
      )
    )
      fail("Invalid approval entity");
    if (!Array.isArray(row.approverIds) || !row.approverIds.length)
      fail("Choose at least one approver");
    row.approverIds = [...new Set(row.approverIds.map((x) => positive(x)))];
    for (const id of row.approverIds) {
      const user = await s.db
        .collection("users")
        .findOne({ id, isActive: true }, { session: s.session });
      const c = await s.db
        .collection("companies")
        .findOne({ id: s.companyId }, { session: s.session });
      if (!user || !c.memberIds.includes(id))
        fail("Approver must be an active company member");
    }
  }
  if (masterHooks.post) await masterHooks.post(s, kind, row, old, b);
  const saved = old ? await s.set(kind, old.id, row) : await s.add(kind, row);
  await s.audit(
    `${kind.toUpperCase()}_${old ? "EDITED" : "CREATED"}`,
    saved.id,
  );
  return saved;
}
export async function calculateLines(s, lines, ar) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100)
    fail("Enter between 1 and 100 lines");
  const out = [];
  for (const raw of lines) {
    const quantity4 = scaled(raw.quantity);
    if (quantity4 <= 0) fail("Quantity must be positive");
    const item = raw.itemId ? await active(s, "items", raw.itemId) : null;
    const price = num(raw.unitPriceMinor, "Unit price", 1);
    const beforeDiscount = amount(price, quantity4),
      discountBasisPoints = num(
        raw.discountBasisPoints || 0,
        "Discount basis points",
      );
    if (discountBasisPoints > 10000) fail("Discount cannot exceed 100 percent");
    const discountMinor = round(
        BigInt(beforeDiscount) * BigInt(discountBasisPoints),
        10000,
      ),
      gross = beforeDiscount - discountMinor;
    let tax = null;
    if (raw.taxRateId) tax = await active(s, "taxRates", raw.taxRateId);
    else if (item?.taxRateId && !Object.hasOwn(raw, "taxRateId"))
      tax = await active(s, "taxRates", item.taxRateId);
    const net =
      tax?.pricingMode === "INCLUSIVE"
        ? round(BigInt(gross) * 10000n, 10000 + tax.rateBasisPoints)
        : gross;
    const taxMinor = tax
      ? tax.pricingMode === "INCLUSIVE"
        ? gross - net
        : round(BigInt(net) * BigInt(tax.rateBasisPoints), 10000)
      : 0;
    const accountId = Number(
      raw.accountId ||
        (item
          ? ar
            ? item.salesAccountId
            : item.itemType === "STOCK"
              ? item.inventoryAccountId
              : item.expenseAccountId
          : await standard(s, ar ? "4000" : "6000")),
    );
    if (!ar && item?.itemType !== "STOCK" && (await faAccrual(s, accountId))) await account(s, accountId);
    else
      await account(
        s,
        accountId,
        ar ? "INCOME" : item?.itemType === "STOCK" ? "ASSET" : "EXPENSE",
      );
    if (
      !ar &&
      item?.itemType === "STOCK" &&
      accountId !== item.inventoryAccountId
    )
      fail("Stock purchases must use the item inventory account");
    if (raw.costCenterId) await active(s, "costCenters", raw.costCenterId);
    if (raw.branchId) await active(s, "branches", raw.branchId);
    out.push({
      ...(raw.costCenterId ? { costCenterId: Number(raw.costCenterId) } : {}),
      ...(raw.branchId ? { branchId: Number(raw.branchId) } : {}),
      tags: raw.tags || [],
      itemId: item?.id || null,
      description: text(raw.description || item?.name, "Line description", 500),
      quantity: quantity4 / 10000,
      quantity4,
      unitPriceMinor: price,
      discountBasisPoints,
      discountMinor,
      netMinor: net,
      taxMinor,
      totalMinor: net + taxMinor,
      taxCategory: tax?.taxCategory || "VAT",
      taxRateId: tax?.id || null,
      taxAccountId: tax
        ? ar
          ? tax.outputAccountId
          : tax.inputAccountId
        : null,
      accountId,
    });
  }
  return out;
}
export async function document(s, b, old) {
  const fx = await rate(s, b.currencyCode, b.date);
  const kind = old?.kind || b.kind;
  if (!["AR_INVOICE", "AP_BILL"].includes(kind)) fail("Invalid document kind");
  const ar = kind === "AR_INVOICE";
  const docType = old?.docType || b.docType || (ar ? "INVOICE" : "BILL");
  if (!(ar ? ["INVOICE", "DEBIT_MEMO", "CASH_SALE"] : ["BILL", "CREDIT_ADJ"]).includes(docType))
    fail("Invalid document type for this ledger");
  if (old) {
    version(old, b);
    if (old.status !== "DRAFT")
      fail("Only drafts can be edited; use a credit or reversal", 409);
  }
  let originalDocumentId = null;
  if (b.originalDocumentId && ["DEBIT_MEMO", "CREDIT_ADJ"].includes(docType)) {
    const original = await s.get("documents", b.originalDocumentId);
    if (original.kind !== kind || Number(original.partyId) !== Number(b.partyId) || original.status !== "POSTED")
      fail("The referenced document must be a posted document for the same party");
    originalDocumentId = original.id;
  }
  const party = await active(s, ar ? "customers" : "suppliers", b.partyId);
  date(b.date);
  date(b.dueDate);
  if (b.dueDate < b.date) fail("Due date precedes document date");
  await active(s, "warehouses", b.warehouseId);
  const nativeLines = await calculateLines(s, b.lines, ar);
  const lines = nativeLines.map((l) => ({
    ...l,
    currencyCode: fx.currencyCode,
    netCurrencyMinor: l.netMinor,
    taxCurrencyMinor: l.taxMinor,
    totalCurrencyMinor: l.totalMinor,
    netMinor: convert(l.netMinor, fx.rate8),
    taxMinor: convert(l.taxMinor, fx.rate8),
    totalMinor: convert(l.netMinor, fx.rate8) + convert(l.taxMinor, fx.rate8),
  }));
  const row = {
    currencyCode: fx.currencyCode,
    rate8: fx.rate8,
    totalCurrencyMinor: nativeLines.reduce((n, l) => n + l.totalMinor, 0),
    outstandingCurrencyMinor: 0,
    kind,
    partyId: party.id,
    date: b.date,
    dueDate: b.dueDate,
    warehouseId: Number(b.warehouseId),
    binId: b.binId ? Number(b.binId) : null,
    externalRef: String(b.externalRef || "").trim(),
    lines,
    netMinor: lines.reduce((a, l) => a + l.netMinor, 0),
    taxMinor: lines.reduce((a, l) => a + l.taxMinor, 0),
    totalMinor: lines.reduce((a, l) => a + l.totalMinor, 0),
    status: "DRAFT",
    outstandingMinor: 0,
    docType,
    originalDocumentId,
    ...(await linkedOrder(s, kind, b, old)),
    notes: String(b.notes || "").slice(0, 1000),
    supplyDate: b.supplyDate ? date(b.supplyDate) : b.date,
    placeOfSupply: String(b.placeOfSupply || "").slice(0, 120),
    paymentMode: String(b.paymentMode || "").slice(0, 40),
    editors: [...new Set([...(old?.editors || []), s.userId])],
  };
  num(row.totalMinor, "Total", 1);
  if (!ar && row.externalRef)
    row.supplierInvoiceKey = `${party.id}:${row.externalRef.toUpperCase()}`;
  if (old?.fulfillmentId)
    fail(
      "Linked invoices/bills are corrected through their source workflow",
      409,
    );
  const result = old
    ? await s.set("documents", old.id, row)
    : await s.add("documents", row);
  if (!old)
    await s.set("documents", result.id, {
      number: await nextNumber(s, SERIES[docType], { manual: b.number, date: b.date }),
    });
  await invalidate(s, "DOCUMENT", result.id);
  await s.audit(old ? "DOCUMENT_EDITED" : "DOCUMENT_CREATED", result.id);
  return s.get("documents", result.id);
}
export async function invalidate(s, type, id) {
  await s.collection("approvals").updateMany(
    {
      companyId: s.companyId,
      entityType: type,
      entityId: id,
      status: { $in: ["PENDING", "APPROVED"] },
    },
    { $set: { status: "CANCELLED" } },
    { session: s.session },
  );
}
export async function approved(s, type, record) {
  if (approvalHooks.gate) await approvalHooks.gate(s, type, record);
  const policies = await s.all("approvalPolicies", {
    entityType: type,
    isActive: true,
  });
  if (!policies.length) return;
  const match = (
    await s.all("approvals", {
      entityType: type,
      entityId: record.id,
      status: "APPROVED",
    })
  ).find((a) => a.entityVersion === record.version);
  if (!match)
    fail("Independent approval is required for this saved version", 409);
  await s.set("approvals", match.id, { status: "CONSUMED" });
}
export async function postDocument(s, id) {
  const d = await s.get("documents", id);
  if (d.status === "POSTED") return d;
  if (d.status !== "DRAFT") fail("Document is not a draft", 409);
  await approved(s, "DOCUMENT", d);
  if (d.binId && !s.binPlan?.issue && !s.binPlan?.receive) s.binPlan = { issue: d.binId, receive: d.binId };
  await openPeriod(s, d.date);
  const ar = d.kind === "AR_INVOICE",
    party = await active(s, ar ? "customers" : "suppliers", d.partyId);
  await account(s, party.controlAccountId, ar ? "ASSET" : "LIABILITY");
  const settings = await controls(s);
  let creditWarning = null;
  if (ar && party.creditLimitMinor != null && d.docType !== "CASH_SALE") {
    const open = await s.all("documents", {
      kind: "AR_INVOICE",
      partyId: party.id,
      status: "POSTED",
    });
    const exposure = open.reduce((a, r) => a + r.outstandingMinor, 0) + d.totalMinor;
    if (exposure > party.creditLimitMinor) {
      const override = s.overrideCreditLimit === true;
      if (settings.creditLimitMode === "WARN" || override) {
        creditWarning = `Credit limit exceeded by ${(exposure - party.creditLimitMinor) / 100}`;
        await s.audit(override ? "CREDIT_LIMIT_OVERRIDE" : "CREDIT_LIMIT_WARNING", d.id, { exposureMinor: exposure, limitMinor: party.creditLimitMinor });
      } else fail("Customer credit limit exceeded. A user with Sales approval can post with a credit-limit override.", 409);
    }
  }
  const deferStock = ar && (d.docType || "INVOICE") === "INVOICE" && settings.invoiceStockMode === "ON_GIN";
  const noStock = ["DEBIT_MEMO", "CREDIT_ADJ"].includes(d.docType);
  const entries = [
    {
      accountId: party.controlAccountId,
      [ar ? "debitMinor" : "creditMinor"]: d.totalMinor,
    },
  ];
  const lines = [];
  for (const l of d.lines) {
    const jobId = l.jobId || d.jobId || null;
    entries.push({
      ...(jobId ? { jobId, costCategory: l.costCategory || d.costCategory || null } : {}),
      ...(l.costCenterId ? { costCenterId: l.costCenterId } : {}),
      ...(l.branchId ? { branchId: l.branchId } : {}),
      accountId:
        d.fulfillmentId &&
        !ar &&
        l.itemId &&
        (await s.get("items", l.itemId)).itemType === "STOCK"
          ? await standard(s, "2200")
          : l.accountId,
      [ar ? "creditMinor" : "debitMinor"]: l.netMinor,
    });
    if (l.taxMinor)
      entries.push({
        accountId: l.taxAccountId,
        [ar ? "creditMinor" : "debitMinor"]: l.taxMinor,
      });
    let costMinor = d.fulfillmentId ? l.costMinor : 0;
    let deferred = false;
    if (l.itemId && !d.fulfillmentId && !noStock) {
      const item = await active(s, "items", l.itemId);
      if (item.itemType === "STOCK" && deferStock) deferred = true;
      else if (item.itemType === "STOCK") {
        if (ar && !(l.tags || []).length && item.trackingMode === "LOT")
          l.tags = await fefo(s, item, d.warehouseId, l.quantity4, d.date);
        costMinor = await moveStock(
          s,
          item.id,
          d.warehouseId,
          l.quantity4,
          ar ? 0 : l.netMinor,
          d.date,
          d.number,
          ar,
          l.tags || [],
        );
        if (ar && costMinor)
          entries.push(
            { accountId: item.cogsAccountId, debitMinor: costMinor, ...(jobId ? { jobId, costCategory: "MATERIALS" } : {}) },
            { accountId: item.inventoryAccountId, creditMinor: costMinor },
          );
      }
    }
    lines.push({ ...l, costMinor, ...(deferred ? { stockDeferred: true, dispatchedQuantity4: 0 } : {}) });
  }
  const entry = await journal(
    s,
    d.date,
    `${d.number} ${party.name}`,
    entries,
    d.kind,
    d.id,
  );
  await s.audit("DOCUMENT_POSTED", d.id);
  // IRD: every VAT-bearing sales document gets the next tax-invoice serial number.
  const taxInvoiceNumber = ar && d.taxMinor > 0 ? await nextNumber(s, "TAX_INVOICE", { date: d.date }) : null;
  return s.set("documents", d.id, {
    status: "POSTED",
    journalId: entry.id,
    ...(taxInvoiceNumber ? { taxInvoiceNumber } : {}),
    postedBy: s.userId,
    postedAt: new Date().toISOString(),
    outstandingMinor: d.totalMinor,
    outstandingCurrencyMinor: d.totalCurrencyMinor || d.totalMinor,
    lines,
    ...(lines.some((l) => l.stockDeferred) ? { dispatchStatus: "PENDING" } : {}),
    ...(creditWarning ? { creditWarning } : {}),
  });
}
// A supplier bill can quote the purchase order it settles; it then relieves the
// PO commitment on the job and inherits the PO's job and cost category.
async function linkedOrder(s, kind, b, old) {
  let orderId = b.orderId ?? old?.orderId ?? null, jobId = b.jobId, costCategory = b.costCategory;
  if (orderId && kind === "AP_BILL") {
    const o = await s.get("orders", orderId);
    if (o.kind !== "PURCHASE" || o.partyId !== Number(b.partyId)) fail("The purchase order belongs to another supplier");
    jobId = jobId || o.jobId;
    costCategory = costCategory || o.costCategory;
    orderId = o.id;
  } else orderId = null;
  return { ...(orderId ? { orderId: Number(orderId) } : {}), jobId: await projects.jobRef(s, jobId), costCategory: costCategory ? String(costCategory).toUpperCase() : null };
}
export async function fefo(s, item, warehouseId, quantity4, when) {
  if ((item.trackingMode || "NONE") === "NONE") return [];
  const tags = (await s.all("stockTags", { itemId: item.id, warehouseId: Number(warehouseId) }))
    .filter((t) => t.quantity4 > 0 && (!t.expiryDate || t.expiryDate >= when))
    .sort((a, b) => (a.expiryDate || "9999").localeCompare(b.expiryDate || "9999") || a.id - b.id);
  const out = [];
  let left = quantity4;
  for (const t of tags) {
    if (!left) break;
    const take = Math.min(left, t.quantity4);
    out.push({ tag: t.tag, quantity: String(take / 10000), ...(t.expiryDate ? { expiryDate: t.expiryDate } : {}) });
    left -= take;
  }
  if (left) fail(`Not enough unexpired batch stock of ${item.code} in the selected store`, 409);
  return out;
}
export const nextTaxNumber = (s, code, when) => nextNumber(s, code, { date: when });
export async function controls(s) {
  return (await s.all("controlSettings"))[0] || {};
}
export async function settlement(s, b) {
  if (!["AR_RECEIPT", "AP_PAYMENT"].includes(b.kind))
    fail("Invalid settlement kind");
  const ar = b.kind === "AR_RECEIPT",
    party = await active(s, ar ? "customers" : "suppliers", b.partyId);
  date(b.date);
  const cash = await account(s, b.cashAccountId, "ASSET");
  if (!cash.isCashAccount) fail("Choose a cash-enabled GL account");
  const allocationsIn = Array.isArray(b.allocations) ? b.allocations : [];
  const hasAmount = b.amountMinor !== undefined && b.amountMinor !== null && b.amountMinor !== "";
  if (!allocationsIn.length && !hasAmount)
    fail("Enter the amount received/paid or allocate to at least one open document");
  let total = 0;
  const seen = new Set(),
    allocations = [];
  for (const a of allocationsIn) {
    const value = num(a.amountMinor, "Allocation", 0);
    if (!value) continue;
    const d = await s.get("documents", a.documentId);
    if (d.rate8 && d.rate8 !== 100000000)
      fail("Use the foreign-currency settlement workflow for this document");
    if (
      seen.has(d.id) ||
      d.partyId !== party.id ||
      d.kind !== (ar ? "AR_INVOICE" : "AP_BILL") ||
      d.status !== "POSTED" ||
      value > d.outstandingMinor ||
      b.date < d.date
    )
      fail(`Invalid allocation for ${d.number || d.id}: the amount exceeds the open balance, the date precedes the document, or the party differs`);
    seen.add(d.id);
    total += value;
    allocations.push({ documentId: d.id, number: d.number, amountMinor: value });
    await s.set("documents", d.id, {
      outstandingMinor: d.outstandingMinor - value,
      outstandingCurrencyMinor:
        (d.outstandingCurrencyMinor ?? d.outstandingMinor) - value,
    });
  }
  const received = hasAmount ? num(b.amountMinor, ar ? "Amount received" : "Amount paid", 1) : total;
  num(received, "Settlement", 1);
  if (total > received)
    fail("Allocated amounts exceed the amount received/paid");
  const unapplied = received - total;
  const withholding = num(b.withholdingMinor || 0, "Withholding");
  if (withholding >= received)
    fail("Withholding must be below the settlement total");
  if (withholding)
    await account(s, b.withholdingAccountId, ar ? "ASSET" : "LIABILITY");
  const prepaymentAccount = unapplied ? await standard(s, ar ? "2300" : "1500") : null;
  const number = await nextNumber(s, SERIES[b.kind], { manual: b.number, date: b.date });
  const result = await s.add("settlements", {
    withholdingMinor: withholding,
    withholdingAccountId: withholding ? Number(b.withholdingAccountId) : null,
    kind: b.kind,
    partyId: party.id,
    date: b.date,
    cashAccountId: cash.id,
    totalMinor: received,
    allocatedMinor: total,
    unappliedMinor: unapplied,
    allocations,
    status: "POSTED",
    reference: String(b.reference || ""),
    paymentMethod: String(b.paymentMethod || (ar ? "CASH" : "TRANSFER")),
    memo: String(b.memo || "").slice(0, 500),
    number,
  });
  const ref = await bankReference.captureReference(s, b, { sourceCollection: "settlements", sourceId: result.id, glAccountId: cash.id, amountMinor: received - withholding, direction: ar ? "IN" : "OUT", partyId: party.id, kind: b.kind, date: b.date, documentNumber: number });
  await s.set("settlements", result.id, { ...bankReference.referenceFields(ref), number });
  const entry = await journal(
    s,
    b.date,
    `${number} ${party.name}`,
    [
      {
        accountId: cash.id,
        [ar ? "debitMinor" : "creditMinor"]: received - withholding,
      },
      ...(withholding
        ? [
            {
              accountId: Number(b.withholdingAccountId),
              [ar ? "debitMinor" : "creditMinor"]: withholding,
            },
          ]
        : []),
      ...(total
        ? [
            {
              accountId: party.controlAccountId,
              [ar ? "creditMinor" : "debitMinor"]: total,
            },
          ]
        : []),
      ...(unapplied
        ? [
            {
              accountId: prepaymentAccount,
              [ar ? "creditMinor" : "debitMinor"]: unapplied,
              description: `${ar ? "Customer" : "Supplier"} prepayment ${number}`,
            },
          ]
        : []),
    ],
    b.kind,
    result.id,
  );
  let advanceId = null;
  if (unapplied) {
    const adv = await s.add("advances", {
      kind: ar ? "AR_ADVANCE" : "AP_ADVANCE",
      partyId: party.id,
      date: b.date,
      totalMinor: unapplied,
      availableMinor: unapplied,
      cashAccountId: cash.id,
      controlAccountId: prepaymentAccount,
      status: "POSTED",
      reference: number,
      settlementId: result.id,
      journalId: entry.id,
      number: await nextNumber(s, SERIES[ar ? "AR_ADVANCE" : "AP_ADVANCE"], { date: b.date, manual: b.prepaymentNumber || `${number}-P` }),
    });
    advanceId = adv.id;
  }
  if (withholding)
    await s.add("taxWithholdings", {
      kind: ar ? "AR_WITHHOLDING" : "AP_WITHHOLDING",
      settlementId: result.id,
      partyId: party.id,
      date: b.date,
      amountMinor: withholding,
      accountId: Number(b.withholdingAccountId),
      certificate: String(b.certificate || ""),
      status: "POSTED",
    });
  await s.set("bankReferences",ref.id,{journalId:entry.id,status:"POSTED"});
  await s.audit("SETTLEMENT_POSTED", result.id);
  return s.set("settlements", result.id, {
    journalId: entry.id,
    number,
    advanceId,
  });
}
export async function reverseSettlement(s, id, b) {
  const r = await s.get("settlements", id);
  if (r.status === "REVERSED") return r;
  date(b.date);
  if (b.date < r.date) fail("Reversal cannot precede the transaction");
  text(b.reason, "Reason", 500);
  if (
    (await s.all("bankLines", { status: "MATCHED" })).some(
      (l) => l.journalId === r.journalId,
    )
  )
    fail("Unmatch the bank entry before reversing", 409);
  await bankReference.assertJournalMutable(s,r.journalId);
  const original = await s.get("journals", r.journalId);
  const j = await journal(
    s,
    b.date,
    b.reason,
    original.lines.map((l) => ({
      accountId: l.accountId,
      debitMinor: l.creditMinor,
      creditMinor: l.debitMinor,
    })),
    "SETTLEMENT_REVERSAL",
    r.id,
  );
  for (const a of r.allocations) {
    const d = await s.get("documents", a.documentId);
    if ((await s.all("credits", { documentId: d.id })).length)
      fail("Receipt has a subsequent credit; use a reviewed correction", 409);
    await s.set("documents", d.id, {
      outstandingMinor: d.outstandingMinor + a.amountMinor,
      outstandingCurrencyMinor:
        (d.outstandingCurrencyMinor ?? d.outstandingMinor) +
        (a.currencyAmountMinor ?? a.amountMinor),
    });
  }
  if (r.advanceId) {
    const adv = await s.get("advances", r.advanceId);
    if (adv.availableMinor !== adv.totalMinor)
      fail("The prepayment from this receipt/payment has been applied; unapply or credit it first", 409);
    await s.set("advances", adv.id, { status: "REVERSED", availableMinor: 0 });
  }
  for (const w of await s.all("taxWithholdings", { settlementId: r.id }))
    await s.set("taxWithholdings", w.id, {
      status: "REVERSED",
      reversalDate: b.date,
    });
  await s.audit("SETTLEMENT_REVERSED", r.id);
  return s.set("settlements", r.id, {
    status: "REVERSED",
    reversalJournalId: j.id,
    reversalDate: b.date,
  });
}
export async function reverseDocument(s, id, b) {
  const d = await s.get("documents", id);
  if (d.status === "REVERSED") return d;
  if (
    (await s.all("revaluations")).some((r) =>
      r.lines.some((l) => l.documentId === d.id),
    )
  )
    fail("Revalued documents require a reviewed credit correction", 409);
  if (
    d.fulfillmentId ||
    (await s.all("credits", { documentId: d.id })).length ||
    (await s.all("advanceUses", { documentId: d.id })).length ||
    (await s.all("creditUses", { documentId: d.id })).length
  )
    fail("Use credits for fulfilled or already credited documents", 409);
  if (d.status !== "POSTED" || d.outstandingMinor !== d.totalMinor)
    fail(
      "Only a fully outstanding posted document can be reversed; reverse allocated settlements first",
      409,
    );
  date(b.date);
  if (b.date < d.date) fail("Reversal cannot precede document date");
  text(b.reason, "Reason", 500);
  const ar = d.kind === "AR_INVOICE",
    original = await s.get("journals", d.journalId);
  const j = await journal(
    s,
    b.date,
    b.reason,
    original.lines.map((l) => ({
      accountId: l.accountId,
      debitMinor: l.creditMinor,
      creditMinor: l.debitMinor,
    })),
    "DOCUMENT_REVERSAL",
    d.id,
  );
  if (d.lines.some((l) => l.stockDeferred && l.dispatchedQuantity4 > 0))
    fail("Goods were dispatched on a GIN. Raise a credit memo with a physical return instead.", 409);
  for (const l of d.lines)
    if (l.itemId && !l.stockDeferred && !["DEBIT_MEMO", "CREDIT_ADJ"].includes(d.docType) && (await s.get("items", l.itemId)).itemType === "STOCK") {
      const cost = await moveStock(
        s,
        l.itemId,
        d.warehouseId,
        l.quantity4,
        ar ? l.costMinor : 0,
        b.date,
        `Reverse ${d.number}`,
        !ar,
        l.tags || [],
        true,
      );
      if (!ar && cost !== l.netMinor)
        fail(
          "Purchase stock value changed. Use a stock/value correction workflow.",
          409,
        );
    }
  await s.audit("DOCUMENT_REVERSED", d.id);
  return s.set("documents", d.id, {
    status: "REVERSED",
    outstandingMinor: 0,
    outstandingCurrencyMinor: 0,
    reversalJournalId: j.id,
    reversalDate: b.date,
  });
}
export async function inventoryAdjustment(s, b) {
  const item = await active(s, "items", b.itemId);
  const quantity4 = scaled(b.quantity);
  if (quantity4 === 0) fail("Quantity must not be zero");
  date(b.date);
  const issue = quantity4 < 0;
  const offset = await account(
    s,
    b.offsetAccountId || (await standard(s, b.opening ? "3000" : "6100")),
  );
  if (!["EQUITY", "EXPENSE"].includes(offset.accountType))
    fail("Offset must be an equity or expense account");
  const result = await s.add("counts", {
    itemId: item.id,
    warehouseId: positive(b.warehouseId),
    date: b.date,
    quantity4,
    reason: text(b.reason, "Reason", 500),
    status: "POSTED",
  });
  const cost = await moveStock(
    s,
    item.id,
    b.warehouseId,
    Math.abs(quantity4),
    issue ? 0 : num(b.valueMinor, "Stock value", 1),
    b.date,
    `Adjustment #${result.id}`,
    issue,
    b.tags || [],
  );
  const entry = cost
    ? await journal(
        s,
        b.date,
        b.reason,
        [
          {
            accountId: item.inventoryAccountId,
            [issue ? "creditMinor" : "debitMinor"]: cost,
          },
          {
            accountId: offset.id,
            [issue ? "debitMinor" : "creditMinor"]: cost,
          },
        ],
        "STOCK_ADJUSTMENT",
        result.id,
      )
    : null;
  await s.audit("STOCK_ADJUSTMENT_POSTED", result.id);
  return s.set("counts", result.id, {
    valueMinor: issue ? -cost : cost,
    journalId: entry?.id || null,
  });
}
export async function transferStock(s, b) {
  const quantity4 = scaled(b.quantity);
  if (quantity4 <= 0 || Number(b.fromWarehouseId) === Number(b.toWarehouseId))
    fail("Choose different warehouses and a positive quantity");
  date(b.date);
  await openPeriod(s, b.date);
  const cost = await moveStock(
    s,
    b.itemId,
    b.fromWarehouseId,
    quantity4,
    0,
    b.date,
    "Warehouse transfer",
    true,
    b.tags || [],
    true,
  );
  await moveStock(
    s,
    b.itemId,
    b.toWarehouseId,
    quantity4,
    cost,
    b.date,
    "Warehouse transfer",
    false,
    await Promise.all(
      (b.tags || []).map(async (t) => ({
        ...t,
        expiryDate:
          (
            await s.all("stockTags", {
              itemId: Number(b.itemId),
              warehouseId: Number(b.fromWarehouseId),
              tag: t.tag,
            })
          )[0]?.expiryDate || t.expiryDate,
      })),
    ),
    true,
  );
  await s.audit("STOCK_TRANSFERRED", Number(b.itemId));
  return { transferred: true, costMinor: cost };
}
export async function order(s, b, old) {
  const kind = old?.kind || b.kind;
  if (!["QUOTE", "SALES", "PURCHASE"].includes(kind))
    fail("Invalid order type");
  if (old) {
    version(old, b);
    if (old.procurementSource)
      fail(
        "Revise the RFQ/quotation selection rather than editing its copied PO",
        409,
      );
    if (old.status !== "DRAFT") fail("Only draft orders can be edited", 409);
  }
  await active(s, kind === "PURCHASE" ? "suppliers" : "customers", b.partyId);
  date(b.date);
  const fx = await rate(s, b.currencyCode || old?.currencyCode, b.date);
  const nativeLines = await calculateLines(s, b.lines, kind !== "PURCHASE");
  const lines = nativeLines.map((l) => ({
    ...l,
    currencyCode: fx.currencyCode,
    netCurrencyMinor: l.netMinor,
    taxCurrencyMinor: l.taxMinor,
    totalCurrencyMinor: l.totalMinor,
    netMinor: convert(l.netMinor, fx.rate8),
    taxMinor: convert(l.taxMinor, fx.rate8),
    totalMinor: convert(l.netMinor, fx.rate8) + convert(l.taxMinor, fx.rate8),
  }));
  if (lines.some((l) => !l.itemId)) fail("Orders require items");
  const row = {
    currencyCode: fx.currencyCode,
    rate8: fx.rate8,
    totalCurrencyMinor: nativeLines.reduce((n, l) => n + l.totalMinor, 0),
    kind,
    partyId: Number(b.partyId),
    date: b.date,
    lines,
    totalMinor: lines.reduce((a, l) => a + l.totalMinor, 0),
    notes: String(b.notes || "").slice(0, 1000),
    status: "DRAFT",
    warehouseId: b.warehouseId ? Number(b.warehouseId) : old?.warehouseId || null,
    externalRef: String(b.externalRef || "").slice(0, 80),
    jobId: await projects.jobRef(s, b.jobId, kind === "PURCHASE" ? "COMMIT" : "SALES"),
    costCategory: b.costCategory ? String(b.costCategory).toUpperCase() : null,
    editors: [...new Set([...(old?.editors || []), s.userId])],
  };
  if (!old) row.number = await nextNumber(s, SERIES[kind], { manual: b.number, date: b.date });
  if (b.requisitionId) row.requisitionId = Number(b.requisitionId);
  if (b.expectedDate) row.expectedDate = date(b.expectedDate);
  const result = old
    ? await s.set("orders", old.id, row)
    : await s.add("orders", row);
  await invalidate(s, "ORDER", result.id);
  await s.audit("ORDER_SAVED", result.id);
  return result;
}
export async function orderAction(s, id, action, b) {
  const r = await s.get("orders", id);
  if (
    action === "convert" &&
    (await s.all("fulfillments", { orderId: r.id })).length
  )
    fail("Continue the partial fulfillment workflow", 409);
  if (action === "confirm") {
    if (r.status === "CONFIRMED") return r;
    if (r.status !== "DRAFT") fail("Only a draft can be confirmed", 409);
    if (
      r.procurementSource?.awardId &&
      (await s.get("procurementAwards", r.procurementSource.awardId)).status !==
        "APPROVED"
    )
      fail("Independent purchase award approval is required", 409);
    await approved(s, "ORDER", r);
    if (r.kind === "PURCHASE") {
      const limit = (await controls(s)).poApprovalLimitMinor;
      if (limit != null && r.totalMinor > limit && s.authUser && s.authUser.role !== "ADMIN")
        fail(`Purchase orders above ${(limit / 100).toLocaleString()} need director (administrator) approval`, 403);
    }
    return s.set("orders", r.id, { status: "CONFIRMED", confirmedBy: s.userId });
  }
  if (action === "short-close") {
    if (!["CONFIRMED", "PARTIAL"].includes(r.status) || r.kind !== "PURCHASE")
      fail("Only a confirmed or partly received purchase order can be short-closed", 409);
    text(b.reason, "Short-close reason", 500);
    await s.audit("PURCHASE_ORDER_SHORT_CLOSED", r.id, { reason: b.reason });
    return s.set("orders", r.id, { status: "SHORT_CLOSED", shortCloseReason: b.reason, shortClosedDate: b.date || today() });
  }
  if (action === "cancel") {
    if (!["DRAFT", "CONFIRMED"].includes(r.status))
      fail("Order is already converted", 409);
    await invalidate(s, "ORDER", r.id);
    return s.set("orders", r.id, { status: "CANCELLED" });
  }
  if (action === "invoice") {
    // Sales order → AR invoice, for all or part of the quantity still to invoice.
    if (r.kind !== "SALES") fail("Only sales orders are invoiced; convert a quote to an order first", 409);
    if (r.status === "DRAFT") {
      await approved(s, "ORDER", r);
      await s.set("orders", r.id, { status: "CONFIRMED", confirmedBy: s.userId });
    } else if (!["CONFIRMED", "PARTIALLY_INVOICED", "PARTIAL", "FULFILLED"].includes(r.status))
      fail("This order cannot be invoiced in its current status", 409);
    const party = await active(s, "customers", r.partyId);
    const when = date(b.date || today());
    const wanted = Array.isArray(b.lines) && b.lines.length ? b.lines : r.lines.map((l, i) => ({ lineIndex: i, quantity: String((l.quantity4 - (l.invoicedQuantity4 || 0)) / 10000) }));
    const raw = [], map = [];
    for (const w of wanted) {
      const i = Number(w.lineIndex), l = r.lines[i];
      if (!l) fail("Unknown order line");
      const q = scaled(String(w.quantity || 0));
      if (!q) continue;
      if (q < 0 || q > l.quantity4 - (l.invoicedQuantity4 || 0)) fail(`Line ${i + 1}: quantity exceeds what is left to invoice`);
      raw.push({ itemId: l.itemId, description: l.description, quantity: String(q / 10000), unitPriceMinor: l.unitPriceMinor, discountBasisPoints: l.discountBasisPoints || 0, taxRateId: l.taxRateId, accountId: l.accountId, costCenterId: l.costCenterId });
      map.push({ i, q });
    }
    if (!raw.length) fail("Nothing left to invoice on this order", 409);
    const inv = await document(s, {
      kind: "AR_INVOICE", docType: "INVOICE", partyId: r.partyId, currencyCode: r.currencyCode, date: when,
      dueDate: b.dueDate ? date(b.dueDate) : new Date(Date.parse(when) + (party.termsDays || 0) * 86400000).toISOString().slice(0, 10),
      warehouseId: b.warehouseId || r.warehouseId || (await s.all("warehouses")).find((w) => w.isActive !== false)?.id,
      externalRef: r.externalRef || r.number || "", notes: r.notes || "", number: b.number, lines: raw, jobId: r.jobId || undefined,
    }, null);
    await s.set("documents", inv.id, { orderId: r.id, orderNumber: r.number || null, lines: inv.lines.map((l, k) => ({ ...l, orderLineIndex: map[k].i })) });
    const lines = r.lines.map((l, i) => ({ ...l, invoicedQuantity4: (l.invoicedQuantity4 || 0) + map.filter((m) => m.i === i).reduce((n, m) => n + m.q, 0) }));
    const done = lines.every((l) => l.invoicedQuantity4 >= l.quantity4);
    await s.set("orders", r.id, { lines, status: done ? "INVOICED" : "PARTIALLY_INVOICED", invoiceIds: [...(r.invoiceIds || []), inv.id] });
    await s.audit("ORDER_INVOICED", r.id, { invoiceId: inv.id });
    return b.post ? postDocument(s, inv.id) : s.get("documents", inv.id);
  }
  if (action === "convert") {
    if (r.status === "CONVERTED")
      return s.get(r.kind === "QUOTE" ? "orders" : "documents", r.convertedId);
    if (r.status !== "CONFIRMED")
      fail("Confirm and approve the order first", 409);
    const result =
      r.kind === "QUOTE"
        ? await order(s, { ...r, kind: "SALES" }, null)
        : await document(
            s,
            {
              ...r,
              kind: r.kind === "PURCHASE" ? "AP_BILL" : "AR_INVOICE",
              date: date(b.date),
              dueDate: date(b.dueDate),
              warehouseId: b.warehouseId,
              externalRef: b.externalRef,
              lines: r.lines,
            },
            null,
          );
    await s.set("orders", id, { status: "CONVERTED", convertedId: result.id });
    await s.audit("ORDER_CONVERTED", id);
    return result;
  }
  fail("Unknown order action", 404);
}
export async function journalDraft(s, b) {
  date(b.date);
  if (!Array.isArray(b.lines) || b.lines.length < 2)
    fail("At least two lines required");
  const protectedIds = new Set([
    ...(await s.all("accounts"))
      .filter((a) => ["1100", "1200", "2000"].includes(a.code))
      .map((a) => a.id),
    ...(await Promise.all(["1100", "1200", "2000"].map((k) => amap.find(s, k)))).filter(Boolean).map((a) => a.id),
    ...(await s.all("customers")).map((p) => p.controlAccountId),
    ...(await s.all("suppliers")).map((p) => p.controlAccountId),
    ...(await s.all("items"))
      .filter((i) => i.itemType === "STOCK")
      .map((i) => i.inventoryAccountId),
  ]);
  let dr = 0,
    cr = 0;
  for (const l of b.lines) {
    await account(s, l.accountId);
    if (protectedIds.has(Number(l.accountId)))
      fail(
        "Use the subledger workflow for AR, AP and inventory control accounts",
      );
    const d = num(l.debitMinor || 0),
      c = num(l.creditMinor || 0);
    if (d > 0 === c > 0) fail("Each line requires a debit or credit");
    dr += d;
    cr += c;
  }
  if (dr !== cr) fail("Journal is not balanced");
  const headerJob = await projects.jobRef(s, b.jobId);
  const plTypes = new Map((await s.all("accounts")).map((a) => [a.id, a.accountType]));
  for (const l of b.lines) if (l.jobId) await projects.jobRef(s, l.jobId);
  const saved=await s.add("expenses", {
    entityType: "JOURNAL",
    date: b.date,
    memo: text(b.memo, "Memo", 1000),
    jobId: headerJob,
    lines: b.lines.map((l) => { const pl = ["INCOME", "EXPENSE"].includes(plTypes.get(Number(l.accountId))); const job = l.jobId || (pl ? headerJob : null); return { ...l, ...(job ? { jobId: Number(job) } : {}) }; }),
    status: "DRAFT",
    editors: [s.userId],
  });
  const refs=await bankReference.journalReferences(s,b.date,b.lines,"MANUAL_JOURNAL",saved.id);
  if(refs.length)await s.set('expenses',saved.id,{...bankReference.referenceFields(refs[0]),bankReferenceIds:refs.map(r=>r.id)});
  return s.get('expenses',saved.id);
}
export async function postJournalDraft(s, id) {
  const r = await s.get("expenses", id);
  if (r.status === "POSTED") return r;
  if (r.status !== "DRAFT") fail("Journal is not a draft");
  await approved(s, "JOURNAL", r);
  const j = await journal(s, r.date, r.memo, r.lines, "MANUAL_JOURNAL", r.id);
  return s.set("expenses", r.id, { status: "POSTED", journalId: j.id });
}
export async function bankDraft(s, b) {
  date(b.date);
  const mode = b.mode;
  if (!["DEPOSIT", "WITHDRAWAL", "TRANSFER"].includes(mode))
    fail("Choose deposit, withdrawal or transfer");
  const amountMinor = num(b.amountMinor, "Amount", 1);
  const bank = await active(s, "bankAccounts", b.bankAccountId);
  let target;
  if (mode === "TRANSFER") {
    const other = await active(s, "bankAccounts", b.toBankAccountId);
    if (other.id === bank.id) fail("Select different banks");
    target = other.glAccountId;
  } else {
    target = positive(b.offsetAccountId);
    const a = await account(s, target);
    if (!["EXPENSE", "INCOME", "EQUITY"].includes(a.accountType))
      fail(
        "Use settlements for AR/AP; choose an expense, income or equity offset here",
      );
  }
  const saved=await s.add("expenses", {
    entityType: "BANK",
    date: b.date,
    bankAccountId: bank.id,
    mode,
    amountMinor,
    memo: text(b.memo, "Memo", 500),
    lines: [
      {
        accountId: bank.glAccountId,
        [mode === "DEPOSIT" ? "debitMinor" : "creditMinor"]: amountMinor,
      },
      {
        accountId: target,
        [mode === "DEPOSIT" ? "creditMinor" : "debitMinor"]: amountMinor,
        ...(b.jobId && mode !== "TRANSFER" ? { jobId: await projects.jobRef(s, b.jobId), costCategory: b.costCategory || null } : {}),
      },
    ],
    jobId: mode !== "TRANSFER" && b.jobId ? Number(b.jobId) : null,
    status: "DRAFT",
    editors: [s.userId],
  });
  const sourceRate=await rate(s,bank.currencyCode,b.date);const sourceBase=convert(amountMinor,sourceRate.rate8);let postingLines=saved.lines.map(l=>({...l,...(l.debitMinor?{debitMinor:sourceBase}:{creditMinor:sourceBase})}));const bankAmounts={[bank.id]:amountMinor};
  if(mode==='TRANSFER'){const other=await s.get('bankAccounts',b.toBankAccountId);const sameCurrency=(other.currencyCode||sourceRate.currencyCode)===(bank.currencyCode||sourceRate.currencyCode);const targetNative=sameCurrency?amountMinor:num(b.toAmountMinor,'Destination currency amount',1);const otherRate=await rate(s,other.currencyCode,b.date);const targetBase=convert(targetNative,otherRate.rate8);postingLines[1]={accountId:other.glAccountId,debitMinor:targetBase};bankAmounts[other.id]=targetNative;if(targetBase!==sourceBase){const gain=targetBase>sourceBase;const fx=await account(s,b.fxAccountId||bank.fxAccountId,gain?'INCOME':'EXPENSE');postingLines.push({accountId:fx.id,...(gain?{creditMinor:targetBase-sourceBase}:{debitMinor:sourceBase-targetBase})});}}
  await s.set('expenses',saved.id,{lines:postingLines,bankAmounts});
  const refs=await bankReference.journalReferences(s,b.date,postingLines,"BANK_TRANSACTION",saved.id);
  if(refs.length)await s.set('expenses',saved.id,{...bankReference.referenceFields(refs[0]),bankReferenceIds:refs.map(r=>r.id)});
  return s.get('expenses',saved.id);
}
export async function bankPost(s, id) {
  const r = await s.get("expenses", id);
  if (r.entityType !== "BANK") fail("Not a bank draft");
  if (r.status === "POSTED") return r;
  await approved(s, "BANK", r);
  const j = await journal(s, r.date, r.memo, r.lines, "BANK_TRANSACTION", r.id);
  return s.set("expenses", r.id, { status: "POSTED", journalId: j.id });
}
export async function bankLine(s, b) {
  const bank = await active(s, "bankAccounts", b.bankAccountId);
  date(b.date);
  if (
    (
      await s.all("bankReconciliations", {
        bankAccountId: bank.id,
        status: "COMPLETED",
      })
    ).some((r) => b.date <= r.date)
  )
    fail("This statement period is reconciled", 409);
  const debitMinor = num(b.debitMinor || 0),
    creditMinor = num(b.creditMinor || 0);
  if (debitMinor > 0 === creditMinor > 0)
    fail("Statement line requires either debit or credit");
  const description = text(b.description, "Description", 500),
    reference = String(b.reference || "").trim();
  const fingerprint = hash({
    bankAccountId: bank.id,
    date: b.date,
    description,
    reference,
    debitMinor,
    creditMinor,
  });
  if ((await s.all("bankLines", { fingerprint })).length)
    fail("Duplicate bank statement line", 409);
  return s.add("bankLines", {
    fingerprint,
    bankAccountId: bank.id,
    date: b.date,
    description,
    reference,
    debitMinor,
    creditMinor,
    status: "UNMATCHED",
  });
}
export async function matchBank(s, id, b) {
  const line = await s.get("bankLines", id),
    bank = await s.get("bankAccounts", line.bankAccountId);
  if (line.status !== "UNMATCHED")
    fail("Statement line is already matched", 409);
  const j = await s.get("journals", b.journalId),
    index = num(b.lineIndex, "Line index"),
    jl = j.lines[index];
  if (
    !jl ||
    jl.accountId !== bank.glAccountId ||
    jl.debitMinor !== line.creditMinor ||
    jl.creditMinor !== line.debitMinor
  )
    fail("Statement amount/direction must equal the selected bank ledger line");
  if ((await s.all("bankLines", { journalId: j.id, lineIndex: index })).length)
    fail("Ledger line already matched", 409);
  await s.audit("BANK_LINE_MATCHED", line.id);
  return s.set("bankLines", id, {
    status: "MATCHED",
    journalId: j.id,
    lineIndex: index,
  });
}
export async function reconciliation(s, b) {
  const bank = await active(s, "bankAccounts", b.bankAccountId);
  date(b.date);
  const lines = await s.all("bankLines", { bankAccountId: bank.id });
  if (lines.some((l) => l.date <= b.date && l.status !== "MATCHED"))
    fail("Match all statement lines through the reconciliation date");
  const journals = await s.all("journals");
  let balance = 0;
  for (const j of journals.filter((j) => j.entryDate <= b.date))
    for (const l of j.lines)
      if (l.accountId === bank.glAccountId)
        balance += l.debitMinor - l.creditMinor;
  const closing = num(b.closingBalanceMinor, "Closing balance", -9000000000000);
  if (balance !== closing)
    fail(
      `Statement closing balance differs from ledger by ${closing - balance} minor units`,
    );
  const r = await s.add("bankReconciliations", {
    bankAccountId: bank.id,
    date: b.date,
    closingBalanceMinor: closing,
    ledgerBalanceMinor: balance,
    status: "DRAFT",
    editors: [s.userId],
  });
  return r;
}
export async function approvalRequest(s, b) {
  const type = text(b.entityType, "Entity type"),
    table = {
      DOCUMENT: "documents",
      ORDER: "orders",
      JOURNAL: "expenses",
      BANK: "expenses",
      RECONCILIATION: "bankReconciliations",
    }[type];
  if (!table) fail("Unsupported approval type");
  const record = await s.get(table, b.entityId);
  if (record.status !== "DRAFT") fail("Only drafts require approval");
  const policy = (
    await s.all("approvalPolicies", { entityType: type, isActive: true })
  )[0];
  if (!policy) fail("Configure an approval policy first");
  if (
    policy.approverIds.some(
      (id) =>
        id === s.userId || (record.editors || [record.createdBy]).includes(id),
    )
  )
    fail("Requester, creator and editors cannot approve the same record");
  const existing = (
    await s.all("approvals", {
      entityType: type,
      entityId: record.id,
      entityVersion: record.version,
      status: { $in: ["PENDING", "APPROVED"] },
    })
  )[0];
  if (existing) return existing;
  return s.add("approvals", {
    entityType: type,
    entityId: record.id,
    entityVersion: record.version,
    approverIds: policy.approverIds,
    nextStep: 0,
    decisions: [],
    status: "PENDING",
    recordTable: table,
  });
}
export async function decideApproval(s, id, b) {
  const a = await s.get("approvals", id);
  if (a.status !== "PENDING") fail("Approval is not pending", 409);
  if (a.approverIds[a.nextStep] !== s.userId || a.createdBy === s.userId)
    fail("Only the assigned independent approver may decide", 403);
  const record = await s.get(a.recordTable, a.entityId);
  if (record.version !== a.entityVersion || record.status !== "DRAFT")
    fail("Record changed; request approval again", 409);
  const reject = b.decision === "REJECT";
  if (!["APPROVE", "REJECT"].includes(b.decision))
    fail("Choose approve or reject");
  const decisions = [
    ...a.decisions,
    {
      userId: s.userId,
      decision: b.decision,
      reason: text(b.reason, "Reason", 1000),
      date: new Date().toISOString(),
    },
  ];
  return s.set("approvals", id, {
    decisions,
    nextStep: a.nextStep + 1,
    status: reject
      ? "REJECTED"
      : a.nextStep + 1 === a.approverIds.length
        ? "APPROVED"
        : "PENDING",
  });
}
export async function asset(s, b) {
  const category = await s.get("assetCategories", b.categoryId);
  date(b.date);
  const costMinor = num(b.costMinor, "Cost", 1),
    salvageMinor = num(b.salvageMinor || 0);
  if (salvageMinor >= costMinor) fail("Salvage must be below cost");
  if (
    b.depreciationMethod &&
    !["STRAIGHT_LINE", "REDUCING_BALANCE"].includes(b.depreciationMethod)
  )
    fail("Invalid depreciation method");
  if (
    b.depreciationMethod === "REDUCING_BALANCE" &&
    num(b.depreciationRateBasisPoints, "Annual rate", 1) > 10000
  )
    fail("Annual depreciation rate cannot exceed 100 percent");
  const months = num(b.usefulLifeMonths, "Useful life", 1);
  if (months > 1200) fail("Useful life exceeds 100 years");
  return s.add("assets", {
    code: text(b.code, "Code"),
    name: text(b.name, "Name"),
    categoryId: category.id,
    date: b.date,
    costMinor,
    salvageMinor,
    usefulLifeMonths: months,
    depreciationMethod: b.depreciationMethod || "STRAIGHT_LINE",
    depreciationRateBasisPoints:
      b.depreciationMethod === "REDUCING_BALANCE"
        ? num(b.depreciationRateBasisPoints, "Annual rate", 1)
        : 0,
    accumulatedMinor: 0,
    depreciationMonths: [],
    status: "DRAFT",
    existingJournalId: b.existingJournalId
      ? positive(b.existingJournalId)
      : null,
    offsetAccountId: positive(b.offsetAccountId),
  });
}
export async function assetAction(s, id, action, b) {
  const a = await s.get("assets", id),
    cat = await s.get("assetCategories", a.categoryId);
  if (action === "capitalize") {
    if (a.status === "ACTIVE") return a;
    if (a.status !== "DRAFT") fail("Asset is not a draft");
    if (a.existingJournalId) {
      const existing = await s.get("journals", a.existingJournalId);
      if (existing.entryDate > a.date)
        fail("Acquisition journal cannot follow acquisition date");
      const allocated = (
          await s.all("assets", { existingJournalId: existing.id })
        )
          .filter((x) => x.id !== a.id && x.status !== "DRAFT")
          .reduce((n, x) => n + x.costMinor, 0),
        value = existing.lines
          .filter((l) => l.accountId === cat.assetAccountId)
          .reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
      if (value < allocated + a.costMinor)
        fail("Acquisition journal has insufficient unallocated asset value");
      await s.audit("ASSET_LINKED_TO_EXISTING_JOURNAL", id);
      return s.set("assets", id, { status: "ACTIVE", journalId: existing.id });
    }
    const offset = await account(s, a.offsetAccountId);
    if (!["ASSET", "LIABILITY", "EQUITY"].includes(offset.accountType))
      fail("Choose a balance sheet offset");
    const j = await journal(
      s,
      a.date,
      `Capitalize ${a.code}`,
      [
        { accountId: cat.assetAccountId, debitMinor: a.costMinor },
        { accountId: offset.id, creditMinor: a.costMinor },
      ],
      "ASSET_CAPITALIZATION",
      a.id,
    );
    return s.set("assets", id, { status: "ACTIVE", journalId: j.id });
  }
  if (action === "depreciate") {
    date(b.date);
    if (a.status !== "ACTIVE" || b.date < a.date)
      fail("Asset must be active and acquired before the depreciation date");
    const month = b.date.slice(0, 7);
    if (a.depreciationMonths.some((m) => m > month))
      fail("Depreciation must be chronological");
    if (a.depreciationMonths.includes(month))
      fail("Depreciation already recorded for this month", 409);
    const acquired = new Date(a.date + "T00:00:00Z"),
      at = new Date(b.date + "T00:00:00Z");
    const months = Math.min(
      a.usefulLifeMonths,
      (at.getUTCFullYear() - acquired.getUTCFullYear()) * 12 +
        at.getUTCMonth() -
        acquired.getUTCMonth() +
        1,
    );
    let target;
    if (a.depreciationMethod === "REDUCING_BALANCE") {
      let book = a.costMinor;
      for (let i = 0; i < months; i++)
        book = Math.max(
          a.salvageMinor,
          book -
            round(BigInt(book) * BigInt(a.depreciationRateBasisPoints), 120000),
        );
      target =
        months === a.usefulLifeMonths
          ? a.costMinor - a.salvageMinor
          : a.costMinor - book;
    } else
      target =
        months === a.usefulLifeMonths
          ? a.costMinor - a.salvageMinor
          : round(
              BigInt(a.costMinor - a.salvageMinor) * BigInt(months),
              a.usefulLifeMonths,
            );
    const value = Math.max(0, target - a.accumulatedMinor);
    if (value <= 0) fail("No depreciation is due for this date");
    const j = await journal(
      s,
      b.date,
      `Depreciation ${a.code} ${month}`,
      [
        { accountId: cat.expenseAccountId, debitMinor: value },
        { accountId: cat.accumulatedAccountId, creditMinor: value },
      ],
      "DEPRECIATION",
      a.id,
    );
    return s.set("assets", id, {
      accumulatedMinor: a.accumulatedMinor + value,
      depreciationMonths: [...a.depreciationMonths, month],
      lastDepreciationJournalId: j.id,
    });
  }
  fail("Unknown asset action", 404);
}
export async function pos(s, b) {
  const customer = await active(s, "customers", b.partyId);
  const d = await document(
    s,
    { ...b, kind: "AR_INVOICE", docType: "CASH_SALE", dueDate: b.date },
    null,
  );
  const posted = await postDocument(s, d.id);
  const receipt = await settlement(s, {
    kind: "AR_RECEIPT",
    partyId: customer.id,
    date: b.date,
    cashAccountId: b.cashAccountId,
    paymentMethod: b.paymentMethod, bankRef: b.bankRef, reference: b.reference,
    allocations: [{ documentId: posted.id, amountMinor: posted.totalMinor }],
  });
  await s.set("documents", posted.id, { receiptId: receipt.id });
  await s.add("posSales", {
    kind: "AR_POS",
    sessionId: null,
    documentId: posted.id,
    partyId: posted.partyId,
    date: b.date,
    totalMinor: posted.totalMinor,
    status: "POSTED",
    tenders: [
      {
        cashAccountId: Number(b.cashAccountId),
        amountMinor: posted.totalMinor,
      },
    ],
    receiptIds: [receipt.id],
  });
  return { invoice: await s.get("documents", posted.id), receipt };
}
export async function report(s, kind, asOf = today()) {
  date(asOf);
  const journals = (await s.all("journals")).filter((j) => j.entryDate <= asOf),
    accounts = await s.all("accounts");
  const balances = new Map(
    accounts.map((a) => [
      a.id,
      { ...a, debitMinor: 0, creditMinor: 0, balanceMinor: 0 },
    ]),
  );
  for (const j of journals)
    for (const l of j.lines) {
      const a = balances.get(l.accountId);
      if (!a) fail("Ledger references a missing account", 409);
      a.debitMinor += l.debitMinor;
      a.creditMinor += l.creditMinor;
      a.balanceMinor = a.debitMinor - a.creditMinor;
    }
  const rows = [...balances.values()].sort((a, b) =>
    a.code.localeCompare(b.code),
  );
  const debit = rows.reduce((n, a) => n + a.debitMinor, 0),
    credit = rows.reduce((n, a) => n + a.creditMinor, 0);
  const income = rows
      .filter((a) => a.accountType === "INCOME")
      .reduce((n, a) => n - a.balanceMinor, 0),
    expense = rows
      .filter((a) => a.accountType === "EXPENSE")
      .reduce((n, a) => n + a.balanceMinor, 0),
    profit = income - expense;
  if (kind === "trial-balance")
    return {
      rows,
      debitMinor: debit,
      creditMinor: credit,
      balanced: debit === credit,
    };
  if (kind === "profit-loss")
    return {
      rows: rows.filter((a) => ["INCOME", "EXPENSE"].includes(a.accountType)),
      incomeMinor: income,
      expenseMinor: expense,
      profitMinor: profit,
    };
  if (kind === "balance-sheet") {
    const assets = rows
        .filter((a) => a.accountType === "ASSET")
        .reduce((n, a) => n + a.balanceMinor, 0),
      liabilities = rows
        .filter((a) => a.accountType === "LIABILITY")
        .reduce((n, a) => n - a.balanceMinor, 0),
      equity = rows
        .filter((a) => a.accountType === "EQUITY")
        .reduce((n, a) => n - a.balanceMinor, 0);
    return {
      rows: rows.filter((a) => !["INCOME", "EXPENSE"].includes(a.accountType)),
      assetsMinor: assets,
      liabilitiesMinor: liabilities,
      equityMinor: equity,
      profitMinor: profit,
      balanced: assets === liabilities + equity + profit,
    };
  }
  if (kind === "general-ledger")
    return {
      rows: journals.flatMap((j) =>
        j.lines.map((l) => ({
          ...l,
          date: j.entryDate,
          entryId: j.id,
          memo: j.memo,
          code: balances.get(l.accountId).code,
          name: balances.get(l.accountId).name,
        })),
      ),
    };
  if (kind === "cash-flow") {
    const cashIds = accounts.filter((a) => a.isCashAccount).map((a) => a.id);
    return {
      rows: journals.flatMap((j) =>
        j.lines
          .filter((l) => cashIds.includes(l.accountId))
          .map((l) => ({
            date: j.entryDate,
            memo: j.memo,
            accountId: l.accountId,
            inflowMinor: l.debitMinor,
            outflowMinor: l.creditMinor,
          })),
      ),
    };
  }
  if (kind === "ar-statement" || kind === "ap-statement") {
    const ar = kind === "ar-statement",
      docs = (
        await s.all("documents", { kind: ar ? "AR_INVOICE" : "AP_BILL" })
      ).filter((d) => d.journalId && d.date <= asOf),
      payments = (
        await s.all("settlements", { kind: ar ? "AR_RECEIPT" : "AP_PAYMENT" })
      ).filter((p) => p.date <= asOf);
    const rows = [];
    for (const doc of docs) {
      rows.push({
        partyId: doc.partyId,
        date: doc.date,
        number: doc.number,
        type: "DOCUMENT",
        debitMinor: doc.totalMinor,
        creditMinor: 0,
      });
      if (doc.status === "REVERSED" && doc.reversalDate <= asOf)
        rows.push({
          partyId: doc.partyId,
          date: doc.reversalDate,
          number: doc.number,
          type: "DOCUMENT_REVERSAL",
          debitMinor: 0,
          creditMinor: doc.totalMinor,
        });
    }
    for (const p of payments) {
      rows.push({
        partyId: p.partyId,
        date: p.date,
        number: p.number,
        type: "PAYMENT",
        debitMinor: 0,
        creditMinor: p.totalMinor,
      });
      if (p.status === "REVERSED" && p.reversalDate <= asOf)
        rows.push({
          partyId: p.partyId,
          date: p.reversalDate,
          number: p.number,
          type: "PAYMENT_REVERSAL",
          debitMinor: p.totalMinor,
          creditMinor: 0,
        });
    }
    return {
      rows: rows.sort(
        (a, b) => a.partyId - b.partyId || a.date.localeCompare(b.date),
      ),
    };
  }
  if (kind === "ar-aging" || kind === "ap-aging") {
    const ar = kind === "ar-aging";
    const docs = (
      await s.all("documents", { kind: ar ? "AR_INVOICE" : "AP_BILL" })
    ).filter((d) => d.date <= asOf && d.journalId);
    const settlements = (await s.all("settlements")).filter(
      (r) =>
        r.date <= asOf && !(r.status === "REVERSED" && r.reversalDate <= asOf),
    );
    const revaluationRows = (await s.all("revaluations")).filter(
      (r) => r.date <= asOf,
    );
    const awaitCredits = (await s.all("credits")).filter((x) => x.date <= asOf);
    const awaitApplications = [
      ...(await s.all("advanceUses")),
      ...(await s.all("creditUses")),
    ]
      .filter((x) => x.kind === "APPLY" || x.kind === "APPLICATION")
      .filter((x) => x.date <= asOf);
    return {
      rows: docs
        .filter((d) => !(d.status === "REVERSED" && d.reversalDate <= asOf))
        .map((d) => {
          let paid = 0;
          for (const r of settlements)
            for (const a of r.allocations)
              if (a.documentId === d.id) paid += a.amountMinor;
          const credits = (awaitCredits || [])
            .filter((c) => c.documentId === d.id)
            .reduce((n, c) => n + c.appliedMinor, 0);
          const applications = (awaitApplications || [])
            .filter((x) => x.documentId === d.id)
            .reduce((n, x) => n + x.amountMinor, 0);
          const revalued = (revaluationRows || [])
            .flatMap((r) => r.lines)
            .filter((l) => l.documentId === d.id)
            .reduce((n, l) => n + l.differenceMinor, 0);
          const outstandingMinor =
            d.totalMinor - paid - credits - applications + revalued;
          const days = Math.max(
            0,
            Math.floor((Date.parse(asOf) - Date.parse(d.dueDate)) / 86400000),
          );
          return {
            number: d.number,
            partyId: d.partyId,
            date: d.date,
            dueDate: d.dueDate,
            outstandingMinor,
            overdueDays: days,
            bucket:
              days === 0
                ? "Current"
                : days <= 30
                  ? "1–30"
                  : days <= 60
                    ? "31–60"
                    : days <= 90
                      ? "61–90"
                      : "90+",
          };
        })
        .filter((d) => d.outstandingMinor > 0)
        .concat(
          await Promise.all(
            awaitCredits
              .filter((c) => c.kind === (ar ? "AR_CREDIT" : "AP_CREDIT"))
              .map(async (c) => {
                const uses = (await s.all("creditUses", { creditId: c.id }))
                  .filter((x) => x.date <= asOf)
                  .reduce((n, x) => n + x.amountMinor, 0);
                return {
                  number: c.number,
                  partyId: c.partyId,
                  date: c.date,
                  dueDate: c.date,
                  outstandingMinor: -(
                    c.totalMinor -
                    (c.allocatedOriginalMinor ?? c.appliedMinor) -
                    uses
                  ),
                  overdueDays: 0,
                  bucket: "Credit",
                };
              }),
          ),
        )
        .filter((d) => d.outstandingMinor !== 0),
    };
  }
  if (kind === "stock-valuation") {
    const moves = (await s.all("stockMoves")).filter((m) => m.date <= asOf),
      items = await s.all("items");
    const map = new Map();
    for (const m of moves) {
      const k = `${m.itemId}:${m.warehouseId}`;
      const r = map.get(k) || {
        itemId: m.itemId,
        code: items.find((i) => i.id === m.itemId)?.code,
        warehouseId: m.warehouseId,
        quantity4: 0,
        valueMinor: 0,
      };
      r.quantity4 += m.quantity4;
      r.valueMinor += m.valueMinor;
      map.set(k, r);
    }
    return {
      rows: [...map.values()].map((r) => ({
        ...r,
        quantity: r.quantity4 / 10000,
      })),
    };
  }
  if (kind === "tax") {
    const docs = (await s.all("documents")).filter(
        (d) => d.journalId && d.date <= asOf,
      ),
      result = [];
    for (const d of docs)
      for (const l of d.lines)
        if (l.taxMinor)
          result.push({
            date: d.date,
            number: d.number,
            kind: d.kind,
            netMinor: l.netMinor,
            outputTaxMinor: d.kind === "AR_INVOICE" ? l.taxMinor : 0,
            inputTaxMinor: d.kind === "AP_BILL" ? l.taxMinor : 0,
          });
    for (const d of docs.filter(
      (d) => d.status === "REVERSED" && d.reversalDate <= asOf,
    ))
      for (const l of d.lines)
        if (l.taxMinor)
          result.push({
            date: d.reversalDate,
            number: d.number,
            kind: "REVERSAL",
            netMinor: -l.netMinor,
            outputTaxMinor: d.kind === "AR_INVOICE" ? -l.taxMinor : 0,
            inputTaxMinor: d.kind === "AP_BILL" ? -l.taxMinor : 0,
          });
    for (const c of (await s.all("credits")).filter((c) => c.date <= asOf))
      for (const l of c.lines)
        if (l.taxMinor)
          result.push({
            date: c.date,
            number: c.number,
            kind: c.kind,
            netMinor: -l.netMinor,
            outputTaxMinor: c.kind === "AR_CREDIT" ? -l.taxMinor : 0,
            inputTaxMinor: c.kind === "AP_CREDIT" ? -l.taxMinor : 0,
          });
    return {
      rows: result,
      payableMinor: result.reduce(
        (n, l) => n + l.outputTaxMinor - l.inputTaxMinor,
        0,
      ),
    };
  }
  if (kind === "reconciliation") {
    const result = [];
    for (const [partyKind, documentKind, sign] of [
      ["customers", "AR_INVOICE", 1],
      ["suppliers", "AP_BILL", -1],
    ]) {
      const ds = (
        await report(
          s,
          partyKind === "customers" ? "ar-aging" : "ap-aging",
          asOf,
        )
      ).rows;
      const parties = await s.all(partyKind);
      for (const id of new Set(parties.map((p) => p.controlAccountId))) {
        const sub = ds
          .filter((d) =>
            parties.some(
              (p) => p.id === d.partyId && p.controlAccountId === id,
            ),
          )
          .reduce((n, d) => n + d.outstandingMinor, 0);
        const gl = sign * (balances.get(id)?.balanceMinor || 0);
        result.push({
          type: partyKind,
          accountId: id,
          subledgerMinor: sub,
          glMinor: gl,
          differenceMinor: sub - gl,
        });
      }
    }
    return { rows: result };
  }
  fail("Unknown report", 404);
}
