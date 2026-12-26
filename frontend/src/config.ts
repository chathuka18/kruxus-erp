import { MONTHS } from "./fiscal";
export type Field = {
  key: string;
  title?: string;
  type?: string;
  options?: string[];
  lookup?: string;
  required?: boolean;
  hint?: string;
  valueKey?: string;
  optionsFrom?: string;
  feature?: string;
  labels?: Record<string, string>;
};
const f = (key: string, type = "text", extra: Partial<Field> = {}): Field => ({
  key,
  type,
  ...extra,
});
const codeName = [
  f("code", "text", { required: true }),
  f("name", "text", { required: true }),
];
const acct = (key: string) =>
  f(key, "select", { lookup: "accounts", required: true });
export const schemas: Record<string, Field[]> = {
  accounts: [
    ...codeName,
    f("accountType", "select", {
      options: ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"],
      required: true,
    }),
    f("normalBalance", "select", {
      options: ["DEBIT", "CREDIT"],
      required: true,
    }),
    f("isCashAccount", "checkbox"),
    f("isActive", "checkbox"),
  ],
  customers: [
    ...codeName,
    f("email", "email"),
    f("phone"),
    f("address", "textarea"),
    f("termsDays", "number"),
    f("creditLimitMinor", "money", {
      hint: "Leave blank for no limit; zero blocks credit sales.",
    }),
    acct("controlAccountId"),
    f("isActive", "checkbox"),
  ],
  suppliers: [
    ...codeName,
    f("email", "email"),
    f("phone"),
    f("address", "textarea"),
    f("termsDays", "number"),
    acct("controlAccountId"),
    f("isActive", "checkbox"),
  ],
  items: [
    ...codeName,
    f("itemType", "select", { options: ["STOCK", "SERVICE"], required: true }),
    f("costingMethod", "select", { options: ["WAC", "FIFO"], required: true }),
    f("unitOfMeasure"),
    f("salesPriceMinor", "money"),
    acct("inventoryAccountId"),
    acct("cogsAccountId"),
    acct("salesAccountId"),
    acct("expenseAccountId"),
    f("taxRateId", "select", { lookup: "taxRates" }),
    f("isActive", "checkbox"),
  ],
  warehouses: [...codeName, f("isActive", "checkbox")],
  taxRates: [
    ...codeName,
    f("rateBasisPoints", "percent", { required: true, title: "Rate %" }),
    f("pricingMode", "select", {
      options: ["EXCLUSIVE", "INCLUSIVE"],
      required: true,
    }),
    acct("outputAccountId"),
    acct("inputAccountId"),
    f("isActive", "checkbox"),
  ],
  bankAccounts: [
    ...codeName,
    f("accountNumber", "text", { required: true }),
    acct("glAccountId"),
    f("isActive", "checkbox"),
  ],
  assetCategories: [
    ...codeName,
    acct("assetAccountId"),
    acct("accumulatedAccountId"),
    acct("expenseAccountId"),
  ],
  documents: [
    f("kind", "select", { options: ["AR_INVOICE", "AP_BILL"], required: true }),
    f("partyId", "select", { required: true }),
    f("date", "date", { required: true }),
    f("dueDate", "date", { required: true }),
    f("warehouseId", "select", { lookup: "warehouses", required: true }),
    f("externalRef"),
  ],
  settlements: [
    f("kind", "select", {
      options: ["AR_RECEIPT", "AP_PAYMENT"],
      required: true,
    }),
    f("partyId", "select", { required: true }),
    f("date", "date", { required: true }),
    acct("cashAccountId"),
    f("reference"),
  ],
  orders: [
    f("kind", "select", {
      options: ["QUOTE", "SALES", "PURCHASE"],
      required: true,
    }),
    f("partyId", "select", { required: true }),
    f("date", "date", { required: true }),
    f("notes", "textarea"),
  ],
  adjustment: [
    f("itemId", "select", { lookup: "items", required: true }),
    f("warehouseId", "select", { lookup: "warehouses", required: true }),
    f("date", "date", { required: true }),
    f("quantity", "number", {
      required: true,
      hint: "Positive receipt; negative issue.",
    }),
    f("valueMinor", "money", {
      hint: "Required for receipts; issues use stored inventory cost.",
    }),
    acct("offsetAccountId"),
    f("opening", "checkbox"),
    f("reason", "text", { required: true }),
  ],
  transfer: [
    f("itemId", "select", { lookup: "items", required: true }),
    f("fromWarehouseId", "select", { lookup: "warehouses", required: true }),
    f("toWarehouseId", "select", { lookup: "warehouses", required: true }),
    f("date", "date", { required: true }),
    f("quantity", "number", { required: true }),
  ],
  journal: [
    f("date", "date", { required: true }),
    f("memo", "text", { required: true }),
  ],
  bank: [
    f("mode", "select", {
      options: ["DEPOSIT", "WITHDRAWAL", "TRANSFER"],
      required: true,
    }),
    f("bankAccountId", "select", { lookup: "bankAccounts", required: true }),
    f("toBankAccountId", "select", {
      lookup: "bankAccounts",
      hint: "Required only for transfers.",
    }),
    acct("offsetAccountId"),
    f("date", "date", { required: true }),
    f("amountMinor", "money", { required: true }),
    f("memo", "text", { required: true }),
  ],
  bankLines: [
    f("bankAccountId", "select", { lookup: "bankAccounts", required: true }),
    f("date", "date", { required: true }),
    f("description", "text", { required: true }),
    f("reference"),
    f("debitMinor", "money"),
    f("creditMinor", "money"),
  ],
  bankReconciliations: [
    f("bankAccountId", "select", { lookup: "bankAccounts", required: true }),
    f("date", "date", { required: true }),
    f("closingBalanceMinor", "money", { required: true }),
  ],
  assets: [
    ...codeName,
    f("categoryId", "select", { lookup: "assetCategories", required: true }),
    f("date", "date", { required: true }),
    f("costMinor", "money", { required: true }),
    f("salvageMinor", "money"),
    f("usefulLifeMonths", "number", { required: true }),
    acct("offsetAccountId"),
  ],
  pos: [
    f("partyId", "select", { lookup: "customers", required: true }),
    f("date", "date", { required: true }),
    f("warehouseId", "select", { lookup: "warehouses", required: true }),
    acct("cashAccountId"),
  ],
  users: [
    f("fullName", "text", { required: true }),
    f("email", "email", { required: true }),
    f("password", "password", { required: true }),
    f("role", "select", { options: ["STAFF", "ADMIN"], required: true }),
  ],
};
export const modules = [
  {
    group: "Overview",
    items: [
      ["dashboard", "Finance overview"],
      ["search", "Universal search"],
    ],
  },
  {
    group: "Sales and purchases",
    items: [
      ["customers", "Customers"],
      ["suppliers", "Suppliers"],
      ["documents", "Invoices and bills"],
      ["settlements", "Receipts and payments"],
      ["orders", "Quotations and orders"],
      ["pos", "Point of sale"],
    ],
  },
  {
    group: "Inventory",
    items: [
      ["items", "Items"],
      ["warehouses", "Warehouses"],
      ["stocks", "Stock valuation"],
      ["adjustment", "Opening and adjustments"],
      ["transfer", "Warehouse transfers"],
      ["stockMoves", "Stock movements"],
    ],
  },
  {
    group: "Finance",
    items: [
      ["accounts", "Chart of accounts"],
      ["periods", "Fiscal calendar"],
      ["journal", "Manual journals"],
      ["journals", "Posted journals (GL batches)"],
      ["gl-register", "GL transaction register"],
      ["taxRates", "Tax rates"],
      ["assets", "Fixed assets"],
      ["assetCategories", "Asset categories"],
      ["reports", "Reports"],
    ],
  },
  {
    group: "Banking",
    items: [
      ["bankAccounts", "Bank accounts"],
      ["bank", "Bank movements"],
      ["bankLines", "Statement matching"],
      ["bankReconciliations", "Bank reconciliation"],
    ],
  },
  {
    group: "Administration",
    items: [
      ["approvals", "Approval inbox"],
      ["users", "Users"],
      ["audit", "Audit trail"],
      ["audit-file", "Audit file"],
    ],
  },
];
export const title = (view: string) =>
  modules.flatMap((g) => g.items).find(([id]) => id === view)?.[1] || view;
schemas.recurring = [
  f("name", "text", { required: true }),
  f("date", "date", { required: true }),
  f("nextDate", "date", { required: true }),
  f("memo", "text", { required: true }),
];
schemas.deferrals = [
  f("name", "text", { required: true }),
  f("kind", "select", { options: ["EXPENSE", "REVENUE"], required: true }),
  f("date", "date", { required: true }),
  f("totalMinor", "money", { required: true }),
  f("months", "number", { required: true }),
  acct("balanceAccountId"),
  acct("recognitionAccountId"),
  acct("offsetAccountId"),
];
schemas.rfqs = [
  f("name", "text", { required: true }),
  f("date", "date", { required: true }),
  f("supplierIds", "multi", { required: true, lookup: "suppliers", title: "Invited suppliers (at least three)" }),
  f("notes", "textarea"),
];
schemas.supplierQuotes = [
  f("rfqId", "select", { lookup: "rfqs", required: true }),
  f("supplierId", "select", { lookup: "suppliers", required: true }),
  f("reference", "text", { required: true }),
  f("date", "date", { required: true }),
  f("validUntil", "date", { required: true }),
  f("deliveryDays", "number"),
  f("warranty", "text", { required: true }),
  f("paymentTerms", "text", { required: true }),
];
schemas.repairs = [
  f("name", "text", { required: true, title: "Device name" }),
  f("customerId", "select", { lookup: "customers", required: true }),
  f("serialNumber", "text", { required: true }),
  f("date", "date", { required: true }),
  f("reportedProblem", "textarea", { required: true }),
  f("condition", "textarea", { required: true }),
];
modules.splice(3, 0, {
  group: "Extended workflows",
  items: [
    ["rfqs", "Supplier RFQs"],
    ["supplierQuotes", "Supplier quote revisions"],
    ["repairs", "Repairs and service"],
    ["recurring", "Recurring journals"],
    ["deferrals", "Deferred recognition"],
  ],
});
// Extended operational workflows use the same validation-aware record editor.
schemas.branches = [...codeName, f("isActive", "checkbox")];
schemas.costCenters = [...codeName, f("isActive", "checkbox")];
schemas.budgets = [
  f("name", "text", { required: true }),
  acct("accountId"),
  f("from", "date", { required: true }),
  f("to", "date", { required: true }),
  f("amountMinor", "money", { required: true }),
];
schemas.activities = [
  f("customerId", "select", { lookup: "customers", required: true }),
  f("date", "date", { required: true }),
  f("name", "text", { required: true }),
  f("notes", "textarea", { required: true }),
  f("status", "select", { options: ["OPEN", "DONE"] }),
];
schemas.supplierPrices = [
  f("supplierId", "select", { lookup: "suppliers", required: true }),
  f("itemId", "select", { lookup: "items", required: true }),
  f("from", "date", { required: true }),
  f("to", "date", { required: true }),
  f("unitPriceMinor", "money", { required: true }),
  f("minimumQuantity", "number", { required: true }),
];
schemas.credits = [
  f("documentId", "select", { lookup: "documents", required: true }),
  f("date", "date", { required: true }),
  f("reason", "textarea", { required: true }),
  f("physicalReturn", "checkbox", {
    hint: "Select only when goods physically move back.",
  }),
];
schemas.advances = [
  f("kind", "select", {
    options: ["AR_ADVANCE", "AP_ADVANCE"],
    required: true,
  }),
  f("partyId", "select", { required: true }),
  f("date", "date", { required: true }),
  acct("cashAccountId"),
  f("amountMinor", "money", { required: true }),
  f("reference"),
];
schemas.fulfillments = [
  f("orderId", "select", { lookup: "orders", required: true }),
  f("date", "date", { required: true }),
  f("dueDate", "date", { required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  f("externalRef"),
];
schemas.stockCounts = [
  f("date", "date", { required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  acct("offsetAccountId"),
  f("reason", "textarea", { required: true }),
];
schemas.requisitions = [
  f("name", "text", { required: true }),
  f("date", "date", { required: true }),
  f("reason", "textarea", { required: true }),
];
schemas.posSessions = [
  f("register", "text", { required: true }),
  f("date", "date", { required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  acct("cashAccountId"),
  f("openingMinor", "money", { required: true }),
];
schemas.posSales = [
  f("sessionId", "select", { lookup: "posSessions", required: true }),
  f("partyId", "select", { lookup: "customers", required: true }),
  f("date", "date", { required: true }),
];
schemas.cheques = [
  f("kind", "select", { options: ["INCOMING", "OUTGOING"], required: true }),
  f("number", "text", { required: true }),
  f("date", "date", { required: true }),
  f("dueDate", "date", { required: true }),
  acct("cashAccountId"),
  acct("clearingAccountId"),
  f("amountMinor", "money", { required: true }),
  f("reference"),
];
schemas["bank-import"] = [
  f("bankAccountId", "select", { lookup: "bankAccounts", required: true }),
  f("csv", "textarea", {
    required: true,
    hint: "CSV header: date,description,reference,debit,credit. Amounts in major currency units. Debit/credit follow bank statement direction.",
  }),
];
schemas["bank-auto-match"] = [
  f("bankAccountId", "select", { lookup: "bankAccounts", required: true }),
];
const correction = [
  f("date", "date", { required: true }),
  f("reason", "textarea", { required: true }),
];
export const actionSchemas: Record<string, Field[]> = {
  "credits/refund": [
    f("date", "date", { required: true }),
    f("amountMinor", "money", { required: true }),
    acct("cashAccountId"),
  ],
  "credits/apply": [
    f("date", "date", { required: true }),
    f("documentId", "select", { lookup: "documents", required: true }),
    f("amountMinor", "money", { required: true }),
  ],
  "advances/refund": [
    f("date", "date", { required: true }),
    f("amountMinor", "money", { required: true }),
    acct("cashAccountId"),
  ],
  "advances/apply": [
    f("date", "date", { required: true }),
    f("documentId", "select", { lookup: "documents", required: true }),
    f("amountMinor", "money", { required: true }),
  ],
  "posSessions/close": [
    ...correction,
    f("countedMinor", "money", { required: true }),
  ],
  "assets/dispose": [
    ...correction,
    f("proceedsMinor", "money"),
    acct("cashAccountId"),
    acct("gainLossAccountId"),
  ],
  "assets/transfer": [
    ...correction,
    f("branchId", "select", { lookup: "branches", required: true }),
  ],
  "requisitions/order": [
    f("date", "date", { required: true }),
    f("supplierId", "select", { lookup: "suppliers", required: true }),
  ],
  "cheques/clear": correction,
  "cheques/bounce": correction,
  "cheques/cancel": correction,
  "journals/reverse": correction,
};
for (const [key, fields] of Object.entries(actionSchemas))
  schemas["action:" + key] = fields;
modules
  .find((g) => g.group === "Sales and purchases")!
  .items.push(
    ["credits", "Credits and returns"],
    ["advances", "Customer and supplier advances"],
    ["fulfillments", "Deliveries and goods receipts"],
    ["posSessions", "POS registers and sessions"],
    ["posSales", "POS sales and tenders"],
    ["activities", "Customer follow-ups"],
  );
modules
  .find((g) => g.group === "Inventory")!
  .items.push(["stockCounts", "Stock count worksheets"]);
modules
  .find((g) => g.group === "Finance")!
  .items.push(
    ["budgets", "Account budgets"],
    ["yearCloses", "Closed financial years"],
  );
modules
  .find((g) => g.group === "Banking")!
  .items.push(
    ["cheques", "Cheque entries"],
    ["bank-import", "Import bank statement"],
    ["bank-auto-match", "Automatic bank matching"],
  );
modules
  .find((g) => g.group === "Administration")!
  .items.push(["branches", "Branches"], ["costCenters", "Cost centers"]);
modules
  .find((g) => g.group === "Extended workflows")!
  .items.push(
    ["requisitions", "Purchase requisitions"],
    ["supplierPrices", "Supplier price lists"],
  );
schemas.items.push(
  f("trackingMode", "select", { options: ["NONE", "LOT", "SERIAL"] }),
  f("expiryRequired", "checkbox"),
  f("barcode"),
  f("reorderLevel", "number"),
  f("brand"),
  f("warrantyMonths", "number"),
  f("preferredSupplierId", "select", { lookup: "suppliers" }),
);
for (const kind of ["adjustment", "transfer"])
  schemas[kind].push(
    f("tags", "textarea", {
      hint: "One allocation per line: lot/serial,quantity,YYYY-MM-DD expiry (expiry optional).",
    }),
  );
modules
  .find((g) => g.group === "Inventory")!
  .items.push(["stockTags", "Lot and serial stock"]);
const CURRENCY_NAMES: Record<string, string> = Object.fromEntries("LKR Sri Lankan rupee|USD US dollar|EUR Euro|GBP Pound sterling|INR Indian rupee|AED UAE dirham|SGD Singapore dollar|JPY Japanese yen|CNY Chinese yuan|AUD Australian dollar|CAD Canadian dollar|NZD New Zealand dollar|CHF Swiss franc|MVR Maldivian rufiyaa|BDT Bangladeshi taka|PKR Pakistani rupee|NPR Nepalese rupee|MYR Malaysian ringgit|THB Thai baht|IDR Indonesian rupiah|PHP Philippine peso|VND Vietnamese dong|HKD Hong Kong dollar|KRW South Korean won|SAR Saudi riyal|QAR Qatari riyal|KWD Kuwaiti dinar|OMR Omani rial|BHD Bahraini dinar|ZAR South African rand|KES Kenyan shilling|TZS Tanzanian shilling|UGX Ugandan shilling|NGN Nigerian naira|GHS Ghanaian cedi|EGP Egyptian pound|SEK Swedish krona|NOK Norwegian krone|DKK Danish krone|PLN Polish zloty|TRY Turkish lira|BRL Brazilian real|MXN Mexican peso".split("|").map((x) => [x.slice(0, 3), `${x.slice(0, 3)} · ${x.slice(4)}`]));
schemas.companies = [
  f("name", "text", { required: true }),
  f("setupMode", "select", { options: ["CLEAN", "STANDARD"], title: "Start with", hint: "CLEAN: empty company — you build the chart of accounts, stores, tax codes and roles. STANDARD: template chart and masters." }),
  f("baseCurrency", "select", { required: true, title: "Currency", options: Object.keys(CURRENCY_NAMES), labels: CURRENCY_NAMES }),
  f("fiscalYearStart", "select", { required: true, title: "Financial year starts in", options: MONTHS.map((_, i) => String(i + 1)), labels: Object.fromEntries(MONTHS.map((m, i) => [String(i + 1), m])) }),
  f("address", "textarea"),
  f("phone"),
  f("taxNumber"),
];
schemas["value-adjustment"] = [
  f("itemId", "select", { lookup: "items", required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  f("date", "date", { required: true }),
  f("amountMinor", "money", {
    required: true,
    hint: "Signed change to existing inventory value; quantity stays the same.",
  }),
  acct("offsetAccountId"),
  f("reason", "textarea", { required: true }),
];
schemas["master-import"] = [
  f("kind", "select", {
    options: [
      "customers",
      "suppliers",
      "items",
      "warehouses",
      "accounts",
      "taxRates",
    ],
    required: true,
  }),
  f("preview", "checkbox", {
    hint: "Leave selected to validate with no saved changes. Clear only after reviewing preview.",
  }),
  f("csv", "textarea", {
    required: true,
    hint: "CSV column names must match master field names. Monetary fields ending Minor use integer minor units. Existing codes are never overwritten.",
  }),
];
schemas.settlements.push(
  f("withholdingMinor", "money"),
  f("withholdingAccountId", "select", { lookup: "accounts" }),
  f("certificate"),
);
schemas.taxRates.push(
  f("taxCategory", "select", { options: ["VAT", "OTHER", "EXEMPT"] }),
);
actionSchemas["expenses/reverse"] = [
  f("date", "date", { required: true }),
  f("reason", "textarea", { required: true }),
];
schemas["action:expenses/reverse"] = actionSchemas["expenses/reverse"];
modules
  .find((g) => g.group === "Administration")!
  .items.push(
    ["companies", "Companies"],
    ["master-import", "Master CSV import"],
    ["imports", "Import history"],
  );
modules
  .find((g) => g.group === "Inventory")!
  .items.push(["value-adjustment", "Inventory value adjustments"]);
modules
  .find((g) => g.group === "Finance")!
  .items.push(["taxWithholdings", "Withholding certificates"]);
schemas.exchangeRates = [
  f("currencyCode", "text", {
    required: true,
    hint: "Foreign currency code, for example USD.",
  }),
  f("date", "date", { required: true }),
  f("rate", "number", {
    required: true,
    hint: "Base currency units per one foreign currency unit; up to eight decimals.",
  }),
];
schemas.documents.push(
  f("currencyCode", "text", { hint: "Leave blank for company base currency." }),
);
schemas["foreign-settlement"] = [
  f("kind", "select", {
    options: ["AR_RECEIPT", "AP_PAYMENT"],
    required: true,
  }),
  f("partyId", "select", { required: true }),
  f("currencyCode", "text", { required: true }),
  f("date", "date", { required: true }),
  acct("cashAccountId"),
  acct("gainLossAccountId"),
  f("reference"),
];
modules
  .find((g) => g.group === "Finance")!
  .items.push(["exchangeRates", "Dated exchange rates"]);
modules
  .find((g) => g.group === "Sales and purchases")!
  .items.push(["foreign-settlement", "Foreign currency settlements"]);

modules
  .find((g) => g.group === "Finance")!
  .items.push(["report-catalog", "Report catalog"]);
schemas.cheques = [
  f("bankAccountId", "select", { lookup: "bankAccounts", required: true }),
  f("settlementId", "select", { lookup: "settlements", required: true }),
  f("number", "text", { required: true }),
  f("payee", "text", { required: true }),
  f("date", "date", { required: true }),
];
schemas.paymentPlans = [
  f("supplierId", "select", { lookup: "suppliers", required: true }),
  f("date", "date", { required: true }),
  acct("cashAccountId"),
];
schemas.revaluations = [
  f("date", "date", { required: true }),
  acct("gainAccountId"),
  acct("lossAccountId"),
];
actionSchemas["paymentPlans/pay"] = [f("date", "date", { required: true })];
schemas["action:paymentPlans/pay"] = actionSchemas["paymentPlans/pay"];
modules
  .find((g) => g.group === "Finance")!
  .items.push(["revaluations", "Currency revaluation"]);
modules
  .find((g) => g.group === "Sales and purchases")!
  .items.push(["paymentPlans", "Supplier payment plans"]);
schemas.posReturns = [
  f("sessionId", "select", { lookup: "posSessions", required: true }),
  f("documentId", "select", { lookup: "documents", required: true }),
  f("date", "date", { required: true }),
  f("reason", "textarea", { required: true }),
];
schemas.assets.push(
  f("depreciationMethod", "select", {
    options: ["STRAIGHT_LINE", "REDUCING_BALANCE"],
  }),
  f("depreciationRateBasisPoints", "number", {
    hint: "Annual reducing-balance rate: 2000 = 20%.",
  }),
);
schemas.repairReservations = [
  f("repairId", "select", { lookup: "repairs", required: true }),
  f("itemId", "select", { lookup: "items", required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  f("quantity", "number", { required: true }),
  f("tags", "textarea", { hint: "Lot/serial,quantity,expiry per line." }),
];
schemas.warrantyClaims = [
  f("repairId", "select", { lookup: "repairs", required: true }),
  f("date", "date", { required: true }),
  f("description", "textarea", { required: true }),
];
actionSchemas["repairReservations/issue"] = [
  f("date", "date", { required: true }),
];
actionSchemas["repairs/return-part"] = [
  f("date", "date", { required: true }),
  f("partIndex", "number", { required: true }),
  f("quantity", "number", { required: true }),
  f("tags", "textarea"),
];
for (const action of ["accept", "reject", "resolve"])
  actionSchemas["warrantyClaims/" + action] = [
    f("reason", "textarea", { required: true }),
  ];
for (const [key, fields] of Object.entries(actionSchemas))
  schemas["action:" + key] = fields;
modules
  .find((g) => g.group === "Extended workflows")!
  .items.push(
    ["procurementAwards", "Purchase award approvals"],
    ["repairReservations", "Repair stock reservations"],
    ["warrantyClaims", "Warranty claims"],
  );
modules
  .find((g) => g.group === "Sales and purchases")!
  .items.push(["posReturns", "POS returns and refunds"]);
schemas.assets.push(
  f("existingJournalId", "select", {
    lookup: "journals",
    hint: "Optional: link an existing acquisition journal to avoid capitalizing the same asset twice.",
  }),
);

schemas.credits.push(
  f("gainLossAccountId", "select", {
    lookup: "accounts",
    hint: "Required for FX differences on a revalued foreign-currency invoice.",
  }),
);
for (const kind of ["customers", "suppliers"])
  schemas[kind].push(
    f("taxNumber", "text", { title: "Tax registration / TIN" }),
  );
actionSchemas["documents/void"] = [f("reason", "textarea", { required: true })];
for (const resource of [
  "documents",
  "settlements",
  "periods",
  "bankReconciliations",
])
  for (const action of ["reverse", "reopen"])
    actionSchemas[resource + "/" + action] = [
      f("date", "date", { required: true }),
      f("reason", "textarea", { required: true }),
    ];
actionSchemas["orders/convert"] = [
  f("date", "date", { required: true }),
  f("dueDate", "date", { required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  f("externalRef"),
];
actionSchemas["rfqs/select"] = [
  f("quotationId", "select", { lookup: "supplierQuotes", required: true }),
  f("date", "date", { required: true }),
  f("reason", "textarea", { required: true }),
];
actionSchemas["approvals/decide"] = [
  f("decision", "select", { options: ["APPROVE", "REJECT"], required: true }),
  f("reason", "textarea", { required: true }),
];
for (const kind of ["recurring", "deferrals"])
  actionSchemas[kind + "/" + (kind === "recurring" ? "run" : "recognize")] = [
    f("date", "date", { required: true }),
  ];
actionSchemas["assets/depreciate"] = [f("date", "date", { required: true })];
actionSchemas["repairs/diagnose"] = [
  f("date", "date", { required: true }),
  f("reason", "textarea", { required: true, title: "Diagnosis" }),
];
actionSchemas["repairs/quote"] = [
  f("date", "date", { required: true }),
  f("amountMinor", "money", { required: true }),
];
actionSchemas["repairs/accept"] = [
  f("date", "date", { required: true }),
  f("reason", "textarea", {
    required: true,
    title: "Customer approval evidence",
  }),
];
actionSchemas["repairs/parts"] = [
  f("date", "date", { required: true }),
  f("itemId", "select", { lookup: "items", required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  f("quantity", "number", { required: true }),
  f("tags", "textarea"),
];
actionSchemas["repairs/labor"] = [
  f("date", "date", { required: true }),
  f("amountMinor", "money", { required: true }),
];
actionSchemas["repairs/quality-check"] = [
  f("date", "date", { required: true }),
  f("reason", "textarea", {
    required: true,
    title: "Independent quality findings",
  }),
];
actionSchemas["repairs/invoice"] = [
  f("date", "date", { required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
];
actionSchemas["repairs/handover"] = [
  f("date", "date", { required: true }),
  f("reason", "textarea", { required: true, title: "Handover evidence" }),
  f("warrantyMonths", "number", { required: true }),
];
for (const [key, fields] of Object.entries(actionSchemas))
  schemas["action:" + key] = fields;

schemas.orders.push(
  f("currencyCode", "text", { hint: "Leave blank for company base currency." }),
);
actionSchemas["expenses/void"] = [f("reason", "textarea", { required: true })];
schemas["action:expenses/void"] = actionSchemas["expenses/void"];


schemas.budgets.push(f("costCenterId", "select", { lookup: "costCenters" }));

modules.find(g=>g.group==='Banking')!.items.unshift(['bank-recon','Bank reconciliation workspace']);
for(const kind of ['settlements','foreign-settlement','bank','journal','advances','pos','posSales','paymentPlans']){
 schemas[kind]?.push(f('paymentMethod','select',{options:['TRANSFER','CHEQUE','CARD','CASH_DEPOSIT','DIRECT_DEBIT']}),f('bankRef','text',{title:'Bank Reference',hint:'Required for incoming payments and bank journals. Outgoing AP transfers are generated on save.'}),f('payerPayeeReference','text',{title:'Payer / payee reference'}),f('chequeNumber','text'),f('draweeBankCode','text'),f('duplicateOverrideReason','textarea',{hint:'Supervisor only; explain a duplicate reference in at least 10 characters.'}));
}
for(const kind of ['customers','suppliers'])schemas[kind].push(f('mandateNumber','text'),f('bankPayerNames','text',{hint:'Separate payer aliases with semicolons.'}));

schemas.bank.push(f('toAmountMinor','money',{title:'Destination currency amount',hint:'Required for transfers between different bank currencies.'}),f('fxAccountId','select',{lookup:'accounts'}));
for(const [key,fields] of Object.entries(actionSchemas))if(!fields.some(f=>f.key==='bankRef')){fields.push(f('bankRef','text',{title:'Bank Reference'}),f('paymentMethod','select',{options:['TRANSFER','CHEQUE','CARD','CASH_DEPOSIT','DIRECT_DEBIT']}));schemas['action:'+key]=fields;}

schemas.suppliers.push(f('bankAccountNumber','text',{title:'Supplier bank account number'}));

// ---------------------------------------------------------------------------
// Separate AR / AP screens, manufacturing and dispatch flow,
// richer masters, and new finance screens. Virtual screens map onto a resource.
// ---------------------------------------------------------------------------
export type View = {
  resource: string;
  filter?: (r: any) => boolean;
  defaults?: Record<string, any>;
  workflow?: string;
  custom?: string;
};
const uom = (key: string, extra: Partial<Field> = {}) =>
  f(key, "select", { lookup: "unitsOfMeasure", valueKey: "code", ...extra });
const currency = () =>
  f("currencyCode", "select", { lookup: "currencies", valueKey: "code", title: "Currency" });
schemas.items = [
  ...codeName,
  f("itemType", "select", { options: ["STOCK", "SERVICE"], required: true }),
  f("itemClass", "select", { options: ["RAW_MATERIAL", "PACKING", "FINISHED_GOOD", "TRADING", "CONSUMABLE", "SERVICE"], required: true, title: "Item class" }),
  f("category", "text", { title: "Product category" }),
  f("description", "textarea"),
  uom("unitOfMeasure", { required: true, title: "Stock unit (UOM)" }),
  uom("purchaseUom", { title: "Purchase unit" }),
  f("packWeight", "number", { title: "Net weight per unit" }),
  uom("packWeightUom", { title: "Weight unit" }),
  f("costingMethod", "select", { options: ["WAC", "FIFO"], required: true }),
  f("trackingMode", "select", { options: ["NONE", "LOT", "SERIAL"], title: "Batch / lot tracking" }),
  f("shelfLifeDays", "number", { title: "Shelf life (days)" }),
  f("expiryRequired", "checkbox"),
  f("highValue", "checkbox", { title: "High-value / restricted item" }),
  f("salesPriceMinor", "money", { title: "Default sales price" }),
  f("purchasePriceMinor", "money", { title: "Standard purchase price" }),
  f("reorderLevel", "number"),
  f("defaultWarehouseId", "select", { lookup: "warehouses", title: "Default store" }),
  f("preferredSupplierId", "select", { lookup: "suppliers", title: "Preferred supplier" }),
  f("barcode"),
  f("brand"),
  f("taxRateId", "select", { lookup: "taxRates", title: "Tax rate" }),
  acct("inventoryAccountId"),
  acct("cogsAccountId"),
  acct("salesAccountId"),
  acct("expenseAccountId"),
  f("isActive", "checkbox"),
];
for (const k of ["inventoryAccountId", "cogsAccountId", "salesAccountId", "expenseAccountId"])
  schemas.items.find((x) => x.key === k)!.required = false;
schemas.customers.splice(2, 0,
  f("category", "select", { optionsFrom: "customerCategories", title: "Customer category" }),
  f("priceCategory", "select", { optionsFrom: "priceCategories", title: "Price category" }),
  f("salesRep", "text", { title: "Sales rep" }),
  f("contactPerson"),
  currency(),
);
schemas.customers.find((x) => x.key === "termsDays")!.title = "Credit days";
schemas.customers.find((x) => x.key === "controlAccountId")!.required = false;
schemas.suppliers.splice(2, 0,
  f("itemsSupplied", "text", { title: "Items supplied" }),
  f("contactPerson"),
  currency(),
  f("bankName"),
  f("bankBranch"),
);
schemas.suppliers.find((x) => x.key === "termsDays")!.title = "Payment terms (days)";
schemas.suppliers.find((x) => x.key === "controlAccountId")!.required = false;
schemas.accounts.splice(4, 0,
  f("parentId", "select", { lookup: "accounts", title: "Parent account (sub-account of)" }),
  f("reportGroup", "select", { title: "Statement line", options: ["", "CASH", "RECEIVABLES", "INVENTORY", "OTHER_CURRENT_ASSET", "NON_CURRENT_ASSET", "CURRENT_LIABILITY", "NON_CURRENT_LIABILITY", "EQUITY", "REVENUE", "OTHER_INCOME", "COST_OF_SALES", "SELLING_EXPENSE", "ADMIN_EXPENSE", "FINANCE_COST", "INCOME_TAX"] }),
  f("description", "textarea"),
);
schemas.warehouses = [...codeName, f("storeType", "select", { options: ["GENERAL", "RAW_MATERIAL", "PRODUCTION", "FINISHED_GOODS", "HIGH_VALUE"], title: "Store type" }), f("isActive", "checkbox")];
schemas.unitsOfMeasure = [...codeName, f("uomType", "select", { options: ["WEIGHT", "COUNT", "VOLUME", "LENGTH"], required: true, title: "Measure type" }), f("factor", "number", { title: "Factor to base (KG = 1, G = 0.001)" }), f("decimals", "number"), f("isActive", "checkbox")];
schemas.currencies = [...codeName, f("symbol"), f("isActive", "checkbox")];
schemas.priceLists = [
  f("itemId", "select", { lookup: "items", required: true }),
  f("priceCategory", "select", { optionsFrom: "priceCategories", required: true }),
  f("unitPriceMinor", "money", { required: true, title: "Price per unit" }),
  f("effectiveFrom", "date", { required: true }),
  f("notes", "textarea"),
];
const docFields = (ar: boolean) => [
  f("docType", "select", { options: ar ? ["INVOICE", "DEBIT_MEMO"] : ["BILL", "CREDIT_ADJ"], required: true, title: "Type", hint: ar ? "Debit memo adds a charge to a customer." : "Credit adjustment increases what is owed to a supplier." }),
  f("partyId", "select", { required: true, title: ar ? "Customer" : "Supplier" }),
  f("date", "date", { required: true }),
  f("dueDate", "date", { required: true }),
  currency(),
  f("warehouseId", "select", { lookup: "warehouses", required: true, title: "Store" }),
  f("binId", "select", { lookup: "bins", title: ar ? "Issue from bin (optional)" : "Bin (optional)", hint: "Warehouses with bins: blank = serials from their own bin, other items by pick order" }),
  f("externalRef", "text", { title: ar ? "Customer PO / reference" : "Supplier invoice number" }),
  ...(ar ? [f("supplyDate", "date", { title: "Date of supply" }), f("paymentMode", "select", { title: "Mode of payment", options: ["", "CASH", "CREDIT", "CHEQUE", "BANK_TRANSFER", "CARD"] }), f("placeOfSupply", "text", { title: "Place of supply" })] : []),
  f("originalDocumentId", "select", { lookup: "documents", title: ar ? "Related invoice (memos)" : "Related bill (adjustments)" }),
  f("notes", "textarea"),
];
schemas["ar-invoices"] = docFields(true);
schemas["ap-bills"] = docFields(false);
schemas["ar-cash-sales"] = [
  f("partyId", "select", { lookup: "customers", required: true, title: "Customer" }),
  f("date", "date", { required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true, title: "Store" }),
  acct("cashAccountId"),
  f("paymentMethod", "select", { options: ["CASH", "CARD", "TRANSFER", "CHEQUE"] }),
  f("bankRef", "text", { title: "Card / transfer reference" }),
];
schemas["ar-prepayments"] = schemas.advances.filter((x) => x.key !== "kind");
schemas["ap-prepayments"] = schemas.advances.filter((x) => x.key !== "kind");
schemas["ar-credits"] = [...schemas.credits, f("writeOff", "checkbox", { title: "Damaged – write off returned goods" })];
schemas["ap-debits"] = schemas.credits;
schemas["purchase-orders"] = schemas.orders.filter((x) => x.key !== "kind").concat(f("expectedDate", "date", { title: "Expected delivery" }));
schemas["sales-orders"] = schemas.orders;
schemas.grn = schemas.fulfillments.map((x) => (x.key === "externalRef" ? { ...x, title: "Supplier delivery note" } : x.key === "warehouseId" ? { ...x, title: "Receiving store" } : x));
schemas.requisitions = [f("name", "text", { required: true, title: "Requisition title" }), f("date", "date", { required: true }), f("neededDate", "date", { title: "Needed by" }), f("reason", "textarea", { required: true })];
actionSchemas["orders/short-close"] = [f("date", "date", { required: true }), f("reason", "textarea", { required: true, title: "Short-close reason" })];
schemas["action:orders/short-close"] = actionSchemas["orders/short-close"];
for (const k of ["credits/apply", "advances/apply"]) schemas["action:" + k] = actionSchemas[k] = actionSchemas[k].filter((x) => !["bankRef", "paymentMethod"].includes(x.key));
schemas.settlements = schemas.settlements.filter((x) => !["bankRef", "chequeNumber", "draweeBankCode", "duplicateOverrideReason", "payerPayeeReference"].includes(x.key));

export const views: Record<string, View> = {
  "ar-invoices": { resource: "documents", filter: (r) => r.kind === "AR_INVOICE" && r.docType !== "CASH_SALE", defaults: { kind: "AR_INVOICE", docType: "INVOICE" } },
  "ar-cash-sales": { resource: "documents", filter: (r) => r.kind === "AR_INVOICE" && r.docType === "CASH_SALE", workflow: "cash-sale", defaults: { kind: "AR_INVOICE", paymentMethod: "CASH" } },
  "ar-receipts": { resource: "settlements", filter: (r) => r.kind === "AR_RECEIPT", custom: "settlement", defaults: { kind: "AR_RECEIPT" } },
  "ar-credits": { resource: "credits", filter: (r) => r.kind === "AR_CREDIT", defaults: { kind: "AR_INVOICE" } },
  "ar-prepayments": { resource: "advances", filter: (r) => r.kind === "AR_ADVANCE", defaults: { kind: "AR_ADVANCE" } },
  "ar-apply": { resource: "applications", filter: (r) => r.kind === "AR_APPLICATION", custom: "apply", defaults: { kind: "AR" } },
  "ap-bills": { resource: "documents", filter: (r) => r.kind === "AP_BILL", defaults: { kind: "AP_BILL", docType: "BILL" } },
  "ap-payments": { resource: "settlements", filter: (r) => r.kind === "AP_PAYMENT", custom: "settlement", defaults: { kind: "AP_PAYMENT" } },
  "ap-debits": { resource: "credits", filter: (r) => r.kind === "AP_CREDIT", defaults: { kind: "AP_BILL" } },
  "ap-prepayments": { resource: "advances", filter: (r) => r.kind === "AP_ADVANCE", defaults: { kind: "AP_ADVANCE" } },
  "ap-apply": { resource: "applications", filter: (r) => r.kind === "AP_APPLICATION", custom: "apply", defaults: { kind: "AP" } },
  "purchase-orders": { resource: "orders", filter: (r) => r.kind === "PURCHASE", defaults: { kind: "PURCHASE" } },
  "sales-orders": { resource: "orders", filter: (r) => r.kind !== "PURCHASE", defaults: { kind: "SALES" } },
  grn: { resource: "fulfillments", filter: (r) => r.kind === "AP_RECEIPT", defaults: { kind: "PURCHASE" } },
  "bill-from-grn": { resource: "fulfillments", filter: (r) => r.kind === "AP_RECEIPT" && r.billingStatus === "UNBILLED", custom: "bill-from-grn" },
  productionBatches: { resource: "productionBatches", custom: "batch" },
  dispatches: { resource: "dispatches", custom: "dispatch" },
};
modules.unshift({
  group: "Business processes",
  items: [
    ["ar-invoices", "Invoices (AR)"],
    ["ar-cash-sales", "Cash sales (AR)"],
    ["ar-receipts", "Receipts (AR)"],
    ["ar-credits", "Credit memos (AR)"],
    ["ar-prepayments", "Customer prepayments (AR)"],
    ["ar-apply", "Apply credits & prepayments (AR)"],
    ["ap-bills", "Bills (AP)"],
    ["bill-from-grn", "Bill from GRN (AP)"],
    ["ap-payments", "Payments (AP)"],
    ["ap-debits", "Debit memos (AP)"],
    ["ap-prepayments", "Supplier prepayments (AP)"],
    ["ap-apply", "Apply debits & prepayments (AP)"],
    ["purchase-orders", "Purchase orders"],
    ["grn", "Goods receipts (GRN)"],
    ["sales-orders", "Sales orders"],
    ["dispatches", "Goods issue notes (GIN)"],
    ["productionBatches", "Production batches"],
    ["priceLists", "Price lists"],
    ["unitsOfMeasure", "Units of measure"],
    ["currencies", "Currencies"],
    ["statements", "Financial statements"],
    ["erp-reports", "Business reports"],
    ["stock-dashboard", "Stock dashboard"],
    ["month-end", "Month-end close"],
    ["control-settings", "Control settings"],
  ],
});
// Old combined screens stay reachable but are retitled so AR and AP never mix.
const retitle: Record<string, string> = { dashboard: "Management dashboard", documents: "All AR/AP documents (legacy)", settlements: "All receipts/payments (legacy)", credits: "All credit/debit memos (legacy)", advances: "All prepayments (legacy)", fulfillments: "Deliveries and goods receipts", orders: "All orders (legacy)", search: "Search results", items: "Items", stocks: "Stock balances", reports: "Quick reports" };
for (const g of modules) for (const it of g.items) if (retitle[it[0]]) it[1] = retitle[it[0]];

for (const k of ["documents", "orders", "foreign-settlement"])
  schemas[k] = schemas[k].map((x) => (x.key === "currencyCode" ? currency() : x));
for (const [k, t] of [["inventoryAccountId", "Inventory GL account"], ["cogsAccountId", "Cost of sales GL account"], ["salesAccountId", "Sales GL account"], ["expenseAccountId", "Expense GL account"]] as const) {
  const fld = schemas.items.find((x) => x.key === k)!;
  fld.title = t;
}
for (const k of ["customers", "suppliers"]) { const fld = schemas[k].find((x) => x.key === "controlAccountId"); if (fld) { fld.title = k === "customers" ? "AR control account" : "AP control account"; fld.hint = "Blank = standard control account."; } }

views.boms = { resource: "boms", custom: "bom" };
modules[0].items.push(["sequences", "Sequence numbering"], ["bank-rec", "Bank reconciliation"], ["boms", "Bills of materials"]);
for (const g of modules) for (const it of g.items) {
  if (it[0] === "productionBatches") it[1] = "Production orders";
  if (it[0] === "bank-recon") it[1] = "Bank statement matching (advanced)";
  if (it[0] === "erp-reports") it[1] = "Business reports";
}
schemas["sales-orders"] = [
  f("kind", "select", { options: ["SALES", "QUOTE"], required: true, title: "Type" }),
  f("partyId", "select", { required: true, title: "Customer" }),
  f("date", "date", { required: true }),
  f("expectedDate", "date", { title: "Delivery date" }),
  currency(),
  f("warehouseId", "select", { lookup: "warehouses", title: "Store" }),
  f("externalRef", "text", { title: "Customer PO" }),
  f("notes", "textarea"),
];
schemas["purchase-orders"] = [
  f("partyId", "select", { required: true, title: "Supplier" }),
  f("date", "date", { required: true }),
  f("expectedDate", "date", { title: "Expected delivery" }),
  currency(),
  f("warehouseId", "select", { lookup: "warehouses", title: "Receiving store" }),
  f("externalRef", "text", { title: "Supplier quotation" }),
  f("notes", "textarea"),
];

// ---------------- Projects & job costing (1.8) ----------------
// Job fields appear on source documents only while the Projects module is active.
const JOB_CATEGORIES = ["", "LABOUR", "MATERIALS", "TRANSPORT", "SUBCONTRACT", "ACCOMMODATION", "EQUIPMENT", "ADMIN", "OVERHEADS", "OTHER"];
const jobField = () => f("jobId", "select", { lookup: "jobRefs", title: "Project / job", feature: "enableProjects" });
const costCat = () => f("costCategory", "select", { options: JOB_CATEGORIES, title: "Job cost category", feature: "enableProjects" });
for (const k of ["ar-invoices", "ar-cash-sales", "sales-orders", "ar-prepayments", "journal"]) schemas[k] = [...(schemas[k] || []), jobField()];
for (const k of ["ap-bills", "purchase-orders", "requisitions", "bank", "ap-prepayments"]) schemas[k] = [...(schemas[k] || []), jobField(), costCat()];
schemas["ap-bills"].push(f("orderId", "select", { lookup: "orders", title: "Purchase order (relieves job commitment)", feature: "enableProjects" }));
schemas.resources = [...codeName, f("resourceType", "select", { options: ["EMPLOYEE", "EQUIPMENT", "VEHICLE", "SUBCONTRACTOR"], required: true, title: "Type" }), f("costRateMinor", "money", { title: "Cost rate per hour" }), f("billRateMinor", "money", { title: "Billing rate per hour" }), f("department"), f("email", "email"), f("phone"), f("isActive", "checkbox")];
schemas.jobCostCategories = [...codeName, f("accountId", "select", { lookup: "accounts", required: true, title: "Expense GL account" }), f("kind", "select", { options: ["DIRECT", "OVERHEAD"], required: true, title: "Cost type" }), f("isActive", "checkbox")];
for (const k of ["jobs", "ious", "timesheets", "jobIssues", "jobAllocations", "jobBudgets"]) views[k] = { resource: k, custom: "project-" + k };
modules.push({
  group: "Projects",
  items: [
    ["project-dashboard", "Project dashboards"],
    ["jobs", "Jobs"],
    ["jobBudgets", "Job budgets"],
    ["ious", "Employee IOUs"],
    ["timesheets", "Timesheets"],
    ["jobIssues", "Job material issues"],
    ["jobAllocations", "Job cost allocations"],
    ["resources", "Resources"],
    ["jobCostCategories", "Job cost categories"],
    ["project-reports", "Project reports"],
  ],
});

// ---------------- Standard ERP structure (1.9) ----------------
// Classes and set-up records, cash management, fixed assets and import, in the
// workspace order an ERP user expects (Transactions, Processes, Inquiries,
// Reports, Profiles, Preferences).
const glSelect = (key: string, title: string, required = true, hint?: string) => f(key, "select", { lookup: "accounts", required, title, hint });
schemas.customerClasses = [...codeName, glSelect("arAccountId", "AR control account"), f("termsDays", "number", { title: "Credit terms (days)" }), f("creditLimitMinor", "money", { title: "Default credit limit" }), f("description", "textarea"), f("isActive", "checkbox")];
schemas.vendorClasses = [...codeName, glSelect("apAccountId", "AP control account"), f("termsDays", "number", { title: "Payment terms (days)" }), f("description", "textarea"), f("isActive", "checkbox")];
schemas.paymentMethods = [...codeName, f("means", "select", { options: ["CASH", "CHEQUE", "TRANSFER", "CARD", "DIRECT_DEBIT"], required: true }), f("useInAR", "checkbox", { title: "Use for customer receipts" }), f("useInAP", "checkbox", { title: "Use for supplier payments" }), f("isActive", "checkbox")];
schemas.entryTypes = [...codeName, f("direction", "select", { options: ["RECEIPT", "DISBURSEMENT"], required: true }), glSelect("offsetAccountId", "Offset GL account", true, "Bank charges, interest, stamp duty… The cash side is the cash account chosen on the transaction."), f("description", "textarea"), f("isActive", "checkbox")];
schemas.reasonCodes = [...codeName, f("usage", "select", { options: ["RECEIPT", "ISSUE", "ADJUSTMENT"], required: true }), glSelect("accountId", "GL account charged"), f("isActive", "checkbox")];
schemas.itemClasses = [...codeName, f("itemType", "select", { options: ["STOCK", "SERVICE"], required: true, title: "Stock or non-stock" }), f("nature", "select", { options: ["RAW_MATERIAL", "PACKING", "FINISHED_GOOD", "TRADING", "CONSUMABLE", "SERVICE"], title: "Item nature" }), f("costingMethod", "select", { options: ["WAC", "FIFO"], title: "Valuation method" }), f("trackingMode", "select", { options: ["NONE", "LOT", "SERIAL"], title: "Lot / serial" }), uom("unitOfMeasure", { title: "Base unit" }), uom("purchaseUom", { title: "Purchase unit" }), glSelect("inventoryAccountId", "Inventory account", false), glSelect("salesAccountId", "Sales account", false), glSelect("cogsAccountId", "COGS account", false), glSelect("expenseAccountId", "Expense account", false), f("taxRateId", "select", { lookup: "taxRates", title: "Default tax" }), f("isActive", "checkbox")];
schemas.deferralCodes = [...codeName, f("kind", "select", { options: ["EXPENSE", "REVENUE"], required: true }), f("method", "select", { options: ["EVEN", "DAYS"], title: "Recognition method" }), glSelect("deferralAccountId", "Deferral account (prepaid / unearned)"), glSelect("recognitionAccountId", "Default recognition account", false), f("isActive", "checkbox")];
schemas.customers.splice(2, 0, f("classId", "select", { lookup: "customerClasses", title: "Customer class", hint: "Fills the AR account, terms and credit limit." }));
schemas.customers.push(f("writeOffAllowed", "checkbox", { title: "Allow small-balance write-off" }));
schemas.suppliers.splice(2, 0, f("classId", "select", { lookup: "vendorClasses", title: "Vendor class", hint: "Fills the AP account and payment terms." }));
schemas.items.splice(2, 0, f("itemClassId", "select", { lookup: "itemClasses", title: "Item class", hint: "New items take type, valuation, unit and GL accounts from the class." }));
for (const k of ["controlAccountId"]) for (const s of ["customers", "suppliers"]) { const x = schemas[s].find((y) => y.key === k); if (x) x.hint = "Blank: taken from the class."; }
// Fixed asset classes (books: accounting posts to GL; tax book is calculated for reporting).
schemas.assetCategories = [
  ...codeName,
  f("usefulLifeMonths", "number", { required: true, title: "Useful life (months)" }),
  f("depreciationMethod", "select", { options: ["STRAIGHT_LINE", "REDUCING_BALANCE"], required: true, title: "Depreciation method" }),
  f("depreciationRateBasisPoints", "percent", { title: "Reducing-balance rate % a year" }),
  f("depreciable", "checkbox", { title: "Depreciable (untick for land)" }),
  glSelect("assetAccountId", "Fixed asset (cost) account"),
  glSelect("accumulatedAccountId", "Accumulated depreciation account"),
  glSelect("expenseAccountId", "Depreciation expense account"),
  glSelect("gainLossAccountId", "Gain / loss on disposal account", false),
  glSelect("accrualAccountId", "FA accrual (clearing) account", false, "Bills for asset purchases post here; Convert purchases to assets clears it."),
  f("taxUsefulLifeMonths", "number", { title: "Tax book: useful life (months)" }),
  f("taxMethod", "select", { options: ["STRAIGHT_LINE", "REDUCING_BALANCE"], title: "Tax book: method" }),
  f("taxRateBasisPoints", "percent", { title: "Tax book: rate % a year" }),
  f("isActive", "checkbox"),
];
schemas.assets = [
  f("name", "text", { required: true, title: "Description" }),
  f("categoryId", "select", { lookup: "assetCategories", required: true, title: "Asset class" }),
  f("date", "date", { required: true, title: "Acquisition date" }),
  f("depreciationStartDate", "date", { title: "Placed in service", hint: "Blank: the acquisition date. The first month is prorated by days." }),
  f("costMinor", "money", { required: true, title: "Cost" }),
  f("salvageMinor", "money", { title: "Residual value" }),
  f("quantity", "number", { title: "Units", hint: "For racks, pallets etc. held as one asset; part of it can be split off later." }),
  f("usefulLifeMonths", "number", { title: "Useful life (months)", hint: "Blank: from the class." }),
  f("depreciationMethod", "select", { options: ["", "STRAIGHT_LINE", "REDUCING_BALANCE"], title: "Method (blank: class)" }),
  f("depreciationRateBasisPoints", "percent", { title: "Reducing-balance rate % a year" }),
  f("offsetAccountId", "select", { lookup: "accounts", title: "Paid / accrued from (credit account)", hint: "Bank, AP clearing or opening-balance equity. Purchases billed to FA accrual: use Convert purchases to assets instead." }),
  f("branchId", "select", { lookup: "branches", title: "Branch" }),
  f("location", "text", { title: "Location" }),
  f("department", "text", { title: "Division / department" }),
  f("custodian", "text", { title: "Custodian" }),
  f("serialNumber", "text", { title: "Serial / tag number" }),
];
actionSchemas["assets/dispose"] = [
  f("date", "date", { required: true, title: "Disposal date" }),
  f("reason", "textarea", { required: true, title: "Disposal reason" }),
  f("proceedsMinor", "money", { title: "Proceeds (sale amount)" }),
  f("proceedsAccountId", "select", { lookup: "accounts", title: "Proceeds received into", hint: "Bank / cash or receivable account. Leave blank for scrapping." }),
  f("depreciateToDate", "checkbox", { title: "Depreciate up to the disposal date first" }),
];
actionSchemas["assets/split"] = [f("date", "date", { required: true }), f("quantity", "number", { required: true, title: "Units to split off" }), f("name", "text", { title: "Description of the split asset" })];
actionSchemas["assets/transfer"] = [f("date", "date", { required: true }), f("branchId", "select", { lookup: "branches", title: "New branch" }), f("location", "text", { title: "New location" }), f("department", "text", { title: "New division / department" }), f("custodian", "text", { title: "New custodian" }), f("reason", "textarea", { title: "Reason" })];
actionSchemas["assets/depreciate"] = [f("date", "date", { required: true, title: "Depreciate through the month of" })];
// Cash management
schemas.bankAccounts.forEach((x) => { if (x.key === "glAccountId") x.title = "GL cash account"; });
schemas.cashTransactions = [
  f("bankAccountId", "select", { lookup: "bankAccounts", required: true, title: "Cash account" }),
  f("entryTypeId", "select", { lookup: "entryTypes", required: true, title: "Entry type" }),
  f("date", "date", { required: true }),
  f("amountMinor", "money", { required: true, title: "Amount" }),
  f("paymentMethod", "select", { options: ["TRANSFER", "CHEQUE", "CASH", "CARD", "DIRECT_DEBIT"], title: "Payment method" }),
  f("reference", "text", { title: "Bank reference / slip no.", hint: "Outgoing cheques take the next number from the cheque book." }),
  f("payee", "text", { title: "Paid to / received from" }),
  f("description", "text", { title: "Description" }),
  f("offsetAccountId", "select", { lookup: "accounts", title: "Offset account (blank: from entry type)" }),
];
schemas.fundTransfers = [
  f("fromBankAccountId", "select", { lookup: "bankAccounts", required: true, title: "From cash account" }),
  f("toBankAccountId", "select", { lookup: "bankAccounts", required: true, title: "To cash account" }),
  f("date", "date", { required: true }),
  f("amountMinor", "money", { required: true, title: "Amount" }),
  f("reference", "text", { title: "Transfer reference" }),
  f("description", "text"),
];
actionSchemas["cashTransactions/void"] = [f("date", "date", { required: true }), f("reason", "textarea", { required: true })];
// Deferrals: deferral code and source bill.
schemas.deferrals.unshift(f("deferralCodeId", "select", { lookup: "deferralCodes", title: "Deferral code", hint: "Fills the deferral and recognition accounts." }));
schemas.deferrals.push(f("sourceDocumentId", "select", { lookup: "documents", title: "From bill / invoice (already posted to the deferral account)" }));
for (const k of ["balanceAccountId", "recognitionAccountId", "offsetAccountId"]) { const x = schemas.deferrals.find((y) => y.key === k); if (x) x.required = false; }
// Inventory receipts / issues use reason codes.
schemas.adjustment = schemas.adjustment.map((x) => (x.key === "offsetAccountId" ? { ...x, required: false, title: "Offset account (blank: from reason code)" } : x));
schemas.adjustment.splice(4, 0, f("reasonCodeId", "select", { lookup: "reasonCodes", title: "Reason code", hint: "Picks the GL account: e.g. ISSUE for forklift repairs." }));
// Journals are pure GL entries: money in or out of a cash account is a cash transaction or fund transfer.
const BANK_ONLY = ["paymentMethod", "bankRef", "payerPayeeReference", "chequeNumber", "draweeBankCode", "duplicateOverrideReason"];
schemas.journal = (schemas.journal || []).filter((x) => !BANK_ONLY.includes(x.key));
const CASH_ACTIONS = /^(credits\/refund|advances\/refund|cheques\/|settlements\/|paymentPlans\/|posSessions\/close)/;
for (const [key, fields] of Object.entries(actionSchemas))
  if (!CASH_ACTIONS.test(key)) actionSchemas[key] = fields.filter((x) => !["bankRef", "paymentMethod"].includes(x.key));
for (const [key, fields] of Object.entries(actionSchemas)) schemas["action:" + key] = fields;
for (const k of ["credits", "advances", "applications"]) schemas[`action:${k}/reverse`] = actionSchemas[`${k}/reverse`] = [f("date", "date", { required: true }), f("reason", "textarea", { required: true })];
for (const k of ["reopen", "cancel"]) schemas[`action:productionBatches/${k}`] = actionSchemas[`productionBatches/${k}`] = [f("date", "date", { required: true }), f("reason", "textarea", { required: true })];
schemas["action:faDepreciationRuns/reverse"] = actionSchemas["faDepreciationRuns/reverse"] = [f("reason", "textarea", { required: true })];
// Screens
Object.assign(views, {
  "vat-returns": { resource: "vatReturns" }, "cheque-register": { resource: "bankAccounts" }, "ar-statement": { resource: "documents" }, "ap-statement": { resource: "documents" },
  "fa-depreciation": { resource: "assets" },
  "fa-convert": { resource: "assets" },
  "fa-reports": { resource: "assets" },
  "ar-write-off": { resource: "arWriteOffs" },
  "ar-ageing": { resource: "documents" },
  "ap-ageing": { resource: "documents" },
  "ar-balance-gl": { resource: "documents" },
  "ap-balance-gl": { resource: "documents" },
  "run-recognition": { resource: "deferrals" },
  "data-import": { resource: "imports" },
} as Record<string, View>);
modules.push({
  group: "ERP set-up and processes",
  items: [
    ["customerClasses", "Customer classes"],
    ["vendorClasses", "Vendor classes"],
    ["paymentMethods", "Payment methods"],
    ["entryTypes", "Entry types (bank charges, interest…)"],
    ["cashTransactions", "Cash transactions"],
    ["fundTransfers", "Fund transfers"],
    ["reasonCodes", "Reason codes"],
    ["itemClasses", "Item classes"],
    ["deferralCodes", "Deferral codes"],
    ["run-recognition", "Run deferral recognition"],
    ["fa-depreciation", "Calculate depreciation"],
    ["fa-convert", "Convert purchases to assets"],
    ["fa-reports", "Fixed asset reports"],
    ["faTransactions", "Fixed asset transactions"],
    ["faDepreciationRuns", "Depreciation runs"],
    ["ar-write-off", "Write off small balances (AR)"],
    ["arWriteOffs", "Balance write-offs (AR)"],
    ["ar-ageing", "AR ageing (brackets)"],
    ["ar-statement", "Customer statement"],
    ["ap-statement", "Supplier statement"],
    ["vat-returns", "VAT returns"],
    ["cheque-register", "Cheque register"],
    ["ap-ageing", "AP ageing (brackets)"],
    ["ar-balance-gl", "AR balance by GL account"],
    ["ap-balance-gl", "AP balance by GL account"],
    ["data-import", "Data import (Excel / CSV)"],
  ],
});
for (const g of modules) for (const it of g.items) {
  if (it[0] === "assetCategories") it[1] = "Fixed asset classes";
  if (it[0] === "assets") it[1] = "Fixed assets";
  if (it[0] === "bankAccounts") it[1] = "Cash accounts (bank & petty cash)";
  if (it[0] === "master-import") it[1] = "Master CSV import (legacy)";
  if (it[0] === "bank") it[1] = "Bank deposits & withdrawals (legacy)";
}

// ---------------- Platform (2.0) ----------------
Object.assign(views, {
  tenants: { resource: "tenants" },
  "users-access": { resource: "roles" },
  features: { resource: "controlSettings" },
  "my-approvals": { resource: "approvals" },
  implementation: { resource: "companies" },
} as Record<string, View>);
modules.push({
  group: "Platform",
  items: [
    ["tenants", "Tenants (client databases)"],
    ["roles", "Roles"],
    ["features", "Modules"],
    ["company-branding", "Branding"],
    ["account-mapping", "Account mapping"],
    ["approvalMaps", "Approval flows"],
    ["my-approvals", "My approvals"],
    ["automationSchedules", "Automation schedules"],
  ],
});
for (const g of modules) for (const it of g.items) {
  if (it[0] === "approvals") it[1] = "Approval history";
  if (it[0] === "users") it[1] = "Users";
}

// ---------------- Cheque printing and payment methods (2.1) ----------------
const mm = (key: string, title: string) => f(key, "number", { title: `${title} (mm)` });
schemas.chequeLayouts = [
  ...codeName,
  mm("widthMm", "Leaf width"), mm("heightMm", "Leaf height"),
  mm("offsetXmm", "Printer calibration: move right"), mm("offsetYmm", "Printer calibration: move down"),
  f("fontSizePt", "number", { title: "Font size (pt)" }), f("dateFontSizePt", "number", { title: "Date font size (pt)" }),
  f("dateFormat", "select", { options: ["DDMMYY", "DDMMYYYY"], title: "Date boxes" }),
  mm("dateXmm", "Date: first day box from left"), mm("dateYmm", "Date: from top"), mm("datePitchMm", "Date: box spacing"), mm("yearXmm", "Date: first year box from left"),
  f("printCrossing", "checkbox", { title: "Print A/C PAYEE crossing" }), f("crossingText", "text", { title: "Crossing text" }), mm("crossingXmm", "Crossing from left"), mm("crossingYmm", "Crossing from top"), mm("crossingWidthMm", "Crossing width"),
  mm("payeeXmm", "Payee from left"), mm("payeeYmm", "Payee from top"), mm("payeeWidthMm", "Payee width"),
  mm("wordsXmm", "Amount in words: from left"), mm("wordsYmm", "Amount in words: from top"), mm("wordsWidthMm", "Amount in words: first line width"), mm("words2Xmm", "Amount in words: second line from left"), mm("words2Ymm", "Amount in words: second line from top"),
  mm("figuresXmm", "Amount in figures: right edge from left"), mm("figuresYmm", "Amount in figures: from top"),
  f("printDrawer", "checkbox", { title: "Print company name under the amount" }), mm("drawerXmm", "Company name: centre from left"), mm("drawerYmm", "Company name: from top"),
  f("printVoucher", "checkbox", { title: "Print payment voucher number" }), mm("voucherYmm", "Voucher number: from top"),
  f("printSignature", "checkbox", { title: "Print signature line" }), f("signatureLabel", "text", { title: "Signature label" }), mm("signatureXmm", "Signature: centre from left"), mm("signatureYmm", "Signature: from top"), mm("signatureWidthMm", "Signature line width"), mm("signatureLabelXmm", "Signature label: centre from left"),
  f("isActive", "checkbox"),
];
schemas.bankAccounts.push(f("chequeLayoutId", "select", { lookup: "chequeLayouts", title: "Cheque layout", hint: "How cheques from this account print. Cheque book numbers are set in Bank reconciliation › Settings." }));
schemas.suppliers.push(f("chequePayeeName", "text", { title: "Name to print on cheques", hint: "Blank: the supplier name." }));
// Payment methods come from Cash management › Payment methods (each has a means: cash, cheque, transfer…).
const pmSelect = () => f("paymentMethod", "select", { lookup: "paymentMethods", valueKey: "code", title: "Payment method", hint: "CHEQUE takes the next number from the bank's cheque book and can be printed after posting." });
for (const k of ["settlements", "foreign-settlement", "advances", "cashTransactions", "paymentPlans"]) if (schemas[k]) schemas[k] = schemas[k].map((x) => (x.key === "paymentMethod" ? pmSelect() : x));
for (const k of Object.keys(actionSchemas)) actionSchemas[k] = actionSchemas[k].map((x) => (x.key === "paymentMethod" ? pmSelect() : x));
for (const [key, fields] of Object.entries(actionSchemas)) schemas["action:" + key] = fields;
modules.push({ group: "Cheques", items: [["chequeLayouts", "Cheque layouts"], ["cheques", "Cheque entries"], ["chequePrints", "Cheque print log"]] });

// ---------------- 2.2: bins inside warehouses, adjustment requests, SSCL ----------------
schemas.bins = [
  f("warehouseId", "select", { lookup: "warehouses", required: true, title: "Warehouse" }),
  f("code", "text", { required: true, hint: "Short label printed on the shelf, e.g. SR-DISPLAY, ST-A1, QC" }),
  f("name", "text", { required: true, hint: "Include the warehouse so pick-lists read clearly, e.g. CMB showroom display" }),
  f("binType", "select", { options: ["RECEIVING", "STORAGE", "DISPLAY", "QC", "DAMAGED", "DISPATCH"], required: true, title: "Bin type", hint: "Receipts land in RECEIVING; QC and DAMAGED are never picked for sales automatically" }),
  f("pickOrder", "number", { title: "Pick order", hint: "Lower is picked first for items without serials" }),
  f("notes", "textarea"),
  f("isActive", "checkbox"),
];
schemas["bin-move"] = [
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  f("itemId", "select", { lookup: "items", required: true }),
  f("fromBinId", "select", { lookup: "bins", required: true, title: "From bin" }),
  f("toBinId", "select", { lookup: "bins", required: true, title: "To bin" }),
  f("quantity", "number", { required: true }),
  f("date", "date", { required: true }),
  f("reason", "text", { hint: "e.g. Put-away, refill display, send to inspection" }),
  f("tags", "textarea", { hint: "Serial or lot numbers being moved: one per line as serial,1" }),
];
schemas.adjustment.push(f("binId", "select", { lookup: "bins", title: "Bin (optional)", hint: "Only for warehouses with bins; blank = receiving bin / pick order" }));
schemas.transfer.push(f("fromBinId", "select", { lookup: "bins", title: "From bin (optional)" }), f("toBinId", "select", { lookup: "bins", title: "To bin (optional)", hint: "Blank = the receiving bin of the destination" }));
schemas.stockAdjustments = [
  f("itemId", "select", { lookup: "items", required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  f("binId", "select", { lookup: "bins", title: "Bin (optional)" }),
  f("date", "date", { required: true }),
  f("quantity", "number", { required: true, hint: "Negative = write-off / shortage; positive = found stock" }),
  f("valueMinor", "money", { title: "Value (only for positive quantities)" }),
  acct("offsetAccountId"),
  f("reason", "textarea", { required: true }),
  f("tags", "textarea", { hint: "Serial or lot numbers: one per line as serial,1" }),
];
schemas["sscl-accrual"] = [
  f("month", "period", { required: true, title: "Period" }),
  f("date", "date", { required: true, hint: "Journal date, normally the month end" }),
  f("rateBasisPoints", "percent", { title: "Rate %" }),
];
schemas.binMoves = [f("date", "date"), f("itemId", "select", { lookup: "items" }), f("binId", "select", { lookup: "bins" }), f("tag", "text"), f("quantity4", "number"), f("reference", "text")];
schemas.ssclAccruals = [f("month", "period", { title: "Period" }), f("rateBasisPoints", "percent", { title: "Rate %" }), f("turnoverMinor", "money"), f("amountMinor", "money"), f("date", "date"), f("status", "text")];
modules.push({ group: "Bins & locations", items: [["bins", "Bins"], ["bin-stock", "Where is it? (bin & serial)"], ["bin-move", "Bin move / put-away"], ["binMoves", "Bin movement log"], ["stockAdjustments", "Adjustment requests"], ["sscl-accrual", "SSCL accrual"], ["ssclAccruals", "SSCL accruals"]] });
actionSchemas["stockAdjustments/cancel"] = [f("reason", "textarea", { required: true })];
schemas["action:stockAdjustments/cancel"] = actionSchemas["stockAdjustments/cancel"];
schemas.grn.push(f("binId", "select", { lookup: "bins", title: "Put into bin (optional)", hint: "Blank = the warehouse's RECEIVING bin" }));
schemas.fulfillments.push(f("binId", "select", { lookup: "bins", title: "Bin (optional)" }));

// ---------------- 2.6: one Reference everywhere; reconciliation keeps to its own screen ----------------
const REC_ONLY = ["payerPayeeReference", "chequeNumber", "draweeBankCode", "duplicateOverrideReason", "mandateNumber", "bankPayerNames"];
const tidy = (fields: Field[]) => {
  const own = fields.some((x) => x.key === "reference");
  return fields.filter((x) => !REC_ONLY.includes(x.key) && !(x.key === "bankRef" && own)).map((x) => (x.key === "bankRef" ? { ...x, title: "Reference", required: false, hint: undefined } : x));
};
for (const k of Object.keys(schemas)) if (k !== "bankAccounts") schemas[k] = tidy(schemas[k]);
for (const k of Object.keys(actionSchemas)) actionSchemas[k] = tidy(actionSchemas[k]);
for (const g of modules) for (const it of g.items) { if (it[0] === "bank-recon") it[1] = "Detailed matching"; if (it[0] === "bankLines") it[1] = "Statement lines"; if (it[0] === "automationSchedules") it[1] = "Automations"; }
modules.push({ group: "Automation", items: [["bank-tick", "Tick off by hand"], ["mailOutbox", "E-mails"]] });
Object.assign(views, { "bank-tick": { resource: "bankAccounts" } } as Record<string, View>);
schemas.journal.push(f("auditAdjustment", "checkbox", { title: "Audit adjustment" }));
