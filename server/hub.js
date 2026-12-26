import { startOf, companyOf } from "./fiscal.js";
import { erpDataset, signedDocuments, signedCredits } from "./analytics.js";
import * as amap from "./accounts-map.js";
import { openItems } from "./subledger.js";
import { localDay } from "./values.js";
// 2.4 segment dashboards: every workspace opens on live figures built from the
// ledger and the sub-ledgers – KPIs with a 12-month spark line, ageing, trends,
// top lists, recent activity and the exceptions that need someone's attention.

const DAY = 864e5;
const today = () => localDay();
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const yearAgo = (v) => { const d = new Date(v + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() - 1); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);
const sum = (rows, f) => rows.reduce((n, r) => n + (typeof f === "function" ? f(r) : r[f] || 0), 0);
function months(n = 12) {
  const out = [], d = new Date(today() + "T00:00:00Z");
  d.setUTCDate(1);
  for (let i = n - 1; i >= 0; i--) { const x = new Date(d); x.setUTCMonth(d.getUTCMonth() - i); out.push(x.toISOString().slice(0, 7)); }
  return out;
}
const byMonth = (rows, dateKey, value, ms = months()) => ms.map((m) => sum(rows.filter((r) => String(r[dateKey] || "").startsWith(m)), value));
const top = (map, n = 5) => [...map.entries()].sort((a, b) => b[1].value - a[1].value).slice(0, n).map(([, v]) => v);
function ageing(rows, asOf, dueKey = "dueDate", amt = "outstandingMinor") {
  const b = [["Current", 0], ["1–30", 0], ["31–60", 0], ["61–90", 0], ["90+", 0]];
  for (const r of rows) {
    const late = daysBetween(r[dueKey] || r.date, asOf), v = r[amt] || 0;
    b[late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4][1] += v;
  }
  return b.map(([label, value]) => ({ label, value }));
}
const monthEnd = (m) => { const d = new Date(m + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const change = (series) => { const n = series.length; const a = series[n - 1], b = series[n - 2]; return b ? Math.round(((a - b) / Math.abs(b)) * 1000) / 10 : null; };

const MODULE = {
  receivables: ["SALES", "TRADE"], sales: ["SALES", "TRADE"], payables: ["PURCHASES", "TRADE"], purchasing: ["PURCHASES", "TRADE"],
  inventory: ["INVENTORY"], production: ["INVENTORY"], finance: ["ACCOUNTING", "FINANCE"], banking: ["BANKING"], "fixed-assets": ["ASSETS"],
  projects: ["PROJECTS"], pos: ["POS"], tax: ["FINANCE", "ACCOUNTING"], repairs: ["REPAIRS"],
};

async function gl(s) {
  // figures are as at today: post-dated entries wait for their date
  const t = today(), [all, accounts] = await Promise.all([s.all("journals"), s.all("accounts")]), journals = all.filter((j) => j.entryDate <= t);
  const A = new Map(accounts.map((a) => [a.id, a]));
  const lines = [];
  for (const j of journals) for (const l of j.lines || []) lines.push({ ...l, date: j.entryDate, journal: j, account: A.get(l.accountId) });
  return { journals, accounts, A, lines };
}
const recentDocs = (rows, party, table, n = 8) => rows.slice().sort((a, b) => (b.date + String(b.id).padStart(8, "0")).localeCompare(a.date + String(a.id).padStart(8, "0"))).slice(0, n)
  .map((r) => ({ table, id: r.id, number: r.number || r.code || `#${r.id}`, date: r.date, party: party?.get(r.partyId)?.name || "", amountMinor: r.totalMinor ?? r.costMinor ?? 0, status: r.status || "" }));

// Invoices, credit memos and reversals of one side as signed movements, each on its own date,
// so the dashboards agree with the ledger.
function movements(docs, credits, ar) {
  const byId = new Map(docs.map((d) => [d.id, d])), all = ["0000-01-01", "9999-12-31"], out = [];
  const row = (d, sign, date, lines, net, total) => out.push({ partyId: d.partyId, date, netMinor: sign * net, totalMinor: sign * total, lines: lines.map((l) => ({ itemId: l.itemId, netMinor: sign * (l.netMinor || 0) })) });
  for (const { doc: d, sign, date } of signedDocuments(docs, ...all))
    if (d.kind === (ar ? "AR_INVOICE" : "AP_BILL")) row(d, sign, date, d.lines || [], d.netMinor || 0, d.totalMinor || 0);
  for (const { credit: c, sign, date } of signedCredits(credits.filter((c) => c.kind === (ar ? "AR_CREDIT" : "AP_CREDIT")), ...all)) {
    const src = byId.get(c.documentId);
    row(c, sign, date, (c.lines || []).map((l) => ({ ...l, itemId: src?.lines?.[l.lineIndex]?.itemId })), c.netMinor ?? sum(c.lines || [], "netMinor"), c.totalMinor || 0);
  }
  return out;
}
async function receivables(s, side) {
  const ar = side === "AR", t = today(), ms = months();
  const [docs, settlements, parties, credits] = await Promise.all([s.all("documents"), s.all("settlements"), s.all(ar ? "customers" : "suppliers"), s.all("credits")]);
  const P = new Map(parties.map((p) => [p.id, p]));
  const kind = ar ? "AR_INVOICE" : "AP_BILL";
  const posted = docs.filter((d) => d.kind === kind && d.journalId && d.status !== "REVERSED"), moved = movements(docs, credits, ar);
  const open = (await openItems(s, side, t)).documents.filter((d) => d.outstandingMinor > 0);
  const outstanding = sum(open, "outstandingMinor"), overdue = sum(open.filter((d) => (d.dueDate || d.date) < t), "outstandingMinor");
  const pays = settlements.filter((x) => x.kind === (ar ? "AR_RECEIPT" : "AP_PAYMENT") && x.status !== "VOID" && x.status !== "REVERSED");
  const billed = byMonth(moved, "date", "totalMinor", ms), paid = byMonth(pays, "date", "totalMinor", ms);
  const last90 = sum(moved.filter((d) => d.date > addDays(t, -90)), "totalMinor");
  const dso = last90 ? Math.round((outstanding / last90) * 90) : null;
  const byParty = new Map();
  for (const d of open) { const p = P.get(d.partyId); const x = byParty.get(d.partyId) || { label: p ? `${p.code} · ${p.name}` : `#${d.partyId}`, value: 0, overdue: 0, count: 0, table: ar ? "customers" : "suppliers", id: d.partyId }; x.value += d.outstandingMinor; x.count++; if ((d.dueDate || d.date) < t) x.overdue += d.outstandingMinor; byParty.set(d.partyId, x); }
  const alerts = [];
  const old = open.filter((d) => daysBetween(d.dueDate || d.date, t) > 90);
  if (old.length) alerts.push({ tone: "critical", text: `${old.length} ${ar ? "invoice" : "bill"}(s) more than 90 days overdue`, href: ar ? "#erp-reports?d=customerAgeing" : "#ap-bills" });
  if (ar) {
    const over = parties.filter((p) => p.creditLimitMinor > 0 && sum(open.filter((d) => d.partyId === p.id), "outstandingMinor") > p.creditLimitMinor);
    if (over.length) alerts.push({ tone: "serious", text: `${over.length} customer(s) over their credit limit`, href: "#customers" });
  } else {
    const due7 = open.filter((d) => (d.dueDate || d.date) >= t && (d.dueDate || d.date) <= addDays(t, 7));
    if (due7.length) alerts.push({ tone: "warning", text: `${due7.length} bill(s) fall due in the next 7 days`, href: "#ap-payments" });
    const grni = (await s.all("fulfillments")).filter((g) => g.kind === "AP_RECEIPT" && g.billingStatus === "UNBILLED");
    if (grni.length) alerts.push({ tone: "warning", text: `${grni.length} goods receipt(s) not yet billed`, href: "#bill-from-grn" });
  }
  const drafts = docs.filter((d) => d.kind === kind && d.status === "DRAFT").length;
  if (drafts) alerts.push({ tone: "info", text: `${drafts} draft ${ar ? "invoice" : "bill"}(s) waiting to be posted`, href: ar ? "#ar-invoices" : "#ap-bills" });
  const unapplied = credits.filter((c) => c.kind === (ar ? "AR_CREDIT" : "AP_CREDIT") && (c.remainingMinor || 0) > 0).length;
  if (unapplied) alerts.push({ tone: "info", text: `${unapplied} ${ar ? "credit" : "debit"} memo(s) not fully applied`, href: ar ? "#ar-apply" : "#ap-apply" });
  return {
    kpis: [
      { label: ar ? "Receivables" : "Payables", value: outstanding, money: true, href: ar ? "#erp-reports?d=customerAgeing" : "#ap-bills", spark: billed.map((b, i) => b - paid[i]) },
      { label: "Overdue", value: overdue, money: true, tone: overdue ? "serious" : "good", note: outstanding ? `${pct(overdue, outstanding)}% of balance` : "" },
      { label: ar ? "Invoiced this month" : "Billed this month", value: billed.at(-1), money: true, spark: billed, change: change(billed) },
      { label: ar ? "Collected this month" : "Paid this month", value: paid.at(-1), money: true, spark: paid, change: change(paid) },
      { label: ar ? "Days sales outstanding" : "Days payable outstanding", value: dso, unit: "days", note: "Balance ÷ last 90 days × 90" },
      { label: ar ? "Open invoices" : "Open bills", value: open.length, note: `${byParty.size} ${ar ? "customers" : "suppliers"}` },
    ],
    ageing: ageing(open, t),
    trend: { title: ar ? "Invoiced vs collected" : "Billed vs paid", months: ms, series: [{ name: ar ? "Invoiced" : "Billed", values: billed }, { name: ar ? "Collected" : "Paid", values: paid }] },
    top: { title: ar ? "Largest customer balances" : "Largest supplier balances", rows: top(byParty) },
    recent: { title: ar ? "Latest invoices" : "Latest bills", rows: recentDocs(docs.filter((d) => d.kind === kind), P, "documents") },
    alerts,
  };
}

async function finance(s) {
  const ms = months(), t = today(), { lines, journals, accounts } = await gl(s);
  const income = (l) => (l.account?.accountType === "INCOME" ? (l.creditMinor || 0) - (l.debitMinor || 0) : 0);
  const expense = (l) => (l.account?.accountType === "EXPENSE" ? (l.debitMinor || 0) - (l.creditMinor || 0) : 0);
  const trading = lines.filter((l) => !/^YEAR_CLOSE/.test(l.journal.sourceType || "")), rev = byMonth(trading, "date", income, ms), exp = byMonth(trading, "date", expense, ms);
  const year = startOf(await companyOf(s), t), ytd = lines.filter((l) => l.date >= year && l.date <= t && !/^YEAR_CLOSE/.test(l.journal.sourceType || ""));
  const cashIds = new Set(accounts.filter((a) => a.isCashAccount).map((a) => a.id));
  for (const b of await s.all("bankAccounts")) if (b.glAccountId) cashIds.add(b.glAccountId);
  const cash = sum(lines.filter((l) => cashIds.has(l.accountId)), (l) => (l.debitMinor || 0) - (l.creditMinor || 0));
  const exps = new Map();
  for (const l of ytd) { const v = expense(l); if (!v) continue; const x = exps.get(l.accountId) || { label: `${l.account.code} · ${l.account.name}`, value: 0, table: "accounts", id: l.accountId }; x.value += v; exps.set(l.accountId, x); }
  // module mix for this month, or the latest month that has postings
  const month = journals.some((j) => j.entryDate.startsWith(t.slice(0, 7))) ? t.slice(0, 7) : journals.map((j) => j.entryDate.slice(0, 7)).filter((m) => m <= t.slice(0, 7)).sort().at(-1) || t.slice(0, 7);
  const mj = journals.filter((j) => j.entryDate.startsWith(month));
  const mix = new Map();
  for (const j of mj) { const m = j.module || "GL"; const x = mix.get(m) || { label: m, value: 0, count: 0 }; x.value += j.totalMinor || 0; x.count++; mix.set(m, x); }
  const drafts = (await s.all("expenses")).filter((x) => x.status === "DRAFT").length;
  const periods = await s.all("periods");
  const alerts = [];
  if (drafts) alerts.push({ tone: "info", text: `${drafts} draft journal(s) not posted`, href: "#journal" });
  const stale = periods.filter((p) => p.status === "OPEN" && p.endDate < addDays(t, -45));
  if (stale.length) alerts.push({ tone: "warning", text: `${stale.length} past period(s) still open`, href: "#periods" });
  const clearing = await amap.find(s, "3900");
  if (clearing) { const bal = sum(lines.filter((l) => l.accountId === clearing.id), (l) => (l.debitMinor || 0) - (l.creditMinor || 0)); if (bal) alerts.push({ tone: "serious", text: "Opening balance clearing is not zero", href: "#gl-register?account=" + clearing.id }); }
  return {
    kpis: [
      { label: "Revenue this month", value: rev.at(-1), money: true, spark: rev, change: change(rev) },
      { label: "Expenses this month", value: exp.at(-1), money: true, spark: exp, change: change(exp) },
      { label: "Net profit year to date", value: sum(ytd, income) - sum(ytd, expense), money: true, tone: sum(ytd, income) >= sum(ytd, expense) ? "good" : "serious", href: "#statements" },
      { label: "Net margin YTD", value: pct(sum(ytd, income) - sum(ytd, expense), sum(ytd, income)), unit: "%" },
      { label: "Cash & bank", value: cash, money: true, href: "#banking" },
      { label: month === t.slice(0, 7) ? "GL batches this month" : `GL batches ${month}`, value: mj.length, href: `#gl-register?from=${month}-01&to=${monthEnd(month)}` },
    ],
    trend: { title: "Revenue vs expenses", months: ms, series: [{ name: "Revenue", values: rev }, { name: "Expenses", values: exp }] },
    breakdown: { title: `Postings by module · ${month}`, rows: [...mix.values()].sort((a, b) => b.value - a.value).map((x) => ({ ...x, href: `#gl-register?module=${x.label}&from=${month}-01&to=${monthEnd(month)}`, note: `${x.count} batch(es)` })) },
    top: { title: "Top expense accounts this year", rows: top(exps) },
    recent: { title: "Latest GL batches", rows: journals.slice().sort((a, b) => b.id - a.id).slice(0, 8).map((j) => ({ table: "journals", id: j.id, number: j.batchNumber || `#${j.id}`, date: j.entryDate, party: j.memo, amountMinor: j.totalMinor, status: j.module || "" })) },
    alerts,
  };
}

async function banking(s) {
  const ms = months(), { lines } = await gl(s);
  const banks = (await s.all("bankAccounts")).filter((b) => b.isActive !== false);
  const ids = new Set(banks.map((b) => b.glAccountId));
  const cl = lines.filter((l) => ids.has(l.accountId));
  const inflow = byMonth(cl, "date", "debitMinor", ms), outflow = byMonth(cl, "date", "creditMinor", ms);
  const rows = banks.map((b) => ({ label: `${b.code} · ${b.name}`, value: sum(cl.filter((l) => l.accountId === b.glAccountId), (l) => (l.debitMinor || 0) - (l.creditMinor || 0)), table: "bankAccounts", id: b.id }));
  const [tx, bankLines, transfers] = await Promise.all([s.all("cashTransactions"), s.all("bankLines"), s.all("fundTransfers")]);
  const unmatched = bankLines.filter((l) => ["UNMATCHED", "SUGGESTED"].includes(l.status) && !l.exceptionType);
  const alerts = [];
  const drafts = tx.filter((x) => x.status === "DRAFT").length;
  if (drafts) alerts.push({ tone: "info", text: `${drafts} cash transaction(s) to release`, href: "#cashTransactions" });
  if (unmatched.length) alerts.push({ tone: "warning", text: `${unmatched.length} bank statement line(s) not matched`, href: "#bank-reconciliation" });
  const neg = rows.filter((r) => r.value < 0);
  if (neg.length) alerts.push({ tone: "serious", text: `${neg.length} cash account(s) overdrawn in the ledger`, href: "#bankAccounts" });
  return {
    kpis: [
      { label: "Cash position", value: sum(rows, "value"), money: true, spark: inflow.map((v, i) => v - outflow[i]) },
      { label: "Money in this month", value: inflow.at(-1), money: true, spark: inflow, change: change(inflow) },
      { label: "Money out this month", value: outflow.at(-1), money: true, spark: outflow, change: change(outflow) },
      { label: "Net cash flow this month", value: inflow.at(-1) - outflow.at(-1), money: true, tone: inflow.at(-1) >= outflow.at(-1) ? "good" : "serious" },
      { label: "Unmatched statement lines", value: unmatched.length, href: "#bank-reconciliation" },
      { label: "Cash accounts", value: banks.length, href: "#bankAccounts" },
    ],
    trend: { title: "Money in vs money out", months: ms, series: [{ name: "In", values: inflow }, { name: "Out", values: outflow }] },
    top: { title: "Balance by cash account", rows: rows.sort((a, b) => b.value - a.value) },
    recent: { title: "Latest cash transactions & transfers", rows: [...recentDocs(tx, null, "cashTransactions", 6), ...recentDocs(transfers, null, "fundTransfers", 4)].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8) },
    alerts,
  };
}

async function fixedAssets(s) {
  const ms = months(), t = today(), year = startOf(await companyOf(s), t);
  const [assets, cats, journals] = await Promise.all([s.all("assets"), s.all("assetCategories"), s.all("journals")]);
  const live = assets.filter((a) => ["ACTIVE", "FULLY_DEPRECIATED"].includes(a.status));
  const cost = sum(live, "costMinor"), acc = sum(live, "accumulatedMinor");
  const dep = journals.filter((j) => /^DEPRECIATION/.test(j.sourceType));
  const depSeries = byMonth(dep, "entryDate", (j) => (j.sourceType === "DEPRECIATION" ? 1 : -1) * j.totalMinor, ms), runs = (await s.all("faDepreciationRuns")).filter((r) => r.status !== "REVERSED");
  const C = new Map(cats.map((c) => [c.id, c]));
  const byCat = new Map();
  for (const a of live) { const c = C.get(a.categoryId); const x = byCat.get(a.categoryId) || { label: c ? `${c.code} · ${c.name}` : "Unclassified", value: 0, cost: 0, count: 0, table: "assetCategories", id: a.categoryId }; x.value += (a.costMinor || 0) - (a.accumulatedMinor || 0); x.cost += a.costMinor || 0; x.count++; byCat.set(a.categoryId, x); }
  const additions = assets.filter((a) => a.status !== "DRAFT" && String(a.depreciationStartDate || a.date || "") >= year);
  const disposals = assets.filter((a) => ["DISPOSED", "RETIRED", "SOLD", "WRITTEN_OFF"].includes(a.status) && String(a.disposalDate || a.disposedDate || "") >= year);
  const endsSoon = live.filter((a) => {
    const start = a.depreciationStartDate || a.date, life = Number(a.usefulLifeMonths || C.get(a.categoryId)?.usefulLifeMonths || 0);
    if (!start || !life || a.status === "FULLY_DEPRECIATED") return false;
    const end = new Date(start + "T00:00:00Z"); end.setUTCMonth(end.getUTCMonth() + life);
    const e = end.toISOString().slice(0, 10);
    return e >= t && e <= addDays(t, 365);
  });
  const lastRun = [...runs.map((r) => r.period), ...(runs.length ? [] : dep.map((j) => j.entryDate.slice(0, 7)))].sort().at(-1) || "";
  const alerts = [];
  const drafts = assets.filter((a) => a.status === "DRAFT").length;
  if (drafts) alerts.push({ tone: "info", text: `${drafts} asset(s) waiting to be placed in service`, href: "#assets" });
  const lastMonth = addDays(t.slice(0, 7) + "-01", -1).slice(0, 7);
  if (live.length && lastRun.slice(0, 7) < lastMonth) alerts.push({ tone: "warning", text: `Depreciation not run for ${lastMonth}${lastRun ? ` (last run ${lastRun})` : ""}`, href: "#faDepreciationRuns" });
  if (endsSoon.length) alerts.push({ tone: "info", text: `${endsSoon.length} asset(s) become fully depreciated within 12 months`, href: "#fa-reports?k=register" });
  const full = live.filter((a) => a.status === "FULLY_DEPRECIATED").length;
  return {
    kpis: [
      { label: "Cost", value: cost, money: true, href: "#fa-reports?k=register" },
      { label: "Accumulated depreciation", value: acc, money: true },
      { label: "Net book value", value: cost - acc, money: true, href: "#fa-reports?k=register", note: cost ? `${pct(acc, cost)}% depreciated` : "" },
      { label: "Depreciation this month", value: depSeries.at(-1), money: true, spark: depSeries },
      { label: "Additions this year", value: sum(additions, "costMinor"), money: true, note: `${additions.length} asset(s)` },
      { label: "Assets in service", value: live.length, note: full ? `${full} fully depreciated` : "", href: "#assets" },
    ],
    trend: { title: "Depreciation charged by month", months: ms, series: [{ name: "Depreciation", values: depSeries }] },
    breakdown: { title: "Net book value by asset class", rows: [...byCat.values()].sort((a, b) => b.value - a.value).map((x) => ({ ...x, note: `${x.count} asset(s) · ${pct(x.value, x.cost) ?? 0}% of cost remaining` })) },
    top: { title: "Highest net book value", rows: live.map((a) => ({ label: `${a.code} · ${a.name}`, value: (a.costMinor || 0) - (a.accumulatedMinor || 0), table: "assets", id: a.id })).sort((a, b) => b.value - a.value).slice(0, 5) },
    recent: { title: "Latest asset events", rows: journals.filter((j) => j.module === "FA" || /^ASSET_|DEPRECIATION/.test(j.sourceType)).sort((a, b) => b.id - a.id).slice(0, 8).map((j) => ({ table: "journals", id: j.id, number: j.batchNumber || `#${j.id}`, date: j.entryDate, party: j.memo, amountMinor: j.totalMinor, status: String(j.sourceType).replace(/_/g, " ") })) },
    alerts,
  };
}

async function inventory(s) {
  const ms = months(), t = today();
  const [stocks, items, whs, moves, counts] = await Promise.all([s.all("stocks"), s.all("items"), s.all("warehouses"), s.all("stockMoves"), s.all("stockCounts")]);
  const I = new Map(items.map((i) => [i.id, i])), W = new Map(whs.map((w) => [w.id, w]));
  const value = sum(stocks, "valueMinor");
  const qty = new Map(), val = new Map(), wh = new Map();
  for (const st of stocks) {
    qty.set(st.itemId, (qty.get(st.itemId) || 0) + st.quantity4 / 1e4);
    const it = I.get(st.itemId); const x = val.get(st.itemId) || { label: it ? `${it.code} · ${it.name}` : `#${st.itemId}`, value: 0, table: "items", id: st.itemId }; x.value += st.valueMinor || 0; val.set(st.itemId, x);
    const w = W.get(st.warehouseId); const y = wh.get(st.warehouseId) || { label: w ? `${w.code} · ${w.name}` : `#${st.warehouseId}`, value: 0, table: "warehouses", id: st.warehouseId }; y.value += st.valueMinor || 0; wh.set(st.warehouseId, y);
  }
  const ins = byMonth(moves.filter((m) => m.quantity4 > 0), "date", "valueMinor", ms), outs = byMonth(moves.filter((m) => m.quantity4 < 0), "date", (m) => -m.valueMinor, ms);
  const low = items.filter((i) => i.itemType === "STOCK" && i.reorderLevel > 0 && (qty.get(i.id) || 0) < i.reorderLevel);
  const lastMove = new Map(); for (const m of moves) if (m.quantity4 < 0 && (lastMove.get(m.itemId) || "") < m.date) lastMove.set(m.itemId, m.date);
  const slow = [...qty.entries()].filter(([id, q]) => q > 0 && (lastMove.get(id) || "0000") < addDays(t, -90));
  const cogs12 = sum(outs), turns = value ? Math.round((cogs12 / value) * 10) / 10 : null;
  const alerts = [];
  if (low.length) alerts.push({ tone: "warning", text: `${low.length} item(s) below reorder level`, href: "#stock-dashboard" });
  if (slow.length) alerts.push({ tone: "info", text: `${slow.length} item(s) with stock but no issues in 90 days`, href: "#erp-reports?d=stockByStore" });
  const neg = stocks.filter((x) => x.quantity4 < 0).length;
  if (neg) alerts.push({ tone: "critical", text: `${neg} stock balance(s) below zero`, href: "#stocks" });
  const pendingCounts = counts.filter((x) => x.status === "DRAFT").length + (await s.all("stockAdjustments")).filter((x) => ["SUBMITTED", "PENDING_APPROVAL"].includes(x.status)).length;
  if (pendingCounts) alerts.push({ tone: "info", text: `${pendingCounts} count(s) or adjustment(s) waiting`, href: "#stockAdjustments" });
  return {
    kpis: [
      { label: "Stock value", value, money: true, href: "#erp-reports?d=inventoryValuation", spark: ins.map((v, i) => v - outs[i]) },
      { label: "Received this month", value: ins.at(-1), money: true, spark: ins, change: change(ins) },
      { label: "Issued this month (cost)", value: outs.at(-1), money: true, spark: outs, change: change(outs) },
      { label: "Stock turns (12 months)", value: turns, unit: "×", note: "Cost of issues ÷ stock value" },
      { label: "Items in stock", value: [...qty.values()].filter((q) => q > 0).length, href: "#stocks" },
      { label: "Below reorder level", value: low.length, tone: low.length ? "warning" : "good", href: "#stock-dashboard" },
    ],
    trend: { title: "Receipts vs issues (value)", months: ms, series: [{ name: "Received", values: ins }, { name: "Issued", values: outs }] },
    breakdown: { title: "Stock value by warehouse", rows: [...wh.values()].sort((a, b) => b.value - a.value) },
    top: { title: "Highest-value items", rows: top(val) },
    recent: { title: "Items to reorder", rows: low.slice(0, 8).map((i) => ({ table: "items", id: i.id, number: i.code, date: "", party: i.name, amountMinor: null, quantity: `${qty.get(i.id) || 0} / ${i.reorderLevel} ${i.unitOfMeasure || ""}`, status: "LOW" })) },
    alerts,
  };
}

async function production(s) {
  const ms = months(), t = today(), month = t.slice(0, 7);
  const [batches, items] = await Promise.all([s.all("productionBatches"), s.all("items")]);
  const I = new Map(items.map((i) => [i.id, i]));
  const done = batches.filter((b) => b.status === "COMPLETED");
  const cd = (b) => b.completedDate || b.date;
  const out = ms.map((m) => sum(done.filter((b) => String(cd(b)).startsWith(m)), "outputKg"));
  const waste = ms.map((m) => sum(done.filter((b) => String(cd(b)).startsWith(m)), "wastageKg"));
  const mtd = done.filter((b) => String(cd(b)).startsWith(month)), issued = sum(mtd, "issuedKg");
  const byItem = new Map();
  for (const b of done) { const it = I.get(b.fgItemId); const x = byItem.get(b.fgItemId) || { label: it ? `${it.code} · ${it.name}` : "Output", value: 0, table: "items", id: b.fgItemId }; x.value += b.completionCostMinor || b.totalCostMinor || 0; byItem.set(b.fgItemId, x); }
  const open = batches.filter((b) => ["DRAFT", "IN_PROGRESS", "RELEASED"].includes(b.status));
  const late = open.filter((b) => b.plannedDate && b.plannedDate < t);
  const alerts = [];
  if (late.length) alerts.push({ tone: "warning", text: `${late.length} production order(s) past their planned date`, href: "#productionBatches" });
  const high = mtd.filter((b) => b.issuedKg && b.wastageKg / b.issuedKg > 0.05);
  if (high.length) alerts.push({ tone: "serious", text: `${high.length} batch(es) this month with wastage above 5%`, href: "#erp-reports?d=wastageSummary" });
  return {
    kpis: [
      { label: "Open production orders", value: open.length, href: "#productionBatches" },
      { label: "Completed this month", value: mtd.length, href: "#erp-reports?d=batchReport" },
      { label: "Output this month", value: out.at(-1), unit: "kg", spark: out, change: change(out) },
      { label: "Yield this month", value: issued ? pct(sum(mtd, "outputKg"), issued) : null, unit: "%", tone: "good" },
      { label: "Wastage this month", value: issued ? pct(sum(mtd, "wastageKg"), issued) : null, unit: "%", spark: waste },
      { label: "Production cost this month", value: sum(mtd, (b) => b.completionCostMinor || b.totalCostMinor || 0), money: true },
    ],
    trend: { title: "Output vs wastage (kg)", months: ms, unit: "kg", series: [{ name: "Output", values: out }, { name: "Wastage", values: waste }] },
    top: { title: "Production cost by product", rows: top(byItem) },
    recent: { title: "Latest production orders", rows: recentDocs(batches, null, "productionBatches").map((r, i) => ({ ...r, amountMinor: batches.find((b) => b.id === r.id)?.completionCostMinor ?? null })) },
    alerts,
  };
}

async function projectsHub(s) {
  const ms = months(), { lines } = await gl(s);
  const [jobs, ious, budgets] = await Promise.all([s.all("jobs"), s.all("ious"), s.all("jobBudgets")]);
  const jl = lines.filter((l) => l.jobId);
  const cost = (l) => (l.account?.accountType === "EXPENSE" || l.account?.accountType === "ASSET" && /WIP|work in progress/i.test(l.account?.name || "") ? (l.debitMinor || 0) - (l.creditMinor || 0) : 0);
  const revenue = (l) => (l.account?.accountType === "INCOME" ? (l.creditMinor || 0) - (l.debitMinor || 0) : 0);
  const cs = byMonth(jl, "date", cost, ms), rs = byMonth(jl, "date", revenue, ms);
  const active = jobs.filter((j) => ["APPROVED", "IN_PROGRESS", "ON_HOLD"].includes(j.status));
  const per = new Map();
  for (const j of jobs.filter((x) => !x.parentId)) per.set(j.id, { label: `${j.number} · ${j.name}`, value: 0, revenue: 0, contract: j.contractValueMinor || 0, table: "jobs", id: j.id });
  const root = new Map(jobs.map((j) => [j.id, j.parentId || j.id]));
  for (const l of jl) { const x = per.get(root.get(l.jobId)); if (!x) continue; x.value += cost(l); x.revenue += revenue(l); }
  const budgetOf = new Map(); for (const b of budgets.filter((b) => b.status === "APPROVED")) budgetOf.set(b.jobId, (budgetOf.get(b.jobId) || 0) + sum(b.lines || [], "amountMinor") + (b.totalMinor && !b.lines ? b.totalMinor : 0));
  const over = [...per.values()].filter((x) => budgetOf.get(x.id) && x.value > budgetOf.get(x.id));
  const loss = [...per.values()].filter((x) => x.contract && x.value > x.contract);
  const alerts = [];
  const waiting = jobs.filter((j) => j.status === "PENDING_APPROVAL").length + budgets.filter((b) => b.status === "SUBMITTED").length + ious.filter((x) => x.status === "PENDING_APPROVAL").length;
  if (waiting) alerts.push({ tone: "info", text: `${waiting} job, budget or IOU approval(s) waiting`, href: "#project-dashboard" });
  if (over.length) alerts.push({ tone: "serious", text: `${over.length} job(s) over approved budget`, href: "#project-reports?r=jobProfitability" });
  if (loss.length) alerts.push({ tone: "critical", text: `${loss.length} job(s) with cost above contract value`, href: "#project-reports?r=jobProfitability" });
  const oldIou = ious.filter((x) => (x.balanceMinor || 0) > 0 && x.date < addDays(today(), -30)).length;
  if (oldIou) alerts.push({ tone: "warning", text: `${oldIou} IOU(s) open more than 30 days`, href: "#project-reports?r=iouOutstanding" });
  const totalCost = sum([...per.values()], "value"), totalRev = sum([...per.values()], "revenue");
  return {
    kpis: [
      { label: "Active jobs", value: active.length, href: "#jobs" },
      { label: "Contract value (open)", value: sum(jobs.filter((j) => !["CLOSED", "CANCELLED"].includes(j.status) && !j.parentId), "contractValueMinor"), money: true },
      { label: "Job cost this month", value: cs.at(-1), money: true, spark: cs, change: change(cs) },
      { label: "Job revenue this month", value: rs.at(-1), money: true, spark: rs },
      { label: "Margin to date", value: pct(totalRev - totalCost, totalRev), unit: "%", tone: totalRev >= totalCost ? "good" : "serious" },
      { label: "IOUs outstanding", value: sum(ious, "balanceMinor"), money: true, href: "#project-reports?r=iouOutstanding" },
    ],
    trend: { title: "Job revenue vs cost", months: ms, series: [{ name: "Revenue", values: rs }, { name: "Cost", values: cs }] },
    top: { title: "Cost to date by job", rows: top(per).map((x) => ({ ...x, note: x.contract ? `${pct(x.value, x.contract)}% of contract` : "" })) },
    recent: { title: "Latest jobs", rows: recentDocs(jobs.map((j) => ({ ...j, date: j.startDate || j.date || "", totalMinor: j.contractValueMinor })), null, "jobs") },
    alerts,
  };
}

async function sales(s, side) {
  const ar = side === "AR", ms = months(), t = today(), year = startOf(await companyOf(s), t);
  const [docs, orders, items, parties, credits] = await Promise.all([s.all("documents"), s.all("orders"), s.all("items"), s.all(ar ? "customers" : "suppliers"), s.all("credits")]);
  const I = new Map(items.map((i) => [i.id, i])), P = new Map(parties.map((p) => [p.id, p]));
  const kind = ar ? "AR_INVOICE" : "AP_BILL";
  const posted = docs.filter((d) => d.kind === kind && d.journalId && d.status !== "REVERSED"), moved = movements(docs, credits, ar);
  const series = byMonth(moved, "date", (d) => d.netMinor ?? d.totalMinor ?? 0, ms);
  const byItem = new Map(), byParty = new Map();
  for (const d of moved.filter((x) => x.date >= year && x.date <= t)) {
    for (const l of d.lines || []) { const it = I.get(l.itemId); const x = byItem.get(l.itemId) || { label: it ? `${it.code} · ${it.name}` : "Other", value: 0, table: "items", id: l.itemId }; x.value += l.netMinor || 0; byItem.set(l.itemId, x); }
    const p = P.get(d.partyId); const y = byParty.get(d.partyId) || { label: p ? `${p.code} · ${p.name}` : `#${d.partyId}`, value: 0, table: ar ? "customers" : "suppliers", id: d.partyId }; y.value += d.netMinor ?? d.totalMinor ?? 0; byParty.set(d.partyId, y);
  }
  const okind = ar ? (o) => o.kind === "SALES" : (o) => o.kind === "PURCHASE";
  const openOrders = orders.filter((o) => okind(o) && ["CONFIRMED", "PARTIAL", "APPROVED", "OPEN"].includes(o.status));
  const alerts = [];
  if (ar) {
    const gin = posted.filter((d) => ["PENDING", "PARTIAL"].includes(d.dispatchStatus)).length;
    if (gin) alerts.push({ tone: "warning", text: `${gin} invoice(s) waiting for goods issue`, href: "#dispatches" });
    const quotes = orders.filter((o) => o.kind === "QUOTE" && o.status === "DRAFT").length;
    if (quotes) alerts.push({ tone: "info", text: `${quotes} quote(s) still open`, href: "#sales-orders" });
  } else {
    const reqs = (await s.all("requisitions")).filter((r) => ["DRAFT", "SUBMITTED", "PENDING_APPROVAL"].includes(r.status)).length;
    if (reqs) alerts.push({ tone: "info", text: `${reqs} requisition(s) to approve`, href: "#requisitions" });
    const late = openOrders.filter((o) => o.expectedDate && o.expectedDate < t).length;
    if (late) alerts.push({ tone: "warning", text: `${late} purchase order(s) past the expected date`, href: "#purchase-orders" });
  }
  const ytd = sum([...byParty.values()], "value"), lastYtd = sum(moved.filter((d) => d.date >= yearAgo(year) && d.date <= yearAgo(t)), (d) => d.netMinor ?? d.totalMinor ?? 0);
  const openValue = sum(openOrders, (o) => o.netMinor ?? o.totalMinor ?? 0);
  return {
    kpis: [
      { label: ar ? "Sales this month" : "Spend this month", value: series.at(-1), money: true, spark: series, change: change(series) },
      { label: ar ? "Sales year to date" : "Spend year to date", value: ytd, money: true, change: lastYtd ? pct(ytd - lastYtd, lastYtd) : null, note: lastYtd ? "vs same period last year" : "" },
      { label: ar ? "Open sales orders" : "Open purchase orders", value: openValue, money: true, note: `${openOrders.length} order(s)`, href: ar ? "#sales-orders" : "#purchase-orders" },
      { label: ar ? "Average invoice" : "Average bill", value: posted.length ? Math.round(sum(posted, "totalMinor") / posted.length) : 0, money: true },
      { label: ar ? "Active customers (YTD)" : "Active suppliers (YTD)", value: byParty.size },
    ],
    trend: { title: ar ? "Net sales by month" : "Net purchases by month", months: ms, series: [{ name: ar ? "Sales" : "Purchases", values: series }] },
    breakdown: { title: ar ? "Top items sold (YTD)" : "Top items bought (YTD)", rows: top(byItem, 6) },
    top: { title: ar ? "Top customers (YTD)" : "Top suppliers (YTD)", rows: top(byParty) },
    recent: { title: ar ? "Latest sales orders" : "Latest purchase orders", rows: recentDocs(orders.filter(okind), P, "orders") },
    alerts,
  };
}

async function pos(s) {
  const t = today(), days = Array.from({ length: 14 }, (_, i) => addDays(t, i - 13));
  const sales = (await s.all("posSales")).filter((x) => x.status !== "VOID");
  const items = new Map((await s.all("items")).map((i) => [i.id, i]));
  const docs = new Map((await s.all("documents")).map((d) => [d.id, d]));
  const daily = days.map((d) => sum(sales.filter((x) => x.date === d), "totalMinor"));
  const month = t.slice(0, 7), mtd = sales.filter((x) => x.date.startsWith(month));
  const byItem = new Map(), byTender = new Map();
  for (const x of mtd) {
    for (const l of docs.get(x.documentId)?.lines || []) { const it = items.get(l.itemId); const y = byItem.get(l.itemId) || { label: it ? `${it.code} · ${it.name}` : "Other", value: 0, table: "items", id: l.itemId }; y.value += l.totalMinor || 0; byItem.set(l.itemId, y); }
    for (const tn of x.tenders || []) { const k = tn.method || tn.paymentMethod || (tn.cashAccountId ? `Account ${tn.cashAccountId}` : "Tender"); const y = byTender.get(k) || { label: k, value: 0 }; y.value += tn.amountMinor || 0; byTender.set(k, y); }
  }
  const todays = sales.filter((x) => x.date === t);
  return {
    kpis: [
      { label: "Sales today", value: daily.at(-1), money: true, spark: daily, note: `${todays.length} receipt(s)` },
      { label: "Sales this month", value: sum(mtd, "totalMinor"), money: true },
      { label: "Receipts this month", value: mtd.length },
      { label: "Average basket", value: mtd.length ? Math.round(sum(mtd, "totalMinor") / mtd.length) : 0, money: true },
    ],
    trend: { title: "Daily sales – last 14 days", months: days.map((d) => d.slice(5)), series: [{ name: "Sales", values: daily }] },
    breakdown: { title: "Takings by tender (this month)", rows: [...byTender.values()].sort((a, b) => b.value - a.value) },
    top: { title: "Best sellers this month", rows: top(byItem) },
    recent: { title: "Latest receipts", rows: recentDocs(sales.map((x) => ({ ...x, number: docs.get(x.documentId)?.number })), null, "posSales") },
    alerts: [],
  };
}

async function tax(s) {
  // read from the VAT schedules, so credit notes, reversals and bank or petty-cash VAT are in
  const ms = months(), from = ms[0] + "-01", to = monthEnd(ms.at(-1));
  const rows = (await erpDataset(s, "vatSummary", { from, to })) || [], at = (k) => ms.map((m) => rows.find((r) => r.month === m)?.[k] || 0);
  const out = at("outputVatMinor"), inp = at("inputVatMinor");
  const returns = (await s.all("vatReturns")).filter((r) => r.status === "FILED").sort((a, b) => b.to.localeCompare(a.to)), accr = await s.all("ssclAccruals");
  const rec = ((await erpDataset(s, "vatReconciliation", { from: ms.at(-1) + "-01", to })) || []).filter((r) => r.line === "Difference");
  return {
    kpis: [
      { label: "Output tax this month", value: out.at(-1), money: true, spark: out },
      { label: "Input tax this month", value: inp.at(-1), money: true, spark: inp },
      { label: "Net payable this month", value: out.at(-1) - inp.at(-1), money: true, tone: "warning" },
      { label: returns.length ? `Last return: ${returns[0].number}` : "VAT returns filed", value: returns.length ? returns[0].payableMinor : 0, money: !!returns.length, href: "#vat-returns" },
      { label: "SSCL accruals posted", value: accr.length, href: "#ssclAccruals" },
    ],
    trend: { title: "Output vs input tax", months: ms, series: [{ name: "Output", values: out }, { name: "Input", values: inp }] },
    alerts: rec.map((r) => ({ tone: "serious", text: `${r.side}: schedule and ledger differ this month`, href: "#erp-reports?d=vatReconciliation" })),
  };
}

async function repairs(s) {
  const r = await s.all("repairs");
  const open = r.filter((x) => !["CLOSED", "DELIVERED", "CANCELLED"].includes(x.status));
  const by = new Map(); for (const x of open) { const y = by.get(x.status) || { label: String(x.status || "OPEN").replace(/_/g, " "), value: 0, count: true }; y.value++; by.set(x.status, y); }
  return { kpis: [{ label: "Open service jobs", value: open.length, href: "#repairs" }, { label: "Closed", value: r.length - open.length }], breakdown: { title: "Open jobs by status", count: true, rows: [...by.values()] }, recent: { title: "Latest service jobs", rows: recentDocs(r, null, "repairs") }, alerts: [] };
}

const BUILD = {
  receivables: (s) => receivables(s, "AR"), payables: (s) => receivables(s, "AP"), sales: (s) => sales(s, "AR"), purchasing: (s) => sales(s, "AP"),
  finance, banking, "fixed-assets": fixedAssets, inventory, production, projects: projectsHub, pos, tax, repairs,
};
export async function segment(s, id, can) {
  if (!BUILD[id]) return { kpis: [], alerts: [] };
  if (!(MODULE[id] || []).some((m) => can(m))) return { locked: true, kpis: [], alerts: [] };
  return { id, asOf: today(), ...(await BUILD[id](s)) };
}
