import { fail } from "./db.js";
import { date, num, positive, text, version, today } from "./values.js";
import * as d from "./domain.js";
export async function recurring(s, b) {
  const draft = await d.journalDraft(s, b);
  await s
    .collection("expenses")
    .deleteOne(
      { companyId: s.companyId, id: draft.id },
      { session: s.session },
    );
  date(b.nextDate);
  return s.add("recurring", {
    name: text(b.name, "Name"),
    date: b.date,
    nextDate: b.nextDate,
    dayOfMonth: Number(b.nextDate.slice(8, 10)),
    lines: draft.lines,
    memo: draft.memo,
    runs: [],
    status: "ACTIVE",
  });
}
export async function recurringRun(s, id, b) {
  const r = await s.get("recurring", id);
  date(b.date);
  if (b.date < r.nextDate) fail("Run date precedes the next scheduled date");
  const month = b.date.slice(0, 7);
  if (r.runs.includes(month))
    fail("Recurring journal already run in this month", 409);
  const j = await d.journal(s, b.date, r.memo, r.lines, "RECURRING", r.id);
  // keep the scheduled day (25th stays the 25th; the 31st becomes the last day of a shorter month)
  const [year, m] = month.split("-").map(Number),
    day = r.dayOfMonth || Number(r.nextDate.slice(8, 10)),
    nextDate = new Date(Date.UTC(year, m, Math.min(day, new Date(Date.UTC(year, m + 1, 0)).getUTCDate()))).toISOString().slice(0, 10);
  return s.set("recurring", id, {
    runs: [...r.runs, month],
    nextDate,
    lastJournalId: j.id,
  });
}
export async function deferral(s, b) {
  date(b.date);
  // A deferral code supplies the kind and accounts (AP blueprint 8.1).
  if (b.deferralCodeId) {
    const c = await d.active(s, "deferralCodes", b.deferralCodeId);
    b = { ...b, kind: b.kind || c.kind, balanceAccountId: b.balanceAccountId || c.deferralAccountId, recognitionAccountId: b.recognitionAccountId || c.recognitionAccountId };
  }
  // Created from a posted bill or invoice that already hit the deferral account: no set-up journal.
  const fromDoc = b.sourceDocumentId ? await s.get("documents", b.sourceDocumentId) : null;
  if (fromDoc && fromDoc.status !== "POSTED") fail("The source bill or invoice must be posted");
  if (fromDoc) b = { ...b, offsetAccountId: b.offsetAccountId || b.balanceAccountId };
  if (!["EXPENSE", "REVENUE"].includes(b.kind))
    fail("Choose EXPENSE or REVENUE");
  const totalMinor = num(b.totalMinor, "Total", 1),
    months = num(b.months, "Months", 1);
  if (months > 1200) fail("Too many periods");
  const balance = await d.account(
      s,
      b.balanceAccountId,
      b.kind === "EXPENSE" ? "ASSET" : "LIABILITY",
    ),
    recognition = await d.account(
      s,
      b.recognitionAccountId,
      b.kind === "EXPENSE" ? "EXPENSE" : "INCOME",
    ),
    offset = await d.account(s, b.offsetAccountId);
  const result = await s.add("deferrals", {
    name: text(b.name, "Name"),
    kind: b.kind,
    date: b.date,
    totalMinor,
    months,
    balanceAccountId: balance.id,
    recognitionAccountId: recognition.id,
    recognizedMinor: 0,
    runs: [],
    status: "ACTIVE",
    deferralCodeId: b.deferralCodeId ? Number(b.deferralCodeId) : null,
    sourceDocumentId: fromDoc ? fromDoc.id : null,
  });
  if (fromDoc) {
    await s.audit("DEFERRAL_FROM_DOCUMENT", result.id, { documentId: fromDoc.id });
    return result;
  }
  const exp = b.kind === "EXPENSE";
  const j = await d.journal(
    s,
    b.date,
    `Create deferral ${b.name}`,
    [
      {
        accountId: balance.id,
        [exp ? "debitMinor" : "creditMinor"]: totalMinor,
      },
      {
        accountId: offset.id,
        [exp ? "creditMinor" : "debitMinor"]: totalMinor,
      },
    ],
    "DEFERRAL_SETUP",
    result.id,
  );
  return s.set("deferrals", result.id, { journalId: j.id });
}
export async function recognize(s, id, b) {
  const r = await s.get("deferrals", id);
  date(b.date);
  const month = b.date.slice(0, 7);
  if (b.date < r.date || r.runs.includes(month) || r.runs.length >= r.months)
    fail("Invalid, duplicate or completed recognition period", 409);
  const value =
    r.runs.length === r.months - 1
      ? r.totalMinor - r.recognizedMinor
      : Math.floor(r.totalMinor / r.months);
  if (value <= 0) fail("Total must support at least one minor unit per period");
  const exp = r.kind === "EXPENSE";
  const j = await d.journal(
    s,
    b.date,
    `Recognize ${r.name}`,
    [
      {
        accountId: r.recognitionAccountId,
        [exp ? "debitMinor" : "creditMinor"]: value,
      },
      {
        accountId: r.balanceAccountId,
        [exp ? "creditMinor" : "debitMinor"]: value,
      },
    ],
    "DEFERRAL_RECOGNITION",
    r.id,
  );
  return s.set("deferrals", id, {
    recognizedMinor: r.recognizedMinor + value,
    runs: [...r.runs, month],
    lastJournalId: j.id,
    status: r.runs.length + 1 === r.months ? "COMPLETED" : "ACTIVE",
  });
}
export async function rfq(s, b) {
  date(b.date);
  const suppliers = [...new Set((b.supplierIds || []).map(Number))];
  if (suppliers.length < 3) fail("Invite at least three suppliers");
  for (const id of suppliers) await d.active(s, "suppliers", id);
  const lines = await d.calculateLines(s, b.lines, false);
  if (lines.some((l) => !l.itemId)) fail("RFQ lines require items");
  return s.add("rfqs", {
    name: text(b.name, "RFQ name"),
    date: b.date,
    notes: String(b.notes || ""),
    supplierIds: suppliers,
    lines,
    status: "DRAFT",
  });
}
export async function supplierQuote(s, b) {
  const r = await s.get("rfqs", b.rfqId);
  if (r.status !== "ISSUED" || !r.supplierIds.includes(Number(b.supplierId)))
    fail("Supplier must be invited to an issued RFQ");
  date(b.date);
  date(b.validUntil);
  if (b.validUntil < b.date) fail("Quotation expires before its date");
  const lines = await d.calculateLines(s, b.lines, false);
  if (
    lines.length !== r.lines.length ||
    lines.some(
      (l, i) =>
        l.itemId !== r.lines[i].itemId || l.quantity4 !== r.lines[i].quantity4,
    )
  )
    fail("Quotation must cover the same RFQ items and quantities");
  const previous = await s.all("supplierQuotes", {
    rfqId: r.id,
    supplierId: Number(b.supplierId),
  });
  const q = await s.add("supplierQuotes", {
    rfqId: r.id,
    supplierId: Number(b.supplierId),
    reference: text(b.reference, "Supplier reference"),
    date: b.date,
    validUntil: b.validUntil,
    warranty: text(b.warranty, "Warranty"),
    paymentTerms: text(b.paymentTerms, "Payment terms"),
    deliveryDays: num(b.deliveryDays || 0),
    lines,
    totalMinor: lines.reduce((n, l) => n + l.totalMinor, 0),
    revision: previous.length + 1,
    status: "ACTIVE",
  });
  for (const p of previous.filter((q) => q.status === "ACTIVE"))
    await s.set("supplierQuotes", p.id, { status: "SUPERSEDED" });
  return q;
}
export async function rfqAction(s, id, action, b) {
  const r = await s.get("rfqs", id);
  if (action === "issue") {
    if (r.status !== "DRAFT") fail("Only draft RFQs may be issued");
    return s.set("rfqs", id, { status: "ISSUED" });
  }
  if (action === "select") {
    if (r.status !== "ISSUED") fail("RFQ must be issued");
    const q = await s.get("supplierQuotes", b.quotationId);
    if (
      q.rfqId !== r.id ||
      q.status !== "ACTIVE" ||
      q.validUntil < date(b.date)
    )
      fail("Choose an active unexpired quote for this RFQ");
    text(b.reason, "Selection reason", 1000);
    const po = await d.order(
      s,
      {
        kind: "PURCHASE",
        partyId: q.supplierId,
        date: b.date,
        notes: `RFQ ${r.id}; quote ${q.id}; ${b.reason}; terms ${q.paymentTerms}; warranty ${q.warranty}`,
        lines: q.lines,
      },
      null,
    );
    const award = await s.add("procurementAwards", {
      rfqId: r.id,
      quotationId: q.id,
      purchaseOrderId: po.id,
      reason: b.reason,
      status: "PENDING",
      editors: [r.createdBy, q.createdBy, s.userId],
    });
    await s.set("orders", po.id, {
      procurementSource: { rfqId: r.id, quotationId: q.id, awardId: award.id },
      editors: [...new Set([r.createdBy, q.createdBy, s.userId])],
    });
    await s.set("rfqs", id, {
      status: "SELECTED",
      purchaseOrderId: po.id,
      selectedQuotationId: q.id,
      selectionReason: b.reason,
    });
    return s.get("orders", po.id);
  }
  fail("Unknown RFQ action", 404);
}
export async function repair(s, b) {
  await d.active(s, "customers", b.customerId);
  date(b.date);
  return s.add("repairs", {
    name: text(b.name, "Device name"),
    customerId: Number(b.customerId),
    serialNumber: text(b.serialNumber, "Serial number"),
    date: b.date,
    reportedProblem: text(b.reportedProblem, "Reported problem", 2000),
    condition: text(b.condition, "Condition", 1000),
    status: "RECEIVED",
    parts: [],
    wipMinor: 0,
    history: [{ status: "RECEIVED", userId: s.userId, date: b.date }],
  });
}
export async function repairAction(s, id, action, b) {
  const r = await s.get("repairs", id);
  date(b.date || today());
  const when = b.date || today();
  if (when < r.date || r.history.some((h) => h.date > when))
    fail("Repair workflow dates must be chronological");
  let patch = {};
  if (action === "diagnose") {
    if (r.status !== "RECEIVED") fail("Repair is not at intake");
    patch = {
      diagnosis: text(b.reason, "Diagnosis", 2000),
      status: "DIAGNOSED",
    };
  } else if (action === "quote") {
    if (!["DIAGNOSED", "QUOTED"].includes(r.status)) fail("Diagnosis required");
    patch = {
      quotedMinor: num(b.amountMinor, "Quotation amount", 1),
      status: "QUOTED",
    };
  } else if (action === "accept") {
    if (r.status !== "QUOTED") fail("Quote required");
    patch = {
      customerAcknowledgement: text(
        b.reason,
        "Customer approval evidence",
        1000,
      ),
      status: "APPROVED",
    };
  } else if (action === "parts") {
    if (!["APPROVED", "IN_PROGRESS"].includes(r.status))
      fail("Customer approval is required before issuing parts");
    const quantity = String(b.quantity);
    const { scaled } = await import("./values.js");
    const qty = scaled(quantity);
    if (qty <= 0) fail("Positive quantity required");
    const item = await d.active(s, "items", b.itemId),
      cost = await d.moveStock(
        s,
        item.id,
        b.warehouseId,
        qty,
        0,
        when,
        `Repair #${r.id}`,
        true,
        b.tags || [],
      );
    if (cost)
      await d.journal(
        s,
        when,
        `Repair parts #${r.id}`,
        [
          { accountId: await d.standard(s, "1450"), debitMinor: cost },
          { accountId: item.inventoryAccountId, creditMinor: cost },
        ],
        "REPAIR_PARTS",
        r.id,
      );
    patch = {
      parts: [
        ...r.parts,
        {
          itemId: item.id,
          warehouseId: Number(b.warehouseId),
          quantity4: qty,
          tags: b.tags || [],
          costMinor: cost,
        },
      ],
      wipMinor: r.wipMinor + cost,
      status: "IN_PROGRESS",
    };
  } else if (action === "labor") {
    if (!["APPROVED", "IN_PROGRESS"].includes(r.status))
      fail("Repair must be approved");
    const cost = num(b.amountMinor, "Labour cost", 1);
    await d.journal(
      s,
      when,
      `Repair labour #${r.id}`,
      [
        { accountId: await d.standard(s, "1450"), debitMinor: cost },
        { accountId: await d.standard(s, "2400"), creditMinor: cost },
      ],
      "REPAIR_LABOUR",
      r.id,
    );
    patch = { wipMinor: r.wipMinor + cost, status: "IN_PROGRESS" };
  } else if (action === "quality-check") {
    if (!["APPROVED", "IN_PROGRESS"].includes(r.status))
      fail("Complete the work first");
    if (r.createdBy === s.userId)
      fail("An independent user must perform the quality check", 403);
    patch = {
      qualityNotes: text(b.reason, "Quality findings", 1000),
      qualityCheckedBy: s.userId,
      status: "QUALITY_PASSED",
    };
  } else if (action === "invoice") {
    if (r.status !== "QUALITY_PASSED") fail("Quality check required");
    const doc = await d.document(
      s,
      {
        kind: "AR_INVOICE",
        partyId: r.customerId,
        date: when,
        dueDate: when,
        warehouseId: b.warehouseId,
        externalRef: `Repair ${r.id}`,
        lines: [
          {
            description: `Repair ${r.name} #${r.id}`,
            quantity: 1,
            unitPriceMinor: r.quotedMinor,
            accountId: await d.standard(s, "4000"),
          },
        ],
      },
      null,
    );
    const posted = await d.postDocument(s, doc.id);
    if (r.wipMinor)
      await d.journal(
        s,
        when,
        `Repair cost #${r.id}`,
        [
          { accountId: await d.standard(s, "5000"), debitMinor: r.wipMinor },
          { accountId: await d.standard(s, "1450"), creditMinor: r.wipMinor },
        ],
        "REPAIR_COST",
        r.id,
      );
    patch = { invoiceId: posted.id, status: "INVOICED" };
  } else if (action === "handover") {
    if (r.status !== "INVOICED") fail("Invoice first");
    const invoice = await s.get("documents", r.invoiceId);
    if (invoice.outstandingMinor !== 0)
      fail("Collect the invoice balance before handover", 409);
    patch = {
      handoverEvidence: text(b.reason, "Handover evidence", 1000),
      warrantyStart: when,
      warrantyMonths: num(b.warrantyMonths || 3),
      status: "DELIVERED",
    };
  } else fail("Unknown repair action", 404);
  await s.audit("REPAIR_" + action.toUpperCase(), id);
  return s.set("repairs", id, {
    ...patch,
    history: [
      ...r.history,
      { status: patch.status, userId: s.userId, date: when },
    ],
  });
}
