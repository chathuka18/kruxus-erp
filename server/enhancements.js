import { fail } from "./db.js";
import { rate, convert } from "./currency.js";
import { date, num, text, version, scaled, round } from "./values.js";
import * as d from "./domain.js";
import * as e from "./enterprise.js";

// Runs within the same serialized company transaction as the financial posting.
export async function nextNumber(s, series, prefix) {
  const found = (await s.all("numberSeries", { code: series }))[0];
  let value = found?.lastNumber || 0;
  if (!found)
    for (const table of ["documents", "memos"])
      for (const row of await s.all(table)) {
        const m = String(row.number || "").match(
          new RegExp("^" + prefix + "-(\\d+)$"),
        );
        if (m) value = Math.max(value, Number(m[1]));
      }
  value++;
  if (!Number.isSafeInteger(value)) fail("Document sequence exhausted", 409);
  if (found) await s.set("numberSeries", found.id, { lastNumber: value });
  else await s.add("numberSeries", { code: series, prefix, lastNumber: value });
  return prefix + "-" + String(value).padStart(6, "0");
}
export async function deleteParty(s, kind, id, b) {
  if (
    s.authUser?.role !== "ADMIN" &&
    !s.authUser?.permissions?.some(
      (p) =>
        p.companyId === s.companyId &&
        p.moduleCode === (kind === "customers" ? "SALES" : "PURCHASES") &&
        p.canWrite &&
        p.canDelete,
    )
  )
    fail("Explicit delete-unused-party authority is required", 403);
  if (!["customers", "suppliers"].includes(kind)) fail("Unsupported deletion");
  const row = await s.get(kind, id);
  version(row, b);
  text(b.reason, "Deletion reason", 500);
  if (row.deleted) fail("Record already deleted", 409);
  for (const table of [
    "documents",
    "settlements",
    "orders",
    "credits",
    "advances",
    "memos",
    "fulfillments",
    "posSales",
    "activities",
    "repairs",
    "cheques",
    "bankReferences",
  ]) {
    const records = await s.all(table);
    if (
      records.some(
        (r) =>
          r.partyId === row.id ||
          r.customerId === row.id ||
          r.supplierId === row.id,
      )
    )
      fail(
        "This party has related records. Make it inactive instead; financial history must be retained.",
        409,
      );
  }
  const tombstone = await s.set(kind, id, {
    deleted: true,
    isActive: false,
    deletedAt: new Date().toISOString(),
    deletedBy: s.userId,
    deletionReason: b.reason,
  });
  await s.audit("PARTY_DELETED", id, {
    before: row,
    after: tombstone,
    reason: b.reason,
  });
  return tombstone;
}
const memoTypes = [
  "AR_CREDIT_MEMO",
  "AR_DEBIT_MEMO",
  "AP_DEBIT_MEMO",
  "AP_CREDIT_MEMO",
];
export async function memo(s, b, old) {
  if (old) {
    version(old, b);
    if (old.status !== "DRAFT") fail("Only draft memos can be edited", 409);
  }
  const kind = old?.kind || b.kind;
  if (!memoTypes.includes(kind)) fail("Select AR/AP credit or debit memo");
  const ar = kind.startsWith("AR"),
    decrease = kind === "AR_CREDIT_MEMO" || kind === "AP_DEBIT_MEMO";
  date(b.date);
  const party = await d.active(s, ar ? "customers" : "suppliers", b.partyId);
  const original = b.documentId ? await s.get("documents", b.documentId) : null;
  if (
    original &&
    (original.kind !== (ar ? "AR_INVOICE" : "AP_BILL") ||
      original.partyId !== party.id ||
      original.status !== "POSTED" ||
      b.date < original.date)
  )
    fail("Choose a posted invoice/bill for this party and a valid memo date");
  if (decrease && !original)
    fail("A decreasing memo must reference its original invoice/bill");
  const row = {
    kind,
    partyId: party.id,
    documentId: original?.id || null,
    date: b.date,
    dueDate: b.dueDate || b.date,
    warehouseId: Number(b.warehouseId || original?.warehouseId),
    reason: text(b.reason, "Memo reason", 500),
    status: "DRAFT",
    editors: [...new Set([...(old?.editors || []), s.userId])],
    decrease,
    physicalReturn: !!b.physicalReturn,
    gainLossAccountId: b.gainLossAccountId || null,
  };
  if (decrease) {
    if (!Array.isArray(b.lines) || !b.lines.length)
      fail("Select original lines and quantities");
    row.lines = b.lines.map((l) => ({
      lineIndex: num(l.lineIndex, "Line index"),
      quantity: String(l.quantity),
      tags: l.tags || [],
    }));
    const prior = await s.all("credits", { documentId: original.id }),
      seen = new Set();
    row.lines = row.lines.map((raw) => {
      const line = original.lines[raw.lineIndex],
        q = scaled(raw.quantity);
      if (!line || q <= 0 || seen.has(raw.lineIndex))
        fail("Invalid or duplicate original line");
      seen.add(raw.lineIndex);
      const used = prior
        .flatMap((c) => c.lines)
        .filter((l) => l.lineIndex === raw.lineIndex)
        .reduce((n, l) => n + l.quantity4, 0);
      if (used + q > line.quantity4)
        fail("Memo quantity exceeds the uncredited original quantity");
      const portion = (key) =>
        round(BigInt(line[key] || 0) * BigInt(used + q), line.quantity4) -
        round(BigInt(line[key] || 0) * BigInt(used), line.quantity4);
      return {
        ...raw,
        quantity4: q,
        description: line.description,
        unitPriceMinor: line.unitPriceMinor,
        netMinor: portion("netMinor"),
        taxMinor: portion("taxMinor"),
        totalMinor: portion("netMinor") + portion("taxMinor"),
        netCurrencyMinor: portion(
          line.netCurrencyMinor != null ? "netCurrencyMinor" : "netMinor",
        ),
        taxCurrencyMinor: portion(
          line.taxCurrencyMinor != null ? "taxCurrencyMinor" : "taxMinor",
        ),
        totalCurrencyMinor: portion(
          line.totalCurrencyMinor != null ? "totalCurrencyMinor" : "totalMinor",
        ),
      };
    });
    row.totalMinor = row.lines.reduce((n, l) => n + l.totalMinor, 0);
    row.totalCurrencyMinor = row.lines.reduce(
      (n, l) => n + l.totalCurrencyMinor,
      0,
    );
    row.currencyCode = original.currencyCode;
  } else {
    if (!Array.isArray(b.lines) || !b.lines.length) fail("Enter memo lines");
    if (b.lines.some((l) => l.itemId))
      fail(
        "Increasing financial memos use GL/service descriptions without stock items; use invoices/bills for stock movements",
      );
    row.lines = await d.calculateLines(s, b.lines, ar);
    row.totalCurrencyMinor = row.lines.reduce((n, l) => n + l.totalMinor, 0);
    row.currencyCode =
      b.currencyCode ||
      original?.currencyCode ||
      (await s.db.collection("companies").findOne({ id: s.companyId }))
        .baseCurrency;
    const fx = await rate(s, row.currencyCode, row.date);
    row.totalMinor = row.lines.reduce(
      (n, l) =>
        n + convert(l.netMinor, fx.rate8) + convert(l.taxMinor, fx.rate8),
      0,
    );
  }
  const r = old ? await s.set("memos", old.id, row) : await s.add("memos", row);
  if (!old)
    await s.set("memos", r.id, {
      number: await nextNumber(s, kind, kind.replaceAll("_", "-")),
    });
  await d.invalidate(s, "MEMO", r.id);
  await s.audit(old ? "MEMO_EDITED" : "MEMO_CREATED", r.id);
  return s.get("memos", r.id);
}
export async function memoAction(s, id, action, b) {
  const m = await s.get("memos", id);
  version(m, b);
  if (m.status !== "DRAFT") fail("Memo is not a draft", 409);
  if (action === "void") {
    text(b.reason, "Void reason");
    await s.audit("MEMO_VOIDED", id);
    return s.set("memos", id, { status: "VOID", voidReason: b.reason });
  }
  if (action !== "post") fail("Unsupported memo action");
  await d.approved(s, "MEMO", m);
  let target;
  if (m.decrease) {
    target = await e.credit(s, m);
    await s.set("credits", target.id, { memoId: m.id, memoType: m.kind });
  } else {
    target = await d.document(
      s,
      {
        ...m,
        kind: m.kind.startsWith("AR") ? "AR_INVOICE" : "AP_BILL",
        lines: m.lines,
      },
      null,
    );
    await s.set("documents", target.id, {
      memoId: m.id,
      documentType: m.kind,
      originalDocumentId: m.documentId,
    });
    s.postingMemoId = m.id;
    target = await d.postDocument(s, target.id);
    delete s.postingMemoId;
  }
  const source = m.documentId ? await s.get("documents", m.documentId) : null;
  const posted = await s.set("memos", id, {
    lines: target.lines.map((l) => ({
      ...l,
      description: l.description || source?.lines[l.lineIndex]?.description,
      unitPriceMinor:
        l.unitPriceMinor || source?.lines[l.lineIndex]?.unitPriceMinor,
      quantity: l.quantity || l.quantity4 / 10000,
    })),
    currencyCode: target.currencyCode,
    netMinor: target.lines.reduce((n, l) => n + l.netMinor, 0),
    taxMinor: target.lines.reduce((n, l) => n + l.taxMinor, 0),
    status: "POSTED",
    targetCollection: m.decrease ? "credits" : "documents",
    targetId: target.id,
    journalId: target.journalId,
    totalMinor: target.totalMinor,
    totalCurrencyMinor: target.totalCurrencyMinor || target.totalMinor,
  });
  await s.audit("MEMO_POSTED", id);
  return posted;
}
export function statement(report) {
  const rows = [],
    amount = (r) =>
      r.accountType === "INCOME" ? -r.balanceMinor : r.balanceMinor;
  const group = (category, title) => {
    rows.push({ description: title, rowType: "heading" });
    let total = 0;
    for (const r of report.rows.filter(
      (r) =>
        (r.financialCategory ||
          (r.accountType === "INCOME"
            ? "REVENUE"
            : String(r.code).startsWith("5")
              ? "COST_OF_SALES"
              : "OPERATING_EXPENSE")) === category,
    )) {
      const v = amount(r);
      total += v;
      rows.push({
        description: r.code + " — " + r.name,
        amountMinor: v,
        rowType: "account",
      });
    }
    return total;
  };
  const revenue = group("REVENUE", "Revenue");
  rows.push({
    description: "Total revenue",
    amountMinor: revenue,
    rowType: "subtotal",
  });
  const cogs = group("COST_OF_SALES", "Cost of sales");
  rows.push({
    description: "Gross profit",
    amountMinor: revenue - cogs,
    rowType: "subtotal",
  });
  const opex = group("OPERATING_EXPENSE", "Operating expenses");
  rows.push({
    description: "Operating profit",
    amountMinor: revenue - cogs - opex,
    rowType: "subtotal",
  });
  const otherIncome = group("OTHER_INCOME", "Other income"),
    otherExpense = group("OTHER_EXPENSE", "Other expenses");
  rows.push({
    description: "Net profit / (loss)",
    amountMinor: revenue - cogs - opex + otherIncome - otherExpense,
    rowType: "total",
  });
  return { ...report, statementRows: rows };
}
