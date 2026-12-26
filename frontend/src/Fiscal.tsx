// The fiscal calendar: choose the first month of the financial year, then open, close and
// reopen periods by selecting months. PeriodRange and PeriodMonth put the same periods on other screens.
import React, { useEffect, useMemo, useState } from "react";
import { api, day, Row } from "./client";
import { ask } from "./ask";
import { MONTHS, monthOf, monthsOf, yearName, yearOf, yearRange } from "./fiscal";
type Perform = (path: string, b: Row, method?: string) => Promise<any>;
const STATUS: Record<string, string> = { OPEN: "Open", CLOSED: "Closed", NOT_OPEN: "Not opened", NONE: "Not created" };
const stamp = (v?: string) => (v ? new Date(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");

export function FiscalCalendar({ company, data, perform, canManage, isAdmin, onCompany, onJournal }: { company: Row; data: Row; perform: Perform; canManage: boolean; isAdmin: boolean; onCompany: () => Promise<any>; onJournal: (id: number) => void }) {
  const [cal, setCal] = useState<Row | null>(null), [fy, setFy] = useState(yearOf(company, day())), [picked, setPicked] = useState<string[]>([]), [err, setErr] = useState(""), [setup, setSetup] = useState<Row | null>(null);
  const load = () => api("/fiscal/calendar?companyId=" + company.id).then((c) => { setCal(c); setErr(""); return c; }).catch((e) => setErr(e.message));
  useEffect(() => { load(); setPicked([]); }, [company.id, company.fiscalYearStart, company.fiscalYearName]);
  if (!cal) return err ? <p className="error" role="alert">{err}</p> : <p className="muted">Loading…</p>;
  const editing = setup || (!cal.chosen && !cal.years.some((y: Row) => y.created) ? { fiscalYearStart: cal.startMonth, fiscalYearName: cal.named } : null);
  const year = cal.years.find((y: Row) => y.fiscalYear === fy) || { fiscalYear: fy, ...yearRange(company, fy), created: false, closed: null, canClose: false, periods: monthsOf(company, fy).map((m) => ({ ...m, startDate: m.from, endDate: m.to, status: "NONE", closedAreas: [], entries: 0, drafts: 0 })) };
  const go = async (path: string, b: Row) => { try { await perform(path, b); setPicked([]); await load(); return true; } catch (e: any) { setErr(e.message); return false; } };
  const sel = year.periods.filter((p: Row) => picked.includes(p.code)) as Row[], ids = (s: string) => sel.filter((p) => p.status === s && p.id && !p.wide).map((p) => p.id);
  const pick = (code: string, many: boolean) => {
    if (many && picked.length) { const c = year.periods.map((p: Row) => p.code), a = c.indexOf(picked[0]), b = c.indexOf(code); return setPicked(c.slice(Math.min(a, b), Math.max(a, b) + 1)); }
    setPicked(picked.includes(code) ? picked.filter((x) => x !== code) : [...picked, code]);
  };
  const userName = (id: number) => (data.users || []).find((u: Row) => u.id === id)?.fullName || "";
  const one = sel.length === 1 ? sel[0] : null;
  async function create() {
    const list = year.periods as Row[], now = list.find((p) => p.startDate <= cal!.today && p.endDate >= cal!.today), opt = [{ value: 0, label: "None yet" }, ...list.map((p) => ({ value: p.number, label: `${p.code} · ${p.name}` }))];
    const r = await ask({ title: `Create financial year ${fy}`, text: `${year.from} to ${year.to}, twelve periods.`, ok: "Create", fields: [{ key: "openFrom", label: "Open from", type: "select", options: opt, value: String(now?.number || 0) }, { key: "openTo", label: "Open to", type: "select", options: opt, value: String(now?.number || 0) }] });
    if (r) go("/fiscal/years", { fiscalYear: fy, openFrom: Number(r.openFrom) || undefined, openTo: Number(r.openTo) || undefined });
  }
  async function reopen() { const r = await ask({ title: `Reopen ${ids("CLOSED").length} period(s)`, fields: [{ key: "reason", label: "Reason", required: true }], ok: "Reopen" }); if (r) go("/fiscal/periods", { ids: ids("CLOSED"), action: "reopen", reason: r.reason }); }
  async function area(p: Row, k: string, name: string) {
    const on = p.closedAreas.includes(k);
    if (!on) return go("/fiscal/areas", { id: p.id, area: k, closed: true });
    const r = await ask({ title: `Reopen ${name} for ${p.code}`, fields: [{ key: "reason", label: "Reason", required: true }], ok: "Reopen" });
    if (r) go("/fiscal/areas", { id: p.id, area: k, closed: false, reason: r.reason });
  }
  async function closeYear() { const r = await ask({ title: `Close financial year ${yearName(company, fy)}`, text: "Income and expenses move to retained earnings on the first day of the next year. Its first period must be open.", ok: "Close year" }); if (r) go("/data/yearCloses", { fiscalYear: fy }); }
  async function reopenYear() { const r = await ask({ title: `Reopen financial year ${yearName(company, fy)}`, text: "The closing journal is reversed. Close the year again after the adjustments.", fields: [{ key: "reason", label: "Reason", required: true }], ok: "Reopen year" }); if (r) go(`/actions/yearCloses/${year.closed.id}/reopen`, { reason: r.reason }); }
  if (editing) {
    const c = { ...company, ...editing }, first = monthsOf(c, yearOf(c, day()));
    const put = (p: Row) => setSetup({ ...editing, ...p });
    return (
      <div className="card fiscal-setup">
        <h2>Financial year</h2>
        <p className="field-label">First month</p>
        <div className="month-grid" role="radiogroup" aria-label="First month of the financial year">{MONTHS.map((m, i) => <button type="button" role="radio" aria-checked={Number(editing.fiscalYearStart) === i + 1} key={m} className={"month" + (Number(editing.fiscalYearStart) === i + 1 ? " on" : "")} onClick={() => put({ fiscalYearStart: i + 1 })}>{m}</button>)}</div>
        {Number(editing.fiscalYearStart) > 1 && <><p className="field-label">Year number</p><div className="seg-control" role="group" aria-label="Year number">{[["START", "Year it starts in"], ["END", "Year it ends in"]].map(([k, l]) => <button type="button" key={k} className={editing.fiscalYearName === k ? "on" : ""} aria-pressed={editing.fiscalYearName === k} onClick={() => put({ fiscalYearName: k })}>{l}</button>)}</div></>}
        <p className="fiscal-preview"><strong>{first[0].code}</strong> is {first[0].name}, <strong>{first[11].code}</strong> is {first[11].name}</p>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="toolbar-row"><button className="btn" onClick={async () => { if (await go("/fiscal/settings", editing)) { setSetup(null); setFy(yearOf(c, day())); await onCompany(); load(); } }}>Save</button>{setup && cal.chosen && <button className="btn secondary" onClick={() => { setSetup(null); setErr(""); }}>Cancel</button>}</div>
      </div>
    );
  }
  return (
    <div className="fiscal">
      <div className="fiscal-head">
        <button className="btn secondary" aria-label="Previous year" onClick={() => { setFy(fy - 1); setPicked([]); }}>‹</button>
        <h2>{yearName(company, fy)}</h2>
        <button className="btn secondary" aria-label="Next year" onClick={() => { setFy(fy + 1); setPicked([]); }}>›</button>
        {year.closed && <span className="status-badge s-closed">Year closed</span>}
        <span style={{ flex: 1 }} />
        {canManage && !year.created && !year.closed && <button className="btn" onClick={create}>Create {fy}</button>}
        {isAdmin && year.canClose && <button className="btn" onClick={closeYear}>Close year</button>}
        {year.closed && <button className="btn secondary" onClick={() => onJournal(year.closed.journalId)}>Closing journal</button>}
        {isAdmin && year.closed && <button className="btn secondary" onClick={reopenYear}>Reopen year</button>}
        {isAdmin && !cal.fixed && <button className="btn secondary" onClick={() => setSetup({ fiscalYearStart: cal.startMonth, fiscalYearName: cal.named })}>Financial year settings</button>}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="period-grid" role="group" aria-label={`Periods of ${fy}`}>
        {year.periods.map((p: Row) => {
          const now = p.startDate <= cal.today && p.endDate >= cal.today;
          return (
            <button type="button" key={p.code} className={`period p-${p.status.toLowerCase()}${picked.includes(p.code) ? " on" : ""}${now ? " now" : ""}`} aria-pressed={picked.includes(p.code)} disabled={p.status === "NONE"} onClick={(e) => pick(p.code, e.shiftKey)}>
              <span className="period-code">{p.code}</span><span className="period-name">{p.name}</span>
              <span className="period-state">{STATUS[p.status]}{p.closedAreas.length > 0 && p.status === "OPEN" ? ` · ${p.closedAreas.length} area(s) closed` : ""}</span>
              <small>{p.entries ? `${p.entries} entries` : ""}{p.drafts ? `${p.entries ? " · " : ""}${p.drafts} drafts` : ""}</small>
            </button>
          );
        })}
      </div>
      {canManage && sel.length > 0 && (
        <div className="period-bar">
          <strong>{sel.length === 1 ? `${sel[0].code} · ${sel[0].name}` : `${sel.length} periods`}</strong><span style={{ flex: 1 }} />
          {ids("NOT_OPEN").length > 0 && <button className="btn" onClick={() => go("/fiscal/periods", { ids: ids("NOT_OPEN"), action: "open" })}>Open</button>}
          {ids("OPEN").length > 0 && <button className="btn" onClick={() => go("/fiscal/periods", { ids: ids("OPEN"), action: "close" })}>Close</button>}
          {isAdmin && ids("CLOSED").length > 0 && !year.closed && <button className="btn secondary" onClick={reopen}>Reopen</button>}
          <button className="btn secondary" onClick={() => setPicked([])}>Clear</button>
        </div>
      )}
      {one && one.id && (
        <div className="card period-detail">
          <dl className="detail-grid"><dt>From</dt><dd>{one.startDate}</dd><dt>To</dt><dd>{one.endDate}</dd>{one.closedAt && one.status === "CLOSED" && <><dt>Closed</dt><dd>{stamp(one.closedAt)} {userName(one.closedBy)}</dd></>}{one.reopenReason && <><dt>Reopened</dt><dd>{one.reopenReason}</dd></>}</dl>
          {one.status === "OPEN" && <div className="area-row">{Object.entries(cal.areas).map(([k, l]) => { const on = !one.closedAreas.includes(k); return <label key={k} className="area"><span className="switch"><input type="checkbox" disabled={!canManage} aria-label={`${l} open`} checked={on} onChange={() => area(one, k, String(l))} /><i /></span>{String(l)} {on ? "open" : "closed"}</label>; })}</div>}
          <a className="link-btn" href={`#gl-register?from=${one.startDate}&to=${one.endDate}`}>Entries of this period</a>
        </div>
      )}
      {cal.other.length > 0 && <div className="card"><h3>Other periods</h3><table className="data-table compact"><thead><tr><th>Period</th><th>From</th><th>To</th><th>Status</th></tr></thead><tbody>{cal.other.map((p: Row) => <tr key={p.id}><td>{p.code} {p.name}</td><td>{p.startDate}</td><td>{p.endDate}</td><td>{STATUS[p.status]}</td></tr>)}</tbody></table></div>}
    </div>
  );
}
const yearsFor = (company: Row, back: number, ahead: number) => { const y = yearOf(company, day()); return Array.from({ length: back + ahead + 1 }, (_, i) => y + ahead - i); };
// a financial year, or one of its periods, as a date range
export function PeriodRange({ company, from, to, onChange, label = "Period" }: { company: Row; from: string; to: string; onChange: (from: string, to: string) => void; label?: string }) {
  const years = useMemo(() => yearsFor(company, 4, 1), [company]), value = useMemo(() => {
    for (const y of years) { const r = yearRange(company, y); if (r.from === from && r.to === to) return "Y" + y; const m = monthsOf(company, y).find((x) => x.from === from && x.to === to); if (m) return m.code; }
    return "";
  }, [from, to, years]);
  return (
    <label>{label}<select aria-label={label} value={value} onChange={(e) => { const v = e.target.value; if (!v) return; const r = v[0] === "Y" ? yearRange(company, Number(v.slice(1))) : years.flatMap((y) => monthsOf(company, y)).find((m) => m.code === v)!; onChange(r.from, r.to); }}>
      <option value="">Other dates</option>
      {years.map((y) => <optgroup key={y} label={yearName(company, y)}><option value={"Y" + y}>Full year {y}</option>{monthsOf(company, y).map((m) => <option key={m.code} value={m.code}>{m.code} · {m.name}</option>)}</optgroup>)}
    </select></label>
  );
}
// one period, given and returned as its calendar month (2026-04)
export function PeriodMonth({ company, value, onChange, label = "Period", ...p }: { company: Row; value: string; onChange: (month: string) => void; label?: string; optional?: boolean; required?: boolean; bare?: boolean }) {
  const years = useMemo(() => { const y = yearsFor(company, 4, 2); if (value) { const v = yearOf(company, value + "-15"); if (!y.includes(v)) y.push(v); } return y; }, [company, value]);
  const box = <select aria-label={label} required={p.required} value={value} onChange={(e) => onChange(e.target.value)}>{(p.optional || !value) && <option value="">{p.optional ? "All periods" : "Choose…"}</option>}{years.map((y) => <optgroup key={y} label={yearName(company, y)}>{monthsOf(company, y).map((m) => <option key={m.code} value={m.month}>{m.code} · {m.name}</option>)}</optgroup>)}</select>;
  return p.bare ? box : <label>{label}{box}</label>;
}
export const periodCode = (company: Row, when?: string) => (when ? monthOf(company, when).code : "");
