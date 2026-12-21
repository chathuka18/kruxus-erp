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
const state = {
  search: "",
  quick: [{ type: "rule", field: "code", op: "contains", value: "C" }],
  advanced: null,
  sort: [{ field: "code", direction: "asc" }],
  columns: ["code", "name"],
  pageSize: 25,
};
const save = (b, auth = token, expected = 200) =>
  call(
    "/grid-views",
    {
      companyId: 1,
      screen: "customers",
      gridKey: "customers:Customers",
      name: "My customers",
      state,
      ...b,
    },
    "post",
    expected,
    auth,
  );
const list = (auth = token, company = 1) =>
  call(
    `/grid-views?companyId=${company}&screen=customers&gridKey=customers:Customers`,
    undefined,
    "get",
    200,
    auth,
  );
let staff, staffId, personal, shared, businessSnapshot;
async function snapshot() {
  const data = {};
  for (const kind of ["customers", "documents", "journals", "stocks"])
    data[kind] = await call("/data/" + kind + "?companyId=1");
  return data;
}
test("grid views are created for the authenticated owner and private by default", async () => {
  const customer = await call("/data/customers", {
    companyId: 1,
    code: "KEEP",
    name: "Existing customer",
  });
  await call("/data/periods", {
    companyId: 1,
    code: "2026",
    name: "2026",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  const ws = await call("/workspace?companyId=1");
  const invoice = await call("/data/documents", {
    companyId: 1,
    kind: "AR_INVOICE",
    partyId: customer.id,
    warehouseId: ws.warehouses[0].id,
    date: "2026-11-01",
    dueDate: "2026-11-30",
    lines: [
      {
        description: "Existing service",
        quantity: 1,
        unitPriceMinor: 123456,
        accountId: ws.accounts.find((a) => a.code === "4000").id,
      },
    ],
  });
  await call(`/actions/documents/${invoice.id}/post`, { companyId: 1 });
  businessSnapshot = await snapshot();
  personal = await save({ ownerId: 99999 });
  assert.equal(personal.ownerId, 1);
  assert.equal(personal.shared, false);
  const r = await list();
  assert.equal(r.userId, 1);
  assert.equal(r.views.length, 1);
});
test("read-only staff can save personal views but cannot share them or read others private views", async () => {
  const u = await call("/users", {
    companyId: 1,
    fullName: "Grid staff",
    email: "gridstaff@example.test",
    password: "grid-staff-password-123",
    role: "STAFF",
    permissions: [{ moduleCode: "SALES", canRead: true }],
  });
  staffId = u.id;
  const login = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: u.email, password: "grid-staff-password-123" });
  staff = login.body.accessToken;
  assert.equal((await list(staff)).views.length, 0);
  await save({ name: "Staff private" }, staff);
  await save({ name: "Forbidden shared", shared: true }, staff, 403);
  assert.equal((await list()).views.length, 1);
});
test("shared views are visible to authorized readers but cannot be overwritten or deleted by another reader", async () => {
  shared = await save({ name: "Shared customers", shared: true });
  const views = (await list(staff)).views;
  assert(views.some((v) => v.id === shared.id));
  assert(!views.some((v) => v.id === personal.id));
  await save(
    {
      id: shared.id,
      version: shared.version,
      name: "Take over",
      shared: false,
    },
    staff,
    403,
  );
  await call(
    `/grid-views/${shared.id}/delete`,
    { companyId: 1 },
    "post",
    403,
    staff,
  );
});
test("default filters belong to one user, survive reload, and do not change business records", async () => {
  const before = await call("/data/customers?companyId=1");
  await call(
    `/grid-views/${shared.id}/default`,
    { companyId: 1 },
    "post",
    200,
    staff,
  );
  assert.equal((await list(staff)).defaultViewId, shared.id);
  assert.equal((await list()).defaultViewId, null);
  assert.deepEqual(await call("/data/customers?companyId=1"), before);
});
test("saved filter updates enforce versions and duplicate names", async () => {
  const changed = await save({
    id: personal.id,
    version: personal.version,
    name: "Changed filter",
  });
  await save(
    { id: personal.id, version: personal.version, name: "Stale change" },
    token,
    409,
  );
  await save({ name: "changed FILTER" }, token, 409);
  await call(`/grid-views/${changed.id}/delete`, { companyId: 1 });
  assert(!(await list()).views.some((v) => v.id === changed.id));
});
test("company membership, screen grants and filter schema are enforced", async () => {
  await call(
    "/grid-views?companyId=99999&screen=customers&gridKey=customers:Customers",
    undefined,
    "get",
    403,
    staff,
  );
  await call(
    "/grid-views?companyId=1&screen=bankAccounts&gridKey=bank",
    undefined,
    "get",
    403,
    staff,
  );
  await save(
    {
      state: {
        quick: [{ type: "rule", field: "$where", op: "equals", value: "bad" }],
      },
    },
    token,
    400,
  );
  await save({ screen: "unknown-screen" }, token, 403);
  assert.deepEqual(await snapshot(), businessSnapshot);
});
