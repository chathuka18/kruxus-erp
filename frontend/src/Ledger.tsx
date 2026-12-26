// 2.4: GL batches by module. The posted-entries register, the GL entries of any
// source record, and the source link on a journal.
import { yearStart } from "./fiscal";
import { PeriodRange } from "./Fiscal";
import { Sel } from "./Lookup";
import React, { useEffect, useMemo, useState } from "react";
import { api, day, excel, money, pdf, Row } from "./client";

export const MODULE_NAMES: Record<string, string> = {
  AR: "Receivables", AP: "Payables", CA: "Cash management", FA: "Fixed assets", IN: "Inventory", MF: "Manufacturing",
  SV: "Service", PM: "Projects", TX: "Tax", GL: "General ledger", PS: "Point of sale",
};
const SOURCE_NAMES: Record<string, string> = {
  documents: "Document", settlements: "Receipt / payment", credits: "Credit / debit memo", advances: "Prepayment", applications: "Application",
  fulfillments: "Goods receipt / delivery", dispatches: "Goods issue", counts: "Stock adjustment", stockAdjustments: "Adjustment request", assets: "Fixed asset",
  faDepreciationRuns: "Depreciation run", productionBatches: "Production order", cashTransactions: "Cash transaction", fundTransfers: "Fund transfer",
  expenses: "Journal", jobs: "Job", jobIssues: "Material issue", jobAllocations: "Cost allocation", timesheets: "Timesheet", ious: "IOU", repairs: "Service job",
  arWriteOffs: "Write-off", ssclAccruals: "SSCL accrual", deferrals: "Deferral", yearCloses: "Year close", revaluations: "Revaluation", imports: "Import",
};
export const ModuleBadge = ({ m }: { m: string }) => <span className={"mod-badge mod-" + String(m || "GL").toLowerCase()} title={MODULE_NAMES[m] || m}>{m || "GL"}</span>;

const first = (d: string) => d.slice(0, 8) + "01";
const lastOf = (d: string) => { const x = new Date(d.slice(0, 7) + "-01T00:00:00Z"); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return x.toISOString().slice(0, 10); };
function presets(company: Row): [string, string, string][] {
  const t = day(), lm = new Date(first(t) + "T00:00:00Z"); lm.setUTCDate(0);
  const l = lm.toISOString().slice(0, 10), q = Math.floor((Number(t.slice(5, 7)) - 1) / 3) * 3 + 1;
  return [["This month", first(t), lastOf(t)], ["Last month", first(l), l], ["This quarter", `${t.slice(0, 4)}-${String(q).padStart(2, "0")}-01`, t], ["Year to date", yearStart(company), t]];
}

export function GlRegister({ company, data, onOpen, query }: { company: Row; data: Row; onOpen: (table: string, r: Row) => void; query: URLSearchParams }) {
  const t = day();
  const [from, setFrom] = useState(query.get("from") || first(t)), [to, setTo] = useState(query.get("to") || lastOf(t));
  const [mod, setMod] = useState(query.get("module") || ""), [account, setAccount] = useState(query.get("account") || ""), [q, setQ] = useState("");
  const [grouped, setGrouped] = useState(true), [rows, setRows] = useState<Row[] | null>(null), [err, setErr] = useState("");
  useEffect(() => {
    setRows(null); setErr("");
    const p = new URLSearchParams({ companyId: String(company.id), from, to, ...(mod ? { module: mod } : {}), ...(account ? { accountId: account } : {}) });
    api("/gl/register?" + p).then(setRows).catch((e) => setErr(e.message));
  }, [company.id, from, to, mod, account]);
  const shown = useMemo(() => (rows || []).filter((r) => !q || `${r.batchNumber} ${r.sourceNumber} ${r.accountCode} ${r.accountName} ${r.description}`.toLowerCase().includes(q.toLowerCase())), [rows, q]);
  const batches = useMemo(() => { const m = new Map<number, Row[]>(); for (const r of shown) m.set(r.journalId, [...(m.get(r.journalId) || []), r]); return [...m.entries()]; }, [shown]);
  const dr = shown.reduce((n, r) => n + r.debitMinor, 0), cr = shown.reduce((n, r) => n + r.creditMinor, 0);
  const mix = useMemo(() => { const m = new Map<string, number>(); for (const r of rows || []) m.set(r.module, (m.get(r.module) || 0) + r.debitMinor); return [...m.entries()].sort((a, b) => b[1] - a[1]); }, [rows]);
  const mixTotal = mix.reduce((n, [, v]) => n + v, 0);
  const cur = company.baseCurrency;
  const keys = ["batchNumber", "module", "date", "sourceNumber", "accountCode", "accountName", "description", "debitMinor", "creditMinor"];
  const src = (r: Row) => r.sourceId ? <button className="link-btn" onClick={() => onOpen(r.sourceTable || tableOf(r), { id: r.sourceId })}>{r.sourceNumber}</button> : <span className="muted">{r.sourceNumber || "—"}</span>;
  return (
    <div className="gl-register">
      <div className="page-head">
        <div><h2>GL transaction register</h2><p className="muted">Every posted entry for the period, by GL batch, with the document that produced it.</p></div>
        <div className="page-actions">
          <button className="btn secondary" disabled={!shown.length} onClick={() => excel(shown, keys, `GL register ${from} to ${to}`, company.name)}>Excel</button>
          <button className="btn secondary" disabled={!shown.length} onClick={() => pdf(shown, keys, `GL register ${from} to ${to}`, company.name)}>PDF</button>
        </div>
      </div>
      <div className="filter-bar card">
        <div className="seg-control" role="group" aria-label="Period">
          {presets(company).map(([l, a, b]) => <button key={l} className={from === a && to === b ? "on" : ""} onClick={() => { setFrom(a); setTo(b); }}>{l}</button>)}
        </div>
        <PeriodRange company={company} from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }} />
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label>Account<Sel kind="accounts" value={account} onChange={(e) => setAccount(e.target.value)}><option value="">All accounts</option>{(data.accounts || []).slice().sort((a: Row, b: Row) => String(a.code).localeCompare(String(b.code))).map((a: Row) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Sel></label>
        <label className="grow">Search<input type="search" placeholder="Batch, document, account or text" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <label className="switch-inline"><input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group by batch</label>
      </div>
      <div className="chip-row" role="group" aria-label="Module">
        <button className={"chip" + (mod ? "" : " active")} onClick={() => setMod("")}>All modules</button>
        {Object.keys(MODULE_NAMES).map((m) => <button key={m} className={"chip" + (mod === m ? " active" : "")} onClick={() => setMod(mod === m ? "" : m)}><ModuleBadge m={m} /> {MODULE_NAMES[m]}</button>)}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {!rows && !err && <p role="status" className="muted">Loading entries…</p>}
      {rows && (
        <>
          <div className="kpi-strip">
            <div><small>Batches</small><strong>{batches.length}</strong></div>
            <div><small>Lines</small><strong>{shown.length}</strong></div>
            <div><small>Debits</small><strong>{money(dr, cur)}</strong></div>
            <div><small>Credits</small><strong>{money(cr, cur)}</strong></div>
            <div><small>Check</small><strong className={dr === cr ? "ok" : "bad"}>{dr === cr ? "Balanced" : "Out by " + money(dr - cr, cur)}</strong></div>
            {mixTotal > 0 && !mod && <div className="mix"><small>Value by module</small><div className="mix-bar">{mix.map(([m, v]) => <span key={m} className={"mod-" + m.toLowerCase()} style={{ width: (v / mixTotal) * 100 + "%" }} title={`${m}: ${money(v, cur)}`} onClick={() => setMod(m)} />)}</div></div>}
          </div>
          <div className="table-scroll card flush">
            <table className="data-table gl-table">
              <thead><tr><th>Batch</th><th>Module</th><th>Date</th><th>Source document</th><th>Account</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
              {grouped ? batches.map(([jid, ls]) => (
                <tbody key={jid} className="batch-group">
                  <tr className="batch-head">
                    <td><button className="link-btn strong" onClick={() => onOpen("journals", { id: jid })}>{ls[0].batchNumber}</button>{ls[0].reversed && <span className="tag">reversed</span>}</td>
                    <td><ModuleBadge m={ls[0].module} /></td><td>{ls[0].date}</td><td>{src(ls[0])}</td>
                    <td colSpan={2} className="muted">{ls[0].memo}</td>
                    <td className="num">{money(ls.reduce((n, r) => n + r.debitMinor, 0), cur)}</td><td className="num">{money(ls.reduce((n, r) => n + r.creditMinor, 0), cur)}</td>
                  </tr>
                  {ls.map((r, i) => <tr key={i} className="batch-line"><td /><td /><td /><td /><td><span className="acct-code">{r.accountCode}</span> {r.accountName}</td><td>{r.description}</td><td className="num">{r.debitMinor ? money(r.debitMinor, cur) : ""}</td><td className="num">{r.creditMinor ? money(r.creditMinor, cur) : ""}</td></tr>)}
                </tbody>
              )) : (
                <tbody>{shown.map((r, i) => <tr key={i}><td><button className="link-btn" onClick={() => onOpen("journals", { id: r.journalId })}>{r.batchNumber}</button></td><td><ModuleBadge m={r.module} /></td><td>{r.date}</td><td>{src(r)}</td><td><span className="acct-code">{r.accountCode}</span> {r.accountName}</td><td>{r.description}</td><td className="num">{r.debitMinor ? money(r.debitMinor, cur) : ""}</td><td className="num">{r.creditMinor ? money(r.creditMinor, cur) : ""}</td></tr>)}</tbody>
              )}
              <tfoot><tr><td colSpan={6}>Total for {from} to {to}{mod ? ` · ${MODULE_NAMES[mod]}` : ""}</td><td className="num">{money(dr, cur)}</td><td className="num">{money(cr, cur)}</td></tr></tfoot>
            </table>
            {!shown.length && <p className="empty-state">No posted entries match these filters.</p>}
          </div>
        </>
      )}
    </div>
  );
}
const tableOf = (r: Row) => ({ "ar-invoices": "documents", "ap-bills": "documents", "ar-cash-sales": "documents", "ar-receipts": "settlements", "ap-payments": "settlements", "ar-credits": "credits", "ap-debits": "credits", grn: "fulfillments", journal: "expenses", bankTransactions: "expenses" } as Row)[r.sourceView] || r.sourceView;

// GL entries of a source record (the "GL entries" tab of any document).
export function SourceJournals({ table, id, company, onOpen, onCount }: { table: string; id: number; company: Row; onOpen: (t: string, r: Row) => void; onCount?: (n: number) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { api(`/gl/source-journals?companyId=${company.id}&table=${table}&id=${id}`).then((r) => { setRows(r); onCount?.(r.length); }).catch(() => { setRows([]); onCount?.(0); }); }, [table, id, company.id]);
  if (!rows) return <p className="muted" role="status">Loading GL entries…</p>;
  if (!rows.length) return <p className="empty-state">Nothing posted to the general ledger yet.</p>;
  const cur = company.baseCurrency;
  return (
    <div className="gl-batches">
      {rows.map((j) => (
        <section key={j.id} className="journal-block">
          <header>
            <ModuleBadge m={j.module} />
            <button className="link-btn strong" onClick={() => onOpen("journals", j)}>{j.batchNumber || `#${j.id}`}</button>
            <span>{j.entryDate}</span><span className="muted">{j.memo}</span>
            <strong className="push">{money(j.totalMinor, cur)}</strong>
          </header>
          <table className="data-table compact"><thead><tr><th>Account</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
            <tbody>{j.lines.map((l: Row, i: number) => <tr key={i}><td><span className="acct-code">{l.accountCode}</span> {l.accountName}</td><td>{l.description}</td><td className="num">{l.debitMinor ? money(l.debitMinor, cur) : ""}</td><td className="num">{l.creditMinor ? money(l.creditMinor, cur) : ""}</td></tr>)}</tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

// The top of a journal's own record: module, batch, the source document and reversals.
export function JournalSource({ id, company, onOpen }: { id: number; company: Row; onOpen: (t: string, r: Row) => void }) {
  const [j, setJ] = useState<Row | null>(null), [err, setErr] = useState("");
  useEffect(() => { api(`/gl/journals/${id}?companyId=${company.id}`).then(setJ).catch((e) => setErr(e.message)); }, [id, company.id]);
  if (err) return null;
  if (!j) return <p className="muted">Loading source…</p>;
  const cur = company.baseCurrency;
  const dr = j.lines.reduce((n: number, l: Row) => n + (l.debitMinor || 0), 0);
  return (
    <div className="journal-source card">
      <div className="js-row">
        <div><small>GL batch</small><strong>{j.batchNumber || `#${j.id}`}</strong></div>
        <div><small>Module</small><span><ModuleBadge m={j.module} /> {MODULE_NAMES[j.module] || j.module}</span></div>
        <div><small>Posting date</small><span>{j.entryDate}</span></div>
        <div><small>Source document</small>{j.source ? <button className="link-btn strong" onClick={() => onOpen(j.source.table, { id: j.source.id })}>{j.source.typeName || SOURCE_NAMES[j.source.table] || j.source.table} {j.source.number} ›</button> : <span className="muted">{String(j.sourceType || "").replace(/_/g, " ")}</span>}</div>
        {j.reversal && <div><small>Reversed by</small><button className="link-btn" onClick={() => onOpen("journals", { id: j.reversal.id })}>{j.reversal.batchNumber}</button></div>}
        {j.reverses && <div><small>Reverses</small><button className="link-btn" onClick={() => onOpen("journals", { id: j.reverses.id })}>{j.reverses.batchNumber}</button></div>}
      </div>
      <table className="data-table compact"><thead><tr><th>Account</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
        <tbody>{j.lines.map((l: Row, i: number) => <tr key={i}><td><span className="acct-code">{l.accountCode}</span> {l.accountName}</td><td>{l.description}</td><td className="num">{l.debitMinor ? money(l.debitMinor, cur) : ""}</td><td className="num">{l.creditMinor ? money(l.creditMinor, cur) : ""}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={2}>Total</td><td className="num">{money(dr, cur)}</td><td className="num">{money(dr, cur)}</td></tr></tfoot>
      </table>
    </div>
  );
}
