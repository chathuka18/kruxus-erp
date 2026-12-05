import { connect, close } from "../server/db.js";
import { mkdir, writeFile } from "node:fs/promises";
try {
  const { client, db } = await connect();
  const names = await db.listCollections().toArray();
  const session = client.startSession();
  let data;
  try {
    await session.withTransaction(
      async () => {
        data = {
          format: "KRUXUS_MERN_BACKUP_1",
          database: db.databaseName,
          createdAt: new Date().toISOString(),
          collections: {},
        };
        for (const c of names)
          data.collections[c.name] = await db
            .collection(c.name)
            .find({}, { session })
            .toArray();
      },
      { readConcern: { level: "snapshot" } },
    );
  } finally {
    await session.endSession();
  }
  await mkdir("backups", { recursive: true });
  const name = `backups/kruxus-${Date.now()}.json`;
  await writeFile(name, JSON.stringify(data), { mode: 0o600 });
  console.log(
    `Backup saved to ${name}. Keep it private: it includes business records and password hashes.`,
  );
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await close();
}
