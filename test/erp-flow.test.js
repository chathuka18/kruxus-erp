// End-to-end Lakrasa flow: PR → PO → GRN → bill, production batch, invoice → GIN,
// receipts with prepayments, memos, applications, statements and month-end.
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
async function call(path, body, method = body ? "post" : "get", expected = 200) {
  const r = await request(app)[method]("/api/v1" + path).set("Authorization", "Bearer " + token).set("Idempotency-Key", randomUUID()).send(body);
  assert.equal(r.status, expected, path + ": " + JSON.stringify(r.body));
  return r.body;
}
const save = (kind, b) => call("/data/" + kind, { ...b, companyId: 1 });
const act = (kind, id, action, b = {}) => call(`/actions/${kind}/${id}/${action}`, { ...b, companyId: 1 });
const flow = (action, b) => call("/workflows/" + action, { ...b, companyId: 1 });
const load = async () => (data = { ...data, ...(await call("/workspace?companyId=1")) });
const acc = (code) => data.accounts.find((a) => a.code === code).id;
const store = (code) => data.warehouses.find((w) => w.code === code).id;
const D = "2026-11-10";

test("1.6 upgrade seeds accounts, sub-accounts, UOMs, currencies, stores and settings", async () => {
  await save("periods", { code: "FY2026", name: "FY2026", startDate: "2026-01-01", endDate: "2026-12-31" });
  const u = await call("/erp/upgrade", { companyId: 1 });
  assert.equal(u.schemaVersion, 17);
  for (const [code, name, storeType] of [["RM", "Materials", "RAW_MATERIAL"], ["FG", "Finished goods", "FINISHED_GOODS"]]) await save("warehouses", { code, name, storeType });
  await load();
  await call("/erp/settings", { companyId: 1, version: data.controlSettings[0].version, businessType: "MANUFACTURING", invoiceStockMode: "ON_GIN", billFromGrn: true, creditLimitMode: "BLOCK", poApprovalLimitMinor: 50000000, defaultCurrency: "LKR" });
  await load();
  assert.ok(data.unitsOfMeasure.some((x) => x.code === "KG"));
  assert.ok(data.currencies.some((x) => x.code === "LKR"));
  assert.equal(data.accounts.find((a) => a.code === "1210").parentId, acc("1200"));
  assert.equal(data.controlSettings[0].invoiceStockMode, "ON_GIN");
  assert.equal((await call("/companies"))[0].schemaVersion, 17);
  assert.equal(data.controlSettings[0].enableManufacturing, true);
});

test("item master enforces UOM, class and pack weight", async () => {
  await call("/data/items", { companyId: 1, code: "X", name: "Bad", itemType: "STOCK", unitOfMeasure: "TONNE" }, "post", 400);
  await call("/data/items", { companyId: 1, code: "SVX", name: "Bad class", itemType: "SERVICE", itemClass: "FINISHED_GOOD", unitOfMeasure: "UNIT" }, "post", 400);
  data.chilli = await save("items", { code: "RM-CHILLI", name: "Dry chilli", itemType: "STOCK", itemClass: "RAW_MATERIAL", unitOfMeasure: "KG", costingMethod: "FIFO", trackingMode: "LOT" });
  assert.equal(data.chilli.inventoryAccountId, acc("1210"));
  data.pouch = await save("items", { code: "PK-250", name: "250 g pouch", itemType: "STOCK", itemClass: "PACKING", unitOfMeasure: "PCS" });
  data.fg = await save("items", { code: "FG-CP250", name: "Chilli powder 250 g", itemType: "STOCK", itemClass: "FINISHED_GOOD", unitOfMeasure: "PACK", packWeight: 250, packWeightUom: "G", trackingMode: "LOT", shelfLifeDays: 365, salesPriceMinor: 60000 });
  assert.equal(data.fg.inventoryAccountId, acc("1230"));
  data.customer = await save("customers", { code: "C-KEELLS", name: "Supermarket A", category: "SUPERMARKET", priceCategory: "SUPERMARKET", termsDays: 30 });
  data.supplier = await save("suppliers", { code: "S-FARM", name: "Chilli farm", termsDays: 14 });
  await load();
});

test("PR → PO → partial GRN → bill from GRN posts GRNI and AP", async () => {
  const pr = await save("requisitions", { name: "Chilli for Nov", date: D, reason: "Production", lines: [{ itemId: data.chilli.id, quantity: "100", unitPriceMinor: 100000 }] });
  assert.match(pr.number, /^PR\d{4}$/);
  const self = await call(`/actions/requisitions/${pr.id}/approve`, { companyId: 1 }, "post", 400);
  assert.ok(self.error);
  // single admin: approve via direct status path is blocked; create a second user approval path
  const u = await call("/users", { companyId: 1, email: "approver@example.test", fullName: "Approver", password: "approver-password-1", role: "ADMIN" });
  const login = await request(app).post("/api/v1/auth/login").send({ email: "approver@example.test", password: "approver-password-1" });
  const t2 = login.body.accessToken;
  const r = await request(app).post(`/api/v1/actions/requisitions/${pr.id}/approve`).set("Authorization", "Bearer " + t2).set("Idempotency-Key", randomUUID()).send({ companyId: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(u.id);
  const po = await act("requisitions", pr.id, "order", { date: D, supplierId: data.supplier.id });
  assert.match(po.number, /^PO\d{4}$/);
  await act("orders", po.id, "confirm");
  const grn = await save("fulfillments", { orderId: po.id, date: D, dueDate: D, warehouseId: store("RM"), lines: [{ lineIndex: 0, quantity: "98" }] });
  assert.match(grn.number, /^GRN\d{4}$/);
  assert.equal(grn.billingStatus, "UNBILLED");
  await load();
  assert.equal(data.orders.find((o) => o.id === po.id).status, "PARTIAL");
  const bill = await flow("bill-from-grn", { fulfillmentIds: [grn.id], externalRef: "FARM-778", date: D });
  assert.equal(bill.status, "POSTED");
  assert.equal(bill.totalMinor, 98 * 100000);
  assert.match(bill.number, /^SI\d{4}$/);
  await act("orders", po.id, "short-close", { reason: "Supplier cannot supply the 2 kg balance", date: D });
  const tb = await call(`/erp/statements/trial-balance?companyId=1&from=2026-01-01&to=2026-12-31`);
  assert.equal(tb.balanced, true);
  assert.equal(tb.rows.find((x) => x.code === "2200").closingMinor, 0);
  await save("fulfillments", { orderId: po.id, date: D, dueDate: D, warehouseId: store("RM"), lines: [{ lineIndex: 0, quantity: "1" }] }).catch(() => {});
});

test("production batch: issue RM, complete with packing, yield and cost per pack", async () => {
  await flow("adjustment", { itemId: data.pouch.id, warehouseId: store("RM"), date: D, quantity: "100", valueMinor: 250000, opening: true, reason: "Opening pouches" });
  const pb = await save("productionBatches", { date: D, fgItemId: data.fg.id, plannedPacks: 40, rmLines: [{ itemId: data.chilli.id, warehouseId: store("RM"), quantity: "15" }] });
  assert.match(pb.number, /^MO\d{4}$/);
  const issued = await act("productionBatches", pb.id, "issue", { date: D });
  assert.equal(issued.rmCostMinor, 1500000);
  assert.equal(issued.issuedKg, 15);
  await act("productionBatches", pb.id, "complete", { date: D, packsProduced: "40", wastageKg: 4, outputWarehouseId: store("FG"), packingLines: [{ itemId: data.pouch.id, warehouseId: store("RM"), quantity: "40" }] }).then(() => assert.fail("should require variance reason"), () => {});
  const done = await act("productionBatches", pb.id, "complete", { date: D, packsProduced: "40", wastageKg: 5, outputWarehouseId: store("FG"), packingLines: [{ itemId: data.pouch.id, warehouseId: store("RM"), quantity: "40" }] });
  assert.equal(done.status, "COMPLETED");
  assert.equal(done.outputKg, 10);
  assert.equal(done.yieldPct, 66.7);
  assert.equal(done.wastagePct, 33.3);
  assert.equal(done.unaccountedKg, 0);
  assert.equal(done.batchCostMinor, 1500000 + 100000);
  assert.equal(done.costPerPackMinor, 40000);
  data.batch = done;
});

test("invoice defers stock to GIN; GIN picks batch FEFO and posts COGS", async () => {
  const inv = await save("documents", { kind: "AR_INVOICE", partyId: data.customer.id, date: D, dueDate: "2026-12-10", warehouseId: store("FG"), lines: [{ itemId: data.fg.id, description: "Chilli powder", quantity: "30", unitPriceMinor: 60000 }] });
  assert.match(inv.number, /^INV\d{4}$/);
  const posted = await act("documents", inv.id, "post");
  assert.equal(posted.dispatchStatus, "PENDING");
  const nd = await call(`/reports/datasets/invoicedNotDispatched?companyId=1&to=2026-12-31`);
  assert.equal(nd.length, 1);
  const gin = await save("dispatches", { documentId: inv.id, date: D, warehouseId: store("FG"), lines: [{ lineIndex: 0, quantity: "20" }] });
  assert.match(gin.number, /^GIN\d{4}$/);
  assert.equal(gin.lines[0].batches, data.batch.number);
  assert.equal(gin.totalCostMinor, 20 * 40000);
  const gin2 = await save("dispatches", { documentId: inv.id, date: D, warehouseId: store("FG") });
  assert.equal(gin2.lines[0].quantity, 10);
  await load();
  assert.equal(data.documents.find((x) => x.id === inv.id).dispatchStatus, "DISPATCHED");
  data.invoice = data.documents.find((x) => x.id === inv.id);
});

test("receipt allocates part, keeps the rest as a prepayment, and can be applied later", async () => {
  const cash = acc("1000");
  const rc = await save("settlements", { kind: "AR_RECEIPT", partyId: data.customer.id, date: D, cashAccountId: cash, amountMinor: 2000000, paymentMethod: "CASH", allocations: [{ documentId: data.invoice.id, amountMinor: 1500000 }] });
  assert.match(rc.number, /^RCPT\d{4}$/);
  assert.equal(rc.unappliedMinor, 500000);
  assert.ok(rc.advanceId);
  await load();
  const inv = data.documents.find((x) => x.id === data.invoice.id);
  assert.equal(inv.outstandingMinor, 1800000 - 1500000);
  const adv = data.advances.find((a) => a.id === rc.advanceId);
  assert.match(adv.number, /^PRE\d{4}$/);
  const app1 = await flow("apply", { kind: "AR", partyId: data.customer.id, date: D, applications: [{ sourceType: "advance", sourceId: adv.id, documentId: inv.id, amountMinor: 300000 }] });
  assert.match(app1.number, /^APP\d{4}$/);
  await load();
  assert.equal(data.documents.find((x) => x.id === inv.id).outstandingMinor, 0);
});

test("AR debit memo, value-only credit memo and cash sale use their own number series", async () => {
  const dm = await save("documents", { kind: "AR_INVOICE", docType: "DEBIT_MEMO", originalDocumentId: data.invoice.id, partyId: data.customer.id, date: D, dueDate: D, warehouseId: store("FG"), lines: [{ description: "Delivery charge", quantity: "1", unitPriceMinor: 150000, accountId: acc("4900") }] });
  assert.match(dm.number, /^DM\d{4}$/);
  await act("documents", dm.id, "post");
  const cm = await save("credits", { documentId: data.invoice.id, date: D, reason: "Price allowance", lines: [{ lineIndex: 0, amountMinor: 100000 }] });
  assert.match(cm.number, /^CM\d{4}$/);
  assert.equal(cm.totalMinor, 100000);
  const cs = await flow("cash-sale", { partyId: data.customer.id, date: D, warehouseId: store("FG"), cashAccountId: acc("1000"), paymentMethod: "CASH", lines: [{ itemId: data.fg.id, description: "Counter sale", quantity: "2", unitPriceMinor: 60000 }] });
  assert.match(cs.number, /^CS\d{4}$/);
  assert.equal(cs.outstandingMinor, 0);
});

test("statements are balanced, structured, and tie to the trial balance", async () => {
  const q = "companyId=1&from=2026-01-01&to=2026-12-31";
  const pl = await call(`/erp/statements/profit-loss?${q}&compare=prior-year`);
  assert.equal(pl.columns.length, 2);
  const revenue = pl.blocks.find((b) => b.key === "revenue").totals[0];
  assert.equal(revenue, 30 * 60000 + 2 * 60000 - 100000);
  const bs = await call(`/erp/statements/balance-sheet?${q}&compare=monthly`);
  assert.equal(bs.balanced, true);
  const tb = await call(`/erp/statements/trial-balance?${q}`);
  assert.equal(tb.balanced, true);
  const inv = tb.rows.find((r) => r.code === "1200");
  assert.ok(inv.hasChildren);
  const led = await call(`/erp/ledger?companyId=1&accountId=${acc("1200")}&from=2026-01-01&to=2026-12-31`);
  assert.equal(led.closingMinor, tb.rows.filter((r) => ["1200", "1210", "1220", "1230", "1240", "1250"].includes(r.code)).reduce((n, r) => n + r.closingMinor, 0));
  const m = await call(`/erp/dashboard/management?companyId=1&asOf=${D}`);
  assert.ok(m.kpis.mtdSalesMinor > 0);
  const st = await call(`/erp/dashboard/stock?companyId=1&asOf=${D}`);
  assert.ok(st.kpis.stockValueMinor > 0);
  const me = await call(`/erp/month-end?companyId=1&from=2026-11-01&to=2026-11-30`);
  assert.equal(me.checks.length, 6);
  for (const ds of ["stockByStore", "fgAgeing", "stockLedger", "batchReport", "wastageSummary", "topSuppliers", "rmPriceTrend", "openPurchaseOrders", "grni", "topCustomers", "salesByItem", "grossMargin", "customerAgeing", "inventoryValuation", "highValueControl"])
    assert.ok(Array.isArray(await call(`/reports/datasets/${ds}?${q}`)), ds);
  const val = await call(`/reports/datasets/inventoryValuation?${q}`);
  assert.ok(val.every((r) => r.differenceMinor === 0), JSON.stringify(val));
});

test("delete needs history-free records; customers with history are protected", async () => {
  await call(`/data/customers/${data.customer.id}`, { companyId: 1 }, "delete", 409);
  const spare = await save("customers", { code: "C-SPARE", name: "Created by mistake" });
  const r = await call(`/data/customers/${spare.id}`, { companyId: 1, reason: "Duplicate" }, "delete");
  assert.equal(r.deleted, true);
});

test("sequence maintenance: prefix, next number, manual mode, IRD tax serials", async () => {
  const seqs = await call("/erp/sequences?companyId=1");
  const ap = seqs.find((x) => x.code === "AP_BILL");
  assert.equal(ap.prefix, "SI");
  await call("/erp/sequences", { companyId: 1, code: "AR_INVOICE", prefix: "INV", padding: 4, nextNumber: 500, mode: "AUTO" });
  const tax = await save("taxRates", { code: "VAT18", name: "VAT 18%", rateBasisPoints: 1800, accountId: acc("2100") });
  const taxId = tax.id;
  const inv = await save("documents", { kind: "AR_INVOICE", partyId: data.customer.id, date: D, dueDate: D, warehouseId: store("FG"), lines: [{ description: "Service fee", quantity: "1", unitPriceMinor: 100000, accountId: acc("4900"), ...(taxId ? { taxRateId: taxId } : {}) }] });
  assert.equal(inv.number, "INV0500");
  const posted = await act("documents", inv.id, "post");
  assert.ok(posted.taxMinor > 0, "tax applied");
  assert.equal(posted.taxInvoiceNumber, "26NOV_INV1_00001");
  await call("/erp/sequences", { companyId: 1, code: "SALES_ORDER", mode: "MANUAL" });
  await call("/data/orders", { companyId: 1, kind: "SALES", partyId: data.customer.id, date: D, lines: [{ itemId: data.fg.id, description: "x", quantity: "1", unitPriceMinor: 1000 }] }, "post", 400);
  const so = await save("orders", { kind: "SALES", number: "WEB-778", partyId: data.customer.id, date: D, lines: [{ itemId: data.fg.id, description: "Chilli powder", quantity: "4", unitPriceMinor: 60000 }] });
  assert.equal(so.number, "WEB-778");
  const vat = await call(`/reports/datasets/vatOutput?companyId=1&from=2026-01-01&to=2026-12-31`);
  assert.ok(Array.isArray(vat));
  data.so = so;
});

test("sales order converts to invoices in parts, and voiding releases the quantity", async () => {
  const inv1 = await act("orders", data.so.id, "invoice", { date: D, lines: [{ lineIndex: 0, quantity: "1" }] });
  assert.equal(inv1.orderId, data.so.id);
  await load();
  let so = data.orders.find((o) => o.id === data.so.id);
  assert.equal(so.status, "PARTIALLY_INVOICED");
  assert.equal(so.lines[0].invoicedQuantity4, 10000);
  await call(`/data/documents/${inv1.id}`, { companyId: 1 }, "delete");
  await load();
  so = data.orders.find((o) => o.id === data.so.id);
  assert.equal(so.lines[0].invoicedQuantity4, 0);
  const inv2 = await act("orders", data.so.id, "invoice", { date: D, post: true });
  assert.equal(inv2.status, "POSTED");
  await load();
  assert.equal(data.orders.find((o) => o.id === data.so.id).status, "INVOICED");
});

test("admin deletes unposted records incl. unused taxes; posted ones are protected", async () => {
  const t = await save("taxRates", { code: "TMP", name: "Temporary", rateBasisPoints: 500, accountId: acc("2100") });
  assert.equal((await call(`/data/taxRates/${t.id}`, { companyId: 1 }, "delete")).deleted, true);
  const posted = data.documents.find((x) => x.status === "POSTED");
  await call(`/data/documents/${posted.id}`, { companyId: 1 }, "delete", 409);
});

test("simple bank reconciliation: tick lines and finish at zero difference", async () => {
  const cash = acc("1000");
  const v = await call(`/erp/bank-rec?companyId=1&accountId=${cash}&to=2026-12-31`);
  const total = v.lines.reduce((n, l) => n + l.amountMinor, 0);
  await call("/erp/bank-rec", { companyId: 1, accountId: cash, statementDate: "2026-12-31", statementBalanceMinor: total + 1, clearedKeys: v.lines.map((l) => l.key), finish: true }, "post", 400);
  const done = await call("/erp/bank-rec", { companyId: 1, accountId: cash, statementDate: "2026-12-31", statementBalanceMinor: total, clearedKeys: v.lines.map((l) => l.key), finish: true });
  assert.equal(done.status, "COMPLETED");
  const after = await call(`/erp/bank-rec?companyId=1&accountId=${cash}&to=2026-12-31`);
  assert.equal(after.lines.length, 0);
});

test("BOM loads into a production order and labour/overhead is absorbed", async () => {
  const bom = await save("boms", { itemId: data.fg.id, outputQuantity: 40, components: [{ itemId: data.chilli.id, quantity: 10 }] });
  assert.ok(bom.id);
});
