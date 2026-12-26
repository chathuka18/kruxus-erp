// 2.6: everything KRUXUS can do by itself, in one list. `feature` hides an entry when
// the company does not use that area; `every` is the schedule offered for it.
import { openNext } from "./fiscal.js";
import { fail } from "./db.js";
import { localDay } from "./values.js";

export const CATALOG = [
  // key, area, what it does, feature, schedule, settings
  ["BANK_RECONCILE", "Cash management", "Match bank statements and post recognised charges and interest", "enableBanking", { frequency: "DAILY", hour: 5 }],
  ["BANK_ALERTS", "Cash management", "Alert about old statement lines, stale cheques and late reconciliations", "enableBanking", { frequency: "WEEKLY", dayOfWeek: 1, hour: 7 }, ["days"]],
  ["LOW_CASH_ALERT", "Cash management", "Alert when a cash account falls below its minimum", "enableBanking", { frequency: "DAILY", hour: 7 }, ["minimumCash"]],
  ["OVERDUE_ALERTS", "Receivables", "Alert about overdue customer invoices", "enableSales", { frequency: "WEEKLY", dayOfWeek: 1, hour: 7 }],
  ["CUSTOMER_REMINDERS", "Receivables", "E-mail payment reminders to customers with overdue invoices", "enableSales", { frequency: "WEEKLY", dayOfWeek: 2, hour: 9 }, ["days"]],
  ["BILLS_DUE", "Payables", "Alert about supplier bills falling due", "enablePurchasing", { frequency: "WEEKLY", dayOfWeek: 1, hour: 7 }, ["days"]],
  ["REPEAT_DOCUMENTS", "Receivables and payables", "Draft a repeating invoice or bill from an earlier one", null, { frequency: "MONTHLY", dayOfMonth: 1, hour: 6 }, ["document"]],
  ["DEPRECIATION", "Fixed assets", "Post depreciation for the previous month", "enableFixedAssets", { frequency: "MONTHLY", dayOfMonth: 1, hour: 2 }],
  ["RECURRING_JOURNALS", "General ledger", "Post recurring journals that are due", null, { frequency: "DAILY", hour: 3 }],
  ["DEFERRAL_RECOGNITION", "General ledger", "Recognise deferred income and expenses for the previous month", "enableDeferrals", { frequency: "MONTHLY", dayOfMonth: 1, hour: 3 }],
  ["OPEN_PERIOD", "General ledger", "Open the next fiscal period before the current one ends", null, { frequency: "DAILY", hour: 1 }],
  ["MONTH_END_CHECK", "General ledger", "Run the month-end checks for the previous month", null, { frequency: "MONTHLY", dayOfMonth: 5, hour: 7 }],
  ["VAT_RETURN_DUE", "Tax", "Alert when last month's VAT return is not filed", null, { frequency: "MONTHLY", dayOfMonth: 15, hour: 7 }],
  ["SSCL_ACCRUAL", "Tax", "Accrue SSCL on last month's turnover", null, { frequency: "MONTHLY", dayOfMonth: 2, hour: 4 }, ["ratePercent"]],
  ["REORDER_REQUISITIONS", "Inventory", "Raise a requisition for items below reorder level", "enableInventory", { frequency: "DAILY", hour: 6 }],
  ["EXPIRY_ALERTS", "Inventory", "Alert about lots that expire soon", "enableInventory", { frequency: "WEEKLY", dayOfWeek: 1, hour: 7 }, ["days"]],
  ["IOU_ALERTS", "Projects", "Alert about IOUs not settled in time", "enableProjects", { frequency: "WEEKLY", dayOfWeek: 1, hour: 7 }],
  ["APPROVAL_REMINDERS", "Approvals", "Remind approvers about approvals waiting more than 2 days", "enableApprovalMaps", { frequency: "DAILY", hour: 8 }],
];
export const LABELS = Object.fromEntries(CATALOG.map(([k, , l]) => [k, l]));
export const list = (features) => CATALOG.filter(([, , , f]) => !f || features[f]).map(([key, area, label, , every, settings]) => ({ key, area, label, every, settings: settings || [] }));
const OPTION = { days: [0, 365, 7], minimumCash: [0, 1e11, 0], ratePercent: [0, 20, 2.5], documentId: [1, 1e15, null] };
export function options(action, b, old = {}) {
  const wants = CATALOG.find(([k]) => k === action)?.[5] || [], out = {};
  const v = (k, given) => { const [min, max, dflt] = OPTION[k], n = given === undefined || given === null || given === "" ? old[k] ?? dflt : Number(given); if (n !== null && !(n >= min && n <= max)) fail(`Check the value of ${k}`); return n; };
  if (wants.includes("days")) out.days = v("days", b.days);
  if (wants.includes("minimumCash")) out.minimumCashMinor = Number(b.minimumCashMinor ?? old.minimumCashMinor ?? 0);
  if (wants.includes("ratePercent")) out.ratePercent = v("ratePercent", b.ratePercent);
  if (wants.includes("document")) { out.documentId = v("documentId", b.documentId); if (!out.documentId) fail("Choose the invoice or bill to repeat"); }
  return out;
}

const addDays = (v, n) => new Date(Date.parse(v) + n * 864e5).toISOString().slice(0, 10);
const addMonth = (m, n) => { const t = new Date(m + "-01T00:00:00Z"); t.setUTCMonth(t.getUTCMonth() + n); return t.toISOString().slice(0, 7); };
const endOf = (m) => addDays(addMonth(m, 1) + "-01", -1);
const cash = (v) => (v / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nothing = (message) => ({ status: "NOTHING", message }), ok = (message) => ({ status: "OK", message });

// h = the functions of the areas concerned; tell(area, right, title, text, link) = a notification
export const RUN = {
  async BANK_RECONCILE(s, o, h, tell) {
    s.fast();
    const all = await h.bankAuto.runAll(s), n = (k) => all.reduce((t, r) => t + (r[k] || 0), 0);
    if (n("toConfirm")) await tell("BANKING", "canWrite", `${n("toConfirm")} bank statement line(s) to confirm`, all.filter((r) => r.toConfirm).map((r) => `${r.bank}: ${r.toConfirm}`).join("; "), "#bank-rec");
    if (s.bankToApprove) await tell("BANKING", "canApprove", `Bank reconciliation to approve: ${s.bankToApprove.bank}`, `Statement to ${s.bankToApprove.to}`, "#bank-rec");
    return n("matched") + n("posted") + n("toConfirm") ? ok(`${n("matched")} matched, ${n("posted")} posted, ${n("toConfirm")} to confirm`) : nothing("No statement lines waiting");
  },
  async BANK_ALERTS(s, o, h, tell) {
    const today = localDay(), banks = (await s.all("bankAccounts")).filter((b) => b.isActive !== false), lines = await s.all("bankLines"), out = [];
    for (const b of banks) {
      const old = lines.filter((l) => l.bankAccountId === b.id && ["UNMATCHED", "SUGGESTED"].includes(l.status) && !l.exceptionType && l.date < addDays(today, -(o.days ?? 7))).length;
      const stale = (await h.bankRecon.bankItems(s, b)).filter((i) => i.paymentMethod === "CHEQUE" && i.date < addDays(today, -180));
      const late = lines.some((l) => l.bankAccountId === b.id) && (b.lastReconciledDate || "0000-00-00") < addDays(today, -45);
      if (old) out.push(`${b.name}: ${old} statement line(s) older than ${o.days ?? 7} days`);
      if (stale.length) out.push(`${b.name}: ${stale.length} cheque(s) not presented for 6 months, ${cash(stale.reduce((n, i) => n + Math.abs(i.amountMinor), 0))}`);
      if (late) out.push(`${b.name}: ${b.lastReconciledDate ? `last reconciled to ${b.lastReconciledDate}` : "never reconciled"}`);
    }
    if (!out.length) return nothing("Bank reconciliations are up to date");
    await tell("BANKING", "canWrite", "Bank reconciliation needs attention", out.join("; "), "#bank-rec");
    return ok(out.join("; "));
  },
  async BILLS_DUE(s, o, h, tell) {
    const today = localDay(), until = addDays(today, o.days ?? 7), due = (await s.all("documents", { kind: "AP_BILL", status: "POSTED" })).filter((x) => x.outstandingMinor > 0 && (x.dueDate || x.date) <= until);
    if (!due.length) return nothing(`No bills due by ${until}`);
    const late = due.filter((x) => (x.dueDate || x.date) < today), text = `${due.length} bill(s) of ${cash(due.reduce((n, x) => n + x.outstandingMinor, 0))} due by ${until}${late.length ? `, ${late.length} already overdue` : ""}`;
    await tell("PURCHASES", "canWrite", "Supplier bills to pay", text, "#ap-ageing");
    return ok(text);
  },
  async CUSTOMER_REMINDERS(s, o, h, tell) {
    const today = localDay(), days = o.days ?? 7, company = await s.db.collection("companies").findOne({ id: s.companyId }), sent = await s.all("mailOutbox", { kind: "PAYMENT_REMINDER" });
    const over = (await s.all("documents", { kind: "AR_INVOICE", status: "POSTED" })).filter((x) => x.outstandingMinor > 0 && (x.dueDate || x.date) < today);
    let made = 0; const silent = [];
    for (const id of new Set(over.map((x) => x.partyId))) {
      const c = await s.get("customers", id), mine = over.filter((x) => x.partyId === id);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email || "")) { silent.push(c.code); continue; }
      if (sent.some((m) => m.partyId === id && m.date > addDays(today, -Math.max(1, days)))) continue;
      const lines = mine.sort((a, b) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date)).map((x) => `${x.number}   due ${x.dueDate || x.date}   ${x.currencyCode || company.baseCurrency} ${cash(x.outstandingCurrencyMinor ?? x.outstandingMinor)}`);
      await s.add("mailOutbox", { kind: "PAYMENT_REMINDER", partyId: id, date: today, to: c.email, subject: `Payment reminder from ${company.name}`, text: `Dear ${c.contactPerson || c.name},\n\nOur records show these invoices as unpaid after their due date:\n\n${lines.join("\n")}\n\nIf you have paid them in the last few days, please ignore this message. Otherwise we would be grateful for payment at your earliest convenience.\n\nThank you,\n${company.name}${company.phone ? `\n${company.phone}` : ""}`, status: "QUEUED" });
      made++;
    }
    if (silent.length) await tell("SALES", "canWrite", `${silent.length} overdue customer(s) have no e-mail address`, silent.slice(0, 20).join(", "), "#customers");
    if (!made) return nothing(over.length ? "No reminder due today" : "No overdue invoices");
    return ok(`${made} reminder(s) ${process.env.RESEND_API_KEY ? "sent for delivery" : "prepared; connect e-mail to send them"}`);
  },
  async REPEAT_DOCUMENTS(s, o, h, tell) {
    const x = await s.get("documents", o.documentId), today = localDay(), ar = x.kind === "AR_INVOICE", party = await s.get(ar ? "customers" : "suppliers", x.partyId);
    if ((await s.all("documents", { repeatOfId: x.id })).some((d) => d.date.slice(0, 7) === today.slice(0, 7) && d.date === today)) return nothing(`${x.number} was already repeated today`);
    const n = await h.document(s, { kind: x.kind, docType: ar ? "INVOICE" : x.docType, partyId: x.partyId, currencyCode: x.currencyCode, date: today, dueDate: addDays(today, party.termsDays || 0), warehouseId: x.warehouseId, jobId: x.jobId || undefined, notes: x.notes, lines: x.lines.map((l) => ({ itemId: l.itemId, description: l.description, quantity: String(l.quantity4 / 10000), unitPriceMinor: l.unitPriceMinor, discountBasisPoints: l.discountBasisPoints || 0, accountId: l.accountId, taxRateId: l.taxRateId || null, costCenterId: l.costCenterId, branchId: l.branchId, jobId: l.jobId, costCategory: l.costCategory })) }, null);
    await s.set("documents", n.id, { repeatOfId: x.id });
    await tell(ar ? "SALES" : "PURCHASES", "canWrite", `${n.number} drafted from ${x.number}`, `${party.name}, ${cash(n.totalMinor)}. Review and post it.`, ar ? "#ar-invoices" : "#ap-bills");
    return ok(`${n.number} drafted from ${x.number} for ${party.name}`);
  },
  async OPEN_PERIOD(s, o, h, tell) {
    const r = await openNext(s);
    if (r.none) return nothing("Create the financial year first, then the next periods follow");
    if (!r.done.length) return nothing("The next period is not due yet");
    await tell("FINANCE", "canApprove", `Fiscal period ${r.done.join(", ")} opened`, "", "#periods");
    return ok(`Opened ${r.done.join(", ")}`);
  },
  async MONTH_END_CHECK(s, o, h, tell) {
    const m = addMonth(localDay().slice(0, 7), -1), r = await h.monthEnd(s, { from: `${m}-01`, to: endOf(m) }), left = r.checks.filter((c) => c.status !== "OK");
    if (!left.length) { await tell("FINANCE", "canApprove", `${m} is ready to close`, "All month-end checks passed", "#month-end"); return ok(`${m}: all checks passed`); }
    await tell("FINANCE", "canWrite", `${m}: ${left.length} month-end check(s) to clear`, left.map((c) => c.title).join(", "), "#month-end");
    return ok(`${m}: ${left.map((c) => c.title).join(", ")}`);
  },
  async VAT_RETURN_DUE(s, o, h, tell) {
    const m = addMonth(localDay().slice(0, 7), -1), from = `${m}-01`, to = endOf(m);
    if ((await s.all("vatReturns", { status: "FILED" })).some((r) => r.from <= from && r.to >= to)) return nothing(`${m} is filed`);
    const p = await h.vatPreview(s, { from, to });
    if (!p.outputVatMinor && !p.inputVatMinor) return nothing(`No VAT in ${m}`);
    const text = `${p.payableMinor >= 0 ? "Payable" : "Refundable"} ${cash(Math.abs(p.payableMinor))}${p.reconciles ? "" : ". Schedule and ledger differ"}`;
    await tell("FINANCE", "canWrite", `VAT return ${m} is not filed`, text, "#vat-returns");
    return ok(`${m} not filed. ${text}`);
  },
  async SSCL_ACCRUAL(s, o, h) {
    const m = addMonth(localDay().slice(0, 7), -1);
    if ((await s.all("ssclAccruals", { month: m })).some((x) => x.status === "POSTED")) return nothing(`SSCL for ${m} is already accrued`);
    try { const r = await h.accrueSscl(s, { month: m, rateBasisPoints: Math.round((o.ratePercent ?? 2.5) * 100) }); return ok(`SSCL ${m}: ${cash(r.amountMinor)}`); }
    catch (e) { if (/No turnover/.test(e.message)) return nothing(e.message); throw e; }
  },
  async EXPIRY_ALERTS(s, o, h, tell) {
    const until = addDays(localDay(), o.days ?? 30), items = await s.all("items"), lots = (await s.all("stockTags")).filter((t) => t.quantity4 > 0 && t.expiryDate && t.expiryDate <= until).sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    if (!lots.length) return nothing(`No lots expire by ${until}`);
    await tell("INVENTORY", "canWrite", `${lots.length} lot(s) expire by ${until}`, lots.slice(0, 15).map((t) => `${items.find((i) => i.id === t.itemId)?.code} ${t.tag} ${t.expiryDate}`).join("; "), "#stockTags");
    return ok(`${lots.length} lot(s) expire by ${until}`);
  },
  async IOU_ALERTS(s, o, h, tell) {
    const days = (await h.controls(s)).iouSettleDays ?? 14, limit = addDays(localDay(), -days), late = (await s.all("ious")).filter((x) => x.disbursedDate && x.disbursedDate < limit && h.iouBalance(x) > 0);
    if (!late.length) return nothing("No IOUs are late");
    await tell("PROJECTS", "canWrite", `${late.length} IOU(s) not settled in ${days} days`, late.slice(0, 15).map((x) => `${x.number} ${x.employeeName || ""}`).join("; "), "#ious");
    return ok(`${late.length} IOU(s) late, ${cash(late.reduce((n, x) => n + h.iouBalance(x), 0))}`);
  },
};

// Sends what the automations wrote, after their work is saved. A message is claimed first, so it goes once.
export async function deliver(db, companyId) {
  if (!process.env.RESEND_API_KEY || !(process.env.MAIL_FROM || process.env.BANK_RECON_EMAIL_FROM)) return 0;
  const box = db.collection("mailOutbox");
  let n = 0;
  for (const m of await box.find({ companyId, status: "QUEUED" }).limit(200).toArray()) {
    const mine = await box.findOneAndUpdate({ companyId, id: m.id, status: "QUEUED" }, { $set: { status: "SENDING" } }, { returnDocument: "after" });
    if (!mine) continue;
    let status = "SENT", error = "";
    try {
      const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `kruxus-${companyId}-${m.id}` }, body: JSON.stringify({ from: process.env.MAIL_FROM || process.env.BANK_RECON_EMAIL_FROM, to: [m.to], subject: m.subject, text: m.text }) });
      if (!r.ok) { status = "FAILED"; error = `The e-mail service answered ${r.status}`; }
    } catch (e) { status = "FAILED"; error = e.message; }
    await box.updateOne({ companyId, id: m.id }, { $set: { status, error, sentAt: new Date().toISOString() } });
    if (status === "SENT") n++;
  }
  return n;
}
