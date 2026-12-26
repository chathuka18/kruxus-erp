// 2.7: the fiscal calendar. A company says which month its financial year starts in;
// every year then has twelve periods named number-year (April 2026 = 01-2026). Periods are
// opened, closed and reopened from the calendar, never typed.
import * as d from "./domain.js";
import { fail } from "./db.js";
import { date, positive, text, localDay } from "./values.js";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// sub-ledgers that can be closed before the general ledger, and the modules that post to them
export const AREAS = { AR: "Receivables", AP: "Payables", CA: "Cash management", IN: "Inventory", FA: "Fixed assets" };
const AREA_OF = { AR: "AR", PS: "AR", AP: "AP", CA: "CA", IN: "IN", MF: "IN", SV: "IN", FA: "FA" };
const NAMED = { START: "the year it starts in", END: "the year it ends in" };
const two = (n) => String(n).padStart(2, "0"), iso = (x) => x.toISOString().slice(0, 10);
const lastDay = (y, m) => iso(new Date(Date.UTC(y, m, 0)));
const nextDay = (v) => iso(new Date(Date.parse(v) + 864e5));

export const firstMonth = (c) => Number(c?.fiscalYearStart) || (c?.baseCurrency === "LKR" ? 4 : 1);
const byEnd = (c) => c?.fiscalYearName === "END" && firstMonth(c) > 1;
export function yearOf(c, when) {
  const y = Number(when.slice(0, 4)), m = Number(when.slice(5, 7));
  return (m >= firstMonth(c) ? y : y - 1) + (byEnd(c) ? 1 : 0);
}
export function monthsOf(c, fiscalYear) {
  const f = firstMonth(c), first = Number(fiscalYear) - (byEnd(c) ? 1 : 0);
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((f - 1 + i) % 12) + 1, y = first + (f + i > 12 ? 1 : 0);
    return { fiscalYear: Number(fiscalYear), number: i + 1, code: `${two(i + 1)}-${fiscalYear}`, name: `${MONTHS[m - 1]} ${y}`, startDate: `${y}-${two(m)}-01`, endDate: lastDay(y, m) };
  });
}
export const rangeOf = (c, fiscalYear) => { const m = monthsOf(c, fiscalYear); return { from: m[0].startDate, to: m[11].endDate }; };
export const startOf = (c, when) => rangeOf(c, yearOf(c, when)).from;
export const slotOf = (c, when) => monthsOf(c, yearOf(c, when)).find((m) => m.startDate <= when && m.endDate >= when);
export const companyOf = (s) => s.db.collection("companies").findOne({ id: s.companyId }, { session: s.session });
export const live = (c) => c.status !== "REVERSED";

const wholeMonths = (p) => p.startDate.endsWith("-01") && nextDay(p.endDate).endsWith("-01");
const exact = (periods, m) => periods.find((p) => p.startDate === m.startDate && p.endDate === m.endDate);
const slotPeriod = (periods, m) => exact(periods, m) || periods.find((x) => x.startDate <= m.startDate && x.endDate >= m.endDate) || periods.find((x) => x.fiscalYear === m.fiscalYear && x.periodNo === m.number && x.endDate === m.endDate);
const naming = (m) => ({ code: m.code, name: m.name, periodNo: m.number, fiscalYear: m.fiscalYear });

export async function calendar(s) {
  const c = await companyOf(s), periods = await s.all("periods"), closes = (await s.all("yearCloses")).filter(live), today = localDay();
  const counts = new Map(), bump = (when, k) => { const slot = String(when || "").slice(0, 7); if (!counts.has(slot)) counts.set(slot, { entries: 0, drafts: 0 }); counts.get(slot)[k]++; };
  for (const j of await s.collection("journals").find({ companyId: s.companyId }, { session: s.session, projection: { _id: 0, entryDate: 1 } }).toArray()) bump(j.entryDate, "entries");
  for (const r of await drafts(s)) bump(r.date, "drafts");
  const years = new Set([yearOf(c, today)]);
  for (const p of periods) { years.add(yearOf(c, p.startDate)); years.add(yearOf(c, p.endDate)); }
  const out = [...years].sort((a, b) => a - b).map((fy) => {
    const months = monthsOf(c, fy), closed = closes.find((x) => x.from <= months[0].startDate && x.to >= months[11].endDate);
    const slots = months.map((m) => {
      const p = slotPeriod(periods, m);
      return { ...m, id: p?.id || null, wide: !!p && p.startDate < m.startDate, status: p ? p.status : "NONE", closedAreas: p?.closedAreas || [], closedAt: p?.closedAt || null, closedBy: p?.closedBy || null, reopenReason: p?.reopenReason || "", ...(counts.get(m.startDate.slice(0, 7)) || { entries: 0, drafts: 0 }) };
    });
    return { fiscalYear: fy, from: months[0].startDate, to: months[11].endDate, created: slots.every((x) => x.id && !x.wide), closed: closed ? { id: closed.id, date: closed.date, journalId: closed.journalId } : null, canClose: !closed && slots.every((x) => x.status === "CLOSED"), periods: slots };
  });
  return { startMonth: firstMonth(c), named: c.fiscalYearName === "END" ? "END" : "START", chosen: !!c.fiscalYearStart, fixed: closes.length > 0, today, current: slotOf(c, today).code, years: out, areas: AREAS, other: periods.filter((p) => !wholeMonths(p) && !p.fiscalYear).map((p) => ({ id: p.id, code: p.code, name: p.name, startDate: p.startDate, endDate: p.endDate, status: p.status })) };
}
async function drafts(s) {
  const get = (t, f = {}) => s.all(t, { status: "DRAFT", ...f });
  return (await Promise.all([get("documents"), get("expenses"), get("cashTransactions"), get("stockAdjustments")])).flat();
}
async function rename(s, c) {
  for (const p of await s.all("periods")) {
    const m = slotOf(c, p.startDate);
    if (m.startDate === p.startDate && m.endDate === p.endDate && (p.code !== m.code || p.periodNo !== m.number)) await s.set("periods", p.id, naming(m));
  }
}
export function checkSettings(b, old = {}) {
  const fiscalYearStart = Number(b.fiscalYearStart ?? old.fiscalYearStart);
  if (!(fiscalYearStart >= 1 && fiscalYearStart <= 12)) fail("Choose the month the financial year starts in");
  return { fiscalYearStart, fiscalYearName: (b.fiscalYearName ?? old.fiscalYearName) === "END" ? "END" : "START" };
}
export async function saveSettings(s, b) {
  const old = await companyOf(s), row = checkSettings(b, old);
  const moved = firstMonth(old) !== row.fiscalYearStart || (old.fiscalYearName === "END" ? "END" : "START") !== row.fiscalYearName;
  if (moved && (await s.all("yearCloses")).some(live)) fail("A financial year is already closed, so the calendar cannot change", 409);
  await s.db.collection("companies").updateOne({ id: s.companyId }, { $set: row }, { session: s.session });
  await rename(s, { ...old, ...row });
  await s.audit("FISCAL_CALENDAR_CHANGED", s.companyId, { changes: [{ field: "Financial year starts", from: old.fiscalYearStart ? MONTHS[old.fiscalYearStart - 1] : "", to: MONTHS[row.fiscalYearStart - 1] }, { field: "Year named after", from: NAMED[old.fiscalYearName] || "", to: NAMED[row.fiscalYearName] }].filter((x) => x.from !== x.to) });
  return { id: s.companyId, ...row };
}
// Twelve monthly periods for a year. A longer period made before 2.7 is split into its months.
export async function createYear(s, b) {
  const c = await companyOf(s), fy = Number(b.fiscalYear);
  if (!(Number.isInteger(fy) && fy >= 1990 && fy <= 2100)) fail("Choose the financial year");
  let periods = await s.all("periods");
  const { from, to } = rangeOf(c, fy);
  for (const p of periods.filter((x) => x.startDate <= to && x.endDate >= from && wholeMonths(x))) {
    if (p.startDate.slice(0, 7) === p.endDate.slice(0, 7)) continue;
    await s.collection("periods").deleteOne({ companyId: s.companyId, id: p.id }, { session: s.session });
    for (let at = p.startDate; at <= p.endDate; at = nextDay(slotOf(c, at).endDate)) { const m = slotOf(c, at); await s.add("periods", { ...naming(m), startDate: m.startDate, endDate: m.endDate, status: p.status, closedAreas: [], isActive: true }); }
    await s.audit("PERIOD_SPLIT", p.id, { note: `${p.code} divided into months` });
  }
  periods = await s.all("periods");
  const first = b.openFrom ? positive(b.openFrom, "Period") : 0, last = b.openTo ? positive(b.openTo, "Period") : first;
  let made = 0;
  for (const m of monthsOf(c, fy)) {
    const p = exact(periods, m), open = m.number >= first && m.number <= last && first > 0;
    if (p) { await s.set("periods", p.id, { ...naming(m), ...(open && p.status === "NOT_OPEN" ? { status: "OPEN" } : {}) }); continue; }
    // an older period that ends inside a month keeps its days; the month takes the rest
    const odd = periods.filter((x) => !wholeMonths(x) && x.startDate <= m.endDate && x.endDate >= m.startDate).sort((x, y) => x.endDate.localeCompare(y.endDate)).at(-1);
    const startDate = odd ? nextDay(odd.endDate) : m.startDate;
    if (startDate > m.endDate) continue;
    await s.add("periods", { ...naming(m), startDate, endDate: m.endDate, status: open ? "OPEN" : "NOT_OPEN", closedAreas: [], isActive: true });
    made++;
  }
  if (!c.fiscalYearStart) await s.db.collection("companies").updateOne({ id: s.companyId }, { $set: checkSettings({ fiscalYearStart: firstMonth(c) }, c) }, { session: s.session });
  await s.audit("FISCAL_YEAR_CREATED", s.companyId, { note: `${fy}: ${from} to ${to}` });
  return { id: s.companyId, fiscalYear: fy, made };
}
const inYear = async (s, p) => (await s.all("yearCloses")).some((x) => live(x) && x.from <= p.endDate && x.to >= p.startDate);
export async function setStatus(s, id, action, b = {}, { admin = false } = {}) {
  const p = await s.get("periods", id), at = { by: s.userId, at: new Date().toISOString() };
  if (action === "open") {
    if (p.status !== "NOT_OPEN") fail(`${p.code} is already ${p.status === "OPEN" ? "open" : "closed"}`, 409);
    await s.audit("PERIOD_OPENED", p.id, { note: p.code });
    return s.set("periods", p.id, { status: "OPEN", openedBy: at.by, openedAt: at.at });
  }
  if (action === "close") {
    if (p.status === "CLOSED") fail(`${p.code} is already closed`, 409);
    const left = (await drafts(s)).filter((r) => r.date >= p.startDate && r.date <= p.endDate);
    if (left.length) fail(`${left.length} draft document(s) are dated in ${p.code}. Post or void draft documents in this period first`);
    const before = (await s.all("periods")).filter((x) => x.status === "OPEN" && x.endDate < p.startDate).sort((x, y) => x.startDate.localeCompare(y.startDate))[0];
    if (before) fail(`Close ${before.code} first: periods close in order`, 409);
    await s.audit("PERIOD_CLOSED", p.id, { note: p.code });
    return s.set("periods", p.id, { status: "CLOSED", closedBy: at.by, closedAt: at.at });
  }
  if (action === "reopen") {
    if (!admin) fail("Administrator required", 403);
    if (p.status !== "CLOSED") fail(`${p.code} is not closed`, 409);
    const reason = text(b.reason, "Reason");
    if (await inYear(s, p)) fail("A completed fiscal year cannot be reopened through period maintenance. Reopen the financial year first", 409);
    await s.audit("PERIOD_REOPENED", p.id, { note: p.code, reason });
    return s.set("periods", p.id, { status: "OPEN", reopenReason: reason, reopenedBy: at.by, reopenedAt: at.at });
  }
  fail("Unknown period action", 404);
}
// several months picked on the calendar: opened or closed in date order, reopened latest first
export async function act(s, b, who) {
  const rows = [];
  for (const id of b.ids || []) rows.push(await s.get("periods", positive(id, "Period")));
  if (!rows.length) fail("Select at least one period on the calendar");
  rows.sort((x, y) => x.startDate.localeCompare(y.startDate) * (b.action === "reopen" ? -1 : 1));
  for (const p of rows) await setStatus(s, p.id, b.action, b, who);
  return { id: rows[0].id, count: rows.length };
}
export async function setArea(s, b) {
  const p = await s.get("periods", positive(b.id, "Period")), area = String(b.area || "");
  if (!AREAS[area]) fail("Choose the area to close");
  if (p.status !== "OPEN") fail(`${p.code} is not open`, 409);
  const set = new Set(p.closedAreas || []);
  if (b.closed) set.add(area); else { text(b.reason, "Reason"); set.delete(area); }
  await s.audit(b.closed ? "PERIOD_AREA_CLOSED" : "PERIOD_AREA_REOPENED", p.id, { note: `${p.code} ${AREAS[area]}`, reason: b.reason || "" });
  return s.set("periods", p.id, { closedAreas: [...set] });
}
// called for every journal
export async function postable(s, when) {
  date(when);
  const p = (await s.all("periods")).find((x) => x.startDate <= when && x.endDate >= when);
  if (!p) fail(`The posting date must be in an open fiscal period: no period covers ${when}`, 409);
  if (p.status !== "OPEN") fail(`The posting date must be in an open fiscal period: ${p.code} is ${p.status === "CLOSED" ? "closed" : "not open yet"}`, 409);
  return p;
}
export function areaOpen(period, module) {
  const a = AREA_OF[module];
  if (a && period.closedAreas?.includes(a)) fail(`${AREAS[a]} is closed for ${period.code}`, 409);
}
// The period after the last open one, opened a week before it starts. Used by the automation.
export async function openNext(s, today = localDay()) {
  const c = await companyOf(s), ahead = iso(new Date(Date.parse(today) + 7 * 864e5)), done = [];
  const all = (await s.all("periods")).sort((x, y) => x.startDate.localeCompare(y.startDate));
  if (!all.length) return { none: true, done };
  for (let at = nextDay(all.filter((p) => p.status !== "NOT_OPEN").at(-1)?.endDate || iso(new Date(Date.parse(all[0].startDate) - 864e5))); at <= ahead && done.length < 24; at = nextDay(slotOf(c, at).endDate)) {
    const m = slotOf(c, at);
    let p = slotPeriod(await s.all("periods"), m);
    if (!p) { await createYear(s, { fiscalYear: m.fiscalYear }); p = slotPeriod(await s.all("periods"), m); }
    if (p?.status === "NOT_OPEN") { await setStatus(s, p.id, "open"); done.push(m.code); }
  }
  return { done };
}
// Undo a year close so an auditor's adjustment can be posted, then close the year again.
export async function reopenYear(s, id, b) {
  const r = await s.get("yearCloses", id);
  if (!live(r)) fail("This year close is already reversed", 409);
  if ((await s.all("yearCloses")).some((x) => live(x) && x.from > r.to)) fail("Reopen the later financial year first", 409);
  const reason = text(b.reason, "Reason", 500), j = await d.journal(s, r.date, `Reopen year ${r.from} to ${r.to}: ${reason}`, d.mirror((await s.get("journals", r.journalId)).lines), "YEAR_CLOSE_REVERSAL", r.id);
  await s.set("journals", r.journalId, { reversalJournalId: j.id, reversalDate: r.date });
  await s.audit("FISCAL_YEAR_REOPENED", r.id, { reason });
  return s.set("yearCloses", r.id, { status: "REVERSED", reversalJournalId: j.id, reason });
}
