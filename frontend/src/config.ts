export type Field = {
  key: string;
  title?: string;
  type?: string;
  options?: string[];
  lookup?: string;
  required?: boolean;
  hint?: string;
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
  periods: [
    ...codeName,
    f("startDate", "date", { required: true }),
    f("endDate", "date", { required: true }),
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
    f("rateBasisPoints", "number", { required: true, hint: "1800 = 18%" }),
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
  approvalPolicies: [
    ...codeName,
    f("entityType", "select", {
      options: ["DOCUMENT", "ORDER", "JOURNAL", "BANK", "RECONCILIATION"],
      required: true,
    }),
    f("approverIds", "text", {
      required: true,
      hint: "Comma-separated user IDs in approval order. Creator/editor must be different.",
    }),
    f("isActive", "checkbox"),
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
      ["periods", "Fiscal periods"],
      ["journal", "Manual journals"],
      ["journals", "Posted journals"],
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
      ["approvalPolicies", "Approval policies"],
      ["approvals", "Approval inbox"],
      ["users", "Users and permissions"],
      ["audit", "Audit history"],
    ],
  },
];
export const title = (view: string) =>
  view === "search"
    ? "Search results"
    : modules.flatMap((g) => g.items).find(([id]) => id === view)?.[1] || view;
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
  f("supplierIds", "text", {
    required: true,
    hint: "At least three invited supplier IDs, separated by commas.",
  }),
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
schemas.yearCloses = [
  f("from", "date", { required: true }),
  f("to", "date", { required: true }),
  f("date", "date", {
    required: true,
    hint: "Closing entry posts to the next open fiscal period.",
  }),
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
    ["yearCloses", "Fiscal year closing"],
  );
modules
  .find((g) => g.group === "Banking")!
  .items.push(
    ["cheques", "Cheque register"],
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
schemas.companies = [
  f("name", "text", { required: true }),
  f("baseCurrency", "text", {
    required: true,
    hint: "Three-letter currency code. Immutable after creation.",
  }),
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
    ["companies", "Company settings"],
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
  f("partIndex", "number", { required: true, hint: "First part line = 0." }),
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

actionSchemas["bankLines/match"] = [
  f("journalId", "select", { lookup: "journals", required: true }),
  f("lineIndex", "number", { required: true, hint: "First journal line = 0." }),
];
schemas["action:bankLines/match"] = actionSchemas["bankLines/match"];

schemas.budgets.push(f("costCenterId", "select", { lookup: "costCenters" }));

modules
  .find((g) => g.group === "Banking")!
  .items.unshift(["bank-recon", "Bank reconciliation workspace"]);
for (const kind of [
  "settlements",
  "foreign-settlement",
  "bank",
  "journal",
  "advances",
  "pos",
  "posSales",
  "paymentPlans",
]) {
  schemas[kind]?.push(
    f("paymentMethod", "select", {
      options: ["TRANSFER", "CHEQUE", "CARD", "CASH_DEPOSIT", "DIRECT_DEBIT"],
    }),
    f("bankRef", "text", {
      title: "Bank Reference",
      hint: "Required for incoming payments and bank journals. Outgoing AP transfers are generated on save.",
    }),
    f("payerPayeeReference", "text", { title: "Payer / payee reference" }),
    f("chequeNumber", "text"),
    f("draweeBankCode", "text"),
    f("duplicateOverrideReason", "textarea", {
      hint: "Supervisor only; explain a duplicate reference in at least 10 characters.",
    }),
  );
}
for (const kind of ["customers", "suppliers"])
  schemas[kind].push(
    f("mandateNumber", "text"),
    f("bankPayerNames", "text", {
      hint: "Separate payer aliases with semicolons.",
    }),
  );

schemas.bank.push(
  f("toAmountMinor", "money", {
    title: "Destination currency amount",
    hint: "Required for transfers between different bank currencies.",
  }),
  f("fxAccountId", "select", { lookup: "accounts" }),
);
for (const [key, fields] of Object.entries(actionSchemas))
  if (!fields.some((f) => f.key === "bankRef")) {
    fields.push(
      f("bankRef", "text", { title: "Bank Reference" }),
      f("paymentMethod", "select", {
        options: ["TRANSFER", "CHEQUE", "CARD", "CASH_DEPOSIT", "DIRECT_DEBIT"],
      }),
    );
    schemas["action:" + key] = fields;
  }

schemas.suppliers.push(
  f("bankAccountNumber", "text", { title: "Supplier bank account number" }),
);

// Release 1.6: controlled masters and distinct AR/AP entry points.
schemas.units = [
  ...codeName,
  f("dimension", "select", {
    required: true,
    options: ["QUANTITY", "WEIGHT", "VOLUME", "LENGTH", "PACKAGING"],
  }),
  f("isActive", "checkbox"),
];
schemas.subaccounts = [...codeName, f("isActive", "checkbox")];
schemas.items.push(
  f("subaccountId", "select", {
    lookup: "subaccounts",
    title: "Default GL subaccount",
  }),
);
const unitField = schemas.items.find((x) => x.key === "unitOfMeasure")!;
Object.assign(unitField, {
  type: "select",
  required: true,
  options: ["UNIT", "KG", "G", "L", "ML", "M", "BOX", "PACK"],
});
schemas.memos = [
  f("kind", "select", {
    required: true,
    options: [
      "AR_CREDIT_MEMO",
      "AR_DEBIT_MEMO",
      "AP_DEBIT_MEMO",
      "AP_CREDIT_MEMO",
    ],
  }),
  f("partyId", "select", { required: true }),
  f("documentId", "select", {
    lookup: "documents",
    title: "Original invoice / bill",
  }),
  f("date", "date", { required: true }),
  f("dueDate", "date", { required: true }),
  f("warehouseId", "select", { lookup: "warehouses", required: true }),
  f("currencyCode", "select", {
    options: ["LKR", "USD", "EUR", "GBP", "AUD", "INR"],
  }),
  f("reason", "textarea", { required: true }),
  f("physicalReturn", "checkbox"),
];
schemas.settlements.push(
  f("amountMinor", "money", {
    title: "Receipt / payment total",
    hint: "Leave blank to use the allocation total. Excess is saved as an unapplied prepayment for later allocation.",
  }),
);
for (const fields of Object.values(schemas))
  for (const field of fields)
    if (["currencyCode", "baseCurrency"].includes(field.key)) {
      field.type = "select";
      field.options = [
        "LKR",
        "USD",
        "EUR",
        "GBP",
        "AUD",
        "INR",
        "NZD",
        "CAD",
        "SGD",
        "AED",
      ];
    }
modules
  .find((g) => g.group === "Inventory")!
  .items.push(["units", "Units of measure"]);
modules
  .find((g) => g.group === "Finance")!
  .items.push(["subaccounts", "GL subaccounts"]);
modules.find((g) => g.group === "Overview")!.items = modules
  .find((g) => g.group === "Overview")!
  .items.filter((x) => x[0] !== "search");
modules.push(
  {
    group: "Receivables",
    items: [
      ["ar-documents", "Invoices (AR)"],
      ["ar-payments", "Receipts (AR)"],
      ["ar-cash-sale", "Cash sales (AR)"],
      ["ar-credit-memos", "Credit memos (AR)"],
      ["ar-debit-memos", "Debit memos (AR)"],
      ["ar-credits", "Credit applications (AR)"],
      ["ar-advances", "Prepayments (AR)"],
      ["ar-reports", "Receivables reports"],
    ],
  },
  {
    group: "Payables",
    items: [
      ["ap-documents", "Bills (AP)"],
      ["ap-payments", "Payments (AP)"],
      ["ap-credit-memos", "Credit memos (AP)"],
      ["ap-debit-memos", "Debit memos (AP)"],
      ["ap-credits", "Debit applications (AP)"],
      ["ap-advances", "Prepayments (AP)"],
      ["ap-reports", "Payables reports"],
    ],
  },
);

schemas.accounts.push(
  f("financialCategory", "select", {
    options: [
      "REVENUE",
      "COST_OF_SALES",
      "OPERATING_EXPENSE",
      "OTHER_INCOME",
      "OTHER_EXPENSE",
    ],
  }),
);
schemas.approvalPolicies
  .find((x) => x.key === "entityType")!
  .options!.push("MEMO");
for (const g of modules)
  if (!["Receivables", "Payables"].includes(g.group))
    g.items = g.items.filter(
      ([id]) =>
        !["documents", "settlements", "credits", "advances"].includes(id),
    );

for (const side of ["ar", "ap"])
  modules
    .find((g) => g.group === (side === "ar" ? "Receivables" : "Payables"))!
    .items.push([
      side + "-foreign-payments",
      side === "ar" ? "Foreign receipts (AR)" : "Foreign payments (AP)",
    ]);
modules.push({
  group: "Workspace reports",
  items: [
    ["inventory-reports", "Inventory reports"],
    ["finance-reports", "Financial statements"],
    ["banking-reports", "Banking reports"],
    ["tax-reports", "Tax reports"],
    ["sales-reports", "Sales reports"],
    ["purchasing-reports", "Purchasing reports"],
    ["pos-reports", "Point of sale reports"],
  ],
});
for (const g of modules)
  if (!["Receivables", "Payables"].includes(g.group))
    g.items = g.items.filter(([id]) => id !== "foreign-settlement");

schemas.memos.push(
  f("gainLossAccountId", "select", {
    lookup: "accounts",
    title: "FX gain / loss account",
    hint: "Required when a credit adjusts a revalued foreign-currency document.",
  }),
);
