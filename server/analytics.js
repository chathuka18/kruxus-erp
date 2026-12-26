// Dashboards and operational reports from data the processes already capture.
import { startOf, companyOf } from "./fiscal.js";
import { fail } from "./db.js";
import { date, today } from "./values.js";
import * as d from "./domain.js";
import { kgOf, remaining } from "./erp.js";
import * as amap from "./accounts-map.js";

const addDays = (s, n) => { const x = new Date(s + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const days = (a, b) => Math.floor((Date.parse(b) - Date.parse(a)) / 86400000);
const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;

async function base(s) {
  const [items, warehouses, customers, suppliers, documents, credits, uomRows, accounts] = await Promise.all([
    s.all("items"), s.all("warehouses"), s.all("customers"), s.all("suppliers"), s.all("documents"), s.all("credits"), s.all("unitsOfMeasure"), s.all("accounts"),
  ]);
  const uoms = new Map(uomRows.map((u) => [u.code, u]));
  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  return { items, warehouses, customers, suppliers, documents, credits, uoms, accounts, item: byId(items), store: byId(warehouses), customer: byId(customers), supplier: byId(suppliers) };
}
// 2.5: sales documents as the ledger sees them. An invoice counts on its own date, a
// reversal on the reversal date and a credit memo on the memo date, so every sales
// report adds up to revenue in the profit and loss for the same dates.
export function signedDocuments(documents, from, to) {
  const out = [];
  for (const doc of documents) {
    if (!doc.journalId || doc.isOpeningBalance) continue;
    const here = doc.date >= from && doc.date <= to, undone = doc.status === "REVERSED" && doc.reversalDate >= from && doc.reversalDate <= to;
    if (here && undone && doc.date === doc.reversalDate) continue; // raised and cancelled the same day
    if (here) out.push({ doc, sign: 1, date: doc.date });
    if (undone) out.push({ doc, sign: -1, date: doc.reversalDate });
  }
  return out;
}
export function signedCredits(credits, from, to) {
  const out = [];
  for (const c of credits) {
    if (!c.journalId) continue;
    const here = c.date >= from && c.date <= to, undone = c.status === "REVERSED" && c.reversalDate >= from && c.reversalDate <= to;
    if (here && undone && c.date === c.reversalDate) continue;
    if (here) out.push({ credit: c, sign: -1, date: c.date });
    if (undone) out.push({ credit: c, sign: 1, date: c.reversalDate });
  }
  return out;
}
// One row per sales document line and per credit memo line, with recorded cost.
function salesLines(b, from, to) {
  const out = [], docs = new Map(b.documents.map((x) => [x.id, x]));
  const row = (doc, l, date, v) => {
    const c = b.customer.get(doc.partyId), item = b.item.get(l.itemId);
    out.push({
      documentId: v.id ?? doc.id, number: v.number ?? doc.number, date, docType: v.docType ?? (doc.docType || "INVOICE"),
      customerId: doc.partyId, customerCode: c?.code, customerName: c?.name, customerCategory: c?.category || "", salesRep: c?.salesRep || "Unassigned",
      itemId: l.itemId, itemCode: item?.code || "", itemName: item?.name || l.description, category: item?.category || item?.itemClass || "Uncategorised",
      quantity: v.quantity4 / 10000, unitOfMeasure: item?.unitOfMeasure || "", kg: item ? r3(kgOf(item, v.quantity4, b.uoms)) : 0,
      netMinor: v.netMinor, costMinor: v.costMinor, grossProfitMinor: v.netMinor - v.costMinor, costPending: !!v.costPending,
    });
  };
  for (const { doc, sign, date } of signedDocuments(b.documents.filter((x) => x.kind === "AR_INVOICE"), from, to))
    for (const l of doc.lines) row(doc, l, date, { quantity4: sign * l.quantity4, netMinor: sign * l.netMinor, costMinor: sign * (l.costMinor || 0), costPending: sign > 0 && !!l.stockDeferred && (l.dispatchedQuantity4 || 0) < l.quantity4 });
  for (const { credit, sign, date } of signedCredits(b.credits.filter((x) => x.kind === "AR_CREDIT"), from, to)) {
    const doc = docs.get(credit.documentId);
    if (doc) for (const x of credit.lines) row(doc, doc.lines[x.lineIndex] || {}, date, { id: credit.id, number: credit.number, docType: "CREDIT_MEMO", quantity4: sign * x.quantity4, netMinor: sign * x.netMinor, costMinor: sign * (x.costMinor || 0) });
  }
  return out;
}
function groupSum(rows, key, extra = () => ({})) {
  const m = new Map();
  for (const r of rows) {
    const k = typeof key === "function" ? key(r) : r[key];
    const x = m.get(k) || { key: k, ...extra(r), netMinor: 0, costMinor: 0, grossProfitMinor: 0, quantity: 0, kg: 0, documents: new Set() };
    x.netMinor += r.netMinor; x.costMinor += r.costMinor; x.grossProfitMinor += r.grossProfitMinor; x.quantity += r.quantity; x.kg += r.kg || 0; x.documents.add(r.documentId);
    m.set(k, x);
  }
  return [...m.values()].map((x) => ({ ...x, documents: x.documents.size, kg: r3(x.kg), quantity: r3(x.quantity), marginPct: x.netMinor ? r1((x.grossProfitMinor / x.netMinor) * 100) : 0 })).sort((a, b) => b.netMinor - a.netMinor);
}
async function stockRows(s, b, asOf) {
  const moves = (await s.all("stockMoves")).filter((m) => m.date <= asOf);
  const map = new Map();
  for (const m of moves) {
    const k = `${m.itemId}:${m.warehouseId}`;
    const r = map.get(k) || { itemId: m.itemId, warehouseId: m.warehouseId, quantity4: 0, valueMinor: 0 };
    r.quantity4 += m.quantity4; r.valueMinor += m.valueMinor; map.set(k, r);
  }
  return [...map.values()].filter((r) => r.quantity4 || r.valueMinor).map((r) => {
    const item = b.item.get(r.itemId), store = b.store.get(r.warehouseId);
    return { itemId: r.itemId, itemCode: item?.code, itemName: item?.name, itemClass: item?.itemClass || "TRADING", category: item?.category || "", highValue: !!item?.highValue, warehouseId: r.warehouseId, storeCode: store?.code, storeName: store?.name, storeType: store?.storeType || "GENERAL", quantity: r3(r.quantity4 / 10000), unitOfMeasure: item?.unitOfMeasure, kg: item ? r3(kgOf(item, r.quantity4, b.uoms)) : 0, valueMinor: r.valueMinor, unitCostMinor: r.quantity4 ? Math.round(r.valueMinor / (r.quantity4 / 10000)) : 0, reorderLevel: item?.reorderLevel || 0 };
  });
}
async function batchAges(s, b, asOf) {
  const tags = (await s.all("stockTags")).filter((t) => t.quantity4 > 0);
  const batches = await s.all("productionBatches");
  const stocks = await s.all("stocks");
  return tags.map((t) => {
    const item = b.item.get(t.itemId), store = b.store.get(t.warehouseId);
    const pb = batches.find((x) => x.number === t.tag);
    const made = pb?.completedDate || String(t.createdAt || asOf).slice(0, 10);
    const st = stocks.find((x) => x.itemId === t.itemId && x.warehouseId === t.warehouseId);
    const unit = st && st.quantity4 ? st.valueMinor / st.quantity4 : 0;
    const age = Math.max(0, days(made, asOf));
    return { itemId: t.itemId, itemCode: item?.code, itemName: item?.name, itemClass: item?.itemClass, storeCode: store?.code, batch: t.tag, madeOn: made, quantity: r3(t.quantity4 / 10000), unitOfMeasure: item?.unitOfMeasure, valueMinor: Math.round(unit * t.quantity4), ageDays: age, bucket: age <= 30 ? "0–30" : age <= 60 ? "31–60" : age <= 90 ? "61–90" : "90+", expiryDate: t.expiryDate || "", daysToExpiry: t.expiryDate ? days(asOf, t.expiryDate) : null };
  });
}
function glBalance(journals, ids, asOf) {
  let n = 0;
  for (const j of journals) if (j.entryDate <= asOf) for (const l of j.lines) if (ids.has(l.accountId)) n += l.debitMinor - l.creditMinor;
  return n;
}

export async function dashboard(s, kind, q = {}) {
  const asOf = date(q.asOf || today());
  const monthStart = asOf.slice(0, 8) + "01";
  const yearStart = startOf(await companyOf(s), asOf);
  const b = await base(s);
  if (kind === "management") {
    const lines = salesLines(b, addDays(asOf, -400), asOf);
    const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
    const todays = lines.filter((r) => r.date === asOf), mtd = lines.filter((r) => r.date >= monthStart), ytd = lines.filter((r) => r.date >= yearStart);
    const trend = [];
    for (let i = 11; i >= 0; i--) {
      const dt = new Date(asOf.slice(0, 7) + "-01T00:00:00Z"); dt.setUTCMonth(dt.getUTCMonth() - i);
      const m = dt.toISOString().slice(0, 7);
      const rows = lines.filter((r) => r.date.startsWith(m));
      trend.push({ month: m, netMinor: sum(rows, "netMinor"), grossProfitMinor: sum(rows, "grossProfitMinor") });
    }
    const aging = await d.report(s, "ar-aging", asOf);
    const overdue = aging.rows.filter((r) => r.overdueDays > 0 && r.outstandingMinor > 0);
    const ap = await d.report(s, "ap-aging", asOf);
    const stock = await stockRows(s, b, asOf);
    const byStore = new Map();
    for (const r of stock) byStore.set(r.storeCode || "?", (byStore.get(r.storeCode || "?") || 0) + r.valueMinor);
    const ages = await batchAges(s, b, asOf);
    const fgOld = ages.filter((x) => x.itemClass === "FINISHED_GOOD" && x.ageDays > 60);
    const batches = (await s.all("productionBatches")).filter((x) => x.status === "COMPLETED" && x.completedDate >= monthStart && x.completedDate <= asOf);
    const issuedKg = batches.reduce((n, x) => n + (x.issuedKg || 0), 0), wasteKg = batches.reduce((n, x) => n + (x.wastageKg || 0), 0);
    const journals = await s.all("journals");
    const cashIds = new Set([...b.accounts.filter((a) => a.isCashAccount).map((a) => a.id), ...(await s.all("bankAccounts")).map((x) => x.glAccountId)]);
    const bills = b.documents.filter((x) => x.kind === "AP_BILL" && x.journalId && x.date >= yearStart && x.date <= asOf && x.status !== "REVERSED");
    const spend = new Map();
    for (const x of bills) spend.set(x.partyId, (spend.get(x.partyId) || 0) + x.netMinor);
    const notDispatched = b.documents.filter((x) => x.kind === "AR_INVOICE" && x.status === "POSTED" && ["PENDING", "PARTIAL"].includes(x.dispatchStatus) && x.date <= asOf);
    const grni = (await s.all("fulfillments", { kind: "AP_RECEIPT" })).filter((g) => g.billingStatus === "UNBILLED");
    return {
      asOf,
      kpis: {
        todaySalesMinor: sum(todays, "netMinor"), todayGrossProfitMinor: sum(todays, "grossProfitMinor"),
        mtdSalesMinor: sum(mtd, "netMinor"), mtdGrossProfitMinor: sum(mtd, "grossProfitMinor"),
        ytdSalesMinor: sum(ytd, "netMinor"), ytdGrossProfitMinor: sum(ytd, "grossProfitMinor"),
        mtdMarginPct: sum(mtd, "netMinor") ? r1((sum(mtd, "grossProfitMinor") / sum(mtd, "netMinor")) * 100) : 0,
        receivablesMinor: aging.rows.reduce((n, r) => n + r.outstandingMinor, 0), overdueMinor: overdue.reduce((n, r) => n + r.outstandingMinor, 0), overdueCount: overdue.length,
        payablesMinor: ap.rows.reduce((n, r) => n + r.outstandingMinor, 0), payablesOverdueCount: ap.rows.filter((r) => r.overdueDays > 0 && r.outstandingMinor > 0).length, payablesOverdueMinor: ap.rows.filter((r) => r.overdueDays > 0 && r.outstandingMinor > 0).reduce((n, r) => n + r.outstandingMinor, 0), payablesDue7Minor: ap.rows.filter((r) => r.dueDate <= addDays(asOf, 7)).reduce((n, r) => n + r.outstandingMinor, 0),
        cashMinor: glBalance(journals, cashIds, asOf), stockValueMinor: stock.reduce((n, r) => n + r.valueMinor, 0),
        fgOver60Minor: fgOld.reduce((n, x) => n + x.valueMinor, 0), fgOver60Batches: fgOld.length,
        wastagePct: issuedKg ? r1((wasteKg / issuedKg) * 100) : null, batchesClosed: batches.length,
        notDispatchedCount: notDispatched.length, notDispatchedMinor: notDispatched.reduce((n, x) => n + x.netMinor, 0), grniCount: grni.length, grniMinor: grni.reduce((n, g) => n + (g.totalMinor || 0), 0),
      },
      trend,
      stockByStore: [...byStore].map(([store, valueMinor]) => ({ store, valueMinor })).sort((a, b) => b.valueMinor - a.valueMinor),
      topCustomers: groupSum(ytd, "customerId", (r) => ({ code: r.customerCode, name: r.customerName })).slice(0, 10),
      topSuppliers: [...spend].map(([id, netMinor]) => ({ id, code: b.supplier.get(id)?.code, name: b.supplier.get(id)?.name, netMinor })).sort((a, b) => b.netMinor - a.netMinor).slice(0, 10),
      overdue: overdue.sort((a, b) => b.overdueDays - a.overdueDays).slice(0, 10).map((r) => ({ ...r, customerName: b.customer.get(r.partyId)?.name })),
    };
  }
  if (kind === "stock") {
    const stock = await stockRows(s, b, asOf);
    const ages = await batchAges(s, b, asOf);
    const moves = (await s.all("stockMoves")).filter((m) => m.date >= monthStart && m.date <= asOf);
    const sumBy = (rows, key) => { const m = new Map(); for (const r of rows) m.set(r[key] || "—", (m.get(r[key] || "—") || 0) + r.valueMinor); return [...m].map(([k, valueMinor]) => ({ key: k, valueMinor })).sort((a, b) => b.valueMinor - a.valueMinor); };
    const onHand = new Map();
    for (const r of stock) onHand.set(r.itemId, (onHand.get(r.itemId) || 0) + r.quantity);
    const low = b.items.filter((i) => i.itemType === "STOCK" && i.isActive !== false && (i.reorderLevel || 0) > 0 && (onHand.get(i.id) || 0) < i.reorderLevel).map((i) => ({ itemCode: i.code, itemName: i.name, onHand: r3(onHand.get(i.id) || 0), reorderLevel: i.reorderLevel, unitOfMeasure: i.unitOfMeasure }));
    const buckets = ["0–30", "31–60", "61–90", "90+"].map((k) => ({ key: k, valueMinor: ages.filter((x) => x.itemClass === "FINISHED_GOOD" && x.bucket === k).reduce((n, x) => n + x.valueMinor, 0) }));
    const items = new Map();
    for (const r of stock) { const x = items.get(r.itemId) || { itemCode: r.itemCode, itemName: r.itemName, quantity: 0, unitOfMeasure: r.unitOfMeasure, valueMinor: 0 }; x.quantity = r3(x.quantity + r.quantity); x.valueMinor += r.valueMinor; items.set(r.itemId, x); }
    return {
      asOf,
      kpis: { stockValueMinor: stock.reduce((n, r) => n + r.valueMinor, 0), skuCount: new Set(stock.filter((r) => r.quantity > 0).map((r) => r.itemId)).size, lowStockCount: low.length, expiring30: ages.filter((x) => x.daysToExpiry != null && x.daysToExpiry <= 30).length, inValueMinor: moves.filter((m) => m.valueMinor > 0).reduce((n, m) => n + m.valueMinor, 0), outValueMinor: -moves.filter((m) => m.valueMinor < 0).reduce((n, m) => n + m.valueMinor, 0), highValueMinor: stock.filter((r) => r.highValue).reduce((n, r) => n + r.valueMinor, 0) },
      byStore: sumBy(stock, "storeCode"), byClass: sumBy(stock, "itemClass"), fgAgeing: buckets,
      lowStock: low.slice(0, 15),
      expiring: ages.filter((x) => x.daysToExpiry != null && x.daysToExpiry <= 60).sort((a, b) => a.daysToExpiry - b.daysToExpiry).slice(0, 15),
      topItems: [...items.values()].sort((a, b) => b.valueMinor - a.valueMinor).slice(0, 10),
    };
  }
  fail("Unknown dashboard", 404);
}

export async function erpDataset(s, kind, q = {}) {
  const to = date(q.to || q.asOf || today());
  const from = date(q.from || startOf(await companyOf(s), to));
  const b = await base(s);
  const lines = () => salesLines(b, from, to);
  switch (kind) {
    case "stockByStore": return (await stockRows(s, b, to)).map(({ itemId, warehouseId, ...r }) => r);
    case "inventoryValuation": {
      const recon = await import("./enterprise.js").then((m) => m.reporting(s, "inventory-reconciliation", { to }));
      const accById = new Map(b.accounts.map((a) => [a.id, a]));
      return recon.rows.map((r) => ({ accountCode: accById.get(r.accountId)?.code, accountName: accById.get(r.accountId)?.name, stockLedgerMinor: r.stockMinor, generalLedgerMinor: r.glMinor, differenceMinor: r.differenceMinor, agrees: r.differenceMinor === 0 ? "Yes" : "No" }));
    }
    case "fgAgeing": return (await batchAges(s, b, to)).filter((x) => q.all === "true" || x.itemClass === "FINISHED_GOOD");
    case "stockLedger": {
      const moves = await s.all("stockMoves");
      const m = new Map();
      for (const mv of moves) {
        if (mv.date > to) continue;
        const k = `${mv.itemId}:${mv.warehouseId}`;
        const r = m.get(k) || { itemId: mv.itemId, warehouseId: mv.warehouseId, openingQty: 0, openingMinor: 0, inQty: 0, inMinor: 0, outQty: 0, outMinor: 0 };
        if (mv.date < from) { r.openingQty += mv.quantity4; r.openingMinor += mv.valueMinor; }
        else if (mv.quantity4 > 0 || (mv.quantity4 === 0 && mv.valueMinor > 0)) { r.inQty += mv.quantity4; r.inMinor += mv.valueMinor; }
        else { r.outQty -= mv.quantity4; r.outMinor -= mv.valueMinor; }
        m.set(k, r);
      }
      return [...m.values()].map((r) => { const it = b.item.get(r.itemId), st = b.store.get(r.warehouseId); return { itemCode: it?.code, itemName: it?.name, storeCode: st?.code, unitOfMeasure: it?.unitOfMeasure, openingQty: r3(r.openingQty / 10000), openingMinor: r.openingMinor, inQty: r3(r.inQty / 10000), inMinor: r.inMinor, outQty: r3(r.outQty / 10000), outMinor: r.outMinor, closingQty: r3((r.openingQty + r.inQty - r.outQty) / 10000), closingMinor: r.openingMinor + r.inMinor - r.outMinor }; });
    }
    case "batchReport": return (await s.all("productionBatches")).filter((x) => x.date >= from && x.date <= to).map((x) => ({ number: x.number, date: x.date, completedDate: x.completedDate || "", status: x.status, fgItemCode: x.fgItemCode, fgItemName: x.fgItemName, issuedKg: x.issuedKg || 0, packsProduced: x.packsProduced || 0, outputKg: x.outputKg || 0, wastageKg: x.wastageKg || 0, unaccountedKg: x.unaccountedKg || 0, yieldPct: x.yieldPct || 0, wastagePct: x.wastagePct || 0, rmCostMinor: x.rmCostMinor || 0, packingCostMinor: x.packingCostMinor || 0, batchCostMinor: x.batchCostMinor || 0, costPerPackMinor: x.costPerPackMinor || 0, varianceReason: x.varianceReason || "" }));
    case "wastageSummary": {
      const m = new Map();
      for (const x of (await s.all("productionBatches")).filter((x) => x.status === "COMPLETED" && x.completedDate >= from && x.completedDate <= to)) {
        const k = `${x.fgItemCode}:${x.completedDate.slice(0, 7)}`;
        const r = m.get(k) || { month: x.completedDate.slice(0, 7), fgItemCode: x.fgItemCode, fgItemName: x.fgItemName, batches: 0, issuedKg: 0, outputKg: 0, wastageKg: 0 };
        r.batches++; r.issuedKg += x.issuedKg || 0; r.outputKg += x.outputKg || 0; r.wastageKg += x.wastageKg || 0; m.set(k, r);
      }
      return [...m.values()].map((r) => ({ ...r, issuedKg: r3(r.issuedKg), outputKg: r3(r.outputKg), wastageKg: r3(r.wastageKg), yieldPct: r.issuedKg ? r1((r.outputKg / r.issuedKg) * 100) : 0, wastagePct: r.issuedKg ? r1((r.wastageKg / r.issuedKg) * 100) : 0 })).sort((a, b) => a.month.localeCompare(b.month));
    }
    case "topSuppliers": {
      const grns = (await s.all("fulfillments", { kind: "AP_RECEIPT" })).filter((g) => g.date >= from && g.date <= to);
      const bills = b.documents.filter((x) => x.kind === "AP_BILL" && x.journalId && x.date >= from && x.date <= to && x.status !== "REVERSED");
      const m = new Map();
      const row = (id) => m.get(id) || { supplierCode: b.supplier.get(id)?.code, supplierName: b.supplier.get(id)?.name, bills: 0, spendMinor: 0, receivedKg: 0, grns: 0 };
      for (const x of bills) { const r = row(x.partyId); r.bills++; r.spendMinor += x.netMinor; m.set(x.partyId, r); }
      for (const g of grns) { const r = row(g.partyId); r.grns++; r.receivedKg += g.lines.reduce((n, l) => n + (b.item.get(l.itemId) ? kgOf(b.item.get(l.itemId), l.quantity4, b.uoms) : 0), 0); m.set(g.partyId, r); }
      return [...m.values()].map((r) => ({ ...r, receivedKg: r3(r.receivedKg) })).sort((a, b) => b.spendMinor - a.spendMinor);
    }
    case "rmPriceTrend": {
      const grns = (await s.all("fulfillments", { kind: "AP_RECEIPT" })).filter((g) => g.date >= from && g.date <= to);
      const m = new Map();
      for (const g of grns) for (const l of g.lines) {
        const it = b.item.get(l.itemId); if (!it) continue;
        const kg = kgOf(it, l.quantity4, b.uoms); if (!kg) continue;
        const k = `${it.code}:${g.date.slice(0, 7)}`;
        const r = m.get(k) || { month: g.date.slice(0, 7), itemCode: it.code, itemName: it.name, kg: 0, valueMinor: 0 };
        r.kg += kg; r.valueMinor += l.netMinor; m.set(k, r);
      }
      return [...m.values()].map((r) => ({ ...r, kg: r3(r.kg), pricePerKgMinor: Math.round(r.valueMinor / r.kg) })).sort((a, b) => a.itemCode.localeCompare(b.itemCode) || a.month.localeCompare(b.month));
    }
    case "openPurchaseOrders": {
      const orders = (await s.all("orders", { kind: "PURCHASE" })).filter((o) => ["CONFIRMED", "PARTIAL", "DRAFT"].includes(o.status));
      const grns = await s.all("fulfillments", { kind: "AP_RECEIPT" });
      return orders.flatMap((o) => o.lines.map((l, i) => {
        const received = grns.filter((g) => g.orderId === o.id).flatMap((g) => g.lines).filter((x) => x.orderLineIndex === i).reduce((n, x) => n + x.quantity4, 0);
        return { poNumber: o.number || `PO ${o.id}`, date: o.date, status: o.status, supplierName: b.supplier.get(o.partyId)?.name, itemCode: b.item.get(l.itemId)?.code, description: l.description, orderedQty: l.quantity4 / 10000, receivedQty: received / 10000, balanceQty: (l.quantity4 - received) / 10000, unitOfMeasure: b.item.get(l.itemId)?.unitOfMeasure, balanceMinor: Math.round((l.netMinor * (l.quantity4 - received)) / l.quantity4) };
      })).filter((r) => r.balanceQty > 0);
    }
    case "grni": return (await s.all("fulfillments", { kind: "AP_RECEIPT" })).filter((g) => g.billingStatus === "UNBILLED" && g.date <= to).map((g) => ({ grnNumber: g.number, date: g.date, poNumber: g.orderNumber || "", supplierName: b.supplier.get(g.partyId)?.name, ageDays: days(g.date, to), valueMinor: g.totalMinor || 0 }));
    case "topCustomers": return groupSum(lines(), "customerId", (r) => ({ customerCode: r.customerCode, customerName: r.customerName, category: r.customerCategory })).map(({ key, ...r }) => r);
    case "salesByItem": return groupSum(lines(), "itemId", (r) => ({ itemCode: r.itemCode, itemName: r.itemName, unitOfMeasure: r.unitOfMeasure })).map(({ key, ...r }) => r);
    case "salesByCategory": return groupSum(lines(), "category", (r) => ({ category: r.category })).map(({ key, ...r }) => r);
    case "salesByRep": return groupSum(lines(), "salesRep", (r) => ({ salesRep: r.salesRep })).map(({ key, ...r }) => r);
    case "grossMargin": return groupSum(lines(), (r) => `${r.itemId}:${r.customerId}`, (r) => ({ itemCode: r.itemCode, itemName: r.itemName, customerName: r.customerName })).map(({ key, ...r }) => r);
    case "invoicedNotDispatched": return b.documents.filter((x) => x.kind === "AR_INVOICE" && x.status === "POSTED" && ["PENDING", "PARTIAL"].includes(x.dispatchStatus) && x.date <= to).map((x) => ({ number: x.number, date: x.date, customerName: b.customer.get(x.partyId)?.name, dispatchStatus: x.dispatchStatus, daysWaiting: days(x.date, to), pendingQty: x.lines.reduce((n, l) => n + (l.stockDeferred ? remaining(l) : 0), 0) / 10000, invoiceMinor: x.totalMinor }));
    case "customerAgeing": {
      const aging = await d.report(s, "ar-aging", to);
      const m = new Map();
      for (const r of aging.rows) {
        const x = m.get(r.partyId) || { customerCode: b.customer.get(r.partyId)?.code, customerName: b.customer.get(r.partyId)?.name, creditLimitMinor: b.customer.get(r.partyId)?.creditLimitMinor ?? null, currentMinor: 0, d1_30Minor: 0, d31_60Minor: 0, d61_90Minor: 0, d90PlusMinor: 0, creditsMinor: 0, totalMinor: 0 };
        const key = { Current: "currentMinor", "1–30": "d1_30Minor", "31–60": "d31_60Minor", "61–90": "d61_90Minor", "90+": "d90PlusMinor", Credit: "creditsMinor" }[r.bucket];
        x[key] += r.outstandingMinor; x.totalMinor += r.outstandingMinor; m.set(r.partyId, x);
      }
      return [...m.values()].sort((a, b) => b.totalMinor - a.totalMinor);
    }
    case "highValueControl": {
      const counts = (await s.all("stockCounts")).filter((c) => c.date >= from && c.date <= to);
      const rows = [];
      for (const c of counts) for (const l of c.lines) {
        const it = b.item.get(l.itemId); if (!it?.highValue) continue;
        rows.push({ type: "COUNT", date: c.date, reference: `Count ${c.id}`, status: c.status, itemCode: it.code, storeCode: b.store.get(c.warehouseId)?.code, bookQty: l.expected4 / 10000, countedQty: l.counted4 / 10000, varianceQty: (l.counted4 - l.expected4) / 10000, user: c.createdBy, approvedBy: c.approvedBy || "" });
      }
      const audit = (await s.all("audit")).filter((a) => /ADJUSTMENT|STOCK_COUNT|PRICE_LIST|CREDIT_LIMIT|DELETED/.test(a.action) && String(a.createdAt || "").slice(0, 10) >= from && String(a.createdAt || "").slice(0, 10) <= to);
      for (const a of audit) rows.push({ type: "AUDIT", date: String(a.createdAt).slice(0, 10), reference: a.action, status: "", itemCode: "", storeCode: "", bookQty: null, countedQty: null, varianceQty: null, user: a.userId, approvedBy: "" });
      return rows.sort((a, b) => b.date.localeCompare(a.date));
    }
    case "vatOutput": case "vatInput": case "vatSummary": case "vatReconciliation": {
      const us = (x) => `${x.slice(5, 7)}/${x.slice(8, 10)}/${x.slice(0, 4)}`;
      const docs = signedDocuments(b.documents, from, to), memos = signedCredits(b.credits, from, to);
      const rateOf = new Map((await s.all("taxRates")).map((t) => [t.id, t]));
      const categoryOf = (l) => l.taxCategory || rateOf.get(Number(l.taxRateId))?.taxCategory || "VAT";
      const vatOf = (lines) => lines.filter((l) => l.taxMinor && categoryOf(l) !== "OTHER");
      const total = (rows, k) => rows.reduce((n, r) => n + (r[k] || 0), 0);
      const out = [], inp = [];
      const sale = (r) => out.push({ taxInvoiceNumber: r.serial || "", invoiceDate: us(r.date), documentNumber: r.number, type: r.type, purchaserTin: r.party?.taxNumber || "", purchaserName: r.party?.name || r.name || "", valueExclVatMinor: r.net, vatMinor: r.vat, totalMinor: r.net + r.vat, month: r.date.slice(0, 7), recordTable: r.table, recordId: r.id });
      const buy = (r) => inp.push({ supplierTaxInvoiceNumber: r.serial || "", invoiceDate: us(r.shown || r.date), documentNumber: r.number, type: r.type, supplierTin: r.party?.taxNumber || "", supplierName: r.party?.name || r.name || "", valueExclVatMinor: r.net, vatMinor: r.vat, totalMinor: r.net + r.vat, month: r.date.slice(0, 7), recordTable: r.table, recordId: r.id });
      for (const { doc: x, sign, date: when } of docs) {
        const taxed = vatOf(x.lines), vat = sign * total(taxed, "taxMinor");
        if (!vat) continue;
        const net = sign * total(taxed, "netMinor"), rev = sign < 0 ? "Reversal of " : "", common = { date: when, number: x.number, net, vat, table: "documents", id: x.id };
        if (x.kind === "AR_INVOICE") sale({ ...common, serial: x.taxInvoiceNumber, type: rev + (x.docType === "DEBIT_MEMO" ? "Debit note" : "Tax invoice"), party: b.customer.get(x.partyId) });
        else buy({ ...common, shown: sign > 0 ? x.supplierInvoiceDate : null, serial: x.externalRef, type: rev + (x.docType === "CREDIT_ADJ" ? "Debit note" : "Tax invoice"), party: b.supplier.get(x.partyId) });
      }
      for (const { credit: c, sign, date: when } of memos) {
        const orig = b.documents.find((x) => x.id === c.documentId);
        const taxed = vatOf(c.lines.map((l) => ({ ...l, taxCategory: orig?.lines?.[l.lineIndex]?.taxCategory, taxRateId: orig?.lines?.[l.lineIndex]?.taxRateId }))), vat = sign * total(taxed, "taxMinor");
        if (!vat) continue;
        const common = { date: when, number: c.number, net: sign * total(taxed, "netMinor"), vat, table: "credits", id: c.id }, rev = sign > 0 ? "Reversal of credit note" : "Credit note";
        if (c.kind === "AR_CREDIT") sale({ ...common, serial: c.taxCreditNoteNumber, type: `${rev} (against ${c.originalTaxInvoiceNumber || c.documentNumber || ""})`, party: b.customer.get(c.partyId) });
        else buy({ ...common, serial: c.externalRef || c.number, type: rev, party: b.supplier.get(c.partyId) });
      }
      // VAT that reaches the ledger without an invoice screen: receipts on IOU settlements and bank charges taken from the statement.
      const vatAccounts = await vatAccountIds(s);
      const journals = await s.all("journals");
      for (const i of await s.all("ious")) for (const st of i.settlements || []) {
        const rows = [[st.date, 1]];
        if (st.reversed) { const r = journals.find((j) => j.id === st.reversalJournalId); if (r) rows.push([r.entryDate, -1]); }
        for (const [when, sign] of rows) if (when >= from && when <= to) for (const l of st.lines.filter((x) => x.taxMinor)) buy({ date: when, shown: sign > 0 ? l.date : null, number: i.number, serial: l.reference, type: sign > 0 ? "IOU receipt" : "Reversal of IOU receipt", name: l.description || i.employeeName, net: sign * l.amountMinor, vat: sign * l.taxMinor, table: "ious", id: i.id });
      }
      for (const j of journals.filter((x) => /^BANK_LINE_ENTRY/.test(x.sourceType) && x.entryDate >= from && x.entryDate <= to)) {
        const move = (ids) => j.lines.filter((l) => ids.has(l.accountId)).reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
        const inVat = move(vatAccounts.input), outVat = -move(vatAccounts.output);
        const pl = j.lines.filter((l) => ["INCOME", "EXPENSE"].includes(b.accounts.find((a) => a.id === l.accountId)?.accountType)).reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
        if (inVat) buy({ date: j.entryDate, number: j.batchNumber, serial: "", type: "Bank charge", name: j.memo, net: pl, vat: inVat, table: "journals", id: j.id });
        if (outVat) sale({ date: j.entryDate, number: j.batchNumber, type: "Bank interest", name: j.memo, net: -pl, vat: outVat, table: "journals", id: j.id });
      }
      if (kind === "vatOutput") return out.map(({ month, ...r }) => r);
      if (kind === "vatInput") return inp.map(({ month, ...r }) => r);
      if (kind === "vatReconciliation") {
        // each VAT account: what the schedules say, what the ledger says, and every entry that explains a difference
        const covered = new Set(["AR_INVOICE", "AP_BILL", "DOCUMENT_REVERSAL", "CREDIT", "CREDIT_REVERSAL", "IOU_SETTLEMENT", "IOU_SETTLEMENT_REVERSAL", "BANK_LINE_ENTRY", "BANK_LINE_ENTRY_REVERSAL", "VAT_RETURN", "VAT_RETURN_REVERSAL"]);
        const rows = [];
        for (const [side, ids, rowsOf] of [["Output VAT", vatAccounts.output, out], ["Input VAT", vatAccounts.input, inp]]) {
          const sg = side === "Output VAT" ? -1 : 1, mv = (j) => sg * j.lines.filter((l) => ids.has(l.accountId)).reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
          const inRange = journals.filter((j) => j.entryDate >= from && j.entryDate <= to && !/^VAT_RETURN/.test(j.sourceType));
          const gl = inRange.reduce((n, j) => n + mv(j), 0), sch = total(rowsOf, "vatMinor");
          rows.push({ side, line: "VAT schedule total", reference: `${rowsOf.length} document(s)`, date: "", amountMinor: sch }, { side, line: "Movement on the VAT account in the ledger", reference: b.accounts.filter((a) => ids.has(a.id)).map((a) => a.code).join(", "), date: "", amountMinor: gl }, { side, line: gl === sch ? "Agrees" : "Difference", reference: "", date: "", amountMinor: gl - sch });
          for (const j of inRange) if (!covered.has(j.sourceType) && mv(j)) rows.push({ side, line: `Posted straight to the VAT account: ${j.memo}`, reference: j.batchNumber || `#${j.id}`, date: j.entryDate, amountMinor: mv(j), recordTable: "journals", recordId: j.id });
        }
        return rows;
      }
      // 2.2: zero-rated and exempt supplies, and the SSCL base (turnover).
      const split = new Map();
      const bump = (m, k, v) => { const r = split.get(m) || { standard: 0, zero: 0, exempt: 0 }; r[k] += v; split.set(m, r); };
      const classify = (l) => {
        const t = rateOf.get(Number(l.taxRateId));
        if ((l.taxCategory || t?.taxCategory) === "EXEMPT" || !l.taxRateId) return "exempt";
        return (l.taxMinor || 0) === 0 && (t ? t.rateBasisPoints === 0 : true) ? "zero" : "standard";
      };
      for (const { doc: x, sign, date: when } of docs) if (x.kind === "AR_INVOICE") for (const l of x.lines || []) bump(when.slice(0, 7), classify(l), sign * (l.netMinor || 0));
      for (const { credit: c, sign, date: when } of memos) if (c.kind === "AR_CREDIT") {
        const orig = b.documents.find((x) => x.id === c.documentId);
        for (const l of c.lines || []) bump(when.slice(0, 7), classify({ ...(orig?.lines?.[l.lineIndex] || {}), taxMinor: l.taxMinor }), sign * (l.netMinor || 0));
      }
      const ssclBp = Number.isFinite(Number(q.ssclRateBasisPoints)) ? Number(q.ssclRateBasisPoints) : 250;
      const months = [...new Set([...out, ...inp].map((r) => r.month).concat([...split.keys()]))].sort();
      return months.map((m) => {
        const o = out.filter((r) => r.month === m), i = inp.filter((r) => r.month === m);
        const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
        const sp = split.get(m) || { standard: 0, zero: 0, exempt: 0 };
        const turnover = sp.standard + sp.zero + sp.exempt;
        return { month: m, taxableSalesMinor: sum(o, "valueExclVatMinor"), outputVatMinor: sum(o, "vatMinor"), zeroRatedSalesMinor: sp.zero, exemptSalesMinor: sp.exempt, taxablePurchasesMinor: sum(i, "valueExclVatMinor"), inputVatMinor: sum(i, "vatMinor"), vatPayableMinor: sum(o, "vatMinor") - sum(i, "vatMinor"), turnoverMinor: turnover, ssclRatePct: ssclBp / 100, ssclMinor: Math.round((turnover * ssclBp) / 10000), salesDocuments: o.length, purchaseDocuments: i.length };
      });
    }
    default: return null;
  }
}

// The ledger accounts that hold VAT: those on the VAT codes, else the mapped defaults.
export async function vatAccountIds(s) {
  const rates = (await s.all("taxRates")).filter((t) => (t.taxCategory || "VAT") !== "OTHER");
  const output = new Set(rates.map((t) => t.outputAccountId).filter(Boolean)), input = new Set(rates.map((t) => t.inputAccountId).filter(Boolean));
  for (const [k, set] of [["2100", output], ["1300", input]]) { const a = await amap.find(s, k); if (a) set.add(a.id); }
  return { output, input };
}
