// Explicit list columns for the main inquiry screens, so amounts, balances and
// party names always show (Acumatica-style generic inquiries).
import { Row } from "./client";
import type { Column } from "./Grid";

const partyKinds = new Set(["documents", "settlements", "credits", "advances", "orders", "fulfillments", "dispatches", "applications", "requisitions"]);
export function enrich(resource: string, rows: Row[], data: Row): Row[] {
  if (["jobs", "jobBudgets", "ious", "timesheets", "jobIssues", "jobAllocations"].includes(resource)) {
    const cust = new Map((data.customers || []).map((c: Row) => [c.id, c.name]));
    const users = new Map((data.users || data.people || []).map((u: Row) => [u.id, u.fullName]));
    const jobs = new Map((data.jobs || []).map((j: Row) => [j.id, j]));
    return rows.map((r) => ({ ...r, customerName: r.customerId ? cust.get(r.customerId) : resource === "jobs" ? "Internal" : "", managerName: users.get(r.managerUserId) || "", parentNumber: (jobs.get(r.parentId) as any)?.number || "", jobName: r.jobId ? `${(jobs.get(r.jobId) as any)?.number || r.jobNumber || ""} ${(jobs.get(r.jobId) as any)?.name || ""}`.trim() : "", lineCount: (r.lines || []).length }));
  }
  if (["stockAdjustments", "bins", "binMoves"].includes(resource)) {
    const it = new Map((data.items || []).map((c: Row) => [c.id, c])), wh = new Map((data.warehouses || []).map((c: Row) => [c.id, c])), bn = new Map((data.bins || []).map((c: Row) => [c.id, c]));
    return rows.map((r) => ({ ...r, itemCode: (it.get(r.itemId) as any)?.code || "", itemName: (it.get(r.itemId) as any)?.name || "", warehouseCode: (wh.get(r.warehouseId) as any)?.code || "", binCode: (bn.get(r.binId) as any)?.code || "", serials: (r.tags || []).map((t: Row) => t.tag).join(", ") || r.tag || "", qty: r.quantity4 != null ? r.quantity4 / 10000 : r.quantity }));
  }
  if (resource === "journals") return rows.map((r) => ({ ...r, sourceLabel: String(r.sourceType || "").replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase()) }));
  if (!partyKinds.has(resource) && !["productionBatches", "priceLists", "stocks", "accounts", "items", "customers"].includes(resource)) return rows;
  const customers = new Map((data.customers || []).map((c: Row) => [c.id, c]));
  const suppliers = new Map((data.suppliers || []).map((c: Row) => [c.id, c]));
  const items = new Map((data.items || []).map((c: Row) => [c.id, c]));
  const stores = new Map((data.warehouses || []).map((c: Row) => [c.id, c]));
  const accounts = new Map((data.accounts || []).map((c: Row) => [c.id, c]));
  const docs = new Map((data.documents || []).map((c: Row) => [c.id, c]));
  return rows.map((r) => {
    const ap = String(r.kind || "").startsWith("AP") || r.kind === "PURCHASE";
    const party: any = (ap ? suppliers : customers).get(r.partyId);
    const out: Row = { ...r };
    if (partyKinds.has(resource)) { out.partyCode = party?.code || ""; out.partyName = party?.name || ""; }
    if (resource === "documents") {
      out.typeLabel = ({ INVOICE: "Invoice", DEBIT_MEMO: "Debit memo", CASH_SALE: "Cash sale", BILL: "Bill", CREDIT_ADJ: "Credit adjustment" } as Row)[r.docType || (ap ? "BILL" : "INVOICE")];
      out.paidMinor = r.status === "POSTED" ? r.totalMinor - (r.outstandingMinor || 0) : 0;
      out.dispatch = r.dispatchStatus || (r.kind === "AR_INVOICE" ? "—" : "");
    }
    if (resource === "credits") out.againstNumber = r.documentNumber || (docs.get(r.documentId) as any)?.number || "";
    if (resource === "settlements") out.methodLabel = r.paymentMethod || r.payment_method || "";
    if (resource === "productionBatches") out.fgItem = `${r.fgItemCode || ""} ${r.fgItemName || ""}`.trim();
    if (resource === "priceLists") { const it: any = items.get(r.itemId); out.itemName = it ? `${it.code} — ${it.name}` : ""; }
    if (resource === "stocks") { const it: any = items.get(r.itemId), st: any = stores.get(r.warehouseId); out.itemCode = it?.code; out.itemName = it?.name; out.unitOfMeasure = it?.unitOfMeasure; out.store = st?.code; }
    if (resource === "accounts") { const p: any = accounts.get(r.parentId); out.parentCode = p ? `${p.code} ${p.name}` : ""; }
    if (resource === "items") { const st: any = stores.get(r.defaultWarehouseId); out.defaultStore = st?.code || ""; }
    if (resource === "customers") {
      const open = (data.documents || []).filter((d: Row) => d.kind === "AR_INVOICE" && d.partyId === r.id && d.status === "POSTED");
      out.balanceMinor = open.reduce((n: number, d: Row) => n + (d.outstandingMinor || 0), 0);
    }
    return out;
  });
}
const c = (key: string, label: string, type: Column["type"] = "text", extra: Partial<Column> = {}): Column => ({ key, label, type, scale: type === "money" ? 100 : 1, ...extra });
const status = (opts: string[]) => c("status", "Status", "text", { options: opts });
export function columnsFor(view: string, resource: string, company: Row): Column[] | undefined {
  const docCols = (ar: boolean) => [
    c("number", "Number"), ...(ar ? [c("taxInvoiceNumber", "Tax invoice No.")] : []), c("typeLabel", "Type", "text", { options: ar ? ["Invoice", "Debit memo", "Cash sale"] : ["Bill", "Credit adjustment"] }), c("date", "Date", "date"), c("dueDate", "Due date", "date"),
    c("partyCode", ar ? "Customer ID" : "Supplier ID"), c("partyName", ar ? "Customer" : "Supplier"), c("externalRef", ar ? "Customer ref." : "Supplier invoice"),
    status(["DRAFT", "POSTED", "REVERSED", "VOID"]), c("currencyCode", "Currency"), c("netMinor", "Net amount", "money"), c("taxMinor", "Tax", "money"), c("totalMinor", "Amount", "money"), c("outstandingMinor", "Balance", "money"),
    ...(ar ? [c("dispatch", "Dispatch", "text", { options: ["—", "PENDING", "PARTIAL", "DISPATCHED"] })] : []), c("id", "ID", "number"),
  ];
  switch (view) {
    case "stockAdjustments":
      return [c("number", "Number"), c("date", "Date", "date"), c("itemCode", "Item"), c("itemName", "Name"), c("warehouseCode", "Warehouse"), c("binCode", "Bin"), c("serials", "Serials / lots"), c("qty", "Quantity", "number"), c("estimatedValueMinor", "Value (est.)", "money"), c("reason", "Reason"), status(["DRAFT", "POSTED", "CANCELLED"]), c("id", "ID", "number")];
    case "bins":
      return [c("warehouseCode", "Warehouse"), c("code", "Bin"), c("name", "Name"), c("binType", "Type", "text", { options: ["RECEIVING", "STORAGE", "DISPLAY", "QC", "DAMAGED", "DISPATCH"] }), c("pickOrder", "Pick order", "number"), c("isActive", "Active"), c("id", "ID", "number")];
    case "binMoves":
      return [c("date", "Date", "date"), c("itemCode", "Item"), c("warehouseCode", "Warehouse"), c("binCode", "Bin"), c("serials", "Serial / lot"), c("qty", "Quantity", "number"), c("reference", "Reference"), c("id", "ID", "number")];
    case "ar-invoices": case "ar-cash-sales": return docCols(true);
    case "ap-bills": return docCols(false);
    case "documents": return [...docCols(true).slice(0, 2), c("kind", "Ledger", "text", { options: ["AR_INVOICE", "AP_BILL"] }), ...docCols(true).slice(2)];
    case "ar-receipts": case "ap-payments": case "settlements":
      return [c("number", "Number"), c("date", "Date", "date"), c("partyCode", "Party ID"), c("partyName", view === "ap-payments" ? "Supplier" : "Customer"), c("methodLabel", "Method"), c("bank_ref", "Bank reference"), status(["POSTED", "REVERSED"]), c("totalMinor", "Amount", "money"), c("allocatedMinor", "Applied to documents", "money"), c("unappliedMinor", "Prepayment", "money"), c("reference", "Reference"), c("id", "ID", "number")];
    case "ar-credits": case "ap-debits": case "credits":
      return [c("number", "Number"), c("date", "Date", "date"), c("againstNumber", view === "ap-debits" ? "Against bill" : "Against invoice"), c("partyName", view === "ap-debits" ? "Supplier" : "Customer"), c("reason", "Reason"), status(["POSTED"]), c("totalMinor", "Amount", "money"), c("appliedMinor", "Applied", "money"), c("availableMinor", "Available", "money"), c("refundedMinor", "Refunded", "money"), c("id", "ID", "number")];
    case "ar-prepayments": case "ap-prepayments": case "advances":
      return [c("number", "Number"), c("date", "Date", "date"), c("partyName", view === "ap-prepayments" ? "Supplier" : "Customer"), c("reference", "Reference"), status(["POSTED", "REVERSED"]), c("totalMinor", "Amount", "money"), c("availableMinor", "Unapplied", "money"), c("id", "ID", "number")];
    case "ar-apply": case "ap-apply":
      return [c("number", "Number"), c("date", "Date", "date"), c("partyName", "Party"), c("totalMinor", "Applied", "money"), status(["POSTED"]), c("id", "ID", "number")];
    case "purchase-orders": case "sales-orders": case "orders":
      return [c("number", "Number"), c("kind", "Type", "text", { options: ["QUOTE", "SALES", "PURCHASE"] }), c("date", "Date", "date"), c("partyName", view === "purchase-orders" ? "Supplier" : "Party"), status(["DRAFT", "CONFIRMED", "PARTIALLY_INVOICED", "INVOICED", "PARTIAL", "FULFILLED", "SHORT_CLOSED", "CONVERTED", "CANCELLED"]), c("currencyCode", "Currency"), c("totalMinor", "Amount", "money"), c("notes", "Notes"), c("id", "ID", "number")];
    case "grn": case "bill-from-grn":
      return [c("number", "GRN"), c("date", "Date", "date"), c("orderNumber", "PO"), c("partyName", "Supplier"), c("externalRef", "Delivery note"), c("billingStatus", "Billing", "text", { options: ["UNBILLED", "BILLED"] }), c("billNumber", "Bill"), c("totalMinor", "Value (net)", "money"), c("id", "ID", "number")];
    case "dispatches":
      return [c("number", "GIN"), c("date", "Date", "date"), c("invoiceNumber", "Invoice"), c("partyName", "Customer"), c("vehicle", "Vehicle"), c("totalCostMinor", "Cost of sales", "money"), status(["POSTED"]), c("id", "ID", "number")];
    case "productionBatches":
      return [c("number", "Batch"), c("date", "Date", "date"), c("fgItem", "Finished good"), status(["DRAFT", "IN_PROGRESS", "COMPLETED", "CANCELLED"]), c("issuedKg", "RM issued (kg)", "number"), c("packsProduced", "Packs", "number"), c("wastageKg", "Wastage (kg)", "number"), c("unaccountedKg", "Unaccounted (kg)", "number"), c("yieldPct", "Yield %", "number"), c("wastagePct", "Wastage %", "number"), c("batchCostMinor", "Batch cost", "money"), c("costPerPackMinor", "Cost / pack", "money"), c("expiryDate", "Expiry", "date"), c("id", "ID", "number")];
    case "boms":
      return [c("code", "BOM"), c("name", "Name"), c("itemCode", "Produces"), c("outputQuantity", "Output qty", "number"), c("isActive", "Active", "boolean"), c("id", "ID", "number")];
    case "priceLists":
      return [c("itemName", "Item"), c("priceCategory", "Price category"), c("unitPriceMinor", "Price", "money"), c("effectiveFrom", "Effective from", "date"), status(["DRAFT", "APPROVED", "SUPERSEDED", "CANCELLED"]), c("notes", "Notes"), c("id", "ID", "number")];
    case "requisitions":
      return [c("number", "Number"), c("name", "Title"), c("date", "Date", "date"), c("neededDate", "Needed by", "date"), status(["DRAFT", "APPROVED", "ORDERED"]), c("totalMinor", "Estimated value", "money"), c("reason", "Reason"), c("id", "ID", "number")];
    case "customers":
      return [c("code", "Customer ID"), c("name", "Name"), c("category", "Category"), c("priceCategory", "Price category"), c("salesRep", "Sales rep"), c("phone", "Phone"), c("email", "Email"), c("termsDays", "Credit days", "number"), c("creditLimitMinor", "Credit limit", "money"), c("balanceMinor", "Balance", "money"), c("isActive", "Active", "boolean"), c("id", "ID", "number")];
    case "items":
      return [c("code", "Item ID"), c("name", "Description"), c("itemClass", "Class", "text", { options: ["RAW_MATERIAL", "PACKING", "FINISHED_GOOD", "TRADING", "CONSUMABLE", "SERVICE"] }), c("category", "Category"), c("unitOfMeasure", "UOM"), c("packWeight", "Pack weight", "number"), c("packWeightUom", "Pack unit"), c("trackingMode", "Batch tracking"), c("highValue", "High value", "boolean"), c("shelfLifeDays", "Shelf life", "number"), c("salesPriceMinor", "Sales price", "money"), c("defaultStore", "Default store"), c("isActive", "Active", "boolean"), c("id", "ID", "number")];
    case "journals":
      return [c("batchNumber", "GL batch"), c("module", "Module", "text", { options: ["AR", "AP", "CA", "FA", "IN", "MF", "SV", "PM", "TX", "GL", "PS"] }), c("entryDate", "Date", "date"), c("memo", "Description"), c("sourceLabel", "Source"), c("totalMinor", "Amount", "money"), c("status", "Status", "text", { options: ["POSTED"] })];
    case "accounts":
      return [c("code", "Account"), c("name", "Description"), c("accountType", "Type", "text", { options: ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"] }), c("parentCode", "Parent account"), c("reportGroup", "Statement line"), c("normalBalance", "Normal balance"), c("isCashAccount", "Cash", "boolean"), c("isActive", "Active", "boolean"), c("id", "ID", "number")];
    case "stocks":
      return [c("itemCode", "Item"), c("itemName", "Description"), c("store", "Store"), c("quantity", "Quantity", "number"), c("unitOfMeasure", "UOM"), c("valueMinor", "Value", "money"), c("id", "ID", "number")];
    case "jobs":
      return [c("number", "Job ID"), c("name", "Job name"), c("category", "Category"), c("customerName", "Customer"), c("managerName", "Project manager"), c("parentNumber", "Parent job"), status(["DRAFT", "PENDING_APPROVAL", "APPROVED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "FINANCIAL_CLOSURE", "CLOSED", "CANCELLED"]), c("startDate", "Start", "date"), c("endDate", "End", "date"), c("contractValueMinor", "Contract value", "money"), c("approvedBudgetMinor", "Approved budget", "money"), c("businessUnit", "SBU"), c("id", "ID", "number")];
    case "jobBudgets":
      return [c("jobName", "Job"), c("versionNo", "Version", "number"), status(["DRAFT", "SUBMITTED", "APPROVED", "SUPERSEDED", "REJECTED"]), c("revenueBudgetMinor", "Revenue budget", "money"), c("totalMinor", "Cost budget", "money"), c("reason", "Reason"), c("id", "ID", "number")];
    case "ious":
      return [c("number", "IOU"), c("employeeName", "Employee"), c("jobName", "Job"), c("requestDate", "Requested", "date"), c("disbursedDate", "Paid", "date"), status(["DRAFT", "PENDING_APPROVAL", "APPROVED", "DISBURSED", "SETTLING", "CLOSED", "REJECTED", "CANCELLED"]), c("requestedMinor", "Requested", "money"), c("disbursedMinor", "Paid out", "money"), c("settledMinor", "Settled", "money"), c("refundedMinor", "Refunded", "money"), c("balanceMinor", "Outstanding", "money"), c("purpose", "Purpose"), c("id", "ID", "number")];
    case "timesheets":
      return [c("number", "No."), c("date", "Date", "date"), c("jobName", "Job"), c("resourceName", "Resource"), c("activity", "Activity"), c("hours", "Hours", "number"), c("rateMinor", "Rate", "money"), c("costMinor", "Cost", "money"), status(["DRAFT", "APPROVED", "POSTED"]), c("id", "ID", "number")];
    case "jobIssues":
      return [c("number", "No."), c("date", "Date", "date"), c("kind", "Type", "text", { options: ["ISSUE", "RETURN"] }), c("jobName", "Job"), c("lineCount", "Lines", "number"), c("totalMinor", "Cost", "money"), status(["POSTED"]), c("notes", "Notes"), c("id", "ID", "number")];
    case "jobAllocations":
      return [c("number", "No."), c("date", "Date", "date"), c("memo", "Description"), c("category", "Category"), c("basis", "Basis"), c("lineCount", "Jobs", "number"), c("totalMinor", "Amount", "money"), status(["POSTED", "REVERSED"]), c("id", "ID", "number")];
    case "resources":
      return [c("code", "ID"), c("name", "Name"), c("resourceType", "Type", "text", { options: ["EMPLOYEE", "EQUIPMENT", "VEHICLE", "SUBCONTRACTOR"] }), c("department", "Department"), c("costRateMinor", "Cost / hour", "money"), c("billRateMinor", "Bill / hour", "money"), c("isActive", "Active", "boolean"), c("id", "ID", "number")];
    default: return undefined;
  }
}
