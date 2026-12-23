// Bin locations (2.2): shelves, racks, display tables and inspection areas
// inside a warehouse. Stock value and cost stay at warehouse level; bins only
// say WHERE in the warehouse each unit (and each serial / lot) sits.
//
// A warehouse without bins works exactly as before. Once it has a bin, every
// receipt and issue in that warehouse is placed in or taken from bins:
//   - receipts go to the bin the user chose, else the warehouse's RECEIVING bin,
//     else its first bin by pick order;
//   - issues of serial / lot items come from the bin holding that serial / lot;
//   - issues of other items come from the chosen bin, else from bins in pick
//     order, skipping QC and DAMAGED bins (those are never picked automatically).
// Bin moves (put-away, replenishment, sending to inspection) change only bins.
import { fail } from "./db.js";
import { text, scaled, date } from "./values.js";

export const BIN_TYPES = ["RECEIVING", "STORAGE", "DISPLAY", "QC", "DAMAGED", "DISPATCH"];
const NOT_PICKED = new Set(["QC", "DAMAGED"]);

export async function binsOf(s, warehouseId) {
  return (await s.all("bins", { warehouseId: Number(warehouseId) }))
    .filter((b) => b.isActive !== false)
    .sort((a, b) => (a.pickOrder ?? 100) - (b.pickOrder ?? 100) || a.code.localeCompare(b.code));
}

// Master save for a bin. The first bin of a warehouse takes over all stock
// already in that warehouse, so bin and warehouse quantities always agree.
export async function saveBin(s, b, old) {
  const row = old ? { ...old } : {};
  for (const k of ["code", "name", "warehouseId", "binType", "pickOrder", "isActive", "notes", "version"]) if (b[k] !== undefined) row[k] = b[k];
  row.code = text(row.code, "Bin code", 40).toUpperCase();
  row.name = text(row.name || row.code, "Bin name", 120);
  row.warehouseId = Number(row.warehouseId);
  const wh = await s.get("warehouses", row.warehouseId);
  if (!wh || wh.isActive === false) fail("Choose an active warehouse for the bin");
  if (!BIN_TYPES.includes(row.binType)) row.binType = "STORAGE";
  row.pickOrder = Number.isFinite(Number(row.pickOrder)) ? Math.max(0, Math.min(9999, Math.round(Number(row.pickOrder)))) : 100;
  row.isActive = row.isActive !== false;
  row.notes = String(row.notes || "").slice(0, 300);
  if (old) {
    if (old.code !== row.code || old.warehouseId !== row.warehouseId) fail("Bin code and warehouse cannot change; create a new bin");
    if (old.version != null && b.version != null && Number(b.version) !== old.version) fail("This bin was changed by someone else; reload it", 409);
    if (!row.isActive && old.isActive !== false && (await held(s, { binId: old.id })) > 0) fail("Move the stock out of this bin before you deactivate it");
    return s.set("bins", old.id, { ...row, version: (old.version || 0) + 1 });
  }
  const dup = (await s.all("bins", { warehouseId: row.warehouseId })).some((x) => x.code === row.code);
  if (dup) fail(`Bin ${row.code} already exists in ${wh.code}`);
  const first = !(await s.all("bins", { warehouseId: row.warehouseId })).length;
  const bin = await s.add("bins", { ...row, version: 1 });
  if (first) await adoptExisting(s, bin);
  await s.audit("BIN_CREATED", bin.id, { warehouseId: row.warehouseId, first });
  return bin;
}

async function adoptExisting(s, bin) {
  const tagged = (await s.all("stockTags", { warehouseId: bin.warehouseId })).filter((t) => t.quantity4 > 0);
  const byItem = new Map();
  for (const t of tagged) byItem.set(t.itemId, (byItem.get(t.itemId) || 0) + t.quantity4);
  for (const t of tagged) await addRow(s, t.itemId, bin.warehouseId, bin.id, t.tag, t.quantity4);
  for (const st of await s.all("stocks", { warehouseId: bin.warehouseId })) {
    const rest = (st.quantity4 || 0) - (byItem.get(st.itemId) || 0);
    if (rest > 0) await addRow(s, st.itemId, bin.warehouseId, bin.id, "", rest);
  }
}

async function held(s, f) {
  return (await s.all("binStocks", f)).reduce((n, r) => n + (r.quantity4 || 0), 0);
}

async function addRow(s, itemId, warehouseId, binId, tag, q, log) {
  const rows = await s.all("binStocks", { itemId: Number(itemId), warehouseId: Number(warehouseId), binId: Number(binId) });
  const r = rows.find((x) => (x.tag || "") === (tag || ""));
  const next = (r?.quantity4 || 0) + q;
  if (next < 0) fail("Bin quantity cannot go below zero", 409);
  if (r) await s.set("binStocks", r.id, { quantity4: next });
  else await s.add("binStocks", { itemId: Number(itemId), warehouseId: Number(warehouseId), binId: Number(binId), tag: tag || "", quantity4: next });
  if (log) await s.add("binMoves", { itemId: Number(itemId), warehouseId: Number(warehouseId), binId: Number(binId), tag: tag || "", quantity4: q, date: log.date, reference: String(log.reference || "").slice(0, 200) });
}

async function checkBin(s, binId, warehouseId) {
  const bin = await s.get("bins", Number(binId));
  if (!bin || bin.isActive === false || bin.warehouseId !== Number(warehouseId)) fail("The chosen bin is not an active bin of this warehouse");
  return bin;
}

// Called by moveStock after the lot/serial checks. plan = s.binPlan
// { receive?: binId, issue?: binId } set by the screen that moves stock.
export async function apply(s, item, warehouseId, quantity4, issue, tags, when, reference) {
  const bins = await binsOf(s, warehouseId);
  if (!bins.length) return;
  const plan = s.binPlan || {};
  const log = { date: when, reference };
  const alloc = (tags || []).map((t) => ({ tag: String(t.tag), q: scaled(t.quantity) }));
  if (!issue) {
    const bin = plan.receive ? await checkBin(s, plan.receive, warehouseId) : bins.find((b) => b.binType === "RECEIVING") || bins[0];
    if (alloc.length) for (const a of alloc) await addRow(s, item.id, warehouseId, bin.id, a.tag, a.q, log);
    else await addRow(s, item.id, warehouseId, bin.id, "", quantity4, log);
    return;
  }
  const chosen = plan.issue ? await checkBin(s, plan.issue, warehouseId) : null;
  const rows = (await s.all("binStocks", { itemId: item.id, warehouseId: Number(warehouseId) })).filter((r) => r.quantity4 > 0);
  const order = new Map(bins.map((b, i) => [b.id, i]));
  const code = new Map(bins.map((b) => [b.id, b.code]));
  const pickable = (r) => (chosen ? r.binId === chosen.id : !NOT_PICKED.has(bins.find((b) => b.id === r.binId)?.binType));
  const take = async (cands, need, what) => {
    let left = need;
    for (const r of cands.sort((a, b) => (order.get(a.binId) ?? 999) - (order.get(b.binId) ?? 999))) {
      if (!left) break;
      const q = Math.min(left, r.quantity4);
      await addRow(s, item.id, warehouseId, r.binId, r.tag, -q, log);
      left -= q;
    }
    if (left) {
      const where = cands.length ? "" : ` It is in ${[...new Set(rows.filter((r) => !what || r.tag === what).map((r) => code.get(r.binId)))].join(", ") || "no bin"}.`;
      fail(chosen ? `Not enough ${what || item.code} in bin ${chosen.code}.${where}` : `Not enough ${what || item.code} in pickable bins (QC and damaged bins are never picked automatically; name the bin or move it first).${where}`, 409);
    }
  };
  if (alloc.length) for (const a of alloc) await take(rows.filter((r) => r.tag === a.tag && pickable(r)), a.q, a.tag);
  else await take(rows.filter((r) => !r.tag && pickable(r)), quantity4, "");
}

// Put-away / replenishment / to inspection: move between bins of one warehouse.
export async function binMove(s, b) {
  const when = date(b.date);
  const item = await s.get("items", Number(b.itemId));
  if (!item || item.itemType !== "STOCK") fail("Select a stock item");
  const from = await checkBin(s, b.fromBinId, b.warehouseId), to = await checkBin(s, b.toBinId, b.warehouseId);
  if (from.id === to.id) fail("Choose two different bins");
  const q = scaled(b.quantity);
  if (q <= 0) fail("Quantity must be positive");
  const mode = item.trackingMode || "NONE";
  const tags = (b.tags || []).map((t) => ({ tag: text(t.tag, "Lot/serial", 100), q: scaled(t.quantity) }));
  if (mode !== "NONE" && tags.reduce((n, t) => n + t.q, 0) !== q) fail("Enter the lots / serials being moved, adding up to the quantity");
  if (mode === "NONE" && tags.length) fail("This item does not use lot or serial numbers");
  const ref = `Bin move ${from.code} → ${to.code}${b.reason ? ` (${String(b.reason).slice(0, 120)})` : ""}`;
  const log = { date: when, reference: ref };
  const rows = await s.all("binStocks", { itemId: item.id, warehouseId: Number(b.warehouseId), binId: from.id });
  for (const t of tags.length ? tags : [{ tag: "", q }]) {
    const r = rows.find((x) => (x.tag || "") === t.tag);
    if (!r || r.quantity4 < t.q) fail(t.tag ? `${t.tag} is not in bin ${from.code}` : `Not enough ${item.code} in bin ${from.code}`, 409);
    await addRow(s, item.id, b.warehouseId, from.id, t.tag, -t.q, log);
    await addRow(s, item.id, b.warehouseId, to.id, t.tag, t.q, log);
  }
  await s.audit("BIN_MOVE", item.id, { warehouseId: Number(b.warehouseId), from: from.code, to: to.code, quantity4: q, tags: tags.map((t) => t.tag) });
  return { itemId: item.id, warehouseId: Number(b.warehouseId), fromBinId: from.id, toBinId: to.id, quantity4: q, date: when };
}

// Where is it? One row per item / warehouse / bin / serial with stock.
export async function binStock(s, q = {}) {
  const [rows, bins, items, whs] = await Promise.all([s.all("binStocks"), s.all("bins"), s.all("items"), s.all("warehouses")]);
  const bin = new Map(bins.map((b) => [b.id, b])), it = new Map(items.map((i) => [i.id, i])), wh = new Map(whs.map((w) => [w.id, w]));
  const tag = String(q.tag || "").trim().toUpperCase();
  return rows
    .filter((r) => r.quantity4 > 0)
    .filter((r) => !tag || String(r.tag || "").toUpperCase().includes(tag))
    .filter((r) => !q.warehouseId || r.warehouseId === Number(q.warehouseId))
    .filter((r) => !q.itemId || r.itemId === Number(q.itemId))
    .map((r) => ({ id: r.id, itemId: r.itemId, itemCode: it.get(r.itemId)?.code, itemName: it.get(r.itemId)?.name, warehouseId: r.warehouseId, warehouseCode: wh.get(r.warehouseId)?.code, binId: r.binId, binCode: bin.get(r.binId)?.code, binType: bin.get(r.binId)?.binType, serialOrLot: r.tag || "", quantity: r.quantity4 / 10000 }))
    .sort((a, b) => `${a.warehouseCode}${a.binCode}${a.itemCode}${a.serialOrLot}`.localeCompare(`${b.warehouseCode}${b.binCode}${b.itemCode}${b.serialOrLot}`));
}
