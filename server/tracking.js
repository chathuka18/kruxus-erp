import { fail } from "./db.js";
import { text, date, scaled } from "./values.js";
export async function track(
  s,
  item,
  warehouseId,
  quantity4,
  when,
  issue,
  allocations,
  allowExpired = false,
) {
  const mode = item.trackingMode || "NONE";
  if (mode === "NONE") {
    if (allocations?.length)
      fail("This item does not use lot or serial allocations");
    return;
  }
  if (!Array.isArray(allocations) || !allocations.length)
    fail("Enter lot or serial allocations for this item");
  const seen = new Set();
  let total = 0;
  for (const raw of allocations) {
    const tag = text(raw.tag, "Lot/serial", 100),
      q = scaled(raw.quantity);
    if (q <= 0 || seen.has(tag))
      fail("Enter each lot/serial once with positive quantity");
    seen.add(tag);
    total += q;
    if (mode === "SERIAL" && q !== 10000)
      fail("Serial numbers each represent one unit");
    let expiry = raw.expiryDate ? date(raw.expiryDate) : null;
    const rows = await s.all("stockTags", {
        itemId: item.id,
        warehouseId: Number(warehouseId),
        tag,
      }),
      r = rows[0];
    if (r && expiry && r.expiryDate !== expiry)
      fail("Existing lot expiry cannot change");
    expiry = r?.expiryDate || expiry;
    if (issue) {
      const reserved = (
        await s.all("repairReservations", {
          itemId: item.id,
          warehouseId: Number(warehouseId),
          status: "ACTIVE",
        })
      )
        .flatMap((x) => x.tags || [])
        .filter((x) => x.tag === tag)
        .reduce((n, x) => n + scaled(x.quantity), 0);
      if (!r || r.quantity4 - reserved < q)
        fail("Insufficient quantity for selected lot/serial", 409);
      if (!allowExpired && expiry && expiry < when)
        fail("Expired stock cannot be issued", 409);
      await s.set("stockTags", r.id, { quantity4: r.quantity4 - q });
    } else {
      if (item.expiryRequired && !expiry) fail("Expiry date is required");
      if (
        mode === "SERIAL" &&
        (await s.all("stockTags", { itemId: item.id, tag })).some(
          (x) => x.quantity4 > 0,
        )
      )
        fail("Serial number is already in stock", 409);
      if (r) await s.set("stockTags", r.id, { quantity4: r.quantity4 + q });
      else
        await s.add("stockTags", {
          itemId: item.id,
          warehouseId: Number(warehouseId),
          tag,
          expiryDate: expiry,
          quantity4: q,
        });
    }
  }
  if (total !== quantity4)
    fail("Lot/serial quantities must equal movement quantity");
}
