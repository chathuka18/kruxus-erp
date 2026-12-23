// Stock adjustment requests (2.2): a write-off, write-on or correction that is
// prepared, approved through an approval map (document type Stock adjustments)
// and only then posted. When such a map is active, direct adjustments are
// refused (opening stock excepted) so every adjustment leaves this trail.
import { fail } from "./db.js";
import { text, date, scaled, num } from "./values.js";
import * as d from "./domain.js";
import * as platform from "./platform.js";

export async function mapsActive(s) {
  const f = await platform.features(s);
  if (!f.enableApprovalMaps) return false;
  return (await s.all("approvalMaps", { documentType: "STOCK_ADJUSTMENT" })).some((m) => m.isActive !== false);
}

async function estimate(s, itemId, warehouseId, quantity4, valueMinor) {
  if (quantity4 > 0) return num(valueMinor, "Stock value", 0);
  const st = (await s.all("stocks", { itemId: Number(itemId), warehouseId: Number(warehouseId) }))[0];
  if (!st || !st.quantity4) return 0;
  return -Math.round((st.valueMinor * Math.abs(quantity4)) / st.quantity4);
}

export async function save(s, b, old) {
  if (old && old.status !== "DRAFT") fail("Only a draft adjustment request can change", 409);
  if (old && b.version != null && Number(b.version) !== old.version) fail("This request was changed by someone else; reload it", 409);
  const src = { ...(old || {}), ...b };
  const item = await s.get("items", Number(src.itemId));
  if (!item || item.itemType !== "STOCK") fail("Select a stock item");
  const wh = await s.get("warehouses", Number(src.warehouseId));
  if (!wh) fail("Choose the warehouse");
  if (src.binId) {
    const bin = await s.get("bins", Number(src.binId));
    if (!bin || bin.warehouseId !== wh.id) fail("The bin must belong to the warehouse");
  }
  const quantity4 = scaled(src.quantity);
  if (!quantity4) fail("Quantity must not be zero (negative = write-off)");
  const offset = await d.account(s, src.offsetAccountId || (await d.standard(s, "6100")).id);
  if (!["EXPENSE", "EQUITY"].includes(offset.accountType)) fail("Offset must be an expense or equity account");
  const row = {
    itemId: item.id, warehouseId: wh.id, binId: src.binId ? Number(src.binId) : null, date: date(src.date),
    quantity: String(src.quantity), quantity4, valueMinor: quantity4 > 0 ? num(src.valueMinor, "Stock value", 1) : 0,
    offsetAccountId: offset.id, reason: text(src.reason, "Reason", 500),
    tags: (src.tags || []).map((t) => ({ tag: text(t.tag, "Lot/serial", 100), quantity: String(t.quantity ?? "1") })),
    estimatedValueMinor: await estimate(s, item.id, wh.id, quantity4, src.valueMinor), status: "DRAFT",
  };
  if (old) return s.set("stockAdjustments", old.id, { ...row, version: (old.version || 0) + 1 });
  const n = (await s.all("stockAdjustments")).length + 1;
  const rec = await s.add("stockAdjustments", { ...row, number: `ADJ-${String(n).padStart(5, "0")}`, version: 1 });
  await s.audit("ADJUSTMENT_REQUESTED", rec.id, { itemId: item.id, quantity4 });
  return rec;
}

export async function act(s, id, action, b) {
  const r = await s.get("stockAdjustments", Number(id));
  if (!r) fail("Adjustment request not found", 404);
  if (action === "cancel") {
    if (r.status !== "DRAFT") fail("Only a draft request can be cancelled", 409);
    text(b.reason, "Cancellation reason", 300);
    return s.set("stockAdjustments", r.id, { status: "CANCELLED", cancelReason: b.reason });
  }
  if (action !== "post") fail("Unknown action", 404);
  if (r.status !== "DRAFT") fail("This request is already " + r.status.toLowerCase(), 409);
  await platform.mapGate(s, "ADJUSTMENT", r);
  s.binPlan = { issue: r.binId, receive: r.binId };
  const count = await d.inventoryAdjustment(s, { itemId: r.itemId, warehouseId: r.warehouseId, date: b.date || r.date, quantity: r.quantity, valueMinor: r.valueMinor, offsetAccountId: r.offsetAccountId, reason: `${r.number} ${r.reason}`, tags: r.tags, viaRequest: true });
  await s.audit("ADJUSTMENT_POSTED", r.id, { countId: count?.id });
  return s.set("stockAdjustments", r.id, { status: "POSTED", postedDate: b.date || r.date, countId: count?.id || null, postedBy: s.userId });
}
