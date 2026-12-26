// Audit: control checks, the schedules behind every balance, samples and the full history.
// One button puts all of it in a single workbook.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, day, Row } from "./client";
import { exportExcel, ExportSheet } from "./exporters";
import { money as plain } from "./format";
import { yearOf, yearRange } from "./fiscal";
import { PeriodRange } from "./Fiscal";
import { Sel } from "./Lookup";
type Open = (table: string, id: number) => void;
const query = (company: Row, p: Row) => new URLSearchParams(Object.entries({ companyId: company.id, ...p }).filter(([, v]) => v !== "" && v != null).map(([k, v]) => [k, String(v)])).toString();
const FORMAT: Record<string, ExportSheet["columns"][0]["format"]> = { money: "money", number: "number", date: "date" };
const NO_RECORD = new Set(["", "accounts:", "users"]);
const toSheet = (s: Row, currency: string): ExportSheet => ({ name: s.title, title: s.title, subtitle: `${s.from} to ${s.to} · ${currency}`, columns: s.columns.map((c: Row) => ({ key: c.key, label: c.label, format: FORMAT[c.type] })), rows: s.rows, totals: s.totals ? { [s.columns[0].key]: "Total", ...s.totals } : null });
const file = (company: Row, t: string) => `${company.name} ${t}`.replace(/[^\p{L}\p{N} ._-]+/gu, "");

export function ScheduleTable({ s, onOpen }: { s: Row; onOpen: Open }) {
  const [q, setQ] = useState(""), [sort, setSort] = useState<[string, number] | null>(null), [max, setMax] = useState(200);
  useEffect(() => { setQ(""); setSort(null); setMax(200); }, [s]);
  const rows = useMemo(() => {
    const t = q.toLowerCase(), r = (s.rows as Row[]).filter((x) => !t || s.columns.some((c: Row) => String(x[c.key] ?? "").toLowerCase().includes(t)));
    return sort ? r.slice().sort((a, b) => { const x = a[sort[0]] ?? "", y = b[sort[0]] ?? ""; return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort[1]; }) : r;
  }, [s, q, sort]);
  const num = (c: Row) => c.type === "money" || c.type === "number";
  const link = s.columns.find((c: Row) => ["batch", "number", "code", "certificate"].includes(c.key))?.key;
  return (
    <>
      <div className="schedule-tools"><input type="search" aria-label="Search this list" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} /><span className="muted">{rows.length} row(s)</span></div>
      <div className="table-scroll"><table className="data-table compact"><thead><tr>{s.columns.map((c: Row) => <th key={c.key} className={num(c) ? "num" : ""}><button className="sort-button" onClick={() => setSort(sort?.[0] === c.key ? [c.key, -sort![1]] : [c.key, 1])}>{c.label}{sort?.[0] === c.key ? (sort![1] > 0 ? " ↑" : " ↓") : ""}</button></th>)}</tr></thead>
        <tbody>{rows.slice(0, max).map((r, i) => <tr key={i}>{s.columns.map((c: Row) => <td key={c.key} className={num(c) ? "num" : c.key === "detail" || c.key === "why" || c.key === "memo" || c.key === "missing" || c.key === "decisions" ? "wrap" : ""}>{c.key === link && r.id && r.table && !NO_RECORD.has(r.table) ? <button className="link-btn" onClick={() => onOpen(r.table, r.id)}>{r[c.key]}</button> : c.type === "money" ? (r[c.key] == null ? "" : plain(r[c.key], { brackets: true })) : c.type === "number" ? (r[c.key] == null || r[c.key] === "" ? "" : Number(r[c.key]).toLocaleString("en-US", { maximumFractionDigits: 4 })) : r[c.key] ?? ""}</td>)}</tr>)}
          {!rows.length && <tr><td colSpan={s.columns.length} className="muted">Nothing in this period.</td></tr>}</tbody>
        {s.totals && !q && <tfoot><tr>{s.columns.map((c: Row, i: number) => <td key={c.key} className={num(c) ? "num" : ""}>{i === 0 ? "Total" : s.totals[c.key] != null ? plain(s.totals[c.key], { brackets: true }) : ""}</td>)}</tr></tfoot>}
      </table></div>
      {rows.length > max && <button className="btn secondary" onClick={() => setMax(max + 1000)}>Show more</button>}
    </>
  );
}
export function AuditFile({ company, onOpen }: { company: Row; onOpen: Open }) {
  const year = yearRange(company, yearOf(company, day()));
  const [from, setFrom] = useState(year.from), [to, setTo] = useState(year.to), [tab, setTab] = useState("checks"), [r, setR] = useState<Row | null>(null), [err, setErr] = useState(""), [key, setKey] = useState(""), [s, setS] = useState<Row | null>(null), [busy, setBusy] = useState(""), stop = useRef(false);
  useEffect(() => { setR(null); setErr(""); let live = true; api("/audit/checks?" + query(company, { from, to })).then((x) => live && setR(x)).catch((e) => live && setErr(e.message)); return () => { live = false; }; }, [company.id, from, to]);
  useEffect(() => { if (!key) return; setS(null); setErr(""); let live = true; api(`/audit/schedule/${key}?` + query(company, { from, to })).then((x) => live && setS(x)).catch((e) => live && setErr(e.message)); return () => { live = false; }; }, [company.id, from, to, key]);
  const show = (k: string) => { setKey(k); setTab("schedules"); };
  const groups = useMemo(() => { const m = new Map<string, Row[]>(); for (const x of r?.schedules || []) m.set(x.group, [...(m.get(x.group) || []), x]); return [...m.entries()]; }, [r]);
  const bad = (r?.checks || []).filter((c: Row) => c.status === "ATTENTION").length, look = (r?.checks || []).filter((c: Row) => c.status === "REVIEW").length;
  async function all() {
    setErr(""); stop.current = false;
    try {
      const list: Row[] = [];
      for (const [i, x] of r!.schedules.entries()) { if (stop.current) return setBusy(""); setBusy(`${i + 1} of ${r!.schedules.length}: ${x.title}`); list.push(await api(`/audit/schedule/${x.key}?` + query(company, { from, to }))); }
      setBusy("Writing the workbook");
      const words: Row = { OK: "Agrees", ATTENTION: "Difference", REVIEW: "To review" };
      const checks: ExportSheet = { name: "Checks", title: "Control checks", subtitle: `${from} to ${to} · ${r!.currency}`, columns: [{ key: "group", label: "Area" }, { key: "title", label: "Check" }, { key: "result", label: "Result" }, { key: "detail", label: "Detail" }, { key: "valueMinor", label: "Difference", format: "money" }], rows: r!.checks.map((c: Row) => ({ ...c, result: words[c.status] })) };
      const index: ExportSheet = { name: "Contents", title: "Audit file", subtitle: `${from} to ${to}`, columns: [{ key: "no", label: "No.", format: "int" }, { key: "group", label: "Area" }, { key: "title", label: "Sheet" }, { key: "rows", label: "Rows", format: "int" }], rows: [{ no: 1, group: "Checks", title: "Checks", rows: r!.checks.length }, ...list.map((x, i) => ({ no: i + 2, group: x.group, title: x.title, rows: x.rows.length }))] };
      await exportExcel([index, checks, ...list.map((x) => toSheet(x, r!.currency))], { companyName: company.name, companyDetail: [company.address, company.taxNumber].filter(Boolean).join(" · ") }, file(company, `audit file ${from} to ${to}`));
    } catch (e: any) { setErr(e.message); }
    setBusy("");
  }
  return (
    <div className="audit">
      <div className="card filter-bar">
        <PeriodRange company={company} from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }} />
        <label>From<input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <span style={{ flex: 1 }} />
        {busy ? <span className="audit-busy" role="status">{busy} <button className="btn secondary" onClick={() => { stop.current = true; }}>Stop</button></span> : <button className="btn" disabled={!r} onClick={all}>Export audit file</button>}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="record-tabs" role="tablist">{[["checks", "Checks"], ["schedules", "Schedules"], ["samples", "Samples"]].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "checks" && (!r ? !err && <p className="muted">Checking…</p> : <>
        <div className="check-summary"><div className={bad ? "bad" : "good"}><strong>{bad}</strong><span>difference(s)</span></div><div><strong>{look}</strong><span>to review</span></div><div><strong>{r.checks.length - bad - look}</strong><span>agreed</span></div></div>
        <table className="data-table record-lines check-table"><thead><tr><th>Area</th><th>Check</th><th>Result</th><th>Detail</th><th /></tr></thead><tbody>
          {r.checks.map((c: Row, i: number) => <tr key={i}><td>{i && r.checks[i - 1].group === c.group ? "" : <strong>{c.group}</strong>}</td><td>{c.title}</td><td><span className={"check-mark c-" + c.status.toLowerCase()}>{c.status === "OK" ? "✓ Agrees" : c.status === "REVIEW" ? "● To review" : "! Difference"}</span></td><td className="wrap">{c.detail}</td><td>{c.schedule && r.schedules.some((x: Row) => x.key === c.schedule) && <button className="link-btn" onClick={() => show(c.schedule)}>Open</button>}</td></tr>)}
        </tbody></table></>)}
      {tab === "schedules" && <div className="schedules">
        <nav aria-label="Schedules">{groups.map(([g, list]) => <div key={g}><h4>{g}</h4>{list.map((x) => <button key={x.key} className={key === x.key ? "on" : ""} aria-current={key === x.key} onClick={() => setKey(x.key)}>{x.title}</button>)}</div>)}</nav>
        <section>{!key ? <p className="muted">Choose a schedule.</p> : !s ? !err && <p className="muted">Loading…</p> : <>
          <div className="access-head"><h3>{s.title}</h3><span style={{ flex: 1 }} /><button className="btn secondary" disabled={!s.rows.length} onClick={() => exportExcel([toSheet(s, company.baseCurrency)], { companyName: company.name }, file(company, `${s.title} ${from} to ${to}`))}>Excel</button></div>
          {s.note && <p className="muted">{s.note.count} journals, debits {plain(s.note.debitMinor)}, credits {plain(s.note.creditMinor)}</p>}
          <ScheduleTable s={s} onOpen={onOpen} /></>}</section>
      </div>}
      {tab === "samples" && <Samples company={company} from={from} to={to} onOpen={onOpen} />}
    </div>
  );
}
function Samples({ company, from, to, onOpen }: { company: Row; from: string; to: string; onOpen: Open }) {
  const [f, setF] = useState<Row>({ population: "journals", method: "RANDOM", size: 25, min: "", seed: Number(day().replace(/-/g, "")) }), [s, setS] = useState<Row | null>(null), [err, setErr] = useState("");
  const put = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const run = async () => { setErr(""); setS(null); try { setS(await api("/audit/sample?" + query(company, { from, to, population: f.population, method: f.method, size: f.size, seed: f.seed, minMinor: f.min ? Math.round(Number(f.min) * 100) : "" }))); } catch (e: any) { setErr(e.message); } };
  return (
    <>
      <div className="filter-bar card">
        <label>From<select value={f.population} aria-label="Population" onChange={put("population")}>{[["journals", "Journals"], ["manual-journals", "Manual journals"], ["sales", "Sales invoices"], ["receipts", "Customer receipts"], ["purchases", "Supplier bills"], ["payments", "Supplier payments"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Method<select value={f.method} onChange={put("method")}><option value="RANDOM">Random</option><option value="VALUE">By value (monetary unit)</option><option value="HIGHEST">Highest amounts</option></select></label>
        <label>Items<input type="number" min="1" max="500" value={f.size} onChange={put("size")} /></label>
        <label>From amount<input type="number" min="0" step="0.01" value={f.min} onChange={put("min")} /></label>
        {f.method !== "HIGHEST" && <label>Seed<input type="number" min="1" value={f.seed} onChange={put("seed")} /></label>}
        <button className="btn" onClick={run}>Select</button>
        {s && s.rows.length > 0 && <button className="btn secondary" onClick={() => exportExcel([{ ...toSheet(s, company.baseCurrency), summary: [{ label: "Population", value: `${s.population.count} items, ${plain(s.population.valueMinor)}` }, { label: "Selected", value: `${s.picked.count} items, ${plain(s.picked.valueMinor)}` }, { label: "Method", value: `${s.method}${s.method === "HIGHEST" ? "" : `, seed ${s.seed}`}` }] }], { companyName: company.name }, file(company, `${s.title} ${from} to ${to}`))}>Excel</button>}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {s && <><p>{s.picked.count} of {s.population.count} items, {plain(s.picked.valueMinor)} of {plain(s.population.valueMinor)}{s.population.valueMinor ? ` (${Math.round((s.picked.valueMinor / s.population.valueMinor) * 100)}%)` : ""}</p><ScheduleTable s={s} onOpen={onOpen} /></>}
    </>
  );
}
export function AuditTrail({ company, onOpen }: { company: Row; onOpen: Open }) {
  const t = day(), [f, setF] = useState<Row>({ from: t.slice(0, 8) + "01", to: t, userId: "", type: "", table: "", q: "" }), [r, setR] = useState<Row | null>(null), [err, setErr] = useState(""), [n, setN] = useState(200), [text, setText] = useState("");
  useEffect(() => { let live = true; setErr(""); api("/audit/trail?" + query(company, { ...f, limit: n })).then((x) => live && setR(x)).catch((e) => live && setErr(e.message)); return () => { live = false; }; }, [company.id, f, n]);
  useEffect(() => { const x = setTimeout(() => text !== f.q && setF({ ...f, q: text }), 350); return () => clearTimeout(x); }, [text]);
  const put = (p: Row) => { setN(200); setF({ ...f, ...p }); };
  const cols = [{ key: "at", label: "When" }, { key: "user", label: "User" }, { key: "action", label: "Action" }, { key: "area", label: "Record type" }, { key: "record", label: "Record" }, { key: "detail", label: "Detail" }];
  return (
    <div className="audit">
      <div className="card filter-bar">
        <PeriodRange company={company} from={f.from} to={f.to} onChange={(from, to) => put({ from, to })} />
        <label>From<input type="date" value={f.from} onChange={(e) => e.target.value && put({ from: e.target.value })} /></label>
        <label>To<input type="date" value={f.to} onChange={(e) => e.target.value && put({ to: e.target.value })} /></label>
        <label>User<Sel aria-label="User" value={f.userId} onChange={(e) => put({ userId: e.target.value })}><option value="">Everyone</option>{(r?.users || []).map((u: Row) => <option key={u.id} value={u.id}>{u.name}</option>)}</Sel></label>
        <label>Record type<Sel aria-label="Record type" value={f.table} onChange={(e) => put({ table: e.target.value })}><option value="">All</option>{(r?.areas || []).map((a: Row) => <option key={a.key} value={a.key}>{a.name}</option>)}</Sel></label>
        <label className="grow">Search<input type="search" placeholder="Number, name or change" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <button className="btn secondary" disabled={!r?.total} onClick={async () => { try { const list: Row[] = []; for (;;) { const x = await api("/audit/trail?" + query(company, { ...f, limit: 20000, offset: list.length })); list.push(...x.rows); if (!x.rows.length || list.length >= x.total) break; } await exportExcel([{ name: "History", title: "Audit trail", subtitle: `${f.from} to ${f.to}`, columns: cols, rows: list }], { companyName: company.name }, file(company, `audit trail ${f.from} to ${f.to}`)); } catch (e: any) { setErr(e.message); } }}>Excel</button>
      </div>
      <div className="chip-row" role="group" aria-label="Type"><button className={"chip" + (f.type ? "" : " active")} onClick={() => put({ type: "" })}>All</button>{(r?.types || []).map((x: string) => <button key={x} className={"chip" + (f.type === x ? " active" : "")} onClick={() => put({ type: f.type === x ? "" : x })}>{x}</button>)}</div>
      {err && <p className="error" role="alert">{err}</p>}
      {!r ? !err && <p className="muted">Loading…</p> : <><p className="muted">{r.total} entries</p><History rows={r.rows} onOpen={onOpen} />{r.total > r.rows.length && <button className="btn secondary" onClick={() => setN(n + 500)}>Show more</button>}</>}
    </div>
  );
}
export function History({ rows, onOpen, bare }: { rows: Row[]; onOpen?: Open; bare?: boolean }) {
  return (
    <div className="table-scroll"><table className="data-table record-lines history"><thead><tr><th>When</th><th>User</th><th>Action</th>{!bare && <th>Record</th>}<th>Detail</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td>{r.at}</td><td>{r.user}</td><td>{r.action}</td>{!bare && <td><small className="muted">{r.area}</small> {r.entityId && r.table && onOpen && !["users", "companies", "controlSettings", "sequences", "roles"].includes(r.table) ? <button className="link-btn" onClick={() => onOpen(r.table, r.entityId)}>{r.record}</button> : r.record}</td>}<td className="wrap">{r.detail}</td></tr>)}
        {!rows.length && <tr><td colSpan={5} className="muted">Nothing recorded.</td></tr>}</tbody></table></div>
  );
}
export function RecordHistory({ kind, id, company }: { kind: string; id: number; company: Row }) {
  const [rows, setRows] = useState<Row[] | null>(null), [err, setErr] = useState("");
  useEffect(() => { setRows(null); setErr(""); api(`/audit/record?companyId=${company.id}&table=${kind}&id=${id}`).then((r) => setRows(r.rows)).catch((e) => setErr(e.message)); }, [kind, id, company.id]);
  return err ? <p className="error" role="alert">{err}</p> : rows ? <History rows={rows} bare /> : <p className="muted">Loading…</p>;
}
