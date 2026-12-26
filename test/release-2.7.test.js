// 2.7: the fiscal calendar, the upgrade of older periods and policies, and what an auditor reads.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import * as fiscal from "../server/fiscal.js";
import { bootstrap } from "../server/setup.js";
import { close, connect, installTestDatabase } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
Object.assign(process.env, { JWT_SECRET: "test-only-jwt-secret-at-least-32-characters", BOOTSTRAP_EMAIL: "admin@example.test", BOOTSTRAP_PASSWORD: "test-only-password-123", MONGODB_DB: "kruxus_fiscal", MONGODB_URI: "test-double", NODE_ENV: "test" });
installTestDatabase(modelDatabase());
let A;
before(async () => { await bootstrap(); A = (await request(app).post("/api/v1/auth/login").send({ email: "admin@example.test", password: "test-only-password-123" })).body.accessToken; });
after(close);
async function as(path, body, method = body ? "post" : "get", expected = 200) {
  const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + A).set("Idempotency-Key", randomUUID()).send(body && { companyId: 1, ...body });
  assert.equal(r.status, expected, `${path}: ${JSON.stringify(r.body)}`);
  return r.body;
}
test("2.7: period numbers follow the first month of the financial year", () => {
  const april = { fiscalYearStart: 4 }, m = (c, d) => { const s = fiscal.slotOf(c, d); return [s.code, s.startDate, s.endDate]; };
  assert.deepEqual(m(april, "2026-04-15"), ["01-2026", "2026-04-01", "2026-04-30"]);
  assert.deepEqual(m(april, "2027-03-31"), ["12-2026", "2027-03-01", "2027-03-31"]);
  assert.deepEqual(m(april, "2028-02-29"), ["11-2027", "2028-02-01", "2028-02-29"]);
  assert.deepEqual(m({ fiscalYearStart: 1 }, "2026-04-15"), ["04-2026", "2026-04-01", "2026-04-30"]);
  assert.deepEqual(m({ fiscalYearStart: 4, fiscalYearName: "END" }, "2026-04-15"), ["01-2027", "2026-04-01", "2026-04-30"]);
  assert.deepEqual(m({ fiscalYearStart: 12 }, "2026-12-01"), ["01-2026", "2026-12-01", "2026-12-31"]);
  for (let start = 1; start <= 12; start++) for (const name of ["START", "END"]) { // every calendar covers every day once
    const c = { fiscalYearStart: start, fiscalYearName: name }, all = [2026, 2027].flatMap((y) => fiscal.monthsOf(c, y));
    for (let i = 1; i < all.length; i++) assert.equal(Date.parse(all[i].startDate) - Date.parse(all[i - 1].endDate), 864e5, `${start} ${name} ${all[i].code}`);
    for (const s of all) assert.equal(fiscal.slotOf(c, s.endDate).code, s.code);
  }
  assert.equal(fiscal.firstMonth({ baseCurrency: "LKR" }), 4); assert.equal(fiscal.firstMonth({ baseCurrency: "USD" }), 1);
});
test("2.7: the upgrade numbers old monthly periods and turns policies into flows", async () => {
  const { db } = await connect();
  await db.collection("periods").insertOne({ companyId: 1, id: 9001, version: 1, code: "2026-12", name: "Dec", startDate: "2026-12-01", endDate: "2026-12-31", status: "CLOSED" });
  await db.collection("periods").insertOne({ companyId: 1, id: 9002, version: 1, code: "Q", name: "Quarter", startDate: "2026-04-01", endDate: "2026-06-30", status: "OPEN" });
  await as("/data/approvalPolicies", { code: "D", name: "Documents", entityType: "DOCUMENT", approverIds: [1] });
  assert.equal((await as("/erp/upgrade", {})).schemaVersion, 25);
  const p = await as("/data/periods?companyId=1"), d = p.find((x) => x.id === 9001);
  assert.deepEqual([d.code, d.name, d.status], ["09-2026", "December 2026", "CLOSED"]); assert.equal(p.find((x) => x.id === 9002).code, "Q", "a longer period waits for the calendar");
  const maps = await as("/data/approvalMaps?companyId=1"); assert.equal(maps.length, 4); assert.ok(maps.every((m) => m.steps[0].approverIds[0] === 1));
  const again = await as("/erp/upgrade", {}); assert.ok(!again.changes.some((c) => /policy|numbered/.test(c)), "once only");
});
test("2.7: the calendar divides a quarter into months and closes in order", async () => {
  assert.equal((await as("/fiscal/years", { fiscalYear: 2026 })).fiscalYear, 2026);
  const y = async () => (await as("/fiscal/calendar?companyId=1")).years.find((x) => x.fiscalYear === 2026);
  let c = await y(); assert.deepEqual(c.periods.map((p) => p.status), ["OPEN", "OPEN", "OPEN", ...Array(5).fill("NOT_OPEN"), "CLOSED", ...Array(3).fill("NOT_OPEN")]); assert.equal(c.created, true);
  await as("/fiscal/periods", { ids: [c.periods[2].id], action: "close" }, "post", 409);
  await as("/fiscal/periods", { ids: [c.periods[2].id, c.periods[0].id, c.periods[1].id], action: "close" }); c = await y(); assert.ok(c.periods.slice(0, 3).every((p) => p.status === "CLOSED"));
  await as("/fiscal/periods", { ids: [c.periods[8].id], action: "reopen" }, "post", 400);
  await as("/fiscal/periods", { ids: [], action: "open" }, "post", 400); await as("/data/yearCloses", { fiscalYear: 2026 }, "post", 400);
});
test("2.7: a master change keeps the old and the new value, and account numbers stay hidden", async () => {
  const c = await as("/data/customers", { code: "C1", name: "Alpha", termsDays: 30 }); await as(`/data/customers/${c.id}`, { ...c, name: "Alpha Stores", termsDays: 60 }, "patch");
  const h = (await as(`/audit/record?companyId=1&table=customers&id=${c.id}`)).rows; assert.match(h[0].detail, /Name: Alpha → Alpha Stores/); assert.match(h[0].detail, /Terms days: 30 → 60/); assert.equal(h.at(-1).type, "Created");
  const s = await as("/data/suppliers", { code: "S1", name: "Beta", termsDays: 0, bankAccountNumber: "1234567890" }); await as(`/data/suppliers/${s.id}`, { ...s, bankAccountNumber: "9876543210" }, "patch");
  const t = JSON.stringify(await as(`/audit/record?companyId=1&table=suppliers&id=${s.id}`)); assert.match(t, /••••3210/); assert.ok(!t.includes("9876543210"));
});
