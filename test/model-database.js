// Explicit test double for API/domain checks when a real mongod cannot run.
// This is NOT a MongoDB durability, isolation, or network integration test.
const clone = (x) => (x == null ? x : structuredClone(x));
function match(row, query) {
  return Object.entries(query || {}).every(([k, v]) => {
    const x = row[k];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if ("$in" in v) return v.$in.includes(x);
      if ("$type" in v) return typeof x === v.$type;
      if ("$ne" in v) return Array.isArray(x) ? !x.includes(v.$ne) : x !== v.$ne;
      if (["$lte", "$lt", "$gte", "$gt"].some((k) => k in v)) return x != null && (!("$lte" in v) || x <= v.$lte) && (!("$lt" in v) || x < v.$lt) && (!("$gte" in v) || x >= v.$gte) && (!("$gt" in v) || x > v.$gt);
      if ("$nin" in v) return !v.$nin.includes(x);
    }
    return Array.isArray(x) ? x.includes(v) : x === v;
  });
}
export function modelDatabase() {
  const rows = new Map(),
    indices = new Map();
  let oid = 0,
    queue = Promise.resolve();
  const records = (name) => {
    if (!rows.has(name)) rows.set(name, []);
    return rows.get(name);
  };
  const check = (name, row, ignore) => {
    for (const index of indices.get(name) || []) {
      if (
        !index.options.unique ||
        (index.options.partialFilterExpression &&
          !match(row, index.options.partialFilterExpression))
      )
        continue;
      const keys = Object.keys(index.keys);
      if (
        records(name).some(
          (r) => r !== ignore && keys.every((k) => r[k] === row[k]),
        )
      ) {
        const e = new Error("Duplicate key");
        e.code = 11000;
        throw e;
      }
    }
  };
  const project = (r, p) => {
    r = clone(r);
    if (r && p)
      for (const [k, v] of Object.entries(p)) if (v === 0) delete r[k];
    return r;
  };
  const collection = (name) => ({
    async createIndex(keys, options = {}) {
      if (!indices.has(name)) indices.set(name, []);
      indices.get(name).push({ keys, options });
      records(name);
    },
    async insertOne(input) {
      const row = clone(input);
      row._id ??= "mock-" + ++oid;
      check(name, row);
      records(name).push(row);
      return { insertedId: row._id };
    },
    async insertMany(list) { for (const one of list) await this.insertOne(one); },
    async countDocuments(q = {}) {
      return records(name).filter((r) => match(r, q)).length;
    },
    async findOne(q = {}, options = {}) {
      return project(
        records(name).find((r) => match(r, q)) || null,
        options.projection,
      );
    },
    find(q = {}, options = {}) {
      let selected = records(name).filter((r) => match(r, q));
      return {
        sort(order) {
          const [k, v] = Object.entries(order)[0];
          selected.sort((a, b) => (a[k] - b[k]) * v);
          return this;
        },
        limit(n) {
          selected = selected.slice(0, n);
          return this;
        },
        async toArray() {
          return selected.map((r) => project(r, options.projection));
        },
      };
    },
    async findOneAndUpdate(q, update, options = {}) {
      let row = records(name).find((r) => match(r, q));
      if (!row && options.upsert) {
        row = { ...q };
        records(name).push(row);
      }
      if (!row) return null;
      const next = clone(row);
      apply(next, update);
      check(name, next, row);
      Object.assign(row, next);
      return project(row, options.projection);
    },
    async updateOne(q, update) {
      const row = records(name).find((r) => match(r, q));
      if (!row) return { matchedCount: 0 };
      const next = clone(row);
      apply(next, update);
      check(name, next, row);
      Object.assign(row, next);
      return { matchedCount: 1 };
    },
    async updateMany(q, update) {
      for (const r of records(name).filter((r) => match(r, q)))
        apply(r, update);
    },
    async deleteOne(q) {
      const arr = records(name),
        i = arr.findIndex((r) => match(r, q));
      if (i >= 0) arr.splice(i, 1);
    },
  });
  function apply(row, u) {
    Object.assign(row, u.$set || {});
    for (const [k, v] of Object.entries(u.$inc || {}))
      row[k] = (row[k] || 0) + v;
    for (const [k, v] of Object.entries(u.$addToSet || {})) {
      row[k] ??= [];
      for (const one of v?.$each || [v]) if (!row[k].includes(one)) row[k].push(one);
    }
    for (const [k, v] of Object.entries(u.$pull || {})) row[k] = (row[k] || []).filter((x) => x !== v);
  }
  const makeDb = (dbName, prefix) => ({
    databaseName: dbName,
    collection: (name) => collection(prefix + name),
    async command() {
      return { ok: 1 };
    },
    async dropDatabase() {
      for (const k of [...rows.keys()]) if (k.startsWith(prefix)) rows.delete(k);
      for (const k of [...indices.keys()]) if (k.startsWith(prefix)) indices.delete(k);
    },
    listCollections() {
      return { async toArray() { return [...rows.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ name: k.slice(prefix.length) })); } };
    },
  });
  const dbs = new Map();
  const db = {
    databaseName: "kruxus_automated_test",
    collection,
    async command() {
      return { ok: 1 };
    },
    async dropDatabase() {
      rows.clear();
      indices.clear();
    },
    listCollections() {
      return {
        async toArray() {
          return [...rows.keys()].map((name) => ({ name }));
        },
      };
    },
  };
  const client = {
    db: (name) => {
      if (!name || name === db.databaseName || name === process.env.MONGODB_DB) return db;
      if (!dbs.has(name)) dbs.set(name, makeDb(name, name + "::"));
      return dbs.get(name);
    },
    async close() {},
    startSession() {
      return {
        async withTransaction(work) {
          const prior = queue;
          let release;
          queue = new Promise((r) => (release = r));
          await prior;
          const snapshot = clone(rows);
          try {
            return await work();
          } catch (e) {
            rows.clear();
            for (const [k, v] of snapshot) rows.set(k, v);
            throw e;
          } finally {
            release();
          }
        },
        async endSession() {},
      };
    },
  };
  return { client, db };
}
