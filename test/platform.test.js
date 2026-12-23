// 2.0 platform: tenants with their own database, roles and company access,
// feature switches, approval maps (multistage, ALL, delegation, rejection),
// automation, opening balances and the implementation checklist.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import { bootstrap } from "../server/setup.js";
import { close, installTestDatabase } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
process.env.JWT_SECRET = "test-only-jwt-secret-at-least-32-characters";
process.env.BOOTSTRAP_EMAIL = "admin@example.test";
process.env.BOOTSTRAP_PASSWORD = "test-only-password-123";
process.env.MONGODB_DB = "kruxus_automated_test";
process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "test-double";
installTestDatabase(modelDatabase());
let admin;
before(async () => { await bootstrap(); admin = await login("admin@example.test", "test-only-password-123"); });
after(async () => { await close(); });
async function login(email, password, tenant) {
  const r = await request(app).post("/api/v1/auth/login").send({ email, password, tenant });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.accessToken;
}
const C = 1;
async function as(token, path, body, method = body ? "post" : "get", expected = 200) {
  const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + token).set("Idempotency-Key", randomUUID()).send(body);
  assert.equal(r.status, expected, `${method} ${path}: ${JSON.stringify(r.body)}`);
  return r.body;
}
const ws = async (t = admin) => as(t, "/workspace?companyId=" + C);
async function user(email, name) {
  return as(admin, "/users", { companyId: C, email, fullName: name, password: "a-strong-password-1", role: "STAFF", permissions: [] });
}

test("tenants get their own database, users and companies", async () => {
  const t = await as(admin, "/tenants", { setupMode: "STANDARD", code: "acme", name: "Acme Holdings", adminEmail: "boss@acme.test", adminPassword: "acme-password-123", companyName: "Acme Trading", baseCurrency: "USD" });
  assert.equal(t.code, "acme");
  const acme = await login("boss@acme.test", "acme-password-123", "acme");
  const w = await as(acme, "/workspace?companyId=1");
  assert.equal(w.companies?.[0]?.name || (await as(acme, "/companies?companyId=1"))[0]?.name, "Acme Trading");
  // the main tenant's admin does not exist in acme, and acme's admin cannot sign in to main
  const r = await request(app).post("/api/v1/auth/login").send({ email: "boss@acme.test", password: "acme-password-123" });
  assert.equal(r.status, 401);
  await as(acme, "/tenants", undefined, "get", 403);
  const list = await as(admin, "/tenants");
  assert.ok(list.some((x) => x.code === "acme" && x.companies === 1));
  await as(admin, "/tenants/acme/status", { status: "SUSPENDED" });
  const blocked = await request(app).post("/api/v1/auth/login").send({ email: "boss@acme.test", password: "acme-password-123", tenant: "acme" });
  assert.equal(blocked.status, 403);
  await as(admin, "/tenants/acme/status", { status: "ACTIVE" });
});

test("roles, company access, features, approval maps, automation, opening balances", async () => {
  await as(admin, "/erp/upgrade", { companyId: C });
  let data = await ws();
  const role = (code) => data.roles.find((r) => r.code === code);
  assert.ok(role("AP_CLERK") && role("FINANCE_MANAGER") && role("PURCHASING_MANAGER"));
  for (const p of ["2026-04", "2026-05"]) await as(admin, "/data/periods", { companyId: C, code: p, name: p, startDate: `${p}-01`, endDate: `${p}-${p.endsWith("04") ? 30 : 31}` });

  // Users: a clerk who prepares, two managers who approve, a delegate.
  const clerk = await user("clerk@example.test", "AP Clerk");
  const pm = await user("pm@example.test", "Purchasing Manager");
  const fm = await user("fm@example.test", "Finance Manager");
  const deputy = await user("deputy@example.test", "Deputy");
  await as(admin, `/access/users/${clerk.id}`, { companyId: C, roleIds: [role("AP_CLERK").id, role("PURCHASING_OFFICER").id, role("STORE_KEEPER").id] });
  await as(admin, `/access/users/${pm.id}`, { companyId: C, roleIds: [role("PURCHASING_MANAGER").id] });
  await as(admin, `/access/users/${fm.id}`, { companyId: C, roleIds: [role("FINANCE_MANAGER").id] });
  await as(admin, `/access/users/${deputy.id}`, { companyId: C, roleIds: [role("AUDITOR").id] });
  const tClerk = await login("clerk@example.test", "a-strong-password-1");
  const tPm = await login("pm@example.test", "a-strong-password-1");
  const tFm = await login("fm@example.test", "a-strong-password-1");
  const tDeputy = await login("deputy@example.test", "a-strong-password-1");
  const me = await as(tClerk, "/auth/me");
  assert.ok(me.permissions.some((p) => p.moduleCode === "PURCHASES" && p.canWrite), "role gives AP clerk purchases write");
  assert.ok(!me.permissions.some((p) => p.moduleCode === "ACCOUNTING" && p.canWrite));
  await as(tDeputy, "/data/suppliers", { companyId: C, code: "S-NO", name: "Not allowed" }, "post", 403);
  const matrix = await as(admin, "/access?companyId=" + C);
  assert.deepEqual(matrix.users.find((u) => u.id === clerk.id).roles.sort(), ["AP clerk", "Purchasing officer", "Store keeper"]);

  // Feature switch: fixed assets off blocks the module.
  await as(admin, "/features", { companyId: C, enableFixedAssets: false });
  await as(admin, `/fa/report?companyId=${C}&kind=register`, undefined, "get", 403);
  await as(admin, "/features", { companyId: C, enableFixedAssets: true });

  // Approval map for purchase orders: up to 100,000 the purchasing manager;
  // above 100,000 the purchasing manager THEN the finance manager.
  await as(admin, "/data/approvalMaps", { companyId: C, code: "PO", name: "Purchase order approval", documentType: "PURCHASE_ORDER", steps: [{ name: "Purchasing manager", roleId: role("PURCHASING_MANAGER").id, mode: "ANY" }, { name: "Finance manager above 100k", roleId: role("FINANCE_MANAGER").id, mode: "ANY", minAmountMinor: 10000000 }] });
  // Bills: parallel maps — the finance manager AND (separately) the purchasing manager must approve.
  await as(admin, "/data/approvalMaps", { companyId: C, code: "BILL-FIN", name: "Bill finance check", documentType: "AP_BILL", steps: [{ name: "Finance", approverIds: [fm.id], mode: "ANY" }] });
  await as(admin, "/data/approvalMaps", { companyId: C, code: "BILL-OPS", name: "Bill receipt check", documentType: "AP_BILL", steps: [{ name: "Purchasing", approverIds: [pm.id], mode: "ANY" }] });
  data = await ws();
  const sup = await as(tClerk, "/data/suppliers", { companyId: C, code: "S-1", name: "Steel Co" });
  const item = await as(admin, "/data/items", { companyId: C, code: "SVC", name: "Maintenance", itemType: "SERVICE", itemClass: "SERVICE" });
  const po = await as(tClerk, "/data/orders", { companyId: C, kind: "PURCHASE", partyId: sup.id, date: "2026-04-10", warehouseId: data.warehouses[0].id, lines: [{ itemId: item.id, quantity: "1", unitPriceMinor: 15000000 }] });
  await as(tClerk, `/actions/orders/${po.id}/confirm`, { companyId: C }, "post", 409); // approval required
  const req1 = await as(tClerk, "/workflows/approval", { companyId: C, entityType: "ORDER", entityId: po.id });
  assert.equal(req1.mode, "MAP");
  assert.equal(req1.chains[0].steps.length, 2, "above 100k: two stages");
  await as(tFm, `/actions/approvals/${req1.id}/decide`, { companyId: C, decision: "APPROVE" }, "post", 403); // not yet his stage
  const box = await as(tPm, "/approvals/inbox?companyId=" + C);
  assert.ok(box.find((x) => x.id === req1.id && x.mine));
  await as(tPm, `/actions/approvals/${req1.id}/decide`, { companyId: C, decision: "APPROVE" });
  // finance manager is away: delegates to the deputy
  await as(tFm, "/approvals/delegations", { companyId: C, toUserId: deputy.id, startDate: "2026-01-01", endDate: "2099-12-31", reason: "Leave" });
  const done = await as(tDeputy, `/actions/approvals/${req1.id}/decide`, { companyId: C, decision: "APPROVE" });
  assert.equal(done.status, "APPROVED");
  assert.equal(done.chains[0].steps[1].approvedBy[0].onBehalfOf, fm.id);
  await as(tClerk, `/actions/orders/${po.id}/confirm`, { companyId: C });
  const notes = await as(tClerk, "/notifications?companyId=" + C);
  assert.ok(notes.some((n) => /Approved/.test(n.title)));

  // Small PO: only stage one applies.
  const po2 = await as(tClerk, "/data/orders", { companyId: C, kind: "PURCHASE", partyId: sup.id, date: "2026-04-10", warehouseId: data.warehouses[0].id, lines: [{ itemId: item.id, quantity: "1", unitPriceMinor: 500000 }] });
  const req2 = await as(tClerk, "/workflows/approval", { companyId: C, entityType: "ORDER", entityId: po2.id });
  assert.equal(req2.chains[0].steps.length, 1);
  const rej = await as(tPm, `/actions/approvals/${req2.id}/decide`, { companyId: C, decision: "REJECT", reason: "Wrong supplier" });
  assert.equal(rej.status, "REJECTED");

  // Bill: two parallel maps, both must approve; the preparer cannot approve.
  const bill = await as(tClerk, "/data/documents", { companyId: C, kind: "AP_BILL", partyId: sup.id, date: "2026-04-12", dueDate: "2026-05-12", warehouseId: data.warehouses[0].id, lines: [{ itemId: item.id, quantity: "1", unitPriceMinor: 200000 }] });
  const breq = await as(tClerk, "/workflows/approval", { companyId: C, entityType: "DOCUMENT", entityId: bill.id });
  assert.equal(breq.chains.length, 2);
  await as(tClerk, `/actions/approvals/${breq.id}/decide`, { companyId: C, decision: "APPROVE" }, "post", 403);
  const half = await as(tPm, `/actions/approvals/${breq.id}/decide`, { companyId: C, decision: "APPROVE" });
  assert.equal(half.status, "PENDING");
  await as(admin, `/actions/documents/${bill.id}/post`, { companyId: C }, "post", 409);
  await as(tDeputy, `/actions/approvals/${breq.id}/decide`, { companyId: C, decision: "APPROVE" });
  await as(admin, `/actions/documents/${bill.id}/post`, { companyId: C });

  // Opening balances: GL without control accounts, AR open items, stock; 3900 ends at zero.
  data = await ws();
  const acc = (code) => data.accounts.find((a) => a.code === code);
  const cust = await as(admin, "/data/customers", { companyId: C, code: "C-OPEN", name: "Old customer" });
  const stockItem = await as(admin, "/data/items", { companyId: C, code: "STK", name: "Stock item", itemType: "STOCK", itemClass: "TRADING", unitOfMeasure: "UNIT" });
  const blocked = await as(admin, "/import/masters", { companyId: C, kind: "glOpening", preview: true, records: [{ date: "2026-04-01", accountCode: "1100", debit: "100" }] });
  assert.equal(blocked.errors, 1);
  const gl = await as(admin, "/import/masters", { companyId: C, kind: "glOpening", preview: false, records: [
    { date: "2026-04-01", accountCode: "1000", debit: "500000" },
    { date: "2026-04-01", accountCode: "3000", credit: "650000" },
  ] });
  assert.equal(gl.committed, true, JSON.stringify(gl.results));
  const ar = await as(admin, "/import/masters", { companyId: C, kind: "arOpening", preview: false, records: [{ openingDate: "2026-04-01", customerCode: "C-OPEN", reference: "INV-OLD-1", date: "2026-03-20", dueDate: "2026-04-19", amount: "100000" }] });
  assert.equal(ar.committed, true, JSON.stringify(ar.results));
  const st = await as(admin, "/import/masters", { companyId: C, kind: "stockOpening", preview: false, records: [{ date: "2026-04-01", itemCode: "STK", warehouseCode: data.warehouses[0].code, quantity: "10", value: "50000" }] });
  assert.equal(st.committed, true, JSON.stringify(st.results));
  data = await ws();
  const bal = (code) => data.journals.flatMap((j) => j.lines).filter((l) => l.accountId === acc(code).id).reduce((n, l) => n + (l.debitMinor || 0) - (l.creditMinor || 0), 0);
  assert.equal(bal("3900"), 0, "opening clearing is zero");
  const inv = data.documents.find((x) => x.isOpeningBalance);
  assert.equal(inv.outstandingMinor, 10000000);
  assert.equal(inv.partyId, cust.id);

  // Automation: overdue alert, run now.
  const sch = await as(admin, "/data/automationSchedules", { companyId: C, action: "OVERDUE_ALERTS", frequency: "DAILY", hour: 7 });
  assert.ok(sch.nextRunAt);
  const run = await as(admin, `/automation/${sch.id}/run`, { companyId: C });
  assert.equal(run.status, "OK", JSON.stringify(run));
  const runs = await as(admin, "/automation/runs?companyId=" + C);
  assert.equal(runs[0].status, "OK");

  const list = await as(admin, "/implementation/checklist?companyId=" + C);
  assert.ok(list.total >= 12);
  assert.ok(list.steps.find((x) => /Opening balances imported/.test(x.title)).done);
});
