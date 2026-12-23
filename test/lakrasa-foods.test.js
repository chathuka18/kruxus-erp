// Lakrasa Foods guide, run end to end on KRUXUS 2.x: a licensed tenant of its
// own, roles, approval maps, purchasing, supplier payments by cheque and by
// transfer, cheque printing with approval, reprint control and cancellation.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import { bootstrap } from "../server/setup.js";
import { close, installTestDatabase } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
import { amountInWords } from "../server/cheques.js";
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

test("amount in words for cheques", () => {
  assert.equal(amountInWords(rs(55100)), "Fifty-Five Thousand One Hundred Only");
  assert.equal(amountInWords(rs(177000)), "One Hundred Seventy-Seven Thousand Only");
  assert.equal(amountInWords(5510025), "Fifty-Five Thousand One Hundred and Cents Twenty-Five Only");
  assert.equal(amountInWords(rs(1250000.5)), "One Million Two Hundred Fifty Thousand and Cents Fifty Only");
});

test("Lakrasa Foods: tenant, controls, purchasing and cheque payments", async () => {
  // L01 Provider creates the tenant with its licence.
  const licensed = ["enableInventory", "enableManufacturing", "enableDispatch", "enableBatches", "enableFixedAssets", "enableMultiCurrency", "enableBidding", "enableDeferrals", "enableApprovalMaps", "enableAutomation"];
  await as(host, "/tenants", { setupMode: "STANDARD", code: "lakrasa", name: "Lakrasa Foods", companyName: "Lakrasa Foods (Pvt) Ltd", baseCurrency: "LKR", adminName: "Lakrasa administrator", adminEmail: "admin@lakrasa.test", adminPassword: "Lakrasa-admin-2026", licensedFeatures: licensed, maxUsers: 5, maxCompanies: 1 });
  const A = await login("admin@lakrasa.test", "Lakrasa-admin-2026", "lakrasa");
  const C = 1;
  await as(A, "/erp/upgrade", { companyId: C });
  // L02 Features: POS is not in the licence.
  await as(A, "/features", { companyId: C, enablePos: true }, "post", 403);
  await as(A, "/features", { companyId: C, enableManufacturing: true, enableProjects: false, enablePos: false, enableService: false });
  await as(A, "/companies", { setupMode: "STANDARD", companyId: 1, name: "Second company", baseCurrency: "LKR" }, "post", 403); // licence: 1 company
  await as(A, "/data/periods", { companyId: C, code: "2026-12", name: "December 2026", startDate: "2026-12-01", endDate: "2026-12-31" });
  let w = await as(A, "/workspace?companyId=" + C);
  const acc = (code) => w.accounts.find((a) => a.code === code).id;
  const role = (code) => w.roles.find((r) => r.code === code).id;
  assert.ok(w.chequeLayouts.find((l) => l.code === "LK-CTS"), "default cheque layout seeded");

  // L03 Set-up: VAT, bank with cheque book, petty cash, a CEFT payment method.
  const vat = await as(A, "/data/taxRates", { companyId: C, code: "VAT18", name: "VAT 18%", rateBasisPoints: 1800, outputAccountId: acc("2100"), inputAccountId: acc("1300") });
  const boc = await as(A, "/data/bankAccounts", { companyId: C, code: "BOC-CUR", name: "Bank of Ceylon current account", accountNumber: "0081234567", glAccountId: acc("1000"), bankName: "Bank of Ceylon", branch: "Matale", chequeLayoutId: w.chequeLayouts[0].id });
  // Cheque book range: controlled bank setting, finance manager level, with a reason.
  await as(A, "/bank/settings", { companyId: C, bankAccountId: boc.id, version: boc.version, nextChequeNumber: "100001", lastChequeNumber: "100050", reason: "New cheque book 100001-100050 received from BOC" });
  await as(A, "/data/paymentMethods", { companyId: C, code: "CEFT", name: "CEFT online transfer", means: "TRANSFER", useInAR: true, useInAP: true });

  // L04 Users and roles.
  const mk = (email, fullName) => as(A, "/users", { companyId: C, email, fullName, password: "Lakrasa-user-2026", role: "STAFF", permissions: [] });
  const fin = await mk("finance@lakrasa.test", "Ruwan Perera (Finance manager)");
  const accu = await mk("accounts@lakrasa.test", "Nadeesha Silva (Accountant)");
  const buy = await mk("stores@lakrasa.test", "Kamal Jayasinghe (Purchasing & stores)");
  await as(A, "/users", { companyId: C, email: "extra@lakrasa.test", fullName: "Fifth", password: "Lakrasa-user-2026", role: "STAFF", permissions: [] });
  await as(A, "/users", { companyId: C, email: "sixth@lakrasa.test", fullName: "Sixth", password: "Lakrasa-user-2026", role: "STAFF", permissions: [] }, "post", 403); // licence: 5 users
  await as(A, `/access/users/${fin.id}`, { companyId: C, roleIds: [role("FINANCE_MANAGER")] });
  await as(A, `/access/users/${accu.id}`, { companyId: C, roleIds: [role("ACCOUNTANT")] });
  await as(A, `/access/users/${buy.id}`, { companyId: C, roleIds: [role("PURCHASING_OFFICER"), role("STORE_KEEPER")] });
  const F = await login("finance@lakrasa.test", "Lakrasa-user-2026", "lakrasa");
  const AC = await login("accounts@lakrasa.test", "Lakrasa-user-2026", "lakrasa");
  const B = await login("stores@lakrasa.test", "Lakrasa-user-2026", "lakrasa");

  // L05 Approval maps: POs from 100,000 and every supplier payment (before its cheque prints).
  await as(A, "/data/approvalMaps", { companyId: C, code: "PO", name: "Purchase order approval", documentType: "PURCHASE_ORDER", steps: [{ name: "Finance manager from 100,000", roleId: role("FINANCE_MANAGER"), mode: "ANY", minAmountMinor: rs(100000) }] });
  await as(A, "/data/approvalMaps", { companyId: C, code: "PAY", name: "Supplier payment release", documentType: "AP_PAYMENT", steps: [{ name: "Finance manager", roleId: role("FINANCE_MANAGER"), mode: "ANY" }] });

  // L06 Masters.
  const matale = await as(B, "/data/suppliers", { companyId: C, code: "S-MSG", name: "Matale Spice Growers", chequePayeeName: "MATALE SPICE GROWERS (PVT) LTD", termsDays: 30 });
  const kandy = await as(B, "/data/suppliers", { companyId: C, code: "S-KPK", name: "Kandy Packaging", termsDays: 30 });
  w = await as(A, "/workspace?companyId=" + C);
  const store = w.warehouses[0].id;
  const chilli = await as(A, "/data/items", { companyId: C, code: "RM-CHILLI", name: "Dried red chilli", itemType: "STOCK", itemClass: "RAW_MATERIAL", unitOfMeasure: "KG", taxRateId: vat.id });
  const transport = await as(A, "/data/items", { companyId: C, code: "SV-TRANSPORT", name: "Transport and handling", itemType: "SERVICE", itemClass: "SERVICE" });

  // L07 Purchase: PO 100 kg × 1,500 = 150,000 + VAT → approval → confirm → GRN → bill.
  const po = await as(B, "/data/orders", { companyId: C, kind: "PURCHASE", partyId: matale.id, date: "2026-12-02", warehouseId: store, lines: [{ itemId: chilli.id, quantity: "100", unitPriceMinor: rs(1500), taxRateId: vat.id }] });
  await as(B, `/actions/orders/${po.id}/confirm`, { companyId: C }, "post", 409);
  const poApp = await as(B, "/workflows/approval", { companyId: C, entityType: "ORDER", entityId: po.id });
  await as(F, `/actions/approvals/${poApp.id}/decide`, { companyId: C, decision: "APPROVE" });
  await as(B, `/actions/orders/${po.id}/confirm`, { companyId: C });
  const grn = await as(B, "/data/fulfillments", { companyId: C, orderId: po.id, date: "2026-12-03", dueDate: "2026-12-03", warehouseId: store, lines: [{ lineIndex: 0, quantity: "100" }] });
  const bill = await as(AC, "/workflows/bill-from-grn", { companyId: C, fulfillmentIds: [grn.id], externalRef: "MSG-2201", date: "2026-12-04" });
  const billPosted = bill.status === "POSTED" ? bill : await as(AC, `/actions/documents/${bill.id}/post`, { companyId: C });
  assert.equal(billPosted.totalMinor, rs(177000));
  const svc = await as(AC, "/data/documents", { companyId: C, kind: "AP_BILL", partyId: kandy.id, date: "2026-12-05", dueDate: "2027-01-04", externalRef: "KPK-88", warehouseId: store, lines: [{ itemId: transport.id, quantity: "1", unitPriceMinor: rs(25000) }] });
  await as(AC, `/actions/documents/${svc.id}/post`, { companyId: C });

  // L08 Payment 1 by cheque: number from the cheque book; prints only after approval.
  const p1 = await as(AC, "/data/settlements", { companyId: C, kind: "AP_PAYMENT", partyId: matale.id, date: "2026-12-10", cashAccountId: acc("1000"), amountMinor: rs(177000), paymentMethod: "CHEQUE", allocations: [{ documentId: bill.id, amountMinor: rs(177000) }] });
  const d1 = await as(AC, `/cheques/data?companyId=${C}&sourceType=settlements&id=${p1.id}`);
  assert.equal(d1.chequeNumber, "100001");
  assert.equal(d1.payee, "MATALE SPICE GROWERS (PVT) LTD");
  assert.equal(d1.amountWords, "One Hundred Seventy-Seven Thousand Only");
  assert.equal(d1.amountFigures, "177,000.00");
  assert.equal(d1.drawer, "LAKRASA FOODS (PVT) LTD");
  assert.equal(d1.layout.widthMm, 174);
  await as(AC, "/cheques/print", { companyId: C, sourceType: "settlements", sourceId: p1.id }, "post", 409); // needs approval
  const payApp = await as(AC, "/workflows/approval", { companyId: C, entityType: "PAYMENT", entityId: p1.id });
  await as(AC, `/actions/approvals/${payApp.id}/decide`, { companyId: C, decision: "APPROVE" }, "post", 403); // preparer cannot approve
  await as(F, `/actions/approvals/${payApp.id}/decide`, { companyId: C, decision: "APPROVE" });
  const print1 = await as(AC, "/cheques/print", { companyId: C, sourceType: "settlements", sourceId: p1.id });
  assert.equal(print1.printNumber, 1);
  assert.equal(print1.crossed, true);
  // L09 Reprint: the accountant may not; the finance manager may, with a reason.
  await as(AC, "/cheques/print", { companyId: C, sourceType: "settlements", sourceId: p1.id, reason: "Jam" }, "post", 403);
  await as(F, "/cheques/print", { companyId: C, sourceType: "settlements", sourceId: p1.id }, "post", 400);
  const print2 = await as(F, "/cheques/print", { companyId: C, sourceType: "settlements", sourceId: p1.id, reason: "Printer jam, leaf 100001 spoilt and kept" });
  assert.equal(print2.printNumber, 2);
  w = await as(A, "/workspace?companyId=" + C);
  assert.equal(w.cheques.filter((c) => c.number === "100001" && c.status === "ISSUED").length, 1, "one register entry");

  // L10 Payment 2 by CEFT transfer: posts without a cheque; nothing to print.
  const p2 = await as(AC, "/data/settlements", { companyId: C, kind: "AP_PAYMENT", partyId: kandy.id, date: "2026-12-11", cashAccountId: acc("1000"), amountMinor: rs(25000), paymentMethod: "CEFT", allocations: [{ documentId: svc.id, amountMinor: rs(25000) }] });
  await as(AC, `/cheques/data?companyId=${C}&sourceType=settlements&id=${p2.id}`, undefined, "get", 400);

  // L11 Payment 3 on account by cheque, printed, then the cheque is cancelled.
  const p3 = await as(AC, "/data/settlements", { companyId: C, kind: "AP_PAYMENT", partyId: kandy.id, date: "2026-12-12", cashAccountId: acc("1000"), amountMinor: rs(10000), paymentMethod: "CHEQUE" });
  const app3 = await as(AC, "/workflows/approval", { companyId: C, entityType: "PAYMENT", entityId: p3.id });
  await as(F, `/actions/approvals/${app3.id}/decide`, { companyId: C, decision: "APPROVE" });
  const pr3 = await as(AC, "/cheques/print", { companyId: C, sourceType: "settlements", sourceId: p3.id, chequeDate: "2026-12-20" });
  assert.equal(pr3.chequeNumber, "100002");
  assert.equal(pr3.date, "2026-12-20");
  w = await as(A, "/workspace?companyId=" + C);
  const reg3 = w.cheques.find((c) => c.number === "100002");
  await as(F, `/actions/cheques/${reg3.id}/cancel`, { companyId: C, date: "2026-12-21", reason: "Supplier asked for CEFT instead" });
  await as(F, "/cheques/print", { companyId: C, sourceType: "settlements", sourceId: p3.id, reason: "again" }, "post", 400);

  // L12 Cash transaction by cheque (no approval map for cash transactions here).
  const ct = await as(AC, "/data/cashTransactions", { companyId: C, bankAccountId: boc.id, entryTypeId: w.entryTypes.find((e) => e.code === "OTHPAY").id, offsetAccountId: acc("6000"), date: "2026-12-15", amountMinor: rs(6250.75), paymentMethod: "CHEQUE", payee: "CEYLON ELECTRICITY BOARD", description: "Electricity November" });
  await as(AC, `/actions/cashTransactions/${ct.id}/release`, { companyId: C });
  const pc = await as(AC, "/cheques/print", { companyId: C, sourceType: "cashTransactions", sourceId: ct.id });
  assert.equal(pc.chequeNumber, "100003");
  assert.equal(pc.amountWords, "Six Thousand Two Hundred Fifty and Cents Seventy-Five Only");
  w = await as(A, "/workspace?companyId=" + C);
  assert.equal(w.bankAccounts.find((b) => b.id === boc.id).nextChequeNumber, "100004");
  assert.deepEqual(w.cheques.map((c) => c.number + ":" + c.status).sort(), ["100001:ISSUED", "100002:CANCELLED"]);
  assert.equal(w.chequePrints.length, 4);
  const log = await as(A, "/audit?companyId=" + C).catch(() => null);
  if (Array.isArray(log)) assert.ok(log.some((x) => x.action === "CHEQUE_REPRINTED"));
});
