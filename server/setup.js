import bcrypt from "bcryptjs";
import { connect, indexes, Store, fail } from "./db.js";
import { text } from "./values.js";
export const STANDARD = [
  ["1000", "Cash", "ASSET", "DEBIT"],
  ["1100", "Accounts Receivable", "ASSET", "DEBIT"],
  ["1200", "Inventory", "ASSET", "DEBIT"],
  ["1300", "Input VAT", "ASSET", "DEBIT"],
  ["1400", "Fixed assets", "ASSET", "DEBIT"],
  ["1450", "Repair work in progress", "ASSET", "DEBIT"],
  ["2400", "Repair labour accrual", "LIABILITY", "CREDIT"],
  ["1490", "Accumulated depreciation", "ASSET", "CREDIT"],
  ["2000", "Accounts Payable", "LIABILITY", "CREDIT"],
  ["2100", "Output VAT", "LIABILITY", "CREDIT"],
  ["2200", "Goods received not invoiced", "LIABILITY", "CREDIT"],
  ["2300", "Customer advances", "LIABILITY", "CREDIT"],
  ["1500", "Supplier advances", "ASSET", "DEBIT"],
  ["3000", "Capital", "EQUITY", "CREDIT"],
  ["3100", "Retained earnings", "EQUITY", "CREDIT"],
  ["4000", "Sales revenue", "INCOME", "CREDIT"],
  ["5000", "Cost of sales", "EXPENSE", "DEBIT"],
  ["6000", "General expenses", "EXPENSE", "DEBIT"],
  ["6100", "Stock adjustments", "EXPENSE", "DEBIT"],
  ["6200", "Depreciation expense", "EXPENSE", "DEBIT"],
];
export async function seedCompany(
  db,
  session,
  companyId,
  userId,
  name,
  currency = "LKR",
  setupMode = "STANDARD",
) {
  // 2.3: CLEAN = nothing pre-made (no chart of accounts, stores, tax codes or
  // roles); STANDARD = the template chart and masters.
  const clean = setupMode === "CLEAN";
  await db.collection("companies").insertOne(
    {
      id: companyId,
      code: `CO${companyId}`,
      name,
      baseCurrency: currency,
      memberIds: [userId],
      revision: 0,
      setupMode: clean ? "CLEAN" : "STANDARD",
    },
    { session },
  );
  if (clean) return;
  const s = new Store(db, session, companyId, userId);
  for (const [code, name, accountType, normalBalance] of STANDARD)
    await s.add("accounts", {
      code,
      name,
      accountType,
      normalBalance,
      isActive: true,
      isCashAccount: code === "1000",
    });
  await s.add("warehouses", {
    code: "MAIN",
    name: "Main warehouse",
    isActive: true,
  });
}
export async function bootstrap() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
    fail("JWT_SECRET must be at least 32 characters");
  const email = text(
      process.env.BOOTSTRAP_EMAIL,
      "BOOTSTRAP_EMAIL",
    ).toLowerCase(),
    password = text(process.env.BOOTSTRAP_PASSWORD, "BOOTSTRAP_PASSWORD", 200);
  if (password.length < 12)
    fail("Bootstrap password must have at least 12 characters");
  const { client, db } = await connect();
  await indexes(db);
  const session = client.startSession();
  try {
    return await session.withTransaction(async () => {
      if (await db.collection("users").countDocuments({}, { session }))
        fail(
          "Database already initialized. Bootstrap does not reset accounts.",
          409,
        );
      await db.collection("users").insertOne(
        {
          id: 1,
          email,
          fullName: "Administrator",
          passwordHash: await bcrypt.hash(password, 12),
          role: "ADMIN",
          isActive: true,
          tokenVersion: 1,
          permissions: [],
        },
        { session },
      );
      await db
        .collection("globalCounters")
        .insertOne({ _id: "users", value: 1 }, { session });
      await db
        .collection("globalCounters")
        .insertOne({ _id: "companies", value: 1 }, { session });
      await seedCompany(db, session, 1, 1, "KRUXUS Test Company");
      return { initialized: true };
    });
  } finally {
    await session.endSession();
  }
}
