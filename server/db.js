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
  // For work that reads the same tables hundreds of times in one transaction (matching a
  // bank statement): each table is read once and kept in step with every write made here.
  fast() {
    this.kept ??= new Map();
    return this;
  }
  async keep(name) {
    if (!this.kept.has(name)) {
      const rows = await this.db.collection(name).find({ companyId: this.companyId }, { session: this.session, projection: { _id: 0, passwordHash: 0 } }).sort({ id: -1 }).toArray();
      this.kept.set(name, new Map(rows.map((r) => [r.id, r])));
    }
    return this.kept.get(name);
  }
  collection(name) {
    const c = this.db.collection(name);
    if (!this.kept) return c;
    const kept = this.kept;
    // a direct write goes past the kept copy, so that table is read again
    return new Proxy(c, { get: (t, k) => { const v = t[k]; if (typeof v !== "function") return v; if (/^(insert|update|delete|replace|bulk|findOneAnd)/.test(k)) return (...a) => { kept.delete(name); const r = v.apply(t, a); return r?.finally ? r.finally(() => kept.delete(name)) : r; }; return v.bind(t); } });
  }
  async all(name, filter = {}) {
    if (this.kept && Object.values(filter).every((v) => v === null || typeof v !== "object")) {
      const want = Object.entries(filter);
      return [...(await this.keep(name)).values()].filter((r) => want.every(([k, v]) => (v === null ? r[k] == null : Array.isArray(r[k]) ? r[k].includes(v) : r[k] === v))).sort((a, b) => b.id - a.id).map((r) => ({ ...r }));
    }
    return await this.collection(name)
      .find(
        { companyId: this.companyId, ...filter },
        { session: this.session, projection: { _id: 0, passwordHash: 0 } },
      )
      .sort({ id: -1 })
      .toArray();
  }
  async get(name, id) {
    if (this.kept) {
      const r = (await this.keep(name)).get(Number(id));
      if (!r) fail("Record not found", 404);
      return { ...r };
    }
    const r = await this.collection(name).findOne(
      { companyId: this.companyId, id: Number(id) },
      { session: this.session, projection: { _id: 0, passwordHash: 0 } },
    );
    if (!r) fail("Record not found", 404);
    return r;
  }
  async id() {
    if (this.kept) {
      if (!this.ids?.length) { const r = await this.db.collection("sequences").findOneAndUpdate({ _id: `company:${this.companyId}` }, { $inc: { value: 50 } }, { upsert: true, returnDocument: "after", session: this.session }); this.ids = Array.from({ length: 50 }, (_, i) => r.value - 49 + i); }
      return this.ids.shift();
    }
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
    await this.db.collection(name).insertOne(row, { session: this.session });
    this.kept?.get(name)?.set(row.id, publicRow(row));
    return publicRow(row);
  }
  // Many rows in two calls instead of two per row.
  async addMany(name, bodies) {
    if (!bodies.length) return [];
    const r = await this.collection("sequences").findOneAndUpdate({ _id: `company:${this.companyId}` }, { $inc: { value: bodies.length } }, { upsert: true, returnDocument: "after", session: this.session });
    const at = new Date().toISOString(), rows = bodies.map((b, i) => ({ ...b, companyId: this.companyId, id: r.value - bodies.length + 1 + i, version: 1, createdBy: this.userId, createdAt: at }));
    await this.collection(name).insertMany(rows, { session: this.session });
    return rows.map(publicRow);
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
    const now = { ...safe, updatedAt: new Date().toISOString() };
    for (const k of Object.keys(now)) if (now[k] === undefined) now[k] = null;
    await this.db.collection(name).updateOne(
      { companyId: this.companyId, id: Number(id) },
      {
        $set: now,
        $inc: { version: 1 },
      },
      { session: this.session },
    );
    const kept = this.kept?.get(name), before = kept?.get(Number(id));
    if (before) kept.set(before.id, { ...before, ...now, version: before.version + 1 });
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
    "vatReturns",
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
