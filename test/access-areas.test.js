// Company-wise and user-wise area restrictions.
// POS tenders and returns, inclusive VAT, high-value controls, WHT cheque.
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
let host;
before(async () => { await bootstrap(); host = await login("admin@example.test", "test-only-password-123"); });
after(async () => { await close(); });
async function login(email, password, tenant) {
  const r = await request(app).post("/api/v1/auth/login").send({ email, password, tenant });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.accessToken;
}
async function as(t, path, body, method = body ? "post" : "get", expected = 200) {
  const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + t).set("Idempotency-Key", randomUUID()).send(body);
  assert.equal(r.status, expected, `${method} ${path}: ${JSON.stringify(r.body)}`);
  return r.body;
}
const rs = (n) => Math.round(n * 100);
const out = {};
const R = {};
async function st(t, path, body, method = body ? "post" : "get") {
  const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + t).set("Idempotency-Key", randomUUID()).send(body);
  return r;
}
test("audit: Projects on in one company, off in another; users limited by company and role", async () => {
  await as(host, "/tenants", { setupMode: "STANDARD", code: "grp", name: "Group", companyName: "Lakrasa Projects (Pvt) Ltd", baseCurrency: "LKR", adminName: "Admin", adminEmail: "a@grp.test", adminPassword: "Grp-admin-2026-xx" });
  const A = await login("a@grp.test", "Grp-admin-2026-xx", "grp");
  await as(A, "/erp/upgrade", { companyId: 1 });
  const P = 1;
  const B = (await as(A, "/companies", { setupMode: "STANDARD", companyId: 1, name: "ByteFix Retail (Pvt) Ltd", baseCurrency: "LKR" })).id;
  for (const c of [P, B]) await as(A, "/data/periods", { companyId: c, code: "2026-12", name: "Dec", startDate: "2026-12-01", endDate: "2026-12-31" });
  // switch areas per company
  await as(A, "/features", { companyId: P, enableProjects: true, enablePos: false });
  await as(A, "/features", { companyId: B, enableProjects: false, enablePos: true });
  let wP = await as(A, "/workspace?companyId=" + P), wB = await as(A, "/workspace?companyId=" + B);
  R.projectsSetUpByFeatureSwitch = { accounts1460: wP.accounts.some((a) => a.code === "1460"), costCategories: (wP.jobCostCategories || []).length };
  R.statusP = (await as(A, `/projects/status?companyId=${P}`)).enabled;
  R.statusB = (await as(A, `/projects/status?companyId=${B}`)).enabled;
  R.adminJobInB = (await st(A, "/data/jobs", { companyId: B, name: "Should fail" })).status;
  R.adminPosInP = (await st(A, "/data/posSessions", { companyId: P, register: "R1", date: "2026-12-10", warehouseId: 1, cashAccountId: 1, openingMinor: 0 })).status;
  // users
  const role = (w, c) => w.roles.find((r) => r.code === c).id;
  const mk = async (email, c, codes, w) => { const u = await as(A, "/users", { companyId: c, email, fullName: email, password: "Grp-user-2026-xxx", role: "STAFF", permissions: [], roleIds: codes.map((x) => role(w, x)) }); return u; };
  const pm = await mk("pm@grp.test", P, ["PROJECT_MANAGER"], wP);
  await as(A, `/access/users/${pm.id}`, { companyId: B, roleIds: [role(wB, "ACCOUNTANT")] });
  const sk = await mk("sk@grp.test", B, ["STORE_KEEPER"], wB);
  const PM = await login("pm@grp.test", "Grp-user-2026-xxx", "grp"), SK = await login("sk@grp.test", "Grp-user-2026-xxx", "grp");
  R.pmCompanies = (await as(PM, "/companies")).map((c) => c.name);
  R.skCompanies = (await as(SK, "/companies")).map((c) => c.name);
  R.pmJobInP = (await st(PM, "/data/jobs", { companyId: P, name: "Fit-out", category: "CONTRACT", startDate: "2026-12-01", endDate: "2026-12-31" })).status;
  R.pmJobInB = (await st(PM, "/data/jobs", { companyId: B, name: "No" })).status;
  R.skWorkspaceP = (await st(SK, `/workspace?companyId=${P}`)).status;
  // store keeper must not read supplier bills / payments / customer invoices
  const sup = await as(A, "/data/suppliers", { companyId: B, code: "S1", name: "Supp", termsDays: 30 });
  const exp6 = wB.accounts.find((a) => a.code === "6500" || a.accountType === "EXPENSE");
  const bill = await as(A, "/data/documents", { companyId: B, kind: "AP_BILL", partyId: sup.id, date: "2026-12-05", dueDate: "2026-12-30", externalRef: "SECRET-BILL", warehouseId: wB.warehouses[0].id, lines: [{ description: "Rent", accountId: exp6.id, quantity: "1", unitPriceMinor: 10000000 }] });
  const skW = await as(SK, `/workspace?companyId=${B}`);
  R.skSeesBills = (skW.documents || []).some((d) => d.id === bill.id);
  R.skSeesSettlements = (skW.settlements || []).length;
  R.skDataDocuments = (await st(SK, `/data/documents?companyId=${B}`)).body?.length;
  R.skSearchBill = JSON.stringify((await st(SK, `/search?companyId=${B}&q=SECRET`)).body).includes("SECRET");
  R.skReports = (await st(SK, `/reports/datasets/vatSummary?companyId=${B}`)).status;
  R.skDashboard = (await st(SK, `/erp/dashboard/cockpit?companyId=${B}`)).status;
  R.pmProjectsInB = (await st(PM, `/projects/dashboard/pm?companyId=${B}`)).status;
  R.pmWorkspaceBJobs = (await as(PM, `/workspace?companyId=${B}`)).jobs?.length ?? "absent";
  // switch Projects off in P after use: data hidden, writes refused
  await as(A, "/features", { companyId: P, enableProjects: false });
  R.pmJobAfterOff = (await st(PM, "/data/jobs", { companyId: P, name: "After off" })).status;
  R.pmWorkspaceJobsAfterOff = (await as(PM, `/workspace?companyId=${P}`)).jobs?.length ?? "absent";
  R.pmProjectReportAfterOff = (await st(PM, `/projects/dashboard/pm?companyId=${P}`)).status;
  // store keeper can still see the PO to receive it, and run stock reports
  const item = await as(A, "/data/items", { companyId: B, code: "MS", name: "Mouse", itemType: "STOCK", unitOfMeasure: "PCS", salesPriceMinor: 395000 });
  const po = await as(A, "/data/orders", { companyId: B, kind: "PURCHASE", partyId: sup.id, date: "2026-12-05", warehouseId: wB.warehouses[0].id, lines: [{ itemId: item.id, quantity: "10", unitPriceMinor: 265000 }] });
  await as(A, `/actions/orders/${po.id}/confirm`, { companyId: B });
  R.skSeesPO = (await as(SK, `/workspace?companyId=${B}`)).orders.some((o) => o.id === po.id);
  R.skGrn = (await st(SK, "/data/fulfillments", { companyId: B, orderId: po.id, date: "2026-12-06", dueDate: "2026-12-06", warehouseId: wB.warehouses[0].id, lines: [{ lineIndex: 0, quantity: "10" }] })).status;
  R.skStockReport = (await st(SK, `/reports/datasets/stockByStore?companyId=${B}`)).status;
  R.skInventoryValuation = (await st(SK, `/reports/datasets/inventoryValuation?companyId=${B}`)).status;
  R.skTrialBalance = (await st(SK, `/erp/statements/trial-balance?companyId=${B}`)).status;
  R.pmAccountantVatInB = (await st(PM, `/reports/datasets/vatSummary?companyId=${B}`)).status;
  // licence: projects not licensed -> cannot be switched on by either route
  await as(host, "/tenants/grp/licence", { licensedFeatures: ["enableInventory", "enablePos", "enableBatches"], maxCompanies: 5, maxUsers: 10 });
  R.licFeature = (await st(A, "/features", { companyId: P, enableProjects: true })).status;
  R.licActivate = (await st(A, "/projects/activate", { companyId: P, enabled: true })).status;
  console.log("AUDIT " + JSON.stringify(R));
  assert.deepEqual(R, {
    projectsSetUpByFeatureSwitch: { accounts1460: true, costCategories: 9 }, statusP: true, statusB: false, adminJobInB: 403, adminPosInP: 403,
    pmCompanies: ["Lakrasa Projects (Pvt) Ltd", "ByteFix Retail (Pvt) Ltd"], skCompanies: ["ByteFix Retail (Pvt) Ltd"],
    pmJobInP: 200, pmJobInB: 403, skWorkspaceP: 403, skSeesBills: false, skSeesSettlements: 0, skDataDocuments: 0, skSearchBill: false,
    skReports: 403, skDashboard: 403, pmProjectsInB: 403, pmWorkspaceBJobs: "absent", pmJobAfterOff: 403, pmWorkspaceJobsAfterOff: "absent",
    pmProjectReportAfterOff: 403, licFeature: 403, licActivate: 403,
    skSeesPO: true, skGrn: 200, skStockReport: 200, skInventoryValuation: 200, skTrialBalance: 403, pmAccountantVatInB: 200,
  });
});
