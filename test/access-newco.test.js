// Access to a newly created company.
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
test("2.2.1: a new user gets access to a new company with roles", async () => {
  const A = host;
  const co = await as(A, "/companies", { setupMode: "STANDARD", companyId: 1, name: "New Co (Pvt) Ltd", baseCurrency: "LKR" });
  const C = co.id;
  // roles exist at once, before anyone opens the company
  const acc0 = await as(A, `/access?companyId=${C}`);
  assert.ok(acc0.roles.length >= 12, "predefined roles seeded on company creation");
  // creating a user while company 1 is open gives no silent access to company 1
  const u = await as(A, "/users", { companyId: 1, email: "new@co.test", fullName: "New Person", password: "Newco-user-2026-x", role: "STAFF", permissions: [] });
  assert.equal(u.accessToThisCompany, false);
  assert.ok((await as(A, "/users?companyId=1")).some((x) => x.email === "new@co.test"), "listed even without access");
  // access without a role is refused with a clear message
  await as(A, `/access/users/${u.id}`, { companyId: C, access: true, roleIds: [] }, "post", 400);
  const accountant = acc0.roles.find((r) => r.code === "ACCOUNTANT").id;
  await as(A, `/access/users/${u.id}`, { companyId: C, access: true, roleIds: [accountant] });
  const t = await login("new@co.test", "Newco-user-2026-x");
  const cos = await as(t, "/companies");
  assert.deepEqual(cos.map((c) => c.id), [C], "only the company given");
  assert.ok(cos[0].myRoleCount > 0);
  await as(t, `/workspace?companyId=${C}`);
  await as(t, "/workspace?companyId=1", undefined, "get", 403);
  // a user created with roles gets access to the open company straight away
  const v = await as(A, "/users", { companyId: C, email: "two@co.test", fullName: "Second", password: "Newco-user-2026-x", role: "STAFF", permissions: [], roleIds: [accountant] });
  assert.equal(v.accessToThisCompany, true);
  const t2 = await login("two@co.test", "Newco-user-2026-x");
  assert.deepEqual((await as(t2, "/companies")).map((c) => c.id), [C]);
});
