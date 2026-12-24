// KRUXUS 2.4: GL batches by module, two-way source links, journal import,
// the posted-entries register and the data-driven segment dashboards.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import { bootstrap } from "../server/setup.js";
import { close, installTestDatabase } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
import { seedLakrasaDemo } from "../scripts/lakrasa-demo-data.js";
process.env.JWT_SECRET = "test-only-jwt-secret-at-least-32-characters";
process.env.BOOTSTRAP_EMAIL = "admin@example.test";
process.env.BOOTSTRAP_PASSWORD = "test-only-password-123";
process.env.MONGODB_DB = "kruxus_automated_test";
process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "test-double";
installTestDatabase(modelDatabase());
let token, out, C;
const api = {
  async login(email, password) { const r = await request(app).post("/api/v1/auth/login").send({ email, password }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.accessToken; },
  async call(tok, method, path, body) {
    const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + tok).set("Idempotency-Key", randomUUID()).send(method === "get" ? undefined : body);
    if (r.status >= 300) { const e = Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`); e.status = r.status; e.body = r.body; throw e; }
    return r.body;
  },
};
const get = (p) => api.call(token, "get", p);
const post = (p, b) => api.call(token, "post", p, b);
before(async () => {
  await bootstrap();
  token = await api.login(process.env.BOOTSTRAP_EMAIL, process.env.BOOTSTRAP_PASSWORD);
  out = await seedLakrasaDemo(api, { email: process.env.BOOTSTRAP_EMAIL, password: process.env.BOOTSTRAP_PASSWORD });
  C = out.companyId;
}, { timeout: 240000 });
after(async () => { await close(); });

test("every journal carries its module and a batch number from that module's sequence", async () => {
  const w = await get(`/workspace?companyId=${C}`);
  assert.ok(w.journals.length > 20);
  const seen = new Set();
  for (const j of w.journals) {
    assert.ok(j.module, `journal ${j.id} has a module`);
    assert.match(j.batchNumber, new RegExp(`^${j.module}-\\d{6}$`), `${j.batchNumber} follows ${j.module}`);
    assert.ok(!seen.has(j.batchNumber), "batch numbers are unique");
    seen.add(j.batchNumber);
  }
  const mods = new Set(w.journals.map((j) => j.module));
  for (const m of ["AR", "AP", "IN", "MF"]) assert.ok(mods.has(m), `demo posts ${m} batches`);
  const ar = w.journals.filter((j) => j.module === "AR").sort((a, b) => a.id - b.id);
  assert.equal(ar[0].batchNumber, "AR-000001");
  const seqs = await get(`/erp/sequences?companyId=${C}`);
  assert.ok(seqs.some((x) => x.code === "JOURNAL_AR" && x.lastNumber));
});

test("an AR invoice shows its GL batches and each batch opens the invoice", async () => {
  const inv = out.docs.inv4;
  const js = await get(`/gl/source-journals?companyId=${C}&table=documents&id=${inv.id}`);
  assert.ok(js.length >= 1);
  const j = js.find((x) => x.module === "AR");
  assert.ok(j, "invoice journal is an AR batch");
  assert.ok(j.lines.every((l) => l.accountCode));
  const full = await get(`/gl/journals/${j.id}?companyId=${C}`);
  assert.equal(full.source.table, "documents");
  assert.equal(full.source.id, inv.id);
  assert.equal(full.source.number, inv.number);
  // a receipt is an AR batch that opens the receipt
  const w = await get(`/workspace?companyId=${C}`);
  const rec = w.settlements.find((x) => x.kind === "AR_RECEIPT" && x.journalId);
  if (rec) {
    const rj = await get(`/gl/journals/${rec.journalId}?companyId=${C}`);
    assert.equal(rj.module, "AR");
    assert.equal(rj.source.table, "settlements");
  }
  const grn = w.fulfillments.find((x) => x.kind === "AP_RECEIPT" && x.journalId);
  if (grn) assert.equal((await get(`/gl/journals/${grn.journalId}?companyId=${C}`)).source.table, "fulfillments");
});

test("posted-entries register: period, module and account filters, balanced, linked", async () => {
  const all = await get(`/gl/register?companyId=${C}&from=2026-11-01&to=2026-11-30`);
  assert.ok(all.length > 30);
  const dr = all.reduce((n, r) => n + r.debitMinor, 0), cr = all.reduce((n, r) => n + r.creditMinor, 0);
  assert.equal(dr, cr, "the register balances");
  assert.ok(all.every((r) => r.date >= "2026-11-01" && r.date <= "2026-11-30"));
  assert.ok(all.filter((r) => r.module === "AR").every((r) => r.sourceNumber), "AR rows name their source document");
  const ar = await get(`/gl/register?companyId=${C}&from=2026-11-01&to=2026-11-30&module=AR`);
  assert.ok(ar.length && ar.every((r) => r.module === "AR"));
  const acc = all[0];
  const byAcc = await get(`/gl/register?companyId=${C}&from=2026-11-01&to=2026-11-30&accountCode=x&accountId=${(await get(`/workspace?companyId=${C}`)).accounts.find((a) => a.code === acc.accountCode).id}`);
  assert.ok(byAcc.every((r) => r.accountCode === acc.accountCode));
});

test("journal transactions import: checked in full, posted as GL batches, linked back", async () => {
  const w = await get(`/workspace?companyId=${C}`);
  const exp = w.accounts.find((a) => a.accountType === "EXPENSE" && a.isActive !== false && !/cost of/i.test(a.name));
  const cash = w.accounts.find((a) => a.code === "1010") || w.accounts.find((a) => a.isCashAccount);
  const rows = [
    { reference: "JV-A", date: "2026-11-28", accountCode: exp.code, description: "Accrual", debit: "12,500.00", memo: "November accrual" },
    { reference: "JV-A", date: "2026-11-28", accountCode: cash.code, description: "Accrual", credit: "12500" },
    { reference: "JV-B", date: "2026-11-29", accountCode: exp.code, debit: "100" },
    { reference: "JV-B", date: "2026-11-29", accountCode: cash.code, credit: "90" },
  ];
  const bad = await api.call(token, "post", "/import/masters", { companyId: C, kind: "journals", records: rows, preview: true }).catch((e) => e.body);
  assert.ok(bad.errors >= 2, JSON.stringify(bad));
  assert.match(bad.results.find((r) => r.code === "JV-B").message, /out of balance/);
  const ctl = await api.call(token, "post", "/import/masters", { companyId: C, kind: "journals", records: [{ reference: "JV-C", date: "2026-11-28", accountCode: "1100", debit: "10" }, { reference: "JV-C", date: "2026-11-28", accountCode: cash.code, credit: "10" }], preview: true }).catch((e) => e.body);
  assert.equal(ctl.errors, 2, "control accounts are refused on preview");
  assert.match(ctl.results[0].message, /JV-C/);
  const good = rows.slice(0, 2);
  const pre = await post("/import/masters", { companyId: C, kind: "journals", records: good, preview: true }).catch((e) => e.body);
  assert.equal(pre.errors, 0, JSON.stringify(pre));
  const done = await post("/import/masters", { companyId: C, kind: "journals", records: good, preview: false, fileName: "jv.xlsx" });
  assert.equal(done.committed, true);
  assert.match(done.batches[0], /^GL-\d{6}$/);
  const again = await api.call(token, "post", "/import/masters", { companyId: C, kind: "journals", records: good, preview: true }).catch((e) => e.body);
  assert.match(JSON.stringify(again.results), /already imported/);
  const reg = await get(`/gl/register?companyId=${C}&from=2026-11-28&to=2026-11-28&module=GL`);
  const row = reg.find((r) => r.batchNumber === done.batches[0]);
  assert.ok(row);
  assert.equal(row.sourceView, "journal");
  assert.equal(row.sourceNumber, "JV-A");
  assert.ok(reg.filter((r) => r.batchNumber === done.batches[0]).some((r) => r.debitMinor === 1250000));
});

test("segment dashboards return live figures for every area", async () => {
  for (const seg of ["receivables", "payables", "sales", "purchasing", "inventory", "production", "finance", "banking", "fixed-assets", "projects", "pos", "tax"]) {
    const h = await get(`/hub/${seg}?companyId=${C}`);
    assert.ok(Array.isArray(h.kpis) && h.kpis.length, `${seg} has KPIs`);
    assert.ok(Array.isArray(h.alerts));
  }
  const ar = await get(`/hub/receivables?companyId=${C}`);
  assert.equal(ar.ageing.length, 5);
  assert.equal(ar.ageing.reduce((n, b) => n + b.value, 0), ar.kpis[0].value, "ageing adds up to the balance");
  assert.equal(ar.trend.months.length, 12);
  const fin = await get(`/hub/finance?companyId=${C}`);
  assert.ok(fin.recent.rows[0].number.match(/^[A-Z]{2}-\d{6}$/));
});

test("dashboards and register respect access", async () => {
  await post("/users", { companyId: C, fullName: "Store only", email: "store24@lakrasa.test", password: "Store-only-2026-xx", role: "USER", access: [] }).catch(() => null);
  const w = await get(`/access?companyId=${C}`);
  const u = w.users.find((x) => x.email === "store24@lakrasa.test");
  if (!u) return;
  const role = (await get(`/workspace?companyId=${C}`)).roles?.find((r) => /store/i.test(r.name));
  if (role) await post(`/access/roles/${role.id}/members`, { companyId: C, userIds: [...(role.memberIds || []), u.id] }).catch(() => null);
  const t = await api.login("store24@lakrasa.test", "Store-only-2026-xx").catch(() => null);
  if (!t) return;
  const r = await request(app).get(`/api/v1/gl/register?companyId=${C}`).set("Authorization", "Bearer " + t);
  assert.ok([403, 404].includes(r.status));
  const h = await request(app).get(`/api/v1/hub/finance?companyId=${C}`).set("Authorization", "Bearer " + t);
  assert.ok(h.status >= 400 || h.body.locked === true);
});

test("upgrade numbers journals posted before 2.4, oldest first, by module", async () => {
  const { backfill } = await import("../server/journals.js");
  const rows = { journals: [
    { id: 9, entryDate: "2026-02-01", sourceType: "MANUAL_JOURNAL", sourceId: 1 },
    { id: 5, entryDate: "2026-01-15", sourceType: "AR_INVOICE", sourceId: 2 },
    { id: 7, entryDate: "2026-01-20", sourceType: "AR_RECEIPT", sourceId: 3 },
    { id: 8, entryDate: "2026-01-21", sourceType: "DEPRECIATION", sourceId: 4, batchNumber: "FA-000001", module: "FA" },
  ], documents: [{ id: 2, kind: "AR_INVOICE" }] };
  const s = { all: async (t) => rows[t] || [], get: async (t, id) => { const r = (rows[t] || []).find((x) => x.id === id); if (!r) throw Error("missing"); return r; }, set: async (t, id, b) => Object.assign(rows[t].find((x) => x.id === id), b) };
  const n = {}; const next = async (_s, code) => { n[code] = (n[code] || 0) + 1; return `${code.slice(8)}-${String(n[code]).padStart(6, "0")}`; };
  assert.equal(await backfill(s, next), 3);
  const by = Object.fromEntries(rows.journals.map((j) => [j.id, j.batchNumber]));
  assert.deepEqual(by, { 5: "AR-000001", 7: "AR-000002", 9: "GL-000001", 8: "FA-000001" });
});
