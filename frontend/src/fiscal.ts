// The company's financial calendar: the month it starts in and the name of each period
// (April 2026 = 01-2026). The same rules as server/fiscal.js.
import { day, Row } from "./client";
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const two = (n: number) => String(n).padStart(2, "0");
const start = (c?: Row | null) => Number(c?.fiscalYearStart) || 1;
const byEnd = (c?: Row | null) => c?.fiscalYearName === "END" && start(c) > 1;
export type Month = { fiscalYear: number; number: number; code: string; name: string; from: string; to: string; month: string };
export function yearOf(c: Row | null | undefined, when: string) {
  const y = Number(when.slice(0, 4)), m = Number(when.slice(5, 7));
  return (m >= start(c) ? y : y - 1) + (byEnd(c) ? 1 : 0);
}
export function monthsOf(c: Row | null | undefined, fy: number): Month[] {
  const f = start(c), first = fy - (byEnd(c) ? 1 : 0);
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((f - 1 + i) % 12) + 1, y = first + (f + i > 12 ? 1 : 0);
    return { fiscalYear: fy, number: i + 1, code: `${two(i + 1)}-${fy}`, name: `${MONTHS[m - 1]} ${y}`, from: `${y}-${two(m)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), month: `${y}-${two(m)}` };
  });
}
export const monthOf = (c: Row | null | undefined, when: string) => monthsOf(c, yearOf(c, when)).find((m) => m.from <= when && m.to >= when)!;
export const yearRange = (c: Row | null | undefined, fy: number) => { const m = monthsOf(c, fy); return { from: m[0].from, to: m[11].to }; };
export const yearStart = (c: Row | null | undefined, when = day()) => yearRange(c, yearOf(c, when)).from;
export const yearName = (c: Row | null | undefined, fy: number) => { const r = yearRange(c, fy), a = r.from.slice(0, 4), b = r.to.slice(0, 4); return a === b ? String(fy) : `${fy} (${MONTHS[start(c) - 1].slice(0, 3)} ${a} – ${MONTHS[Number(r.to.slice(5, 7)) - 1].slice(0, 3)} ${b})`; };
let current: Row | null = null; // the company that is open, for date shortcuts far from any screen
export const setFiscalCompany = (c: Row | null) => { current = c; };
export const fiscalCompany = () => current;
