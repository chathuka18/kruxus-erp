import { nextNumber } from "./enhancements.js";
import * as bankReference from "./bank-reference.js";
import { fail } from "./db.js";
import { rate, convert } from "./currency.js";
import { track } from "./tracking.js";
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
  units: {
    module: "INVENTORY",
    fields: ["code", "name", "dimension", "isActive"],
  },
  subaccounts: { module: "ACCOUNTING", fields: ["code", "name", "isActive"] },
  memos: { module: "TRADE" },
  accounts: {
    module: "ACCOUNTING",
    fields: [
      "code",
      "name",
      "accountType",
      "normalBalance",
      "financialCategory",
      "isCashAccount",
      "isActive",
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
      "termsDays",
      "mandateNumber",
      "bankPayerNames",
      "creditLimitMinor",
      "controlAccountId",
      "isActive",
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
      "termsDays",
      "mandateNumber",
      "bankPayerNames",
      "bankAccountNumber",
      "controlAccountId",
      "isActive",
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
      "subaccountId",
      "salesPriceMinor",
      "inventoryAccountId",
      "cogsAccountId",
      "salesAccountId",
      "expenseAccountId",
      "taxRateId",
      "isActive",
    ],
  },
  warehouses: { module: "INVENTORY", fields: ["code", "name", "isActive"] },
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
    fields: [
      "code",
      "name",
      "accountNumber",
      "glAccountId",
      "isActive",
      "nextChequeNumber",
      "lastChequeNumber",
      "currencyCode",
      "bankName",
      "branch",
      "chargesAccountId",
      "interestAccountId",
      "suspenseAccountId",
      "fxAccountId",
      "clearingAccountId",
      "openingReconciledDate",
      "openingReconciledBalanceMinor",
      "amountToleranceMinor",
      "dateWindowDays",
      "chequeWindowDays",
      "autoConfirmScore",
      "suggestScore",
      "maxGroupItems",
      "columnMapping",
      "referencePatterns",
    ],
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
    ],
  },
  approvalPolicies: {
    module: "CONTROLS",
    fields: ["code", "name", "entityType", "approverIds", "isActive"],
  },
  approvals: { module: "CONTROLS" },
  recurring: { module: "FINANCE" },
  deferrals: { module: "FINANCE" },
  repairs: { module: "REPAIRS" },
  rfqs: { module: "PURCHASES" },
  supplierQuotes: { module: "PURCHASES" },
  audit: { module: "CONTROLS" },
};
export const moduleFor = (kind, body = {}) =>
  TYPES[kind]?.module === "TRADE"
    ? String(body.kind || "").startsWith("AP") || body.kind === "PURCHASE"
      ? "PURCHASES"
      : "SALES"
    : TYPES[kind]?.module;
export async function standard(s, code) {
  const a = (await s.all("accounts", { code }))[0];
  if (!a) fail(`Configure account ${code}`);
  return a.id;
}
export async function account(s, id, type) {
  const a = await s.get("accounts", positive(id));
  if (a.isActive === false || (type && a.accountType !== type))
    fail(`Select an active ${type || "GL"} account`);
  return a;
}
export async function active(s, kind, id) {
  const r = await s.get(kind, positive(id));
  if (r.isActive === false || r.deleted)
    fail("Selected master record is inactive");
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
  const completed = [
    ...(await s.all("bankReconciliations", { status: "COMPLETED" })),
    ...(await s.all("bankReconSessions", { status: "APPROVED" })),
  ];
  for (const reconciliation of completed)
    if (when <= (reconciliation.date || reconciliation.periodTo)) {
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
    if (line.subaccountId) await active(s, "subaccounts", line.subaccountId);
    if (line.costCenterId) await active(s, "costCenters", line.costCenterId);
    if (line.branchId) await active(s, "branches", line.branchId);
    rows.push({
      ...(line.subaccountId ? { subaccountId: Number(line.subaccountId) } : {}),
      ...(line.costCenterId ? { costCenterId: Number(line.costCenterId) } : {}),
      ...(line.branchId ? { branchId: Number(line.branchId) } : {}),
      accountId: Number(line.accountId),
      debitMinor: dr,
      creditMinor: cr,
      description: String(line.description || memo).slice(0, 500),
    });
  }
  if (!lines.some((l) => l.debitMinor || l.creditMinor))
    fail("Journal has no amount");
  if (!Number.isSafeInteger(debit) || debit !== credit)
    fail("Journal debits must equal credits");
  const bankRefs = await bankReference.journalReferences(
    s,
    when,
    rows,
    sourceType,
    sourceId,
  );
  const entry = await s.add("journals", {
    entryDate: when,
    memo: text(memo, "Memo", 1000),
    lines: rows,
    sourceType,
    sourceId,
    status: "POSTED",
    totalMinor: debit,
  });
  for (const ref of bankRefs)
    await s.set("bankReferences", ref.id, {
      journalId: entry.id,
      status: "POSTED",
    });
  s.createdJournalIds = [...(s.createdJournalIds || []), entry.id];
  s.affectedBankIds = [
    ...new Set([
      ...(s.affectedBankIds || []),
      ...bankRefs.map((r) => r.bankAccountId).filter(Boolean),
    ]),
  ];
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
  await active(s, "warehouses", warehouseId);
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
    subaccountId: item.subaccountId || null,
    unitOfMeasure: item.unitOfMeasure,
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
  row.code = text(row.code, "Code", 80);
  row.name = text(row.name || row.code, "Name");
  if (b.isActive !== undefined && typeof b.isActive !== "boolean")
    fail("Active flag must be true or false");
  row.isActive = row.isActive !== false;
  if (old) {
    version(old, b);
    if (old.code !== row.code) fail("Existing master codes are immutable");
  }
  if (kind === "units" && !/^[A-Z][A-Z0-9_-]{0,14}$/.test(row.code))
    fail("Unit code must be uppercase letters/digits (maximum 15)");
  if (kind === "units") {
    row.dimension = text(row.dimension || "QUANTITY", "Dimension", 30);
    if (
      !["QUANTITY", "WEIGHT", "VOLUME", "LENGTH", "PACKAGING"].includes(
        row.dimension,
      )
    )
      fail("Select a valid UOM dimension");
  }
  if (kind === "accounts") {
    if (
      !["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"].includes(
        row.accountType,
      ) ||
      !["DEBIT", "CREDIT"].includes(row.normalBalance)
    )
      fail("Invalid account classification");
    if (row.financialCategory) {
      const allowed =
        row.accountType === "INCOME"
          ? ["REVENUE", "OTHER_INCOME"]
          : row.accountType === "EXPENSE"
            ? ["COST_OF_SALES", "OPERATING_EXPENSE", "OTHER_EXPENSE"]
            : [];
      if (!allowed.includes(row.financialCategory))
        fail("Financial category does not match account type");
    }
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
    for (const [key, max] of [
      ["email", 254],
      ["phone", 50],
      ["address", 2000],
      ["taxNumber", 100],
    ]) {
      if (row[key] != null && typeof row[key] !== "string")
        fail(key + " must be text");
      row[key] = String(row[key] || "").trim();
      if (row[key].length > max) fail(key + " is too long");
    }
    if (row.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email))
      fail("Enter a valid email address");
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
    for (const key of [
      "mandateNumber",
      "bankPayerNames",
      "bankAccountNumber",
    ]) {
      if (row[key] != null && typeof row[key] !== "string")
        fail(key + " must be text");
      row[key] = String(row[key] || "")
        .trim()
        .slice(0, key === "bankPayerNames" ? 2000 : 35);
    }
  }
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
    row.unitOfMeasure = String(row.unitOfMeasure || "UNIT")
      .trim()
      .toUpperCase();
    const builtins = ["UNIT", "KG", "G", "L", "ML", "M", "BOX", "PACK"];
    const configured = (await s.all("units", { code: row.unitOfMeasure }))[0];
    if (
      configured?.isActive === false ||
      (!builtins.includes(row.unitOfMeasure) &&
        !configured &&
        !(
          old &&
          String(old.unitOfMeasure || "UNIT")
            .trim()
            .toUpperCase() === row.unitOfMeasure
        ))
    )
      fail("Select a defined active unit of measure");
    if (
      old &&
      row.unitOfMeasure !==
        String(old.unitOfMeasure || "UNIT")
          .trim()
          .toUpperCase() &&
      (await s.all("stockMoves", { itemId: old.id })).length
    )
      fail("Unit cannot change after stock movements; create a new item");
    if (row.subaccountId)
      row.subaccountId = (await active(s, "subaccounts", row.subaccountId)).id;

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
      row[key] = Number(row[key] || (await standard(s, code)));
      await account(s, row[key], type);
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
    row.currencyCode =
      old?.currencyCode ||
      (await s.collection("companies").findOne({ id: s.companyId }))
        .baseCurrency;
    if (old && String(row.accountNumber || "").startsWith("••••"))
      row.accountNumber = old.accountNumber;
    const controlled = [
      "nextChequeNumber",
      "lastChequeNumber",
      "currencyCode",
      "chargesAccountId",
      "interestAccountId",
      "suspenseAccountId",
      "fxAccountId",
      "clearingAccountId",
      "openingReconciledDate",
      "openingReconciledBalanceMinor",
      "amountToleranceMinor",
      "dateWindowDays",
      "chequeWindowDays",
      "autoConfirmScore",
      "suggestScore",
      "maxGroupItems",
      "columnMapping",
      "referencePatterns",
    ];
    if (controlled.some((k) => b[k] != null))
      fail(
        "Use Bank reconciliation settings for controlled bank configuration",
      );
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
      ![
        "DOCUMENT",
        "ORDER",
        "JOURNAL",
        "BANK",
        "RECONCILIATION",
        "MEMO",
      ].includes(row.entityType)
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
    const subaccountId = raw.subaccountId || item?.subaccountId;
    if (subaccountId) await active(s, "subaccounts", subaccountId);
    if (raw.costCenterId) await active(s, "costCenters", raw.costCenterId);
    if (raw.branchId) await active(s, "branches", raw.branchId);
    out.push({
      ...(subaccountId ? { subaccountId: Number(subaccountId) } : {}),
      unitOfMeasure: item?.unitOfMeasure || "UNIT",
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
  if (old) {
    version(old, b);
    if (old.status !== "DRAFT")
      fail("Only drafts can be edited; use a credit or reversal", 409);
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
    externalRef: String(b.externalRef || "").trim(),
    lines,
    netMinor: lines.reduce((a, l) => a + l.netMinor, 0),
    taxMinor: lines.reduce((a, l) => a + l.taxMinor, 0),
    totalMinor: lines.reduce((a, l) => a + l.totalMinor, 0),
    status: "DRAFT",
    outstandingMinor: 0,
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
      number: await nextNumber(
        s,
        ar ? "AR_INVOICE" : "AP_BILL",
        ar ? "INV" : "BILL",
      ),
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
  if (!(d.memoId && s.postingMemoId === d.memoId))
    await approved(s, "DOCUMENT", d);
  await openPeriod(s, d.date);
  const ar = d.kind === "AR_INVOICE",
    party = await active(s, ar ? "customers" : "suppliers", d.partyId);
  await account(s, party.controlAccountId, ar ? "ASSET" : "LIABILITY");
  if (ar && party.creditLimitMinor != null) {
    const open = await s.all("documents", {
      kind: "AR_INVOICE",
      partyId: party.id,
      status: "POSTED",
    });
    if (
      open.reduce((a, r) => a + r.outstandingMinor, 0) + d.totalMinor >
      party.creditLimitMinor
    )
      fail("Customer credit limit exceeded", 409);
  }
  const entries = [
    {
      accountId: party.controlAccountId,
      [ar ? "debitMinor" : "creditMinor"]: d.totalMinor,
    },
  ];
  const lines = [];
  for (const l of d.lines) {
    entries.push({
      ...(l.subaccountId ? { subaccountId: l.subaccountId } : {}),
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
    if (l.itemId && !d.fulfillmentId) {
      const item = await active(s, "items", l.itemId);
      if (item.itemType === "STOCK") {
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
            {
              accountId: item.cogsAccountId,
              subaccountId: l.subaccountId,
              debitMinor: costMinor,
            },
            {
              accountId: item.inventoryAccountId,
              subaccountId: l.subaccountId,
              creditMinor: costMinor,
            },
          );
      }
    }
    lines.push({ ...l, costMinor });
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
  return s.set("documents", d.id, {
    status: "POSTED",
    journalId: entry.id,
    outstandingMinor: d.totalMinor,
    outstandingCurrencyMinor: d.totalCurrencyMinor || d.totalMinor,
    lines,
  });
}
export async function settlement(s, b) {
  if (!["AR_RECEIPT", "AP_PAYMENT"].includes(b.kind))
    fail("Invalid settlement kind");
  const ar = b.kind === "AR_RECEIPT",
    party = await active(s, ar ? "customers" : "suppliers", b.partyId);
  date(b.date);
  const cash = await account(s, b.cashAccountId, "ASSET");
  if (!cash.isCashAccount) fail("Choose a cash-enabled GL account");
  if (!Array.isArray(b.allocations))
    fail("Enter allocations or an unapplied receipt/payment amount");
  let total = 0;
  const seen = new Set(),
    allocations = [];
  for (const a of b.allocations) {
    const d = await s.get("documents", a.documentId);
    const value = num(a.amountMinor, "Allocation", 1);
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
      fail("Invalid allocation or amount exceeds outstanding balance");
    seen.add(d.id);
    total += value;
    allocations.push({ documentId: d.id, amountMinor: value });
    await s.set("documents", d.id, {
      outstandingMinor: d.outstandingMinor - value,
      outstandingCurrencyMinor:
        (d.outstandingCurrencyMinor ?? d.outstandingMinor) - value,
    });
  }
  const allocated = total;
  total =
    b.amountMinor == null
      ? total
      : num(b.amountMinor, "Receipt/payment total", 1);
  if (total < allocated) fail("Allocated amount exceeds receipt/payment total");
  const unapplied = total - allocated;
  num(total, "Settlement", 1);
  const advanceControl = unapplied
    ? await standard(s, ar ? "2300" : "1500")
    : null;
  const withholding = num(b.withholdingMinor || 0, "Withholding");
  if (withholding >= total || (withholding && withholding >= allocated))
    fail("Withholding must be below the allocated invoice/bill amount");
  if (withholding)
    await account(s, b.withholdingAccountId, ar ? "ASSET" : "LIABILITY");
  const result = await s.add("settlements", {
    withholdingMinor: withholding,
    withholdingAccountId: withholding ? Number(b.withholdingAccountId) : null,
    kind: b.kind,
    partyId: party.id,
    date: b.date,
    cashAccountId: cash.id,
    totalMinor: total,
    allocatedMinor: allocated,
    unappliedMinor: unapplied,
    allocations,
    status: "POSTED",
    reference: String(b.reference || ""),
  });
  const ref = await bankReference.captureReference(s, b, {
    sourceCollection: "settlements",
    sourceId: result.id,
    glAccountId: cash.id,
    amountMinor: total - withholding,
    direction: ar ? "IN" : "OUT",
    partyId: party.id,
    kind: b.kind,
    date: b.date,
  });
  await s.set("settlements", result.id, {
    ...bankReference.referenceFields(ref),
    number: ref.documentNumber,
  });
  const entry = await journal(
    s,
    b.date,
    `${b.kind} #${result.id}`,
    [
      {
        accountId: cash.id,
        [ar ? "debitMinor" : "creditMinor"]: total - withholding,
      },
      ...(withholding
        ? [
            {
              accountId: Number(b.withholdingAccountId),
              [ar ? "debitMinor" : "creditMinor"]: withholding,
            },
          ]
        : []),
      ...(allocated
        ? [
            {
              accountId: party.controlAccountId,
              [ar ? "creditMinor" : "debitMinor"]: allocated,
            },
          ]
        : []),
      ...(unapplied
        ? [
            {
              accountId: advanceControl,
              [ar ? "creditMinor" : "debitMinor"]: unapplied,
            },
          ]
        : []),
    ],
    b.kind,
    result.id,
  );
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
  if (unapplied) {
    const advance = await s.add("advances", {
      kind: ar ? "AR_ADVANCE" : "AP_ADVANCE",
      partyId: party.id,
      date: b.date,
      totalMinor: unapplied,
      availableMinor: unapplied,
      cashAccountId: cash.id,
      controlAccountId: advanceControl,
      status: "POSTED",
      journalId: entry.id,
      settlementId: result.id,
      number: "UNAP-" + ref.documentNumber,
    });
    await s.set("settlements", result.id, { advanceId: advance.id });
  }
  await s.set("bankReferences", ref.id, {
    journalId: entry.id,
    status: "POSTED",
  });
  await s.audit("SETTLEMENT_POSTED", result.id);
  return s.set("settlements", result.id, {
    journalId: entry.id,
    number: ref.documentNumber,
  });
}
export async function reverseSettlement(s, id, b) {
  const r = await s.get("settlements", id);
  if (r.advanceId) {
    const a = await s.get("advances", r.advanceId);
    if (
      a.availableMinor !== a.totalMinor ||
      (await s.all("advanceUses", { advanceId: a.id })).length
    )
      fail(
        "Receipt has subsequent advance applications/refunds; reverse those first",
        409,
      );
    await s.set("advances", a.id, { status: "REVERSED", availableMinor: 0 });
  }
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
  await bankReference.assertJournalMutable(s, r.journalId);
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
  for (const l of d.lines)
    if (l.itemId && (await s.get("items", l.itemId)).itemType === "STOCK") {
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
            subaccountId: item.subaccountId,
            [issue ? "creditMinor" : "debitMinor"]: cost,
          },
          {
            accountId: offset.id,
            subaccountId: item.subaccountId,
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
    editors: [...new Set([...(old?.editors || []), s.userId])],
  };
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
    return s.set("orders", r.id, { status: "CONFIRMED" });
  }
  if (action === "cancel") {
    if (!["DRAFT", "CONFIRMED"].includes(r.status))
      fail("Order is already converted", 409);
    await invalidate(s, "ORDER", r.id);
    return s.set("orders", r.id, { status: "CANCELLED" });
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
  const saved = await s.add("expenses", {
    entityType: "JOURNAL",
    date: b.date,
    memo: text(b.memo, "Memo", 1000),
    lines: b.lines,
    status: "DRAFT",
    editors: [s.userId],
  });
  const refs = await bankReference.journalReferences(
    s,
    b.date,
    b.lines,
    "MANUAL_JOURNAL",
    saved.id,
  );
  if (refs.length)
    await s.set("expenses", saved.id, {
      ...bankReference.referenceFields(refs[0]),
      bankReferenceIds: refs.map((r) => r.id),
    });
  return s.get("expenses", saved.id);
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
  const saved = await s.add("expenses", {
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
      },
    ],
    status: "DRAFT",
    editors: [s.userId],
  });
  const sourceRate = await rate(s, bank.currencyCode, b.date);
  const sourceBase = convert(amountMinor, sourceRate.rate8);
  let postingLines = saved.lines.map((l) => ({
    ...l,
    ...(l.debitMinor
      ? { debitMinor: sourceBase }
      : { creditMinor: sourceBase }),
  }));
  const bankAmounts = { [bank.id]: amountMinor };
  if (mode === "TRANSFER") {
    const other = await s.get("bankAccounts", b.toBankAccountId);
    const sameCurrency =
      (other.currencyCode || sourceRate.currencyCode) ===
      (bank.currencyCode || sourceRate.currencyCode);
    const targetNative = sameCurrency
      ? amountMinor
      : num(b.toAmountMinor, "Destination currency amount", 1);
    const otherRate = await rate(s, other.currencyCode, b.date);
    const targetBase = convert(targetNative, otherRate.rate8);
    postingLines[1] = { accountId: other.glAccountId, debitMinor: targetBase };
    bankAmounts[other.id] = targetNative;
    if (targetBase !== sourceBase) {
      const gain = targetBase > sourceBase;
      const fx = await account(
        s,
        b.fxAccountId || bank.fxAccountId,
        gain ? "INCOME" : "EXPENSE",
      );
      postingLines.push({
        accountId: fx.id,
        ...(gain
          ? { creditMinor: targetBase - sourceBase }
          : { debitMinor: sourceBase - targetBase }),
      });
    }
  }
  await s.set("expenses", saved.id, { lines: postingLines, bankAmounts });
  const refs = await bankReference.journalReferences(
    s,
    b.date,
    postingLines,
    "BANK_TRANSACTION",
    saved.id,
  );
  if (refs.length)
    await s.set("expenses", saved.id, {
      ...bankReference.referenceFields(refs[0]),
      bankReferenceIds: refs.map((r) => r.id),
    });
  return s.get("expenses", saved.id);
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
      MEMO: "memos",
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
    { ...b, kind: "AR_INVOICE", dueDate: b.date },
    null,
  );
  const posted = await postDocument(s, d.id);
  const receipt = await settlement(s, {
    kind: "AR_RECEIPT",
    partyId: customer.id,
    date: b.date,
    cashAccountId: b.cashAccountId,
    allocations: [{ documentId: posted.id, amountMinor: posted.totalMinor }],
  });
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
    accounts = await s.all("accounts"),
    subaccounts = await s.all("subaccounts");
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
          subaccount:
            subaccounts.find((a) => a.id === l.subaccountId)?.code || "",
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
