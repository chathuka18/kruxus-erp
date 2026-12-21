import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import request from "supertest";
import { randomUUID } from "node:crypto";
import app from "../server/app.js";
import { bootstrap } from "../server/setup.js";
import { connect, close, installTestDatabase } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
let repl,
  token,
  data = {},
  counter = 0;
process.env.MONGOMS_DOWNLOAD_IGNORE_MISSING_HEADER = "true";
process.env.JWT_SECRET = "test-only-jwt-secret-at-least-32-characters";
process.env.BOOTSTRAP_EMAIL = "admin@example.test";
process.env.BOOTSTRAP_PASSWORD = "test-only-password-123";
process.env.MONGODB_DB = "kruxus_automated_test";
before(
  async () => {
    if (process.env.KRUXUS_MODEL_TEST === "1") {
      process.env.NODE_ENV = "test";
      process.env.MONGODB_URI = "test-double";
      installTestDatabase(modelDatabase());
    } else if (process.env.KRUXUS_TEST_MONGODB_URI) {
      process.env.MONGODB_URI = process.env.KRUXUS_TEST_MONGODB_URI;
      const { db } = await connect();
      if (db.databaseName !== "kruxus_automated_test")
        throw Error("Refusing to reset a non-test database");
      await db.dropDatabase();
    } else {
      repl = await MongoMemoryReplSet.create({
        binary: { version: process.env.MONGOMS_VERSION || "7.0.24" },
        replSet: { count: 1 },
        instanceOpts: [{ storageEngine: "wiredTiger",args:["--nounixsocket"] }],
      });
      process.env.MONGODB_URI = repl.getUri();
    }
    await bootstrap();
    const r = await request(app)
      .post("/api/v1/auth/login")
      .send({
        email: process.env.BOOTSTRAP_EMAIL,
        password: process.env.BOOTSTRAP_PASSWORD,
      });
    assert.equal(r.status, 200);
    token = r.body.accessToken;
  },
  { timeout: 240000 },
);
after(async () => {
  await close();
  await repl?.stop();
});
async function call(
  path,
  body,
  method = body ? "post" : "get",
  expected = 200,
  auth = token,
  key = randomUUID(),
) {
  if(body&&!body.bankRef&&!body.reference&&body.kind!=='AP_PAYMENT'&&!/paymentPlans.*pay/.test(path))body={...body,bankRef:'TEST-'+key.slice(0,12)};
  const r = await request(app)
    [method]("/api/v1" + path)
    .set("Authorization", "Bearer " + auth)
    .set("Idempotency-Key", key)
    .send(body);
  assert.equal(r.status, expected, path + ": " + JSON.stringify(r.body));
  return r.body;
}
const save = (kind, b) => call("/data/" + kind, { ...b, companyId: 1 });
const act = (kind, id, action, b = {}) =>
  call(`/actions/${kind}/${id}/${action}`, { ...b, companyId: 1 });
const workflow = (action, b) =>
  call("/workflows/" + action, { ...b, companyId: 1 });
async function masters() {
  data = await call("/workspace?companyId=1");
  return data;
}
const account = (code) => data.accounts.find((a) => a.code === code).id;
const document = (kind, qty, price) => ({
  kind,
  partyId: kind === "AR_INVOICE" ? data.customer.id : data.supplier.id,
  date: "2026-11-01",
  dueDate: "2026-11-30",
  warehouseId: data.warehouses[0].id,
  externalRef: kind === "AP_BILL" ? "SUP-" + ++counter : "",
  lines: [
    {
      itemId: data.item.id,
      description: "Laptop",
      quantity: qty,
      unitPriceMinor: price,
    },
  ],
});
test("auth rejects invalid passwords and unauthenticated access", async () => {
  await call("/companies", undefined, "get", 401, "invalid");
  const r = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: "admin@example.test", password: "incorrect" });
  assert.equal(r.status, 401);
});
test("company setup and masters validate scoped references", async () => {
  await save("periods", {
    code: "2026",
    name: "2026",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  await masters();
  data.customer = await save("customers", {
    code: "C1",
    name: "Test Customer",
    controlAccountId: account("1100"),
  });
  data.supplier = await save("suppliers", {
    code: "S1",
    name: "Test Supplier",
    controlAccountId: account("2000"),
  });
  data.item = await save("items", {
    code: "LAP",
    name: "Laptop",
    itemType: "STOCK",
    costingMethod: "FIFO",
    salesPriceMinor: 150000,
  });
  await call(
    "/data/customers",
    {
      companyId: 1,
      code: "BAD",
      name: "Wrong reference",
      controlAccountId: 999999,
    },
    "post",
    404,
  );
});
test("opening stock and AP posting create balanced FIFO inventory", async () => {
  await workflow("adjustment", {
    itemId: data.item.id,
    warehouseId: data.warehouses[0].id,
    date: "2026-10-01",
    quantity: 5,
    valueMinor: 500000,
    opening: true,
    offsetAccountId: account("3000"),
    reason: "Opening balance",
  });
  const bill = await save("documents", document("AP_BILL", 5, 120000));
  await act("documents", bill.id, "post");
  const stock = (await call("/data/stocks?companyId=1"))[0];
  assert.equal(stock.quantity4, 100000);
  assert.equal(stock.valueMinor, 1100000);
  data.bill = bill;
});
test("AR invoice posts FIFO cost and allocated receipt updates subledger", async () => {
  const invoice = await save("documents", document("AR_INVOICE", 6, 150000));
  const posted = await act("documents", invoice.id, "post");
  assert.equal(posted.lines[0].costMinor, 620000);
  data.invoice = posted;
  const receipt = await save("settlements", {
    kind: "AR_RECEIPT",
    partyId: data.customer.id,
    date: "2026-11-02",
    cashAccountId: account("1000"),
    allocations: [{ documentId: invoice.id, amountMinor: 100000 }],
  });
  data.receipt = receipt;
  const docs = await call("/data/documents?companyId=1");
  assert.equal(docs.find((d) => d.id === invoice.id).outstandingMinor, 800000);
  const stock = (await call("/data/stocks?companyId=1"))[0];
  assert.equal(stock.quantity4, 40000);
  assert.equal(stock.valueMinor, 480000);
});
test("failed stock posting rolls back journal, stock and document changes", async () => {
  const d = await save("documents", document("AR_INVOICE", 100, 150000));
  const before = await call("/data/journals?companyId=1");
  await call(`/actions/documents/${d.id}/post`, { companyId: 1 }, "post", 409);
  assert.equal(
    (await call("/data/journals?companyId=1")).length,
    before.length,
  );
  assert.equal(
    (await call("/data/documents?companyId=1")).find((r) => r.id === d.id)
      .status,
    "DRAFT",
  );
});
test("retry returns same receipt and different input with same key conflicts", async () => {
  const key = randomUUID(),
    b = {
      companyId: 1,
      kind: "AR_RECEIPT",
      partyId: data.customer.id,
      date: "2026-11-03",
      cashAccountId: account("1000"),
      allocations: [{ documentId: data.invoice.id, amountMinor: 10000 }],
    };
  const a = await call("/data/settlements", b, "post", 200, token, key),
    again = await call("/data/settlements", b, "post", 200, token, key);
  assert.equal(a.id, again.id);
  await call(
    "/data/settlements",
    { ...b, date: "2026-11-04" },
    "post",
    409,
    token,
    key,
  );
});
test("draft edit retains ID and blocks stale and posted edits", async () => {
  const d = await save("documents", document("AR_INVOICE", 1, 150000));
  const b = {
    ...document("AR_INVOICE", 2, 160000),
    version: d.version,
    companyId: 1,
  };
  const edited = await call("/data/documents/" + d.id, b, "patch");
  assert.equal(edited.id, d.id);
  assert.equal(edited.totalMinor, 320000);
  await call("/data/documents/" + d.id, b, "patch", 409);
  const p = await act("documents", d.id, "post");
  await call(
    "/data/documents/" + d.id,
    { ...b, version: p.version },
    "patch",
    409,
  );
});
test("over-allocation and cross-company references are rejected", async () => {
  await call(
    "/data/settlements",
    {
      companyId: 1,
      kind: "AP_PAYMENT",
      partyId: data.supplier.id,
      date: "2026-11-02",
      cashAccountId: account("1000"),
      allocations: [{ documentId: data.bill.id, amountMinor: 9000000 }],
    },
    "post",
    400,
  );
  await call("/workspace?companyId=999", undefined, "get", 403);
});
test("trial balance, balance sheet and control reconciliations balance", async () => {
  const tb = await call("/reports/trial-balance?companyId=1&asOf=2026-11-30");
  assert.equal(tb.balanced, true);
  const bs = await call("/reports/balance-sheet?companyId=1&asOf=2026-11-30");
  assert.equal(bs.balanced, true);
  const control = await call(
    "/reports/reconciliation?companyId=1&asOf=2026-11-30",
  );
  assert(control.rows.every((r) => r.differenceMinor === 0));
});
test("tax inclusive and exclusive rounding is reflected in reports", async () => {
  const tax = await save("taxRates", {
    code: "VAT18",
    name: "VAT 18%",
    rateBasisPoints: 1800,
    pricingMode: "EXCLUSIVE",
  });
  const d = await save("documents", {
    ...document("AR_INVOICE", 1, 10000),
    lines: [
      {
        description: "Service",
        quantity: 1,
        unitPriceMinor: 10000,
        accountId: account("4000"),
        taxRateId: tax.id,
      },
    ],
  });
  assert.equal(d.totalMinor, 11800);
  await act("documents", d.id, "post");
  const report = await call("/reports/tax?companyId=1&asOf=2026-11-30");
  assert.equal(report.payableMinor, 1800);
});
test("read-only staff cannot mutate and scoped search does not leak modules", async () => {
  const u = await call("/users", {
    companyId: 1,
    email: "staff@example.test",
    fullName: "Read only",
    password: "test-staff-password-123",
    role: "STAFF",
    permissions: [{ moduleCode: "SALES", canRead: true, canWrite: false }],
  });
  const r = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: u.email, password: "test-staff-password-123" });
  const auth = r.body.accessToken;
  await call(
    "/data/customers",
    { companyId: 1, code: "NO", name: "Not allowed" },
    "post",
    403,
    auth,
  );
  const results = await call(
    "/search?companyId=1",
    undefined,
    "get",
    200,
    auth,
  );
  assert(
    results.rows.every(
      (r) =>
        ["customers", "documents", "settlements", "orders"].includes(r.kind) &&
        !String(r.record.kind).startsWith("AP"),
    ),
  );
});
test("AP payment reversal restores outstanding without erasing journal history", async () => {
  const p = await save("settlements", {
    kind: "AP_PAYMENT",
    partyId: data.supplier.id,
    date: "2026-11-03",
    cashAccountId: account("1000"),
    allocations: [{ documentId: data.bill.id, amountMinor: 50000 }],
  });
  await act("settlements", p.id, "reverse", {
    date: "2026-11-04",
    reason: "Test correction",
  });
  assert.equal(
    (await call("/data/documents?companyId=1")).find(
      (d) => d.id === data.bill.id,
    ).outstandingMinor,
    600000,
  );
  const r = await call("/reports/reconciliation?companyId=1");
  assert(r.rows.every((r) => r.differenceMinor === 0));
});
test("search and all implemented reports return valid data", async () => {
  const s = await call("/search?companyId=1&q=Laptop");
  assert(s.total > 0);
  for (const kind of [
    "trial-balance",
    "profit-loss",
    "balance-sheet",
    "general-ledger",
    "cash-flow",
    "ar-aging",
    "ap-aging",
    "stock-valuation",
    "tax",
    "reconciliation",
  ])
    assert(
      Array.isArray((await call("/reports/" + kind + "?companyId=1")).rows),
    );
});
test("same request arriving twice is deduplicated", async () => {
  const key = randomUUID(),
    b = {
      companyId: 1,
      kind: "AR_INVOICE",
      partyId: data.customer.id,
      date: "2026-11-08",
      dueDate: "2026-11-20",
      warehouseId: data.warehouses[0].id,
      lines: [
        {
          description: "Concurrent request",
          quantity: 1,
          unitPriceMinor: 10000,
          accountId: account("4000"),
        },
      ],
    };
  const [a, c] = await Promise.all([
    call("/data/documents", b, "post", 200, token, key),
    call("/data/documents", b, "post", 200, token, key),
  ]);
  assert.equal(a.id, c.id);
});
test("independent approval is required and an edit invalidates the prior decision", async () => {
  const u = await call("/users", {
    companyId: 1,
    email: "approver@example.test",
    fullName: "Independent reviewer",
    password: "reviewer-password-123",
    role: "STAFF",
    permissions: [{ moduleCode: "CONTROLS", canRead: true, canApprove: true }],
  });
  const login = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: u.email, password: "reviewer-password-123" });
  const approver = login.body.accessToken;
  await save("approvalPolicies", {
    code: "DOC",
    name: "Document approval",
    entityType: "DOCUMENT",
    approverIds: [u.id],
  });
  const body = {
    ...document("AR_INVOICE", 1, 10000),
    lines: [
      {
        description: "Approved service",
        quantity: 1,
        unitPriceMinor: 10000,
        accountId: account("4000"),
      },
    ],
  };
  let d = await save("documents", body);
  await call(`/actions/documents/${d.id}/post`, { companyId: 1 }, "post", 409);
  let a = await workflow("approval", {
    entityType: "DOCUMENT",
    entityId: d.id,
  });
  await call(
    `/actions/approvals/${a.id}/decide`,
    { companyId: 1, decision: "APPROVE", reason: "Reviewed" },
    "post",
    403,
  );
  await call(
    `/actions/approvals/${a.id}/decide`,
    { companyId: 1, decision: "APPROVE", reason: "Reviewed" },
    "post",
    200,
    approver,
  );
  d = await call(
    "/data/documents/" + d.id,
    {
      ...body,
      version: d.version,
      companyId: 1,
      externalRef: "Edited after review",
    },
    "patch",
  );
  assert.equal(
    (await call("/data/approvals?companyId=1")).find((r) => r.id === a.id)
      .status,
    "CANCELLED",
  );
  await call(`/actions/documents/${d.id}/post`, { companyId: 1 }, "post", 409);
  a = await workflow("approval", { entityType: "DOCUMENT", entityId: d.id });
  await call(
    `/actions/approvals/${a.id}/decide`,
    { companyId: 1, decision: "APPROVE", reason: "Reviewed new version" },
    "post",
    200,
    approver,
  );
  await act("documents", d.id, "post");
  const policy = (await call("/data/approvalPolicies?companyId=1"))[0];
  await call(
    "/data/approvalPolicies/" + policy.id,
    { ...policy, isActive: false, companyId: 1 },
    "patch",
  );
});
test("stock transfer preserves quantity and cost across warehouses", async () => {
  const other = await save("warehouses", {
    code: "SECOND",
    name: "Second warehouse",
  });
  const before = await call("/data/stocks?companyId=1");
  const value = before.reduce((n, r) => n + r.valueMinor, 0);
  await workflow("transfer", {
    itemId: data.item.id,
    fromWarehouseId: data.warehouses[0].id,
    toWarehouseId: other.id,
    quantity: 1,
    date: "2026-11-10",
  });
  const after = await call("/data/stocks?companyId=1");
  assert.equal(
    after.reduce((n, r) => n + r.valueMinor, 0),
    value,
  );
  assert.equal(after.find((s) => s.warehouseId === other.id).quantity, 1);
});
test("ordinary order conversion preserves a draft and does not issue stock", async () => {
  const before = await call("/data/stocks?companyId=1");
  const o = await save("orders", {
    kind: "SALES",
    partyId: data.customer.id,
    date: "2026-11-10",
    lines: [{ itemId: data.item.id, quantity: 1, unitPriceMinor: 150000 }],
  });
  await act("orders", o.id, "confirm");
  const invoice = await act("orders", o.id, "convert", {
    date: "2026-11-10",
    dueDate: "2026-11-20",
    warehouseId: data.warehouses[0].id,
  });
  assert.equal(invoice.status, "DRAFT");
  assert.deepEqual(await call("/data/stocks?companyId=1"), before);
});
test("bank matching and reconciliation protect completed dates", async () => {
  const bank = await save("bankAccounts", {
    code: "TEST-BANK",
    name: "Test bank",
    accountNumber: "TEST-001",
    glAccountId: account("1000"),
  });
  const line = await save("bankLines", {
    bankAccountId: bank.id,
    date: "2026-11-02",
    description: "Customer deposit",
    creditMinor: 100000,
  });
  await act("bankLines", line.id, "match", {
    journalId: data.receipt.journalId,
    lineIndex: 0,
  });
  const tb = await call("/reports/trial-balance?companyId=1&asOf=2026-11-30");
  const cash = tb.rows.find((r) => r.code === "1000").balanceMinor;
  const r = await save("bankReconciliations", {
    bankAccountId: bank.id,
    date: "2026-11-30",
    closingBalanceMinor: cash,
  });
  await call(`/actions/bankReconciliations/${r.id}/complete`,{companyId:1},'post',403);
  const approver=await call('/users',{companyId:1,fullName:'Independent finance manager',email:'bank-manager@example.test',password:'bank-manager-password-123',role:'STAFF',permissions:[{moduleCode:'BANKING',canRead:true,canWrite:true,canApprove:true,bankRole:'FINANCE_MANAGER'}]});
  const login=await request(app).post('/api/v1/auth/login').send({email:approver.email,password:'bank-manager-password-123'});
  await call(`/actions/bankReconciliations/${r.id}/complete`,{companyId:1},'post',200,login.body.accessToken);
  await call(
    "/data/bankLines",
    {
      companyId: 1,
      bankAccountId: bank.id,
      date: "2026-11-03",
      description: "Late entry",
      creditMinor: 1,
    },
    "post",
    409,
  );
  await act("bankReconciliations", r.id, "reopen", {
    reason: "Test controlled reopening",
  });
});
test("fixed asset capitalization and depreciation do not run twice for the same month", async () => {
  const cat = await save("assetCategories", {
    code: "EQUIP",
    name: "Equipment",
    assetAccountId: account("1400"),
    accumulatedAccountId: account("1490"),
    expenseAccountId: account("6200"),
  });
  const a = await save("assets", {
    code: "ASSET1",
    name: "Equipment",
    categoryId: cat.id,
    date: "2026-11-01",
    costMinor: 120000,
    salvageMinor: 0,
    usefulLifeMonths: 12,
    offsetAccountId: account("3000"),
  });
  await act("assets", a.id, "capitalize");
  const dep = await act("assets", a.id, "depreciate", { date: "2026-11-30" });
  assert.equal(dep.accumulatedMinor, 10000);
  await call(
    `/actions/assets/${a.id}/depreciate`,
    { companyId: 1, date: "2026-11-30" },
    "post",
    409,
  );
});
test("recurring journals and deferred recognition reject duplicate periods", async () => {
  const recurring = await save("recurring", {
    name: "Monthly expense",
    date: "2026-11-01",
    nextDate: "2026-11-01",
    memo: "Monthly expense",
    lines: [
      { accountId: account("6000"), debitMinor: 10000 },
      { accountId: account("3000"), creditMinor: 10000 },
    ],
  });
  await act("recurring", recurring.id, "run", { date: "2026-11-30" });
  await call(
    `/actions/recurring/${recurring.id}/run`,
    { companyId: 1, date: "2026-11-30" },
    "post",
    400,
  );
  const prepaid = await save("accounts", {
    code: "PREPAID",
    name: "Prepaid expenses",
    accountType: "ASSET",
    normalBalance: "DEBIT",
  });
  const schedule = await save("deferrals", {
    name: "Annual expense",
    kind: "EXPENSE",
    date: "2026-11-01",
    totalMinor: 120000,
    months: 12,
    balanceAccountId: prepaid.id,
    recognitionAccountId: account("6000"),
    offsetAccountId: account("3000"),
  });
  const result = await act("deferrals", schedule.id, "recognize", {
    date: "2026-11-30",
  });
  assert.equal(result.recognizedMinor, 10000);
  await call(
    `/actions/deferrals/${schedule.id}/recognize`,
    { companyId: 1, date: "2026-11-30" },
    "post",
    409,
  );
});
test("RFQ selection creates a draft PO tied to its supplier quotation", async () => {
  const ids = [data.supplier.id];
  for (const n of [2, 3])
    ids.push(
      (await save("suppliers", { code: "S" + n, name: "Supplier " + n })).id,
    );
  const b = {
    name: "RFQ laptops",
    date: "2026-11-10",
    supplierIds: ids,
    lines: [{ itemId: data.item.id, quantity: 1, unitPriceMinor: 100000 }],
  };
  const rfq = await save("rfqs", b);
  await act("rfqs", rfq.id, "issue");
  const quote = await save("supplierQuotes", {
    rfqId: rfq.id,
    supplierId: ids[0],
    reference: "Q-1",
    date: "2026-11-11",
    validUntil: "2026-12-01",
    warranty: "12 months",
    paymentTerms: "30 days",
    deliveryDays: 7,
    lines: b.lines,
  });
  const po = await act("rfqs", rfq.id, "select", {
    quotationId: quote.id,
    date: "2026-11-12",
    reason: "Best terms",
  });
  assert.equal(po.kind, "PURCHASE");
  assert.equal(po.status, "DRAFT");
  assert.equal(po.procurementSource.quotationId, quote.id);
});
test("repair intake requires approval before issuing stock", async () => {
  const r = await save("repairs", {
    name: "Laptop repair",
    customerId: data.customer.id,
    serialNumber: "SERIAL-TEST",
    date: "2026-11-10",
    reportedProblem: "No power",
    condition: "Intact",
  });
  await call(
    `/actions/repairs/${r.id}/parts`,
    {
      companyId: 1,
      date: "2026-11-10",
      itemId: data.item.id,
      warehouseId: data.warehouses[0].id,
      quantity: 1,
    },
    "post",
    400,
  );
  await act("repairs", r.id, "diagnose", {
    date: "2026-11-10",
    reason: "Power fault",
  });
  await act("repairs", r.id, "quote", {
    date: "2026-11-10",
    amountMinor: 50000,
  });
  const approved = await act("repairs", r.id, "accept", {
    date: "2026-11-10",
    reason: "Customer accepted in writing",
  });
  assert.equal(approved.status, "APPROVED");
  await call(
    `/actions/repairs/${r.id}/quality-check`,
    { companyId: 1, date: "2026-11-10", reason: "QC" },
    "post",
    403,
  );
});
test("repair parts, independent QC, invoicing and paid handover reconcile WIP", async () => {
  const r = (await call("/data/repairs?companyId=1"))[0];
  const u = await call("/users", {
    companyId: 1,
    email: "technician@example.test",
    fullName: "QC technician",
    password: "technician-password-123",
    role: "STAFF",
    permissions: [{ moduleCode: "REPAIRS", canRead: true, canWrite: true }],
  });
  const login = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: u.email, password: "technician-password-123" });
  await act("repairs", r.id, "parts", {
    date: "2026-11-10",
    itemId: data.item.id,
    warehouseId: data.warehouses[0].id,
    quantity: 1,
  });
  await act("repairs", r.id, "labor", {
    date: "2026-11-10",
    amountMinor: 10000,
  });
  await call(
    `/actions/repairs/${r.id}/quality-check`,
    { companyId: 1, date: "2026-11-11", reason: "Verified functional repair" },
    "post",
    200,
    login.body.accessToken,
  );
  const invoiced = await act("repairs", r.id, "invoice", {
    date: "2026-11-11",
    warehouseId: data.warehouses[0].id,
  });
  await call(
    `/actions/repairs/${r.id}/handover`,
    { companyId: 1, date: "2026-11-11", reason: "Customer collected" },
    "post",
    409,
  );
  await save("settlements", {
    kind: "AR_RECEIPT",
    partyId: data.customer.id,
    date: "2026-11-11",
    cashAccountId: account("1000"),
    allocations: [{ documentId: invoiced.invoiceId, amountMinor: 50000 }],
  });
  const handed = await act("repairs", r.id, "handover", {
    date: "2026-11-11",
    reason: "Customer collected",
    warrantyMonths: 3,
  });
  assert.equal(handed.status, "DELIVERED");
  const tb = await call("/reports/trial-balance?companyId=1&asOf=2026-11-30");
  assert.equal(tb.rows.find((a) => a.code === "1450").balanceMinor, 0);
  assert.equal(tb.balanced, true);
});
test("historical AR/AP reconciliation uses balances at the requested date", async () => {
  const r = await call("/reports/reconciliation?companyId=1&asOf=2026-11-01");
  assert(r.rows.every((r) => r.differenceMinor === 0));
});
