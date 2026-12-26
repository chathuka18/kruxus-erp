// Project & Job Financial Management.
// One job = one financial view. The module never keeps its own ledger: every amount
// comes from posted journals tagged with a Job ID (AR/AP documents, GINs, journals,
// bank entries, IOU settlements, material issues, timesheets, overhead allocations).
// Commitments come from confirmed purchase orders not yet billed; budgets, IOUs,
// milestones and closure add control around those postings.
import * as amap from "./accounts-map.js";
import { fail } from "./db.js";
import { num, positive, text, date, scaled, today, version } from "./values.js";
import * as d from "./domain.js";
import { nextNumber } from "./numbering.js";

export const STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "FINANCIAL_CLOSURE", "CLOSED"];
const OPEN_FOR_POSTING = new Set(["APPROVED", "IN_PROGRESS", "ON_HOLD"]);
const ADJUST_ONLY = new Set(["COMPLETED", "FINANCIAL_CLOSURE"]);
export const CATEGORIES = [
  ["LABOUR", "Labour", "5110", "DIRECT"], ["MATERIALS", "Materials", "5120", "DIRECT"], ["TRANSPORT", "Transportation", "5130", "DIRECT"],
  ["SUBCONTRACT", "Subcontracting", "5140", "DIRECT"], ["ACCOMMODATION", "Accommodation & travel", "5150", "DIRECT"], ["EQUIPMENT", "Equipment", "5160", "DIRECT"],
  ["ADMIN", "Administrative", "5170", "DIRECT"], ["OVERHEADS", "Allocated overheads", "5180", "OVERHEAD"], ["OTHER", "Other", "5190", "DIRECT"],
];
const ACCOUNTS = [
  ["1460", "Employee advances (IOU)", "ASSET", "DEBIT", null, "OTHER_CURRENT_ASSET"],
  ["4200", "Project and job revenue", "INCOME", "CREDIT", null, "REVENUE"],
  ["5100", "Job costs", "EXPENSE", "DEBIT", null, "COST_OF_SALES"],
  ...CATEGORIES.map(([, name, code]) => [code, `Job costs - ${name}`, "EXPENSE", "DEBIT", "5100", "COST_OF_SALES"]),
  ["6310", "Labour cost absorbed by jobs", "EXPENSE", "DEBIT", null, "ADMIN_EXPENSE"],
  ["6320", "Overheads absorbed by jobs", "EXPENSE", "DEBIT", null, "ADMIN_EXPENSE"],
];

// ---------- activation (administrator only) ----------
export async function enabled(s) {
  return (await d.controls(s)).enableProjects === true;
}
async function requireEnabled(s) {
  if (!(await enabled(s))) fail("The Projects module is not active. An administrator can activate it in Control settings.", 403);
}
export async function activate(s, on) {
  const settings = (await s.all("controlSettings"))[0] || fail("Run the company upgrade first");
  if (on) {
    const accounts = await s.all("accounts");
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    // 2.3: a clean company uses its own chart: categories post to the mapped project cost account.
    const company = await s.collection("companies").findOne({ id: s.companyId }, { session: s.session });
    const clean = company?.setupMode === "CLEAN";
    const base = clean ? await amap.find(s, "5100") : null;
    if (clean && !base) fail('Map the "Project cost (default)" account under General ledger › Account mapping before switching Projects on');
    for (const [code, name, accountType, normalBalance, parent, reportGroup] of clean ? [] : ACCOUNTS) {
      if (byCode.has(code)) continue;
      const row = await s.add("accounts", { code, name, accountType, normalBalance, isActive: true, isCashAccount: false, parentId: parent ? byCode.get(parent)?.id || null : null, reportGroup, description: "" });
      byCode.set(code, row);
    }
    const cats = await s.all("jobCostCategories");
    for (const [code, name, acct, kind] of CATEGORIES)
      if (!cats.some((c) => c.code === code)) await s.add("jobCostCategories", { code, name, accountId: (byCode.get(acct) || base).id, kind, isActive: true });
    if (!settings.jobCategories) await s.set("controlSettings", settings.id, { jobCategories: ["SERVICE", "CONTRACT", "INSTALLATION", "MAINTENANCE", "CONSULTING", "INTERNAL"], revenueCategories: ["CONTRACT", "MILESTONE", "VARIATION", "REIMBURSABLE", "OTHER"], projectBudgetControl: "WARN", iouSettleDays: 14 });
  }
  await s.set("controlSettings", settings.id, { enableProjects: !!on, projectsActivatedBy: s.userId, projectsActivatedAt: new Date().toISOString() });
  await s.audit(on ? "PROJECTS_ACTIVATED" : "PROJECTS_DEACTIVATED", settings.id);
  return { enableProjects: !!on };
}

// ---------- job references used by every other module ----------
export async function jobRef(s, jobId, purpose = "DOC") {
  if (!jobId) return null;
  await requireEnabled(s);
  const job = await s.get("jobs", jobId);
  checkOpen(s, job, purpose);
  return job.id;
}
function checkOpen(s, job, purpose) {
  if (OPEN_FOR_POSTING.has(job.status)) {
    if (job.status === "ON_HOLD" && ["COMMIT", "IOU"].includes(purpose)) fail(`${job.number} is on hold: no new commitments or IOUs`, 409);
    return;
  }
  if (ADJUST_ONLY.has(job.status) && s.projectApprover) return;
  if (ADJUST_ONLY.has(job.status)) fail(`${job.number} is ${job.status.replace(/_/g, " ").toLowerCase()}: only an authorised project approver can post adjustments`, 409);
  fail(`${job.number} is ${job.status.replace(/_/g, " ").toLowerCase()} and cannot take transactions`, 409);
}
export async function assertPostable(s, jobId) {
  const job = await s.get("jobs", jobId);
  checkOpen(s, job, "POST");
}

// Budget control on posting: actual + new cost against the approved budget of the
// job's cost category. WARN records a warning; BLOCK refuses unless the user has
// project approval authority (an authorised override, audited).
export async function budgetGuard(s, rows) {
  const settings = await d.controls(s);
  const mode = settings.projectBudgetControl || "WARN";
  if (mode === "NONE") return;
  const accounts = new Map((await s.all("accounts")).map((a) => [a.id, a]));
  const cats = await s.all("jobCostCategories");
  const catOf = (l) => l.costCategory || cats.find((c) => c.accountId === l.accountId)?.code || "OTHER";
  const add = new Map();
  for (const l of rows) if (l.jobId && accounts.get(l.accountId)?.accountType === "EXPENSE") { const k = `${l.jobId}|${catOf(l)}`; add.set(k, (add.get(k) || 0) + l.debitMinor - l.creditMinor); }
  if (![...add.values()].some((v) => v > 0)) return;
  const budgets = (await s.all("jobBudgets")).filter((b) => b.status === "APPROVED");
  const journals = await s.all("journals");
  for (const [k, extra] of add) {
    if (extra <= 0) continue;
    const [jobId, cat] = k.split("|"), id = Number(jobId);
    const bud = budgets.filter((b) => b.jobId === id);
    if (!bud.length) continue;
    const limit = bud.flatMap((b) => b.lines).filter((l) => l.category === cat).reduce((n, l) => n + l.amountMinor, 0);
    let actual = 0;
    for (const j of journals) for (const l of j.lines) if (l.jobId === id && accounts.get(l.accountId)?.accountType === "EXPENSE" && catOf(l) === cat) actual += l.debitMinor - l.creditMinor;
    if (actual + extra <= limit) continue;
    const job = await s.get("jobs", id);
    const msg = `${job.number} ${cat.toLowerCase()} budget ${(limit / 100).toFixed(2)} would be exceeded (actual ${((actual + extra) / 100).toFixed(2)})`;
    if (mode === "BLOCK" && !s.projectApprover) fail(`${msg}. A project approver must post this or revise the budget.`, 409);
    s.budgetWarnings = [...(s.budgetWarnings || []), msg];
    await s.audit(mode === "BLOCK" ? "JOB_BUDGET_OVERRIDE" : "JOB_BUDGET_WARNING", id, { message: msg });
  }
}

// ---------- jobs ----------
export async function job(s, b, old) {
  await requireEnabled(s);
  if (old) {
    version(old, b);
    if (["CLOSED"].includes(old.status)) fail("A closed job is read-only; reopen it first", 409);
  }
  const settings = await d.controls(s);
  const row = {
    name: text(b.name, "Job name", 160),
    description: String(b.description || "").slice(0, 2000),
    category: String(b.category || "").toUpperCase(),
    customerId: b.customerId ? (await d.active(s, "customers", b.customerId)).id : null,
    managerUserId: b.managerUserId ? Number(b.managerUserId) : null,
    branchId: b.branchId ? (await d.active(s, "branches", b.branchId)).id : null,
    costCenterId: b.costCenterId ? (await d.active(s, "costCenters", b.costCenterId)).id : null,
    businessUnit: String(b.businessUnit || "").slice(0, 80),
    startDate: date(b.startDate || today()),
    endDate: b.endDate ? date(b.endDate) : null,
    currencyCode: String(b.currencyCode || settings.defaultCurrency || "LKR").toUpperCase(),
    contractValueMinor: num(b.contractValueMinor || 0, "Contract value"),
    estimatedCostMinor: num(b.estimatedCostMinor || 0, "Estimated cost"),
    parentId: b.parentId ? Number(b.parentId) : null,
    revenueBasis: b.revenueBasis === "MILESTONE" ? "MILESTONE" : "INVOICED",
    attachments: (Array.isArray(b.attachments) ? b.attachments : String(b.attachments || "").split("\n")).map((x) => String(x).trim()).filter(Boolean).slice(0, 30),
    milestones: (b.milestones || old?.milestones || []).map((m, i) => ({
      name: text(m.name, "Milestone name", 120), dueDate: m.dueDate ? date(m.dueDate) : null, amountMinor: num(m.amountMinor, "Milestone amount", 0),
      status: old?.milestones?.[i]?.status === "BILLED" ? "BILLED" : "PLANNED", invoiceId: old?.milestones?.[i]?.invoiceId || null,
    })),
  };
  if (row.endDate && row.endDate < row.startDate) fail("End date is before start date");
  if (settings.jobCategories?.length && row.category && !settings.jobCategories.includes(row.category)) fail("Choose a configured job category");
  if (row.parentId) {
    const parent = await s.get("jobs", row.parentId);
    if (old && (parent.id === old.id || parent.parentId === old.id)) fail("Invalid parent job");
    if (parent.parentId) fail("Sub-jobs can only be one level below a parent job");
  }
  row.budgetedProfitMinor = row.contractValueMinor - row.estimatedCostMinor;
  if (!old) {
    row.number = await nextNumber(s, "PROJECT_JOB", { manual: b.number, date: row.startDate });
    row.status = "DRAFT";
    row.history = [{ action: "CREATED", by: s.userId, at: new Date().toISOString() }];
  }
  const saved = old ? await s.set("jobs", old.id, row) : await s.add("jobs", row);
  await s.audit(old ? "JOB_UPDATED" : "JOB_CREATED", saved.id, old ? { before: { contractValueMinor: old.contractValueMinor, status: old.status }, after: { contractValueMinor: row.contractValueMinor } } : {});
  return saved;
}
const TRANSITIONS = {
  submit: [["DRAFT"], "PENDING_APPROVAL"], approve: [["PENDING_APPROVAL"], "APPROVED"], reject: [["PENDING_APPROVAL"], "DRAFT"],
  start: [["APPROVED"], "IN_PROGRESS"], hold: [["APPROVED", "IN_PROGRESS"], "ON_HOLD"], resume: [["ON_HOLD"], "IN_PROGRESS"],
  complete: [["IN_PROGRESS", "APPROVED"], "COMPLETED"], "begin-closure": [["COMPLETED"], "FINANCIAL_CLOSURE"], close: [["FINANCIAL_CLOSURE"], "CLOSED"],
  reopen: [["COMPLETED", "FINANCIAL_CLOSURE", "CLOSED"], "IN_PROGRESS"], cancel: [["DRAFT", "PENDING_APPROVAL"], "CANCELLED"],
};
export async function jobAction(s, id, action, b) {
  await requireEnabled(s);
  const j = await s.get("jobs", id);
  if (action === "forecast") {
    const etc = {};
    for (const [k, v] of Object.entries(b.etc || {})) etc[String(k).toUpperCase()] = num(v, "Estimate to complete", 0);
    await s.audit("JOB_FORECAST_UPDATED", j.id, { before: j.forecast || {}, after: etc });
    return s.set("jobs", j.id, { forecast: etc, forecastRevenueMinor: b.forecastRevenueMinor != null ? num(b.forecastRevenueMinor, "Forecast revenue", 0) : j.forecastRevenueMinor ?? null, forecastDate: today() });
  }
  if (action === "bill-milestone") {
    const i = num(b.index, "Milestone");
    const m = (j.milestones || [])[i] || fail("Unknown milestone");
    if (m.status === "BILLED") fail("This milestone is already billed", 409);
    if (!j.customerId) fail("Set the job customer before billing");
    s.projectApprover = s.projectApprover || false;
    const settings = await d.controls(s);
    const revenue = { id: await amap.id(s, "4200") };
    const customer = await s.get("customers", j.customerId);
    const inv = await d.document(s, {
      kind: "AR_INVOICE", docType: "INVOICE", partyId: j.customerId, currencyCode: j.currencyCode, date: date(b.date || today()),
      dueDate: new Date(Date.parse(b.date || today()) + (customer.termsDays || 0) * 86400000).toISOString().slice(0, 10),
      warehouseId: (await s.all("warehouses")).find((w) => w.isActive !== false)?.id, externalRef: j.number, jobId: j.id,
      lines: [{ description: `${j.name} – ${m.name}`, quantity: "1", unitPriceMinor: m.amountMinor, accountId: revenue.id, ...(settings.defaultTaxRateId ? { taxRateId: settings.defaultTaxRateId } : {}) }],
    }, null);
    const milestones = j.milestones.map((x, n) => (n === i ? { ...x, status: "BILLED", invoiceId: inv.id, invoiceNumber: inv.number } : x));
    await s.set("jobs", j.id, { milestones });
    await s.audit("JOB_MILESTONE_BILLED", j.id, { milestone: m.name, invoiceId: inv.id });
    return inv;
  }
  const t = TRANSITIONS[action] || fail("Unknown job action", 404);
  if (!t[0].includes(j.status)) fail(`A ${j.status.replace(/_/g, " ").toLowerCase()} job cannot be ${action.replace("-", " ")}d`, 409);
  if (["approve", "reject", "close", "reopen"].includes(action) && !s.projectApprover) fail("Project approval authority is required", 403);
  if (action === "approve" && j.history?.[0]?.by === s.userId && !s.isAdmin) fail("The person who created the job cannot approve it", 403);
  if (["reject", "reopen", "hold"].includes(action)) text(b.reason, "Reason", 500);
  if (action === "close") {
    const check = await closure(s, j);
    const open = check.items.filter((x) => x.status !== "OK");
    const exceptions = b.exceptions || {};
    for (const x of open) if (!String(exceptions[x.key] || "").trim()) fail(`Closure item "${x.title}" needs attention or an exception reason`, 409);
    if (open.some((x) => x.key === "ious")) {
      // FRD: closure blocked while IOUs are open unless formally excepted.
      await s.audit("JOB_CLOSED_WITH_IOU_EXCEPTION", j.id, { reason: exceptions.ious });
    }
    const pl = await jobFinancials(s, j.id, { includeSub: true });
    await s.set("jobs", j.id, { closure: { at: new Date().toISOString(), by: s.userId, exceptions, finalProfitMinor: pl.netProfitMinor, finalRevenueMinor: pl.revenueMinor, finalCostMinor: pl.totalCostMinor } });
  }
  const history = [...(j.history || []), { action: action.toUpperCase(), by: s.userId, at: new Date().toISOString(), comment: String(b.reason || b.comment || "") }];
  await s.audit(`JOB_${action.toUpperCase().replace("-", "_")}`, j.id, { from: j.status, to: t[1], reason: b.reason || "" });
  return s.set("jobs", j.id, { status: t[1], history });
}

// ---------- budgets ----------
export async function budget(s, b, old) {
  await requireEnabled(s);
  if (old) {
    version(old, b);
    if (old.status !== "DRAFT") fail("Approved or submitted budgets are frozen; create a revision", 409);
  }
  const job = await s.get("jobs", b.jobId);
  if (["CLOSED", "CANCELLED"].includes(job.status)) fail("The job is closed", 409);
  const cats = new Set((await s.all("jobCostCategories")).map((c) => c.code));
  const lines = [];
  for (const l of b.lines || []) {
    if (!l.category && !l.amountMinor) continue;
    const category = String(l.category || "").toUpperCase();
    if (!cats.has(category)) fail(`Unknown cost category ${category}`);
    lines.push({ category, period: l.period ? String(l.period).slice(0, 7) : "", amountMinor: num(l.amountMinor, "Budget amount", 0), costCenterId: l.costCenterId ? Number(l.costCenterId) : null, note: String(l.note || "").slice(0, 200) });
  }
  if (!lines.length) fail("Add at least one budget line");
  const all = (await s.all("jobBudgets", { jobId: job.id }));
  const row = {
    jobId: job.id, jobNumber: job.number, lines,
    revenueBudgetMinor: num(b.revenueBudgetMinor || job.contractValueMinor || 0, "Revenue budget"),
    totalMinor: lines.reduce((n, l) => n + l.amountMinor, 0),
    reason: String(b.reason || "").slice(0, 500),
    status: "DRAFT",
  };
  if (!old) {
    row.versionNo = all.reduce((n, x) => Math.max(n, x.versionNo || 0), 0) + 1;
    if (row.versionNo > 1 && !row.reason.trim()) fail("A budget revision needs a reason");
    row.history = [{ action: "CREATED", by: s.userId, at: new Date().toISOString() }];
  }
  const saved = old ? await s.set("jobBudgets", old.id, row) : await s.add("jobBudgets", row);
  await s.audit("JOB_BUDGET_SAVED", saved.id);
  return saved;
}
export async function budgetAction(s, id, action, b) {
  await requireEnabled(s);
  const bg = await s.get("jobBudgets", id);
  const push = (a) => [...(bg.history || []), { action: a, by: s.userId, at: new Date().toISOString(), comment: String(b.reason || "") }];
  if (action === "submit") {
    if (bg.status !== "DRAFT") fail("Only a draft can be submitted", 409);
    return s.set("jobBudgets", id, { status: "SUBMITTED", history: push("SUBMITTED") });
  }
  if (action === "approve" || action === "reject") {
    if (!s.projectApprover) fail("Budget approval authority is required", 403);
    if (bg.status !== "SUBMITTED") fail("Only a submitted budget can be decided", 409);
    if (bg.createdBy === s.userId && !s.isAdmin) fail("A different person must approve the budget", 403);
    if (action === "reject") { text(b.reason, "Reason", 500); return s.set("jobBudgets", id, { status: "REJECTED", history: push("REJECTED") }); }
    for (const x of await s.all("jobBudgets", { jobId: bg.jobId })) if (x.status === "APPROVED") await s.set("jobBudgets", x.id, { status: "SUPERSEDED", supersededBy: id });
    await s.set("jobs", bg.jobId, { approvedBudgetMinor: bg.totalMinor, approvedRevenueBudgetMinor: bg.revenueBudgetMinor, budgetVersion: bg.versionNo });
    await s.audit("JOB_BUDGET_APPROVED", id);
    return s.set("jobBudgets", id, { status: "APPROVED", approvedBy: s.userId, approvedAt: new Date().toISOString(), history: push("APPROVED") });
  }
  if (action === "revise" || action === "transfer") {
    if (bg.status !== "APPROVED") fail("Revise the approved budget", 409);
    let lines = bg.lines.map((l) => ({ ...l }));
    if (action === "transfer") {
      const from = String(b.from || "").toUpperCase(), to = String(b.to || "").toUpperCase(), amt = num(b.amountMinor, "Transfer amount", 1);
      const fromTotal = lines.filter((l) => l.category === from).reduce((n, l) => n + l.amountMinor, 0);
      if (amt > fromTotal) fail("Transfer exceeds the budget of the source category");
      let left = amt;
      lines = lines.map((l) => { if (l.category !== from || !left) return l; const take = Math.min(left, l.amountMinor); left -= take; return { ...l, amountMinor: l.amountMinor - take }; });
      lines.push({ category: to, period: "", amountMinor: amt, costCenterId: null, note: `Transfer from ${from}` });
    }
    return budget(s, { jobId: bg.jobId, lines, revenueBudgetMinor: b.revenueBudgetMinor ?? bg.revenueBudgetMinor, reason: text(b.reason, "Revision reason", 500) }, null);
  }
  fail("Unknown budget action", 404);
}

// ---------- IOUs ----------
export const iouBalance = (r) => (r.disbursedMinor || 0) - (r.settledMinor || 0) - (r.refundedMinor || 0) - (r.writtenOffMinor || 0);
async function overdueFor(s, resourceId, exceptId) {
  const days = (await d.controls(s)).iouSettleDays ?? 14;
  return (await s.all("ious", { resourceId: Number(resourceId) })).filter((x) => x.id !== exceptId && iouBalance(x) > 0 && x.disbursedDate && new Date(Date.parse(x.disbursedDate) + days * 86400000).toISOString().slice(0, 10) < today());
}
export async function iou(s, b, old) {
  await requireEnabled(s);
  if (old) { version(old, b); if (old.status !== "DRAFT") fail("Only draft IOUs can be edited", 409); }
  const job = await s.get("jobs", b.jobId);
  checkOpen(s, job, "IOU");
  const person = await d.active(s, "resources", b.resourceId);
  if (person.resourceType !== "EMPLOYEE") fail("IOUs are issued to employees");
  const row = {
    jobId: job.id, jobNumber: job.number, resourceId: person.id, employeeName: person.name,
    requestDate: date(b.requestDate || today()), requiredDate: b.requiredDate ? date(b.requiredDate) : null,
    purpose: text(b.purpose, "Purpose", 500), requestedMinor: num(b.requestedMinor, "Requested amount", 1),
    currencyCode: String(b.currencyCode || "LKR").toUpperCase(), paymentMethod: String(b.paymentMethod || "CASH"),
    attachments: String(b.attachments || "").slice(0, 1000), status: "DRAFT",
    disbursedMinor: 0, settledMinor: 0, refundedMinor: 0, writtenOffMinor: 0, disbursements: [], settlements: [], refunds: [],
  };
  if (!old) { row.number = await nextNumber(s, "IOU", { manual: b.number, date: row.requestDate }); row.history = [{ action: "CREATED", by: s.userId, at: new Date().toISOString() }]; }
  const saved = old ? await s.set("ious", old.id, row) : await s.add("ious", row);
  await s.audit("IOU_SAVED", saved.id);
  return saved;
}
async function advanceAccount(s) {
  return ((await amap.find(s, "1460")) || fail("Activate the Projects module to create the employee advance account (1460)")).id;
}
export async function iouAction(s, id, action, b) {
  await requireEnabled(s);
  const r = await s.get("ious", id);
  const hist = (a, extra = {}) => [...(r.history || []), { action: a, by: s.userId, at: new Date().toISOString(), comment: String(b.reason || b.comment || ""), ...extra }];
  const save = (patch) => {
    const next = { ...r, ...patch };
    const bal = iouBalance(next);
    if (["DISBURSED", "SETTLING"].includes(next.status) && next.disbursedMinor > 0 && bal === 0 && (next.settledMinor || next.refundedMinor || next.writtenOffMinor)) patch.status = "CLOSED", patch.closedDate = today();
    else if (bal !== 0 && next.status === "CLOSED") patch.status = "SETTLING";
    return s.set("ious", id, { ...patch, balanceMinor: iouBalance({ ...r, ...patch }) });
  };
  if (action === "submit") {
    if (r.status !== "DRAFT") fail("Only drafts are submitted", 409);
    const overdue = await overdueFor(s, r.resourceId, r.id);
    return s.set("ious", id, { status: "PENDING_APPROVAL", needsException: overdue.length > 0, overdueIous: overdue.map((x) => x.number), history: hist("SUBMITTED") });
  }
  if (action === "approve" || action === "reject") {
    if (!s.projectApprover) fail("IOU approval authority is required", 403);
    if (r.status !== "PENDING_APPROVAL") fail("Only submitted IOUs can be decided", 409);
    if (r.createdBy === s.userId && !s.isAdmin) fail("You cannot approve your own IOU request", 403);
    if (action === "reject") { text(b.reason, "Reason", 500); return s.set("ious", id, { status: "REJECTED", history: hist("REJECTED") }); }
    if (r.needsException && !String(b.exceptionReason || "").trim()) fail(`${r.employeeName} has overdue IOUs (${(r.overdueIous || []).join(", ")}). Enter an exception reason to approve.`, 409);
    const approvedMinor = b.approvedMinor ? num(b.approvedMinor, "Approved amount", 1) : r.requestedMinor;
    return s.set("ious", id, { status: "APPROVED", approvedMinor, approvedBy: s.userId, exceptionReason: String(b.exceptionReason || ""), history: hist("APPROVED") });
  }
  if (action === "cancel") {
    if (r.disbursedMinor) fail("A disbursed IOU is closed by settlement, refund or write-off", 409);
    return s.set("ious", id, { status: "CANCELLED", history: hist("CANCELLED") });
  }
  if (action === "disburse") {
    if (!["APPROVED", "DISBURSED", "SETTLING"].includes(r.status)) fail("Approve the IOU before paying it", 409);
    const when = date(b.date || today()), amount = num(b.amountMinor || (r.approvedMinor - r.disbursedMinor), "Amount", 1);
    if (r.disbursedMinor + amount > (r.approvedMinor || r.requestedMinor) && !s.projectApprover) fail("Paying more than the approved amount needs approval authority", 403);
    const cash = await d.account(s, b.cashAccountId, "ASSET");
    if (!cash.isCashAccount) fail("Choose a cash or bank account");
    await assertPostable(s, r.jobId);
    const j = await d.journal(s, when, `${r.number} IOU to ${r.employeeName}`, [{ accountId: await advanceAccount(s), debitMinor: amount, jobId: r.jobId, description: `${r.number} employee advance` }, { accountId: cash.id, creditMinor: amount }], "IOU_DISBURSEMENT", r.id);
    return save({ status: r.status === "APPROVED" ? "DISBURSED" : r.status, disbursedMinor: r.disbursedMinor + amount, disbursedDate: r.disbursedDate || when, disbursements: [...(r.disbursements || []), { date: when, amountMinor: amount, cashAccountId: cash.id, reference: String(b.reference || ""), journalId: j.id, additional: r.disbursedMinor > 0 }], history: hist(r.disbursedMinor ? "ADDITIONAL_PAYMENT" : "DISBURSED") });
  }
  if (action === "settle") {
    if (!["DISBURSED", "SETTLING"].includes(r.status)) fail("Only a paid IOU can be settled", 409);
    const when = date(b.date || today());
    const cats = await s.all("jobCostCategories");
    const others = (await s.all("ious", { resourceId: r.resourceId })).flatMap((x) => (x.settlements || []).filter((st) => !st.reversed).flatMap((st) => st.lines.map((l) => l.reference)));
    const lines = [], entries = [];
    let total = 0;
    for (const l of b.lines || []) {
      const amountMinor = num(l.amountMinor, "Expense amount", 0), taxMinor = num(l.taxMinor || 0, "Tax", 0);
      if (!amountMinor && !taxMinor) continue;
      const cat = cats.find((c) => c.code === String(l.category || "").toUpperCase()) || fail("Choose an expense category for each line");
      const reference = String(l.reference || "").trim();
      if (!reference && !String(l.exceptionReason || "").trim()) fail("Each expense line needs a receipt/bill reference or an exception reason");
      if (reference && (others.includes(reference) || lines.some((x) => x.reference === reference))) fail(`Receipt ${reference} is already settled for ${r.employeeName}`, 409);
      const accountId = l.accountId ? (await d.account(s, l.accountId, "EXPENSE")).id : cat.accountId;
      entries.push({ accountId, debitMinor: amountMinor, jobId: r.jobId, costCategory: cat.code, description: `${r.number} ${String(l.description || cat.name).slice(0, 200)}` });
      if (taxMinor) entries.push({ accountId: (l.taxAccountId ? Number(l.taxAccountId) : await d.standard(s, "1300")), debitMinor: taxMinor, description: `${r.number} recoverable input tax` });
      lines.push({ date: l.date ? date(l.date) : when, category: cat.code, accountId, description: String(l.description || "").slice(0, 200), reference, amountMinor, taxMinor, evidence: !!reference, exceptionReason: String(l.exceptionReason || "") });
      total += amountMinor + taxMinor;
    }
    if (!lines.length) fail("Enter at least one expense line");
    entries.push({ accountId: await advanceAccount(s), creditMinor: total, jobId: r.jobId, description: `${r.number} settlement` });
    const j = await d.journal(s, when, `${r.number} IOU settlement`, entries, "IOU_SETTLEMENT", r.id);
    await s.audit("IOU_SETTLED", r.id, { totalMinor: total });
    return save({ status: "SETTLING", settledMinor: r.settledMinor + total, settlements: [...(r.settlements || []), { date: when, lines, totalMinor: total, journalId: j.id, by: s.userId }], history: hist("SETTLEMENT", { amountMinor: total }) });
  }
  if (action === "reverse-settlement") {
    const i = num(b.index, "Settlement");
    const st = (r.settlements || [])[i] || fail("Unknown settlement");
    if (st.reversed) fail("Already reversed", 409);
    text(b.reason, "Reason", 500);
    const orig = await s.get("journals", st.journalId);
    const j = await d.journal(s, date(b.date || today()), `Reversal of ${r.number} settlement ${i + 1}`, orig.lines.map((l) => ({ ...l, debitMinor: l.creditMinor, creditMinor: l.debitMinor })), "IOU_SETTLEMENT_REVERSAL", r.id);
    const settlements = r.settlements.map((x, n) => (n === i ? { ...x, reversed: true, reversalJournalId: j.id, reversalReason: b.reason } : x));
    return save({ status: "SETTLING", settlements, settledMinor: r.settledMinor - st.totalMinor, history: hist("SETTLEMENT_REVERSED") });
  }
  if (action === "refund") {
    if (!["DISBURSED", "SETTLING"].includes(r.status)) fail("Only a paid IOU can be refunded", 409);
    const amount = num(b.amountMinor || iouBalance(r), "Refund", 1);
    if (amount > iouBalance(r)) fail("Refund is more than the open IOU balance");
    const cash = await d.account(s, b.cashAccountId, "ASSET");
    const when = date(b.date || today());
    const j = await d.journal(s, when, `${r.number} refund from ${r.employeeName}`, [{ accountId: cash.id, debitMinor: amount }, { accountId: await advanceAccount(s), creditMinor: amount, jobId: r.jobId }], "IOU_REFUND", r.id);
    return save({ status: "SETTLING", refundedMinor: r.refundedMinor + amount, refunds: [...(r.refunds || []), { date: when, amountMinor: amount, cashAccountId: cash.id, journalId: j.id }], history: hist("REFUNDED", { amountMinor: amount }) });
  }
  if (action === "write-off") {
    if (!s.projectApprover) fail("Write-off needs finance manager approval", 403);
    const amount = iouBalance(r);
    if (amount <= 0) fail("Nothing to write off", 409);
    text(b.reason, "Write-off reason", 500);
    const acct = b.accountId ? (await d.account(s, b.accountId, "EXPENSE")).id : (await s.all("jobCostCategories")).find((c) => c.code === "OTHER").accountId;
    const j = await d.journal(s, date(b.date || today()), `${r.number} write-off`, [{ accountId: acct, debitMinor: amount, jobId: r.jobId, costCategory: "OTHER" }, { accountId: await advanceAccount(s), creditMinor: amount, jobId: r.jobId }], "IOU_WRITE_OFF", r.id);
    return save({ writtenOffMinor: (r.writtenOffMinor || 0) + amount, writeOff: { reason: b.reason, journalId: j.id, by: s.userId }, history: hist("WRITTEN_OFF") });
  }
  fail("Unknown IOU action", 404);
}

// ---------- material issue / return to a job ----------
export async function materialIssue(s, b) {
  await requireEnabled(s);
  const job = await s.get("jobs", b.jobId);
  checkOpen(s, job, "POST");
  const when = date(b.date || today());
  const ret = b.returnOf ? await s.get("jobIssues", b.returnOf) : null;
  const store = await d.active(s, "warehouses", b.warehouseId || ret?.warehouseId);
  const cat = (await s.all("jobCostCategories")).find((c) => c.code === "MATERIALS");
  const lines = [], entries = [];
  let total = 0;
  const number = await nextNumber(s, "JOB_ISSUE", { manual: b.number, date: when });
  for (const l of b.lines || []) {
    const q = scaled(String(l.quantity || 0));
    if (!q) continue;
    const item = await d.active(s, "items", l.itemId);
    if (item.itemType !== "STOCK") fail("Only stock items are issued to jobs");
    let cost;
    if (ret) {
      const src = ret.lines.find((x) => x.itemId === item.id) || fail(`${item.code} was not issued on ${ret.number}`);
      const already = (await s.all("jobIssues", { returnOf: ret.id })).flatMap((x) => x.lines).filter((x) => x.itemId === item.id).reduce((n, x) => n + x.quantity4, 0);
      if (already + q > src.quantity4) fail(`Return exceeds the quantity issued of ${item.code}`);
      cost = Math.round((src.costMinor * q) / src.quantity4);
      const tags = item.trackingMode === "LOT" ? [{ tag: `${number}-${item.code}`, quantity: String(q / 10000) }] : [];
      await d.moveStock(s, item.id, store.id, q, cost, when, `${number} return from ${job.number}`, false, tags);
      entries.push({ accountId: item.inventoryAccountId, debitMinor: cost }, { accountId: cat.accountId, creditMinor: cost, jobId: job.id, costCategory: "MATERIALS" });
    } else {
      const tags = l.tags?.length ? l.tags : await d.fefo(s, item, store.id, q, when);
      cost = await d.moveStock(s, item.id, store.id, q, 0, when, `${number} issue to ${job.number}`, true, tags);
      entries.push({ accountId: l.accountId ? Number(l.accountId) : cat.accountId, debitMinor: cost, jobId: job.id, costCategory: "MATERIALS", description: `${number} ${item.code}` }, { accountId: item.inventoryAccountId, creditMinor: cost });
    }
    lines.push({ itemId: item.id, itemCode: item.code, quantity4: q, quantity: q / 10000, unitOfMeasure: item.unitOfMeasure, costMinor: cost });
    total += cost;
  }
  if (!lines.length) fail("Enter at least one quantity");
  const j = total ? await d.journal(s, when, `${number} ${ret ? "material return from" : "material issue to"} ${job.number}`, entries.filter((e) => e.debitMinor || e.creditMinor), ret ? "JOB_MATERIAL_RETURN" : "JOB_MATERIAL_ISSUE", job.id) : null;
  const row = await s.add("jobIssues", { number, jobId: job.id, jobNumber: job.number, date: when, warehouseId: store.id, lines, totalMinor: total, returnOf: ret?.id || null, kind: ret ? "RETURN" : "ISSUE", journalId: j?.id || null, status: "POSTED", notes: String(b.notes || "").slice(0, 500) });
  await s.audit(ret ? "JOB_MATERIAL_RETURNED" : "JOB_MATERIAL_ISSUED", row.id);
  return row;
}

// ---------- timesheets / resource usage ----------
export async function timesheet(s, b, old) {
  await requireEnabled(s);
  if (old) { version(old, b); if (old.status !== "DRAFT") fail("Only draft timesheets can be edited", 409); }
  const job = await s.get("jobs", b.jobId);
  checkOpen(s, job, "POST");
  const res = await d.active(s, "resources", b.resourceId);
  const hours = Number(b.hours);
  if (!(hours > 0 && hours <= 24)) fail("Hours must be between 0 and 24");
  const rateMinor = b.rateMinor ? num(b.rateMinor, "Rate", 0) : res.costRateMinor || 0;
  const row = { jobId: job.id, jobNumber: job.number, resourceId: res.id, resourceName: res.name, resourceType: res.resourceType, date: date(b.date), activity: String(b.activity || "").slice(0, 200), hours, rateMinor, costMinor: Math.round(hours * rateMinor), status: "DRAFT", category: res.resourceType === "EMPLOYEE" ? "LABOUR" : "EQUIPMENT" };
  if (!old) row.number = await nextNumber(s, "TIMESHEET", { date: row.date });
  return old ? s.set("timesheets", old.id, row) : s.add("timesheets", row);
}
export async function timesheetAction(s, id, action, b) {
  await requireEnabled(s);
  const t = await s.get("timesheets", id);
  if (action === "approve") {
    if (!s.projectApprover) fail("Timesheet approval authority is required", 403);
    if (t.status !== "DRAFT") fail("Only drafts are approved", 409);
    return s.set("timesheets", id, { status: "APPROVED", approvedBy: s.userId });
  }
  if (action === "post") return postTimesheets(s, { ids: [id], date: b.date });
  fail("Unknown timesheet action", 404);
}
// Approved time becomes job cost; the credit goes to an absorption account so the
// payroll/equipment expense is not counted twice.
export async function postTimesheets(s, b) {
  await requireEnabled(s);
  const rows = (await s.all("timesheets")).filter((t) => t.status === "APPROVED" && (!b.ids || b.ids.map(Number).includes(t.id)));
  if (!rows.length) fail("No approved timesheets to post", 409);
  const cats = await s.all("jobCostCategories");
  const absorb = ((await amap.find(s, "6310")) || fail("Account 6310 is missing")).id;
  const when = date(b.date || today());
  const entries = [];
  for (const t of rows) {
    if (!t.costMinor) continue;
    await assertPostable(s, t.jobId);
    entries.push({ accountId: cats.find((c) => c.code === t.category).accountId, debitMinor: t.costMinor, jobId: t.jobId, costCategory: t.category, description: `${t.number} ${t.resourceName} ${t.hours} h` });
  }
  const total = entries.reduce((n, e) => n + e.debitMinor, 0);
  if (!total) fail("The approved timesheets have no cost rate");
  entries.push({ accountId: absorb, creditMinor: total, description: "Labour and equipment cost absorbed by jobs" });
  const j = await d.journal(s, when, `Timesheet cost allocation (${rows.length})`, entries, "JOB_TIMESHEET", rows[0].id);
  for (const t of rows) await s.set("timesheets", t.id, { status: "POSTED", journalId: j.id, postedDate: when });
  await s.audit("TIMESHEETS_POSTED", j.id, { count: rows.length, totalMinor: total });
  return { posted: rows.length, totalMinor: total, journalId: j.id };
}

// ---------- overhead / cost allocation ----------
export async function allocation(s, b) {
  await requireEnabled(s);
  const when = date(b.date || today());
  const credit = b.creditAccountId ? (await d.account(s, b.creditAccountId)).id : ((await amap.find(s, "6320")) || fail("Account 6320 is missing")).id;
  const category = String(b.category || "OVERHEADS").toUpperCase();
  const cat = (await s.all("jobCostCategories")).find((c) => c.code === category) || fail("Unknown cost category");
  const totalIn = b.basis === "PERCENT" ? num(b.totalMinor, "Amount to allocate", 1) : null;
  const lines = [];
  for (const l of b.lines || []) {
    if (!l.jobId) continue;
    const jobRow = await s.get("jobs", l.jobId);
    checkOpen(s, jobRow, "POST");
    const amountMinor = b.basis === "PERCENT" ? Math.round((totalIn * Number(l.percent || 0)) / 100) : num(l.amountMinor, "Amount", 0);
    if (amountMinor) lines.push({ jobId: jobRow.id, jobNumber: jobRow.number, percent: Number(l.percent || 0), amountMinor });
  }
  if (!lines.length) fail("Allocate to at least one job");
  if (b.basis === "PERCENT") {
    const pct = lines.reduce((n, l) => n + l.percent, 0);
    if (Math.abs(pct - 100) > 0.001) fail("Percentages must add up to 100");
    const diff = totalIn - lines.reduce((n, l) => n + l.amountMinor, 0);
    lines[lines.length - 1].amountMinor += diff;
  }
  const total = lines.reduce((n, l) => n + l.amountMinor, 0);
  const number = await nextNumber(s, "JOB_ALLOCATION", { manual: b.number, date: when });
  const j = await d.journal(s, when, `${number} ${text(b.memo, "Description", 300)}`, [...lines.map((l) => ({ accountId: cat.accountId, debitMinor: l.amountMinor, jobId: l.jobId, costCategory: category, description: `${number} ${b.memo}` })), { accountId: credit, creditMinor: total }], "JOB_ALLOCATION", 0);
  const row = await s.add("jobAllocations", { number, date: when, memo: b.memo, basis: b.basis === "PERCENT" ? "PERCENT" : "AMOUNT", category, creditAccountId: credit, lines, totalMinor: total, journalId: j.id, status: "POSTED", benefitingCompany: String(b.benefitingCompany || ""), intercompanyRef: String(b.intercompanyRef || "") });
  await s.audit("JOB_COST_ALLOCATED", row.id);
  return row;
}
export async function allocationAction(s, id, action, b) {
  const a = await s.get("jobAllocations", id);
  if (action !== "reverse") fail("Unknown action", 404);
  if (a.status !== "POSTED") fail("Already reversed", 409);
  const orig = await s.get("journals", a.journalId);
  const j = await d.journal(s, date(b.date || today()), `Reversal of ${a.number}`, orig.lines.map((l) => ({ ...l, debitMinor: l.creditMinor, creditMinor: l.debitMinor })), "JOB_ALLOCATION_REVERSAL", a.id);
  return s.set("jobAllocations", id, { status: "REVERSED", reversalJournalId: j.id });
}

// ---------- analytics ----------
async function context(s) {
  const [jobs, journals, accounts, cats, documents, orders, fulfillments, settlements, advances, ious, credits, budgets, expenses, timesheets] = await Promise.all(["jobs", "journals", "accounts", "jobCostCategories", "documents", "orders", "fulfillments", "settlements", "advances", "ious", "credits", "jobBudgets", "expenses", "timesheets"].map((k) => s.all(k)));
  return { jobs, journals, accounts, cats, documents, orders, fulfillments, settlements, advances, ious, credits, budgets, expenses, timesheets, acct: new Map(accounts.map((a) => [a.id, a])), catByAccount: new Map(cats.map((c) => [c.accountId, c.code])), catKind: new Map(cats.map((c) => [c.code, c.kind])) };
}
const familyOf = (c, id, include) => { const ids = new Set([Number(id)]); if (include) for (const j of c.jobs) if (j.parentId === Number(id)) ids.add(j.id); return ids; };
function tagged(c, ids, from, to) {
  const out = [];
  for (const j of c.journals) {
    if ((from && j.entryDate < from) || (to && j.entryDate > to)) continue;
    j.lines.forEach((l, i) => {
      if (!l.jobId || !ids.has(l.jobId)) return;
      const a = c.acct.get(l.accountId);
      if (!a) return;
      const category = a.accountType === "INCOME" ? "REVENUE" : l.costCategory || c.catByAccount.get(a.id) || (a.accountType === "EXPENSE" ? "OTHER" : null);
      out.push({ journalId: j.id, line: i, date: j.entryDate, sourceType: j.sourceType, sourceId: j.sourceId, memo: l.description || j.memo, jobId: l.jobId, accountId: a.id, accountCode: a.code, accountName: a.name, accountType: a.accountType, category, debitMinor: l.debitMinor, creditMinor: l.creditMinor });
    });
  }
  return out;
}
function billedForOrder(c, o) {
  const grnIds = new Set(c.fulfillments.filter((f) => f.orderId === o.id).map((f) => f.id));
  return c.documents.filter((x) => x.kind === "AP_BILL" && x.status === "POSTED" && (x.orderId === o.id || o.convertedId === x.id || (x.fulfillmentIds || [x.fulfillmentId]).some((f) => grnIds.has(f)))).reduce((n, x) => n + x.netMinor, 0);
}
export async function jobFinancials(s, jobId, q = {}, ctx) {
  const c = ctx || (await context(s));
  const j = c.jobs.find((x) => x.id === Number(jobId)) || fail("Job not found", 404);
  const ids = familyOf(c, j.id, q.includeSub !== false && q.includeSub !== "false");
  const lines = tagged(c, ids, q.from, q.to);
  const pl = lines.filter((l) => ["INCOME", "EXPENSE"].includes(l.accountType));
  const revenueMinor = pl.filter((l) => l.accountType === "INCOME").reduce((n, l) => n + l.creditMinor - l.debitMinor, 0);
  const cost = {};
  for (const l of pl.filter((x) => x.accountType === "EXPENSE")) cost[l.category] = (cost[l.category] || 0) + l.debitMinor - l.creditMinor;
  const budgetRow = c.budgets.filter((b) => ids.has(b.jobId) && b.status === "APPROVED");
  const budget = {};
  for (const b of budgetRow) for (const l of b.lines) budget[l.category] = (budget[l.category] || 0) + l.amountMinor;
  const committed = {};
  for (const o of c.orders.filter((o) => o.kind === "PURCHASE" && ids.has(o.jobId) && ["CONFIRMED", "PARTIAL", "FULFILLED"].includes(o.status))) {
    const open = Math.max(0, o.lines.reduce((n, l) => n + l.netMinor, 0) - billedForOrder(c, o));
    if (!open) continue;
    const cat = o.costCategory || c.catByAccount.get(o.lines[0]?.accountId) || "MATERIALS";
    committed[cat] = (committed[cat] || 0) + open;
  }
  // ETC: the PM's forecast where entered; otherwise the larger of open commitments
  // and the unspent budget, so EAC never understates cost before a forecast exists.
  const forecast = {};
  let pmForecast = false;
  for (const id of ids) { const x = c.jobs.find((y) => y.id === id); if (x?.forecast) pmForecast = true; for (const [k, v] of Object.entries(x?.forecast || {})) forecast[k] = (forecast[k] || 0) + v; }
  const cats = [...new Set([...c.cats.map((x) => x.code), ...Object.keys(cost), ...Object.keys(budget), ...Object.keys(committed)])];
  const rows = cats.map((k) => {
    const actual = cost[k] || 0, bud = budget[k] || 0, com = committed[k] || 0, etc = pmForecast ? forecast[k] || 0 : Math.max(com, bud - actual, 0);
    return { category: k, name: c.cats.find((x) => x.code === k)?.name || k, kind: c.catKind.get(k) || "DIRECT", budgetMinor: bud, committedMinor: com, actualMinor: actual, availableMinor: bud - actual - com, varianceMinor: actual - bud, etcMinor: etc, eacMinor: actual + etc };
  }).filter((r) => r.budgetMinor || r.committedMinor || r.actualMinor || r.etcMinor);
  const sum = (k, f = () => true) => rows.filter(f).reduce((n, r) => n + r[k], 0);
  const directCost = sum("actualMinor", (r) => r.kind !== "OVERHEAD"), overhead = sum("actualMinor", (r) => r.kind === "OVERHEAD");
  const grossProfitMinor = revenueMinor - directCost, netProfitMinor = grossProfitMinor - overhead;
  const docs = c.documents.filter((x) => ids.has(x.jobId) && x.status === "POSTED");
  const arDocs = docs.filter((x) => x.kind === "AR_INVOICE"), apDocs = docs.filter((x) => x.kind === "AP_BILL");
  const jobIous = c.ious.filter((x) => ids.has(x.jobId) && !["CANCELLED", "REJECTED", "DRAFT"].includes(x.status));
  const eac = sum("eacMinor"), forecastRevenue = j.forecastRevenueMinor ?? (j.contractValueMinor || j.approvedRevenueBudgetMinor || revenueMinor);
  return {
    job: { id: j.id, number: j.number, name: j.name, status: j.status, customerId: j.customerId, currencyCode: j.currencyCode, contractValueMinor: j.contractValueMinor, startDate: j.startDate, endDate: j.endDate, managerUserId: j.managerUserId, includesSubJobs: ids.size > 1 },
    period: { from: q.from || null, to: q.to || null }, basis: "Invoiced revenue (GL); costs recognised in GL; commitments = confirmed POs not yet billed",
    revenueMinor, directCostMinor: directCost, overheadMinor: overhead, totalCostMinor: directCost + overhead, grossProfitMinor, netProfitMinor,
    grossMarginPct: revenueMinor ? Math.round((grossProfitMinor / revenueMinor) * 1000) / 10 : null, netMarginPct: revenueMinor ? Math.round((netProfitMinor / revenueMinor) * 1000) / 10 : null,
    budgetMinor: sum("budgetMinor"), committedMinor: sum("committedMinor"), revenueBudgetMinor: budgetRow.reduce((n, b) => n + (b.revenueBudgetMinor || 0), 0),
    etcMinor: sum("etcMinor"), eacMinor: eac, etcSource: pmForecast ? "PM_FORECAST" : "REMAINING_BUDGET", forecastRevenueMinor: forecastRevenue, forecastProfitMinor: forecastRevenue - eac, forecastOverrunMinor: Math.max(0, eac - sum("budgetMinor")),
    categories: rows,
    receivables: { invoicedMinor: arDocs.reduce((n, x) => n + x.totalMinor, 0), collectedMinor: arDocs.reduce((n, x) => n + x.totalMinor - x.outstandingMinor, 0), outstandingMinor: arDocs.reduce((n, x) => n + x.outstandingMinor, 0), advancesMinor: c.advances.filter((a) => ids.has(a.jobId) && a.kind === "AR_ADVANCE" && a.status !== "REVERSED").reduce((n, a) => n + a.totalMinor, 0) },
    payables: { billedMinor: apDocs.reduce((n, x) => n + x.totalMinor, 0), paidMinor: apDocs.reduce((n, x) => n + x.totalMinor - x.outstandingMinor, 0), outstandingMinor: apDocs.reduce((n, x) => n + x.outstandingMinor, 0) },
    ious: { issuedMinor: jobIous.reduce((n, x) => n + (x.disbursedMinor || 0), 0), settledMinor: jobIous.reduce((n, x) => n + (x.settledMinor || 0), 0), refundedMinor: jobIous.reduce((n, x) => n + (x.refundedMinor || 0), 0), outstandingMinor: jobIous.reduce((n, x) => n + iouBalance(x), 0), open: jobIous.filter((x) => iouBalance(x) !== 0).length },
    lines,
  };
}
function cashFlow(c, ids) {
  const rows = [];
  const share = (doc) => (doc && ids.has(doc.jobId) ? 1 : 0);
  for (const st of c.settlements.filter((x) => x.status === "POSTED")) for (const a of st.allocations || []) {
    const doc = c.documents.find((x) => x.id === a.documentId);
    if (share(doc)) rows.push({ date: st.date, direction: st.kind === "AR_RECEIPT" ? "IN" : "OUT", type: st.kind === "AR_RECEIPT" ? "Customer receipt" : "Supplier payment", reference: st.number, document: doc.number, jobId: doc.jobId, amountMinor: a.amountMinor });
  }
  for (const a of c.advances.filter((x) => ids.has(x.jobId) && x.status !== "REVERSED")) rows.push({ date: a.date, direction: a.kind === "AR_ADVANCE" ? "IN" : "OUT", type: a.kind === "AR_ADVANCE" ? "Customer advance" : "Supplier advance", reference: a.number, document: "", jobId: a.jobId, amountMinor: a.totalMinor });
  for (const i of c.ious.filter((x) => ids.has(x.jobId))) {
    for (const dsb of i.disbursements || []) rows.push({ date: dsb.date, direction: "OUT", type: dsb.additional ? "IOU additional payment" : "IOU disbursement", reference: i.number, document: i.employeeName, jobId: i.jobId, amountMinor: dsb.amountMinor });
    for (const r of i.refunds || []) rows.push({ date: r.date, direction: "IN", type: "IOU refund", reference: i.number, document: i.employeeName, jobId: i.jobId, amountMinor: r.amountMinor });
  }
  for (const e of c.expenses.filter((x) => x.entityType === "BANK" && x.status === "POSTED" && ids.has(x.jobId))) rows.push({ date: e.date, direction: e.mode === "DEPOSIT" ? "IN" : "OUT", type: "Direct bank/cash", reference: e.memo, document: "", jobId: e.jobId, amountMinor: e.amountMinor });
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}
export async function closure(s, j, ctx) {
  const c = ctx || (await context(s));
  const ids = familyOf(c, j.id, true);
  const f = await jobFinancials(s, j.id, { includeSub: true }, c);
  const unbilled = (j.milestones || []).filter((m) => m.status !== "BILLED");
  const drafts = c.documents.filter((x) => ids.has(x.jobId) && x.status === "DRAFT").length + c.expenses.filter((x) => ids.has(x.jobId) && x.status === "DRAFT").length;
  const openTs = c.timesheets.filter((t) => ids.has(t.jobId) && ["DRAFT", "APPROVED"].includes(t.status)).length;
  const item = (key, title, ok, detail) => ({ key, title, status: ok ? "OK" : "ATTENTION", detail });
  return {
    job: { id: j.id, number: j.number, status: j.status },
    items: [
      item("billing", "Customer invoices and revenue", !unbilled.length, unbilled.length ? `${unbilled.length} milestone(s) not billed` : `Invoiced ${f.receivables.invoicedMinor / 100}`),
      item("ar", "Customer receipts and receivables", f.receivables.outstandingMinor === 0, f.receivables.outstandingMinor ? `Outstanding ${f.receivables.outstandingMinor / 100}` : "Nothing outstanding"),
      item("ap", "Supplier invoices and payables", f.payables.outstandingMinor === 0, f.payables.outstandingMinor ? `Outstanding ${f.payables.outstandingMinor / 100}` : "Nothing outstanding"),
      item("ious", "Employee IOUs", f.ious.open === 0, f.ious.open ? `${f.ious.open} IOU(s) open, balance ${f.ious.outstandingMinor / 100}` : "All IOUs settled"),
      item("commitments", "Open purchase orders and commitments", f.committedMinor === 0, f.committedMinor ? `Committed ${f.committedMinor / 100}` : "No open commitments"),
      item("labour", "Labour and overhead allocations", openTs === 0, openTs ? `${openTs} timesheet(s) not posted` : "All time posted"),
      item("drafts", "Unposted documents for the job", drafts === 0, drafts ? `${drafts} draft(s)` : "None"),
      item("gl", "Job P&L reconciled to GL", true, "Job figures are read directly from posted GL lines tagged with the job"),
    ],
    financials: { revenueMinor: f.revenueMinor, totalCostMinor: f.totalCostMinor, netProfitMinor: f.netProfitMinor },
  };
}
export async function summary(s, jobId, q) {
  await requireEnabled(s);
  const c = await context(s);
  const j = c.jobs.find((x) => x.id === Number(jobId)) || fail("Job not found", 404);
  const f = await jobFinancials(s, jobId, q, c);
  const ids = familyOf(c, j.id, q.includeSub !== "false");
  return { ...f, cash: cashFlow(c, ids), closure: await closure(s, j, c), subJobs: c.jobs.filter((x) => x.parentId === j.id).map((x) => ({ id: x.id, number: x.number, name: x.name, status: x.status })), budgets: c.budgets.filter((b) => b.jobId === j.id).sort((a, b) => b.versionNo - a.versionNo) };
}

export async function dataset(s, kind, q = {}) {
  if (!(await enabled(s))) return null;
  const c = await context(s);
  const from = q.from || null, to = q.to || null;
  const jobName = (id) => { const j = c.jobs.find((x) => x.id === id); return j ? `${j.number} ${j.name}` : ""; };
  const inRange = (x) => (!from || x >= from) && (!to || x <= to);
  const customers = new Map((await s.all("customers")).map((x) => [x.id, x.name]));
  const suppliers = new Map((await s.all("suppliers")).map((x) => [x.id, x.name]));
  switch (kind) {
    case "jobRegister": return c.jobs.map((j) => ({ number: j.number, name: j.name, category: j.category, parent: jobName(j.parentId), customer: customers.get(j.customerId) || "Internal", status: j.status, startDate: j.startDate, endDate: j.endDate || "", contractValueMinor: j.contractValueMinor, approvedBudgetMinor: j.approvedBudgetMinor || 0, businessUnit: j.businessUnit }));
    case "jobBudget": return c.budgets.flatMap((b) => b.lines.map((l) => ({ job: jobName(b.jobId), version: b.versionNo, status: b.status, category: l.category, period: l.period, amountMinor: l.amountMinor, reason: b.reason, approvedAt: b.approvedAt || "" })));
    case "budgetVsActual": {
      const out = [];
      for (const j of c.jobs.filter((x) => !x.parentId)) { const f = await jobFinancials(s, j.id, { from, to }, c); for (const r of f.categories) out.push({ job: `${j.number} ${j.name}`, ...r }); }
      return out.map(({ kind: k, ...r }) => r);
    }
    case "jobIncome": return c.journals.flatMap(() => []).concat(c.jobs.length ? tagged(c, new Set(c.jobs.map((j) => j.id)), from, to).filter((l) => l.accountType === "INCOME").map((l) => ({ date: l.date, job: jobName(l.jobId), source: l.sourceType, reference: l.memo, account: `${l.accountCode} ${l.accountName}`, revenueMinor: l.creditMinor - l.debitMinor })) : []);
    case "jobExpense": return tagged(c, new Set(c.jobs.map((j) => j.id)), from, to).filter((l) => l.accountType === "EXPENSE").map((l) => ({ date: l.date, job: jobName(l.jobId), category: l.category, source: l.sourceType, reference: l.memo, account: `${l.accountCode} ${l.accountName}`, costMinor: l.debitMinor - l.creditMinor }));
    case "jobCostingLedger": return tagged(c, new Set(c.jobs.map((j) => j.id)), from, to).map((l) => ({ date: l.date, job: jobName(l.jobId), journal: l.journalId, source: l.sourceType, category: l.category || "", account: `${l.accountCode} ${l.accountName}`, description: l.memo, debitMinor: l.debitMinor, creditMinor: l.creditMinor }));
    case "iouOutstanding": return c.ious.filter((x) => iouBalance(x) !== 0).map((x) => { const age = x.disbursedDate ? Math.floor((Date.parse(today()) - Date.parse(x.disbursedDate)) / 86400000) : 0; return { number: x.number, employee: x.employeeName, job: jobName(x.jobId), disbursedDate: x.disbursedDate, ageDays: age, bucket: age <= 14 ? "0–14" : age <= 30 ? "15–30" : age <= 60 ? "31–60" : "60+", disbursedMinor: x.disbursedMinor, settledMinor: x.settledMinor, refundedMinor: x.refundedMinor, balanceMinor: iouBalance(x), status: x.status }; });
    case "iouSettlement": return c.ious.flatMap((x) => (x.settlements || []).flatMap((st) => st.lines.map((l) => ({ iou: x.number, employee: x.employeeName, job: jobName(x.jobId), settledOn: st.date, expenseDate: l.date, category: l.category, description: l.description, receipt: l.reference || "(exception)", exceptionReason: l.exceptionReason, amountMinor: l.amountMinor, taxMinor: l.taxMinor, reversed: !!st.reversed }))));
    case "supplierCost": {
      const m = new Map();
      for (const x of c.documents.filter((x) => x.kind === "AP_BILL" && x.status === "POSTED" && x.jobId && inRange(x.date))) { const k = `${x.jobId}:${x.partyId}`; const r = m.get(k) || { job: jobName(x.jobId), supplier: suppliers.get(x.partyId), bills: 0, costMinor: 0, totalMinor: 0, outstandingMinor: 0 }; r.bills++; r.costMinor += x.netMinor; r.totalMinor += x.totalMinor; r.outstandingMinor += x.outstandingMinor; m.set(k, r); }
      return [...m.values()];
    }
    case "customerBilling": return c.documents.filter((x) => x.kind === "AR_INVOICE" && x.status === "POSTED" && x.jobId && inRange(x.date)).map((x) => ({ job: jobName(x.jobId), invoice: x.number, taxInvoice: x.taxInvoiceNumber || "", date: x.date, customer: customers.get(x.partyId), totalMinor: x.totalMinor, receivedMinor: x.totalMinor - x.outstandingMinor, outstandingMinor: x.outstandingMinor }));
    case "jobCashFlow": return cashFlow(c, new Set(c.jobs.map((j) => j.id))).filter((r) => inRange(r.date)).map((r) => ({ ...r, job: jobName(r.jobId), inMinor: r.direction === "IN" ? r.amountMinor : 0, outMinor: r.direction === "OUT" ? r.amountMinor : 0 })).map(({ jobId, amountMinor, direction, ...r }) => r);
    case "jobProfitability": {
      const out = [];
      for (const j of c.jobs.filter((x) => !x.parentId)) { const f = await jobFinancials(s, j.id, { from, to }, c); out.push({ job: `${j.number} ${j.name}`, category: j.category, customer: customers.get(j.customerId) || "Internal", status: j.status, revenueMinor: f.revenueMinor, directCostMinor: f.directCostMinor, grossProfitMinor: f.grossProfitMinor, overheadMinor: f.overheadMinor, netProfitMinor: f.netProfitMinor, netMarginPct: f.netMarginPct, budgetMinor: f.budgetMinor, eacMinor: f.eacMinor, forecastProfitMinor: f.forecastProfitMinor }); }
      return out.sort((a, b) => b.netProfitMinor - a.netProfitMinor);
    }
    case "jobClosure": { const out = []; for (const j of c.jobs.filter((x) => ["COMPLETED", "FINANCIAL_CLOSURE", "CLOSED"].includes(x.status))) { const cl = await closure(s, j, c); out.push({ job: `${j.number} ${j.name}`, status: j.status, ...Object.fromEntries(cl.items.map((i) => [i.key, i.status === "OK" ? "OK" : i.detail])), finalProfitMinor: j.closure?.finalProfitMinor ?? cl.financials.netProfitMinor }); } return out; }
    case "unallocated": {
      const projectRevenue = (await amap.find(s, "4200"))?.id;
      const watch = new Set([...c.cats.map((x) => x.accountId), ...c.accounts.filter((a) => a.id === projectRevenue || a.requireJob).map((a) => a.id)]);
      return c.journals.filter((j) => inRange(j.entryDate)).flatMap((j) => j.lines.filter((l) => watch.has(l.accountId) && !l.jobId).map((l) => ({ date: j.entryDate, journal: j.id, source: j.sourceType, account: `${c.acct.get(l.accountId)?.code} ${c.acct.get(l.accountId)?.name}`, description: l.description || j.memo, debitMinor: l.debitMinor, creditMinor: l.creditMinor })));
    }
    default: return null;
  }
}
export async function projectDashboard(s, kind, user) {
  await requireEnabled(s);
  const c = await context(s);
  const top = c.jobs.filter((j) => !j.parentId && !["CANCELLED"].includes(j.status));
  const mine = kind === "pm" ? top.filter((j) => j.managerUserId === user.id) : top;
  const rows = [];
  for (const j of mine) { const f = await jobFinancials(s, j.id, {}, c); rows.push({ id: j.id, number: j.number, name: j.name, status: j.status, category: j.category, endDate: j.endDate, revenueMinor: f.revenueMinor, costMinor: f.totalCostMinor, profitMinor: f.netProfitMinor, marginPct: f.netMarginPct, budgetMinor: f.budgetMinor, committedMinor: f.committedMinor, remainingMinor: f.budgetMinor - f.totalCostMinor - f.committedMinor, eacMinor: f.eacMinor, forecastProfitMinor: f.forecastProfitMinor, overrunMinor: f.forecastOverrunMinor, arMinor: f.receivables.outstandingMinor, apMinor: f.payables.outstandingMinor, iouMinor: f.ious.outstandingMinor }); }
  const active = rows.filter((r) => ["APPROVED", "IN_PROGRESS", "ON_HOLD"].includes(r.status));
  const ious = c.ious.filter((x) => iouBalance(x) > 0);
  const days = (await d.controls(s)).iouSettleDays ?? 14;
  const overdue = ious.filter((x) => x.disbursedDate && new Date(Date.parse(x.disbursedDate) + days * 86400000).toISOString().slice(0, 10) < today());
  const pending = { jobs: c.jobs.filter((j) => j.status === "PENDING_APPROVAL").length, budgets: c.budgets.filter((b) => b.status === "SUBMITTED").length, ious: c.ious.filter((x) => x.status === "PENDING_APPROVAL").length, timesheets: c.timesheets.filter((t) => t.status === "DRAFT").length };
  const sum = (arr, k) => arr.reduce((n, r) => n + (r[k] || 0), 0);
  const byCat = new Map();
  for (const r of rows) { const x = byCat.get(r.category || "Uncategorised") || { key: r.category || "Uncategorised", revenueMinor: 0, profitMinor: 0 }; x.revenueMinor += r.revenueMinor; x.profitMinor += r.profitMinor; byCat.set(x.key, x); }
  const nearing = active.filter((r) => r.endDate && r.endDate <= new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10));
  const unallocated = (await dataset(s, "unallocated", {})) || [];
  return {
    kpis: { activeJobs: active.length, revenueMinor: sum(rows, "revenueMinor"), costMinor: sum(rows, "costMinor"), profitMinor: sum(rows, "profitMinor"), committedMinor: sum(rows, "committedMinor"), arMinor: sum(rows, "arMinor"), apMinor: sum(rows, "apMinor"), iouOutstandingMinor: sum(ious, "balanceMinor") || ious.reduce((n, x) => n + iouBalance(x), 0), overdueIous: overdue.length, overruns: rows.filter((r) => r.overrunMinor > 0).length, nearing: nearing.length, unallocated: unallocated.length },
    pending, jobs: rows, overdue: overdue.map((x) => ({ number: x.number, employee: x.employeeName, job: x.jobNumber, balanceMinor: iouBalance(x), disbursedDate: x.disbursedDate })),
    byCategory: [...byCat.values()], best: [...rows].sort((a, b) => b.profitMinor - a.profitMinor).slice(0, 5), worst: [...rows].sort((a, b) => a.profitMinor - b.profitMinor).slice(0, 5),
  };
}
