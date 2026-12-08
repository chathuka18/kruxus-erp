// Idempotent upgrade to KRUXUS 1.6: verifies indexes, then runs the company upgrade
// (new accounts/sub-accounts, units of measure, currencies, stores, control settings)
// for every company. Existing posted records and ledger entries are never rewritten.
import { connect, indexes, close, transaction } from "../server/db.js";
import { upgrade } from "../server/erp.js";
try {
  const { db } = await connect();
  const prior = await db.collection("schemaVersions").findOne({ _id: "application" });
  if (prior?.version > 5) throw Error("Database schema is newer than this application; migration stopped.");
  await indexes(db);
  for (const company of await db.collection("companies").find({}).toArray()) {
    const admin = await db.collection("users").findOne({ id: { $in: company.memberIds }, role: "ADMIN", isActive: true });
    if (!admin) { console.log(`Skipped company ${company.id}: no active administrator`); continue; }
    const r = await transaction(company.id, admin.id, (s) => upgrade(s));
    console.log(`Company ${company.id} ${company.name}: ${r.changes.length ? r.changes.join(", ") : "already current"}`);
  }
  await db.collection("schemaVersions").updateOne({ _id: "application" }, { $set: { version: 5, release: "1.6.0", migratedAt: new Date().toISOString() } }, { upsert: true });
  console.log("KRUXUS 1.6 migration complete. Existing business records and ledger entries were not changed.");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await close();
}
