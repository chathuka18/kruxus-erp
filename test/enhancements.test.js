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
        instanceOpts: [
          { storageEngine: "wiredTiger", args: ["--nounixsocket"] },
        ],
      });
      process.env.MONGODB_URI = repl.getUri();
    }
    await bootstrap();
    const r = await request(app).post("/api/v1/auth/login").send({
      email: process.env.BOOTSTRAP_EMAIL,
      password: process.env.BOOTSTRAP_PASSWORD,
    });
    assert.equal(r.status, 200);
    token = r.body.accessToken;
    await fixtures();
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
  if (
    body &&
    !body.bankRef &&
    !body.reference &&
    body.kind !== "AP_PAYMENT" &&
    !/paymentPlans.*pay/.test(path)
  )
    body = { ...body, bankRef: "TEST-" + key.slice(0, 12) };
  const r = await request(app)
    [method]("/api/v1" + path)
    .set("Authorization", "Bearer " + auth)
    .set("Idempotency-Key", key)
    .send(body);
  assert.equal(r.status, expected, path + ": " + JSON.stringify(r.body));
  return r.body;
}
let ws, customer, supplier, warehouse;
const body = (b) => ({ companyId: 1, ...b });
const save = (k, b) => call("/data/" + k, body(b));
const act = (k, r, a, b = {}) =>
  call(`/actions/${k}/${r.id}/${a}`, body({ version: r.version, ...b }));
const account = (code) => ws.accounts.find((a) => a.code === code).id;
async function fixtures() {
  await save("periods", {
    code: "2026",
    name: "2026",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  ws = await call("/workspace?companyId=1");
  warehouse = ws.warehouses[0].id;
  customer = await save("customers", {
    code: "ENH-C",
    name: "Enhancement customer",
  });
  supplier = await save("suppliers", {
    code: "ENH-S",
    name: "Enhancement supplier",
  });
}
async function invoice(ar = true, price = 10000, extra = {}) {
  const r = await save("documents", {
    kind: ar ? "AR_INVOICE" : "AP_BILL",
    partyId: ar ? customer.id : supplier.id,
    date: "2026-12-01",
    dueDate: "2026-12-31",
    warehouseId: warehouse,
    lines: [
      {
        description: "Service",
        quantity: 1,
        unitPriceMinor: price,
        accountId: account(ar ? "4000" : "6000"),
      },
    ],
    ...extra,
  });
  return act("documents", r, "post");
}
test("independent invoice/bill sequences are consecutive and failed drafts do not consume numbers", async () => {
  const a = await invoice(),
    b = await invoice(false),
    c = await invoice();
  assert.equal(
    Number(c.number.split("-")[1]),
    Number(a.number.split("-")[1]) + 1,
  );
  assert.match(a.number, /^INV-\d{6}$/);
  assert.match(b.number, /^BILL-\d{6}$/);
  await call(
    "/data/documents",
    body({
      kind: "AR_INVOICE",
      partyId: customer.id,
      date: "2026-12-01",
      dueDate: "2026-12-31",
      warehouseId: warehouse,
      lines: [{ description: "Invalid", quantity: -1, unitPriceMinor: 1 }],
    }),
    "post",
    400,
  );
  const next = await invoice();
  assert.equal(
    Number(next.number.split("-")[1]),
    Number(c.number.split("-")[1]) + 1,
  );
});
test("administrator can delete only unused parties and tombstones are excluded from reads and search", async () => {
  const r = await save("customers", {
    code: "UNUSED",
    name: "Unused delete fixture",
  });
  await act("customers", r, "delete", { reason: "Duplicate unused customer" });
  assert.ok(
    !(await call("/data/customers?companyId=1")).some((x) => x.id === r.id),
  );
  assert.equal((await call("/search?companyId=1&q=UNUSED")).total, 0);
  await call(
    `/actions/customers/${customer.id}/delete`,
    body({ version: customer.version, reason: "Must retain invoice history" }),
    "post",
    409,
  );
  await call(
    "/data/documents",
    body({
      kind: "AR_INVOICE",
      partyId: r.id,
      date: "2026-12-01",
      dueDate: "2026-12-01",
      warehouseId: warehouse,
      lines: [],
    }),
    "post",
    400,
  );
});
test("staff with Sales write cannot delete a customer", async () => {
  const r = await save("customers", {
    code: "NO-STAFF-DELETE",
    name: "Retain",
  });
  await call(
    "/users",
    body({
      fullName: "Sales clerk",
      email: "clerk16@example.test",
      password: "clerk-password-123",
      role: "STAFF",
      companyIds: [1],
      permissions: [
        { companyId: 1, moduleCode: "SALES", canRead: true, canWrite: true },
      ],
    }),
  );
  const login = await call("/auth/login", {
    email: "clerk16@example.test",
    password: "clerk-password-123",
  });
  await call(
    `/actions/customers/${r.id}/delete`,
    body({ version: r.version, reason: "Forbidden deletion" }),
    "post",
    403,
    login.accessToken,
  );
});
test("defined weight units validate item creation and cannot change after stock moves", async () => {
  await save("units", {
    code: "TONNE",
    name: "Metric tonne",
    dimension: "WEIGHT",
  });
  const item = await save("items", {
    code: "WEIGHT-ITEM",
    name: "Chilli",
    itemType: "STOCK",
    costingMethod: "WAC",
    unitOfMeasure: "TONNE",
  });
  assert.equal(item.unitOfMeasure, "TONNE");
  await call(
    "/data/items",
    body({
      code: "BAD-UOM",
      name: "Bad UOM",
      itemType: "STOCK",
      unitOfMeasure: "UNKNOWN",
    }),
    "post",
    400,
  );
  await call(
    "/workflows/adjustment",
    body({
      itemId: item.id,
      warehouseId: warehouse,
      date: "2026-12-01",
      quantity: "2",
      valueMinor: 10000,
      offsetAccountId: account("3000"),
      reason: "Opening stock",
    }),
  );
  await call(
    "/data/items/" + item.id,
    body({ ...item, unitOfMeasure: "KG" }),
    "patch",
    400,
  );
});
test("subaccount travels from item through invoice, inventory/COGS and general-ledger output", async () => {
  const sub = await save("subaccounts", {
    code: "CHILLI",
    name: "Chilli inventory",
  });
  const item = await save("items", {
    code: "SUB-ITEM",
    name: "Chilli stock",
    itemType: "STOCK",
    costingMethod: "WAC",
    unitOfMeasure: "KG",
    subaccountId: sub.id,
  });
  await call(
    "/workflows/adjustment",
    body({
      itemId: item.id,
      warehouseId: warehouse,
      date: "2026-12-01",
      quantity: "5",
      valueMinor: 5000,
      offsetAccountId: account("3000"),
      reason: "Opening",
    }),
  );
  const inv = await invoice(true, 10000, {
    lines: [{ itemId: item.id, quantity: 1, unitPriceMinor: 3000 }],
  });
  const gl = await call(
    "/reports/general-ledger?companyId=1&asOf=2026-12-31&subaccountId=" +
      sub.id,
  );
  assert.ok(gl.rows.filter((l) => l.entryId === inv.journalId).length >= 3);
  assert.ok(gl.rows.every((l) => l.subaccount === "CHILLI"));
});
for (const ar of [true, false])
  test(
    (ar ? "AR" : "AP") +
      " partial receipt/payment stores excess as unapplied and allocates later without another bank movement",
    async () => {
      const inv = await invoice(ar, 10000),
        second = await invoice(ar, 8000);
      const payment = await save("settlements", {
        kind: ar ? "AR_RECEIPT" : "AP_PAYMENT",
        partyId: ar ? customer.id : supplier.id,
        date: "2026-12-02",
        cashAccountId: account("1000"),
        amountMinor: 15000,
        allocations: [{ documentId: inv.id, amountMinor: 6000 }],
        ...(ar ? { bankRef: "OVERPAY-AR" } : {}),
      });
      assert.equal(payment.totalMinor, 15000);
      assert.equal(payment.unappliedMinor, 9000);
      assert.ok(payment.advanceId);
      const journals = await call("/data/journals?companyId=1"),
        bankBefore = journals
          .flatMap((j) => j.lines)
          .filter((l) => l.accountId === account("1000"))
          .reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
      let advance = (await call("/data/advances?companyId=1")).find(
        (a) => a.id === payment.advanceId,
      );
      await act("advances", advance, "apply", {
        documentId: second.id,
        date: "2026-12-03",
        amountMinor: 8000,
      });
      advance = (await call("/data/advances?companyId=1")).find(
        (a) => a.id === payment.advanceId,
      );
      assert.equal(advance.availableMinor, 1000);
      const after = await call("/data/journals?companyId=1"),
        bankAfter = after
          .flatMap((j) => j.lines)
          .filter((l) => l.accountId === account("1000"))
          .reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
      assert.equal(bankBefore, bankAfter);
      await call(
        `/actions/settlements/${payment.id}/reverse`,
        body({ date: "2026-12-04", reason: "Cannot reverse used prepayment" }),
        "post",
        409,
      );
    },
  );
test("fully unapplied receipt can be reversed and its advance becomes unavailable", async () => {
  const r = await save("settlements", {
    kind: "AR_RECEIPT",
    partyId: customer.id,
    date: "2026-12-02",
    cashAccountId: account("1000"),
    amountMinor: 2500,
    allocations: [],
    bankRef: "UNAPPLIED-ONLY",
  });
  await act("settlements", r, "reverse", {
    date: "2026-12-03",
    reason: "Incorrect receipt",
  });
  const a = (await call("/data/advances?companyId=1")).find(
    (a) => a.id === r.advanceId,
  );
  assert.equal(a.status, "REVERSED");
  assert.equal(a.availableMinor, 0);
});
test("receipt rejects over-allocation and allocations across customers or AR/AP with complete rollback", async () => {
  const inv = await invoice();
  const before = await call("/data/journals?companyId=1");
  await call(
    "/data/settlements",
    body({
      kind: "AR_RECEIPT",
      partyId: customer.id,
      date: "2026-12-02",
      cashAccountId: account("1000"),
      amountMinor: 100,
      allocations: [{ documentId: inv.id, amountMinor: 1000 }],
    }),
    "post",
    400,
  );
  const bill = await invoice(false);
  await call(
    "/data/settlements",
    body({
      kind: "AR_RECEIPT",
      partyId: customer.id,
      date: "2026-12-02",
      cashAccountId: account("1000"),
      amountMinor: 1000,
      allocations: [{ documentId: bill.id, amountMinor: 1000 }],
    }),
    "post",
    400,
  );
  const unchanged = (await call("/data/documents?companyId=1")).find(
    (d) => d.id === inv.id,
  );
  assert.equal(unchanged.outstandingMinor, 10000);
  assert.equal(
    (await call("/data/journals?companyId=1")).length,
    before.length + 1,
  );
});
for (const kind of [
  "AR_CREDIT_MEMO",
  "AP_DEBIT_MEMO",
  "AR_DEBIT_MEMO",
  "AP_CREDIT_MEMO",
])
  test(
    kind +
      " draft/post lifecycle, linked document and correct control direction",
    async () => {
      const ar = kind.startsWith("AR"),
        decrease = kind === "AR_CREDIT_MEMO" || kind === "AP_DEBIT_MEMO",
        inv = await invoice(ar, 12000);
      const before = await call("/data/journals?companyId=1");
      let memo = await save("memos", {
        kind,
        partyId: ar ? customer.id : supplier.id,
        documentId: inv.id,
        date: "2026-12-02",
        dueDate: "2026-12-31",
        warehouseId: warehouse,
        reason: "Reviewed adjustment",
        lines: decrease
          ? [{ lineIndex: 0, quantity: "0.5" }]
          : [
              {
                description: "Extra service charge",
                quantity: 1,
                unitPriceMinor: 3000,
                accountId: account(ar ? "4000" : "6000"),
              },
            ],
      });
      assert.equal(memo.status, "DRAFT");
      assert.equal(
        (await call("/data/journals?companyId=1")).length,
        before.length,
      );
      const stale = { ...memo };
      memo = await act("memos", memo, "post");
      assert.equal(memo.status, "POSTED");
      assert.ok(memo.journalId);
      const journal = (await call("/data/journals?companyId=1")).find(
          (j) => j.id === memo.journalId,
        ),
        control = journal.lines.find(
          (l) => l.accountId === (ar ? customer : supplier).controlAccountId,
        );
      assert.ok(
        (ar !== decrease ? control.debitMinor : control.creditMinor) > 0,
      );
      const original = (await call("/data/documents?companyId=1")).find(
        (d) => d.id === inv.id,
      );
      assert.equal(original.outstandingMinor, decrease ? 6000 : 12000);
      if (!decrease) {
        const target = (await call("/data/documents?companyId=1")).find(
          (d) => d.id === memo.targetId,
        );
        assert.equal(target.outstandingMinor, 3000);
        assert.equal(target.documentType, kind);
      }
      await call(
        `/actions/memos/${memo.id}/post`,
        body({ version: stale.version }),
        "post",
        409,
      );
    },
  );
test("memo void does not touch ledger; invalid cross-party memo is rejected", async () => {
  let r = await save("memos", {
    kind: "AR_DEBIT_MEMO",
    partyId: customer.id,
    date: "2026-12-03",
    dueDate: "2026-12-03",
    warehouseId: warehouse,
    reason: "Draft charge",
    lines: [
      {
        description: "Service",
        quantity: 1,
        unitPriceMinor: 1000,
        accountId: account("4000"),
      },
    ],
  });
  const before = await call("/data/journals?companyId=1");
  r = await act("memos", r, "void", { reason: "Not required" });
  assert.equal(r.status, "VOID");
  assert.equal(
    (await call("/data/journals?companyId=1")).length,
    before.length,
  );
  const bill = await invoice(false);
  await call(
    "/data/memos",
    body({
      kind: "AR_CREDIT_MEMO",
      partyId: customer.id,
      documentId: bill.id,
      date: "2026-12-03",
      warehouseId: warehouse,
      reason: "Wrong side",
      lines: [{ lineIndex: 0, quantity: 1 }],
    }),
    "post",
    400,
  );
});
test("P&L statement subtotals reconcile to ledger net profit", async () => {
  const r = await call(
    "/reports/profit-loss?companyId=1&from=2026-12-01&asOf=2026-12-31",
  );
  assert.equal(r.statementRows.at(-1).amountMinor, r.profitMinor);
  assert.ok(r.statementRows.some((r) => r.description === "Gross profit"));
});
test("master pagination uses stable code order and literal search", async () => {
  const r = await call("/masters/customers?companyId=1&limit=2");
  assert.equal(r.rows.length, 2);
  assert.ok(r.total >= 2);
  const literal = await save("customers", {
    code: "LITERAL.*",
    name: "Literal search",
  });
  const result = await call(
    "/masters/customers?companyId=1&q=" + encodeURIComponent("LITERAL.*"),
  );
  assert.deepEqual(
    result.rows.map((r) => r.id),
    [literal.id],
  );
  await call(
    "/masters/customers?companyId=1&limit=1000",
    undefined,
    "get",
    400,
  );
});
test("paged master grid preserves grouped filters, stable sorting, counts and export scope", async () => {
  const state = {
    search: "",
    quick: [],
    advanced: {
      type: "group",
      join: "OR",
      children: [
        { type: "rule", field: "code", op: "equals", value: customer.code },
        { type: "rule", field: "code", op: "equals", value: "LITERAL.*" },
      ],
    },
    sort: [{ field: "code", direction: "asc" }],
    columns: ["code", "name"],
    pageSize: 10,
  };
  const query = encodeURIComponent(JSON.stringify(state));
  const result = await call(
    "/masters/customers/grid?companyId=1&limit=1&state=" + query,
  );
  assert.equal(result.total, 2);
  assert.equal(result.rows.length, 1);
  const second = await call(
    "/masters/customers/grid?companyId=1&offset=1&limit=1&state=" + query,
  );
  assert.notEqual(result.rows[0].id, second.rows[0].id);
  const exported = await call(
    "/masters/customers/grid?companyId=1&limit=20000&state=" + query,
  );
  assert.equal(exported.rows.length, 2);
  assert.ok(
    exported.rows.every((r) => [customer.code, "LITERAL.*"].includes(r.code)),
  );
  const bad = {
    ...state,
    quick: [
      { type: "rule", field: "passwordHash", op: "contains", value: "x" },
    ],
  };
  await call(
    "/masters/customers/grid?companyId=1&state=" +
      encodeURIComponent(JSON.stringify(bad)),
    undefined,
    "get",
    400,
  );
});
test("compact workspace bounds party payload but remote lookup retrieves a customer outside it", async () => {
  const { db } = await connect();
  for (let n = 0; n < 110; n++)
    await db.collection("customers").insertOne({
      companyId: 1,
      id: 900000 + n,
      code: "REMOTE" + String(n).padStart(3, "0"),
      name: "Remote customer " + n,
      isActive: true,
      version: 1,
      controlAccountId: customer.controlAccountId,
    });
  const compact = await call("/workspace?companyId=1&compact=1");
  assert.equal(compact.customers.length, 100);
  assert.ok(!compact.customers.some((c) => c.id === 900109));
  const search = await call("/masters/customers?companyId=1&q=REMOTE109");
  assert.equal(search.rows[0].id, 900109);
  const selected = await call("/data/customers/900109?companyId=1");
  assert.equal(selected.name, "Remote customer 109");
});
test("Sales-only clerk cannot create an AP credit or access supplier grid", async () => {
  const login = await call("/auth/login", {
      email: "clerk16@example.test",
      password: "clerk-password-123",
    }),
    auth = login.accessToken;
  const bill = await invoice(false);
  await call(
    "/data/credits",
    body({
      documentId: bill.id,
      date: "2026-12-03",
      reason: "Cross-module attempt",
      lines: [{ lineIndex: 0, quantity: 1 }],
    }),
    "post",
    403,
    auth,
  );
  await call("/masters/suppliers?companyId=1", undefined, "get", 403, auth);
  await call(
    "/masters/customers/grid?companyId=999&state=" +
      encodeURIComponent(
        JSON.stringify({
          search: "",
          quick: [],
          advanced: null,
          sort: [],
          columns: ["code"],
          pageSize: 25,
        }),
      ),
    undefined,
    "get",
    403,
    auth,
  );
});
test("foreign credit memo preserves native and base totals in drafts and posted print snapshots", async () => {
  await save("exchangeRates", {
    currencyCode: "USD",
    date: "2026-12-01",
    rate: "300",
  });
  const inv = await invoice(true, 10000, { currencyCode: "USD" });
  let m = await save("memos", {
    kind: "AR_CREDIT_MEMO",
    partyId: customer.id,
    documentId: inv.id,
    date: "2026-12-03",
    warehouseId: warehouse,
    reason: "Foreign partial credit",
    lines: [{ lineIndex: 0, quantity: "0.25" }],
  });
  assert.equal(m.totalMinor, 750000);
  assert.equal(m.totalCurrencyMinor, 2500);
  m = await act("memos", m, "post");
  assert.equal(m.currencyCode, "USD");
  assert.equal(m.totalMinor, 750000);
  assert.equal(m.totalCurrencyMinor, 2500);
  assert.equal(m.lines[0].netCurrencyMinor, 2500);
  assert.equal(m.lines[0].netMinor, 750000);
});
test("memo approval policy blocks release until independent approval and edits invalidate the old approval", async () => {
  const manager = await call(
    "/users",
    body({
      fullName: "Memo reviewer",
      email: "memo-reviewer@example.test",
      password: "reviewer-password-123",
      role: "STAFF",
      permissions: [
        {
          moduleCode: "SALES",
          canRead: true,
          canWrite: true,
          canApprove: true,
        },
        { moduleCode: "CONTROLS", canRead: true, canApprove: true },
      ],
    }),
  );
  const login = await call("/auth/login", {
      email: manager.email,
      password: "reviewer-password-123",
    }),
    auth = login.accessToken;
  await save("approvalPolicies", {
    code: "MEMO-REVIEW",
    name: "Memo independent review",
    entityType: "MEMO",
    approverIds: [manager.id],
    isActive: true,
  });
  let r = await save("memos", {
    kind: "AR_DEBIT_MEMO",
    partyId: customer.id,
    date: "2026-12-04",
    dueDate: "2026-12-04",
    warehouseId: warehouse,
    reason: "Review charge",
    lines: [
      {
        description: "Service",
        quantity: 1,
        unitPriceMinor: 1000,
        accountId: account("4000"),
      },
    ],
  });
  await call(
    `/actions/memos/${r.id}/post`,
    body({ version: r.version }),
    "post",
    409,
  );
  const approval = await call(
    "/workflows/approval",
    body({ entityType: "MEMO", entityId: r.id }),
  );
  await call(
    `/actions/approvals/${approval.id}/decide`,
    body({ decision: "APPROVE", reason: "Checked supporting document" }),
    "post",
    200,
    auth,
  );
  r = await call(
    `/data/memos/${r.id}`,
    body({ ...r, reason: "Edited charge after review" }),
    "patch",
  );
  await call(
    `/actions/memos/${r.id}/post`,
    body({ version: r.version }),
    "post",
    409,
  );
  const newApproval = await call(
    "/workflows/approval",
    body({ entityType: "MEMO", entityId: r.id }),
  );
  await call(
    `/actions/approvals/${newApproval.id}/decide`,
    body({ decision: "APPROVE", reason: "Checked amended document" }),
    "post",
    200,
    auth,
  );
  const posted = await act("memos", r, "post");
  assert.equal(posted.status, "POSTED");
});
test("explicit delete authority grants unused-party deletion without administrator privileges", async () => {
  await call(
    "/users",
    body({
      fullName: "Customer controller",
      email: "party-delete@example.test",
      password: "party-delete-password-123",
      role: "STAFF",
      permissions: [
        { moduleCode: "SALES", canRead: true, canWrite: true, canDelete: true },
      ],
    }),
  );
  const login = await call("/auth/login", {
    email: "party-delete@example.test",
    password: "party-delete-password-123",
  });
  const unused = await save("customers", {
    code: "AUTHORIZED-DELETE",
    name: "Unused duplicate",
  });
  await call(
    `/actions/customers/${unused.id}/delete`,
    body({ version: unused.version, reason: "Verified unused duplicate" }),
    "post",
    200,
    login.accessToken,
  );
  const existing = (await call("/data/customers?companyId=1")).find(
    (c) => c.id === customer.id,
  );
  await call(
    `/actions/customers/${customer.id}/delete`,
    body({
      version: existing.version,
      reason: "Still cannot delete used customer",
    }),
    "post",
    409,
    login.accessToken,
  );
});
test("browser-only login issues an HTTP-only cookie, rejects cross-site writes and logout revokes it", async () => {
  const agent = request.agent(app);
  const login = await agent.post("/api/v1/auth/login").send({
    email: "party-delete@example.test",
    password: "party-delete-password-123",
    sessionOnly: true,
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.accessToken, undefined);
  assert.match(login.headers["set-cookie"][0], /HttpOnly/);
  assert.match(login.headers["set-cookie"][0], /SameSite=Strict/);
  assert.equal((await agent.get("/api/v1/auth/me")).status, 200);
  const denied = await agent
    .post("/api/v1/data/customers")
    .set("Origin", "https://untrusted.example")
    .set("Idempotency-Key", randomUUID())
    .send(body({ code: "CSRF", name: "Blocked" }));
  assert.equal(denied.status, 403);
  assert.equal((await agent.post("/api/v1/auth/logout").send({})).status, 200);
  assert.equal((await agent.get("/api/v1/auth/me")).status, 401);
});

test("an approved increasing memo posts once when both invoice and memo approval policies exist", async () => {
  const users = await call("/users?companyId=1"),
    reviewer = users.find((u) => u.email === "memo-reviewer@example.test");
  await save("approvalPolicies", {
    code: "INVOICE-REVIEW",
    name: "Invoice independent review",
    entityType: "DOCUMENT",
    approverIds: [reviewer.id],
    isActive: true,
  });
  let m = await save("memos", {
    kind: "AR_DEBIT_MEMO",
    partyId: customer.id,
    date: "2026-12-04",
    warehouseId: warehouse,
    reason: "Additional approved charge",
    lines: [
      {
        description: "Charge",
        quantity: 1,
        unitPriceMinor: 2000,
        accountId: account("4000"),
      },
    ],
  });
  const approval = await call(
    "/workflows/approval",
    body({ entityType: "MEMO", entityId: m.id }),
  );
  const login = await call("/auth/login", {
    email: reviewer.email,
    password: "reviewer-password-123",
  });
  await call(
    `/actions/approvals/${approval.id}/decide`,
    body({ decision: "APPROVE", reason: "Approved memo basis" }),
    "post",
    200,
    login.accessToken,
  );
  m = await act("memos", m, "post");
  assert.equal(m.status, "POSTED");
});
test("malformed bodies and contact-field objects are rejected before persisting master data", async () => {
  const raw = await request(app)
    .post("/api/v1/data/customers")
    .set("Authorization", "Bearer " + token)
    .set("Content-Type", "text/plain")
    .send("not json");
  assert.equal(raw.status, 400);
  await call(
    "/data/customers",
    body({ code: "OBJECT-EMAIL", name: "Bad", email: { $ne: null } }),
    "post",
    400,
  );
  await call(
    "/data/customers",
    body({ code: "INVALID-EMAIL", name: "Bad", email: "not-an-email" }),
    "post",
    400,
  );
  await call(
    "/data/customers",
    body({ code: "BAD-ACTIVE", name: "Bad", isActive: "false" }),
    "post",
    400,
  );
  assert.ok(
    !(await call("/data/customers?companyId=1")).some(
      (c) => c.code === "OBJECT-EMAIL",
    ),
  );
});

test('schema migration is repeatable and leaves financial records and user credentials unchanged', {skip:process.env.KRUXUS_MODEL_TEST==='1'}, async()=>{
 const {execFileSync}=await import('node:child_process');const {createHash}=await import('node:crypto');const {db}=await connect();
 const digest=async()=>{const out={};for(const name of ['documents','journals','stocks','settlements','advances','credits','users'])out[name]=await db.collection(name).find({},{projection:{_id:0}}).sort({id:1}).toArray();return createHash('sha256').update(JSON.stringify(out)).digest('hex');};
 const before=await digest();
 for(let n=0;n<2;n++){const result=execFileSync(process.execPath,['scripts/migrate.js'],{env:process.env,encoding:'utf8'});assert.match(result,/Existing business records and ledger entries were not changed/);}
 assert.equal(await digest(),before);assert.equal((await db.collection('schemaVersions').findOne({_id:'application'})).version,5);
});
