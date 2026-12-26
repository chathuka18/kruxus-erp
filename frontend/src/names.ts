// Records point at each other by number. These turn the pointer into the code and name of
// the record, for the record screen and for every list.
import { label, money, Row } from "./client";
import { fiscalCompany, monthOf } from "./fiscal";
const REFS: Record<string, string> = {
  itemId: "items", fgItemId: "items", warehouseId: "warehouses", fromWarehouseId: "warehouses", toWarehouseId: "warehouses", outputWarehouseId: "warehouses", defaultWarehouseId: "warehouses", binId: "bins", fromBinId: "bins", toBinId: "bins",
  taxRateId: "taxRates", defaultTaxRateId: "taxRates", customerId: "customers", supplierId: "suppliers", preferredSupplierId: "suppliers", documentId: "documents", originalDocumentId: "documents", invoiceId: "documents", repeatOfId: "documents", orderId: "orders", purchaseOrderId: "orders", convertedId: "orders",
  settlementId: "settlements", creditId: "credits", advanceId: "advances", fulfillmentId: "fulfillments", requisitionId: "requisitions", rfqId: "rfqs", quotationId: "supplierQuotes", selectedQuotationId: "supplierQuotes", categoryId: "assetCategories", assetId: "assets", splitFromId: "assets", itemClassId: "itemClasses", entryTypeId: "entryTypes",
  bankAccountId: "bankAccounts", fromBankAccountId: "bankAccounts", toBankAccountId: "bankAccounts", reasonCodeId: "reasonCodes", deferralCodeId: "deferralCodes", branchId: "branches", fromBranchId: "branches", toBranchId: "branches", costCenterId: "costCenters", jobId: "jobs", resourceId: "resources", roleId: "roles", bomId: "boms",
  journalId: "journals", reversalJournalId: "journals", capitalizationJournalId: "journals", existingJournalId: "journals", repairId: "repairs", sessionId: "posSessions", posSessionId: "posSessions", posSaleId: "posSales", stockCountId: "stockCounts", productionBatchId: "productionBatches", bankLineId: "bankLines", matchId: "bankMatches", reconId: "bankReconSessions",
  managerUserId: "users", fromUserId: "users", toUserId: "users", userId: "users", ownerId: "users",
};
export function kindOf(key: string, row: Row = {}, kind = ""): string | null {
  if (key === "partyId") return /^AP|PURCHASE/.test(String(row.kind || "")) || row.supplierId ? "suppliers" : "customers";
  if (key === "classId") return kind === "suppliers" ? "vendorClasses" : "customerClasses";
  if (key === "parentId") return kind;
  if (key === "entityId") return row.recordTable || ({ DOCUMENT: "documents", ORDER: "orders", JOURNAL: "expenses", BANK: "expenses", RECONCILIATION: "bankReconciliations" } as Row)[row.entityType] || null;
  if (REFS[key]) return REFS[key];
  if (/AccountId$/.test(key) || key === "accountId") return "accounts";
  if (/JournalId$/.test(key)) return "journals";
  if (/UserId$/.test(key) || (/[a-z]By$/.test(key) && !/^(sort|order|group)By$/.test(key))) return "users";
  return null;
}
export const nameFor = (r: Row | undefined) => (r ? r.fullName || [r.number || r.batchNumber || r.code, r.name || (r.number || r.batchNumber || r.code ? "" : r.memo || r.reference || (r.fiscalYear ? String(r.fiscalYear) : r.date))].filter(Boolean).join(" ") : "");
export function linkOf(data: Row, key: string, value: any, row: Row = {}, kind = ""): { kind: string; record: Row; text: string } | null {
  const k = typeof value === "number" || /^\d+$/.test(String(value)) ? kindOf(key, row, kind) : null;
  const record = k && ((data[k] || (k === "jobs" ? data.jobRefs : null) || []) as Row[]).find((x) => x.id === Number(value));
  return record ? { kind: k!, record, text: nameFor(record) || "" } : null;
}
export const percent = (v: any) => `${Number(v || 0) / 100}%`;
export const isPointer = (key: string) => /(?:^|[a-z])Ids?$/.test(key) && key !== "certificateId";
// lists without their own columns: names in place of numbers, percentages in place of basis points
export function readable(rows: Row[], data: Row, kind: string): Row[] {
  const maps = new Map<string, Map<number, Row>>(), find = (k: string, id: number) => { if (!maps.has(k)) maps.set(k, new Map(((data[k] || []) as Row[]).map((r) => [r.id, r]))); return maps.get(k)!.get(id); };
  return rows.map((r) => {
    const out: Row = {};
    for (const [k, v] of Object.entries(r)) {
      if (["companyId", "version"].includes(k)) continue;
      if (k === "id") { out.id = v; continue; }
      if (/BasisPoints$/.test(k)) { out[k.replace(/BasisPoints$/, "Percent")] = v == null ? "" : percent(v); continue; }
      if (k === "month" && /^\d{4}-\d{2}$/.test(String(v))) { out.period = monthOf(fiscalCompany(), v + "-15").code; continue; }
      const ref = kindOf(k, r, kind);
      if (ref && (typeof v === "number" || /^\d+$/.test(String(v ?? "")))) { const x = find(ref, Number(v)); if (x) out[k.replace(/Id$/, "").replace(/^party$/, "name")] = nameFor(x); continue; }
      if (isPointer(k)) { if (Array.isArray(v) && v.length && REFS[k.replace(/s$/, "")]) out[k.replace(/Ids$/, "s")] = v.map((id) => nameFor(find(REFS[k.replace(/s$/, "")], id))).filter(Boolean).join(", "); continue; }
      if (ref) continue;
      out[k] = v;
    }
    return out;
  });
}
export const fieldLabel = (k: string) => label(k.replace(/Minor$/, "").replace(/BasisPoints$/, " %").replace(/Ids?$/, ""));
export { money };
