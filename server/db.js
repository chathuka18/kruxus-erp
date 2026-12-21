import { MongoClient } from "mongodb";
import { AsyncLocalStorage } from "node:async_hooks";
let connection;
// Multi-tenancy: each tenant (client organisation) has its own database. The
// system database (MONGODB_DB) is the default tenant "main" and holds the
// tenant registry. Requests run inside a tenant context set after sign-in.
export const tenantContext = new AsyncLocalStorage();
export const systemDbName = () => process.env.MONGODB_DB || "kruxus_automated_test";
export const currentDbName = () => tenantContext.getStore()?.dbName || systemDbName();
export const currentTenant = () => tenantContext.getStore()?.code || "main";
export const inTenant = (t, work) => tenantContext.run({ code: t.code, dbName: t.dbName }, work);
export async function systemDb() {
  const { client } = await connection_();
  return client.db(systemDbName());
}
export function installTestDatabase(value) {
  if (process.env.NODE_ENV !== "test")
    throw new Error(
      "Test database injection is only available in NODE_ENV=test",
    );
  connection = Promise.resolve(value);
}
export async function connect() {
  const { client, db } = await connection_();
  const name = currentDbName();
  return { client, db: name === systemDbName() || name === db.databaseName ? db : client.db(name) };
}
async function connection_() {
  if (connection) return connection;
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  if (!/^[a-zA-Z0-9_-]+$/.test(process.env.MONGODB_DB || ""))
    throw new Error(
      "MONGODB_DB is required and must be a simple database name",
    );
  if (!connection) {
    const client = new MongoClient(process.env.MONGODB_URI, {
      maxPoolSize: 5,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 20000,
      ...(process.env.NODE_ENV === "test" && process.env.MONGODB_TEST_PROXY_PORT
        ? {
            proxyHost: "127.0.0.1",
            proxyPort: Number(process.env.MONGODB_TEST_PROXY_PORT),
          }
        : {}),
    });
    connection = client
      .connect()
      .then(() => ({ client, db: client.db(process.env.MONGODB_DB) }))
      .catch((e) => {
        connection = null;
        throw e;
      });
  }
  return connection;
}
export async function close() {
  if (connection) {
    const { client } = await connection;
    await client.close();
    connection = null;
  }
}
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (message, status = 400) => {
  throw new Problem(status, message);
};
export function publicRow(row) {
  if (!row) return row;
  const { _id, passwordHash, ...rest } = row;
  return rest;
}
export class Store {
  constructor(db, session, companyId, userId) {
    Object.assign(this, { db, session, companyId, userId });
  }
  collection(name) {
    return this.db.collection(name);
  }
  async all(name, filter = {}) {
    return await this.collection(name)
      .find(
        { companyId: this.companyId, ...filter },
        { session: this.session, projection: { _id: 0, passwordHash: 0 } },
      )
      .sort({ id: -1 })
      .toArray();
  }
  async get(name, id) {
    const r = await this.collection(name).findOne(
      { companyId: this.companyId, id: Number(id) },
      { session: this.session, projection: { _id: 0, passwordHash: 0 } },
    );
    if (!r) fail("Record not found", 404);
    return r;
  }
  async id() {
    const r = await this.collection("sequences").findOneAndUpdate(
      { _id: `company:${this.companyId}` },
      { $inc: { value: 1 } },
      { upsert: true, returnDocument: "after", session: this.session },
    );
    return r.value;
  }
  async add(name, body) {
    const row = {
      ...body,
      companyId: this.companyId,
      id: await this.id(),
      version: 1,
      createdBy: this.userId,
      createdAt: new Date().toISOString(),
    };
    await this.collection(name).insertOne(row, { session: this.session });
    return publicRow(row);
  }
  async set(name, id, patch) {
    await this.get(name, id);
    const {
      id: ignoredId,
      companyId: ignoredCompany,
      version: ignoredVersion,
      createdAt: ignoredCreatedAt,
      createdBy: ignoredCreatedBy,
      _id: ignoredMongo,
      ...safe
    } = patch;
    await this.collection(name).updateOne(
      { companyId: this.companyId, id: Number(id) },
      {
        $set: { ...safe, updatedAt: new Date().toISOString() },
        $inc: { version: 1 },
      },
      { session: this.session },
    );
    return this.get(name, id);
  }
  async audit(action, entityId, details = {}) {
    return this.add("audit", { action, entityId, userId: this.userId, ...details });
  }
}
export async function transaction(companyId, userId, work) {
  const { client, db } = await connect();
  const session = client.startSession();
  try {
    return await session.withTransaction(
      async () => {
        const company = await db
          .collection("companies")
          .findOneAndUpdate(
            { id: Number(companyId) },
            { $inc: { revision: 1 } },
            { session, returnDocument: "after" },
          );
        if (!company) fail("Company not found", 404);
        if (!company.memberIds.includes(userId))
          fail("Company access denied", 403);
        return work(new Store(db, session, Number(companyId), userId));
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        readPreference: "primary",
        maxCommitTimeMS: 10000,
      },
    );
  } finally {
    await session.endSession();
  }
}
export async function indexes(db) {
  await db.collection('bankReferences').createIndex({companyId:1,sourceCollection:1,sourceId:1,glAccountId:1},{unique:true});
  await db.collection('bankReferences').createIndex({companyId:1,journalId:1,glAccountId:1});
  await db.collection('bankReferences').createIndex({companyId:1,glAccountId:1,bank_ref_norm:1,amountMinor:1,date:1});
  await db.collection('bankLines').createIndex({companyId:1,bankAccountId:1,status:1,date:1});
  await db.collection('bankLines').createIndex({companyId:1,bankAccountId:1,line_hash:1},{unique:true,partialFilterExpression:{line_hash:{$type:'string'}}});
  await db.collection('bankMatches').createIndex({companyId:1,bankAccountId:1,status:1});
  await db.collection('bankReconSessions').createIndex({companyId:1,bankAccountId:1,status:1,periodTo:1});

  for (const name of [
    "accounts",
    "customers",
    "suppliers",
    "items",
    "warehouses",
    "taxRates",
    "periods",
    "documents",
    "settlements",
    "journals",
    "stockTags",
    "stocks",
    "stockMoves",
    "orders",
    "fulfillments",
    "bankAccounts", "bankReferences", "bankStatementImports", "bankMatches", "bankMatchRules", "bankReconSessions", "bankNotifications",
    "bankLines",
    "bankReconciliations",
    "assets",
    "assetCategories",
    "approvals",
    "approvalPolicies",
    "expenses",
    "recurring",
    "deferrals",
    "repairs",
    "rfqs",
    "supplierQuotes",
    "counts",
    "audit",
    "gridViews", "gridPreferences",
    "requests",
    "imports",
    "exchangeRates",
    "revaluations",
    "paymentPlans",
    "repairReservations",
    "warrantyClaims",
    "procurementAwards",
    "posReturns",
    "credits",
    "creditUses",
    "advances",
    "advanceUses",
    "stockCounts",
    "posSessions",
    "posSales",
    "branches",
    "costCenters",
    "budgets",
    "yearCloses",
    "cheques",
    "activities",
    "requisitions",
    "supplierPrices",
    "taxWithholdings",
    "assetTransfers",
    "unitsOfMeasure", "currencies", "priceLists", "productionBatches", "dispatches", "applications", "controlSettings",
  ]) {
    await db
      .collection(name)
      .createIndex({ companyId: 1, id: 1 }, { unique: true });
  }
  for (const name of [
    "accounts",
    "customers",
    "suppliers",
    "items",
    "warehouses",
    "taxRates",
    "assetCategories",
    "unitsOfMeasure",
    "currencies",
  ])
    await db
      .collection(name)
      .createIndex({ companyId: 1, code: 1 }, { unique: true });
  await db.collection("users").createIndex({ email: 1 }, { unique: true });
  await db.collection("users").createIndex({ id: 1 }, { unique: true });
  await db.collection("companies").createIndex({ id: 1 }, { unique: true });
  await db
    .collection("stocks")
    .createIndex({ companyId: 1, itemId: 1, warehouseId: 1 }, { unique: true });
  await db
    .collection("requests")
    .createIndex({ companyId: 1, key: 1 }, { unique: true });
  await db.collection("documents").createIndex(
    { companyId: 1, supplierInvoiceKey: 1 },
    {
      unique: true,
      partialFilterExpression: { supplierInvoiceKey: { $type: "string" } },
    },
  );
}
