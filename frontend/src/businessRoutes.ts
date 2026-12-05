export const businessRoutes: Record<
  string,
  {
    view: string;
    title: string;
    module: string;
    side?: string;
    reportGroup?: string;
    reportKind?: string;
    defaults?: Record<string, any>;
  }
> = {};
for (const side of ["ar", "ap"]) {
  const ar = side === "ar",
    module = ar ? "SALES" : "PURCHASES",
    prefix = ar ? "AR" : "AP";
  for (const [suffix, view, title, kind] of [
    [
      "documents",
      "documents",
      ar ? "Invoices (AR)" : "Bills (AP)",
      ar ? "AR_INVOICE" : "AP_BILL",
    ],
    [
      "payments",
      "settlements",
      ar ? "Receipts (AR)" : "Payments (AP)",
      ar ? "AR_RECEIPT" : "AP_PAYMENT",
    ],
    [
      "foreign-payments",
      "foreign-settlement",
      ar ? "Foreign receipts (AR)" : "Foreign payments (AP)",
      ar ? "AR_RECEIPT" : "AP_PAYMENT",
    ],
    [
      "credits",
      "credits",
      ar ? "Credit applications (AR)" : "Debit applications (AP)",
      prefix + "_CREDIT",
    ],
    [
      "advances",
      "advances",
      ar ? "Prepayments (AR)" : "Prepayments (AP)",
      prefix + "_ADVANCE",
    ],
    [
      "credit-memos",
      "memos",
      ar ? "Credit memos (AR)" : "Credit memos (AP)",
      prefix + "_CREDIT_MEMO",
    ],
    [
      "debit-memos",
      "memos",
      ar ? "Debit memos (AR)" : "Debit memos (AP)",
      prefix + "_DEBIT_MEMO",
    ],
    [
      "reports",
      "report-catalog",
      ar ? "Receivables reports" : "Payables reports",
      null,
    ],
  ] as const)
    businessRoutes[side + "-" + suffix] = {
      view,
      title,
      module,
      side: prefix,
      defaults: kind ? { kind } : undefined,
    };
}
businessRoutes["ar-cash-sale"] = {
  view: "pos",
  title: "Cash sales (AR)",
  module: "SALES",
  side: "AR",
  defaults: { kind: "AR_INVOICE" },
};

for (const [id, title, reportGroup] of [
  ["inventory", "Inventory reports", "Inventory"],
  ["finance", "Financial statements", "Financial Statements"],
  ["banking", "Banking reports", "Banking"],
  ["tax", "Tax reports", "Tax (VAT)"],
  ["sales", "Sales reports", "Sales"],
  ["purchasing", "Purchasing reports", "Purchasing & Payables"],
])
  businessRoutes[id + "-reports"] = {
    view: "report-catalog",
    title,
    module: "REPORTS",
    reportGroup,
  };
businessRoutes["pos-reports"] = {
  view: "reports",
  title: "Point of sale reports",
  module: "REPORTS",
  reportKind: "pos-daily",
};
