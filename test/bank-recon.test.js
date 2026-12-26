import { test, before, beforeEach, after } from "node:test";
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
    await initializeBankTests();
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
  const r = await request(app)
    [method]("/api/v1" + path)
    .set("Authorization", "Bearer " + auth)
    .set("Idempotency-Key", key)
    .send(body);
  assert.equal(r.status, expected, path + ": " + JSON.stringify(r.body));
  return r.body;
}

let bank,
  bankGL,
  equity,
  charges,
  interest,
  suspense,
  manager,
  customer,
  item,
  warehouse;
const save = (kind, b) => call("/data/" + kind, { companyId: 1, ...b });
const action = (a, b = {}) =>
  call("/bank/" + a, { companyId: 1, bankAccountId: bank.id, ...b });
const act = (kind, id, a, b = {}) =>
  call(`/actions/${kind}/${id}/${a}`, { companyId: 1, ...b });
async function initializeBankTests() {
  await save("periods", {
    code: "2026",
    name: "2026",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  const ws = await call("/workspace?companyId=1");
  equity = ws.accounts.find((a) => a.code === "3000").id;
  warehouse = ws.warehouses[0].id;
  charges = await save("accounts", {
    code: "BCH",
    name: "Bank charges",
    accountType: "EXPENSE",
    normalBalance: "DEBIT",
  });
  interest = await save("accounts", {
    code: "BINT",
    name: "Bank interest",
    accountType: "INCOME",
    normalBalance: "CREDIT",
  });
  suspense = await save("accounts", {
    code: "BSUS",
    name: "Unidentified receipts",
    accountType: "LIABILITY",
    normalBalance: "CREDIT",
  });
  customer = await save("customers", { code: "BANK-C", name: "ABC Customer" });
  item = await save("items", {
    code: "BANK-SVC",
    name: "Service",
    itemType: "SERVICE",
  });
  const u = await call("/users", {
    companyId: 1,
    fullName: "Finance manager",
    email: "bank-finance@example.test",
    password: "bank-finance-password-123",
    role: "STAFF",
    permissions: [
      {
        moduleCode: "BANKING",
        canRead: true,
        canWrite: true,
        canApprove: true,
        bankRole: "FINANCE_MANAGER",
      },
    ],
  });
  manager = (
    await request(app)
      .post("/api/v1/auth/login")
      .send({ email: u.email, password: "bank-finance-password-123" })
  ).body.accessToken;
}
beforeEach(async () => {
  const code = "BNK" + ++counter;
  bankGL = await save("accounts", {
    code,
    name: code,
    accountType: "ASSET",
    normalBalance: "DEBIT",
    isCashAccount: true,
  });
  bank = await save("bankAccounts", {
    code,
    name: code,
    accountNumber: "1234567890",
    glAccountId: bankGL.id,
  });
  bank = await action("settings", {
    version: bank.version,
    chargesAccountId: charges.id,
    interestAccountId: interest.id,
    suspenseAccountId: suspense.id,
    reason: "Initial bank UAT configuration",
  });
});
async function deposit(
  amount,
  ref = "REF-" + ++counter,
  method = "TRANSFER",
  date = "2026-12-02",
) {
  const r = await call("/workflows/bank", {
    companyId: 1,
    bankAccountId: bank.id,
    mode: "DEPOSIT",
    date,
    amountMinor: amount,
    offsetAccountId: equity,
    memo: "UAT bank deposit",
    bankRef: ref,
    paymentMethod: method,
  });
  return act("expenses", r.id, "post");
}
async function statement(content, extra = {}) {
  const p = await action("preview", {
    format: "CSV",
    fileName: "uat.csv",
    content: "date,description,reference,debit,credit\n" + content,
    ...extra,
  });
  return action("confirm", {
    importId: p.id,
    confirmOpeningDifference: true,
    acceptValidRows: true,
  });
}
async function invoice(value = 10000) {
  const r = await save("documents", {
    kind: "AR_INVOICE",
    partyId: customer.id,
    date: "2026-12-01",
    dueDate: "2026-12-31",
    warehouseId: warehouse,
    lines: [{ itemId: item.id, quantity: 1, unitPriceMinor: value }],
  });
  return act("documents", r.id, "post");
}

test("AR payments need one optional reference; variants normalise", async () => {
  const inv = await invoice();
  const body = {
    companyId: 1,
    kind: "AR_RECEIPT",
    partyId: customer.id,
    cashAccountId: bankGL.id,
    date: "2026-12-02",
    allocations: [{ documentId: inv.id, amountMinor: 1000 }],
  };
  const blank = await call("/data/settlements", body);
  assert.equal(blank.bankRef || blank.bank_ref, blank.number, "a blank reference becomes the receipt number");
  for (const ref of ["TT-INV 1045", "tt/inv1045", "TTINV1045"]) {
    const r = await call("/data/settlements", {
      ...body,
      bankRef: ref,
      allocations: [{ documentId: inv.id, amountMinor: 1000 + ++counter }],
    });
    assert.equal(r.bank_ref_norm, "TTINV1045");
  }
  assert(
    (await call("/data/documents?companyId=1")).find((x) => x.id === inv.id)
      .outstandingMinor > 0,
  );
});
test("a bank transaction needs no reference; a journal must not move bank money", async () => {
  await call(
    "/workflows/bank",
    {
      companyId: 1,
      bankAccountId: bank.id,
      mode: "DEPOSIT",
      date: "2026-12-02",
      amountMinor: 10000,
      offsetAccountId: equity,
      memo: "Missing reference",
    },
    "post",
  );
  await call(
    "/workflows/journal",
    {
      companyId: 1,
      date: "2026-12-02",
      memo: "Missing bank journal reference",
      lines: [
        { accountId: bankGL.id, debitMinor: 10000 },
        { accountId: equity, creditMinor: 10000 },
      ],
    },
    "post",
    400,
  );
});
test("duplicate ref+bank+amount is blocked and supervisor reason retained", async () => {
  await deposit(10000, "DUP-0001");
  await call(
    "/workflows/bank",
    {
      companyId: 1,
      bankAccountId: bank.id,
      mode: "DEPOSIT",
      date: "2026-12-03",
      amountMinor: 10000,
      offsetAccountId: equity,
      memo: "Duplicate",
      bankRef: "dup/0001",
    },
    "post",
    409,
  );
  const r = await call("/workflows/bank", {
    companyId: 1,
    bankAccountId: bank.id,
    mode: "DEPOSIT",
    date: "2026-12-03",
    amountMinor: 10000,
    offsetAccountId: equity,
    memo: "Reviewed duplicate",
    bankRef: "dup/0001",
    duplicateOverrideReason: "Two separate deposits confirmed by supervisor",
  });
  assert(r.id);
  const { db } = await connect();
  assert(
    (
      await db.collection("bankReferences").find({ sourceId: r.id }).toArray()
    )[0].duplicateOverrideReason,
  );
});
test("CSV import preview, duplicates, original retention and balance control", async () => {
  const content = "2026-12-02,Deposit,REF-0001,0,100.00";
  const p = await action("preview", {
    format: "CSV",
    fileName: "original.csv",
    content: "date,description,reference,debit,credit\n" + content,
    openingBalanceMinor: 0,
    closingBalanceMinor: 10000,
  });
  assert.equal(p.lines.length, 1);
  assert.equal(p.originalBase64, undefined);
  const first = await action("confirm", { importId: p.id });
  assert.equal(first.imported, 1);
  const again = await statement(content, {
    openingBalanceMinor: 0,
    closingBalanceMinor: 10000,
  });
  assert.equal(again.imported, 0);
  assert.equal(again.duplicates, 1);
  await call(
    "/bank/preview",
    {
      companyId: 1,
      bankAccountId: bank.id,
      format: "CSV",
      content: "date,description,reference,debit,credit\n" + content,
      openingBalanceMinor: 0,
      closingBalanceMinor: 9999,
    },
    "post",
    400,
  );
  const file = await call(`/bank/imports/${p.id}/file?companyId=1`);
  assert(Buffer.from(file.fileBase64, "base64").toString().includes(content));
});
test("row errors remain explicit and valid rows need confirmation", async () => {
  const p = await action("preview", {
    format: "CSV",
    content:
      "date,description,reference,debit,credit\n2026-12-02,Good,GOOD-1,0,10\nbad,Bad,BAD-1,0,10",
  });
  assert.equal(p.errors.length, 1);
  await call(
    "/bank/confirm",
    { companyId: 1, bankAccountId: bank.id, importId: p.id },
    "post",
    400,
  );
  assert.equal(
    (await action("confirm", { importId: p.id, acceptValidRows: true }))
      .imported,
    1,
  );
});
test("exact reference matching is automatic and amount-only ambiguity remains suggested", async () => {
  await deposit(12500000, "PAY-000456");
  const imported = await statement(
    "2026-12-02,CEFTS PAY-000456 ABC SUPPLIERS,PAY-000456,0,125000.00",
  );
  assert.equal(imported.matched, 1);
  await deposit(1000000, "AAA-10");
  await deposit(1000000, "BBB-10");
  await statement("2026-12-02,Unknown deposit,,0,10000.00");
  const ws = await call(
    `/bank/workspace?companyId=1&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
  );
  assert(
    ws.lines.some((l) => l.status === "SUGGESTED" && l.suggestions.length >= 2),
  );
});
test("tolerance difference posts bank charges and reconciles net bank amount", async () => {
  bank = await action("settings", {
    version: bank.version,
    amountToleranceMinor: 10000,
    reason: "Allow small bank deduction",
  });
  await deposit(5000000, "TT-CHARGE");
  const result = await statement("2026-12-02,Net receipt,TT-CHARGE,0,49950.00");
  assert.equal(result.matched, 1);
  const { db } = await connect();
  const matches = await db
    .collection("bankMatches")
    .find({ bankAccountId: bank.id, status: "ACTIVE" })
    .toArray();
  assert.equal(matches[0].differenceMinor, -5000);
  const j = await db
    .collection("journals")
    .findOne({ id: matches[0].adjustmentJournalId });
  assert(
    j.lines.some((l) => l.accountId === charges.id && l.debitMinor === 5000),
  );
});
test("one deposit groups three receipts by shared slip without reusing items", async () => {
  for (const value of [2500000, 3000000, 2000000])
    await deposit(value, "DS-778", "CASH_DEPOSIT");
  assert.equal(
    (await statement("2026-12-02,Deposit slip DS-778,DS-778,0,75000.00"))
      .matched,
    1,
  );
  const { db } = await connect();
  const m = await db
    .collection("bankMatches")
    .findOne({ bankAccountId: bank.id, status: "ACTIVE" });
  assert.equal(m.erpItems.length, 3);
  await call(
    "/bank/match",
    {
      companyId: 1,
      bankAccountId: bank.id,
      bankLineIds: m.bankLineIds,
      erpItems: m.erpItems,
    },
    "post",
    409,
  );
});
test("create receipt from statement posts and matches atomically", async () => {
  const inv = await invoice(10000);
  await statement("2026-12-02,Customer payment,CUSTOMER-1,0,100.00");
  const ws = await call(
    `/bank/workspace?companyId=1&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
  );
  const r = await action("create-entry", {
    lineId: ws.lines[0].id,
    type: "AR_RECEIPT",
    partyId: customer.id,
    allocations: [{ documentId: inv.id, amountMinor: 10000 }],
  });
  assert.equal(r.match.method, "CREATED_FROM_LINE");
  assert.equal(r.result.bank_ref, "CUSTOMER-1");
});
test("second-person close snapshots reports and locks original payment reversal", async () => {
  const inv = await invoice(10000);
  const receipt = await call("/data/settlements", {
    companyId: 1,
    kind: "AR_RECEIPT",
    partyId: customer.id,
    cashAccountId: bankGL.id,
    date: "2026-12-02",
    bankRef: "CLOSE-01",
    allocations: [{ documentId: inv.id, amountMinor: 10000 }],
  });
  await statement("2026-12-02,Receipt,CLOSE-01,0,100.00");
  let session = await action("start", {
    periodFrom: "2026-12-01",
    periodTo: "2026-12-31",
    statementClosingBalanceMinor: 10000,
  });
  session = await action("session", {
    sessionId: session.id,
    version: session.version,
    action: "submit",
  });
  await call(
    "/bank/session",
    {
      companyId: 1,
      bankAccountId: bank.id,
      sessionId: session.id,
      version: session.version,
      action: "approve",
    },
    "post",
    403,
  );
  session = await call(
    "/bank/session",
    {
      companyId: 1,
      bankAccountId: bank.id,
      sessionId: session.id,
      version: session.version,
      action: "approve",
    },
    "post",
    200,
    manager,
  );
  assert.equal(session.status, "APPROVED");
  assert.equal(session.snapshot.differenceMinor, 0);
  await call(
    `/actions/settlements/${receipt.id}/reverse`,
    { companyId: 1, date: "2027-01-01", reason: "Must be blocked" },
    "post",
    409,
  );
  const report = await call(
    `/bank/report?companyId=1&bankAccountId=${bank.id}&kind=statement&reconciliationId=${session.id}&format=pdf&to=2026-12-31`,
  );
  assert(
    Buffer.from(report.fileBase64, "base64").subarray(0, 4).toString() ===
      "%PDF",
  );
});
test("difference blocks submission and unused imports can be undone", async () => {
  await statement("2026-12-02,Unknown,UNKNOWN-2,0,100.00");
  const session = await action("start", {
    periodFrom: "2026-12-01",
    periodTo: "2026-12-31",
    statementClosingBalanceMinor: 10000,
  });
  await call(
    "/bank/session",
    {
      companyId: 1,
      bankAccountId: bank.id,
      sessionId: session.id,
      version: session.version,
      action: "submit",
    },
    "post",
    409,
  );
  const { db } = await connect();
  const imports = await db
    .collection("bankStatementImports")
    .find({ bankAccountId: bank.id, status: "ACTIVE" })
    .toArray();
  assert.equal(
    (
      await action("undo-import", {
        importId: imports[0].id,
        reason: "Discard unused test import",
      })
    ).status,
    "DELETED",
  );
});
test("CAMT XML and MT940 parse balances and reject DTD", async () => {
  const xml =
    '<Document><BkToCstmrStmt><Stmt><Acct><Ccy>LKR</Ccy></Acct><Bal><Tp><Cd>OPBD</Cd></Tp><Amt>0.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal><Bal><Tp><Cd>CLBD</Cd></Tp><Amt>10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal><Ntry><Amt Ccy="LKR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-12-02</Dt></BookgDt><AcctSvcrRef>XML-1</AcctSvcrRef><AddtlNtryInf>Deposit</AddtlNtryInf></Ntry></Stmt></BkToCstmrStmt></Document>';
  const p = await action("preview", { format: "CAMT.053", content: xml });
  assert.equal(p.lines[0].amountMinor, 1000);
  await call(
    "/bank/preview",
    {
      companyId: 1,
      bankAccountId: bank.id,
      format: "CAMT.053",
      content: "<!DOCTYPE x>" + xml,
    },
    "post",
    400,
  );
  const mt = await action("preview", {
    format: "MT940",
    content:
      ":20:TEST\n:60F:C261201LKR0,00\n:61:261202C10,00NTRFREF1\n:86:Deposit\n:62F:C261202LKR10,00",
  });
  assert.equal(mt.lines[0].amountMinor, 1000);
});
test("issued cheques use unused book leaves and cleared cheque matches by number", async () => {
  bank = await action("settings", {
    version: bank.version,
    nextChequeNumber: "004512",
    lastChequeNumber: "004520",
    reason: "Register cheque book leaves",
  });
  const supplier = await save("suppliers", {
    code: "CHQ-S" + counter,
    name: "Cheque supplier",
  });
  const bill = await save("documents", {
    kind: "AP_BILL",
    partyId: supplier.id,
    date: "2026-11-01",
    dueDate: "2026-11-30",
    warehouseId: warehouse,
    lines: [{ itemId: item.id, quantity: 1, unitPriceMinor: 50000 }],
  });
  await act("documents", bill.id, "post");
  const pay = await call("/data/settlements", {
    companyId: 1,
    kind: "AP_PAYMENT",
    partyId: supplier.id,
    cashAccountId: bankGL.id,
    date: "2026-11-01",
    paymentMethod: "CHEQUE",
    allocations: [{ documentId: bill.id, amountMinor: 50000 }],
  });
  assert.equal(pay.bank_ref, "004512");
  const result = await statement("2026-11-12,CHQ 004512,,500.00,0");
  assert.equal(result.matched, 1);
  const { db } = await connect();
  assert.equal(
    (await db.collection("bankAccounts").findOne({ id: bank.id }))
      .nextChequeNumber,
    "004513",
  );
});
test("foreign-currency bank amounts reconcile in bank currency while GL is in base", async () => {
  bank = await action("settings", {
    version: bank.version,
    currencyCode: "USD",
    reason: "Set USD bank denomination",
  });
  await save("exchangeRates", {
    currencyCode: "USD",
    date: "2026-12-01",
    rate: 300,
  });
  await deposit(10000, "USD-100");
  assert.equal(
    (await statement("2026-12-02,USD deposit,USD-100,0,100.00")).matched,
    1,
  );
  const w = await call(
    `/bank/workspace?companyId=1&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
  );
  assert.equal(w.balance.bookBalanceMinor, 10000);
  const { db } = await connect();
  const ref = await db
    .collection("bankReferences")
    .findOne({ bankAccountId: bank.id });
  assert.equal(ref.baseAmountMinor, 3000000);
  assert.equal(ref.amountMinor, 10000);
});
test("split clearing proposes and manually matches two bank lines to one ERP item", async () => {
  await deposit(10000, "SPLIT-01");
  await statement(
    "2026-12-02,Split one,SPLIT-01,0,40.00\n2026-12-02,Split two,SPLIT-01,0,60.00",
  );
  const w = await call(
    `/bank/workspace?companyId=1&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
  );
  assert(w.lines.some((l) => l.suggestions?.some((p) => p.tier === 6)));
  const m = await action("match", {
    bankLineIds: w.lines.map((l) => l.id),
    erpItems: [w.erpItems[0]],
  });
  assert.equal(m.matchType, "MANY_TO_ONE");
});
test("unmatching a tolerance match reverses its charge adjustment", async () => {
  bank = await action("settings", {
    version: bank.version,
    amountToleranceMinor: 100,
    reason: "Tolerance for unmatch test",
  });
  await deposit(10000, "UNDO-CHG");
  await statement("2026-12-02,Net receipt,UNDO-CHG,0,99.50");
  const { db } = await connect();
  const m = await db
    .collection("bankMatches")
    .findOne({ bankAccountId: bank.id, status: "ACTIVE" });
  await action("unmatch", {
    matchId: m.id,
    reason: "Incorrect match reviewed and undone",
  });
  const j = await db
    .collection("journals")
    .findOne({ id: m.adjustmentJournalId });
  assert(j.reversalJournalId);
  const rev = await db
    .collection("journals")
    .findOne({ id: j.reversalJournalId });
  assert(
    rev.lines.some((l) => l.accountId === charges.id && l.creditMinor === 50),
  );
});
test("auto-post charge rules create one entry; unidentified receipt resolves without second bank movement", async () => {
  await action("rule", {
    name: "Bank fees",
    ruleType: "AUTO_POST",
    keyword: "CHARGES",
    entryType: "CHARGE",
    glAccountId: charges.id,
    autoConfirm: true,
  });
  await statement("2026-12-02,MONTHLY CHARGES,FEES-01,10.00,0");
  let w = await call(
    `/bank/workspace?companyId=1&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
  );
  assert(w.lines.every((l) => l.status === "MATCHED"));
  const inv = await invoice(5000);
  await statement("2026-12-03,Unidentified deposit,UNKN-01,0,50.00");
  w = await call(
    `/bank/workspace?companyId=1&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
  );
  const line = w.lines.find((l) => l.reference === "UNKN-01");
  await action("create-entry", {
    lineId: line.id,
    type: "SUSPENSE",
    reason: "Payer unknown",
  });
  const result = await action("resolve-suspense", {
    lineId: line.id,
    partyId: customer.id,
    date: "2026-12-03",
    reason: "Identified payer and invoice",
    allocations: [{ documentId: inv.id, amountMinor: 5000 }],
  });
  assert(result.lines.every((l) => l.accountId !== bankGL.id));
});
test("Excel import and signed amounts use saved mappings", async () => {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet("Statement");
  sheet.addRow(["When", "Text", "Ref", "Amount"]);
  sheet.addRow(["02/12/2026", "Excel deposit", "XLSX-1", 12.5]);
  const p = await action("preview", {
    format: "XLSX",
    fileName: "statement.xlsx",
    fileBase64: Buffer.from(await book.xlsx.writeBuffer()).toString("base64"),
    mapping: {
      date: "When",
      description: "Text",
      reference: "Ref",
      amount: "Amount",
      dateFormat: "DD/MM/YYYY",
    },
  });
  assert.equal(p.lines[0].amountMinor, 1250);
  assert.equal(p.lines[0].date, "2026-12-02");
});
test("read-only banking user cannot mutate, approve, or see other company", async () => {
  const u = await call("/users", {
    companyId: 1,
    fullName: "Bank auditor",
    email: "bank-auditor@example.test",
    password: "bank-auditor-password-123",
    role: "STAFF",
    permissions: [
      { moduleCode: "BANKING", canRead: true, bankRole: "AUDITOR" },
    ],
  });
  const auth = (
    await request(app)
      .post("/api/v1/auth/login")
      .send({ email: u.email, password: "bank-auditor-password-123" })
  ).body.accessToken;
  await call(
    `/bank/workspace?companyId=1&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
    undefined,
    "get",
    200,
    auth,
  );
  await call(
    "/bank/auto-match",
    { companyId: 1, bankAccountId: bank.id },
    "post",
    403,
    auth,
  );
  await call(
    `/bank/workspace?companyId=999&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
    undefined,
    "get",
    403,
    auth,
  );
});
test("concurrent manual matches cannot consume one ERP item twice", async () => {
  await deposit(10000, "RACE-ERP");
  await statement(
    "2026-12-02,First line,NOREF-1,0,100.00\n2026-12-02,Second line,NOREF-2,0,100.00",
  );
  const w = await call(
    `/bank/workspace?companyId=1&bankAccountId=${bank.id}&from=2026-12-01&to=2026-12-31`,
  );
  const results = await Promise.all(
    w.lines.map((l) =>
      request(app)
        .post("/api/v1/bank/match")
        .set("Authorization", "Bearer " + token)
        .set("Idempotency-Key", randomUUID())
        .send({
          companyId: 1,
          bankAccountId: bank.id,
          bankLineIds: [l.id],
          erpItems: [w.erpItems[0]],
        }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
});
test("changed reconciliation requires resubmission and latest reopening unlocks matching", async () => {
  await deposit(10000, "REOPEN-01");
  await statement("2026-12-02,Deposit,REOPEN-01,0,100.00");
  let r = await action("start", {
    periodFrom: "2026-12-01",
    periodTo: "2026-12-31",
    statementClosingBalanceMinor: 10000,
  });
  r = await action("session", {
    sessionId: r.id,
    version: r.version,
    action: "submit",
  });
  await deposit(5000, "REOPEN-TRANSIT");
  await call(
    "/bank/session",
    {
      companyId: 1,
      bankAccountId: bank.id,
      sessionId: r.id,
      version: r.version,
      action: "approve",
    },
    "post",
    409,
    manager,
  );
  r = await call(
    "/bank/session",
    {
      companyId: 1,
      bankAccountId: bank.id,
      sessionId: r.id,
      version: r.version,
      action: "reject",
      reason: "New transit item must be reviewed",
    },
    "post",
    200,
    manager,
  );
  r = await action("session", {
    sessionId: r.id,
    version: r.version,
    action: "submit",
  });
  r = await call(
    "/bank/session",
    {
      companyId: 1,
      bankAccountId: bank.id,
      sessionId: r.id,
      version: r.version,
      action: "approve",
    },
    "post",
    200,
    manager,
  );
  const snapshot = await call(
    `/bank/report?companyId=1&bankAccountId=${bank.id}&kind=statement&reconciliationId=${r.id}&to=2026-12-31`,
  );
  assert.equal(snapshot.depositsInTransitMinor, 5000);
  r = await call(
    "/bank/session",
    {
      companyId: 1,
      bankAccountId: bank.id,
      sessionId: r.id,
      version: r.version,
      action: "reopen",
      reason: "Finance review of latest period",
    },
    "post",
    200,
    manager,
  );
  assert.equal(r.status, "IN_PROGRESS");
});
test('500-line exact-reference batch matches without ambiguity or reuse', {timeout:180000}, async()=>{const {db}=await connect();for(let i=0;i<500;i++){const journalId=5000000+i,refId=6000000+i,lineId=7000000+i,amount=10000+i;await db.collection('journals').insertOne({companyId:1,id:journalId,version:1,entryDate:'2026-12-02',memo:'Load fixture '+i,sourceType:'BANK_TRANSACTION',sourceId:8000000+i,status:'POSTED',lines:[{accountId:bankGL.id,debitMinor:amount,creditMinor:0},{accountId:equity,debitMinor:0,creditMinor:amount}]});await db.collection('bankReferences').insertOne({companyId:1,id:refId,version:1,sourceCollection:'expenses',sourceId:8000000+i,glAccountId:bankGL.id,bankAccountId:bank.id,journalId,date:'2026-12-02',amountMinor:amount,baseAmountMinor:amount,bank_ref:'LOAD-'+i,bank_ref_norm:'LOAD'+i,paymentMethod:'TRANSFER',documentNumber:'LOAD-'+i,recon_status:'UNRECONCILED',status:'POSTED'});await db.collection('bankLines').insertOne({companyId:1,id:lineId,version:1,bankAccountId:bank.id,date:'2026-12-02',amountMinor:amount,creditMinor:amount,debitMinor:0,reference:'LOAD-'+i,description:'Bank load fixture '+i,status:'UNMATCHED'});}const start=performance.now();const result=await action('auto-match');console.log('BANK_500_LINE_MS',Math.round(performance.now()-start));assert.equal(result.matched,500);assert.equal((await db.collection('bankMatches').find({bankAccountId:bank.id,status:'ACTIVE'}).toArray()).length,500);});
