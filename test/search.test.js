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

test("search finds contact fields, literal punctuation and multiple words", async () => {
  const { db } = await connect();
  await db
    .collection("customers")
    .insertOne({
      id: 880001,
      companyId: 1,
      code: "U-C01",
      name: "Green Leaf Store",
      email: "orders+uat@example.test",
      phone: "0771234567",
      controlAccountId: 2,
      isActive: true,
    });
  await db
    .collection("suppliers")
    .insertOne({
      id: 880002,
      companyId: 1,
      code: "U-S01",
      name: "Hidden Supplier",
      email: "secret@example.test",
    });
  await db
    .collection("items")
    .insertOne({
      id: 880003,
      companyId: 1,
      code: "FG-CHILLI",
      name: "Chilli Powder",
      barcode: "BC-9955",
      itemType: "STOCK",
    });
  await db
    .collection("documents")
    .insertOne({
      id: 880004,
      companyId: 1,
      number: "INV-UAT-01",
      kind: "AR_INVOICE",
      partyId: 880001,
      externalRef: "REF+[1]",
      status: "DRAFT",
      lines: [{ itemId: 880003 }],
    });
  for (const q of [
    "ORDERS+UAT@EXAMPLE.TEST",
    "0771234567",
    "Leaf Green",
    "REF+[1]",
    "BC-9955",
  ])
    assert(
      (await call("/search?companyId=1&q=" + encodeURIComponent(q))).total > 0,
      q,
    );
  assert.equal(
    (await call("/search?companyId=1&q=" + encodeURIComponent(".*"))).total,
    0,
  );
});
test("search includes authorized related customer and item references", async () => {
  for (const q of ["Green INV-UAT", "FG-CHILLI", "Chilli"]) {
    const r = await call(
      "/search?companyId=1&type=documents&q=" + encodeURIComponent(q),
    );
    assert(r.rows.some((x) => x.id === 880004));
  }
  const r = await call("/search?companyId=1&q=INV-UAT-01");
  assert.equal(r.rows[0].reference, "INV-UAT-01");
  assert(r.rows[0].related.includes("Green Leaf"));
});
test("search paging is deterministic and validates inputs", async () => {
  const { db } = await connect();
  await Promise.all(
      Array.from({ length: 105 }, (_, i) => ({
        id: 881000 + i,
        companyId: 1,
        code: "PAGE" + i,
        name: "Paging search fixture",
      })).map(row=>db.collection('customers').insertOne(row)),
    );
  const first = await call("/search?companyId=1&type=customers&q=Paging"),
    next = await call("/search?companyId=1&type=customers&q=Paging&offset=100");
  assert.equal(first.total, 105);
  assert.equal(first.rows.length, 100);
  assert(first.hasMore);
  assert.equal(next.rows.length, 5);
  assert(!next.hasMore);
  assert(!first.rows.some((a) => next.rows.some((b) => a.id === b.id)));
  await call("/search?companyId=1&q=x&offset=-1", undefined, "get", 400);
  await call("/search?companyId=1&q=x&offset=1.5", undefined, "get", 400);
  await call("/search?companyId=1&q=x&type=users", undefined, "get", 400);
  assert.equal((await call("/search?companyId=1&q=")).total, 0);
});
test("search respects company and module permissions including joined fields", async () => {
  const u = await call("/users", {
    companyId: 1,
    fullName: "Search Reader",
    email: "search-reader@example.test",
    password: "search-reader-password-123",
    role: "STAFF",
    permissions: [{ moduleCode: "SALES", canRead: true }],
  });
  const login = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: u.email, password: "search-reader-password-123" });
  const auth = login.body.accessToken;
  assert.equal(
    (await call("/search?companyId=1&q=Hidden", undefined, "get", 200, auth))
      .total,
    0,
  );
  assert.equal(
    (
      await call(
        "/search?companyId=1&q=FG-CHILLI&type=documents",
        undefined,
        "get",
        200,
        auth,
      )
    ).total,
    0,
  );
  assert(
    (
      await call(
        "/search?companyId=1&q=Green&type=documents",
        undefined,
        "get",
        200,
        auth,
      )
    ).rows.some((r) => r.id === 880004),
  );
  await call("/search?companyId=999&q=Green", undefined, "get", 403, auth);
});
