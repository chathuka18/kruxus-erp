// 2.7: what an external auditor asks for. Checks that tie every sub-ledger to the general
// ledger, the schedules behind each balance, samples that can be drawn again, and the full
// history of who did what. Everything here only reads.
import * as amap from "./accounts-map.js";
import * as analytics from "./analytics.js";
import * as d from "./domain.js";
import * as fiscal from "./fiscal.js";
import * as jmod from "./journals.js";
import * as numbering from "./numbering.js";
import * as statements from "./statements.js";
import * as structure from "./structure.js";
import * as subledger from "./subledger.js";
import * as vat from "./vat.js";
import { fail } from "./db.js";
import { date, localDay, zoneOffset } from "./values.js";

const sum = (rows, k) => rows.reduce((n, r) => n + (typeof k === "function" ? k(r) : r[k] || 0), 0);
const addDays = (v, n) => new Date(Date.parse(v) + n * 864e5).toISOString().slice(0, 10);
const T = (key, label) => ({ key, label }), D = (key, label = "Date") => ({ key, label, type: "date" }), M = (key, label) => ({ key, label, type: "money" }), N = (key, label) => ({ key, label, type: "number" });
const localStamp = (iso) => (iso ? new Date(Date.parse(iso) + zoneOffset(new Date(iso))).toISOString().slice(0, 16).replace("T", " ") : "");
const words = (v) => { const t = String(v || "").replace(/[_-]+/g, " ").toLowerCase(); return (t.charAt(0).toUpperCase() + t.slice(1)).replace(/^(Ar|Ap|Gl|Vat|Fx|Pos|Iou|Sscl)\b/, (x) => x.toUpperCase()); };

// one read of what most schedules need, with names instead of numbers
async function context(s) {
  const [users, accounts, customers, suppliers, items, warehouses, banks, approvals] = await Promise.all([
    s.db.collection("users").find({}, { session: s.session, projection: { _id: 0, passwordHash: 0 } }).toArray(),
    ...["accounts", "customers", "suppliers", "items", "warehouses", "bankAccounts", "approvals"].map((k) => s.all(k)),
  ]);
  const by = (rows) => new Map(rows.map((r) => [r.id, r])), U = by(users), A = by(accounts), C = by(customers), S = by(suppliers);
  const party = (r) => { const p = (/^AP|PURCHASE/.test(String(r.kind || "")) ? S : C).get(r.partyId); return p ? `${p.code} ${p.name}` : ""; };
  const user = (id) => (id ? U.get(id)?.fullName || `User ${id}` : "");
  const decided = new Map();
  for (const a of approvals) if (["APPROVED", "CONSUMED"].includes(a.status)) {
    const names = [...new Set((a.decisions || []).filter((x) => x.decision === "APPROVE").map((x) => user(x.userId)))].join(", ");
    decided.set(`${a.recordTable}:${a.entityId}`, names);
  }
  return { users, accounts, customers, suppliers, items: by(items), warehouses: by(warehouses), banks, approvals, A, user, party, approver: (t, id) => decided.get(`${t}:${id}`) || "" };
}
async function journalRows(s, c, from, to) {
  const cache = new Map(), files = await structure.attachmentCounts(s).catch(() => ({})), out = [];
  const vouchers = new Map((await s.all("expenses")).filter((v) => v.journalId).map((v) => [v.journalId, v]));
  for (const j of (await s.all("journals")).filter((x) => x.entryDate >= from && x.entryDate <= to).sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.id - b.id)) {
    const src = await jmod.resolveSource(s, j, cache), posted = localStamp(j.createdAt), v = vouchers.get(j.id);
    const day = new Date(Date.parse(posted.slice(0, 10))).getUTCDay();
    out.push({
      id: j.id, table: "journals", batch: j.batchNumber || `#${j.id}`, date: j.entryDate, posted, lateDays: Math.round((Date.parse(posted.slice(0, 10)) - Date.parse(j.entryDate)) / 864e5), module: j.module || "GL", type: words(j.sourceType),
      source: src?.number || "", sourceTable: src?.table || "", sourceId: src?.id || null, memo: j.memo, amountMinor: j.totalMinor ?? sum(j.lines, "debitMinor"),
      preparedBy: v ? c.user(v.createdBy) : c.user(j.createdBy), postedBy: c.user(j.createdBy), approvedBy: src ? c.approver(src.table, src.id) : "",
      manual: /^MANUAL|^JOURNAL$/.test(j.sourceType || "") ? "Yes" : "", adjustment: j.auditAdjustment ? "Yes" : "", reversed: j.reversalJournalId ? "Yes" : "", offDay: day === 0 || day === 6 ? "Yes" : "",
      files: src ? files[`${src.table}:${src.id}`] || files[src.table]?.[src.id] || 0 : 0, balanced: sum(j.lines, "debitMinor") === sum(j.lines, "creditMinor"),
    });
  }
  return out;
}
const JCOLS = [T("batch", "Batch"), D("date", "Entry date"), T("posted", "Posted at"), N("lateDays", "Days after entry date"), T("module", "Module"), T("type", "Type"), T("source", "Document"), T("memo", "Description"), M("amountMinor", "Amount"), T("preparedBy", "Prepared by"), T("postedBy", "Posted by"), T("approvedBy", "Approved by"), T("manual", "Manual"), T("adjustment", "Audit adjustment"), T("reversed", "Reversed"), N("files", "Files")];

// ------------------------------------------------------------------ bank
async function bankPosition(s, c, to) {
  const [journals, matches, lines, sessions, old, ticked] = await Promise.all(["journals", "bankMatches", "bankLines", "bankReconSessions", "bankReconciliations", "bankRecs"].map((k) => s.all(k)));
  const L = new Map(lines.map((l) => [l.id, l])), out = [];
  for (const b of c.banks) {
    const cleared = new Set();
    for (const m of matches) if (m.status === "ACTIVE" && m.bankAccountId === b.id) {
      const on = m.clearedOn || (m.bankLineIds || []).map((id) => L.get(id)?.date || "9999").sort().at(-1) || "9999";
      if (on <= to) for (const i of m.erpItems || []) cleared.add(`${i.journalId}:${i.lineIndex}`);
    }
    for (const r of ticked) if (r.accountId === b.glAccountId && r.status === "COMPLETED" && r.statementDate <= to) for (const k of r.clearedKeys || []) cleared.add(k);
    const recs = [
      ...sessions.filter((x) => x.bankAccountId === b.id && x.status === "APPROVED" && x.periodTo <= to).map((x) => [x.periodTo, x.statementClosingBalanceMinor, x.approvedBy]),
      ...old.filter((x) => x.bankAccountId === b.id && x.status === "COMPLETED" && x.date <= to).map((x) => [x.date, x.closingBalanceMinor, x.updatedBy]),
      ...ticked.filter((x) => x.accountId === b.glAccountId && x.status === "COMPLETED" && x.statementDate <= to).map((x) => [x.statementDate, x.statementBalanceMinor, x.completedBy]),
    ].sort((x, y) => x[0].localeCompare(y[0]));
    let book = 0; const open = [];
    for (const j of journals) if (j.entryDate <= to) j.lines.forEach((l, i) => {
      if (l.accountId !== b.glAccountId) return;
      const v = l.debitMinor - l.creditMinor; book += v;
      if (!cleared.has(`${j.id}:${i}`)) open.push({ id: j.id, table: "journals", bank: `${b.code} ${b.name}`, date: j.entryDate, batch: j.batchNumber, memo: l.description || j.memo, amountMinor: v, ageDays: Math.round((Date.parse(to) - Date.parse(j.entryDate)) / 864e5) });
    });
    const last = recs.at(-1), unrecorded = lines.filter((l) => l.bankAccountId === b.id && l.date <= to && ["UNMATCHED", "SUGGESTED"].includes(l.status));
    const theirs = sum(unrecorded, (l) => (l.creditMinor || 0) - (l.debitMinor || 0));
    out.push({ bank: `${b.code} ${b.name}`, currency: b.currencyCode || "", bookMinor: book, outstandingMinor: sum(open, "amountMinor"), unrecordedMinor: theirs, expectedMinor: book - sum(open, "amountMinor") + theirs, statementDate: last?.[0] || "", statementMinor: last ? last[1] : null, approvedBy: last ? c.user(last[2]) : "", reconciled: last?.[0] === to || (last && !open.some((x) => x.date <= last[0]) && last[0] >= addDays(to, -1)) ? "Yes" : "", open });
  }
  return out;
}
// ------------------------------------------------------------------ document numbers
async function numberGaps(s, from, to) {
  const out = [], gone = new Map();
  for (const a of await s.all("audit")) if (/_DELETED$/.test(a.action) && a.snapshot?.number) gone.set(String(a.snapshot.number), a);
  const groups = new Map();
  for (const q of await numbering.listSequences(s)) { const k = `${q.collection}:${q.field}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(q); }
  for (const [k, list] of groups) {
    const [table, field] = k.split(":"), runs = new Map();
    for (const r of await s.all(table)) {
      const m = String(r[field] || "").match(/^(.*?)(\d+)$/), when = r.entryDate || r.date || "";
      if (!m || !when) continue;
      const key = m[1] + "|" + (m[2].startsWith("0") ? m[2].length : "");
      if (!runs.has(key)) runs.set(key, { prefix: m[1], width: m[2].length, all: new Map(), period: [] });
      const g = runs.get(key), n = Number(m[2]);
      g.all.set(n, [...(g.all.get(n) || []), r.id]);
      if (when >= from && when <= to) g.period.push(n);
    }
    for (const g of runs.values()) {
      if (!g.period.length) continue;
      let lo = Infinity, hi = -Infinity; for (const n of g.period) { if (n < lo) lo = n; if (n > hi) hi = n; }
      if (hi - lo > 200000) continue;
      const missing = [], deleted = [], twice = [];
      for (let n = lo; n <= hi; n++) { const text = g.prefix + String(n).padStart(g.width, "0"); if (!g.all.has(n)) (gone.has(text) ? deleted : missing).push(text); else if (g.all.get(n).length > 1) twice.push(text); }
      const name = list.find((q) => (q.prefix || "") === g.prefix)?.name || list[0].name;
      const show = (v) => (v.length > 12 ? v.slice(0, 12).join(", ") + ` and ${v.length - 12} more` : v.join(", "));
      out.push({ series: name, first: g.prefix + String(lo).padStart(g.width, "0"), last: g.prefix + String(hi).padStart(g.width, "0"), used: g.period.length, missingCount: missing.length, missing: show(missing), deletedCount: deleted.length, deleted: show(deleted), repeated: show(twice) });
    }
  }
  return out;
}
async function duplicateBills(s, c, from, to) {
  const m = new Map();
  for (const x of await s.all("documents", { kind: "AP_BILL" })) { if (!x.journalId || x.status === "REVERSED" || !x.externalRef) continue; const k = x.partyId + ":" + String(x.externalRef).toUpperCase().replace(/[^A-Z0-9]/g, ""); m.set(k, [...(m.get(k) || []), x]); }
  // the same supplier, amount and week under another reference is worth a look as well
  const near = new Map();
  for (const x of await s.all("documents", { kind: "AP_BILL" })) if (x.journalId && x.status !== "REVERSED" && x.date >= from && x.date <= to) { const k = `${x.partyId}:${x.totalMinor}`; near.set(k, [...(near.get(k) || []), x]); }
  const out = [], seen = new Set(), put = (x, why) => { if (seen.has(x.id) || x.date < from || x.date > to) return; seen.add(x.id); out.push({ id: x.id, table: "documents", why, party: c.party(x), number: x.number, date: x.date, reference: x.externalRef || "", amountMinor: x.totalMinor }); };
  for (const v of m.values()) if (v.length > 1) v.forEach((x) => put(x, "Same supplier reference"));
  for (const v of near.values()) if (v.length > 1) for (const x of v) if (v.some((y) => y.id !== x.id && Math.abs(Date.parse(y.date) - Date.parse(x.date)) <= 7 * 864e5)) put(x, "Same amount within a week");
  return out;
}
// ------------------------------------------------------------------ fixed assets movement
async function assetMovement(s, from, to) {
  const classes = await s.all("assetCategories"), txns = await s.all("faTransactions"), before = addDays(from, -1);
  const assets = (await s.all("assets")).filter((a) => !["DRAFT", "VOID"].includes(a.status)), rows = new Map();
  for (const a of assets) {
    const since = structure.inBooksFrom(a, txns); if (since > to) continue;
    const c = classes.find((x) => x.id === a.categoryId), r = rows.get(a.categoryId) || { className: c ? `${c.code} ${c.name}` : "No class", costOpenMinor: 0, additionsMinor: 0, disposalsMinor: 0, costCloseMinor: 0, accOpenMinor: 0, chargeMinor: 0, accDisposalsMinor: 0, accCloseMinor: 0, nbvMinor: 0 };
    const gone = a.status === "DISPOSED" && a.disposalDate, was = gone && a.disposalDate < from, left = gone && a.disposalDate >= from && a.disposalDate <= to;
    if (was) { rows.set(a.categoryId, r); continue; }
    const acc = (d2) => Math.min(structure.accumulatedAt(a, txns, d2), a.costMinor), open = since < from;
    if (open) { r.costOpenMinor += a.costMinor; r.accOpenMinor += acc(before); } else r.additionsMinor += a.costMinor;
    const end = left ? acc(a.disposalDate) : acc(to);
    r.chargeMinor += end - (open ? acc(before) : 0);
    if (left) { r.disposalsMinor -= a.costMinor; r.accDisposalsMinor -= end; } else { r.costCloseMinor += a.costMinor; r.accCloseMinor += end; r.nbvMinor += a.costMinor - end; }
    rows.set(a.categoryId, r);
  }
  return [...rows.values()];
}
const docRows = (c, rows) => rows.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
const doc = (c, table, x, extra = {}) => ({ id: x.id, table, number: x.number, date: x.date, party: c.party(x), reference: x.externalRef || x.bankRef || x.reference || "", status: words(x.status), preparedBy: c.user(x.createdBy), postedBy: c.user(x.postedBy || x.createdBy), approvedBy: c.approver(table, x.id), ...extra });
const WHO = [T("preparedBy", "Prepared by"), T("postedBy", "Posted by"), T("approvedBy", "Approved by")];
const DOCS = [T("number", "Number"), D("date"), T("party", "Name"), T("reference", "Reference"), T("status", "Status")];
const inside = (from, to) => (x) => x.date >= from && x.date <= to;
const posted = (x) => !!x.journalId || ["POSTED", "REVERSED"].includes(x.status);
const partyOpen = async (s, c, side, to) => {
  const o = await subledger.openItems(s, side, to), late = (x) => Math.max(0, Math.round((Date.parse(to) - Date.parse(x.dueDate || x.date)) / 864e5));
  return [...o.documents.map((x) => ({ ...doc(c, "documents", x), type: "Document", dueDate: x.dueDate, overdue: late(x), originalMinor: x.totalMinor, openMinor: x.outstandingMinor })), ...o.credits.map((x) => ({ ...doc(c, "credits", x), type: "Credit memo", overdue: 0, originalMinor: -x.totalMinor, openMinor: -x.availableMinor })), ...o.advances.map((x) => ({ ...doc(c, "advances", x), type: "Prepayment", overdue: 0, originalMinor: -x.totalMinor, openMinor: -x.availableMinor }))].sort((a, b) => a.party.localeCompare(b.party) || a.date.localeCompare(b.date));
};
const OPEN = [T("party", "Name"), T("type", "Type"), T("number", "Number"), D("date"), D("dueDate", "Due date"), N("overdue", "Days overdue"), M("originalMinor", "Original"), M("openMinor", "Open balance")];
const ageing = async (s, side, to) => { const a = await structure.ageing(s, { side, asOf: to }); return { columns: [T("code", "Code"), T("name", "Name"), ...a.labels.map((l) => M(l, l)), M("totalMinor", "Total"), M("unappliedMinor", "Unapplied"), M("netMinor", "Net")], rows: a.rows }; };
// what was settled after the date, on the balances open at the date
const later = async (s, c, side, to) => {
  const open = new Map((await subledger.openItems(s, side, to)).documents.map((x) => [x.id, x])), rows = [];
  for (const p of await s.all("settlements", { kind: side === "AR" ? "AR_RECEIPT" : "AP_PAYMENT" })) if (p.date > to && p.status !== "REVERSED") for (const a of p.allocations || []) { const x = open.get(a.documentId); if (x) rows.push({ id: p.id, table: "settlements", party: c.party(x), document: x.number, documentDate: x.date, openMinor: x.outstandingMinor, number: p.number, date: p.date, reference: p.bankRef || "", settledMinor: a.amountMinor }); }
  return { columns: [T("party", "Name"), T("document", "Document"), D("documentDate", "Document date"), M("openMinor", "Open at the date"), T("number", side === "AR" ? "Receipt" : "Payment"), D("date", "Settled on"), T("reference", "Reference"), M("settledMinor", "Settled")], rows };
};
const HISTORY = [T("at", "When"), T("user", "User"), T("type", "Type"), T("area", "Record type"), T("record", "Record"), T("detail", "What changed")];

// key, group, title, rights (besides reports), build
const S = [
  ["trial-balance", "General ledger", "Trial balance", null, async (s, c, f, t) => {
    const tb = await statements.statement(s, "trial-balance", { from: f, to: t }), adj = new Map();
    for (const j of await s.all("journals")) if (j.auditAdjustment && j.entryDate >= f && j.entryDate <= t) for (const l of j.lines) adj.set(l.accountId, (adj.get(l.accountId) || 0) + l.debitMinor - l.creditMinor);
    return { columns: [T("code", "Account"), T("name", "Name"), T("type", "Type"), M("openingMinor", "Opening"), M("debitMinor", "Debits"), M("creditMinor", "Credits"), M("unadjustedMinor", "Before adjustments"), M("adjustmentMinor", "Audit adjustments"), M("closingMinor", "Closing")], rows: tb.rows.map((r) => ({ id: r.id, table: "accounts", code: r.code, name: r.name, type: words(r.accountType), openingMinor: r.openingMinor, debitMinor: r.debitMinor, creditMinor: r.creditMinor, adjustmentMinor: adj.get(r.id) || 0, unadjustedMinor: r.closingMinor - (adj.get(r.id) || 0), closingMinor: r.closingMinor })) };
  }],
  ["general-ledger", "General ledger", "General ledger detail", null, async (s, c, f, t) => {
    const opening = new Map(), rows = [], J = (await s.all("journals")).filter((j) => j.entryDate <= t).sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.id - b.id), cache = new Map(), per = new Map();
    for (const j of J) { const src = j.entryDate >= f ? await jmod.resolveSource(s, j, cache) : null; for (const l of j.lines) { if (j.entryDate < f) { opening.set(l.accountId, (opening.get(l.accountId) || 0) + l.debitMinor - l.creditMinor); continue; } per.set(l.accountId, [...(per.get(l.accountId) || []), { id: j.id, table: "journals", date: j.entryDate, batch: j.batchNumber, source: src?.number || "", description: l.description || j.memo, debitMinor: l.debitMinor, creditMinor: l.creditMinor, postedBy: c.user(j.createdBy) }]); } }
    for (const a of c.accounts.slice().sort((x, y) => String(x.code).localeCompare(String(y.code)))) { let bal = opening.get(a.id) || 0; const mine = per.get(a.id) || []; if (!bal && !mine.length) continue; const name = `${a.code} ${a.name}`; rows.push({ account: name, date: f, description: "Opening balance", debitMinor: 0, creditMinor: 0, balanceMinor: bal }); for (const l of mine) { bal += l.debitMinor - l.creditMinor; rows.push({ account: name, ...l, balanceMinor: bal }); } }
    return { columns: [T("account", "Account"), D("date"), T("batch", "Batch"), T("source", "Document"), T("description", "Description"), M("debitMinor", "Debit"), M("creditMinor", "Credit"), M("balanceMinor", "Balance"), T("postedBy", "Posted by")], rows, noTotal: ["balanceMinor"] };
  }],
  ["journals", "General ledger", "Journal listing", null, async (s, c, f, t) => ({ columns: JCOLS, rows: await journalRows(s, c, f, t), note: await completeness(s, f, t) })],
  ["manual-journals", "General ledger", "Manual journals", null, async (s, c, f, t) => ({ columns: JCOLS, rows: (await journalRows(s, c, f, t)).filter((r) => r.manual) })],
  ["audit-adjustments", "General ledger", "Audit adjustments", null, async (s, c, f, t) => ({ columns: JCOLS, rows: (await journalRows(s, c, f, t)).filter((r) => r.adjustment) })],
  ["exceptions", "General ledger", "Journals to review", null, async (s, c, f, t) => {
    const all = await journalRows(s, c, f, t), sizes = all.map((r) => r.amountMinor).sort((a, b) => b - a), big = sizes[Math.min(sizes.length - 1, Math.max(0, Math.ceil(sizes.length / 100) - 1))] || 0;
    const why = (r) => [r.lateDays > 30 && `Posted ${r.lateDays} days after its date`, r.offDay && "Posted at a weekend", r.manual && !r.approvedBy && "Manual, no approval recorded", r.manual && r.amountMinor >= 1e6 && r.amountMinor % 1e6 === 0 && "Manual, round amount", r.reversed && "Reversed later", !r.source && r.type !== "Year close" && "No source document", sizes.length > 20 && r.amountMinor >= big && "Among the largest 1%"].filter(Boolean).join("; ");
    return { columns: [T("why", "Reason"), ...JCOLS.filter((x) => !["manual", "adjustment", "reversed"].includes(x.key))], rows: all.map((r) => ({ why: why(r), ...r })).filter((r) => r.why) };
  }],
  ["ar-open", "Receivables", "Customer balances by document", "SALES", async (s, c, f, t) => ({ columns: OPEN, rows: await partyOpen(s, c, "AR", t) })],
  ["ar-ageing", "Receivables", "Customer ageing", "SALES", async (s, c, f, t) => ageing(s, "AR", t)],
  ["ar-later", "Receivables", "Receipts after the period", "SALES", async (s, c, f, t) => later(s, c, "AR", t)],
  ["sales", "Receivables", "Sales invoices", "SALES", async (s, c, f, t) => ({ columns: [...DOCS, M("netMinor", "Net"), M("taxMinor", "Tax"), M("totalMinor", "Total"), ...WHO], rows: docRows(c, (await s.all("documents", { kind: "AR_INVOICE" })).filter(inside(f, t)).filter(posted).map((x) => doc(c, "documents", x, { netMinor: x.netMinor, taxMinor: x.taxMinor, totalMinor: x.totalMinor }))) })],
  ["sales-credits", "Receivables", "Credit memos and write-offs", "SALES", async (s, c, f, t) => ({ columns: [...DOCS, T("reason", "Reason"), M("totalMinor", "Total"), ...WHO], rows: docRows(c, [...(await s.all("credits", { kind: "AR_CREDIT" })).filter(inside(f, t)).map((x) => doc(c, "credits", x, { reason: x.reason, totalMinor: x.totalMinor })), ...(await s.all("arWriteOffs")).filter(inside(f, t)).map((x) => doc(c, "arWriteOffs", x, { reason: x.reason || "Write-off", totalMinor: sum(x.lines || [], "amountMinor") }))]) })],
  ["receipts", "Receivables", "Customer receipts", "SALES", async (s, c, f, t) => ({ columns: [...DOCS, T("method", "Method"), M("totalMinor", "Amount"), ...WHO], rows: docRows(c, (await s.all("settlements", { kind: "AR_RECEIPT" })).filter(inside(f, t)).map((x) => doc(c, "settlements", x, { method: x.paymentMethod, totalMinor: x.totalMinor }))) })],
  ["ap-open", "Payables", "Supplier balances by document", "PURCHASES", async (s, c, f, t) => ({ columns: OPEN, rows: await partyOpen(s, c, "AP", t) })],
  ["ap-ageing", "Payables", "Supplier ageing", "PURCHASES", async (s, c, f, t) => ageing(s, "AP", t)],
  ["ap-later", "Payables", "Payments after the period", "PURCHASES", async (s, c, f, t) => later(s, c, "AP", t)],
  ["purchases", "Payables", "Supplier bills", "PURCHASES", async (s, c, f, t) => ({ columns: [...DOCS, M("netMinor", "Net"), M("taxMinor", "Tax"), M("totalMinor", "Total"), ...WHO], rows: docRows(c, (await s.all("documents", { kind: "AP_BILL" })).filter(inside(f, t)).filter(posted).map((x) => doc(c, "documents", x, { netMinor: x.netMinor, taxMinor: x.taxMinor, totalMinor: x.totalMinor }))) })],
  ["payments", "Payables", "Supplier payments", "PURCHASES", async (s, c, f, t) => ({ columns: [...DOCS, T("method", "Method"), M("totalMinor", "Amount"), M("withholdingMinor", "Withheld"), ...WHO], rows: docRows(c, (await s.all("settlements", { kind: "AP_PAYMENT" })).filter(inside(f, t)).map((x) => doc(c, "settlements", x, { method: x.paymentMethod, totalMinor: x.totalMinor, withholdingMinor: x.withholdingMinor || 0 }))) })],
  ["grni", "Payables", "Received, not billed", "PURCHASES", async (s, c, f, t) => ({ columns: [T("number", "Receipt"), D("date"), T("party", "Supplier"), T("bill", "Billed later"), D("billDate", "Bill date"), M("totalMinor", "Value")], rows: await unbilled(s, c, t) })],
  ["duplicates", "Payables", "Possible duplicate bills", "PURCHASES", async (s, c, f, t) => ({ columns: [T("why", "Reason"), T("party", "Supplier"), T("number", "Bill"), D("date"), T("reference", "Supplier reference"), M("amountMinor", "Amount")], rows: await duplicateBills(s, c, f, t), noTotal: ["amountMinor"] })],
  ["cut-off", "Cut-off", "Cut-off around the end date", null, async (s, c, f, t) => {
    const a = addDays(t, -10), b = addDays(t, 10), near = (x) => x.date >= a && x.date <= b, kinds = { AR_INVOICE: "Sales invoice", AP_BILL: "Supplier bill" }, moved = new Map();
    for (const x of [...(await s.all("dispatches")), ...(await s.all("fulfillments"))]) if (x.documentId) moved.set(x.documentId, x);
    const rows = [...(await s.all("documents")).filter(near).filter(posted).map((x) => { const m = moved.get(x.id); return { ...doc(c, "documents", x), type: kinds[x.kind] || "Document", totalMinor: x.totalMinor, goods: m?.number || "", goodsDate: m?.date || "" }; }), ...(await s.all("fulfillments")).filter(near).filter((x) => !x.documentId).map((x) => ({ ...doc(c, "fulfillments", x), type: /^AP/.test(x.kind) ? "Goods receipt" : "Delivery", totalMinor: x.totalMinor || sum(x.lines || [], "totalMinor"), goods: x.number, goodsDate: x.date }))];
    return { columns: [T("side", "Period"), T("type", "Type"), ...DOCS, M("totalMinor", "Amount"), T("goods", "Goods document"), D("goodsDate", "Goods date"), T("check", "To check")], rows: rows.map((r) => ({ ...r, side: r.date <= t ? "Before the end" : "After the end", check: r.goodsDate && (r.goodsDate <= t) !== (r.date <= t) ? "Goods and document fall in different periods" : "" })).sort((x, y) => x.date.localeCompare(y.date)), noTotal: ["totalMinor"] };
  }],
  ["bank", "Cash", "Bank and cash balances", "BANKING", async (s, c, f, t) => ({ columns: [T("bank", "Account"), T("currency", "Currency"), M("bookMinor", "Balance in the ledger"), M("outstandingMinor", "Not yet at the bank"), M("unrecordedMinor", "On the statement, not recorded"), M("expectedMinor", "Expected at the bank"), D("statementDate", "Last reconciled to"), M("statementMinor", "Statement balance"), T("approvedBy", "Approved by")], rows: (await bankPosition(s, c, t)).map(({ open, ...r }) => r) })],
  ["bank-outstanding", "Cash", "Items not yet at the bank", "BANKING", async (s, c, f, t) => ({ columns: [T("bank", "Account"), D("date"), T("batch", "Batch"), T("memo", "Description"), N("ageDays", "Days"), M("amountMinor", "Amount")], rows: (await bankPosition(s, c, t)).flatMap((b) => b.open) })],
  ["stock", "Inventory", "Stock valuation", "INVENTORY", async (s, c, f, t) => ({ columns: [T("code", "Item"), T("name", "Name"), T("store", "Warehouse"), N("quantity", "Quantity"), T("unit", "Unit"), M("unitMinor", "Unit cost"), M("valueMinor", "Value")], rows: (await d.report(s, "stock-valuation", t)).rows.filter((r) => r.quantity4 || r.valueMinor).map((r) => { const i = c.items.get(r.itemId); return { id: r.itemId, table: "items", code: r.code, name: i?.name, store: c.warehouses.get(r.warehouseId)?.code || "", quantity: r.quantity4 / 10000, unit: i?.unitOfMeasure, unitMinor: r.quantity4 ? Math.round((r.valueMinor * 10000) / r.quantity4) : 0, valueMinor: r.valueMinor }; }).sort((x, y) => String(x.code).localeCompare(String(y.code))), noTotal: ["unitMinor"] })],
  ["stock-counts", "Inventory", "Stock counts and adjustments", "INVENTORY", async (s, c, f, t) => ({ columns: [T("number", "Number"), D("date"), T("type", "Type"), T("item", "Item"), T("store", "Warehouse"), N("quantity", "Quantity"), M("valueMinor", "Value"), T("reason", "Reason"), T("preparedBy", "Prepared by"), T("approvedBy", "Approved by")], rows: (await s.all("counts")).filter(inside(f, t)).map((x) => ({ id: x.id, table: "counts", number: x.number || `ADJ-${x.id}`, date: x.date, type: x.stockCountId ? "Stock count" : "Adjustment", item: c.items.get(x.itemId) ? `${c.items.get(x.itemId).code} ${c.items.get(x.itemId).name}` : "", store: c.warehouses.get(x.warehouseId)?.code || "", quantity: Number(x.quantity ?? (x.quantity4 || 0) / 10000), valueMinor: x.valueMinor || 0, reason: x.reason || "", preparedBy: c.user(x.createdBy), approvedBy: c.approver("stockAdjustments", x.stockAdjustmentId) })) })],
  ["assets", "Fixed assets", "Fixed asset register", "ASSETS", async (s, c, f, t) => { const rows = await structure.faReport(s, { kind: "register", asOf: t }); return { columns: [T("code", "Asset"), T("name", "Name"), T("className", "Class"), D("acquired", "Acquired"), D("inService", "In service"), T("location", "Location"), T("custodian", "Custodian"), N("quantity", "Quantity"), M("costMinor", "Cost"), M("accumulatedMinor", "Accumulated depreciation"), M("nbvMinor", "Net book value"), T("status", "Status")], rows: rows.map((r) => ({ ...r, accumulatedMinor: r.accumulatedMinor ?? r.depreciationMinor, nbvMinor: r.nbvMinor ?? r.netBookMinor })) }; }],
  ["asset-movement", "Fixed assets", "Fixed asset movement", "ASSETS", async (s, c, f, t) => ({ columns: [T("className", "Class"), M("costOpenMinor", "Cost opening"), M("additionsMinor", "Additions"), M("disposalsMinor", "Disposals"), M("costCloseMinor", "Cost closing"), M("accOpenMinor", "Depreciation opening"), M("chargeMinor", "Charge"), M("accDisposalsMinor", "On disposals"), M("accCloseMinor", "Depreciation closing"), M("nbvMinor", "Net book value")], rows: await assetMovement(s, f, t) })],
  ["vat", "Tax", "VAT schedule to ledger", "FINANCE", async (s, c, f, t) => { const p = await vat.preview(s, { from: f, to: t }); return { columns: [T("line", "Line"), M("scheduleMinor", "Schedule"), M("ledgerMinor", "Ledger"), M("differenceMinor", "Difference")], rows: [["Output VAT", p.outputScheduleMinor, p.outputVatMinor], ["Input VAT", p.inputScheduleMinor, p.inputVatMinor]].map(([line, a, b]) => ({ line, scheduleMinor: a, ledgerMinor: b, differenceMinor: b - a })), noTotal: ["scheduleMinor", "ledgerMinor", "differenceMinor"] }; }],
  ["vat-returns", "Tax", "VAT returns filed", "FINANCE", async (s, c, f, t) => ({ columns: [T("number", "Return"), D("from", "From"), D("to", "To"), M("outputVatMinor", "Output VAT"), M("inputVatMinor", "Input VAT"), M("payableMinor", "Payable"), T("status", "Status"), T("filedBy", "Filed by"), T("filedAt", "Filed at")], rows: (await s.all("vatReturns")).filter((r) => r.from <= t && r.to >= f).map((r) => ({ ...r, table: "vatReturns", status: words(r.status), filedBy: c.user(r.createdBy), filedAt: localStamp(r.createdAt) })) })],
  ["withholding", "Tax", "Withholding tax", "FINANCE", async (s, c, f, t) => ({ columns: [T("certificate", "Certificate"), D("date"), T("party", "Supplier"), M("amountMinor", "Withheld")], rows: (await s.all("taxWithholdings")).filter(inside(f, t)).map((w) => ({ id: w.id, table: "taxWithholdings", certificate: w.certificateNumber || w.number || `WHT-${w.id}`, date: w.date, party: c.party({ kind: "AP", partyId: w.partyId || w.supplierId }), amountMinor: w.amountMinor })) })],
  ["periods", "Controls", "Financial periods", null, async (s, c, f, t) => ({ columns: [T("code", "Period"), T("name", "Month"), D("startDate", "From"), D("endDate", "To"), T("status", "Status"), T("closedAreas", "Areas closed"), T("closedBy", "Closed by"), T("closedAt", "Closed at"), T("reopened", "Reopened")], rows: (await s.all("periods")).filter((p) => p.startDate <= t && p.endDate >= f).sort((a, b) => a.startDate.localeCompare(b.startDate)).map((p) => ({ ...p, table: "periods", status: words(p.status), closedAreas: (p.closedAreas || []).map((a) => fiscal.AREAS[a]).join(", "), closedBy: c.user(p.closedBy), closedAt: localStamp(p.closedAt), reopened: p.reopenReason ? `${localStamp(p.reopenedAt)} ${c.user(p.reopenedBy)}: ${p.reopenReason}`.trim() : "" })) })],
  ["numbers", "Controls", "Document number sequence", null, async (s, c, f, t) => ({ columns: [T("series", "Series"), T("first", "First"), T("last", "Last"), N("used", "Used"), N("missingCount", "Missing"), T("missing", "Missing numbers"), N("deletedCount", "Deleted drafts"), T("deleted", "Deleted draft numbers"), T("repeated", "Used twice")], rows: await numberGaps(s, f, t) })],
  ["approvals", "Controls", "Approvals", "CONTROLS", async (s, c, f, t) => ({ columns: [T("number", "Document"), T("type", "Type"), M("amountMinor", "Amount"), T("requestedBy", "Requested by"), T("requestedAt", "Requested at"), T("decisions", "Decisions"), T("status", "Status")], rows: c.approvals.filter((a) => localStamp(a.createdAt).slice(0, 10) >= f && localStamp(a.createdAt).slice(0, 10) <= t).map((a) => ({ id: a.entityId, table: a.recordTable, number: a.number || `#${a.entityId}`, type: words(a.documentType || a.entityType), amountMinor: a.amountMinor || 0, requestedBy: c.user(a.requestedBy || a.createdBy), requestedAt: localStamp(a.createdAt), decisions: (a.decisions || []).map((x) => `${localStamp(x.date)} ${c.user(x.userId)}: ${words(x.decision)}${x.reason ? " – " + x.reason : ""}`).join("; "), status: words(a.status) })), noTotal: ["amountMinor"] })],
  ["access", "Controls", "Users and rights", "CONTROLS", async (s, c) => {
    const roles = new Map((await s.all("roles")).map((r) => [r.id, r])), co = await fiscal.companyOf(s), today = localDay();
    return { columns: [T("name", "User"), T("email", "Email"), T("roles", "Roles"), T("rights", "Can change"), T("approves", "Can approve"), D("until", "Access ends"), T("active", "Status"), T("lastLogin", "Last sign-in"), T("conflict", "To review")], rows: c.users.filter((u) => (co.memberIds || []).includes(u.id)).map((u) => {
      const mine = (u.companyRoles || []).find((x) => x.companyId === s.companyId), held = (mine?.roleIds || []).map((id) => roles.get(id)).filter(Boolean), all = u.role === "ADMIN";
      const p = [...held.flatMap((r) => r.permissions || []), ...(u.permissions || []).filter((x) => x.companyId === s.companyId)], w = [...new Set(p.filter((x) => x.canWrite).map((x) => words(x.moduleCode)))], ap = [...new Set(p.filter((x) => x.canApprove).map((x) => words(x.moduleCode)))], both = w.filter((x) => ap.includes(x));
      return { id: u.id, name: u.fullName, email: u.email, roles: all ? "System administrator" : held.map((r) => r.name).join(", "), rights: all ? "Everything" : w.join(", "), approves: all ? "Everything" : ap.join(", "), until: mine?.until || "", active: u.isActive === false ? "Inactive" : mine?.until && mine.until < today ? "Access ended" : "Active", lastLogin: localStamp(u.lastLoginAt), conflict: u.isActive === false ? "" : all ? "Full rights" : both.length ? `Prepares and approves: ${both.join(", ")}` : "" };
    }) };
  }],
  ["sign-ins", "Controls", "Sign-in history", "CONTROLS", async (s, c, f, t) => {
    const co = await fiscal.companyOf(s), mine = new Set(co.memberIds || []), rows = await s.db.collection("loginHistory").find({ day: { $gte: f, $lte: t } }).sort({ at: -1 }).limit(20000).toArray();
    return { columns: [T("when", "When"), T("name", "User"), T("email", "Email"), T("result", "Result"), T("ip", "Address")], rows: rows.filter((r) => !r.userId || mine.has(r.userId)).map((r) => ({ when: localStamp(r.at), name: c.user(r.userId), email: r.email, result: r.ok ? "Signed in" : words(r.why || "Refused"), ip: r.ip || "" })) };
  }],
  ["changes", "Controls", "Master and settings changes", "CONTROLS", async (s, c, f, t) => ({ columns: HISTORY, rows: (await trail(s, { from: f, to: t, all: true }, c)).rows.filter((r) => ["Created", "Changed", "Deleted", "Settings", "Access"].includes(r.type) && !TRANSACTIONS.has(r.table)) })],
];
export const CATALOG = S.map(([key, group, title, area]) => ({ key, group, title, area }));
async function unbilled(s, c, to) {
  const bills = new Map((await s.all("documents", { kind: "AP_BILL" })).map((x) => [x.id, x])), viaBill = new Map();
  for (const b of bills.values()) for (const id of [...(b.fulfillmentIds || []), b.fulfillmentId].filter(Boolean)) viaBill.set(id, b);
  return (await s.all("fulfillments", { kind: "AP_RECEIPT" })).filter((g) => g.date <= to && g.status !== "REVERSED").map((g) => ({ g, b: viaBill.get(g.id) || bills.get(g.documentId) })).filter(({ b }) => !b || !b.journalId || b.date > to).map(({ g, b }) => ({ id: g.id, table: "fulfillments", number: g.number, date: g.date, party: c.party(g), bill: b?.number || "", billDate: b?.date || "", totalMinor: g.netMinor ?? sum(g.lines || [], (l) => l.netMinor ?? l.totalMinor ?? 0) }));
}
async function completeness(s, f, t) {
  const j = (await s.all("journals")).filter((x) => x.entryDate >= f && x.entryDate <= t);
  return { count: j.length, debitMinor: sum(j, (x) => sum(x.lines, "debitMinor")), creditMinor: sum(j, (x) => sum(x.lines, "creditMinor")) };
}
const range = async (s, q) => { const to = date(q.to || localDay()), from = date(q.from || fiscal.startOf(await fiscal.companyOf(s), to)); if (from > to) fail("The start date is after the end date"); return { from, to }; };
export async function schedule(s, key, q, can) {
  const x = S.find((r) => r[0] === key) || fail("Unknown schedule", 404), { from, to } = await range(s, q);
  if (x[3] && !can(x[3])) fail("Your role does not include this schedule", 403);
  s.fast(); // each table is read once
  const c = await context(s), r = await x[4](s, c, from, to), money = r.columns.filter((k) => k.type === "money" && !(r.noTotal || []).includes(k.key));
  return { key, group: x[1], title: x[2], from, to, columns: r.columns, rows: r.rows, totals: r.rows.length && money.length ? Object.fromEntries(money.map((k) => [k.key, sum(r.rows, k.key)])) : null, note: r.note || null };
}

// ------------------------------------------------------------------ checks
export async function checks(s, q, can) {
  s.fast();
  const { from, to } = await range(s, q), c = await context(s), out = [], cash = (n) => (n / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const put = (group, title, ok, detail, schedule2 = null, valueMinor = null, info = false) => out.push({ group, title, status: ok ? "OK" : info ? "REVIEW" : "ATTENTION", detail, schedule: schedule2, valueMinor });
  const js = await journalRows(s, c, from, to), bad = js.filter((r) => !r.balanced);
  put("General ledger", "Every journal has equal debits and credits", !bad.length, bad.length ? bad.map((r) => r.batch).join(", ") : `${js.length} journals`, "journals");
  const tb = await statements.statement(s, "trial-balance", { from, to }), bs = await statements.statement(s, "balance-sheet", { from, to });
  put("General ledger", "Trial balance agrees", tb.balanced, `${cash(tb.totals.closingDebitMinor)} each side`, "trial-balance", tb.totals.closingDebitMinor - tb.totals.closingCreditMinor);
  put("General ledger", "Balance sheet agrees", bs.balanced, bs.balanced ? `Total assets ${cash(bs.summary.totalAssetsMinor)}` : `Difference ${cash(bs.differences[0])}`, "trial-balance", bs.differences[0]);
  const lost = js.filter((r) => !r.source && !/^Year close|^Opening/.test(r.type));
  put("General ledger", "Every journal links to its document", !lost.length, lost.length ? `${lost.length}: ${lost.slice(0, 8).map((r) => r.batch).join(", ")}` : "All linked", "journals");
  const clear = await amap.find(s, "3900"), clearBal = clear ? sum(await s.all("journals"), (j) => (j.entryDate <= to ? sum(j.lines, (l) => (l.accountId === clear.id ? l.debitMinor - l.creditMinor : 0)) : 0)) : 0;
  if (clear) put("General ledger", "Opening balance clearing account is zero", !clearBal, cash(clearBal), "general-ledger", clearBal);
  const co = await fiscal.companyOf(s), closes = (await s.all("yearCloses")).filter(fiscal.live), first = (await s.all("journals")).map((j) => j.entryDate).sort()[0];
  if (first && first < fiscal.startOf(co, from)) { const prior = fiscal.rangeOf(co, fiscal.yearOf(co, from) - 1); put("General ledger", "The previous financial year is closed", closes.some((x) => x.from <= prior.from && x.to >= prior.to), closes.some((x) => x.to >= prior.to) ? `To ${prior.to}` : `${prior.from} to ${prior.to} is not closed`, "periods"); }
  const manual = js.filter((r) => r.manual), alone = manual.filter((r) => !r.approvedBy);
  put("General ledger", "Manual journals are approved", !alone.length, manual.length ? `${alone.length} of ${manual.length} without an approval` : "No manual journals", "manual-journals", null, true);
  const back = js.filter((r) => r.lateDays > 30);
  put("General ledger", "Entries are posted close to their date", !back.length, back.length ? `${back.length} posted more than 30 days later` : "All within 30 days", "exceptions", null, true);
  for (const [side, area, name] of [["AR", "SALES", "Receivables"], ["AP", "PURCHASES", "Payables"]]) if (can(area)) { const g = await structure.balanceByGl(s, { side, asOf: to }), diff = sum(g, "differenceMinor"); put(name, `${side === "AR" ? "Customer" : "Supplier"} balances agree with the control account`, g.every((r) => !r.differenceMinor), g.length ? `${cash(sum(g, "subledgerMinor"))} against ${cash(sum(g, "glMinor"))}` : "Not used", side === "AR" ? "ar-open" : "ap-open", diff); }
  if (can("PURCHASES")) {
    const dup = await duplicateBills(s, c, from, to); put("Payables", "No supplier bill is entered twice", !dup.length, dup.length ? `${dup.length} bill(s) to look at` : "None found", "duplicates", null, true);
    const acct = await amap.find(s, "2200"), open = await unbilled(s, c, to), gl = acct ? -sum(await s.all("journals"), (j) => (j.entryDate <= to ? sum(j.lines, (l) => (l.accountId === acct.id ? l.debitMinor - l.creditMinor : 0)) : 0)) : 0;
    if (acct && (gl || open.length)) put("Payables", "Goods received but not billed agree with the accrual", gl === sum(open, "totalMinor"), `${cash(sum(open, "totalMinor"))} against ${cash(gl)}`, "grni", gl - sum(open, "totalMinor"));
  }
  if (can("BANKING") && c.banks.length) { const b = (await bankPosition(s, c, to)).filter((r) => r.bookMinor || r.statementDate), late = b.filter((r) => !r.statementDate || r.statementDate < to); put("Cash", "Bank accounts are reconciled to the end date", !late.length, late.length ? late.map((r) => `${r.bank}: ${r.statementDate ? "to " + r.statementDate : "never"}`).join("; ") : `${b.length} account(s)`, "bank"); const off = b.filter((r) => r.statementDate === to && r.statementMinor !== r.expectedMinor); if (b.some((r) => r.statementDate === to)) put("Cash", "Ledger, open items and statement agree", !off.length, off.length ? off.map((r) => `${r.bank}: ${cash(r.statementMinor - r.expectedMinor)}`).join("; ") : "Agreed", "bank"); }
  if (can("INVENTORY")) { const v = await structureStock(s, to); if (v.used) put("Inventory", "Stock value agrees with the ledger", !v.diff, `${cash(v.stock)} against ${cash(v.gl)}`, "stock", v.diff); const neg = (await d.report(s, "stock-valuation", to)).rows.filter((r) => r.quantity4 < 0); if (v.used) put("Inventory", "No item has negative stock", !neg.length, neg.length ? neg.slice(0, 8).map((r) => r.code).join(", ") : "None", "stock"); }
  if (can("ASSETS")) { const g = await structure.faReport(s, { kind: "by-gl", asOf: to }); if (g.length) put("Fixed assets", "Asset register agrees with cost and depreciation accounts", g.every((r) => !r.differenceMinor), g.filter((r) => r.differenceMinor).map((r) => `${r.account}: ${cash(r.differenceMinor)}`).join("; ") || `${g.length} account(s)`, "assets", sum(g, "differenceMinor")); }
  if (can("FINANCE")) { const p = await vat.preview(s, { from, to }).catch(() => null); if (p && (p.outputVatMinor || p.inputVatMinor || p.outputScheduleMinor || p.inputScheduleMinor)) put("Tax", "VAT schedules agree with the VAT accounts", p.reconciles, `Output ${cash(p.outputScheduleMinor)}, input ${cash(p.inputScheduleMinor)}`, "vat", p.differenceMinor); }
  const gaps = await numberGaps(s, from, to), miss = gaps.filter((g) => g.missingCount || g.repeated);
  put("Controls", "Document numbers run without gaps", !miss.length, miss.length ? miss.map((g) => `${g.series}: ${g.missingCount} missing${g.repeated ? ", some used twice" : ""}`).join("; ") : `${gaps.length} series`, "numbers", null, true);
  const drafts = (await Promise.all(["documents", "expenses", "cashTransactions"].map((k) => s.all(k, { status: "DRAFT" })))).flat().filter((x) => x.date >= from && x.date <= to);
  put("Controls", "No drafts are left in the period", !drafts.length, drafts.length ? `${drafts.length} draft(s)` : "None", null);
  const open2 = (await s.all("periods")).filter((p) => p.startDate <= to && p.endDate >= from && p.status !== "CLOSED");
  put("Controls", "The periods are closed", !open2.length, open2.length ? `Open: ${open2.map((p) => p.code).sort().join(", ")}` : "All closed", "periods", null, true);
  return { from, to, company: co.name, currency: co.baseCurrency, checks: out, schedules: CATALOG.filter((x) => !x.area || can(x.area)), counts: { journals: js.length } };
}
async function structureStock(s, to) {
  const stock = sum((await d.report(s, "stock-valuation", to)).rows, "valueMinor"), ids = new Set((await s.all("items")).filter((i) => i.itemType === "STOCK").map((i) => i.inventoryAccountId).filter(Boolean));
  const gl = sum(await s.all("journals"), (j) => (j.entryDate <= to ? sum(j.lines, (l) => (ids.has(l.accountId) ? l.debitMinor - l.creditMinor : 0)) : 0));
  return { used: !!(stock || gl), stock, gl, diff: gl - stock };
}

// ------------------------------------------------------------------ sampling
// The same seed always gives the same sample, so the selection can be shown again.
const random = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
export const POPULATIONS = { journals: ["Journals", "journals"], "manual-journals": ["Manual journals", "manual-journals"], sales: ["Sales invoices", "sales", "SALES"], receipts: ["Customer receipts", "receipts", "SALES"], purchases: ["Supplier bills", "purchases", "PURCHASES"], payments: ["Supplier payments", "payments", "PURCHASES"] };
export async function sample(s, q, can) {
  const p = POPULATIONS[q.population] || fail("Choose what to sample"), all = await schedule(s, p[1], q, can), size = Math.min(500, Math.max(1, Number(q.size) || 25)), seed = Number(q.seed) || 1, min = Number(q.minMinor) || 0;
  const value = (r) => Math.abs(r.amountMinor ?? r.totalMinor ?? 0), pool = all.rows.filter((r) => value(r) >= min).sort((a, b) => a.id - b.id), rnd = random(seed);
  let picked;
  if (q.method === "HIGHEST") picked = pool.slice().sort((a, b) => value(b) - value(a) || a.id - b.id).slice(0, size);
  else if (q.method === "VALUE") { // monetary unit: a larger amount is more likely to be chosen
    const total = sum(pool, value), step = total / size; let at = rnd() * step, run = 0; picked = [];
    if (total) for (const r of pool) { run += value(r); if (run > at) { picked.push(r); while (at < run) at += step; } }
  } else { const bag = pool.slice(); for (let i = bag.length - 1; i > 0; i--) { const k = Math.floor(rnd() * (i + 1)); [bag[i], bag[k]] = [bag[k], bag[i]]; } picked = bag.slice(0, size).sort((a, b) => a.id - b.id); }
  return { ...all, title: `Sample: ${p[0]}`, rows: picked, totals: null, population: { count: pool.length, valueMinor: sum(pool, value) }, picked: { count: picked.length, valueMinor: sum(picked, value) }, method: ["HIGHEST", "VALUE"].includes(q.method) ? q.method : "RANDOM", seed };
}

// ------------------------------------------------------------------ history
const NOISE = new Set(["id", "companyId", "version", "createdAt", "createdBy", "updatedAt", "_id", "editors", "passwordHash", "nextRunAt", "lines", "steps", "permissions", "components", "allocations", "tags", "dataBase64", "logo"]);
const REF = { controlAccountId: "accounts", glAccountId: "accounts", parentId: "accounts", customerClassId: "customerClasses", vendorClassId: "vendorClasses", classId: "itemClasses", itemClassId: "itemClasses", categoryId: "assetCategories", taxRateId: "taxRates", warehouseId: "warehouses", defaultWarehouseId: "warehouses", outputWarehouseId: "warehouses", itemId: "items", bankAccountId: "bankAccounts", branchId: "branches", costCenterId: "costCenters", supplierId: "suppliers", preferredSupplierId: "suppliers", customerId: "customers", paymentMethodId: "paymentMethods", entryTypeId: "entryTypes", reasonCodeId: "reasonCodes", deferralCodeId: "deferralCodes", jobId: "jobs", roleId: "roles" };
const fieldName = (k) => words(k.replace(/Minor$|Ids?$/, "").replace(/BasisPoints$/, " percent").replace(/([A-Z])/g, " $1"));
// field, old and new value in words, for the record a person just saved
export async function changes(s, before, after) {
  const out = [], show = async (k, v) => {
    if (v == null || v === "") return "";
    if (/Minor$/.test(k)) return (v / 100).toFixed(2);
    if (/BasisPoints$/.test(k)) return `${v / 100}%`;
    if (typeof v === "boolean") return v ? "Yes" : "No";
    const t = REF[k] || (/AccountId$/.test(k) ? "accounts" : k === "partyId" ? (/^AP|PURCHASE/.test(String(after.kind || "")) ? "suppliers" : "customers") : null);
    if (t) { const r = (await s.all(t, { id: Number(v) }).catch(() => []))[0]; return r ? `${r.code || r.number || ""} ${r.name || ""}`.trim() : String(v); }
    if (/account ?number/i.test(k)) return "••••" + String(v).slice(-4);
    return typeof v === "object" ? (Array.isArray(v) ? `${v.length} line(s)` : "") : String(v).slice(0, 200);
  };
  for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    const a = before?.[k], b = after?.[k];
    if (JSON.stringify(a ?? "") === JSON.stringify(b ?? "")) continue;
    if (["lines", "steps", "permissions", "components", "allocations"].includes(k)) { if (before) out.push({ field: fieldName(k), from: `${(a || []).length} line(s)`, to: `${(b || []).length} line(s), changed` }); continue; }
    if (NOISE.has(k) || (b && typeof b === "object" && !Array.isArray(b))) continue;
    out.push({ field: fieldName(k), from: await show(k, a), to: await show(k, b) });
  }
  return out.slice(0, 60);
}
const TRANSACTIONS = new Set(["documents", "orders", "settlements", "credits", "advances", "applications", "journals", "expenses", "fulfillments", "dispatches", "cashTransactions", "fundTransfers", "counts", "stockAdjustments", "stockCounts", "productionBatches", "requisitions", "rfqs", "supplierQuotes", "jobIssues", "timesheets", "ious", "posSales", "posReturns", "posSessions", "repairs"]);
const NAMES = { documents: "Invoice or bill", orders: "Order", settlements: "Receipt or payment", credits: "Credit or debit memo", advances: "Prepayment", applications: "Application", journals: "Journal", expenses: "Journal voucher", fulfillments: "Goods receipt or delivery", dispatches: "Goods issue", cashTransactions: "Cash transaction", fundTransfers: "Fund transfer", counts: "Stock adjustment", stockAdjustments: "Stock adjustment", productionBatches: "Production order", periods: "Fiscal period", yearCloses: "Year close", users: "User", roles: "Role", approvals: "Approval", approvalMaps: "Approval flow", accounts: "Account", customers: "Customer", suppliers: "Supplier", items: "Item", warehouses: "Warehouse", taxRates: "Tax code", bankAccounts: "Cash account", bankLines: "Statement line", bankMatches: "Bank match", bankReconSessions: "Bank reconciliation", bankMatchRules: "Bank rule", vatReturns: "VAT return", assets: "Fixed asset", assetCategories: "Fixed asset class", faDepreciationRuns: "Depreciation run", controlSettings: "Settings", companies: "Company", attachments: "File", jobs: "Job", jobBudgets: "Job budget", chequePrints: "Cheque" };
const TABLES = ["journals", "documents", "settlements", "credits", "advances", "applications", "orders", "fulfillments", "dispatches", "expenses", "cashTransactions", "fundTransfers", "counts", "stockAdjustments", "stockCounts", "productionBatches", "requisitions", "customers", "suppliers", "items", "accounts", "warehouses", "bins", "taxRates", "bankAccounts", "periods", "yearCloses", "roles", "approvals", "approvalMaps", "assets", "assetCategories", "faDepreciationRuns", "vatReturns", "ssclAccruals", "arWriteOffs", "bankLines", "bankMatches", "bankReconSessions", "bankMatchRules", "jobs", "jobBudgets", "jobIssues", "jobAllocations", "timesheets", "ious", "priceLists", "boms", "customerClasses", "vendorClasses", "itemClasses", "paymentMethods", "entryTypes", "reasonCodes", "deferralCodes", "deferrals", "recurring", "budgets", "branches", "costCenters", "currencies", "exchangeRates", "revaluations", "unitsOfMeasure", "supplierPrices", "chequePrints", "chequeLayouts", "automationSchedules", "posSessions", "posSales", "posReturns", "repairs", "rfqs", "supplierQuotes", "procurementAwards", "paymentPlans", "imports", "resources", "jobCostCategories", "controlSettings", "sequences"];
const typeOf = (a) => /SIGN|LOGIN/.test(a) ? "Sign-in" : /^USER|^ROLE|ACCESS|DELEGAT/.test(a) ? "Access" : /DELETED|REMOVED/.test(a) ? "Deleted" : /REVERSED|REOPEN|VOID|UNDONE|UNMATCHED|BOUNCED|CANCEL|WRITTEN_OFF/.test(a) ? "Reversed" : /APPROV|REJECT|DECIDE|AWARD/.test(a) ? "Approved" : /SETTINGS|FEATURES|BRANDING|SEQUENCE|CALENDAR|COMPANY|AUTOMATION|MAP_|RULE|FEED|TEMPLATE|UPGRADED/.test(a) ? "Settings" : /EDITED|CHANGED|UPDATED|PATCH/.test(a) ? "Changed" : /POSTED|RELEASED|RECEIVED|INVOICED|FULFILLED|FILED|ACCRUED|CLOSED|RECONCILED|MATCHED|RUN|APPLIED|COMPLETED|CHECKOUT|TRANSFERRED|OPENED/.test(a) ? "Posted" : /CREATED|SAVED|IMPORTED|ADDED|REQUESTED/.test(a) ? "Created" : "Other";
export const TYPES = ["Created", "Changed", "Deleted", "Posted", "Reversed", "Approved", "Access", "Settings"];
// Every request leaves its own line (method and address) after the business entries it made.
// The two are joined here, so one action by a person reads as one entry.
const VERB = { DECIDE: "decided", POST: "posted", REVERSE: "reversed", VOID: "voided", CLOSE: "closed", REOPEN: "reopened", CONFIRM: "confirmed", CANCEL: "cancelled", CAPITALIZE: "placed in service", RELEASE: "released", APPROVE: "approved", REJECT: "rejected", ISSUE: "issued", COMPLETE: "completed", RUN: "run", APPLY: "applied", REFUND: "refunded", CONVERT: "converted", ORDER: "ordered", SUBMIT: "submitted" };
const TABLE_OF = Object.fromEntries([...new Set([...TABLES, ...Object.keys(NAMES)])].map((t) => [t.toUpperCase(), t]));
const singular = (t) => NAMES[t] || words(t.replace(/([A-Z])/g, " $1").replace(/ies$/, "y").replace(/s$/, ""));
// SUPPLIERS_EDITED reads "Supplier edited"
function actionName(a) {
  a = String(a).replace(/_\d_\d$/, "");
  const i = a.indexOf("_"), t = i > 0 && TABLE_OF[a.slice(0, i)];
  return t ? `${singular(t)} ${VERB[a.slice(i + 1)] || a.slice(i + 1).replace(/_/g, " ").toLowerCase()}` : words(a).replace("Approval map", "Approval flow");
}
// records that have no number or name of their own
function plainRecord({ t, x }, found) {
  if (t === "yearCloses") return x.fiscalYear ? String(x.fiscalYear) : `${x.from} to ${x.to}`;
  if (t === "approvals") { const d = found.get(x.entityId)?.x; return [words(x.documentType), d?.number || d?.memo].filter(Boolean).join(" "); }
  if (t === "controlSettings") return "";
  return [x.reference, x.from && `${x.from} to ${x.to}`, x.date].filter(Boolean)[0] || "";
}
export async function trail(s, q, c) {
  const { from, to } = await range(s, q), day = (v) => localStamp(v).slice(0, 10);
  const lo = new Date(Date.parse(from) - 864e5).toISOString(), hi = new Date(Date.parse(to) + 2 * 864e5).toISOString();
  const raw = (await s.collection("audit").find({ companyId: s.companyId, createdAt: { $gte: lo, $lt: hi }, ...(q.entityId ? { entityId: Number(q.entityId) } : {}) }, { session: s.session, projection: { _id: 0 } }).sort({ id: 1 }).limit(100000).toArray()).filter((r) => day(r.createdAt) >= from && day(r.createdAt) <= to);
  const rows = []; let group = [];
  for (const r of raw) {
    const m = String(r.action).match(/^(POST|PATCH|DELETE) \/api\/v1\/(.+)$/);
    if (!m) { if (group.length && (group[0].userId !== r.userId || Date.parse(r.createdAt) - Date.parse(group[0].createdAt) > 60000)) { rows.push(...group); group = []; } group.push(r); continue; }
    const [root, kind, id, act] = m[2].split("/"), same = group.find((g) => r.entityId && g.entityId === r.entityId && g.action !== "JOURNAL_POSTED") || (root !== "data" ? group.find((g) => g.action !== "JOURNAL_POSTED") : null);
    if (same) Object.assign(same, { changes: same.changes || r.changes, table: r.table });
    else if (root === "data") group.push({ ...r, action: `${kind.toUpperCase()}_${m[1] === "PATCH" ? "CHANGED" : m[1] === "DELETE" ? "DELETED" : "CREATED"}`, table: r.table || kind });
    else if (root === "actions") group.push({ ...r, action: `${kind}_${act}`.toUpperCase().replace(/_POST$/, "_POSTED").replace(/_REVERSE$/, "_REVERSED"), entityId: Number(id) || r.entityId, table: kind });
    else if (root === "workflows") group.push({ ...r, action: `${kind}_SAVED`.toUpperCase().replace(/-/g, "_") });
    else if (!group.length) group.push({ ...r, action: [root, kind, id, act].filter((x) => x && !/^\d+$/.test(x)).join("_").toUpperCase().replace(/-/g, "_") });
    rows.push(...group); group = [];
  }
  rows.push(...group);
  // record numbers are unique in a company, so the table can be found from the number
  const want = [...new Set(rows.filter((r) => !/^USER|ACCESS_TEMPLATE|PROJECT_ACCESS/.test(r.action)).map((r) => r.entityId).filter((x) => x > 0))], found = new Map();
  await Promise.all(TABLES.map(async (t) => { for (let i = 0; i < want.length; i += 5000) for (const x of await s.collection(t).find({ companyId: s.companyId, id: { $in: want.slice(i, i + 5000) } }, { session: s.session, projection: { _id: 0, id: 1, number: 1, code: 1, name: 1, batchNumber: 1, memo: 1, status: 1, kind: 1, description: 1, fiscalYear: 1, from: 1, to: 1, date: 1, reference: 1, documentType: 1, entityId: 1, key: 1 } }).toArray()) found.set(x.id, { t, x }); }));
  c ||= await context(s);
  const out = rows.map((r) => {
    const isUser = /^USER|ACCESS_TEMPLATE|PROJECT_ACCESS/.test(r.action), company = /^COMPANY|^FISCAL_CALENDAR|^FISCAL_YEAR_CREATED/.test(r.action), hit = isUser || company ? null : found.get(r.entityId), snap = r.snapshot, x = hit?.x, table = isUser ? "users" : company ? "companies" : hit?.t || r.table || "";
    const record = isUser ? c.user(r.entityId) : company ? "" : x ? [x.number || x.batchNumber || x.code, x.name || (x.number ? "" : x.memo || x.description)].filter(Boolean).join(" ") || plainRecord(hit, found) : snap ? [snap.number || snap.code, snap.name].filter(Boolean).join(" ") : r.label || "";
    const detail = [(r.changes || []).map((k) => (typeof k === "string" ? k : `${k.field}: ${k.from || "(blank)"} → ${k.to || "(blank)"}`)).join("; "), r.note && (!record || !record.startsWith(r.note)) ? (record ? r.note.replace(record.split(" ")[0] + " ", "") : r.note) : "", r.reason && `Reason: ${r.reason}`, r.roleIds && !r.note && "Roles changed", r.removed && "Access removed"].filter(Boolean).join(". ");
    return { id: r.id, entityId: hit ? r.entityId : null, table, at: localStamp(r.createdAt), user: c.user(r.userId || r.createdBy), userId: r.userId || r.createdBy, type: typeOf(r.action), action: actionName(r.action), area: NAMES[table] || (table ? singular(table) : ""), record: record.slice(0, 120), detail };
  }).reverse();
  const text = String(q.q || "").toLowerCase(), hits = out.filter((r) => (!q.userId || r.userId === Number(q.userId)) && (!q.type || r.type === q.type) && (!q.table || r.table === q.table) && (!q.entityId || r.entityId === Number(q.entityId)) && (!text || `${r.user} ${r.action} ${r.area} ${r.record} ${r.detail}`.toLowerCase().includes(text)));
  const offset = Number(q.offset) || 0, size = q.all ? hits.length : Math.min(20000, Number(q.limit) || 200);
  return { from, to, total: hits.length, rows: hits.slice(offset, offset + size), users: [...new Map(out.map((r) => [r.userId, r.user])).entries()].map(([id, name]) => ({ id, name })), areas: [...new Map(out.filter((r) => r.table).map((r) => [r.table, r.area])).entries()].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name)) };
}
// the history of one record, for its own screen
export async function recordTrail(s, table, id) {
  const c = await context(s), rec = await s.get(table, id), today = localDay();
  const r = await trail(s, { from: localStamp(rec.createdAt || "2020-01-01T00:00:00Z").slice(0, 10), to: today, entityId: id, all: true }, c);
  return { rows: r.rows };
}
