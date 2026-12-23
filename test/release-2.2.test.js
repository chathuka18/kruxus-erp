// KRUXUS 2.2: bins inside warehouses, adjustment approvals, store-keeper GRN, VAT split and SSCL.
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
const tag = (t) => [{ tag: t, quantity: "1" }];
async function raw(t, path, body) {
  return request(app).post("/api/v1" + path).set("Authorization", "Bearer " + t).set("Idempotency-Key", randomUUID()).send(body);
}
test("2.2 bins, adjustment approvals, GRN by store keeper, VAT split, SSCL", async () => {
  await as(host, "/tenants", { setupMode: "STANDARD", code: "bins22", name: "Bins test", companyName: "Bins Test (Pvt) Ltd", baseCurrency: "LKR", adminName: "Admin", adminEmail: "a@bins.test", adminPassword: "Bins-admin-2026-x" });
  const A = await login("a@bins.test", "Bins-admin-2026-x", "bins22");
  const C = 1;
  await as(A, "/erp/upgrade", { companyId: C });
  await as(A, "/features", { companyId: C, enablePos: true, enableBatches: true, enableApprovalMaps: true });
  await as(A, "/data/periods", { companyId: C, code: "2026-12", name: "Dec", startDate: "2026-12-01", endDate: "2026-12-31" });
  await as(A, "/data/accounts", { companyId: C, code: "1030", name: "Till", accountType: "ASSET", normalBalance: "DEBIT", isCashAccount: true });
  let w = await as(A, "/workspace?companyId=" + C);
  const a = (c) => w.accounts.find((x) => x.code === c).id;
  assert.ok(w.accounts.find((x) => x.code === "6720") && w.accounts.find((x) => x.code === "2360"), "SSCL accounts seeded");
  const cmb = (await as(A, "/data/warehouses", { companyId: C, code: "CMB", name: "Colombo", storeType: "GENERAL" })).id;
  const kdy = (await as(A, "/data/warehouses", { companyId: C, code: "KDY", name: "Kandy", storeType: "GENERAL" })).id;
  const vat = (await as(A, "/data/taxRates", { companyId: C, code: "VAT18", name: "VAT", rateBasisPoints: 1800, pricingMode: "EXCLUSIVE", taxCategory: "VAT", outputAccountId: a("2100"), inputAccountId: a("1300") })).id;
  const vat0 = (await as(A, "/data/taxRates", { companyId: C, code: "VAT0", name: "Zero", rateBasisPoints: 0, pricingMode: "EXCLUSIVE", taxCategory: "VAT", outputAccountId: a("2100"), inputAccountId: a("1300") })).id;
  const ex = (await as(A, "/data/taxRates", { companyId: C, code: "EXEMPT", name: "Exempt", rateBasisPoints: 0, pricingMode: "EXCLUSIVE", taxCategory: "EXEMPT", outputAccountId: a("2100"), inputAccountId: a("1300") })).id;
  const dell = await as(A, "/data/items", { companyId: C, code: "LT-DEL", name: "Dell", itemType: "STOCK", unitOfMeasure: "PCS", taxRateId: vat, trackingMode: "SERIAL", salesPriceMinor: rs(339000) });
  const ms = await as(A, "/data/items", { companyId: C, code: "MS", name: "Mouse", itemType: "STOCK", unitOfMeasure: "PCS", taxRateId: vat, salesPriceMinor: rs(3950) });
  const open = (it, n, cost, tags) => as(A, "/workflows/adjustment", { companyId: C, itemId: it.id, warehouseId: cmb, date: "2026-12-01", quantity: String(n), valueMinor: rs(cost * n), offsetAccountId: a("3900"), reason: "Opening", opening: true, tags });
  await open(dell, 3, 282500, [...tag("DL-1"), ...tag("DL-2"), ...tag("DL-3")]);
  await open(ms, 20, 2650);
  // bins: the first bin adopts the stock already in the warehouse
  const bin = async (code, binType, pickOrder, wh = cmb) => (await as(A, "/data/bins", { companyId: C, warehouseId: wh, code, name: code, binType, pickOrder })).id;
  const RCV = await bin("RCV", "RECEIVING", 90), DISP = await bin("SR-DISPLAY", "DISPLAY", 10), WALL = await bin("SR-WALL", "DISPLAY", 20), STA = await bin("ST-A", "STORAGE", 50), QC = await bin("QC", "QC", 99);
  const KSR = await bin("K-SR", "DISPLAY", 10, kdy);
  let bs = await as(A, `/bins/stock?companyId=${C}&warehouseId=${cmb}`);
  assert.deepEqual(bs.map((r) => `${r.binCode}:${r.itemCode}:${r.serialOrLot}:${r.quantity}`).sort(), ["RCV:LT-DEL:DL-1:1", "RCV:LT-DEL:DL-2:1", "RCV:LT-DEL:DL-3:1", "RCV:MS::20"]);
  const mv = (item, from, to, q, tags) => as(A, "/workflows/bin-move", { companyId: C, itemId: item.id, warehouseId: cmb, fromBinId: from, toBinId: to, quantity: String(q), date: "2026-12-02", tags, reason: "Put-away" });
  await mv(dell, RCV, DISP, 1, tag("DL-1"));
  await mv(dell, RCV, STA, 2, [...tag("DL-2"), ...tag("DL-3")]);
  await mv(ms, RCV, WALL, 20);
  const wrong = await raw(A, "/workflows/bin-move", { companyId: C, itemId: dell.id, warehouseId: cmb, fromBinId: STA, toBinId: QC, quantity: "1", date: "2026-12-02", tags: tag("DL-1") });
  assert.equal(wrong.status, 409);
  assert.equal((await as(A, `/bins/stock?companyId=${C}&tag=DL-1`))[0].binCode, "SR-DISPLAY");
  // POS on the whole Colombo warehouse can sell a unit from rack ST-A; mice auto-picked from the wall
  const walk = await as(A, "/data/customers", { companyId: C, code: "C0001", name: "Walk-in", termsDays: 0 });
  const se = await as(A, "/data/posSessions", { companyId: C, register: "REG1", date: "2026-12-10", warehouseId: cmb, cashAccountId: a("1030"), openingMinor: rs(25000) });
  const sale = await as(A, "/data/posSales", { companyId: C, sessionId: se.id, partyId: walk.id, date: "2026-12-10", lines: [{ itemId: dell.id, quantity: "1", unitPriceMinor: rs(339000), taxRateId: vat, tags: tag("DL-2") }, { itemId: ms.id, quantity: "2", unitPriceMinor: rs(3950), taxRateId: vat }], tenders: [{ cashAccountId: a("1030"), amountMinor: rs(409342), paymentMethod: "CASH" }] });
  bs = await as(A, `/bins/stock?companyId=${C}&warehouseId=${cmb}`);
  assert.equal(bs.find((r) => r.binCode === "SR-WALL").quantity, 18);
  assert.ok(!bs.some((r) => r.serialOrLot === "DL-2"));
  // return lands in RECEIVING; move to QC; QC is never picked automatically
  await as(A, "/data/posReturns", { companyId: C, documentId: sale.documentId, sessionId: se.id, date: "2026-12-11", reason: "Changed mind", lines: [{ lineIndex: 0, quantity: "1", tags: tag("DL-2") }] });
  assert.equal((await as(A, `/bins/stock?companyId=${C}&tag=DL-2`))[0].binCode, "RCV");
  await as(A, "/workflows/bin-move", { companyId: C, itemId: dell.id, warehouseId: cmb, fromBinId: RCV, toBinId: QC, quantity: "1", date: "2026-12-11", tags: tag("DL-2") });
  const qcSale = await raw(A, "/data/posSales", { companyId: C, sessionId: se.id, partyId: walk.id, date: "2026-12-11", lines: [{ itemId: dell.id, quantity: "1", unitPriceMinor: rs(339000), taxRateId: vat, tags: tag("DL-2") }], tenders: [{ cashAccountId: a("1030"), amountMinor: rs(400020), paymentMethod: "CASH" }] });
  assert.equal(qcSale.status, 409);
  assert.match(JSON.stringify(qcSale.body), /QC/);
  // transfer between warehouses into a named bin
  await as(A, "/workflows/transfer", { companyId: C, itemId: dell.id, fromWarehouseId: cmb, toWarehouseId: kdy, quantity: "1", date: "2026-12-12", fromBinId: DISP, toBinId: KSR, tags: tag("DL-1") });
  assert.equal((await as(A, `/bins/stock?companyId=${C}&tag=DL-1`))[0].binCode, "K-SR");
  // a bin with stock cannot be deactivated
  w = await as(A, "/workspace?companyId=" + C);
  const wallRec = w.bins.find((x) => x.id === WALL);
  const deact = await request(app).put(`/api/v1/data/bins/${WALL}`).set("Authorization", "Bearer " + A).set("Idempotency-Key", randomUUID()).send({ companyId: C, ...wallRec, isActive: false });
  assert.notEqual(deact.status, 200);

  // adjustment approvals
  const fin = await as(A, "/users", { companyId: C, email: "f@bins.test", fullName: "Finance", password: "Bins-user-2026-xx", role: "STAFF", permissions: [] });
  const sk = await as(A, "/users", { companyId: C, email: "s@bins.test", fullName: "Stores", password: "Bins-user-2026-xx", role: "STAFF", permissions: [] });
  const role = (c) => w.roles.find((r) => r.code === c).id;
  await as(A, `/access/users/${fin.id}`, { companyId: C, roleIds: [role("FINANCE_MANAGER")] });
  await as(A, `/access/users/${sk.id}`, { companyId: C, roleIds: [role("STORE_KEEPER")] });
  const F = await login("f@bins.test", "Bins-user-2026-xx", "bins22"), S = await login("s@bins.test", "Bins-user-2026-xx", "bins22");
  await as(A, "/data/approvalMaps", { companyId: C, code: "ADJ", name: "Stock adjustments", documentType: "STOCK_ADJUSTMENT", steps: [{ name: "Finance", roleId: role("FINANCE_MANAGER"), mode: "ANY" }] });
  const direct = await raw(S, "/workflows/adjustment", { companyId: C, itemId: ms.id, warehouseId: cmb, date: "2026-12-20", quantity: "-1", offsetAccountId: a("6100"), reason: "Lost" });
  assert.equal(direct.status, 409);
  const req1 = await as(S, "/data/stockAdjustments", { companyId: C, itemId: ms.id, warehouseId: cmb, binId: WALL, date: "2026-12-20", quantity: "-1", offsetAccountId: a("6100"), reason: "Count shortage" });
  assert.equal(req1.estimatedValueMinor, -rs(2650));
  await as(S, `/actions/stockAdjustments/${req1.id}/post`, { companyId: C }, "post", 409);
  const ap = await as(S, "/workflows/approval", { companyId: C, entityType: "ADJUSTMENT", entityId: req1.id });
  await as(S, `/actions/approvals/${ap.id}/decide`, { companyId: C, decision: "APPROVE" }, "post", 403);
  await as(F, `/actions/approvals/${ap.id}/decide`, { companyId: C, decision: "APPROVE" });
  const posted = await as(S, `/actions/stockAdjustments/${req1.id}/post`, { companyId: C });
  assert.equal(posted.status, "POSTED");
  bs = await as(A, `/bins/stock?companyId=${C}&warehouseId=${cmb}`);
  assert.equal(bs.find((r) => r.binCode === "SR-WALL").quantity, 17);

  // store keeper posts a goods receipt (no purchasing role)
  const sup = await as(A, "/data/suppliers", { companyId: C, code: "S1", name: "Supplier", termsDays: 30 });
  const po = await as(A, "/data/orders", { companyId: C, kind: "PURCHASE", partyId: sup.id, date: "2026-12-05", warehouseId: cmb, lines: [{ itemId: ms.id, quantity: "10", unitPriceMinor: rs(2650), taxRateId: vat }] });
  await as(A, `/actions/orders/${po.id}/confirm`, { companyId: C });
  await as(S, "/data/fulfillments", { companyId: C, orderId: po.id, date: "2026-12-21", dueDate: "2026-12-21", warehouseId: cmb, binId: STA, lines: [{ lineIndex: 0, quantity: "10" }] });
  bs = await as(A, `/bins/stock?companyId=${C}&warehouseId=${cmb}`);
  assert.equal(bs.find((r) => r.binCode === "ST-A" && r.itemCode === "MS").quantity, 10);
  await as(S, "/data/orders", { companyId: C, kind: "PURCHASE", partyId: sup.id, date: "2026-12-05", warehouseId: cmb, lines: [{ itemId: ms.id, quantity: "1", unitPriceMinor: 100 }] }, "post", 403);

  // VAT split and SSCL
  const exp = await as(A, "/data/customers", { companyId: C, code: "C2", name: "Export", termsDays: 30 });
  const inv = await as(A, "/data/documents", { companyId: C, kind: "AR_INVOICE", partyId: exp.id, date: "2026-12-22", dueDate: "2027-01-21", warehouseId: cmb, lines: [{ itemId: ms.id, quantity: "5", unitPriceMinor: rs(3950), taxRateId: vat0 }, { description: "Warranty", accountId: a("4000"), quantity: "1", unitPriceMinor: rs(12000), taxRateId: ex }] });
  await as(A, `/actions/documents/${inv.id}/post`, { companyId: C });
  const sum = (await as(A, `/reports/datasets/vatSummary?companyId=${C}&from=2026-12-01&to=2026-12-31`)).find((r) => r.month === "2026-12");
  assert.equal(sum.zeroRatedSalesMinor, rs(19750));
  assert.equal(sum.exemptSalesMinor, rs(12000));
  assert.equal(sum.turnoverMinor, rs(346900 + 19750 + 12000) - rs(339000)); // returned laptop credited
  const acc = await as(A, "/workflows/sscl-accrual", { companyId: C, month: "2026-12", date: "2026-12-31" });
  assert.equal(acc.amountMinor, Math.round(sum.turnoverMinor * 250 / 10000));
  await as(A, "/workflows/sscl-accrual", { companyId: C, month: "2026-12", date: "2026-12-31" }, "post", 409);
});
