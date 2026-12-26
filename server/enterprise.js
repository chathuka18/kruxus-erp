import * as fiscal from "./fiscal.js";
import * as bankReference from './bank-reference.js';
import { historicalAssets, depreciationRows } from "./datasets.js";
import { repairAction as repairOps } from "./operations.js";
import {
  rate as currencyRate,
  convert as currencyConvert,
} from "./currency.js";
import { fail } from "./db.js";
import { num, positive, text, date, scaled, round, version, localDay } from "./values.js";
import * as d from "./domain.js";
import { nextNumber, SERIES } from "./numbering.js";
export const TYPES = {
  posReturns: { module: "POS" },
  repairReservations: { module: "REPAIRS" },
  warrantyClaims: { module: "REPAIRS" },
  procurementAwards: { module: "PURCHASES" },
  exchangeRates: { module: "FINANCE" },
  revaluations: { module: "FINANCE" },
  paymentPlans: { module: "PURCHASES" },
  credits: { module: "TRADE" },
  advances: { module: "TRADE" },
  fulfillments: { module: "TRADE" },
  stockCounts: { module: "INVENTORY" },
  posSessions: { module: "POS" },
  posSales: { module: "POS" },
  branches: { module: "CONTROLS" },
  costCenters: { module: "CONTROLS" },
  budgets: { module: "FINANCE" },
  yearCloses: { module: "FINANCE" },
  cheques: { module: "BANKING" },
  activities: { module: "SALES" },
  imports: { module: "CONTROLS" },
  requisitions: { module: "PURCHASES" },
  supplierPrices: { module: "PURCHASES" },
  taxWithholdings: { module: "FINANCE" },
};
const arKind = (k) => String(k).startsWith("AR");
const side = (accountId, value, debit) => ({
  accountId,
  [debit ? "debitMinor" : "creditMinor"]: value,
});
const validLines = (b) => {
  if (!Array.isArray(b.lines) || !b.lines.length || b.lines.length > 100)
    fail("Enter between 1 and 100 lines");
  return b.lines;
};
async function cash(s, id) {
  const a = await d.account(s, id, "ASSET");
  if (!a.isCashAccount) fail("Select a cash-enabled account");
  return a;
}
async function after(when, original) {
  date(when);
  if (when < original) fail("Date cannot precede the original transaction");
}
export async function credit(s, b) {
  const original = await s.get("documents", b.documentId);
  if (
    (await s.all("revaluations")).some(
      (r) =>
        r.date > b.date && r.lines.some((l) => l.documentId === original.id),
    )
  )
    fail("Credit date precedes an existing revaluation", 409);
  if (original.status !== "POSTED")
    fail("Credit requires a posted invoice or bill");
  await after(b.date, original.date);
  text(b.reason, "Credit reason", 500);
  const ar = arKind(original.kind),
    party = await s.get(ar ? "customers" : "suppliers", original.partyId),
    prior = (await s.all("credits", { documentId: original.id })).filter((c) => c.status !== "REVERSED"),
    out = [],
    entries = [];
  const seen = new Set();
  let total = 0,
    foreignTotal = 0;
  for (const raw of validLines(b)) {
    const i = num(raw.lineIndex, "Line index"),
      l = original.lines[i];
    if (!l || seen.has(i)) fail("Choose each original line only once");
    seen.add(i);
    const valueOnly = !Number(raw.quantity) && Number(raw.amountMinor) > 0;
    if (valueOnly && b.physicalReturn) fail("A physical return needs a quantity, not only an amount");
    const q = valueOnly ? 0 : scaled(raw.quantity);
    if (!valueOnly && q <= 0) fail("Credit quantity must be positive");
    const priorLines = prior.flatMap((c) => c.lines).filter((x) => x.lineIndex === i);
    const used = priorLines.reduce((a, x) => a + x.quantity4, 0);
    const usedNet = priorLines.reduce((a, x) => a + x.netMinor, 0);
    if (used + q > l.quantity4) fail("Credit exceeds original quantity");
    const portion = (key) =>
      round(BigInt(l[key] || 0) * BigInt(used + q), l.quantity4) -
      round(BigInt(l[key] || 0) * BigInt(used), l.quantity4);
    let net, tax, origCost;
    if (valueOnly) {
      net = num(raw.amountMinor, "Credit amount", 1);
      tax = l.netMinor ? round(BigInt(l.taxMinor || 0) * BigInt(net), l.netMinor) : 0;
      origCost = 0;
    } else {
      net = portion("netMinor");
      tax = portion("taxMinor");
      origCost = portion("costMinor");
    }
    if (usedNet + net > l.netMinor) fail(`Credit exceeds the remaining value of line ${i + 1}`);
    if (ar && b.physicalReturn && l.stockDeferred) {
      const returned = priorLines.filter((x) => x.physicalReturn).reduce((a, x) => a + x.quantity4, 0);
      if (returned + q > (l.dispatchedQuantity4 || 0))
        fail("Only dispatched quantities can be physically returned; credit undispatched quantities without a physical return");
      origCost = l.dispatchedQuantity4 ? round(BigInt(l.costMinor || 0) * BigInt(q), l.dispatchedQuantity4) : 0;
    }
    foreignTotal +=
      l.totalCurrencyMinor != null
        ? valueOnly
          ? round(BigInt(l.totalCurrencyMinor) * BigInt(net + tax), l.totalMinor || 1)
          : portion("totalCurrencyMinor")
        : net + tax;
    if (
      b.physicalReturn &&
      l.itemId &&
      (await s.get("items", l.itemId)).trackingMode !== "NONE" &&
      (await s.get("items", l.itemId)).trackingMode
    ) {
      for (const t of raw.tags || []) {
        const oq = (l.tags || [])
            .filter((x) => x.tag === t.tag)
            .reduce((n, x) => n + scaled(x.quantity), 0),
          returned = prior
            .flatMap((c) => c.lines)
            .filter((x) => x.lineIndex === i)
            .flatMap((x) => x.tags || [])
            .filter((x) => x.tag === t.tag)
            .reduce((n, x) => n + scaled(x.quantity), 0);
        if (scaled(t.quantity) + returned > oq)
          fail("Returned tag exceeds the original allocated quantity");
      }
    }
    if (net + tax <= 0) fail("Credit amount rounds to zero");
    const jobTag = (l.jobId || original.jobId) ? { jobId: l.jobId || original.jobId, costCategory: l.costCategory || original.costCategory || null } : {};
    entries.push({ ...side(raw.accountId && ar ? Number(raw.accountId) : l.accountId, net, ar), ...jobTag });
    if (tax) entries.push(side(l.taxAccountId, tax, ar));
    let cost = 0;
    if (b.physicalReturn && l.itemId && b.writeOff && ar) {
      // Damaged return: goods come back but are written off; no stock movement, cost stays in COGS.
    } else if (b.physicalReturn && l.itemId) {
      const item = await s.get("items", l.itemId);
      if (item.itemType === "STOCK") {
        cost = await d.moveStock(
          s,
          item.id,
          original.warehouseId,
          q,
          ar ? origCost : 0,
          b.date,
          `Credit ${original.number}`,
          !ar,
          raw.tags || [],
          true,
        );
        if (ar && cost)
          entries.push(
            side(item.inventoryAccountId, cost, true),
            { ...side(item.cogsAccountId, cost, false), ...jobTag },
          );
        if (!ar && cost !== net) {
          const delta = cost - net;
          entries.push(
            side(await d.standard(s, "6100"), Math.abs(delta), delta > 0),
          );
          entries.push(
            side(item.inventoryAccountId, Math.abs(delta), delta < 0),
          );
        }
      }
    } else if (
      l.itemId &&
      !ar &&
      !valueOnly &&
      (await s.get("items", l.itemId)).itemType === "STOCK"
    ) {
      // A value-only supplier credit reduces current stock value, preserving quantity.
      const st = await d.stock(s, l.itemId, original.warehouseId);
      if (st.valueMinor < net || st.quantity4 <= 0)
        fail("Insufficient inventory value for a value-only purchase credit");
      const layers = structuredClone(st.layers);
      let left = net;
      for (const layer of [...layers].reverse()) {
        const take = Math.min(layer.valueMinor, left);
        layer.valueMinor -= take;
        left -= take;
      }
      if (layers.length && left) fail("Stock value layers inconsistent");
      await s.set("stocks", st.id, { valueMinor: st.valueMinor - net, layers });
      await s.add("stockMoves", {
        itemId: l.itemId,
        warehouseId: original.warehouseId,
        date: b.date,
        quantity4: 0,
        valueMinor: -net,
        reference: `Value credit ${original.number}`,
      });
    }
    out.push({
      tags: raw.tags || [],
      lineIndex: i,
      itemId: l.itemId,
      quantity4: q,
      netMinor: net,
      taxMinor: tax,
      totalMinor: net + tax,
      costMinor: cost,
      physicalReturn: !!b.physicalReturn,
    });
    total += net + tax;
  }
  let applied = Math.min(original.outstandingMinor, total),
    allocatedOriginal = applied,
    appliedForeign = applied;
  if (original.rate8 && original.rate8 !== 100000000) {
    appliedForeign = Math.min(original.outstandingCurrencyMinor, foreignTotal);
    applied =
      appliedForeign === original.outstandingCurrencyMinor
        ? original.outstandingMinor
        : round(
            BigInt(original.outstandingMinor) * BigInt(appliedForeign),
            original.outstandingCurrencyMinor || 1,
          );
    allocatedOriginal = round(
      BigInt(total) * BigInt(appliedForeign),
      foreignTotal || 1,
    );
  }
  const delta = applied - allocatedOriginal,
    control = total + delta;
  if (delta) {
    const gain = ar ? delta < 0 : delta > 0;
    await d.account(s, b.gainLossAccountId, gain ? "INCOME" : "EXPENSE");
    entries.push(side(Number(b.gainLossAccountId), Math.abs(delta), !gain));
  }
  entries.push(side(party.controlAccountId, control, !ar));
  const c = await s.add("credits", {
    kind: ar ? "AR_CREDIT" : "AP_CREDIT",
    number: await nextNumber(s, SERIES[ar ? "AR_CREDIT" : "AP_CREDIT"], { manual: b.number, date: b.date }),
    documentNumber: original.number,
    writeOff: !!b.writeOff,
    documentId: original.id,
    partyId: party.id,
    date: b.date,
    reason: b.reason,
    lines: out,
    totalMinor: total,
    appliedMinor: applied,
    allocatedOriginalMinor: allocatedOriginal,
    totalCurrencyMinor: foreignTotal,
    currencyCode: original.currencyCode,
    availableMinor: total - allocatedOriginal,
    refundedMinor: 0,
    status: "POSTED",
  });
  const j = await d.journal(
    s,
    b.date,
    `Credit ${original.number}`,
    entries,
    "CREDIT",
    c.id,
  );
  await s.set("documents", original.id, {
    outstandingMinor: original.outstandingMinor - applied,
    outstandingCurrencyMinor: Math.max(
      0,
      (original.outstandingCurrencyMinor ?? original.outstandingMinor) -
        appliedForeign,
    ),
  });
  if (ar && !b.physicalReturn) {
    const updated = original.lines.map((l, i) => {
      const x = out.find((o) => o.lineIndex === i);
      return x && l.stockDeferred ? { ...l, creditedQuantity4: (l.creditedQuantity4 || 0) + x.quantity4 } : l;
    });
    await s.set("documents", original.id, { lines: updated });
  }
  await s.audit("CREDIT_POSTED", c.id);
  const totalTax = out.reduce((n, x) => n + (x.taxMinor || 0), 0);
  const taxCreditNoteNumber = ar && totalTax > 0 ? await d.nextTaxNumber(s, "TAX_CREDIT_NOTE", b.date) : null;
  return s.set("credits", c.id, { journalId: j.id, ...(taxCreditNoteNumber ? { taxCreditNoteNumber, originalTaxInvoiceNumber: original.taxInvoiceNumber || null } : {}) });
}
// 2.5: a refund through a bank or card account carries a bank reference like any
// other payment: the one typed, otherwise REF-<memo number>, so refunds (POS card
// returns included) reach the bank reconciliation instead of being refused.
async function refundReference(s, b, number, used) {
  const prior = s.bankReferenceInput;
  const typed = String(b.bankRef || b.reference || "").trim();
  const paymentMethod = String(b.paymentMethod || "TRANSFER").toUpperCase();
  s.bankReferenceInput = { ...b, paymentMethod, ...(paymentMethod === "CHEQUE" ? {} : { bankRef: typed || `REF-${number}${used ? "-" + (used + 1) : ""}` }) };
  return () => { s.bankReferenceInput = prior; };
}
// 2.5: take back a memo entered in error. Its document is open again and the tax and
// revenue return to the month of the reversal.
async function reverseCredit(s, c, b) {
  const reason = text(b.reason, "Reason", 500);
  if ((await s.all("creditUses", { creditId: c.id })).some((u) => u.status !== "REVERSED")) fail("This memo has been applied or refunded; undo that first", 409);
  if (c.lines.some((l) => l.costMinor)) fail("Goods came back into stock on this memo. Invoice (or receive) them again instead of reversing it.", 409);
  if ((await s.all("posReturns", { creditId: c.id })).length) fail("A POS return cannot be reversed; sell the goods again", 409);
  const j = await s.get("journals", c.journalId);
  const rev = await d.journal(s, b.date, `Reverse ${c.number}: ${reason}`, d.mirror(j.lines), "CREDIT_REVERSAL", c.id);
  const doc = await s.get("documents", c.documentId);
  const credited = new Map(c.lines.filter((l) => !l.physicalReturn).map((l) => [l.lineIndex, l.quantity4]));
  await s.set("documents", doc.id, {
    outstandingMinor: doc.outstandingMinor + c.appliedMinor,
    outstandingCurrencyMinor: (doc.outstandingCurrencyMinor ?? doc.outstandingMinor) + (doc.rate8 && doc.rate8 !== 100000000 ? round(BigInt(c.appliedMinor) * 100000000n, doc.rate8) : c.appliedMinor),
    lines: doc.lines.map((l, i) => (l.creditedQuantity4 && credited.has(i) ? { ...l, creditedQuantity4: Math.max(0, l.creditedQuantity4 - credited.get(i)) } : l)),
  });
  await s.audit("CREDIT_REVERSED", c.id, { reason });
  return s.set("credits", c.id, { status: "REVERSED", availableMinor: 0, reversalDate: b.date, reversalJournalId: rev.id, reversalReason: reason });
}
// 2.5: undo an application of memos and prepayments: the documents and the credits are open again.
export async function reverseApplication(s, id, b) {
  const a = await s.get("applications", id);
  if (a.status === "REVERSED") fail("Already reversed", 409);
  await after(b.date, a.date);
  const reason = text(b.reason, "Reason", 500);
  await d.openPeriod(s, b.date);
  for (const l of a.lines) {
    const credit = l.sourceType === "credit", table = credit ? "creditUses" : "advanceUses", key = credit ? "creditId" : "advanceId";
    const use = (await s.all(table, { [key]: l.sourceId, documentId: l.documentId })).find((u) => u.status !== "REVERSED" && u.amountMinor === l.amountMinor && u.date === a.date);
    if (!use) fail(`The application of ${l.sourceNumber} to ${l.documentNumber} was already changed`, 409);
    const src = await s.get(credit ? "credits" : "advances", l.sourceId), doc = await s.get("documents", l.documentId);
    let journalId = null;
    if (use.journalId) journalId = (await d.journal(s, b.date, `Reverse ${a.number}: ${reason}`, d.mirror((await s.get("journals", use.journalId)).lines), "ADVANCE_APPLY_REVERSAL", src.id)).id;
    await s.set(table, use.id, { status: "REVERSED", reversalDate: b.date, reversalJournalId: journalId });
    await s.set(credit ? "credits" : "advances", src.id, { availableMinor: src.availableMinor + l.amountMinor });
    await s.set("documents", doc.id, { outstandingMinor: doc.outstandingMinor + l.amountMinor, outstandingCurrencyMinor: (doc.outstandingCurrencyMinor ?? doc.outstandingMinor) + l.amountMinor });
  }
  await s.audit("APPLICATION_REVERSED", id, { reason });
  return s.set("applications", id, { status: "REVERSED", reversalDate: b.date, reversalReason: reason });
}
export async function creditAction(s, id, action, b) {
  const c = await s.get("credits", id),
    ar = arKind(c.kind),
    party = await s.get(ar ? "customers" : "suppliers", c.partyId);
  await after(b.date, c.date);
  if (c.status === "REVERSED") fail("This memo is reversed", 409);
  if (action === "reverse") return reverseCredit(s, c, b);
  const value = num(b.amountMinor, "Amount", 1);
  if (value > c.availableMinor) fail("Amount exceeds unused credit");
  if (action === "refund") {
    const a = await cash(s, b.cashAccountId);
    const done = await refundReference(s, b, c.number, (await s.all("creditUses", { creditId: id })).length);
    const j = await d.journal(
      s,
      b.date,
      `Credit refund ${c.number}`,
      [side(party.controlAccountId, value, ar), side(a.id, value, !ar)],
      "CREDIT_REFUND",
      id,
    );
    done();
    await s.add("creditUses", {
      creditId: id,
      kind: "REFUND",
      date: b.date,
      amountMinor: value,
      journalId: j.id,
    });
    await s.audit("CREDIT_REFUNDED", id);
    return s.set("credits", id, {
      availableMinor: c.availableMinor - value,
      refundedMinor: c.refundedMinor + value,
    });
  }
  if (action === "apply") {
    const inv = await s.get("documents", b.documentId);
    if (
      inv.kind !== (ar ? "AR_INVOICE" : "AP_BILL") ||
      inv.partyId !== party.id ||
      inv.status !== "POSTED" ||
      inv.outstandingMinor < value ||
      b.date < inv.date
    )
      fail("Choose a compatible posted outstanding document");
    await d.openPeriod(s, b.date);
    await s.set("documents", inv.id, {
      outstandingMinor: inv.outstandingMinor - value,
      outstandingCurrencyMinor:
        inv.outstandingMinor === value
          ? 0
          : round(
              BigInt(inv.outstandingCurrencyMinor ?? inv.outstandingMinor) *
                BigInt(inv.outstandingMinor - value),
              inv.outstandingMinor,
            ),
    });
    await s.add("creditUses", {
      creditId: id,
      kind: "APPLICATION",
      documentId: inv.id,
      date: b.date,
      amountMinor: value,
    });
    await s.audit("CREDIT_APPLIED", id);
    return s.set("credits", id, { availableMinor: c.availableMinor - value });
  }
  fail("Unknown credit action");
}
export async function advance(s, b) {
  if (!["AR_ADVANCE", "AP_ADVANCE"].includes(b.kind))
    fail("Choose customer or supplier advance");
  const ar = arKind(b.kind),
    p = await d.active(s, ar ? "customers" : "suppliers", b.partyId),
    a = await cash(s, b.cashAccountId),
    value = num(b.amountMinor, "Advance", 1);
  date(b.date);
  const control = await d.standard(s, ar ? "2300" : "1500");
  const r = await s.add("advances", {
    kind: b.kind,
    partyId: p.id,
    date: b.date,
    totalMinor: value,
    availableMinor: value,
    cashAccountId: a.id,
    controlAccountId: control,
    status: "POSTED",
    reference: String(b.reference || ""),
    number: await nextNumber(s, ar ? "AR_PREPAYMENT" : "AP_PREPAYMENT", { manual: b.number, date: b.date }),
    jobId: b.jobId ? Number(b.jobId) : null,
  });
  const j = await d.journal(
    s,
    b.date,
    `Prepayment ${p.name}`,
    [side(a.id, value, ar), side(control, value, !ar)],
    "ADVANCE",
    r.id,
  );
  return s.set("advances", r.id, { journalId: j.id });
}
export async function advanceAction(s, id, action, b) {
  const a = await s.get("advances", id),
    ar = arKind(a.kind),
    p = await s.get(ar ? "customers" : "suppliers", a.partyId);
  await after(b.date, a.date);
  if (a.status === "REVERSED") fail("This prepayment is reversed", 409);
  if (action === "reverse") {
    if (a.settlementId) fail("This prepayment is the unallocated part of a receipt or payment; reverse that instead", 409);
    if (a.availableMinor !== a.totalMinor) fail("This prepayment has been applied or refunded; undo that first", 409);
    const reason = text(b.reason, "Reason", 500);
    await bankReference.assertJournalMutable(s, a.journalId);
    const rev = await d.journal(s, b.date, `Reverse ${a.number}: ${reason}`, d.mirror((await s.get("journals", a.journalId)).lines), "ADVANCE_REVERSAL", id);
    await bankReference.offsetPair(s, a.journalId, rev.id, b.date);
    await s.audit("ADVANCE_REVERSED", id, { reason });
    return s.set("advances", id, { status: "REVERSED", availableMinor: 0, reversalDate: b.date, reversalJournalId: rev.id });
  }
  const value = num(b.amountMinor, "Amount", 1);
  if (value > a.availableMinor) fail("Insufficient unused advance");
  let entries, inv, done = () => {};
  if (action === "apply") {
    inv = await s.get("documents", b.documentId);
    if (
      inv.kind !== (ar ? "AR_INVOICE" : "AP_BILL") ||
      inv.partyId !== p.id ||
      inv.status !== "POSTED" ||
      inv.outstandingMinor < value ||
      b.date < inv.date
    )
      fail("Invalid document or allocation");
    entries = [
      side(a.controlAccountId, value, ar),
      side(p.controlAccountId, value, !ar),
    ];
  } else if (action === "refund") {
    const bank = await cash(s, b.cashAccountId);
    entries = [side(a.controlAccountId, value, ar), side(bank.id, value, !ar)];
    done = await refundReference(s, b, a.number, (await s.all("advanceUses", { advanceId: id })).length);
  } else fail("Unknown advance action");
  const j = await d.journal(
    s,
    b.date,
    `Advance ${action} ${a.number}`,
    entries,
    "ADVANCE_" + action.toUpperCase(),
    id,
  );
  done();
  if (inv)
    await s.set("documents", inv.id, {
      outstandingMinor: inv.outstandingMinor - value,
      outstandingCurrencyMinor:
        inv.outstandingMinor === value
          ? 0
          : round(
              BigInt(inv.outstandingCurrencyMinor ?? inv.outstandingMinor) *
                BigInt(inv.outstandingMinor - value),
              inv.outstandingMinor,
            ),
    });
  await s.add("advanceUses", {
    advanceId: id,
    kind: action.toUpperCase(),
    documentId: inv?.id || null,
    date: b.date,
    amountMinor: value,
    journalId: j.id,
  });
  await s.audit("ADVANCE_" + action.toUpperCase(), id);
  return s.set("advances", id, { availableMinor: a.availableMinor - value });
}
export async function fulfill(s, b) {
  const o = await s.get("orders", b.orderId);
  if (!["CONFIRMED", "PARTIAL"].includes(o.status) || o.kind === "QUOTE")
    fail("Confirm the sales or purchase order first");
  await after(b.date, o.date);
  date(b.dueDate);
  if (b.dueDate < b.date) fail("Due date precedes posting date");
  await d.active(s, "warehouses", b.warehouseId);
  const fx = await currencyRate(s, o.currencyCode, b.date);
  const ar = o.kind === "SALES",
    settings = await d.controls(s),
    grnOnly = !ar && settings.billFromGrn === true,
    fNumber = await nextNumber(s, SERIES[ar ? "AR_DELIVERY" : "AP_RECEIPT"], { manual: b.number, date: b.date }),
    prior = await s.all("fulfillments", { orderId: o.id }),
    lines = [],
    entries = [],
    seen = new Set();
  for (const raw of validLines(b)) {
    const i = num(raw.lineIndex, "Line index"),
      l = o.lines[i];
    if (!l || seen.has(i)) fail("Invalid or duplicated order line");
    seen.add(i);
    const q = scaled(raw.quantity),
      used = prior
        .flatMap((f) => f.lines)
        .filter((x) => x.orderLineIndex === i)
        .reduce((a, x) => a + x.quantity4, 0);
    if (q <= 0 || used + q > l.quantity4)
      fail("Fulfillment exceeds remaining order quantity");
    const part = (key) =>
      round(BigInt(l[key]) * BigInt(used + q), l.quantity4) -
      round(BigInt(l[key]) * BigInt(used), l.quantity4);
    const netCurrency = part(
        l.netCurrencyMinor != null ? "netCurrencyMinor" : "netMinor",
      ),
      taxCurrency = part(
        l.taxCurrencyMinor != null ? "taxCurrencyMinor" : "taxMinor",
      );
    const net = currencyConvert(netCurrency, fx.rate8),
      tax = currencyConvert(taxCurrency, fx.rate8);
    let cost = 0;
    if (l.itemId) {
      const item = await d.active(s, "items", l.itemId);
      if (item.itemType === "STOCK") {
        let tags = raw.tags || [];
        if (!ar && !tags.length && item.trackingMode === "LOT") {
          const expiry = item.shelfLifeDays ? new Date(Date.parse(b.date) + item.shelfLifeDays * 86400000).toISOString().slice(0, 10) : null;
          tags = [{ tag: `${fNumber}-${i + 1}`, quantity: String(q / 10000), ...(expiry ? { expiryDate: expiry } : {}) }];
          raw.tags = tags;
        }
        cost = await d.moveStock(
          s,
          item.id,
          b.warehouseId,
          q,
          ar ? 0 : net,
          b.date,
          `${fNumber} ${ar ? "delivery" : "receipt"} ${o.number || "order " + o.id}`,
          ar,
          tags,
        );
        if (ar && cost)
          entries.push(
            side(item.cogsAccountId, cost, true),
            side(item.inventoryAccountId, cost, false),
          );
        else if (!ar && cost)
          entries.push(
            side(item.inventoryAccountId, cost, true),
            side(await d.standard(s, "2200"), cost, false),
          );
      }
    }
    lines.push({
      ...l,
      tags: raw.tags || [],
      currencyCode: fx.currencyCode,
      netCurrencyMinor: netCurrency,
      taxCurrencyMinor: taxCurrency,
      totalCurrencyMinor: netCurrency + taxCurrency,
      orderLineIndex: i,
      quantity4: q,
      quantity: q / 10000,
      netMinor: net,
      taxMinor: tax,
      totalMinor: net + tax,
      costMinor: cost,
    });
  }
  const f = await s.add("fulfillments", {
    kind: ar ? "AR_DELIVERY" : "AP_RECEIPT",
    number: fNumber,
    orderId: o.id,
    orderNumber: o.number || null,
    partyId: o.partyId,
    date: b.date,
    warehouseId: Number(b.warehouseId),
    externalRef: String(b.externalRef || ""),
    lines,
    status: "POSTED",
    billingStatus: grnOnly ? "UNBILLED" : "BILLED",
    totalMinor: lines.reduce((n, l) => n + l.netMinor, 0),
  });
  if (entries.length) {
    const j = await d.journal(
      s,
      b.date,
      `${f.kind} ${f.id}`,
      entries,
      f.kind,
      f.id,
    );
    await s.set("fulfillments", f.id, { journalId: j.id });
  } else await d.openPeriod(s, b.date);
  const complete0 = o.lines.every(
    (l, i) =>
      [...prior, f]
        .flatMap((x) => x.lines)
        .filter((x) => x.orderLineIndex === i)
        .reduce((n, x) => n + x.quantity4, 0) === l.quantity4,
  );
  if (grnOnly) {
    await s.set("orders", o.id, { status: complete0 ? "FULFILLED" : "PARTIAL" });
    await s.audit("GOODS_RECEIVED", f.id);
    return s.get("fulfillments", f.id);
  }
  const inv = await d.document(
    s,
    {
      currencyCode: fx.currencyCode,
      kind: ar ? "AR_INVOICE" : "AP_BILL",
      partyId: o.partyId,
      date: b.date,
      dueDate: b.dueDate,
      warehouseId: b.warehouseId,
      externalRef: b.externalRef,
      lines,
    },
    null,
  );
  // Preserve original tax snapshots and remaining rounding from the order.
  await s.set("documents", inv.id, {
    fulfillmentId: f.id,
    totalCurrencyMinor: lines.reduce((n, l) => n + l.totalCurrencyMinor, 0),
    lines,
    netMinor: lines.reduce((n, l) => n + l.netMinor, 0),
    taxMinor: lines.reduce((n, l) => n + l.taxMinor, 0),
    totalMinor: lines.reduce((n, l) => n + l.totalMinor, 0),
  });
  await s.set("fulfillments", f.id, { documentId: inv.id });
  const all = [...prior, f];
  const complete = o.lines.every(
    (l, i) =>
      all
        .flatMap((x) => x.lines)
        .filter((x) => x.orderLineIndex === i)
        .reduce((n, x) => n + x.quantity4, 0) === l.quantity4,
  );
  await s.set("orders", o.id, { status: complete ? "FULFILLED" : "PARTIAL" });
  await s.audit("ORDER_FULFILLED", o.id);
  return s.get("fulfillments", f.id);
}
export async function stockCount(s, b) {
  await d.active(s, "warehouses", b.warehouseId);
  date(b.date);
  const seen = new Set(),
    lines = [];
  for (const r of validLines(b)) {
    const item = await d.active(s, "items", r.itemId);
    if (item.itemType !== "STOCK" || seen.has(item.id))
      fail("Choose each stock item once");
    seen.add(item.id);
    const st = await d.stock(s, item.id, b.warehouseId),
      counted = scaled(r.quantity);
    if (counted < 0) fail("Count cannot be negative");
    lines.push({
      itemId: item.id,
      stockId: st.id,
      stockVersion: st.version,
      expected4: st.quantity4,
      counted4: counted,
      unitCostMinor: num(r.unitPriceMinor || 0),
      tags: r.tags || [],
    });
  }
  await d.account(s, b.offsetAccountId, "EXPENSE");
  return s.add("stockCounts", {
    date: b.date,
    warehouseId: Number(b.warehouseId),
    offsetAccountId: Number(b.offsetAccountId),
    reason: text(b.reason, "Count reason"),
    lines,
    status: "DRAFT",
  });
}
export async function countAction(s, id, action, b) {
  const c = await s.get("stockCounts", id);
  if (action !== "post" || c.status !== "DRAFT")
    fail("Count is not an unposted worksheet");
  if (c.createdBy === s.userId)
    fail("A different approver must post the stock count", 403);
  for (const l of c.lines) {
    const st = await s.get("stocks", l.stockId);
    if (st.version !== l.stockVersion)
      fail("Stock changed after counting; create a fresh count", 409);
    const delta = l.counted4 - l.expected4;
    if (delta)
      await d.inventoryAdjustment(s, {
        itemId: l.itemId,
        warehouseId: c.warehouseId,
        date: c.date,
        quantity: delta / 10000,
        valueMinor:
          delta > 0 ? round(BigInt(l.unitCostMinor) * BigInt(delta), 10000) : 0,
        offsetAccountId: c.offsetAccountId,
        reason: c.reason,
        tags: l.tags || [],
      });
  }
  await s.audit("STOCK_COUNT_POSTED", id);
  return s.set("stockCounts", id, { status: "POSTED", approvedBy: s.userId });
}
export async function session(s, b) {
  date(b.date);
  const a = await cash(s, b.cashAccountId);
  await d.active(s, "warehouses", b.warehouseId);
  if (
    (await s.all("posSessions", { status: "OPEN" })).some(
      (x) => x.createdBy === s.userId || x.register === String(b.register),
    )
  )
    fail("Cashier or register already has an open session");
  return s.add("posSessions", {
    register: text(b.register, "Register"),
    date: b.date,
    cashAccountId: a.id,
    warehouseId: Number(b.warehouseId),
    openingMinor: num(b.openingMinor || 0),
    status: "OPEN",
  });
}
export async function checkout(s, b) {
  const se = await s.get("posSessions", b.sessionId);
  if (se.status !== "OPEN" || se.createdBy !== s.userId)
    fail("Use your own open POS session");
  await after(b.date, se.date);
  const inv = await d.document(
      s,
      {
        ...b,
        kind: "AR_INVOICE",
        docType: "CASH_SALE",
        warehouseId: se.warehouseId,
        dueDate: b.date,
      },
      null,
    ),
    posted = await d.postDocument(s, inv.id);
  if (!Array.isArray(b.tenders) || !b.tenders.length)
    fail("Enter cash/card tenders");
  let total = 0;
  const receipts = [];
  for (const t of b.tenders) {
    const value = num(t.amountMinor, "Tender", 1);
    total += value;
    receipts.push(
      await d.settlement(s, {
        kind: "AR_RECEIPT",
        partyId: posted.partyId,
        date: b.date,
        cashAccountId: t.cashAccountId,
        bankRef:t.bankRef||b.bankRef||b.reference,paymentMethod:t.paymentMethod||b.paymentMethod,
        allocations: [{ documentId: posted.id, amountMinor: value }],
      }),
    );
  }
  if (total !== posted.totalMinor)
    fail("Tender total must equal invoice total");
  const sale = await s.add("posSales", {
    sessionId: se.id,
    kind: "AR_POS",
    documentId: posted.id,
    partyId: posted.partyId,
    date: b.date,
    totalMinor: posted.totalMinor,
    status: "POSTED",
    tenders: b.tenders.map((t) => ({
      cashAccountId: Number(t.cashAccountId),
      amountMinor: Number(t.amountMinor),
    })),
    receiptIds: receipts.map((r) => r.id),
  });
  await s.audit("POS_CHECKOUT", sale.id);
  return sale;
}
export async function closeSession(s, id, b) {
  const se = await s.get("posSessions", id);
  if (se.status !== "OPEN" || se.createdBy !== s.userId)
    fail("Use your own open session");
  await after(b.date, se.date);
  const sales = await s.all("posSales", { sessionId: id });
  const takings = sales
    .flatMap((x) => x.tenders)
    .filter((t) => Number(t.cashAccountId) === se.cashAccountId)
    .reduce((n, t) => n + t.amountMinor, 0);
  const refunds = (await s.all("posReturns", { sessionId: id }))
    .flatMap((x) => x.tenders)
    .filter((t) => t.cashAccountId === se.cashAccountId)
    .reduce((n, t) => n + t.amountMinor, 0);
  const expected = se.openingMinor + takings - refunds,
    actual = num(b.countedMinor, "Counted cash");
  if (actual !== expected) text(b.reason, "Cash variance reason");
  await s.audit("POS_SESSION_CLOSED", id);
  return s.set("posSessions", id, {
    status: "CLOSED",
    closedDate: b.date,
    expectedMinor: expected,
    countedMinor: actual,
    varianceMinor: actual - expected,
    varianceReason: String(b.reason || ""),
  });
}
export async function dispose(s, id, b) {
  const a = await s.get("assets", id);
  if (a.status !== "ACTIVE") fail("Capitalize asset before disposal");
  await after(b.date, a.date);
  if ((a.depreciationMonths || []).some((m) => m > b.date.slice(0, 7)))
    fail("Disposal precedes existing depreciation");
  const cat = await s.get("assetCategories", a.categoryId),
    proceeds = num(b.proceedsMinor || 0),
    gain = proceeds - (a.costMinor - a.accumulatedMinor),
    entries = [];
  if (a.accumulatedMinor)
    entries.push(side(cat.accumulatedAccountId, a.accumulatedMinor, true));
  if (proceeds) {
    const ca = await cash(s, b.cashAccountId);
    entries.push(side(ca.id, proceeds, true));
  }
  entries.push(side(cat.assetAccountId, a.costMinor, false));
  if (gain) {
    await d.account(s, b.gainLossAccountId, gain > 0 ? "INCOME" : "EXPENSE");
    entries.push(side(Number(b.gainLossAccountId), Math.abs(gain), gain < 0));
  }
  const j = await d.journal(
    s,
    b.date,
    `Dispose ${a.code}`,
    entries,
    "ASSET_DISPOSAL",
    id,
  );
  await s.audit("ASSET_DISPOSED", id);
  return s.set("assets", id, {
    status: "DISPOSED",
    disposalDate: b.date,
    proceedsMinor: proceeds,
    gainLossMinor: gain,
    disposalJournalId: j.id,
  });
}
export async function assetTransfer(s, id, b) {
  const a = await s.get("assets", id);
  if (a.status !== "ACTIVE") fail("Asset must be active");
  await after(b.date, a.date);
  const branch = await d.active(s, "branches", b.branchId);
  await s.add("assetTransfers", {
    assetId: id,
    date: b.date,
    fromBranchId: a.branchId || null,
    toBranchId: branch.id,
    reason: text(b.reason, "Transfer reason"),
  });
  await s.audit("ASSET_TRANSFERRED", id);
  return s.set("assets", id, { branchId: branch.id });
}
export async function yearClose(s, b) {
  // the calendar names the year; its dates and the closing date follow
  if (b.fiscalYear) { const r = fiscal.rangeOf(await fiscal.companyOf(s), Number(b.fiscalYear)); b = { ...b, ...r, date: new Date(Date.parse(r.to) + 86400000).toISOString().slice(0, 10) }; }
  date(b.from);
  date(b.to);
  if (b.from > b.to) fail("Invalid fiscal year");
  if ((await s.all("yearCloses")).some((c) => fiscal.live(c) && c.from <= b.to && c.to >= b.from))
    fail("Year already closed or overlaps a closed year");
  const periods = (await s.all("periods"))
    .filter((p) => p.startDate >= b.from && p.endDate <= b.to)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  if (
    !periods.length ||
    periods[0].startDate !== b.from ||
    periods.at(-1).endDate !== b.to ||
    periods.some((p) => p.status !== "CLOSED")
  )
    fail("Close all fiscal periods covering the complete year first");
  for (let i = 1; i < periods.length; i++)
    if (
      Date.parse(periods[i].startDate) - Date.parse(periods[i - 1].endDate) !==
      86400000
    )
      fail("Fiscal periods have gaps");
  await after(b.date, b.to);
  if (b.date === b.to) fail("Post closing entry in the next open period");
  if (
    (await s.all("documents", { status: "DRAFT" })).some(
      (x) => x.date >= b.from && x.date <= b.to,
    )
  )
    fail("Unposted documents remain in the year");
  const accounts = await s.all("accounts"),
    // last year's closing entry is posted on the first day of this year: it is not this year's activity
    journalRows = (await s.all("journals")).filter(
      (j) => j.entryDate >= b.from && j.entryDate <= b.to && !/^YEAR_CLOSE/.test(j.sourceType),
    ),
    lines = [];
  let net = 0;
  for (const a of accounts.filter((a) =>
    ["INCOME", "EXPENSE"].includes(a.accountType),
  )) {
    const bal = journalRows
      .flatMap((j) => j.lines)
      .filter((l) => l.accountId === a.id)
      .reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
    if (bal) {
      lines.push(side(a.id, Math.abs(bal), bal < 0));
      net += bal;
    }
  }
  if (!lines.length) fail("No income or expense activity to close");
  const retained = await d.standard(s, "3100");
  if (net) lines.push(side(retained, Math.abs(net), net > 0));
  const r = await s.add("yearCloses", {
    from: b.from,
    to: b.to,
    date: b.date,
    ...(b.fiscalYear ? { fiscalYear: Number(b.fiscalYear) } : {}),
    status: "POSTED",
  });
  const j = await d.journal(
    s,
    b.date,
    `Year close ${b.from} to ${b.to}`,
    lines,
    "YEAR_CLOSE",
    r.id,
  );
  await s.audit("FISCAL_YEAR_CLOSED", r.id);
  return s.set("yearCloses", r.id, { journalId: j.id });
}
export async function simple(s, kind, b, old) {
  if (old) version(old, b);
  let row;
  if (["branches", "costCenters"].includes(kind)) {
    row = {
      code: text(b.code, "Code"),
      name: text(b.name, "Name"),
      isActive: b.isActive !== false,
    };
    if (old && row.code !== old.code) fail("Code is immutable");
    if (
      (await s.all(kind)).some((r) => r.id !== old?.id && r.code === row.code)
    )
      fail("Code already exists");
  }
  if (kind === "budgets") {
    const a = await d.account(s, b.accountId);
    date(b.from);
    date(b.to);
    if (b.to < b.from) fail("Invalid budget period");
    if (b.costCenterId) await d.active(s, "costCenters", b.costCenterId);
    row = {
      name: text(b.name, "Name"),
      accountId: a.id,
      from: b.from,
      to: b.to,
      amountMinor: num(b.amountMinor),
      costCenterId: b.costCenterId ? Number(b.costCenterId) : null,
    };
    if (
      (await s.all("budgets")).some(
        (r) =>
          r.id !== old?.id &&
          r.accountId === a.id &&
          r.costCenterId === row.costCenterId &&
          r.from <= row.to &&
          r.to >= row.from,
      )
    )
      fail("Budget periods overlap");
  }
  if (kind === "activities") {
    await d.active(s, "customers", b.customerId);
    date(b.date);
    row = {
      customerId: Number(b.customerId),
      date: b.date,
      name: text(b.name, "Activity"),
      notes: text(b.notes, "Notes", 2000),
      status: b.status === "DONE" ? "DONE" : "OPEN",
    };
  }
  if (kind === "supplierPrices") {
    await d.active(s, "suppliers", b.supplierId);
    await d.active(s, "items", b.itemId);
    date(b.from);
    date(b.to);
    if (b.to < b.from) fail("Invalid price dates");
    row = {
      supplierId: Number(b.supplierId),
      itemId: Number(b.itemId),
      from: b.from,
      to: b.to,
      unitPriceMinor: num(b.unitPriceMinor, "Price", 1),
      minimumQuantity: scaled(b.minimumQuantity || 1) / 10000,
    };
    if (row.minimumQuantity <= 0) fail("Minimum quantity must be positive");
  }
  if (!row) fail("Unknown master");
  const r = old ? await s.set(kind, old.id, row) : await s.add(kind, row);
  await s.audit(kind.toUpperCase() + "_SAVED", r.id);
  return r;
}
export async function requisition(s, b) {
  date(b.date);
  const lines = [];
  for (const l of validLines(b)) {
    await d.active(s, "items", l.itemId);
    const q = scaled(l.quantity);
    if (q <= 0) fail("Quantity must be positive");
    lines.push({
      itemId: Number(l.itemId),
      description: String(l.description || ""),
      quantity: q / 10000,
      unitPriceMinor: num(l.unitPriceMinor, "Estimated unit price", 1),
      neededDate: l.neededDate ? date(l.neededDate) : b.neededDate ? date(b.neededDate) : null,
    });
  }
  const totalMinor = lines.reduce((n, l) => n + round(BigInt(l.unitPriceMinor) * BigInt(scaled(String(l.quantity))), 10000), 0);
  return s.add("requisitions", {
    number: await nextNumber(s, SERIES.REQUISITION, { manual: b.number, date: b.date }),
    jobId: b.jobId ? Number(b.jobId) : null,
    costCategory: b.costCategory ? String(b.costCategory).toUpperCase() : null,
    totalMinor,
    neededDate: b.neededDate ? date(b.neededDate) : null,
    date: b.date,
    name: text(b.name, "Requisition"),
    lines,
    reason: text(b.reason, "Reason"),
    status: "DRAFT",
  });
}
export async function requisitionAction(s, id, action, b) {
  const r = await s.get("requisitions", id);
  if (action === "approve") {
    if (r.status !== "DRAFT" || r.createdBy === s.userId)
      fail("Independent approval required");
    const limit = (await d.controls(s)).poApprovalLimitMinor;
    if (limit != null && (r.totalMinor || 0) > limit && s.authUser?.role !== "ADMIN")
      fail(`Requisitions above ${(limit / 100).toLocaleString()} need director (administrator) approval`, 403);
    return s.set("requisitions", id, {
      status: "APPROVED",
      approvedBy: s.userId,
    });
  }
  if (action === "order") {
    if (r.status !== "APPROVED") fail("Approve requisition first");
    const o = await d.order(
      s,
      {
        kind: "PURCHASE",
        partyId: b.supplierId,
        date: date(b.date),
        lines: r.lines.map((l) => ({ ...l, quantity: String(l.quantity) })),
        notes: `Requisition ${r.number || id}`,
        requisitionId: id,
        jobId: r.jobId || undefined,
        costCategory: r.costCategory || undefined,
      },
      null,
    );
    await s.set("requisitions", id, { status: "ORDERED", orderId: o.id });
    return o;
  }
  fail("Invalid requisition action");
}
export async function cheque(s, b) {
  const bank = await d.active(s, "bankAccounts", b.bankAccountId),
    pay = await s.get("settlements", b.settlementId);
  if (
    pay.kind !== "AP_PAYMENT" ||
    pay.status !== "POSTED" ||
    pay.cashAccountId !== bank.glAccountId
  )
    fail("Choose a posted supplier payment from this bank");
  date(b.date);
  if (b.date < pay.date) fail("Cheque date cannot precede payment");
  if (
    (await s.all("cheques")).some(
      (c) =>
        (c.bankAccountId === bank.id && c.number === b.number) ||
        c.settlementId === pay.id,
    )
  )
    fail("Duplicate cheque number or payment");
  return s.add("cheques", {
    bankAccountId: bank.id,
    settlementId: pay.id,
    number: text(b.number, "Cheque number"),
    payee: text(b.payee, "Payee"),
    date: b.date,
    amountMinor: pay.cashMinor ?? pay.totalMinor - (pay.withholdingMinor || 0),
    status: "ISSUED",
  });
}
export async function chequeAction(s, id, action, b) {
  const c = await s.get("cheques", id),
    pay = await s.get("settlements", c.settlementId);
  await after(b.date, c.date);
  text(b.reason, "Reason");
  if (action === "clear" && c.status === "ISSUED") {
    const canonicalMatch=(await s.all('bankMatches',{bankAccountId:c.bankAccountId})).some(m=>m.status==='ACTIVE'&&m.erpItems.some(i=>i.journalId===pay.journalId));
    if (!canonicalMatch&&
      !(
        await s.all("bankLines", {
          bankAccountId: c.bankAccountId,
          status: "MATCHED",
        })
      ).some((l) => l.journalId === pay.journalId)
    )
      fail("Match this payment to a statement before clearing");
    return s.set("cheques", id, { status: "CLEARED", clearedDate: b.date });
  }
  if (
    ["bounce", "cancel"].includes(action) &&
    ["ISSUED", "CLEARED"].includes(c.status)
  ) {
    await d.reverseSettlement(s, pay.id, b);
    return s.set("cheques", id, {
      status: action === "bounce" ? "BOUNCED" : "CANCELLED",
      reversalDate: b.date,
    });
  }
  fail("Invalid cheque transition");
}
export async function unmatch(s, id, b) {
  const line = await s.get("bankLines", id);
  if (line.status !== "MATCHED") fail("Statement line is not matched");
  if (
    (
      await s.all("bankReconciliations", {
        bankAccountId: line.bankAccountId,
        status: "COMPLETED",
      })
    ).some((r) => r.date >= line.date)
  )
    fail("Reopen reconciliation before unmatching");
  await s.audit("STATEMENT_UNMATCHED", id);
  return s.set("bankLines", id, {
    status: "UNMATCHED",
    journalId: null,
    lineIndex: null,
  });
}
export async function bankImport(s, b) {
  if (!Array.isArray(b.lines) || !b.lines.length || b.lines.length > 500)
    fail("Import between 1 and 500 statement rows");
  const rows = [];
  for (const line of b.lines)
    rows.push(await d.bankLine(s, { ...line, bankAccountId: b.bankAccountId }));
  await s.audit("STATEMENT_IMPORTED", rows[0].id);
  return { imported: rows.length, rows };
}
export async function autoMatch(s,b){const {MatchingEngine}=await import('./bank-recon.js');return MatchingEngine.run(s,Number(b.bankAccountId));}
export async function reverseJournal(s, id, b) {
  const j = await s.get("journals", id);
  await bankReference.assertJournalMutable(s,id);
  if (j.sourceType !== "MANUAL_JOURNAL" || j.reversalJournalId)
    fail("Only unreversed manual journals use this action");
  await after(b.date, j.entryDate);
  text(b.reason, "Reason");
  if (
    (await s.all("bankLines", { status: "MATCHED" })).some(
      (l) => l.journalId === j.id,
    )
  )
    fail("Unmatch bank statement lines before reversing");
  const r = await d.journal(
    s,
    b.date,
    b.reason,
    d.mirror(j.lines),
    "MANUAL_REVERSAL",
    id,
  );
  await bankReference.offsetPair(s, id, r.id, b.date);
  // the voucher follows its journal, so the voucher list never shows a reversed entry as live
  for (const v of await s.all("expenses", { journalId: id })) await s.set("expenses", v.id, { status: "REVERSED", reversalJournalId: r.id, reversalDate: b.date });
  return s.set("journals", id, {
    reversalJournalId: r.id,
    reversalDate: b.date,
  });
}
export async function reporting(s, kind, q = {}) {
  const end = date(q.asOf || q.to || localDay()),
    start = date(q.from || "1900-01-01");
  if (start > end) fail("Report start date exceeds end date");
  if (kind === "withholding")
    return {
      rows: (await s.all("taxWithholdings"))
        .filter((w) => w.date >= start && w.date <= end)
        .flatMap((w) => [
          { ...w, amountMinor: w.amountMinor },
          ...(w.reversalDate && w.reversalDate <= end
            ? [
                {
                  ...w,
                  date: w.reversalDate,
                  amountMinor: -w.amountMinor,
                  kind: "REVERSAL",
                },
              ]
            : []),
        ]),
    };
  if (kind === "reorder") {
    const stock = await s.all("stocks");
    return {
      rows: (await s.all("items"))
        .filter((i) => i.itemType === "STOCK" && i.isActive)
        .map((i) => ({
          ...i,
          onHand: stock
            .filter((x) => x.itemId === i.id)
            .reduce((n, x) => n + x.quantity4 / 10000, 0),
        }))
        .filter((i) => i.onHand < (i.reorderLevel || 0)),
    };
  }
  const accounts = await s.all("accounts"),
    journals = (await s.all("journals")).filter(
      (j) =>
        j.entryDate >= start &&
        j.entryDate <= end &&
        !/^YEAR_CLOSE/.test(j.sourceType),
    );
  if (kind === "budget-actual") {
    const rows = [];
    for (const b of await s.all("budgets")) {
      const a = await s.get("accounts", b.accountId),
        js = (await s.all("journals")).filter(
          (j) =>
            j.entryDate >= b.from &&
            j.entryDate <= b.to &&
            j.entryDate <= end &&
            !/^YEAR_CLOSE/.test(j.sourceType),
        );
      const actual = js
        .flatMap((j) => j.lines)
        .filter(
          (l) =>
            l.accountId === a.id &&
            (!b.costCenterId || l.costCenterId === b.costCenterId),
        )
        .reduce(
          (n, l) =>
            n +
            (a.normalBalance === "CREDIT"
              ? l.creditMinor - l.debitMinor
              : l.debitMinor - l.creditMinor),
          0,
        );
      rows.push({
        ...b,
        accountCode: a.code,
        actualMinor: actual,
        varianceMinor: b.amountMinor - actual,
      });
    }
    return { rows };
  }
  if (kind === "asset-register")
    return { rows: await historicalAssets(s, end) };
  if (kind === "depreciation") return { rows: await depreciationRows(s, start, end) };
  if (kind === "supplier-performance") {
    const receipts = await s.all("fulfillments"),
      orders = await s.all("orders"),
      rows = [];
    for (const p of await s.all("suppliers")) {
      const os = orders.filter(
          (o) => o.kind === "PURCHASE" && o.partyId === p.id,
        ),
        rs = receipts.filter(
          (r) => r.kind === "AP_RECEIPT" && r.partyId === p.id,
        );
      rows.push({
        id: p.id,
        code: p.code,
        name: p.name,
        orderCount: os.length,
        receivedCount: rs.length,
        orderedMinor: os.reduce((n, o) => n + o.totalMinor, 0),
        receivedMinor: rs
          .flatMap((r) => r.lines)
          .reduce((n, l) => n + l.totalMinor, 0),
      });
    }
    return { rows };
  }
  if (kind === "pos-daily") {
    const sales = (await s.all("posSales")).filter(
        (x) => x.date >= start && x.date <= end,
      ),
      m = new Map();
    for (const s of sales) {
      const r = m.get(s.date) || { date: s.date, saleCount: 0, totalMinor: 0 };
      r.saleCount++;
      r.totalMinor += s.totalMinor;
      m.set(s.date, r);
    }
    return {
      rows: [...m.values()].sort((a, b) => a.date.localeCompare(b.date)),
    };
  }
  if (kind === "inventory-reconciliation") {
    const valuation = await d.report(s, "stock-valuation", end),
      tb = await d.report(s, "trial-balance", end),
      items = await s.all("items"),
      map = new Map();
    for (const item of items.filter((i) => i.itemType === "STOCK"))
      map.set(item.inventoryAccountId, 0);
    for (const st of valuation.rows) {
      const i = items.find((i) => i.id === st.itemId);
      map.set(
        i.inventoryAccountId,
        (map.get(i.inventoryAccountId) || 0) + st.valueMinor,
      );
    }
    return {
      rows: [...map].map(([accountId, stockMinor]) => ({
        accountId,
        stockMinor,
        glMinor: tb.rows.find((a) => a.id === accountId)?.balanceMinor || 0,
        differenceMinor:
          stockMinor -
          (tb.rows.find((a) => a.id === accountId)?.balanceMinor || 0),
      })),
    };
  }
  if (kind === "profit-loss" && q.from) {
    const rows = accounts
      .filter((a) => ["INCOME", "EXPENSE"].includes(a.accountType))
      .map((a) => {
        const ls = journals
            .flatMap((j) => j.lines)
            .filter((l) => l.accountId === a.id),
          debit = ls.reduce((n, l) => n + l.debitMinor, 0),
          credit = ls.reduce((n, l) => n + l.creditMinor, 0);
        return {
          ...a,
          debitMinor: debit,
          creditMinor: credit,
          balanceMinor: debit - credit,
        };
      });
    const income = rows
        .filter((a) => a.accountType === "INCOME")
        .reduce((n, a) => n - a.balanceMinor, 0),
      expense = rows
        .filter((a) => a.accountType === "EXPENSE")
        .reduce((n, a) => n + a.balanceMinor, 0);
    return {
      rows,
      from: start,
      to: end,
      incomeMinor: income,
      expenseMinor: expense,
      profitMinor: income - expense,
    };
  }
  if (kind === "changes-in-equity") {
    const tb = await d.report(s, "trial-balance", end);
    return {
      rows: tb.rows
        .filter((a) => a.accountType === "EQUITY")
        .map((a) => ({ ...a, closingMinor: -a.balanceMinor })),
      currentProfitMinor: (await d.report(s, "profit-loss", end)).profitMinor,
    };
  }
  if (kind === "payment-schedule")
    return {
      rows: [...(await d.report(s, "ap-aging", end)).rows].sort((a, b) =>
        a.dueDate.localeCompare(b.dueDate),
      ),
    };
  if (kind === "general-ledger" && q.from)
    return {
      rows: journals.flatMap((j) =>
        d.mirror(j.lines),
      ),
    };
  return null;
}
export async function valueAdjustment(s, b) {
  const item = await d.active(s, "items", b.itemId),
    st = await d.stock(s, item.id, b.warehouseId);
  date(b.date);
  if (
    (
      await s.all("stockMoves", {
        itemId: item.id,
        warehouseId: Number(b.warehouseId),
      })
    ).some((m) => m.date > b.date)
  )
    fail("Value adjustments must be chronological");
  const delta = num(b.amountMinor, "Value adjustment", -9000000000000);
  if (!delta || st.quantity4 <= 0 || st.valueMinor + delta < 0)
    fail("Value adjustment requires stock and a nonnegative resulting value");
  const offset = await d.account(s, b.offsetAccountId, "EXPENSE"),
    layers = structuredClone(st.layers);
  let assigned = 0;
  if (layers.length)
    for (let i = 0; i < layers.length; i++) {
      const part =
        i === layers.length - 1
          ? delta - assigned
          : round(BigInt(delta) * BigInt(layers[i].quantity4), st.quantity4);
      if (layers[i].valueMinor + part < 0)
        fail("Adjustment would make a FIFO layer negative");
      layers[i].valueMinor += part;
      assigned += part;
    }
  await s.set("stocks", st.id, { valueMinor: st.valueMinor + delta, layers });
  const r = await s.add("stockMoves", {
    itemId: item.id,
    warehouseId: Number(b.warehouseId),
    date: b.date,
    quantity4: 0,
    valueMinor: delta,
    reference: text(b.reason, "Reason"),
  });
  const j = await d.journal(
    s,
    b.date,
    b.reason,
    [
      side(item.inventoryAccountId, Math.abs(delta), delta > 0),
      side(offset.id, Math.abs(delta), delta < 0),
    ],
    "INVENTORY_VALUE",
    r.id,
  );
  return { ...r, journalId: j.id };
}
export async function reverseBank(s, id, b) {
  const r = await s.get("expenses", id);
  await bankReference.assertJournalMutable(s,r.journalId);
  if (r.entityType !== "BANK" || r.status !== "POSTED")
    fail("Only posted bank movements can be reversed");
  await after(b.date, r.date);
  text(b.reason, "Reason");
  if (
    (await s.all("bankLines", { status: "MATCHED" })).some(
      (l) => l.journalId === r.journalId,
    )
  )
    fail("Unmatch the bank statement before reversing");
  const j = await s.get("journals", r.journalId),
    rev = await d.journal(
      s,
      b.date,
      b.reason,
      j.lines.map((l) => ({
        accountId: l.accountId,
        debitMinor: l.creditMinor,
        creditMinor: l.debitMinor,
      })),
      "BANK_REVERSAL",
      id,
    );
  await bankReference.offsetPair(s, r.journalId, rev.id, b.date);
  await s.audit("BANK_REVERSED", id);
  return s.set("expenses", id, {
    status: "REVERSED",
    reversalJournalId: rev.id,
    reversalDate: b.date,
  });
}
export class ImportPreview extends Error {
  constructor(rows) {
    super("Import preview");
    this.rows = rows;
  }
}
export async function masterImport(s, b) {
  if (
    ![
      "accounts",
      "customers",
      "suppliers",
      "items",
      "warehouses",
      "taxRates",
    ].includes(b.kind)
  )
    fail("Choose a supported master type");
  if (!Array.isArray(b.records) || !b.records.length || b.records.length > 500)
    fail("Import between 1 and 500 records");
  const rows = [];
  for (const raw of b.records) {
    if ((await s.all(b.kind, { code: String(raw.code) })).length)
      fail(`Code ${raw.code} already exists; imports never overwrite masters`);
    rows.push(await d.master(s, b.kind, raw, null));
  }
  if (b.preview !== false) throw new ImportPreview(rows);
  const r = await s.add("imports", {
    kind: b.kind,
    count: rows.length,
    ids: rows.map((x) => x.id),
    status: "COMMITTED",
  });
  await s.audit("MASTERS_IMPORTED", r.id);
  return r;
}
export async function foreignSettlement(s, b) {
  if (!["AR_RECEIPT", "AP_PAYMENT"].includes(b.kind))
    fail("Select receipt or payment");
  const ar = arKind(b.kind),
    p = await d.active(s, ar ? "customers" : "suppliers", b.partyId),
    a = await cash(s, b.cashAccountId);
  date(b.date);
  const fx = await currencyRate(s, b.currencyCode, b.date);
  if (fx.rate8 === 100000000)
    fail("Use the ordinary settlement form for base currency");
  const allocations = [],
    seen = new Set();
  let carrying = 0,
    foreign = 0;
  for (const raw of b.allocations || []) {
    const inv = await s.get("documents", raw.documentId),
      value = num(raw.currencyAmountMinor, "Foreign allocation", 1);
    if (
      seen.has(inv.id) ||
      inv.partyId !== p.id ||
      inv.kind !== (ar ? "AR_INVOICE" : "AP_BILL") ||
      inv.status !== "POSTED" ||
      inv.currencyCode !== fx.currencyCode ||
      b.date < inv.date ||
      value > inv.outstandingCurrencyMinor
    )
      fail("Invalid foreign-currency allocation");
    seen.add(inv.id);
    const base =
      value === inv.outstandingCurrencyMinor
        ? inv.outstandingMinor
        : round(
            BigInt(inv.outstandingMinor) * BigInt(value),
            inv.outstandingCurrencyMinor,
          );
    allocations.push({
      documentId: inv.id,
      amountMinor: base,
      currencyAmountMinor: value,
    });
    foreign += value;
    carrying += base;
    await s.set("documents", inv.id, {
      outstandingMinor: inv.outstandingMinor - base,
      outstandingCurrencyMinor: inv.outstandingCurrencyMinor - value,
    });
  }
  if (!allocations.length) fail("Allocate foreign amounts to documents");
  const paid = currencyConvert(foreign, fx.rate8),
    difference = paid - carrying,
    entries = [side(a.id, paid, ar), side(p.controlAccountId, carrying, !ar)];
  if (difference) {
    const gain = ar ? difference > 0 : difference < 0;
    await d.account(s, b.gainLossAccountId, gain ? "INCOME" : "EXPENSE");
    entries.push(
      side(Number(b.gainLossAccountId), Math.abs(difference), !gain),
    );
  }
  const r = await s.add("settlements", {
    kind: b.kind,
    partyId: p.id,
    date: b.date,
    cashAccountId: a.id,
    totalMinor: carrying,
    cashMinor: paid,
    totalCurrencyMinor: foreign,
    currencyCode: fx.currencyCode,
    rate8: fx.rate8,
    allocations,
    status: "POSTED",
    reference: String(b.reference || ""),
  });
  const ref=await bankReference.captureReference(s,b,{sourceCollection:"settlements",sourceId:r.id,glAccountId:a.id,amountMinor:paid,nativeAmountMinor:foreign,direction:ar?"IN":"OUT",partyId:p.id,kind:b.kind,date:b.date});
  await s.set("settlements",r.id,bankReference.referenceFields(ref));
  const j = await d.journal(s, b.date, `FX ${b.kind}`, entries, b.kind, r.id);
  await s.set("bankReferences",ref.id,{journalId:j.id,status:"POSTED"});
  return s.set("settlements", r.id, { journalId: j.id, number: ref.documentNumber });
}
export async function revalue(s, b) {
  date(b.date);
  await d.account(s, b.gainAccountId, "INCOME");
  await d.account(s, b.lossAccountId, "EXPENSE");
  const docs = (await s.all("documents")).filter(
      (x) =>
        x.status === "POSTED" &&
        x.date <= b.date &&
        x.rate8 !== 100000000 &&
        x.outstandingCurrencyMinor > 0,
    ),
    rows = [],
    entries = [];
  for (const inv of docs) {
    if (
      (await s.all("settlements")).some(
        (r) =>
          r.allocations.some((a) => a.documentId === inv.id) && r.date > b.date,
      ) ||
      (await s.all("credits", { documentId: inv.id })).some(
        (c) => c.date > b.date,
      ) ||
      (await s.all("advanceUses", { documentId: inv.id })).some(
        (c) => c.date > b.date,
      )
    )
      fail("Revaluation precedes later activity on an open document");
    if (
      (await s.all("revaluations")).some(
        (r) => r.lines.some((l) => l.documentId === inv.id) && r.date > b.date,
      )
    )
      fail("Revaluation must follow existing revaluations");
    const fx = await currencyRate(s, inv.currencyCode, b.date),
      base = currencyConvert(inv.outstandingCurrencyMinor, fx.rate8),
      delta = base - inv.outstandingMinor;
    if (!delta) continue;
    const ar = arKind(inv.kind),
      p = await s.get(ar ? "customers" : "suppliers", inv.partyId),
      gain = ar ? delta > 0 : delta < 0;
    entries.push(
      side(p.controlAccountId, Math.abs(delta), ar ? delta > 0 : delta < 0),
      side(
        gain ? Number(b.gainAccountId) : Number(b.lossAccountId),
        Math.abs(delta),
        !gain,
      ),
    );
    rows.push({
      documentId: inv.id,
      kind: inv.kind,
      partyId: inv.partyId,
      oldMinor: inv.outstandingMinor,
      newMinor: base,
      differenceMinor: delta,
      rate8: fx.rate8,
    });
    await s.set("documents", inv.id, { outstandingMinor: base });
  }
  if (!rows.length) fail("No foreign-currency carrying differences to revalue");
  const r = await s.add("revaluations", {
      date: b.date,
      lines: rows,
      status: "POSTED",
    }),
    j = await d.journal(
      s,
      b.date,
      "Foreign currency revaluation",
      entries,
      "FX_REVALUATION",
      r.id,
    );
  await s.audit("CURRENCY_REVALUED", r.id);
  return s.set("revaluations", r.id, { journalId: j.id });
}
export async function paymentPlan(s, b) {
  date(b.date);
  const supplier = await d.active(s, "suppliers", b.supplierId),
    cashAccount = await cash(s, b.cashAccountId),
    allocations = [];
  if (!Array.isArray(b.allocations) || !b.allocations.length)
    fail("Select open bills and planned payment amounts");
  const seen = new Set();
  for (const a of b.allocations) {
    const inv = await s.get("documents", a.documentId),
      value = num(a.amountMinor, "Planned allocation", 1);
    if (
      seen.has(inv.id) ||
      inv.kind !== "AP_BILL" ||
      inv.status !== "POSTED" ||
      inv.partyId !== supplier.id ||
      inv.outstandingMinor < value
    )
      fail("Invalid or duplicated planned bill");
    seen.add(inv.id);
    allocations.push({ documentId: inv.id, amountMinor: value });
  }
  return s.add("paymentPlans", {
    kind: "AP_PLAN",
    supplierId: supplier.id,
    partyId: supplier.id,
    date: b.date,
    cashAccountId: cashAccount.id,
    allocations,
    totalMinor: allocations.reduce((n, x) => n + x.amountMinor, 0),
    status: "DRAFT",
  });
}
export async function paymentPlanAction(s, id, action, b) {
  const p = await s.get("paymentPlans", id);
  if (action === "approve" && p.status === "DRAFT") {
    if (p.createdBy === s.userId)
      fail("An independent reviewer must approve the payment plan", 403);
    return s.set("paymentPlans", id, {
      status: "APPROVED",
      approvedBy: s.userId,
    });
  }
  if (action === "pay" && p.status === "APPROVED") {
    const r = await d.settlement(s, {
      kind: "AP_PAYMENT",
      partyId: p.partyId,
      date: date(b.date),
      cashAccountId: p.cashAccountId,
      allocations: p.allocations,
      ...b,
      reference: `Payment plan ${id}`,
    });
    return s.set("paymentPlans", id, { status: "PAID", settlementId: r.id });
  }
  fail("Invalid payment plan action");
}
export async function reservation(s, b) {
  const r = await s.get("repairs", b.repairId);
  if (!["APPROVED", "IN_PROGRESS"].includes(r.status))
    fail("Customer-approved repair required");
  const item = await d.active(s, "items", b.itemId),
    st = await d.stock(s, item.id, b.warehouseId),
    q = scaled(b.quantity);
  if (item.itemType !== "STOCK" || q <= 0)
    fail("Choose stock and positive quantity");
  const held = (
    await s.all("repairReservations", {
      itemId: item.id,
      warehouseId: Number(b.warehouseId),
      status: "ACTIVE",
    })
  ).reduce((n, x) => n + x.quantity4, 0);
  if (st.quantity4 - held < q) fail("Insufficient unreserved stock", 409);
  if (item.trackingMode && item.trackingMode !== "NONE") {
    const tags = b.tags || [];
    if (tags.reduce((n, t) => n + scaled(t.quantity), 0) !== q)
      fail("Reserve exact lot/serial allocations");
    for (const t of tags) {
      const st = (
          await s.all("stockTags", {
            itemId: item.id,
            warehouseId: Number(b.warehouseId),
            tag: t.tag,
          })
        )[0],
        reserved = (
          await s.all("repairReservations", {
            itemId: item.id,
            warehouseId: Number(b.warehouseId),
            status: "ACTIVE",
          })
        )
          .flatMap((x) => x.tags || [])
          .filter((x) => x.tag === t.tag)
          .reduce((n, x) => n + scaled(x.quantity), 0);
      if (
        !st ||
        st.quantity4 - reserved < scaled(t.quantity) ||
        scaled(t.quantity) <= 0
      )
        fail("Lot or serial is unavailable for reservation");
    }
  }
  return s.add("repairReservations", {
    repairId: r.id,
    itemId: item.id,
    warehouseId: Number(b.warehouseId),
    quantity4: q,
    tags: b.tags || [],
    status: "ACTIVE",
  });
}
export async function reservationAction(s, id, action, b) {
  const r = await s.get("repairReservations", id);
  if (r.status !== "ACTIVE") fail("Reservation is no longer active");
  if (action === "release")
    return s.set("repairReservations", id, { status: "RELEASED" });
  if (action === "issue") {
    await s.set("repairReservations", id, { status: "ISSUED" });
    const result = await repairOps(s, r.repairId, "parts", {
      date: date(b.date),
      itemId: r.itemId,
      warehouseId: r.warehouseId,
      quantity: r.quantity4 / 10000,
      tags: r.tags,
    });
    return { ...r, status: "ISSUED", repair: result };
  }
  fail("Invalid reservation action");
}
export async function returnRepairPart(s, id, b) {
  const r = await s.get("repairs", id);
  if (!["APPROVED", "IN_PROGRESS"].includes(r.status))
    fail("Return unused parts before quality check and invoicing");
  const index = num(b.partIndex, "Part index"),
    p = r.parts[index];
  if (!p) fail("Choose an issued part line");
  const q = scaled(b.quantity),
    returned = p.returned4 || 0;
  if (q <= 0 || q + returned > p.quantity4)
    fail("Return exceeds issued quantity");
  const value =
    round(BigInt(p.costMinor) * BigInt(q + returned), p.quantity4) -
    round(BigInt(p.costMinor) * BigInt(returned), p.quantity4);
  date(b.date);
  const item = await s.get("items", p.itemId);
  await d.moveStock(
    s,
    p.itemId,
    p.warehouseId,
    q,
    value,
    b.date,
    `Repair ${id} unused part return`,
    false,
    b.tags || [],
    true,
  );
  if (value)
    await d.journal(
      s,
      b.date,
      `Repair ${id} part return`,
      [
        side(item.inventoryAccountId, value, true),
        side(await d.standard(s, "1450"), value, false),
      ],
      "REPAIR_PART_RETURN",
      id,
    );
  const parts = structuredClone(r.parts);
  parts[index].returned4 = returned + q;
  await s.audit("REPAIR_PART_RETURNED", id);
  return s.set("repairs", id, { parts, wipMinor: r.wipMinor - value });
}
export async function warrantyClaim(s, b) {
  const r = await s.get("repairs", b.repairId);
  date(b.date);
  if (r.status !== "DELIVERED" || !r.warrantyStart)
    fail("Delivered repair with warranty required");
  const end = new Date(r.warrantyStart + "T00:00:00Z");
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + r.warrantyMonths);
  const max = new Date(
    Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0),
  ).getUTCDate();
  end.setUTCDate(Math.min(day, max));
  if (b.date < r.warrantyStart || b.date > end.toISOString().slice(0, 10))
    fail("Claim is outside the warranty period");
  return s.add("warrantyClaims", {
    repairId: r.id,
    customerId: r.customerId,
    date: b.date,
    description: text(b.description, "Claim details", 2000),
    status: "OPEN",
  });
}
export async function claimAction(s, id, action, b) {
  const c = await s.get("warrantyClaims", id);
  if (
    !(
      (c.status === "OPEN" &&
        ["accept", "reject", "resolve"].includes(action)) ||
      (c.status === "ACCEPTED" && action === "resolve")
    )
  )
    fail("Invalid warranty claim action");
  text(b.reason, "Decision evidence", 1000);
  return s.set("warrantyClaims", id, {
    status:
      action === "accept"
        ? "ACCEPTED"
        : action === "reject"
          ? "REJECTED"
          : "RESOLVED",
    reason: b.reason,
  });
}
export async function posReturn(s, b) {
  const sale = (
    await s.all("posSales", { documentId: Number(b.documentId) })
  )[0];
  if (!sale) fail("Choose a POS invoice");
  const se = await s.get("posSessions", b.sessionId);
  if (se.status !== "OPEN" || se.createdBy !== s.userId)
    fail("Use your own open session");
  await after(b.date, se.date);
  const c = await credit(s, { ...b, physicalReturn: true });
  if (c.availableMinor !== c.totalMinor)
    fail("POS return must create a refundable credit");
  const prev = (await s.all("posReturns", { saleId: sale.id })).reduce(
      (n, x) => n + x.totalMinor,
      0,
    ),
    tenders = [];
  let assigned = 0;
  for (let i = 0; i < sale.tenders.length; i++) {
    const t = sale.tenders[i];
    const value =
      i === sale.tenders.length - 1
        ? c.totalMinor - assigned
        : round(
            BigInt(t.amountMinor) * BigInt(prev + c.totalMinor),
            sale.totalMinor,
          ) - round(BigInt(t.amountMinor) * BigInt(prev), sale.totalMinor);
    assigned += value;
    if (value) {
      await creditAction(s, c.id, "refund", {
        date: b.date,
        amountMinor: value,
        cashAccountId: t.cashAccountId,
      });
      tenders.push({
        cashAccountId: Number(t.cashAccountId),
        amountMinor: value,
      });
    }
  }
  const r = await s.add("posReturns", {
    kind: "AR_POS_RETURN",
    sessionId: se.id,
    saleId: sale.id,
    documentId: sale.documentId,
    creditId: c.id,
    date: b.date,
    totalMinor: c.totalMinor,
    tenders,
    status: "POSTED",
  });
  await s.audit("POS_RETURNED", r.id);
  return r;
}
export async function bankCandidates(s,id){const {candidates}=await import('./bank-recon.js');const line=await s.get('bankLines',id),bank=await s.get('bankAccounts',line.bankAccountId);return {statementId:id,rows:await candidates(s,line,bank)};}
