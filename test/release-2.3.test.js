// KRUXUS 2.3: clean companies, account mapping, role members, modules by the system administrator, branding.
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
async function st(t, path, body, method = body ? "post" : "get") {
  return request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + t).set("Idempotency-Key", randomUUID()).send(body);
}
test("2.3: clean company from scratch", async () => {
  await as(host, "/tenants", { code: "acme", name: "Acme Group", companyName: "Acme Trading (Pvt) Ltd", baseCurrency: "LKR", adminName: "Admin", adminEmail: "a@acme.test", adminPassword: "Acme-admin-2026-xx" });
  const A = await login("a@acme.test", "Acme-admin-2026-xx", "acme");
  await as(A, "/erp/upgrade", { companyId: 1 });
  const X = (await as(A, "/companies", { companyId: 1, name: "X Holdings (Pvt) Ltd", baseCurrency: "LKR" })).id;
  for (const C of [1, X]) {
    const w = await as(A, "/workspace?companyId=" + C);
    assert.equal(w.accounts.length, 0, "no default chart of accounts");
    assert.equal((w.warehouses || []).length, 0, "no default store");
    assert.equal((w.roles || []).length, 0, "no predefined roles");
    assert.equal((w.taxRates || []).length, 0, "no default tax codes");
    assert.ok(Object.values(w.features).every((v) => v === false), "every module off until chosen");
  }
  const C = X;
  // modules: chosen by the system administrator; dependencies follow
  const pos = await as(A, "/features", { companyId: C, enablePos: true });
  assert.ok(pos.enableSales && pos.enableInventory && pos.enablePos);
  assert.ok(pos.also.length >= 2);
  const off = await as(A, "/features", { companyId: C, enableSales: false });
  assert.equal(off.enablePos, false, "POS goes off with Sales");
  await as(A, "/features", { companyId: C, enableSales: true, enablePurchasing: true, enableInventory: true, enableBanking: true });
  // build the chart, then map
  const acc = {};
  for (const [code, name, accountType, normalBalance, cash] of [["A100", "Bank", "ASSET", "DEBIT", true], ["A110", "Trade debtors", "ASSET", "DEBIT"], ["A120", "Stock", "ASSET", "DEBIT"], ["A130", "VAT receivable", "ASSET", "DEBIT"], ["L200", "Trade creditors", "LIABILITY", "CREDIT"], ["L210", "VAT payable", "LIABILITY", "CREDIT"], ["L220", "Goods in transit (GRNI)", "LIABILITY", "CREDIT"], ["E300", "Retained profit", "EQUITY", "CREDIT"], ["E390", "Opening balances", "EQUITY", "CREDIT"], ["I400", "Sales", "INCOME", "CREDIT"], ["X500", "Cost of goods sold", "EXPENSE", "DEBIT"], ["X600", "Overheads", "EXPENSE", "DEBIT"], ["X610", "Stock losses", "EXPENSE", "DEBIT"]])
    acc[code] = (await as(A, "/data/accounts", { companyId: C, code, name, accountType, normalBalance, isCashAccount: !!cash })).id;
  let map = await as(A, `/account-mapping?companyId=${C}`);
  assert.ok(map.every((r) => r.source === "MISSING"));
  const cust1 = await st(A, "/data/customers", { companyId: C, code: "C1", name: "First customer", termsDays: 30 });
  assert.equal(cust1.status, 400);
  assert.match(cust1.body.error.message, /Receivables control/);
  map = await as(A, "/account-mapping", { companyId: C, mappings: [["1100", "A110"], ["2000", "L200"], ["1200", "A120"], ["4000", "I400"], ["5000", "X500"], ["6000", "X600"], ["2100", "L210"], ["1300", "A130"], ["2200", "L220"], ["6100", "X610"], ["3100", "E300"], ["3900", "E390"], ["3000", "E390"]].map(([key, c]) => ({ key, accountId: acc[c] })) });
  assert.equal(map.find((r) => r.key === "1100").accountCode, "A110");
  const cust = await as(A, "/data/customers", { companyId: C, code: "C1", name: "First customer", termsDays: 30 });
  assert.equal(cust.controlAccountId, acc.A110);
  const vat = (await as(A, "/data/taxRates", { companyId: C, code: "VAT18", name: "VAT 18%", rateBasisPoints: 1800, pricingMode: "EXCLUSIVE", taxCategory: "VAT" })).id;
  const store = (await as(A, "/data/warehouses", { companyId: C, code: "HQ", name: "Head office store", storeType: "GENERAL" })).id;
  await as(A, "/data/unitsOfMeasure?companyId=" + C).catch(() => {});
  const item = await as(A, "/data/items", { companyId: C, code: "P1", name: "Product", itemType: "STOCK", unitOfMeasure: "PCS", taxRateId: vat, salesPriceMinor: 10000 });
  assert.equal(item.inventoryAccountId, acc.A120);
  assert.equal(item.cogsAccountId, acc.X500);
  await as(A, "/data/periods", { companyId: C, code: "2026-12", name: "Dec", startDate: "2026-12-01", endDate: "2026-12-31" });
  await as(A, "/workflows/adjustment", { companyId: C, itemId: item.id, warehouseId: store, date: "2026-12-01", quantity: "10", valueMinor: 50000, reason: "Opening", opening: true, offsetAccountId: acc.E390 });
  const inv = await as(A, "/data/documents", { companyId: C, kind: "AR_INVOICE", partyId: cust.id, date: "2026-12-10", dueDate: "2027-01-09", warehouseId: store, lines: [{ itemId: item.id, quantity: "2", unitPriceMinor: 10000, taxRateId: vat }] });
  await as(A, `/actions/documents/${inv.id}/post`, { companyId: C });
  const tb = await as(A, `/erp/statements/trial-balance?companyId=${C}&to=2026-12-31`);
  const codes = JSON.stringify(tb);
  for (const c of ["A110", "I400", "L210", "X500", "A120"]) assert.ok(codes.includes(c), `${c} used by posting`);
  // attachments on the invoice
  const att = await as(A, "/attachments", { companyId: C, entityKind: "documents", entityId: inv.id, fileName: "po.pdf", mimeType: "application/pdf", note: "", dataBase64: Buffer.from("%PDF-1.4 test").toString("base64") });
  assert.ok(att.id);
  // company roles with members give access
  const u = await as(A, "/users", { companyId: C, email: "x@acme.test", fullName: "X User", password: "Acme-user-2026-xx", role: "STAFF", permissions: [] });
  assert.equal(u.accessToThisCompany, false);
  const role = await as(A, "/data/roles", { companyId: C, code: "X_USER", name: "X user", description: "", permissions: [{ moduleCode: "SALES", canRead: true, canWrite: true }, { moduleCode: "INVENTORY", canRead: true }] });
  await as(A, `/access/roles/${role.id}/members`, { companyId: C, userIds: [u.id] });
  const U = await login("x@acme.test", "Acme-user-2026-xx", "acme");
  assert.deepEqual((await as(U, "/companies")).map((c) => c.id), [C]);
  await as(U, "/data/customers", { companyId: C, code: "C2", name: "Second", termsDays: 30 });
  assert.equal((await st(U, "/data/suppliers", { companyId: C, code: "S1", name: "No" })).status, 403);
  // a company administrator (not the system administrator) cannot choose modules
  const adminRole = await as(A, "/data/roles", { companyId: C, code: "X_ADMIN", name: "X admin", description: "", permissions: [{ moduleCode: "CONTROLS", canRead: true, canWrite: true, canApprove: true }] });
  await as(A, `/access/roles/${adminRole.id}/members`, { companyId: C, userIds: [u.id] });
  const U2 = await login("x@acme.test", "Acme-user-2026-xx", "acme");
  assert.equal((await st(U2, "/features", { companyId: C, enableProjects: true })).status, 403);
  // removing the member removes the access
  await as(A, `/access/roles/${role.id}/members`, { companyId: C, userIds: [] });
  await as(A, `/access/roles/${adminRole.id}/members`, { companyId: C, userIds: [] });
  const U3 = await login("x@acme.test", "Acme-user-2026-xx", "acme");
  assert.deepEqual(await as(U3, "/companies"), []);
  // 2.3.1: create a user from the main company who may use ONLY company X
  const only = await as(A, "/users", { companyId: 1, email: "onlyx@acme.test", fullName: "Only X", password: "Acme-user-2026-xx", role: "STAFF", permissions: [], access: [{ companyId: C, roleIds: [role.id] }] });
  assert.equal(only.accessToThisCompany, false);
  assert.deepEqual(only.companies, ["X Holdings (Pvt) Ltd"]);
  const O = await login("onlyx@acme.test", "Acme-user-2026-xx", "acme");
  assert.deepEqual((await as(O, "/companies")).map((c) => c.id), [C]);
  assert.equal((await st(O, "/workspace?companyId=1")).status, 403);
  // a role from another company is refused
  assert.equal((await st(A, "/users", { companyId: 1, email: "bad@acme.test", fullName: "Bad", password: "Acme-user-2026-xx", role: "STAFF", permissions: [], access: [{ companyId: 1, roleIds: [role.id] }] })).status, 404);
  // branding
  assert.equal((await st(A, `/companies/${C}/branding`, { companyId: C, primary: "red" })).status, 400);
  await as(A, `/companies/${C}/branding`, { companyId: C, primary: "#059669", accent: "#10B981", sidebar: "#052E2B", topbar: "#FFFFFF", mode: "light" });
  assert.equal((await as(A, "/companies")).find((c) => c.id === C).branding.primary, "#059669");
  // projects on a clean company need the project cost account mapped first
  assert.equal((await st(A, "/features", { companyId: C, enableProjects: true })).status, 400);
  // the template is still available
  const T = (await as(A, "/companies", { companyId: 1, name: "Template Co", baseCurrency: "LKR", setupMode: "STANDARD" })).id;
  const wt = await as(A, "/workspace?companyId=" + T);
  assert.ok(wt.accounts.length > 20 && wt.roles.length >= 12);
});
