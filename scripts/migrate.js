import { connect, indexes, close } from "../server/db.js";
try {
  const { db } = await connect();
  const prior = await db
    .collection("schemaVersions")
    .findOne({ _id: "application" });
  if (prior?.version > 4)
    throw Error(
      "Database schema is newer than this application; migration stopped.",
    );
  await indexes(db);
  await db
    .collection("schemaVersions")
    .updateOne(
      { _id: "application" },
      { $set: { version: 4, migratedAt: new Date().toISOString() } },
      { upsert: true },
    );
  console.log(
    "Schema indexes verified. Existing business records and ledger entries were not changed.",
  );
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await close();
}
