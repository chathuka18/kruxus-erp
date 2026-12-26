// Runs the full Lakrasa demo month (scripts/lakrasa-demo-data.js) and checks the
// figures the demo walkthrough tells users to verify on screen.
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
import { seedLakrasaDemo } from "../scripts/lakrasa-demo-data.js";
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

const api = {
  async login(email, password) { const r = await request(app).post("/api/v1/auth/login").send({ email, password }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.accessToken; },
  async call(tok, method, path, body) {
    const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + tok).set("Idempotency-Key", randomUUID()).send(method === "get" ? undefined : body);
    if (r.status >= 300) { const e = Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`); e.status = r.status; throw e; }
    return r.body;
  },
};
let out;
const tbl = (code) => out.tb.rows.find((r) => r.code === code)?.closingMinor ?? 0;
const ds = async (k, q = "from=2026-11-01&to=2026-11-30") => api.call(token, "get", `/reports/datasets/${k}?companyId=${out.companyId}&${q}`);

test("demo month loads end to end in its own company", async () => {
  out = await seedLakrasaDemo(api, { email: process.env.BOOTSTRAP_EMAIL, password: process.env.BOOTSTRAP_PASSWORD }, { log: (m) => console.log("  " + m) });
  assert.ok(out.companyId > 1);
  assert.equal(out.tb.balanced, true);
  assert.equal(out.creditBlocked, true);
});

test("batches: yield, wastage, unaccounted and cost per pack", () => {
  const { b1, b2, b3 } = out.docs;
  assert.deepEqual([b1.yieldPct, b1.wastagePct, b1.costPerPackMinor], [66.7, 33.3, 40000]);
  assert.equal(b2.unaccountedKg, 0.5);
  assert.equal(b2.yieldPct, 73.3);
  assert.deepEqual([b3.yieldPct, b3.costPerPackMinor], [92.9, Math.round((28 * 240000 + 260 * 1500) / 260)]);
});

test("stock, GRNI, invoiced-not-dispatched and month-end checks", async () => {
  const stock = await ds("stockByStore", "asOf=2026-11-30");
  const q = (code) => stock.filter((r) => r.itemCode === code).reduce((n, r) => n + Number(r.quantity), 0);
  assert.equal(q("RM-CHILLI"), 8);
  assert.equal(q("RM-PEPPER"), 2);
  assert.equal(q("RM-CARDAMOM"), 1995);
  assert.equal(q("FG-CP250"), 30);
  assert.equal(q("FG-PP100"), 60);
  assert.equal(q("PK-250"), 1240);
  assert.equal(-tbl("2200"), 25000 * 100 + 7500 * 100);
  const nd = await ds("invoicedNotDispatched", "asOf=2026-11-30&to=2026-11-30");
  assert.deepEqual(nd.map((r) => r.number || r.invoiceNumber || r.documentNumber), [out.docs.inv4.number]);
  const val = await ds("inventoryValuation", "asOf=2026-11-30");
  assert.ok(Array.isArray(val));
});

test("P&L figures the walkthrough quotes", async () => {
  const { inv1, inv2, inv3, inv4 } = out.docs;
  const net = [inv1, inv2, inv3, inv4].reduce((n, d) => n + d.netMinor, 0);
  assert.equal(net, (72000 + 42000 + 34800 + 16000 + 29500 + 24600 + 13000) * 100);
  console.log("  P&L:", JSON.stringify(out.pl).slice(0, 2000));
  console.log("  TB:", out.tb.rows.filter((r) => r.closingMinor).map((r) => `${r.code} ${r.closingMinor / 100}`).join(" | "));
});

test("live month-end exercise clears every check and locks November", async () => {
  const C = out.companyId, fin = out.tokens.finance, st = out.tokens.stores;
  const ws = await api.call(token, "get", `/workspace?companyId=${C}`);
  const grn = ws.fulfillments.find((f) => f.number === out.docs.pouches.number);
  const bill = await fin.post("/workflows/bill-from-grn", { fulfillmentIds: [grn.id], externalRef: "LFP-INV-2240", date: "2026-11-30" });
  assert.equal(bill.totalMinor, 3250000);
  await fin.act("stockCounts", out.docs.fgCount.id, "post");
  await st.save("dispatches", { documentId: out.docs.inv4.id, date: "2026-11-30", warehouseId: out.stores.FG });
  const draft = ws.documents.find((d) => d.status === "DRAFT" && d.kind === "AR_INVOICE");
  const over = await fin.act("documents", draft.id, "post", { overrideCreditLimit: true });
  assert.equal(over.status, "POSTED");
  await st.save("dispatches", { documentId: draft.id, date: "2026-11-30", warehouseId: out.stores.FG });
  const it = out.items;
  const rmCount = await st.save("stockCounts", { date: "2026-11-30", warehouseId: out.stores.RM, offsetAccountId: out.acc["6100"], reason: "Month-end RM count", lines: [[it.chilli, 8], [it.pepper, 2], [it.pk250, 1240], [it.pk100, 740]].map(([x, q]) => ({ itemId: x.id, quantity: q, unitPriceMinor: 0 })) });
  await fin.act("stockCounts", rmCount.id, "post");
  const view = await api.call(token, "get", `/erp/bank-rec?companyId=${C}&accountId=${out.acc["1000"]}&to=2026-11-30`);
  const bal = view.lines.reduce((n, l) => n + l.amountMinor, 0);
  await fin.post("/erp/bank-rec", { accountId: out.acc["1000"], statementDate: "2026-11-30", statementBalanceMinor: bal, clearedKeys: view.lines.map((l) => l.key), finish: true });
  const me = await api.call(token, "get", `/erp/month-end?companyId=${C}&from=2026-11-01&to=2026-11-30`);
  console.log("  month-end after:", me.checks.map((c) => `${c.key}:${c.status} ${c.detail}`).join(" | "));
  out.after = { me, bankBalance: bal, pl: await api.call(token, "get", `/erp/statements/profit-loss?companyId=${C}&from=2026-11-01&to=2026-11-30`), tb: await api.call(token, "get", `/erp/statements/trial-balance?companyId=${C}&from=2026-11-01&to=2026-11-30`) };
  assert.equal(out.after.tb.balanced, true);
  assert.ok(me.checks.every((c) => c.status === "OK"), "all month-end checks OK");
  const nov = ws.periods.find((p) => p.code === "2026-11");
  await api.call(token, "post", `/actions/periods/${ws.periods.find((p) => p.code === "2026-01-10").id}/close`, { companyId: C });
  await api.call(token, "post", `/actions/periods/${nov.id}/close`, { companyId: C });
  const late = await out.tokens.finance.save("documents", { kind: "AR_INVOICE", partyId: out.cus.super.id, date: "2026-11-30", dueDate: "2026-12-30", warehouseId: out.stores.FG, lines: [{ itemId: it.cp250.id, quantity: "1", unitPriceMinor: 60000 }] }).then((d) => out.tokens.finance.act("documents", d.id, "post")).then(() => "accepted", (e) => e.status + " " + e.message.slice(-90));
  assert.notEqual(late, "accepted", "back-dated invoice into a closed November must be refused");
  out.after.lateStatus = late;
});

test("dump figures for the walkthrough (DEMO_DUMP=path)", { skip: !process.env.DEMO_DUMP }, async () => {
  const { writeFile } = await import("node:fs/promises");
  const r = {};
  for (const k of ["stockByStore", "inventoryValuation", "fgAgeing", "batchReport", "wastageSummary", "topSuppliers", "grni", "openPurchaseOrders", "topCustomers", "salesByItem", "salesByRep", "grossMargin", "invoicedNotDispatched", "customerAgeing", "highValueControl", "vatSummary"])
    r[k] = await ds(k, "from=2026-11-01&to=2026-11-30&asOf=2026-11-30").catch((e) => String(e));
  r.pl = out.pl; r.tb = out.tb; r.bs = await api.call(token, "get", `/erp/statements/balance-sheet?companyId=${out.companyId}&from=2026-11-01&to=2026-11-30`);
  r.monthEnd = await api.call(token, "get", `/erp/month-end?companyId=${out.companyId}&period=2026-11&from=2026-11-01&to=2026-11-30`).catch((e) => String(e));
  r.dashboard = await api.call(token, "get", `/erp/dashboard/management?companyId=${out.companyId}`).catch((e) => String(e));
  r.ws = await api.call(token, "get", `/workspace?companyId=${out.companyId}`);
  r.docs = out.docs; r.after = out.after;
  await writeFile(process.env.DEMO_DUMP, JSON.stringify(r, null, 1));
});
