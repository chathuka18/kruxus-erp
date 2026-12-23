// ByteFix retail checks for the 2.1 test pack: locations as stores, serials,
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
test("ByteFix retail: locations, serials, POS, tax", async () => {
  await as(host, "/tenants", { setupMode: "STANDARD", code: "bytefix", name: "ByteFix Computers", companyName: "ByteFix Computers (Pvt) Ltd", baseCurrency: "LKR", adminName: "Sahan Gunawardena", adminEmail: "sahan@bytefix.test", adminPassword: "Bfc-admin-2026-x", maxUsers: 10, maxCompanies: 1 });
  const A = await login("sahan@bytefix.test", "Bfc-admin-2026-x", "bytefix");
  const C = 1;
  await as(A, "/erp/upgrade", { companyId: C });
  await as(A, "/features", { companyId: C, enablePos: true, enableBatches: true, enableInventory: true });
  await as(A, "/data/periods", { companyId: C, code: "2026-12", name: "December 2026", startDate: "2026-12-01", endDate: "2026-12-31" });
  const acc = async (code, name, accountType, normalBalance, isCashAccount = false) => as(A, "/data/accounts", { companyId: C, code, name, accountType, normalBalance, isCashAccount });
  await acc("1015", "Commercial Bank current", "ASSET", "DEBIT", true);
  await acc("1020", "Card clearing", "ASSET", "DEBIT", true);
  await acc("1030", "POS till Colombo", "ASSET", "DEBIT", true);
  await acc("6510", "Rent", "EXPENSE", "DEBIT");
  let w = await as(A, "/workspace?companyId=" + C);
  out.defaultStores = w.warehouses.map((x) => x.code);
  const a = (code) => w.accounts.find((x) => x.code === code).id;
  const wh = {};
  for (const [code, storeType] of [["CMB-SR", "GENERAL"], ["CMB-ST-A", "GENERAL"], ["CMB-ST-B", "GENERAL"], ["CMB-QC", "GENERAL"]]) wh[code] = (await as(A, "/data/warehouses", { companyId: C, code, name: code, storeType, isActive: true })).id;
  const tax = {};
  for (const [code, bp, mode, cat] of [["VAT18", 1800, "EXCLUSIVE", "VAT"], ["VAT18I", 1800, "INCLUSIVE", "VAT"], ["VAT0", 0, "EXCLUSIVE", "VAT"], ["EXEMPT", 0, "EXCLUSIVE", "EXEMPT"]]) tax[code] = (await as(A, "/data/taxRates", { companyId: C, code, name: code, rateBasisPoints: bp, pricingMode: mode, taxCategory: cat, outputAccountId: a("2100"), inputAccountId: a("1300") })).id;
  const item = async (code, serial, hv, price) => as(A, "/data/items", { companyId: C, code, name: code, itemType: "STOCK", unitOfMeasure: "PCS", taxRateId: tax.VAT18, trackingMode: serial ? "SERIAL" : "NONE", highValue: hv, salesPriceMinor: rs(price) });
  const dell = await item("LT-DEL-L5540", true, false, 339000), asus = await item("LT-ASU-VB15", true, false, 168000), mon = await item("MN-DEL-P2423", true, false, 64500);
  const kb = await item("KB-LOG-MK270", false, false, 9500), ms = await item("MS-LOG-M185", false, false, 3950), bag = await item("BAG-15", false, false, 5500);
  const open = (it, store, qty, cost, tags) => as(A, "/workflows/adjustment", { companyId: C, itemId: it.id, warehouseId: wh[store], date: "2026-12-01", quantity: String(qty), valueMinor: rs(cost * qty), offsetAccountId: a("3900"), reason: "Opening stock", opening: true, tags: tags?.map((tag) => ({ tag, quantity: "1" })) });
  await open(dell, "CMB-ST-A", 2, 282500, ["DL5540-0001", "DL5540-0002"]);
  await open(asus, "CMB-SR", 1, 136500, ["ASVB-0001"]);
  await open(mon, "CMB-ST-B", 1, 51500, ["DP24-0001"]);
  await open(kb, "CMB-SR", 10, 6850); await open(ms, "CMB-SR", 20, 2650); await open(bag, "CMB-SR", 12, 3200);
  await as(A, "/workflows/transfer", { companyId: C, itemId: dell.id, fromWarehouseId: wh["CMB-ST-A"], toWarehouseId: wh["CMB-SR"], quantity: "1", date: "2026-12-03", tags: [{ tag: "DL5540-0001", quantity: "1" }] });
  const walk = await as(A, "/data/customers", { companyId: C, code: "C0001", name: "Walk-in Customer - Colombo", termsDays: 0 });
  const se = await as(A, "/data/posSessions", { companyId: C, register: "CMB-REG1", date: "2026-12-10", warehouseId: wh["CMB-SR"], cashAccountId: a("1030"), openingMinor: rs(25000) });
  const p3 = await as(A, "/data/posSales", { companyId: C, sessionId: se.id, partyId: walk.id, date: "2026-12-10", lines: [{ itemId: dell.id, quantity: "1", unitPriceMinor: rs(339000), taxRateId: tax.VAT18, tags: [{ tag: "DL5540-0001", quantity: "1" }] }, { itemId: bag.id, quantity: "1", unitPriceMinor: rs(5500), taxRateId: tax.VAT18 }], tenders: [{ cashAccountId: a("1020"), amountMinor: rs(406510), paymentMethod: "CARD" }] });
  assert.equal(p3.totalMinor, rs(406510));
  w = await as(A, "/workspace?companyId=" + C);
  out.taxInv = w.documents.filter((d) => d.taxInvoiceNumber).map((d) => d.taxInvoiceNumber);
  const p4 = await as(A, "/data/posSales", { companyId: C, sessionId: se.id, partyId: walk.id, date: "2026-12-10", lines: [{ itemId: asus.id, quantity: "1", unitPriceMinor: rs(168000), taxRateId: tax.VAT18, tags: [{ tag: "ASVB-0001", quantity: "1" }] }, { itemId: kb.id, quantity: "1", unitPriceMinor: rs(9500), taxRateId: tax.VAT18 }], tenders: [{ cashAccountId: a("1030"), amountMinor: rs(20000), paymentMethod: "CASH" }, { cashAccountId: a("1020"), amountMinor: rs(189450), paymentMethod: "CARD" }] });
  assert.equal(p4.totalMinor, rs(209450));
  const p5 = await as(A, "/data/posSales", { companyId: C, sessionId: se.id, partyId: walk.id, date: "2026-12-10", lines: [{ itemId: ms.id, quantity: "1", unitPriceMinor: rs(4661), taxRateId: tax.VAT18I }], tenders: [{ cashAccountId: a("1030"), amountMinor: rs(4661), paymentMethod: "CASH" }] });
  assert.equal(p5.totalMinor, rs(4661));
  const d5 = (await as(A, "/workspace?companyId=" + C)).documents.find((d) => d.id === p5.documentId);
  out.inclusive = { net: d5.lines[0].netMinor, tax: d5.lines[0].taxMinor };
  // serial that is not in the session's location
  const bad = await request(app).post("/api/v1/data/posSales").set("Authorization", "Bearer " + A).set("Idempotency-Key", randomUUID()).send({ companyId: C, sessionId: se.id, partyId: walk.id, date: "2026-12-10", lines: [{ itemId: dell.id, quantity: "1", unitPriceMinor: rs(339000), taxRateId: tax.VAT18, tags: [{ tag: "DL5540-0002", quantity: "1" }] }], tenders: [{ cashAccountId: a("1030"), amountMinor: rs(400020), paymentMethod: "CASH" }] });
  out.wrongLocation = [bad.status, bad.body.error || bad.body.message];
  await as(A, `/actions/posSessions/${se.id}/close`, { companyId: C, date: "2026-12-10", countedMinor: rs(49645) }, "post", 400); // variance without reason
  const closed = await as(A, `/actions/posSessions/${se.id}/close`, { companyId: C, date: "2026-12-10", countedMinor: rs(49645), reason: "Short by Rs 16, coins" });
  out.close = { expected: closed.expectedMinor, variance: closed.varianceMinor };
  const se2 = await as(A, "/data/posSessions", { companyId: C, register: "CMB-REG1", date: "2026-12-15", warehouseId: wh["CMB-SR"], cashAccountId: a("1030"), openingMinor: rs(25000) });
  const ret = await as(A, "/data/posReturns", { companyId: C, documentId: p4.documentId, sessionId: se2.id, date: "2026-12-15", reason: "Customer changed mind", lines: [{ lineIndex: 0, quantity: "1", tags: [{ tag: "ASVB-0001", quantity: "1" }] }] });
  out.refund = ret.tenders;
  w = await as(A, "/workspace?companyId=" + C);
  out.asvbAt = w.stockTags.filter((t) => t.tag === "ASVB-0001" && t.quantity4 > 0).map((t) => w.warehouses.find((x) => x.id === t.warehouseId).code);
  await as(A, "/workflows/transfer", { companyId: C, itemId: asus.id, fromWarehouseId: wh["CMB-SR"], toWarehouseId: wh["CMB-QC"], quantity: "1", date: "2026-12-15", tags: [{ tag: "ASVB-0001", quantity: "1" }] });
  // store keeper cannot write off a high-value item
  const mal = await as(A, "/users", { companyId: C, email: "malith@bytefix.test", fullName: "Malith", password: "Bfc-user-2026-xx", role: "STAFF", permissions: [] });
  w = await as(A, "/workspace?companyId=" + C);
  await as(A, `/access/users/${mal.id}`, { companyId: C, roleIds: [w.roles.find((r) => r.code === "STORE_KEEPER").id] });
  const M = await login("malith@bytefix.test", "Bfc-user-2026-xx", "bytefix");
  const wo = await request(app).post("/api/v1/workflows/adjustment").set("Authorization", "Bearer " + M).set("Idempotency-Key", randomUUID()).send({ companyId: C, itemId: asus.id, warehouseId: wh["CMB-QC"], date: "2026-12-21", quantity: "-1", offsetAccountId: a("6100"), reason: "Damaged", tags: [{ tag: "ASVB-0001", quantity: "1" }] });
  out.storeKeeperWriteOff = wo.status;
  const mwo = await request(app).post("/api/v1/workflows/adjustment").set("Authorization", "Bearer " + M).set("Idempotency-Key", randomUUID()).send({ companyId: C, itemId: mon.id, warehouseId: wh["CMB-ST-B"], date: "2026-12-21", quantity: "-1", offsetAccountId: a("6100"), reason: "Damaged", tags: [{ tag: "DP24-0001", quantity: "1" }] });
  out.storeKeeperMonitorWriteOff = [mwo.status, mwo.body.error];
  const grnTry = await request(app).post("/api/v1/data/fulfillments").set("Authorization", "Bearer " + M).set("Idempotency-Key", randomUUID()).send({ companyId: C });
  out.storeKeeperGrn = grnTry.status;
  // rent with WHT, cheque amount net of WHT
  const boc = await as(A, "/data/bankAccounts", { companyId: C, code: "BNK-COM-CUR", name: "Commercial Bank current", accountNumber: "1001234567", glAccountId: a("1015"), bankName: "Commercial Bank", chequeLayoutId: w.chequeLayouts[0].id });
  await as(A, "/bank/settings", { companyId: C, bankAccountId: boc.id, version: boc.version, nextChequeNumber: "200001", lastChequeNumber: "200050", reason: "Cheque book" });
  const land = await as(A, "/data/suppliers", { companyId: C, code: "S1009", name: "Capital Properties (Pvt) Ltd", termsDays: 5 });
  const rent = await as(A, "/data/documents", { companyId: C, kind: "AP_BILL", partyId: land.id, date: "2026-12-01", dueDate: "2026-12-06", externalRef: "RENT-DEC", warehouseId: wh["CMB-ST-B"], lines: [{ description: "Rent December", accountId: a("6510"), quantity: "1", unitPriceMinor: rs(250000), taxRateId: tax.EXEMPT }] });
  await as(A, `/actions/documents/${rent.id}/post`, { companyId: C });
  const pay = await as(A, "/data/settlements", { companyId: C, kind: "AP_PAYMENT", partyId: land.id, date: "2026-12-05", cashAccountId: a("1015"), amountMinor: rs(250000), withholdingMinor: rs(25000), withholdingAccountId: a("2350"), paymentMethod: "CHEQUE", allocations: [{ documentId: rent.id, amountMinor: rs(250000) }] });
  const cd = await as(A, `/cheques/data?companyId=${C}&sourceType=settlements&id=${pay.id}`);
  out.cheque = [cd.chequeNumber, cd.amountFigures, cd.amountWords];
  console.log("OUT " + JSON.stringify(out));
});
