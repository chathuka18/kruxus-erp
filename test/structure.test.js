// 1.9 structure: classes, cash management, fixed assets, write-offs, ageing,
// attachments and Excel/CSV master import (standard ERP blueprint scenarios).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import { bootstrap } from "../server/setup.js";
import { connect, close, installTestDatabase } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
import { elapsedMonths, targetAccumulated } from "../server/structure.js";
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
const C = 1;
const save = (kind, b, expected) => call("/data/" + kind, { ...b, companyId: C }, "post", expected);
const act = (kind, id, action, b = {}, expected) => call(`/actions/${kind}/${id}/${action}`, { ...b, companyId: C }, "post", expected);
const load = async () => (data = await call("/workspace?companyId=" + C));
const acc = (code) => data.accounts.find((a) => a.code === code).id;
const glBal = (code) => data.journals.flatMap((j) => j.lines).filter((l) => l.accountId === acc(code)).reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);

test("depreciation engine prorates the first month by days", () => {
  assert.equal(elapsedMonths("2026-04-16", "2026-04-30"), 15 / 30);
  assert.equal(elapsedMonths("2026-04-01", "2026-06-30"), 3);
  const a = { costMinor: 1200000, salvageMinor: 0, usefulLifeMonths: 12, depreciationMethod: "STRAIGHT_LINE", date: "2026-04-16" };
  assert.equal(targetAccumulated(a, "2026-04-30"), 50000); // half of 100,000
  assert.equal(targetAccumulated(a, "2027-04-30"), 1200000); // fully depreciated
});

test("1.9 set-up, classes, cash management, fixed assets, write-off, import and attachments", async () => {
  await call("/erp/upgrade", { companyId: C });
  await load();
  for (const k of ["paymentMethods", "entryTypes", "reasonCodes", "customerClasses", "vendorClasses", "deferralCodes", "assetCategories"])
    assert.ok(data[k]?.length, k + " seeded");
  for (const p of ["2026-04", "2026-05", "2026-06", "2026-07"]) {
    const [y, m] = p.split("-").map(Number);
    if (!data.periods.some((x) => x.startDate <= `${p}-01` && x.endDate >= `${p}-01`))
      await save("periods", { code: p, name: p, startDate: `${p}-01`, endDate: `${p}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}` });
  }

  // Customer class gives the AR account and terms.
  const cls = data.customerClasses.find((c) => c.code === "RELATED");
  const cust = await save("customers", { code: "C-REL", name: "Group company", classId: cls.id });
  assert.equal(cust.termsDays, 30);
  assert.equal(cust.controlAccountId, acc("1100"));

  // Cash account + entry type: bank charge released to GL, then voided.
  const bank = await save("bankAccounts", { code: "BOC", name: "BOC current", accountNumber: "0001112223", glAccountId: acc("1000") });
  const chg = data.entryTypes.find((e) => e.code === "BANKCHG");
  const ct = await save("cashTransactions", { bankAccountId: bank.id, entryTypeId: chg.id, date: "2026-04-30", amountMinor: 15000, reference: "SC-APR", description: "Bank charges April" });
  assert.equal(ct.status, "DRAFT");
  assert.match(ct.number, /^CT/);
  const rel = await act("cashTransactions", ct.id, "release");
  assert.equal(rel.status, "RELEASED");
  await load();
  assert.equal(glBal("6650"), 15000);
  const voided = await act("cashTransactions", ct.id, "void", { reason: "Charged twice by mistake", date: "2026-04-30" });
  assert.equal(voided.status, "VOIDED");

  // Fund transfer between two cash accounts.
  const petty = await save("bankAccounts", { code: "PETTY", name: "Petty cash float", accountNumber: "PC-1", glAccountId: acc("1010") });
  const ft = await save("fundTransfers", { fromBankAccountId: bank.id, toBankAccountId: petty.id, date: "2026-04-02", amountMinor: 15000000, reference: "PC-TOPUP-1" });
  assert.match(ft.number, /^FT/);
  await load();
  assert.equal(glBal("1010"), 15000000);

  // Fixed asset class with defaults; manual asset placed in service mid-month.
  const fa = await save("assetCategories", { code: "COMP", name: "Computer equipment", assetAccountId: acc("1400"), accumulatedAccountId: acc("1490"), expenseAccountId: acc("6200"), gainLossAccountId: acc("4950"), accrualAccountId: acc("1590"), usefulLifeMonths: 12, depreciationMethod: "STRAIGHT_LINE", taxUsefulLifeMonths: 6 });
  const laptop = await save("assets", { name: "Dell laptop", categoryId: fa.id, date: "2026-04-16", costMinor: 1200000, offsetAccountId: acc("1000"), location: "Main warehouse", custodian: "Admin" });
  assert.match(laptop.code, /^FA/);
  assert.equal(laptop.usefulLifeMonths, 12);
  await act("assets", laptop.id, "capitalize");
  const prev = await call(`/fa/depreciation-preview?companyId=${C}&period=2026-04`);
  assert.equal(prev.rows.find((r) => r.assetId === laptop.id).amountMinor, 50000);
  const run = await call("/fa/depreciation-run", { companyId: C, period: "2026-04" });
  assert.match(run.number, /^DEP/);
  await call("/fa/depreciation-run", { companyId: C, period: "2026-04" }, "post", 400);
  await call("/fa/depreciation-run", { companyId: C, period: "2026-05" });

  // Purchase of a fixed asset through a bill on the FA accrual account, then converted.
  const sup = await save("suppliers", { code: "S-IT", name: "IT Supplies", classId: data.vendorClasses[0].id });
  const faItem = await save("items", { code: "FA-PURCHASE", name: "Fixed asset purchase", itemType: "SERVICE", itemClass: "SERVICE", expenseAccountId: acc("1590") });
  const bill = await save("documents", { kind: "AP_BILL", partyId: sup.id, date: "2026-05-05", dueDate: "2026-06-04", externalRef: "INV-77", warehouseId: data.warehouses[0].id, lines: [{ itemId: faItem.id, description: "HP printer", quantity: "1", unitPriceMinor: 240000, taxRateId: null }] });
  await act("documents", bill.id, "post");
  const cands = await call(`/fa/purchase-candidates?companyId=${C}`);
  const cand = cands.find((x) => x.amountMinor === 240000);
  assert.ok(cand, "bill line on FA accrual is a conversion candidate");
  const printer = await call("/fa/convert", { companyId: C, journalId: cand.journalId, lineIndex: cand.lineIndex, categoryId: fa.id, name: "HP printer", date: "2026-05-05" });
  assert.equal(printer.status, "ACTIVE");
  assert.equal(printer.supplierName, "S-IT IT Supplies");
  await load();
  assert.equal(glBal("1590"), 0, "FA accrual cleared after conversion");

  // Split 1 of 4 racks, then dispose the split unit with proceeds.
  const racks = await save("assets", { name: "Pallet racks", categoryId: fa.id, date: "2026-04-01", costMinor: 400000, quantity: 4, offsetAccountId: acc("3000") });
  await act("assets", racks.id, "capitalize");
  const part = await act("assets", racks.id, "split", { quantity: 1, date: "2026-06-01", name: "Damaged rack" });
  assert.equal(part.costMinor, 100000);
  const gone = await act("assets", part.id, "dispose", { date: "2026-06-15", reason: "Damaged in operation", proceedsMinor: 10000, proceedsAccountId: acc("1000") });
  assert.equal(gone.status, "DISPOSED");
  const byGl = await call(`/fa/report?companyId=${C}&kind=by-gl&asOf=2026-06-30`);
  for (const r of byGl.filter((x) => x.className === "Computer equipment")) assert.equal(r.differenceMinor, 0, JSON.stringify(r));
  const reg = await call(`/fa/report?companyId=${C}&kind=register&asOf=2026-06-30`);
  assert.ok(reg.some((r) => r.name === "Damaged rack" && r.status === "DISPOSED"));
  const tax = await call(`/fa/report?companyId=${C}&kind=tax&asOf=2026-06-30`);
  assert.ok(tax.find((r) => r.name === "Dell laptop").temporaryDifferenceMinor > 0);

  // AR write-off of a small balance (customer must be enabled).
  await call("/data/customers/" + cust.id, { companyId: C, version: cust.version, writeOffAllowed: true }, "patch");
  const svc = await save("items", { code: "STORAGE", name: "Storage service", itemType: "SERVICE", itemClass: "SERVICE" });
  const inv = await save("documents", { kind: "AR_INVOICE", partyId: cust.id, date: "2026-05-10", dueDate: "2026-05-31", warehouseId: data.warehouses[0].id, lines: [{ itemId: svc.id, quantity: "1", unitPriceMinor: 5000, taxRateId: null }] });
  await act("documents", inv.id, "post");
  const ag = await call(`/subledger/ageing?companyId=${C}&side=AR&asOf=2026-07-15`);
  assert.deepEqual(ag.labels, ["Current", "1-30", "31-60", "61-90", "91-180", "181-365", "Over 365"]);
  assert.equal(ag.rows.find((r) => r.code === "C-REL")["31-60"], 5000);
  const wo = await call(`/ar/write-off-candidates?companyId=${C}&limitMinor=10000`);
  assert.equal(wo.length, 1);
  const w = await call("/ar/write-off", { companyId: C, date: "2026-07-15", accountId: acc("6250"), documentIds: [inv.id], reason: "Board approval 12/2026" });
  assert.match(w.number, /^WO/);
  const bgl = await call(`/subledger/balance-by-gl?companyId=${C}&side=AR&asOf=2026-07-31`);
  assert.equal(bgl[0].differenceMinor, 0, JSON.stringify(bgl));

  // Reason code drives the adjustment account.
  const spare = await save("items", { code: "SP-1", name: "Brake pad", itemType: "STOCK", itemClass: "CONSUMABLE", unitOfMeasure: "UNIT" });
  await call("/workflows/adjustment", { companyId: C, itemId: spare.id, warehouseId: data.warehouses[0].id, date: "2026-05-02", quantity: "10", valueMinor: 50000, offsetAccountId: acc("3000"), reason: "Opening" });
  const rc = data.reasonCodes.find((r) => r.code === "ISSUE");
  await call("/workflows/adjustment", { companyId: C, itemId: spare.id, warehouseId: data.warehouses[0].id, date: "2026-05-03", quantity: "-2", reasonCodeId: rc.id, reason: "Forklift repair" });
  await load();
  assert.equal(glBal("6000"), 10000);

  // Master import: preview with errors rolls back; a clean file commits.
  const bad = await call("/import/masters", { companyId: C, kind: "customers", records: [{ code: "C-1", name: "One", classCode: "THIRD", creditLimit: "250,000.00" }, { code: "C-2", name: "Two", classCode: "NOPE" }], preview: true });
  assert.equal(bad.errors, 1);
  assert.match(bad.results[1].message, /does not exist/);
  await load();
  assert.ok(!data.customers.some((c) => c.code === "C-1"), "preview saves nothing");
  const ok = await call("/import/masters", { companyId: C, kind: "customers", records: [{ code: "C-1", name: "One", classCode: "THIRD", creditLimit: "250,000.00", writeOffAllowed: "Yes" }], preview: false, fileName: "customers.xlsx" });
  assert.equal(ok.committed, true);
  await load();
  const c1 = data.customers.find((c) => c.code === "C-1");
  assert.equal(c1.creditLimitMinor, 25000000);
  assert.equal(c1.writeOffAllowed, true);
  const opening = await call("/import/masters", { companyId: C, kind: "assets", preview: false, records: [{ name: "Forklift", classCode: "COMP", date: "2025-04-01", cost: "1,200,000", accumulatedDepreciation: "600000", openingThroughDate: "2026-03-31", usefulLifeMonths: "24", offsetAccountCode: "3000" }] });
  assert.equal(opening.committed, true, JSON.stringify(opening.results));
  await load();
  const fork = data.assets.find((a) => a.name === "Forklift");
  assert.equal(fork.accumulatedMinor, 60000000);
  const p2 = await call(`/fa/depreciation-preview?companyId=${C}&period=2026-04`);
  assert.equal(p2.rows.find((r) => r.assetId === fork.id).amountMinor, 5000000); // 600,000 over the remaining 12 months
  const accts = await call("/import/masters", { companyId: C, kind: "accounts", preview: false, records: [{ code: "6800", name: "Warehouse insurance", accountType: "EXPENSE", reportGroup: "ADMIN_EXPENSE" }] });
  assert.equal(accts.committed, true);

  // Attachments on any record.
  const file = Buffer.from("supplier invoice scan").toString("base64");
  const att = await call("/attachments", { companyId: C, entityKind: "assets", entityId: laptop.id, fileName: "invoice.pdf", mimeType: "application/pdf", dataBase64: file });
  assert.equal(att.dataBase64, undefined);
  const list = await call(`/attachments?companyId=${C}&kind=assets&id=${laptop.id}`);
  assert.equal(list.length, 1);
  const dl = await call(`/attachments/${att.id}/file?companyId=${C}`);
  assert.equal(dl.dataBase64, file);
  await call(`/attachments/${att.id}/remove`, { companyId: C });
  assert.equal((await call(`/attachments?companyId=${C}&kind=assets&id=${laptop.id}`)).length, 0);
});

test("AR invoices import from a spreadsheet as grouped drafts", async () => {
  await load();
  const recs = [
    { invoiceRef: "IMP-1", customerCode: "C-1", date: "2026-07-10", itemCode: "STORAGE", description: "Pallet storage July", quantity: "120", unitPrice: "450" },
    { invoiceRef: "IMP-1", customerCode: "C-1", date: "2026-07-10", itemCode: "STORAGE", description: "Handling", quantity: "10", unitPrice: "1,000" },
    { invoiceRef: "IMP-2", customerCode: "C-REL", date: "2026-07-11", itemCode: "STORAGE", quantity: "1", unitPrice: "5000" },
  ];
  const pre = await call("/import/masters", { companyId: C, kind: "arInvoices", records: recs, preview: true });
  assert.equal(pre.errors, 0, JSON.stringify(pre.results));
  const done = await call("/import/masters", { companyId: C, kind: "arInvoices", records: recs, preview: false, fileName: "wms-july.xlsx" });
  assert.equal(done.invoices, 2);
  await load();
  const inv = data.documents.filter((x) => x.kind === "AR_INVOICE" && /wms-july/.test(x.notes || ""));
  assert.equal(inv.length, 2);
  assert.equal(inv.find((x) => x.lines.length === 2).netMinor, 6400000);
  assert.ok(inv.every((x) => x.status === "DRAFT"));
});
