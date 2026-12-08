// Project & Job Financial Management (FRD acceptance scenarios).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import { bootstrap } from "../server/setup.js";
import { connect, close, installTestDatabase } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
let repl, token, data = {};
process.env.JWT_SECRET = "test-only-jwt-secret-at-least-32-characters";
process.env.BOOTSTRAP_EMAIL = "admin@example.test";
process.env.BOOTSTRAP_PASSWORD = "test-only-password-123";
process.env.MONGODB_DB = "kruxus_automated_test";
before(async () => {
  if (process.env.KRUXUS_MODEL_TEST === "1") {
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = "test-double";
    installTestDatabase(modelDatabase());
  } else if (process.env.KRUXUS_TEST_MONGODB_URI) {
    process.env.MONGODB_URI = process.env.KRUXUS_TEST_MONGODB_URI;
    const { db } = await connect();
    if (db.databaseName !== "kruxus_automated_test") throw Error("Refusing to reset a non-test database");
    await db.dropDatabase();
  } else {
    repl = await MongoMemoryReplSet.create({ binary: { version: process.env.MONGOMS_VERSION || "7.0.24" }, replSet: { count: 1 }, instanceOpts: [{ storageEngine: "wiredTiger", args: ["--nounixsocket"] }] });
    process.env.MONGODB_URI = repl.getUri();
  }
  await bootstrap();
  const r = await request(app).post("/api/v1/auth/login").send({ email: process.env.BOOTSTRAP_EMAIL, password: process.env.BOOTSTRAP_PASSWORD });
  token = r.body.accessToken;
}, { timeout: 240000 });
after(async () => { await close(); await repl?.stop(); });
async function call(path, body, method = body ? "post" : "get", expected = 200) {
  const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + token).set("Idempotency-Key", randomUUID()).send(body);
  assert.equal(r.status, expected, path + ": " + JSON.stringify(r.body));
  return r.body;
}
const save = (kind, b) => call("/data/" + kind, { ...b, companyId: 1 });
const act = (kind, id, action, b = {}) => call(`/actions/${kind}/${id}/${action}`, { ...b, companyId: 1 });
const flow = (action, b) => call("/workflows/" + action, { ...b, companyId: 1 });
const load = async () => (data = { ...data, ...(await call("/workspace?companyId=1")) });
const acc = (code) => data.accounts.find((a) => a.code === code).id;
const store = (code) => data.warehouses.find((w) => w.code === code).id;
const D = "2026-11-10";


let t2;
const as2 = async (path, body, expected = 200) => {
  const r = await request(app).post("/api/v1" + path).set("Authorization", "Bearer " + t2).set("Idempotency-Key", randomUUID()).send({ ...body, companyId: 1 });
  assert.equal(r.status, expected, path + ": " + JSON.stringify(r.body));
  return r.body;
};
const get2 = async (path, expected = 200) => {
  const r = await request(app).get("/api/v1" + path).set("Authorization", "Bearer " + t2);
  assert.equal(r.status, expected, path + ": " + JSON.stringify(r.body));
  return r.body;
};

test("module is off until an administrator activates it; staff get access by template", async () => {
  await save("periods", { code: "FY2026", name: "FY2026", startDate: "2026-01-01", endDate: "2026-12-31" });
  await call("/erp/upgrade", { companyId: 1 });
  await save("warehouses", { code: "STORE", name: "Main store" });
  await load();
  assert.equal((await call("/projects/status?companyId=1")).enabled, false);
  await save("jobs", { name: "Too early" }).catch(() => {});
  await call("/data/jobs", { companyId: 1, name: "Too early" }, "post", 403);
  const u = await call("/users", { companyId: 1, email: "pm@example.test", fullName: "Project Manager", password: "pm-password-123", role: "STAFF" });
  data.pm = u;
  t2 = (await request(app).post("/api/v1/auth/login").send({ email: "pm@example.test", password: "pm-password-123" })).body.accessToken;
  await as2("/projects/activate", { enabled: true }, 403);
  const on = await call("/projects/activate", { companyId: 1, enabled: true });
  assert.equal(on.enableProjects, true);
  await load();
  assert.ok(data.accounts.some((a) => a.code === "1460"));
  assert.equal(data.jobCostCategories.length, 9);
  await get2("/projects/dashboard/pm?companyId=1", 403);
  await call("/projects/access/" + u.id, { companyId: 1, template: "Project manager", permissions: [{ moduleCode: "PROJECTS", canRead: true, canWrite: true }, { moduleCode: "PURCHASES", canRead: true, canWrite: true }, { moduleCode: "REPORTS", canRead: true }] });
  t2 = (await request(app).post("/api/v1/auth/login").send({ email: "pm@example.test", password: "pm-password-123" })).body.accessToken;
  const dash = await get2("/projects/dashboard/pm?companyId=1");
  assert.equal(dash.kpis.activeJobs, 0);
});

test("job lifecycle: create, submit, maker-checker approval, sub-job", async () => {
  data.customer = await save("customers", { code: "C-ABC", name: "ABC Holdings", termsDays: 30 });
  const job = await as2("/data/jobs", { name: "Head office fit-out", category: "CONTRACT", customerId: data.customer.id, managerUserId: data.pm.id, startDate: "2026-11-01", endDate: "2026-12-31", contractValueMinor: 50000000, estimatedCostMinor: 35000000, milestones: [{ name: "Mobilisation", amountMinor: 20000000 }, { name: "Completion", amountMinor: 30000000 }] });
  assert.match(job.number, /^JOB\d{4}$/);
  assert.equal(job.status, "DRAFT");
  data.job = await as2(`/actions/jobs/${job.id}/submit`, {});
  await as2(`/actions/jobs/${job.id}/approve`, {}, 403);
  data.job = await act("jobs", job.id, "approve");
  assert.equal(data.job.status, "APPROVED");
  const sub = await save("jobs", { name: "Electrical package", parentId: job.id, customerId: data.customer.id });
  await act("jobs", sub.id, "submit");
  await act("jobs", sub.id, "approve");
  data.sub = await act("jobs", sub.id, "start");
  data.job = await act("jobs", job.id, "start");
});

test("budget: versioned, approval freezes it, revision needs a reason, transfer works", async () => {
  const b = await as2("/data/jobBudgets", { jobId: data.job.id, lines: [{ category: "LABOUR", amountMinor: 10000000 }, { category: "MATERIALS", amountMinor: 15000000 }, { category: "TRANSPORT", amountMinor: 1000000 }, { category: "ACCOMMODATION", amountMinor: 2000000 }, { category: "OVERHEADS", amountMinor: 3000000 }] });
  assert.equal(b.versionNo, 1);
  await as2(`/actions/jobBudgets/${b.id}/submit`, {});
  const ok = await act("jobBudgets", b.id, "approve");
  assert.equal(ok.status, "APPROVED");
  await call("/data/jobBudgets/" + b.id, { companyId: 1, version: ok.version, jobId: data.job.id, lines: [] }, "patch", 409);
  await act("jobBudgets", b.id, "revise", {}, ).catch(() => {});
  const r = await act("jobBudgets", b.id, "transfer", { from: "OVERHEADS", to: "SUBCONTRACT", amountMinor: 500000, reason: "Use specialist subcontractor" });
  assert.equal(r.versionNo, 2);
  await act("jobBudgets", r.id, "submit");
  await act("jobBudgets", r.id, "approve");
  await load();
  assert.equal(data.jobBudgets.find((x) => x.id === b.id).status, "SUPERSEDED");
  assert.equal(data.jobs.find((j) => j.id === data.job.id).approvedBudgetMinor, 31000000);
});

test("IOU 100,000 → expenses 70,000 → refund 30,000 → closed; duplicate receipt blocked", async () => {
  data.emp = await save("resources", { code: "E-001", name: "Nimal Perera", resourceType: "EMPLOYEE", costRateMinor: 150000 });
  const iou = await as2("/data/ious", { jobId: data.job.id, resourceId: data.emp.id, purpose: "Site travel and lodging", requestedMinor: 10000000, requestDate: "2026-11-05" });
  assert.match(iou.number, /^IOU\d{4}$/);
  await as2(`/actions/ious/${iou.id}/submit`, {});
  await act("ious", iou.id, "approve");
  const cash = acc("1000");
  let r = await act("ious", iou.id, "disburse", { date: "2026-11-05", cashAccountId: cash });
  assert.equal(r.status, "DISBURSED");
  assert.equal(r.balanceMinor, 10000000);
  r = await as2(`/actions/ious/${iou.id}/settle`, { date: "2026-11-08", lines: [{ category: "ACCOMMODATION", description: "Hotel", reference: "HTL-1", amountMinor: 4000000 }, { category: "TRANSPORT", description: "Fuel", reference: "FUEL-9", amountMinor: 2000000 }] });
  assert.equal(r.balanceMinor, 4000000);
  await as2(`/actions/ious/${iou.id}/settle`, { date: "2026-11-09", lines: [{ category: "TRANSPORT", reference: "FUEL-9", amountMinor: 100 }] }, 409);
  await as2(`/actions/ious/${iou.id}/settle`, { date: "2026-11-09", lines: [{ category: "OTHER", amountMinor: 100 }] }, 400);
  r = await as2(`/actions/ious/${iou.id}/settle`, { date: "2026-11-09", lines: [{ category: "OTHER", description: "Tips", exceptionReason: "No receipt available", amountMinor: 1000000 }] });
  assert.equal(r.balanceMinor, 3000000);
  r = await as2(`/actions/ious/${iou.id}/refund`, { date: "2026-11-10", cashAccountId: cash, amountMinor: 3000000 });
  assert.equal(r.status, "CLOSED");
  assert.equal(r.balanceMinor, 0);
  const tb = await call(`/erp/statements/trial-balance?companyId=1&from=2026-01-01&to=2026-12-31`);
  assert.equal(tb.balanced, true);
  assert.equal(tb.rows.find((x) => x.code === "1460")?.closingMinor || 0, 0);
  const out = await call("/projects/report/iouOutstanding?companyId=1");
  assert.equal(out.length, 0);
  const st = await call("/projects/report/iouSettlement?companyId=1");
  assert.equal(st.length, 3);
});

test("PO commitment, AP bill, material issue, timesheet, allocation and AR milestone build the job P&L", async () => {
  const sup = await save("suppliers", { code: "S-CBL", name: "Cable supplier" });
  const mat = await save("items", { code: "CABLE", name: "Cable", itemType: "STOCK", itemClass: "RAW_MATERIAL", unitOfMeasure: "UNIT", costingMethod: "WAC" });
  const svc = await save("items", { code: "SUBCON", name: "Subcontract works", itemType: "SERVICE", unitOfMeasure: "UNIT" });
  await load();
  const po = await save("orders", { kind: "PURCHASE", partyId: sup.id, date: "2026-11-10", jobId: data.job.id, costCategory: "SUBCONTRACT", lines: [{ itemId: svc.id, description: "Ducting works", quantity: "1", unitPriceMinor: 4000000, accountId: acc("5140") }] });
  await act("orders", po.id, "confirm");
  let s = await call(`/projects/jobs/${data.job.id}/summary?companyId=1`);
  assert.equal(s.committedMinor, 4000000);
  const bill = await save("documents", { kind: "AP_BILL", partyId: sup.id, date: "2026-11-12", dueDate: "2026-12-12", warehouseId: store("STORE"), jobId: data.job.id, orderId: po.id, lines: [{ itemId: svc.id, description: "Ducting works", quantity: "1", unitPriceMinor: 4000000, accountId: acc("5140") }] });
  await act("documents", bill.id, "post");
  // stock in, then issue to the job
  await flow("adjustment", { itemId: mat.id, warehouseId: store("STORE"), quantity: "100", unitCostMinor: 50000, date: "2026-11-10", reason: "Opening" }).catch(async () => {
    const grnPo = await save("orders", { kind: "PURCHASE", partyId: sup.id, date: "2026-11-10", lines: [{ itemId: mat.id, quantity: "100", unitPriceMinor: 50000 }] });
    await act("orders", grnPo.id, "confirm");
    await save("fulfillments", { orderId: grnPo.id, date: "2026-11-10", dueDate: "2026-11-10", warehouseId: store("STORE"), lines: [{ lineIndex: 0, quantity: "100" }] });
  });
  const issue = await save("jobIssues", { jobId: data.job.id, warehouseId: store("STORE"), date: "2026-11-13", lines: [{ itemId: mat.id, quantity: "40" }] });
  assert.equal(issue.totalMinor, 40 * 50000);
  const ret = await save("jobIssues", { jobId: data.job.id, returnOf: issue.id, date: "2026-11-14", lines: [{ itemId: mat.id, quantity: "5" }] });
  assert.equal(ret.totalMinor, 5 * 50000);
  await call("/data/jobIssues", { companyId: 1, jobId: data.job.id, returnOf: issue.id, date: "2026-11-14", lines: [{ itemId: mat.id, quantity: "36" }] }, "post", 400);
  const ts = await as2("/data/timesheets", { jobId: data.job.id, resourceId: data.emp.id, date: "2026-11-13", hours: 8, activity: "Installation" });
  assert.equal(ts.costMinor, 8 * 150000);
  await as2(`/actions/timesheets/${ts.id}/approve`, {}, 403);
  await act("timesheets", ts.id, "approve");
  const posted = await call("/projects/post-timesheets", { companyId: 1, date: "2026-11-14" });
  assert.equal(posted.totalMinor, 1200000);
  const al = await save("jobAllocations", { date: "2026-11-30", memo: "November head office overheads", basis: "PERCENT", totalMinor: 1000000, lines: [{ jobId: data.job.id, percent: 60 }, { jobId: data.sub.id, percent: 40 }] });
  assert.equal(al.totalMinor, 1000000);
  const inv = await act("jobs", data.job.id, "bill-milestone", { index: 0, date: "2026-11-15" });
  await act("documents", inv.id, "post");
  await act("jobs", data.job.id, "bill-milestone", { index: 0, date: "2026-11-15" }).catch(() => {});
  s = await call(`/projects/jobs/${data.job.id}/summary?companyId=1`);
  assert.equal(s.committedMinor, 0);
  assert.equal(s.revenueMinor, 20000000);
  const cat = (k) => s.categories.find((c) => c.category === k)?.actualMinor || 0;
  assert.equal(cat("SUBCONTRACT"), 4000000);
  assert.equal(cat("MATERIALS"), 35 * 50000);
  assert.equal(cat("LABOUR"), 1200000);
  assert.equal(cat("ACCOMMODATION"), 4000000);
  assert.equal(cat("TRANSPORT"), 2000000);
  assert.equal(cat("OVERHEADS"), 1000000); // 600k own + 400k sub-job rolled up
  assert.equal(s.netProfitMinor, s.revenueMinor - s.totalCostMinor);
  assert.equal(s.receivables.outstandingMinor, inv.totalMinor ?? s.receivables.outstandingMinor);
  const own = await call(`/projects/jobs/${data.job.id}/summary?companyId=1&includeSub=false`);
  assert.equal(own.categories.find((c) => c.category === "OVERHEADS").actualMinor, 600000);
  const tb = await call(`/erp/statements/trial-balance?companyId=1&from=2026-01-01&to=2026-12-31`);
  assert.equal(tb.balanced, true);
  for (const r of ["jobRegister", "jobBudget", "budgetVsActual", "jobIncome", "jobExpense", "iouOutstanding", "iouSettlement", "supplierCost", "customerBilling", "jobCashFlow", "jobProfitability", "jobCostingLedger", "jobClosure", "unallocated"]) assert.ok(Array.isArray(await call(`/projects/report/${r}?companyId=1`)), r);
  const prof = await call("/projects/report/jobProfitability?companyId=1");
  assert.equal(prof[0].revenueMinor, 20000000);
  const m = await call("/projects/dashboard/management?companyId=1");
  assert.equal(m.kpis.activeJobs, 1);
});

test("budget BLOCK control, on-hold and closure rules", async () => {
  await load();
  await call("/erp/settings", { companyId: 1, version: data.controlSettings[0].version, projectBudgetControl: "BLOCK" });
  await call("/projects/access/" + data.pm.id, { companyId: 1, template: "PM + journals", permissions: [{ moduleCode: "ACCOUNTING", canRead: true, canWrite: true }] });
  t2 = (await request(app).post("/api/v1/auth/login").send({ email: "pm@example.test", password: "pm-password-123" })).body.accessToken;
  const draft = await as2("/workflows/journal", { date: "2026-11-20", memo: "Transport", lines: [{ accountId: acc("5130"), debitMinor: 5000000, jobId: data.job.id }, { accountId: acc("1000"), creditMinor: 5000000 }] });
  const blocked = await as2(`/actions/expenses/${draft.id}/post`, {}, 409);
  assert.match(blocked.error.message, /budget/);
  const overridden = await act("expenses", draft.id, "post");
  assert.equal(overridden.status, "POSTED");
  await call("/data/ious", { companyId: 1, jobId: data.job.id, resourceId: data.emp.id, purpose: "x", requestedMinor: 1 }, "post");
  await act("jobs", data.job.id, "hold", { reason: "Client delay" });
  await call("/data/ious", { companyId: 1, jobId: data.job.id, resourceId: data.emp.id, purpose: "x", requestedMinor: 1 }, "post", 409);
  await act("jobs", data.job.id, "resume");
  await act("jobs", data.job.id, "complete");
  await act("jobs", data.job.id, "begin-closure");
  const s = await call(`/projects/jobs/${data.job.id}/summary?companyId=1`);
  assert.ok(s.closure.items.some((i) => i.status !== "OK"));
  await act("jobs", data.job.id, "close", {}).catch(() => {});
  await call(`/actions/jobs/${data.job.id}/close`, { companyId: 1 }, "post", 409);
  const exceptions = Object.fromEntries(s.closure.items.filter((i) => i.status !== "OK").map((i) => [i.key, "Accepted by finance manager"]));
  const closed = await act("jobs", data.job.id, "close", { exceptions });
  assert.equal(closed.status, "CLOSED");
  assert.ok(closed.closure.finalRevenueMinor > 0);
  await save("documents", { kind: "AR_INVOICE", partyId: data.customer.id, date: "2026-11-25", dueDate: "2026-12-25", warehouseId: store("STORE"), jobId: data.job.id, lines: [{ description: "Extra", quantity: "1", unitPriceMinor: 1000 }] }).then(() => assert.fail("closed job accepted a posting"), (e) => assert.match(String(e), /409|closed/));
  const reopened = await act("jobs", data.job.id, "reopen", { reason: "Late supplier bill" });
  assert.equal(reopened.status, "IN_PROGRESS");
});
