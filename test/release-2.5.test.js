// 2.5: automations without a timer, cron for every company, local time, upgrade.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import { nextRun } from "../server/platform.js";
import { zoneOffset } from "../server/values.js";
import { bootstrap } from "../server/setup.js";
import { close, connect, installTestDatabase } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
Object.assign(process.env, { JWT_SECRET: "test-only-jwt-secret-at-least-32-characters", BOOTSTRAP_EMAIL: "admin@example.test", BOOTSTRAP_PASSWORD: "test-only-password-123", MONGODB_DB: "kruxus_automated_test", NODE_ENV: "test", MONGODB_URI: "test-double", CRON_SECRET: "cron-test-secret" });
installTestDatabase(modelDatabase());
let A;
before(async () => { await bootstrap(); const r = await request(app).post("/api/v1/auth/login").send({ email: "admin@example.test", password: "test-only-password-123" }); A = r.body.accessToken; });
after(close);
async function as(path, body, method = body ? "post" : "get", expected = 200) {
  const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + A).set("Idempotency-Key", randomUUID()).send(body && { companyId: 1, ...body });
  assert.equal(r.status, expected, `${path}: ${JSON.stringify(r.body)}`);
  return r.body;
}
test("2.5: schedule hours are the company's own clock", () => {
  assert.equal(zoneOffset(new Date("2026-12-26T00:00:00Z")), 5.5 * 3600e3);
  assert.equal(nextRun({ frequency: "DAILY", hour: 6 }, new Date("2026-12-26T00:00:00Z")), "2026-12-26T00:30:00.000Z");
  assert.equal(nextRun({ frequency: "MONTHLY", dayOfMonth: 1, hour: 2 }, new Date("2026-12-26T00:00:00Z")), "2026-12-31T20:30:00.000Z");
});
test("2.5: due schedules run when a company is opened, once, and from the cron", async () => {
  await as("/erp/upgrade", {});
  await as("/features", { enableAutomation: true });
  const sch = await as("/data/automationSchedules", { action: "OVERDUE_ALERTS", name: "Overdue", frequency: "DAILY", hour: 6 });
  assert.deepEqual(await as("/automation/run-due", {}), [], "nothing before its time");
  const { db } = await connect(), due = () => db.collection("automationSchedules").updateOne({ id: sch.id }, { $set: { nextRunAt: "2020-01-01T00:00:00.000Z" } });
  await due();
  const both = await Promise.all([as("/automation/run-due", {}), as("/automation/run-due", {})]);
  assert.equal(both.flat().length, 1, "two people opening the company run it once");
  await due();
  assert.equal((await request(app).get("/api/automation-cron")).status, 401);
  const r = await request(app).get("/api/automation-cron").set("Authorization", "Bearer cron-test-secret");
  assert.equal(r.status, 200);
  assert.equal(r.body.find((x) => x.companyId === 1).ran, 1);
  assert.equal((await as("/automation/runs?companyId=1")).length, 2);
  const b = await request(app).get("/api/bank-cron").set("Authorization", "Bearer cron-test-secret");
  assert.equal(b.status, 200);
  assert.ok(b.body.results.every((x) => !x.error), JSON.stringify(b.body));
});
test("2.5: the upgrade records depreciation of assets split earlier", async () => {
  const { db } = await connect(), rows = db.collection("faTransactions");
  await db.collection("assets").insertOne({ companyId: 1, id: 900001, code: "OLD-2", accumulatedMinor: 700, costMinor: 5000, status: "ACTIVE" });
  await rows.insertOne({ companyId: 1, id: 900002, assetId: 900001, fromAssetId: 900000, type: "SPLIT_IN", date: "2026-05-01", amountMinor: 5000 });
  await rows.insertOne({ companyId: 1, id: 900003, assetId: 900001, type: "DEPRECIATION", date: "2026-05-31", amountMinor: 200 });
  await db.collection("companies").updateOne({ id: 1 }, { $set: { schemaVersion: 23 } });
  const r = await as("/erp/upgrade", {});
  assert.equal(r.schemaVersion, 25);
  const added = (await rows.find({ companyId: 1, type: "SPLIT_DEPRECIATION" }).toArray()).map((t) => [t.assetId, t.amountMinor]).sort();
  assert.deepEqual(added, [[900000, -500], [900001, 500]]);
});
test("2.5: a test tenant can be removed, a client tenant never", async () => {
  const make = (code, extra) => as("/tenants", { code, name: code, companyName: code, baseCurrency: "LKR", adminEmail: `a@${code}.test`, adminPassword: "Tenant-admin-2026", ...extra });
  await make("client1"); await make("trial1", { purpose: "TEST" });
  await as("/tenants/client1", {}, "delete", 409);
  await as("/tenants/main", {}, "delete", 404);
  await as("/tenants/trial1", {}, "delete");
  assert.deepEqual((await as("/tenants")).map((t) => t.code), ["main", "client1"]);
});
