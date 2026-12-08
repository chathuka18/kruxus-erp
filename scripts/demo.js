import { connect, transaction, close } from "../server/db.js";
import * as d from "../server/domain.js";
try {
  const { db } = await connect();
  const user = await db
    .collection("users")
    .findOne({
      email: process.env.BOOTSTRAP_EMAIL?.toLowerCase(),
      role: "ADMIN",
    });
  if (!user) throw Error("Bootstrap your test database first");
  const company = await db
    .collection("companies")
    .findOne({ memberIds: user.id });
  await transaction(company.id, user.id, async (s) => {
    if ((await s.all("documents")).length || (await s.all("customers")).length)
      throw Error(
        "Demo seeding requires a fresh company with no customers/documents",
      );
    const period = await d.master(s, "periods", {
      code: "DEMO-2026",
      name: "2026",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    const customer = await d.master(s, "customers", {
      code: "DEMO-CUSTOMER",
      name: "Demo Customer",
    });
    const supplier = await d.master(s, "suppliers", {
      code: "DEMO-SUPPLIER",
      name: "Demo Supplier",
    });
    const item = await d.master(s, "items", {
      code: "DEMO-LAPTOP",
      name: "Demo Laptop",
      itemType: "STOCK",
      costingMethod: "FIFO",
      salesPriceMinor: 150000,
    });
    const warehouse = (await s.all("warehouses"))[0];
    await d.inventoryAdjustment(s, {
      itemId: item.id,
      warehouseId: warehouse.id,
      date: "2026-11-01",
      quantity: 10,
      valueMinor: 1000000,
      opening: true,
      reason: "Demo opening stock",
      offsetAccountId: await d.standard(s, "3000"),
    });
    await d.journal(
      s,
      "2026-11-01",
      "Demo opening cash",
      [
        { accountId: await d.standard(s, "1000"), debitMinor: 2000000 },
        { accountId: await d.standard(s, "3000"), creditMinor: 2000000 },
      ],
      "OPENING_CASH",
      0,
    );
  });
  console.log(
    "Sample masters, 10 laptops and opening cash added to the test company.",
  );
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await close();
}
