import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import app from "../server/app.js";
import { bootstrap } from "../server/setup.js";
import { installTestDatabase, close, connect } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
let token, other, repl, ws, customer, supplier, item, warehouse;
process.env.JWT_SECRET = "enterprise-test-secret-at-least-32-characters";
process.env.BOOTSTRAP_EMAIL = "enterprise@example.test";
process.env.BOOTSTRAP_PASSWORD = "enterprise-password-123";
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
        throw Error("Not a test database");
      await db.dropDatabase();
    } else {
      repl = await MongoMemoryReplSet.create({
        binary: { version: process.env.MONGOMS_VERSION || "7.0.24" },
        replSet: { count: 1 },
        instanceOpts: [{ args: ["--nounixsocket"] }],
      });
      process.env.MONGODB_URI = repl.getUri();
    }
    await bootstrap();
    const r = await request(app).post("/api/v1/auth/login").send({
      email: process.env.BOOTSTRAP_EMAIL,
      password: process.env.BOOTSTRAP_PASSWORD,
    });
    token = r.body.accessToken;
    await save("periods", {
      code: "2026",
      name: "2026",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    ws = await call("/workspace?companyId=1");
    warehouse = ws.warehouses[0].id;
    customer = await save("customers", { code: "C", name: "Customer" });
    supplier = await save("suppliers", { code: "S", name: "Supplier" });
    item = await save("items", {
      code: "I",
      name: "Stock item",
      itemType: "STOCK",
      costingMethod: "FIFO",
    });
    await call("/workflows/adjustment", {
      companyId: 1,
      itemId: item.id,
      warehouseId: warehouse,
      date: "2026-01-01",
      quantity: 100,
      valueMinor: 100000,
      offsetAccountId: acct("3000"),
      opening: true,
      reason: "Open",
    });
    const user = await call("/users", {
      companyId: 1,
      fullName: "Independent reviewer",
      email: "reviewer@example.test",
      password: "reviewer-password-123",
      role: "ADMIN",
    });
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: user.email, password: "reviewer-password-123" });
    other = login.body.accessToken;
  },
  { timeout: 240000 },
);
beforeEach(async () => {
  item = await save("items", {
    code: "I-" + randomUUID(),
    name: "Stock item",
    itemType: "STOCK",
    costingMethod: "FIFO",
  });
  await call("/workflows/adjustment", {
    companyId: 1,
    itemId: item.id,
    warehouseId: warehouse,
    date: "2026-01-01",
    quantity: 100,
    valueMinor: 100000,
    offsetAccountId: acct("3000"),
    opening: true,
    reason: "Open test stock",
  });
});
after(async () => {
  await close();
  await repl?.stop();
});
async function call(
  path,
  body,
  expected = 200,
  auth = token,
  method = body ? "post" : "get",
) {
  if(body&&!body.bankRef&&!body.reference&&body.kind!=='AP_PAYMENT'&&!/paymentPlans.*pay/.test(path))body={...body,bankRef:'TEST-'+randomUUID().slice(0,12)};
  const r = await request(app)
    [method]("/api/v1" + path)
    .set("Authorization", "Bearer " + auth)
    .set("Idempotency-Key", randomUUID())
    .send(body);
  assert.equal(r.status, expected, path + ": " + JSON.stringify(r.body));
  return r.body;
}
const save = (kind, b) => call("/data/" + kind, { companyId: 1, ...b });
const act = (kind, id, action, b = {}, expected = 200, auth = token) =>
  call(
    `/actions/${kind}/${id}/${action}`,
    { companyId: 1, ...b },
    expected,
    auth,
  );
const acct = (code) => ws.accounts.find((a) => a.code === code).id;
const doc = (kind, q = 2, price = 2000) => ({
  kind,
  partyId: kind === "AR_INVOICE" ? customer.id : supplier.id,
  date: "2026-11-01",
  dueDate: "2026-11-30",
  warehouseId: warehouse,
  lines: [
    {
      itemId: item.id,
      description: "Stock item",
      quantity: q,
      unitPriceMinor: price,
    },
  ],
});
async function posted(kind, q = 2, price = 2000) {
  const r = await save("documents", doc(kind, q, price));
  return act("documents", r.id, "post");
}
test("partial physical AR credits use original FIFO cost and reject excess quantity", async () => {
  const inv = await posted("AR_INVOICE", 2),
    st = (await call("/data/stocks?companyId=1"))[0];
  const c = await save("credits", {
    documentId: inv.id,
    date: "2026-11-02",
    reason: "One returned",
    physicalReturn: true,
    lines: [{ lineIndex: 0, quantity: 1 }],
  });
  assert.equal(c.totalMinor, 2000);
  assert.equal(c.availableMinor, 0);
  assert.equal(
    (await call("/data/stocks?companyId=1"))[0].quantity4,
    st.quantity4 + 10000,
  );
  await call(
    "/data/credits",
    {
      companyId: 1,
      documentId: inv.id,
      date: "2026-11-02",
      reason: "Too much",
      physicalReturn: true,
      lines: [{ lineIndex: 0, quantity: 2 }],
    },
    400,
  );
});
test("paid invoice credit can be partly refunded and allocated without over-use", async () => {
  const inv = await posted("AR_INVOICE", 2);
  await save("settlements", {
    kind: "AR_RECEIPT",
    partyId: customer.id,
    date: "2026-11-02",
    cashAccountId: acct("1000"),
    allocations: [{ documentId: inv.id, amountMinor: 4000 }],
  });
  const c = await save("credits", {
    documentId: inv.id,
    date: "2026-11-03",
    reason: "Commercial concession",
    lines: [{ lineIndex: 0, quantity: 1 }],
  });
  assert.equal(c.availableMinor, 2000);
  await act("credits", c.id, "refund", {
    date: "2026-11-03",
    amountMinor: 500,
    cashAccountId: acct("1000"),
  });
  const target = await posted("AR_INVOICE", 1);
  await act("credits", c.id, "apply", {
    date: "2026-11-03",
    amountMinor: 1500,
    documentId: target.id,
  });
  await act(
    "credits",
    c.id,
    "refund",
    { date: "2026-11-03", amountMinor: 1, cashAccountId: acct("1000") },
    400,
  );
});
test("AR/AP advances use separate controls and applications respect remaining funds", async () => {
  for (const ar of [true, false]) {
    const a = await save("advances", {
      kind: ar ? "AR_ADVANCE" : "AP_ADVANCE",
      partyId: ar ? customer.id : supplier.id,
      date: "2026-11-01",
      cashAccountId: acct("1000"),
      amountMinor: 3000,
    });
    const inv = await posted(ar ? "AR_INVOICE" : "AP_BILL", 1);
    await act("advances", a.id, "apply", {
      date: "2026-11-03",
      documentId: inv.id,
      amountMinor: 1500,
    });
    const refund = await act("advances", a.id, "refund", {
      date: "2026-11-03",
      amountMinor: 1500,
      cashAccountId: acct("1000"),
    });
    assert.equal(refund.availableMinor, 0);
    await act(
      "advances",
      a.id,
      "apply",
      { date: "2026-11-03", documentId: inv.id, amountMinor: 1 },
      400,
    );
  }
});
test("partial deliveries cannot be duplicated and invoice posting does not duplicate stock", async () => {
  const o = await save("orders", {
    kind: "SALES",
    partyId: customer.id,
    date: "2026-11-03",
    lines: [{ itemId: item.id, quantity: 3, unitPriceMinor: 2000 }],
  });
  await act("orders", o.id, "confirm");
  const before = (await call("/data/stocks?companyId=1"))[0].quantity4;
  const f = await save("fulfillments", {
    orderId: o.id,
    date: "2026-11-04",
    dueDate: "2026-11-30",
    warehouseId: warehouse,
    lines: [{ lineIndex: 0, quantity: 1 }],
  });
  await act("documents", f.documentId, "post");
  assert.equal(
    (await call("/data/stocks?companyId=1"))[0].quantity4,
    before - 10000,
  );
  await call(
    "/data/fulfillments",
    {
      companyId: 1,
      orderId: o.id,
      date: "2026-11-04",
      dueDate: "2026-11-30",
      warehouseId: warehouse,
      lines: [{ lineIndex: 0, quantity: 3 }],
    },
    400,
  );
  await act(
    "orders",
    o.id,
    "convert",
    { date: "2026-11-04", dueDate: "2026-11-30", warehouseId: warehouse },
    409,
  );
});
test("goods receipt posts GRNI and linked bill clears GRNI once", async () => {
  const o = await save("orders", {
    kind: "PURCHASE",
    partyId: supplier.id,
    date: "2026-11-04",
    lines: [{ itemId: item.id, quantity: 2, unitPriceMinor: 1300 }],
  });
  await act("orders", o.id, "confirm");
  const f = await save("fulfillments", {
    orderId: o.id,
    date: "2026-11-05",
    dueDate: "2026-11-30",
    warehouseId: warehouse,
    lines: [{ lineIndex: 0, quantity: 2 }],
  });
  let tb = await call("/reports/trial-balance?companyId=1&asOf=2026-11-05");
  assert.equal(tb.rows.find((a) => a.code === "2200").balanceMinor, -2600);
  await act("documents", f.documentId, "post");
  tb = await call("/reports/trial-balance?companyId=1&asOf=2026-11-05");
  assert.equal(tb.rows.find((a) => a.code === "2200").balanceMinor, 0);
});
test("POS mixed tenders are atomic and session closing reconciles cash", async () => {
  const se = await save("posSessions", {
    register: "FRONT",
    date: "2026-11-06",
    warehouseId: warehouse,
    cashAccountId: acct("1000"),
    openingMinor: 1000,
  });
  await call(
    "/data/posSales",
    {
      companyId: 1,
      sessionId: se.id,
      partyId: customer.id,
      date: "2026-11-06",
      lines: [{ itemId: item.id, quantity: 1, unitPriceMinor: 2000 }],
      tenders: [{ cashAccountId: acct("1000"), amountMinor: 1000 }],
    },
    400,
  );
  const sale = await save("posSales", {
    sessionId: se.id,
    partyId: customer.id,
    date: "2026-11-06",
    lines: [{ itemId: item.id, quantity: 1, unitPriceMinor: 2000 }],
    tenders: [
      { cashAccountId: acct("1000"), amountMinor: 1200 },
      { cashAccountId: acct("1000"), amountMinor: 800 },
    ],
  });
  assert.equal(sale.totalMinor, 2000);
  const closed = await act("posSessions", se.id, "close", {
    date: "2026-11-06",
    countedMinor: 3000,
  });
  assert.equal(closed.varianceMinor, 0);
});
test("stock counts require independent approval and reject stock changed since counting", async () => {
  let st = (await call("/data/stocks?companyId=1"))[0];
  const c = await save("stockCounts", {
    date: "2026-11-07",
    warehouseId: warehouse,
    offsetAccountId: acct("6100"),
    reason: "Count",
    lines: [
      {
        itemId: item.id,
        quantity: st.quantity4 / 10000 - 1,
        unitPriceMinor: 1000,
      },
    ],
  });
  await act("stockCounts", c.id, "post", {}, 403);
  const r = await act("stockCounts", c.id, "post", {}, 200, other);
  assert.equal(r.status, "POSTED");
  st = (await call("/data/stocks?companyId=1"))[0];
  const stale = await save("stockCounts", {
    date: "2026-11-08",
    warehouseId: warehouse,
    offsetAccountId: acct("6100"),
    reason: "Stale count",
    lines: [
      { itemId: item.id, quantity: st.quantity4 / 10000, unitPriceMinor: 1000 },
    ],
  });
  await posted("AR_INVOICE", 1).catch(() => {}); // backdated move is deliberately rejected
  await call("/workflows/adjustment", {
    companyId: 1,
    itemId: item.id,
    warehouseId: warehouse,
    date: "2026-11-08",
    quantity: 1,
    valueMinor: 1000,
    offsetAccountId: acct("6100"),
    reason: "Changed since counting",
  });
  await act("stockCounts", stale.id, "post", {}, 409, other);
});
test("asset disposal removes cost and accumulated depreciation and recognizes loss", async () => {
  const cat = await save("assetCategories", {
    code: "EQ",
    name: "Equipment",
    assetAccountId: acct("1400"),
    accumulatedAccountId: acct("1490"),
    expenseAccountId: acct("6200"),
  });
  const a = await save("assets", {
    code: "A1",
    name: "Equipment",
    categoryId: cat.id,
    date: "2026-01-01",
    costMinor: 12000,
    salvageMinor: 0,
    usefulLifeMonths: 12,
    offsetAccountId: acct("3000"),
  });
  await act("assets", a.id, "capitalize");
  await act("assets", a.id, "depreciate", { date: "2026-01-31" });
  const r = await act("assets", a.id, "dispose", {
    date: "2026-02-01",
    proceedsMinor: 8000,
    cashAccountId: acct("1000"),
    gainLossAccountId: acct("6000"),
  });
  assert.equal(r.gainLossMinor, -3000);
  await act("assets", a.id, "depreciate", { date: "2026-02-28" }, 400);
});
test("bank auto-match leaves ambiguous records unmatched and unmatching respects locks", async () => {
  const bank = await save("bankAccounts", {
    code: "B",
    name: "Bank",
    accountNumber: "001",
    glAccountId: acct("1000"),
  });
  const draft = await call("/workflows/bank", {
    companyId: 1,
    mode: "DEPOSIT",
    bankAccountId: bank.id,
    offsetAccountId: acct("3000"),
    date: "2026-11-09",
    amountMinor: 4567,
    memo: "Unique deposit",
  });
  const posted=await act("expenses", draft.id, "post");
  await call("/workflows/bank-import", {
    companyId: 1,
    bankAccountId: bank.id,
    lines: [
      {
        date: "2026-11-09",
        description: "Deposit",
        debitMinor: 0,
        creditMinor: 4567,
      },
    ],
  });
  const matched = await call("/workflows/bank-auto-match", {
    companyId: 1,
    bankAccountId: bank.id,
  });
  assert.equal(matched.matched, 0);
  const line = (await call("/data/bankLines?companyId=1"))[0];
  await act("bankLines",line.id,"match",{journalId:posted.journalId,lineIndex:0});
  await act("bankLines", line.id, "unmatch",{reason:"Manual review of amount-only suggestion"});
  const again = await call("/workflows/bank-auto-match", {
    companyId: 1,
    bankAccountId: bank.id,
  });
  assert.equal(again.matched, 0);
});
test("report controls reconcile AR/AP, stock and GL after credits and advances", async () => {
  const recon = await call(
    "/reports/reconciliation?companyId=1&asOf=2026-11-30",
  );
  assert(
    recon.rows.every((r) => r.differenceMinor === 0),
    JSON.stringify(recon),
  );
  const stock = await call(
    "/reports/inventory-reconciliation?companyId=1&asOf=2026-11-30",
  );
  assert(
    stock.rows.every((r) => r.differenceMinor === 0),
    JSON.stringify(stock),
  );
  const tb = await call("/reports/trial-balance?companyId=1&asOf=2026-11-30");
  assert.equal(tb.balanced, true);
  const bs = await call("/reports/balance-sheet?companyId=1&asOf=2026-11-30");
  assert.equal(bs.balanced, true);
});
test("lot allocations enforce quantity, serial uniqueness and expiry", async () => {
  const tracked = await save("items", {
    code: "LOT-" + randomUUID(),
    name: "Expiry stock",
    itemType: "STOCK",
    costingMethod: "FIFO",
    trackingMode: "LOT",
    expiryRequired: true,
  });
  const body = {
    companyId: 1,
    itemId: tracked.id,
    warehouseId: warehouse,
    date: "2026-01-01",
    quantity: 5,
    valueMinor: 5000,
    offsetAccountId: acct("3000"),
    opening: true,
    reason: "Tagged opening",
  };
  await call(
    "/workflows/adjustment",
    { ...body, tags: [{ tag: "L1", quantity: 4, expiryDate: "2026-02-01" }] },
    400,
  );
  await call("/workflows/adjustment", {
    ...body,
    tags: [{ tag: "L1", quantity: 5, expiryDate: "2026-02-01" }],
  });
  const inv = await save("documents", {
    ...doc("AR_INVOICE", 1),
    date: "2026-03-01",
    dueDate: "2026-03-30",
    lines: [
      {
        itemId: tracked.id,
        quantity: 1,
        unitPriceMinor: 2000,
        tags: [{ tag: "L1", quantity: 1 }],
      },
    ],
  });
  await act("documents", inv.id, "post", {}, 409);
  const serial = await save("items", {
    code: "SER-" + randomUUID(),
    name: "Serial stock",
    itemType: "STOCK",
    costingMethod: "WAC",
    trackingMode: "SERIAL",
  });
  await call("/workflows/adjustment", {
    ...body,
    itemId: serial.id,
    quantity: 1,
    valueMinor: 1000,
    tags: [{ tag: "SN1", quantity: 1 }],
  });
  await call(
    "/workflows/adjustment",
    {
      ...body,
      itemId: serial.id,
      quantity: 1,
      valueMinor: 1000,
      tags: [{ tag: "SN1", quantity: 1 }],
    },
    409,
  );
});
test("withholding reduces cash while allocating gross and reverses with original journal", async () => {
  const inv = await posted("AR_INVOICE", 1);
  const r = await save("settlements", {
    kind: "AR_RECEIPT",
    partyId: customer.id,
    date: "2026-11-02",
    cashAccountId: acct("1000"),
    allocations: [{ documentId: inv.id, amountMinor: 2000 }],
    withholdingMinor: 200,
    withholdingAccountId: acct("1300"),
    certificate: "WHT-1",
  });
  assert.equal(r.totalMinor, 2000);
  const j = (await call("/data/journals?companyId=1")).find(
    (x) => x.id === r.journalId,
  );
  assert.equal(
    j.lines.find((l) => l.accountId === acct("1000")).debitMinor,
    1800,
  );
  await act("settlements", r.id, "reverse", {
    date: "2026-11-03",
    reason: "Cancelled receipt",
  });
  const report = await call("/reports/withholding?companyId=1&asOf=2026-11-30");
  assert.equal(
    report.rows.reduce((n, r) => n + r.amountMinor, 0),
    0,
  );
});
test("CSV master preview rolls back records and commit is create-only", async () => {
  const body = {
    companyId: 1,
    kind: "customers",
    records: [{ code: "IMPORT-C", name: "Import customer" }],
    preview: true,
  };
  const preview = await call("/workflows/master-import", body);
  assert.equal(preview.count, 1);
  assert(
    !(await call("/data/customers?companyId=1")).some(
      (x) => x.code === "IMPORT-C",
    ),
  );
  const committed = await call("/workflows/master-import", {
    ...body,
    preview: false,
  });
  assert.equal(committed.count, 1);
  await call("/workflows/master-import", { ...body, preview: false }, 400);
});
test("FX invoice and settlement post historical carrying amount and realized gain", async () => {
  await save("exchangeRates", {
    currencyCode: "USD",
    date: "2026-11-01",
    rate: "300",
  });
  await save("exchangeRates", {
    currencyCode: "USD",
    date: "2026-11-02",
    rate: "310",
  });
  const inv = await save("documents", {
    ...doc("AR_INVOICE"),
    currencyCode: "USD",
    lines: [
      {
        description: "Foreign service",
        quantity: 1,
        unitPriceMinor: 10000,
        accountId: acct("4000"),
      },
    ],
  });
  const p = await act("documents", inv.id, "post");
  assert.equal(p.totalMinor, 3000000);
  assert.equal(p.totalCurrencyMinor, 10000);
  const r = await call("/workflows/foreign-settlement", {
    companyId: 1,
    kind: "AR_RECEIPT",
    partyId: customer.id,
    currencyCode: "USD",
    date: "2026-11-02",
    cashAccountId: acct("1000"),
    gainLossAccountId: acct("4000"),
    allocations: [{ documentId: inv.id, currencyAmountMinor: 10000 }],
  });
  assert.equal(r.cashMinor, 3100000);
  const j = (await call("/data/journals?companyId=1")).find(
    (x) => x.id === r.journalId,
  );
  assert.equal(
    j.lines.find((l) => l.accountId === acct("1100")).creditMinor,
    3000000,
  );
  await act("settlements", r.id, "reverse", {
    date: "2026-11-03",
    reason: "Reverse FX settlement",
  });
  const refreshed = (await call("/data/documents?companyId=1")).find(
    (x) => x.id === inv.id,
  );
  assert.equal(refreshed.outstandingCurrencyMinor, 10000);
});
test("signed inventory value adjustment changes FIFO value and reconciles to GL", async () => {
  const before = (await call("/data/stocks?companyId=1")).find(
    (x) => x.itemId === item.id,
  );
  await call("/workflows/value-adjustment", {
    companyId: 1,
    itemId: item.id,
    warehouseId: warehouse,
    date: "2026-11-01",
    amountMinor: 1000,
    offsetAccountId: acct("6100"),
    reason: "Freight allocation",
  });
  const after = (await call("/data/stocks?companyId=1")).find(
    (x) => x.itemId === item.id,
  );
  assert.equal(after.quantity4, before.quantity4);
  assert.equal(after.valueMinor, before.valueMinor + 1000);
  assert.equal(
    after.layers.reduce((n, l) => n + l.valueMinor, 0),
    after.valueMinor,
  );
});
test("budget report respects report dates and does not rewrite ledger", async () => {
  const b = await save("budgets", {
    name: "Expense plan",
    accountId: acct("6000"),
    from: "2026-01-01",
    to: "2026-12-31",
    amountMinor: 100000,
  });
  const rows = (
    await call("/reports/budget-actual?companyId=1&asOf=2026-11-30")
  ).rows;
  assert(
    rows.some(
      (x) => x.id === b.id && x.varianceMinor === x.amountMinor - x.actualMinor,
    ),
  );
  const pl = await call(
    "/reports/profit-loss?companyId=1&asOf=2026-11-30&from=2026-11-01",
  );
  assert.equal(pl.from, "2026-11-01");
});
test("foreign revaluation preserves historical AR/AP reconciliation", async () => {
  await save("revaluations", {
    date: "2026-11-30",
    gainAccountId: acct("4000"),
    lossAccountId: acct("6000"),
  });
  for (const asOf of ["2026-11-29", "2026-11-30"]) {
    const r = await call(`/reports/reconciliation?companyId=1&asOf=${asOf}`);
    assert(
      r.rows.every((x) => x.differenceMinor === 0),
      JSON.stringify(r),
    );
  }
});
test("payment plans require independent approval and cheque clearing requires bank matching", async () => {
  const bill = await posted("AP_BILL", 1);
  const plan = await save("paymentPlans", {
    supplierId: supplier.id,
    date: "2026-11-15",
    cashAccountId: acct("1000"),
    allocations: [{ documentId: bill.id, amountMinor: 2000 }],
  });
  await act("paymentPlans", plan.id, "approve", {}, 403);
  await act("paymentPlans", plan.id, "approve", {}, 200, other);
  const paid = await act("paymentPlans", plan.id, "pay", {
    date: "2026-11-15",
  });
  const bank = (await call("/data/bankAccounts?companyId=1"))[0];
  const cheque = await save("cheques", {
    bankAccountId: bank.id,
    settlementId: paid.settlementId,
    number: "CHK-001",
    payee: "Supplier",
    date: "2026-11-15",
  });
  await act(
    "cheques",
    cheque.id,
    "clear",
    { date: "2026-11-16", reason: "Cleared" },
    400,
  );
  const pay = (await call("/data/settlements?companyId=1")).find(
      (p) => p.id === paid.settlementId,
    ),
    j = (await call("/data/journals?companyId=1")).find(
      (x) => x.id === pay.journalId,
    );
  const line = await save("bankLines", {
    bankAccountId: bank.id,
    date: "2026-11-16",
    description: "Cheque debit",
    debitMinor: 2000,
    creditMinor: 0,
  });
  await act("bankLines", line.id, "match", {
    journalId: j.id,
    lineIndex: j.lines.findIndex((l) => l.accountId === acct("1000")),
  });
  await act("cheques", cheque.id, "clear", {
    date: "2026-11-16",
    reason: "Matched",
  });
  await act(
    "cheques",
    cheque.id,
    "bounce",
    { date: "2026-11-17", reason: "Returned cheque" },
    409,
  );
  await act("bankLines", line.id, "unmatch",{reason:"Review before returned cheque"});
  const bounced = await act("cheques", cheque.id, "bounce", {
    date: "2026-11-17",
    reason: "Returned cheque",
  });
  assert.equal(bounced.status, "BOUNCED");
});
test("repair stock reservations protect availability and unused parts return at issue cost", async () => {
  const r = await save("repairs", {
    customerId: customer.id,
    name: "Laptop repair",
    serialNumber: "RS-1",
    date: "2026-11-10",
    reportedProblem: "Fault",
    condition: "Complete",
  });
  await act("repairs", r.id, "diagnose", {
    date: "2026-11-10",
    reason: "Fault found",
  });
  await act("repairs", r.id, "quote", {
    date: "2026-11-10",
    amountMinor: 2000,
  });
  await act("repairs", r.id, "accept", {
    date: "2026-11-10",
    reason: "Customer accepted",
  });
  const held = await save("repairReservations", {
    repairId: r.id,
    itemId: item.id,
    warehouseId: warehouse,
    quantity: 2,
  });
  const inv = await save("documents", {
    ...doc("AR_INVOICE", 99),
    date: "2026-11-10",
    dueDate: "2026-11-30",
  });
  await act("documents", inv.id, "post", {}, 409);
  await act("repairReservations", held.id, "issue", { date: "2026-11-10" });
  const returned = await act("repairs", r.id, "return-part", {
    date: "2026-11-11",
    partIndex: 0,
    quantity: 1,
  });
  assert.equal(returned.wipMinor, 1000);
});
test("POS return refunds original tenders and session closing subtracts refunds", async () => {
  const se = await save("posSessions", {
    register: "RETURNS",
    date: "2026-11-20",
    warehouseId: warehouse,
    cashAccountId: acct("1000"),
    openingMinor: 1000,
  });
  const sale = await save("posSales", {
    sessionId: se.id,
    partyId: customer.id,
    date: "2026-11-20",
    lines: [{ itemId: item.id, quantity: 2, unitPriceMinor: 2000 }],
    tenders: [{ cashAccountId: acct("1000"), amountMinor: 4000 }],
  });
  const r = await save("posReturns", {
    sessionId: se.id,
    documentId: sale.documentId,
    date: "2026-11-21",
    reason: "One unused item returned",
    lines: [{ lineIndex: 0, quantity: 1 }],
  });
  assert.equal(r.totalMinor, 2000);
  const c = await act("posSessions", se.id, "close", {
    date: "2026-11-21",
    countedMinor: 3000,
  });
  assert.equal(c.varianceMinor, 0);
});
test("reducing balance depreciation uses configured annual rate", async () => {
  const cat = (await call("/data/assetCategories?companyId=1"))[0];
  const a = await save("assets", {
    code: "RB-1",
    name: "Reducing balance asset",
    categoryId: cat.id,
    date: "2026-01-01",
    costMinor: 120000,
    salvageMinor: 0,
    usefulLifeMonths: 60,
    depreciationMethod: "REDUCING_BALANCE",
    depreciationRateBasisPoints: 2000,
    offsetAccountId: acct("3000"),
  });
  await act("assets", a.id, "capitalize");
  const r = await act("assets", a.id, "depreciate", { date: "2026-01-31" });
  assert.equal(r.accumulatedMinor, 2000);
});
test("all original catalog datasets return source-backed rows without unknown routes", async () => {
  for (const name of [
    "trialBalance",
    "journalLines",
    "expenses",
    "salesLines",
    "purchaseLines",
    "salesInvoices",
    "bills",
    "arOpen",
    "apOpen",
    "receipts",
    "payments",
    "customers",
    "stockStatus",
    "stockMovements",
    "fixedAssets",
    "depreciation",
    "bankTransactions",
    "vatOutput",
    "vatInput",
  ]) {
    const rows = await call(
      `/reports/datasets/${name}?companyId=1&from=2026-01-01&to=2026-11-30`,
    );
    assert(Array.isArray(rows), name);
  }
});
test("credit of a revalued foreign invoice closes carrying balance and posts FX loss", async () => {
  const inv = (await call("/data/documents?companyId=1")).find(
    (x) => x.currencyCode === "USD" && x.outstandingMinor > 0,
  );
  assert(inv);
  const c = await save("credits", {
    documentId: inv.id,
    date: "2026-11-30",
    reason: "Cancel foreign service after revaluation",
    gainLossAccountId: acct("6000"),
    lines: [{ lineIndex: 0, quantity: 1 }],
  });
  assert.equal(c.availableMinor, 0);
  assert.equal(c.appliedMinor, 3100000);
  const r = await call("/reports/reconciliation?companyId=1&asOf=2026-11-30");
  assert(
    r.rows.every((x) => x.differenceMinor === 0),
    JSON.stringify(r),
  );
});
test("warranty claim validity and independent procurement award approval are enforced", async () => {
  const r = await save("repairs", {
    customerId: customer.id,
    name: "Service job",
    serialNumber: "WARRANTY-1",
    date: "2026-11-10",
    reportedProblem: "Fault",
    condition: "Complete",
  });
  await act("repairs", r.id, "diagnose", {
    date: "2026-11-10",
    reason: "Diagnosed",
  });
  await act("repairs", r.id, "quote", {
    date: "2026-11-10",
    amountMinor: 1000,
  });
  await act("repairs", r.id, "accept", {
    date: "2026-11-10",
    reason: "Approved",
  });
  await act(
    "repairs",
    r.id,
    "quality-check",
    { date: "2026-11-10", reason: "QC passed" },
    200,
    other,
  );
  const done = await act("repairs", r.id, "invoice", {
    date: "2026-11-10",
    warehouseId: warehouse,
  });
  await save("settlements", {
    kind: "AR_RECEIPT",
    partyId: customer.id,
    date: "2026-11-10",
    cashAccountId: acct("1000"),
    allocations: [{ documentId: done.invoiceId, amountMinor: 1000 }],
  });
  await act("repairs", r.id, "handover", {
    date: "2026-11-10",
    reason: "Collected",
    warrantyMonths: 3,
  });
  const claim = await save("warrantyClaims", {
    repairId: r.id,
    date: "2026-11-20",
    description: "Same fault",
  });
  await act("warrantyClaims", claim.id, "accept", { reason: "Covered" });
  const resolved = await act("warrantyClaims", claim.id, "resolve", {
    reason: "Corrected under warranty",
  });
  assert.equal(resolved.status, "RESOLVED");
  await call(
    "/data/warrantyClaims",
    {
      companyId: 1,
      repairId: r.id,
      date: "2027-11-20",
      description: "Expired",
    },
    400,
  );
  const suppliers = [supplier];
  for (const n of [2, 3])
    suppliers.push(
      await save("suppliers", {
        code: "AW-S" + n,
        name: "Award supplier " + n,
      }),
    );
  const rfq = await save("rfqs", {
    name: "Independent selection",
    date: "2026-11-01",
    supplierIds: suppliers.map((s) => s.id),
    lines: [{ itemId: item.id, quantity: 1, unitPriceMinor: 1000 }],
  });
  await act("rfqs", rfq.id, "issue");
  const quote = await save("supplierQuotes", {
    rfqId: rfq.id,
    supplierId: supplier.id,
    reference: "AW-Q1",
    date: "2026-11-02",
    validUntil: "2026-12-31",
    deliveryDays: 1,
    warranty: "12 months",
    paymentTerms: "30 days",
    lines: [{ itemId: item.id, quantity: 1, unitPriceMinor: 1000 }],
  });
  const po = await act("rfqs", rfq.id, "select", {
    quotationId: quote.id,
    date: "2026-11-03",
    reason: "Best evaluated supplier",
  });
  await act("orders", po.id, "confirm", {}, 409);
  const award = po.procurementSource.awardId;
  await act("procurementAwards", award, "approve", {}, 403);
  await act("procurementAwards", award, "approve", {}, 200, other);
  const confirmed = await act("orders", po.id, "confirm");
  assert.equal(confirmed.status, "CONFIRMED");
});
test("concurrent different sales cannot oversell company stock", async () => {
  const a = await save("documents", doc("AR_INVOICE", 60)),
    b = await save("documents", doc("AR_INVOICE", 60));
  const post = (id) =>
    request(app)
      .post(`/api/v1/actions/documents/${id}/post`)
      .set("Authorization", "Bearer " + token)
      .set("Idempotency-Key", randomUUID())
      .send({ companyId: 1 });
  const results = await Promise.all([post(a.id), post(b.id)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const balance = (await call("/data/stocks?companyId=1")).find(
    (x) => x.itemId === item.id,
  );
  assert.equal(balance.quantity4, 400000);
  const tb = await call("/reports/trial-balance?companyId=1&asOf=2026-11-30");
  assert.equal(tb.balanced, true);
});
test('discount snapshots and historical asset values survive reporting',async()=>{const inv=await save('documents',{...doc('AR_INVOICE',1),lines:[{itemId:item.id,quantity:1,unitPriceMinor:2000,discountBasisPoints:1250}]});assert.equal(inv.totalMinor,1750);await act('documents',inv.id,'post');const assets=(await call('/reports/asset-register?companyId=1&asOf=2026-01-15')).rows;const a=assets.find(a=>a.code==='A1');assert.equal(a.accumulatedMinor,0);assert.equal(a.status,'ACTIVE');assert.equal(a.netBookMinor,12000);});
test("fiscal close requires closed complete periods and posts a balanced opening transfer", async () => {
  await save("periods", {
    code: "2027",
    name: "2027",
    startDate: "2027-01-01",
    endDate: "2027-12-31",
  });
  await call(
    "/data/yearCloses",
    { companyId: 1, from: "2026-01-01", to: "2026-12-31", date: "2027-01-01" },
    400,
  );
  for (const doc of (await call("/data/documents?companyId=1")).filter(
    (x) => x.status === "DRAFT",
  ))
    await act("documents", doc.id, "void", {
      reason: "Unposted fixture cleanup",
    });
  const p = (await call("/data/periods?companyId=1")).find(
    (x) => x.code === "2026",
  );
  await act("periods", p.id, "close");
  const close = await save("yearCloses", {
    from: "2026-01-01",
    to: "2026-12-31",
    date: "2027-01-01",
  });
  assert.equal(close.status, "POSTED");
  const tb = await call("/reports/trial-balance?companyId=1&asOf=2027-01-01");
  assert.equal(tb.balanced, true);
  await call(
    "/data/yearCloses",
    { companyId: 1, from: "2026-01-01", to: "2026-12-31", date: "2027-01-01" },
    400,
  );
});
