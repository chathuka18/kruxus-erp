// 2.5: the one place that works out what was open on any date, for customers and
// suppliers. Ageing, customer/supplier statements, the control-account check and the
// dashboards all read from here, so they always agree with each other and with the ledger.
import { date } from "./values.js";

const kinds = (ar) => ({ doc: ar ? "AR_INVOICE" : "AP_BILL", pay: ar ? "AR_RECEIPT" : "AP_PAYMENT", credit: ar ? "AR_CREDIT" : "AP_CREDIT", advance: ar ? "AR_ADVANCE" : "AP_ADVANCE", party: ar ? "customers" : "suppliers" });

async function facts(s, ar) {
  const k = kinds(ar);
  const [docs, settlements, credits, creditUses, advances, advanceUses, writeOffs, revaluations, bankLines, journals] = await Promise.all([
    s.all("documents", { kind: k.doc }), s.all("settlements", { kind: k.pay }), s.all("credits", { kind: k.credit }), s.all("creditUses"), s.all("advances", { kind: k.advance }), s.all("advanceUses"),
    ar ? s.all("arWriteOffs") : [], s.all("revaluations"), ar ? s.all("bankLines") : [], s.all("journals", { sourceType: "OPENING_BALANCE" }),
  ]);
  const posting = new Map(journals.map((j) => [j.id, j.entryDate]));
  return {
    k, docs: docs.filter((d) => d.journalId), settlements, credits, creditUses, advances, advanceUses, writeOffs, revaluations,
    suspense: bankLines.filter((l) => l.resolvedJournalId && l.resolution),
    // migrated open items carry their old invoice date for ageing but enter the books on the go-live date
    from: (d) => (d.isOpeningBalance && posting.get(d.journalId)) || d.date,
  };
}
const add = (m, id, v) => m.set(id, (m.get(id) || 0) + v);

// Open documents, unapplied credit memos and unapplied prepayments as at a date.
export async function openItems(s, side, asOf) {
  date(asOf);
  const ar = side !== "AP", f = await facts(s, ar), used = new Map();
  const live = (r) => r.date <= asOf && !(r.status === "REVERSED" && r.reversalDate <= asOf);
  for (const r of f.settlements.filter(live)) for (const a of r.allocations || []) add(used, a.documentId, a.amountMinor);
  for (const c of f.credits.filter(live)) add(used, c.documentId, c.appliedMinor || 0);
  for (const u of [...f.creditUses, ...f.advanceUses]) if (["APPLY", "APPLICATION"].includes(u.kind) && live(u)) add(used, u.documentId, u.amountMinor);
  for (const w of f.writeOffs.filter(live)) for (const l of w.lines) add(used, l.documentId, l.amountMinor);
  for (const l of f.suspense.filter((x) => x.resolution.date <= asOf)) for (const a of l.resolution.allocations) add(used, a.documentId, a.amountMinor);
  for (const r of f.revaluations.filter((x) => x.date <= asOf)) for (const l of r.lines) add(used, l.documentId, -l.differenceMinor);
  const documents = f.docs.filter((d) => f.from(d) <= asOf && !(d.status === "REVERSED" && d.reversalDate <= asOf))
    .map((d) => ({ ...d, outstandingMinor: d.totalMinor - (used.get(d.id) || 0) })).filter((d) => d.outstandingMinor !== 0);
  const spent = (rows, key, id) => rows.filter((u) => u[key] === id && live(u)).reduce((n, u) => n + u.amountMinor, 0);
  const credits = f.credits.filter(live).map((c) => ({ ...c, availableMinor: c.totalMinor - (c.allocatedOriginalMinor ?? c.appliedMinor) - spent(f.creditUses, "creditId", c.id) })).filter((c) => c.availableMinor);
  const undone = (a) => { if (a.status !== "REVERSED") return false; const when = a.reversalDate || f.settlements.find((x) => x.id === a.settlementId)?.reversalDate; return !when || when <= asOf; };
  const advances = f.advances.filter((a) => a.date <= asOf && !undone(a)).map((a) => ({ ...a, availableMinor: a.totalMinor - spent(f.advanceUses, "advanceId", a.id) })).filter((a) => a.availableMinor);
  return { documents, credits, advances };
}

// Every movement on a customer's or supplier's account, with a running balance.
// The balance is open documents less unapplied credit memos and prepayments.
export async function statementRows(s, side, asOf, { from, partyId } = {}) {
  date(asOf);
  const ar = side !== "AP", f = await facts(s, ar), rows = [];
  const put = (when, party, number, type, charge, detail = "") => { if (when && when <= asOf && charge) rows.push({ partyId: party, date: when, number, type, detail, debitMinor: Math.max(0, charge), creditMinor: Math.max(0, -charge) }); };
  const docOf = new Map(f.docs.map((d) => [d.id, d]));
  for (const d of f.docs) {
    put(f.from(d), d.partyId, d.number, d.isOpeningBalance ? "OPENING_ITEM" : "DOCUMENT", d.totalMinor, d.externalRef || "");
    if (d.status === "REVERSED") put(d.reversalDate, d.partyId, d.number, "DOCUMENT_REVERSAL", -d.totalMinor);
  }
  for (const p of f.settlements) {
    // what the payment settled on the documents, plus any part kept as a prepayment
    const settled = (p.allocations || []).reduce((n, a) => n + a.amountMinor, 0) + (p.unappliedMinor || 0);
    put(p.date, p.partyId, p.number, "PAYMENT", -settled, p.bankRef || p.reference || "");
    if (p.status === "REVERSED") put(p.reversalDate, p.partyId, p.number, "PAYMENT_REVERSAL", settled);
  }
  for (const c of f.credits) put(c.date, c.partyId, c.number, "CREDIT_MEMO", -(c.totalMinor + ((c.appliedMinor || 0) - (c.allocatedOriginalMinor ?? c.appliedMinor ?? 0))), c.reason || "");
  for (const c of f.credits.filter((x) => x.status === "REVERSED")) put(c.reversalDate, c.partyId, c.number, "CREDIT_REVERSAL", c.totalMinor);
  for (const a of f.advances.filter((x) => !x.settlementId)) { put(a.date, a.partyId, a.number, "PREPAYMENT", -a.totalMinor, a.reference || ""); if (a.status === "REVERSED") put(a.reversalDate, a.partyId, a.number, "PREPAYMENT_REVERSAL", a.totalMinor); }
  const party = (rows2, id) => rows2.find((r) => r.id === id);
  for (const u of f.creditUses.filter((x) => x.kind === "REFUND")) { const c = party(f.credits, u.creditId); if (c) put(u.date, c.partyId, c.number, "REFUND", u.amountMinor); }
  for (const u of f.advanceUses.filter((x) => x.kind === "REFUND")) { const a = party(f.advances, u.advanceId); if (a) put(u.date, a.partyId, a.number, "REFUND", u.amountMinor); }
  for (const w of f.writeOffs) for (const l of w.lines) put(w.date, l.partyId, w.number, "WRITE_OFF", -l.amountMinor, l.number);
  for (const l of f.suspense) for (const a of l.resolution.allocations) { const d = docOf.get(a.documentId); if (d) put(l.resolution.date, d.partyId, l.reference || `STMT-${l.id}`, "PAYMENT", -a.amountMinor, "Identified deposit"); }
  for (const r of f.revaluations) for (const l of r.lines) { const d = docOf.get(l.documentId); if (d) put(r.date, d.partyId, d.number, "REVALUATION", l.differenceMinor); }
  rows.sort((a, b) => a.partyId - b.partyId || a.date.localeCompare(b.date));
  const out = [], balance = new Map();
  for (const r of rows) {
    if (partyId && r.partyId !== Number(partyId)) continue;
    const b = (balance.get(r.partyId) || 0) + r.debitMinor - r.creditMinor;
    balance.set(r.partyId, b);
    if (from && r.date < from) { const o = out.find((x) => x.partyId === r.partyId && x.type === "OPENING"); if (o) o.balanceMinor = b; else out.push({ partyId: r.partyId, date: from, number: "", type: "OPENING", detail: "Balance brought forward", debitMinor: 0, creditMinor: 0, balanceMinor: b }); continue; }
    out.push({ ...r, balanceMinor: b });
  }
  return out;
}
