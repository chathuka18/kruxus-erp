// 2.6: automations that write to customers, repeat documents and open periods.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import { localDay } from "../server/values.js";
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
const add = (v, n) => new Date(Date.parse(v) + n * 864e5).toISOString().slice(0, 10), today = localDay(), y = today.slice(0, 4);
const plan = async (action, extra = {}) => { const x = await as("/data/automationSchedules", { action, name: action, frequency: "DAILY", hour: 6, ...extra }); return { ...x, run: () => as(`/automation/${x.id}/run`, {}) }; };
let cus, inv;
test("2.6: set-up", async () => {
  await as("/erp/upgrade", {}); await as("/features", { enableAutomation: true });
  await as("/data/periods", { code: "FY", name: "FY", startDate: `${Number(y) - 1}-01-01`, endDate: add(today, 3) });
  cus = await as("/data/customers", { code: "C1", name: "Alpha", termsDays: 30, email: "accounts@alpha.test" });
  const d = await as("/data/documents", { kind: "AR_INVOICE", partyId: cus.id, date: add(today, -40), dueDate: add(today, -10), lines: [{ description: "Rent", quantity: "2", unitPriceMinor: 150000 }] });
  inv = await as(`/actions/documents/${d.id}/post`, {});
});
test("2.6: customers are reminded once, by e-mail, and never without a connection", async () => {
  const p = await plan("CUSTOMER_REMINDERS", { days: 7 }), { db } = await connect(), box = () => db.collection("mailOutbox").find({ companyId: 1 }).toArray();
  assert.match((await p.run()).message, /1 reminder\(s\) prepared; connect e-mail/);
  assert.equal((await box())[0].status, "QUEUED");
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (u, o) => (sent.push([u, JSON.parse(o.body)]), { ok: true, status: 200 });
  process.env.RESEND_API_KEY = "test"; process.env.MAIL_FROM = "accounts@us.test";
  try { assert.equal((await p.run()).status, "NOTHING", "not twice in the same week"); await p.run(); } finally { globalThis.fetch = real; delete process.env.RESEND_API_KEY; delete process.env.MAIL_FROM; }
  assert.equal(sent.length, 1, "delivered once"); assert.deepEqual(sent[0][1].to, ["accounts@alpha.test"]); assert.match(sent[0][1].text, new RegExp(inv.number));
  assert.equal((await box())[0].status, "SENT");
});
test("2.6: a repeating invoice is drafted, not posted", async () => {
  await as("/data/automationSchedules", { action: "REPEAT_DOCUMENTS", name: "x", frequency: "MONTHLY" }, "post", 400);
  const p = await plan("REPEAT_DOCUMENTS", { documentId: inv.id });
  assert.equal((await p.run()).status, "OK"); assert.equal((await p.run()).status, "NOTHING", "once a day at most");
  const n = (await as("/data/documents?companyId=1")).filter((d) => d.repeatOfId === inv.id);
  assert.equal(n.length, 1); assert.equal(n[0].status, "DRAFT"); assert.equal(n[0].totalMinor, inv.totalMinor); assert.equal(n[0].dueDate, add(today, 30));
});
test("2.6: the next period opens before the present one ends", async () => {
  const p = await plan("OPEN_PERIOD");
  assert.match((await p.run()).message, /^Opened/); assert.equal((await p.run()).status, "NOTHING");
  const all = (await as("/data/periods?companyId=1")).sort((a, b) => a.startDate.localeCompare(b.startDate));
  assert.equal(all[1].startDate, add(all[0].endDate, 1)); assert.equal(all[1].status, "OPEN"); assert.match(all[1].code, /^\d\d-\d{4}$/);
});
test("2.6: the usual automations start with one button, and the person who runs them is told", async () => {
  assert.ok((await as("/automation/start-usual", {})).started.length >= 8); assert.equal((await as("/automation/start-usual", {})).started.length, 0);
  const b = await as("/automation/board?companyId=1"), over = b.list.find((a) => a.key === "OVERDUE_ALERTS").schedules[0];
  await as(`/automation/${over.id}/run`, {});
  assert.ok((await as("/notifications?companyId=1")).some((n) => /overdue customer/.test(n.title)));
});
