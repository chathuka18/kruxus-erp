// Live financial statements in standard formats, built straight from posted journals.
// P&L by function (IAS 1), classified balance sheet and a full trial balance, each with
// sub-account roll-up and comparative columns. Re-run at any time: new postings,
// new accounts and new sub-accounts flow in through each account's statement line.
import { fail } from "./db.js";
import { date, today } from "./values.js";
import { startOf, companyOf } from "./fiscal.js";

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const addYears = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() + n); return iso(d); };
const monthEnd = (s) => { const d = new Date(s + "T00:00:00Z"); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))); };
const monthLabel = (s) => new Date(s + "T00:00:00Z").toLocaleString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export function groupOf(a, byId) {
  let cursor = a, depth = 0;
  while (cursor && !cursor.reportGroup && cursor.parentId && depth < 10) { cursor = byId.get(cursor.parentId); depth++; }
  if (cursor?.reportGroup) return cursor.reportGroup;
  const code = String(a.code);
  if (a.accountType === "ASSET") return a.isCashAccount ? "CASH" : code.startsWith("11") ? "RECEIVABLES" : code.startsWith("12") ? "INVENTORY" : code.startsWith("14") ? "NON_CURRENT_ASSET" : "OTHER_CURRENT_ASSET";
  if (a.accountType === "LIABILITY") return "CURRENT_LIABILITY";
  if (a.accountType === "EQUITY") return "EQUITY";
  if (a.accountType === "INCOME") return "REVENUE";
  return code.startsWith("5") ? "COST_OF_SALES" : "ADMIN_EXPENSE";
}

function columnsFor(kind, from, to, compare) {
  if (kind === "balance-sheet") {
    if (compare === "prior-year") return [{ key: "c0", label: `As at ${to}`, to }, { key: "c1", label: `As at ${addYears(to, -1)}`, to: addYears(to, -1) }];
    if (compare === "prior-period") return [{ key: "c0", label: `As at ${to}`, to }, { key: "c1", label: `As at ${addDays(from, -1)}`, to: addDays(from, -1) }];
    if (compare === "monthly") return months(from, to).map((m, i) => ({ key: "c" + i, label: monthLabel(m.from), to: m.to }));
    return [{ key: "c0", label: `As at ${to}`, to }];
  }
  if (compare === "prior-year") return [{ key: "c0", label: `${from} – ${to}`, from, to }, { key: "c1", label: `${addYears(from, -1)} – ${addYears(to, -1)}`, from: addYears(from, -1), to: addYears(to, -1) }];
  if (compare === "prior-period") {
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
    const pTo = addDays(from, -1), pFrom = addDays(pTo, -days);
    return [{ key: "c0", label: `${from} – ${to}`, from, to }, { key: "c1", label: `${pFrom} – ${pTo}`, from: pFrom, to: pTo }];
  }
  if (compare === "monthly") {
    const ms = months(from, to);
    return [...ms.map((m, i) => ({ key: "c" + i, label: monthLabel(m.from), from: m.from, to: m.to })), { key: "total", label: "Total", from, to }];
  }
  return [{ key: "c0", label: `${from} – ${to}`, from, to }];
}
function months(from, to) {
  const out = [];
  let cursor = from.slice(0, 8) + "01";
  while (cursor <= to && out.length < 24) {
    const end = monthEnd(cursor);
    out.push({ from: cursor < from ? from : cursor, to: end > to ? to : end });
    cursor = addDays(end, 1);
  }
  return out;
}

async function ledger(s) {
  const accounts = (await s.all("accounts")).sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
  const journals = await s.all("journals");
  return { accounts, journals, byId: new Map(accounts.map((a) => [a.id, a])) };
}
function balances(journals, from, to, { skipYearClose = false } = {}) {
  const map = new Map();
  for (const j of journals) {
    if (j.entryDate > to || (from && j.entryDate < from)) continue;
    if (skipYearClose && /^YEAR_CLOSE/.test(j.sourceType)) continue;
    for (const l of j.lines) {
      const r = map.get(l.accountId) || { debit: 0, credit: 0 };
      r.debit += l.debitMinor;
      r.credit += l.creditMinor;
      map.set(l.accountId, r);
    }
  }
  return map;
}
// Builds a nested tree of accounts in one statement group; parents carry roll-up totals.
function tree(accounts, byId, group, valueOf, cols, showZero) {
  const inGroup = accounts.filter((a) => groupOf(a, byId) === group);
  const ids = new Set(inGroup.map((a) => a.id));
  const node = (a, level) => {
    const children = inGroup.filter((c) => c.parentId === a.id).map((c) => node(c, level + 1)).filter(Boolean);
    const own = cols.map((c) => valueOf(a, c));
    const values = own.map((v, i) => v + children.reduce((n, ch) => n + ch.values[i], 0));
    if (!showZero && values.every((v) => v === 0) && !children.length) return null;
    return { id: a.id, code: a.code, name: a.name, level, own, values, children, isActive: a.isActive !== false };
  };
  return inGroup.filter((a) => !a.parentId || !ids.has(a.parentId)).map((a) => node(a, 0)).filter(Boolean);
}
const sumNodes = (nodes, n) => Array.from({ length: n }, (_, i) => nodes.reduce((t, x) => t + x.values[i], 0));
const add = (...arrs) => arrs[0].map((_, i) => arrs.reduce((t, a) => t + a[i], 0));
const neg = (a) => a.map((v) => -v);

export async function statement(s, kind, q = {}) {
  const to = date(q.to || q.asOf || today()), company = await companyOf(s);
  const from = date(q.from || startOf(company, to));
  if (from > to) fail("The start date is after the end date");
  const compare = ["none", "prior-period", "prior-year", "monthly"].includes(q.compare) ? q.compare : "none";
  const showZero = q.showZero === "true" || q.showZero === true;
  const { accounts, journals, byId } = await ledger(s);
  const base = { kind, from, to, compare, companyName: company?.name, currency: company?.baseCurrency, generatedAt: new Date().toISOString() };

  if (kind === "profit-loss") {
    const cols = columnsFor(kind, from, to, compare);
    const maps = cols.map((c) => balances(journals, c.from, c.to, { skipYearClose: true }));
    const value = (a, c) => {
      const r = maps[cols.indexOf(c)].get(a.id) || { debit: 0, credit: 0 };
      return a.accountType === "INCOME" ? r.credit - r.debit : r.debit - r.credit;
    };
    const pl = accounts.filter((a) => ["INCOME", "EXPENSE"].includes(a.accountType));
    const section = (key, title, group) => { const lines = tree(pl, byId, group, value, cols, showZero); return { key, title, group, lines, totals: sumNodes(lines, cols.length) }; };
    const revenue = section("revenue", "Revenue", "REVENUE");
    const cos = section("cos", "Cost of sales", "COST_OF_SALES");
    const gross = add(revenue.totals, neg(cos.totals));
    const other = section("other", "Other income", "OTHER_INCOME");
    const selling = section("selling", "Selling and distribution expenses", "SELLING_EXPENSE");
    const admin = section("admin", "Administrative expenses", "ADMIN_EXPENSE");
    const operating = add(gross, other.totals, neg(selling.totals), neg(admin.totals));
    const finance = section("finance", "Finance costs", "FINANCE_COST");
    const pbt = add(operating, neg(finance.totals));
    const tax = section("tax", "Income tax expense", "INCOME_TAX");
    const profit = add(pbt, neg(tax.totals));
    return {
      ...base, title: "Statement of Profit or Loss", columns: cols,
      blocks: [
        { type: "section", ...revenue },
        { type: "section", ...cos, sign: -1 },
        { type: "subtotal", key: "gross", title: "Gross profit", values: gross, ratio: gross.map((g, i) => (revenue.totals[i] ? Math.round((g / revenue.totals[i]) * 1000) / 10 : null)) },
        { type: "section", ...other },
        { type: "section", ...selling, sign: -1 },
        { type: "section", ...admin, sign: -1 },
        { type: "subtotal", key: "operating", title: "Operating profit", values: operating },
        { type: "section", ...finance, sign: -1 },
        { type: "subtotal", key: "pbt", title: "Profit before tax", values: pbt },
        { type: "section", ...tax, sign: -1 },
        { type: "total", key: "profit", title: "Profit for the period", values: profit, ratio: profit.map((p, i) => (revenue.totals[i] ? Math.round((p / revenue.totals[i]) * 1000) / 10 : null)) },
      ],
      summary: { revenueMinor: revenue.totals[0], grossProfitMinor: gross[0], operatingProfitMinor: operating[0], profitMinor: profit[0] },
    };
  }

  if (kind === "balance-sheet") {
    const cols = columnsFor(kind, from, to, compare);
    const maps = cols.map((c) => balances(journals, null, c.to));
    const raw = (a, c) => { const r = maps[cols.indexOf(c)].get(a.id) || { debit: 0, credit: 0 }; return r.debit - r.credit; };
    const assetValue = (a, c) => raw(a, c);
    const claimValue = (a, c) => -raw(a, c);
    const assets = accounts.filter((a) => a.accountType === "ASSET");
    const claims = accounts.filter((a) => ["LIABILITY", "EQUITY"].includes(a.accountType));
    const sec = (key, title, group, list, fn) => { const lines = tree(list, byId, group, fn, cols, showZero); return { type: "section", key, title, group, lines, totals: sumNodes(lines, cols.length) }; };
    const nca = sec("nca", "Property, plant and equipment and other non-current assets", "NON_CURRENT_ASSET", assets, assetValue);
    const inv = sec("inventory", "Inventories", "INVENTORY", assets, assetValue);
    const rec = sec("receivables", "Trade receivables", "RECEIVABLES", assets, assetValue);
    const oca = sec("oca", "Other current assets", "OTHER_CURRENT_ASSET", assets, assetValue);
    const cash = sec("cash", "Cash and cash equivalents", "CASH", assets, assetValue);
    const currentAssets = add(inv.totals, rec.totals, oca.totals, cash.totals);
    const totalAssets = add(nca.totals, currentAssets);
    const unclosed = cols.map((c, i) => {
      let t = 0;
      for (const a of accounts.filter((x) => ["INCOME", "EXPENSE"].includes(x.accountType))) t -= raw(a, c);
      return t;
    });
    const equity = sec("equity", "Equity", "EQUITY", claims, claimValue);
    equity.lines = [...equity.lines, { id: "profit", code: "", name: "Current year profit / (loss) – not yet closed", level: 0, values: unclosed, own: unclosed, children: [], computed: true }];
    equity.totals = add(equity.totals, unclosed);
    const ncl = sec("ncl", "Non-current liabilities", "NON_CURRENT_LIABILITY", claims, claimValue);
    const cl = sec("cl", "Current liabilities", "CURRENT_LIABILITY", claims, claimValue);
    const totalLiabilities = add(ncl.totals, cl.totals);
    const totalClaims = add(equity.totals, totalLiabilities);
    return {
      ...base, title: "Statement of Financial Position", columns: cols,
      blocks: [
        { type: "heading", title: "ASSETS" },
        { type: "heading2", title: "Non-current assets" }, nca,
        { type: "subtotal", key: "tnca", title: "Total non-current assets", values: nca.totals },
        { type: "heading2", title: "Current assets" }, inv, rec, oca, cash,
        { type: "subtotal", key: "tca", title: "Total current assets", values: currentAssets },
        { type: "total", key: "ta", title: "TOTAL ASSETS", values: totalAssets },
        { type: "heading", title: "EQUITY AND LIABILITIES" }, equity,
        { type: "subtotal", key: "te", title: "Total equity", values: equity.totals },
        ncl, cl,
        { type: "subtotal", key: "tl", title: "Total liabilities", values: totalLiabilities },
        { type: "total", key: "tel", title: "TOTAL EQUITY AND LIABILITIES", values: totalClaims },
      ],
      balanced: totalAssets.every((v, i) => v === totalClaims[i]),
      differences: totalAssets.map((v, i) => v - totalClaims[i]),
      summary: { totalAssetsMinor: totalAssets[0], totalLiabilitiesMinor: totalLiabilities[0], equityMinor: equity.totals[0], currentRatio: totalLiabilities[0] && cl.totals[0] ? Math.round((currentAssets[0] / cl.totals[0]) * 100) / 100 : null },
    };
  }

  if (kind === "trial-balance") {
    const opening = balances(journals, null, addDays(from, -1));
    const period = balances(journals, from, to);
    const order = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"];
    const rows = [];
    const visit = (a, level) => {
      const o = opening.get(a.id) || { debit: 0, credit: 0 }, p = period.get(a.id) || { debit: 0, credit: 0 };
      const openingMinor = o.debit - o.credit, closingMinor = openingMinor + p.debit - p.credit;
      const children = accounts.filter((c) => c.parentId === a.id);
      const row = { id: a.id, code: a.code, name: a.name, accountType: a.accountType, level, parentId: a.parentId || null, hasChildren: children.length > 0, group: groupOf(a, byId), openingMinor, debitMinor: p.debit, creditMinor: p.credit, closingMinor, closingDebitMinor: closingMinor > 0 ? closingMinor : 0, closingCreditMinor: closingMinor < 0 ? -closingMinor : 0 };
      const childRows = [];
      for (const c of children) childRows.push(...visit(c, level + 1));
      const any = [row.openingMinor, row.debitMinor, row.creditMinor, row.closingMinor].some(Boolean) || childRows.length;
      return showZero || any ? [row, ...childRows] : [];
    };
    for (const type of order)
      for (const a of accounts.filter((x) => x.accountType === type && (!x.parentId || !byId.has(x.parentId)))) rows.push(...visit(a, 0));
    const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
    const totals = { openingDebitMinor: rows.reduce((n, r) => n + Math.max(r.openingMinor, 0), 0), openingCreditMinor: rows.reduce((n, r) => n + Math.max(-r.openingMinor, 0), 0), debitMinor: sum("debitMinor"), creditMinor: sum("creditMinor"), closingDebitMinor: sum("closingDebitMinor"), closingCreditMinor: sum("closingCreditMinor") };
    return { ...base, title: "Trial Balance", rows, totals, balanced: totals.debitMinor === totals.creditMinor && totals.closingDebitMinor === totals.closingCreditMinor };
  }
  fail("Unknown statement", 404);
}

// General-ledger drill-down for one account (optionally with its sub-accounts).
export async function accountLedger(s, q) {
  const to = date(q.to || today());
  const from = date(q.from || startOf(await companyOf(s), to));
  const { accounts, journals, byId } = await ledger(s);
  const root = byId.get(Number(q.accountId));
  if (!root) fail("Account not found", 404);
  const ids = new Set([root.id]);
  if (q.includeChildren !== "false") {
    let added = true;
    while (added) { added = false; for (const a of accounts) if (a.parentId && ids.has(a.parentId) && !ids.has(a.id)) { ids.add(a.id); added = true; } }
  }
  let opening = 0;
  const lines = [];
  for (const j of [...journals].sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.id - b.id)) {
    if (j.entryDate > to) continue;
    for (const l of j.lines) {
      if (!ids.has(l.accountId)) continue;
      if (j.entryDate < from) { opening += l.debitMinor - l.creditMinor; continue; }
      lines.push({ journalId: j.id, date: j.entryDate, memo: j.memo, description: l.description, sourceType: j.sourceType, sourceId: j.sourceId, accountCode: byId.get(l.accountId)?.code, accountName: byId.get(l.accountId)?.name, debitMinor: l.debitMinor, creditMinor: l.creditMinor });
    }
  }
  let running = opening;
  for (const l of lines) { running += l.debitMinor - l.creditMinor; l.balanceMinor = running; }
  return { account: { id: root.id, code: root.code, name: root.name, accountType: root.accountType }, from, to, openingMinor: opening, closingMinor: running, lines };
}
