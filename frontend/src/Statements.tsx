// Financial statements in standard formats: P&L by function, classified balance sheet
// and trial balance. Live from the ledger, with comparatives, sub-account roll-up,
// drill-down to the general ledger and Excel / PDF / print output.
import { yearOf, yearRange } from "./fiscal";
import { PeriodRange } from "./Fiscal";
import React, { useEffect, useState } from "react";
import { api, day, Row } from "./client";
import { exportExcel, exportPdf, ExportRowStyle } from "./exporters";

const fmtAmt = (n: number) => {
  if (!n) return "–";
  const v = Math.abs(n) / 100;
  const s = v.toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `(${s})` : s;
};
const presets = (today: string, company: Row) => {
  const y = today.slice(0, 4), m = today.slice(0, 7);
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const qs = `${y}-${String(q * 3 + 1).padStart(2, "0")}-01`;
  const end = (s: string) => { const d = new Date(s + "T00:00:00Z"); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10); };
  const lm = new Date(m + "-01T00:00:00Z"); lm.setUTCMonth(lm.getUTCMonth() - 1);
  const lms = lm.toISOString().slice(0, 10);
  const fy = yearOf(company, today), now = yearRange(company, fy), last = yearRange(company, fy - 1);
  return {
    "This month": [m + "-01", today], "Last month": [lms, end(lms)], "This quarter": [qs, today],
    "Financial year to date": [now.from, today], "Financial year": [now.from, now.to], "Last financial year": [last.from, last.to],
  } as Record<string, [string, string]>;
};
type Line = { id: any; code: string; name: string; level: number; values: number[]; own?: number[]; children: Line[]; computed?: boolean };

export function Statements({ company, initial }: { company: Row; initial?: string }) {
  const [kind, setKind] = useState(initial || "profit-loss");
  const t = day(), ps = presets(t, company);
  const [from, setFrom] = useState(ps["Financial year to date"][0]), [to, setTo] = useState(t);
  const [compare, setCompare] = useState("none"), [showZero, setShowZero] = useState(false), [detail, setDetail] = useState(true);
  const [r, setR] = useState<Row | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<any>>(new Set());
  const [ledger, setLedger] = useState<Row | null>(null);
  const load = async () => {
    setBusy(true); setError("");
    try { setR(await api(`/erp/statements/${kind}?companyId=${company.id}&from=${from}&to=${to}&compare=${kind === "trial-balance" ? "none" : compare}&showZero=${showZero}`)); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  useEffect(() => { load(); }, [kind, from, to, compare, showZero, company.id]);
  const drill = async (accountId: any, name: string) => {
    if (typeof accountId !== "number") return;
    try { setLedger({ name, ...(await api(`/erp/ledger?companyId=${company.id}&accountId=${accountId}&from=${kind === "balance-sheet" ? "1900-01-01" : from}&to=${to}`)) }); } catch (e: any) { setError(e.message); }
  };
  const toggle = (id: any) => { const n = new Set(collapsed); n.has(id) ? n.delete(id) : n.add(id); setCollapsed(n); };
  const r0 = r;
  const ready = r0 && r0.kind === kind ? r0 : null;
  const cols: Row[] = ready?.columns || [];
  const variance = kind !== "trial-balance" && cols.length === 2;

  // Flatten to printable rows (shared by screen, Excel and PDF).
  const flat: { label: string; values?: number[]; style: ExportRowStyle & { kind: string }; id?: any; hasChildren?: boolean; level?: number; ratio?: (number | null)[] }[] = [];
  if (ready && kind !== "trial-balance") {
    const walk = (l: Line) => {
      const hasChildren = l.children.length > 0;
      flat.push({ label: `${l.code ? l.code + "  " : ""}${l.name}`, values: hasChildren && !collapsed.has(l.id) ? l.own : l.values, style: { kind: "line", indent: l.level + 1 }, id: l.id, hasChildren, level: l.level });
      if (hasChildren && !collapsed.has(l.id)) {
        l.children.forEach(walk);
        flat.push({ label: `Total ${l.name}`, values: l.values, style: { kind: "linetotal", indent: l.level + 1, italic: true, topBorder: true } });
      }
    };
    for (const b of ready.blocks) {
      if (b.type === "heading") flat.push({ label: b.title, style: { kind: "heading", bold: true, fill: "F4F5F7" } });
      else if (b.type === "heading2") flat.push({ label: b.title, style: { kind: "heading2", bold: true } });
      else if (b.type === "section") {
        if (!b.lines.length && !showZero && !b.totals.some(Boolean)) continue;
        flat.push({ label: b.title, values: detail ? undefined : b.totals, style: { kind: "section", bold: true } });
        if (detail) { b.lines.forEach(walk); flat.push({ label: `Total ${b.title.toLowerCase()}`, values: b.totals, style: { kind: "sectiontotal", bold: true, topBorder: true } }); }
      } else flat.push({ label: b.title, values: b.values, ratio: b.ratio, style: { kind: b.type, bold: true, topBorder: true, doubleBottom: b.type === "total", fill: b.type === "total" ? "FBE9E3" : undefined } });
    }
  }
  const exportRows = () => kind === "trial-balance"
    ? (ready?.rows || []).map((x: Row) => ({ account: `${"  ".repeat(x.level)}${x.code}  ${x.name}`, openingDebit: x.openingMinor > 0 ? x.openingMinor : null, openingCredit: x.openingMinor < 0 ? -x.openingMinor : null, debit: x.debitMinor, credit: x.creditMinor, closingDebit: x.closingDebitMinor || null, closingCredit: x.closingCreditMinor || null, _style: { indent: x.level } }))
    : flat.map((f) => ({ account: f.label, ...Object.fromEntries(cols.map((c, i) => [c.key, f.values ? f.values[i] : null])), ...(variance && f.values ? { variance: f.values[0] - f.values[1] } : {}), _style: f.style }));
  const exportCols = () => kind === "trial-balance"
    ? [{ key: "account", label: "Account" }, ...["openingDebit", "openingCredit", "debit", "credit", "closingDebit", "closingCredit"].map((k) => ({ key: k, label: k.replace(/([A-Z])/g, " $1").replace(/^./, (x) => x.toUpperCase()), format: "money" as const }))]
    : [{ key: "account", label: "" }, ...cols.map((c) => ({ key: c.key, label: c.label, format: "money" as const })), ...(variance ? [{ key: "variance", label: "Variance", format: "money" as const }] : [])];
  const sheet = () => ({ name: r?.title?.slice(0, 28) || "Statement", title: ready?.title || "", subtitle: kind === "balance-sheet" ? `As at ${to}` : `For the period ${from} to ${to} · ${company.baseCurrency}`, columns: exportCols(), rows: exportRows(), rowStyle: (row: Row) => row._style, totals: null });
  const file = `${company.name}-${r?.title || kind}-${to}`.replace(/[^a-z0-9-]+/gi, "-");

  return (
    <div className="statements">
      <div className="statement-tabs" role="tablist">
        {[["profit-loss", "Profit & loss"], ["balance-sheet", "Balance sheet"], ["trial-balance", "Trial balance"]].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setR(null); setCollapsed(new Set()); }}>{l}</button>
        ))}
      </div>
      <div className="card statement-toolbar">
        <label>Period<select aria-label="Period preset" value="" onChange={(e) => { const p = ps[e.target.value]; if (p) { setFrom(p[0]); setTo(p[1]); } }}><option value="">Choose a preset…</option>{Object.keys(ps).map((k) => <option key={k}>{k}</option>)}</select></label>
        <PeriodRange label="Fiscal period" company={company} from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }} />
        {kind !== "balance-sheet" && <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>}
        <label>{kind === "balance-sheet" ? "As at" : "To"}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {kind !== "trial-balance" && <label>Compare<select aria-label="Compare" value={compare} onChange={(e) => setCompare(e.target.value)}><option value="none">No comparison</option><option value="prior-period">Previous period</option><option value="prior-year">Same period last year</option><option value="monthly">Month by month</option></select></label>}
        {kind !== "trial-balance" && <label className="check"><input type="checkbox" checked={detail} onChange={(e) => setDetail(e.target.checked)} />Account detail</label>}
        <label className="check"><input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} />Show zero accounts</label>
        <span className="spacer" />
        <button className="btn secondary" disabled={!r} onClick={() => exportExcel([sheet()], { companyName: company.name }, file)}>Excel</button>
        <button className="btn secondary" disabled={!r} onClick={() => exportPdf([sheet()], { companyName: company.name }, file, { orientation: cols.length > 3 || kind === "trial-balance" ? "l" : "p" })}>PDF</button>
        <button className="btn secondary" disabled={!r} onClick={() => window.print()}>Print</button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      {busy && !r && <p role="status">Building statement…</p>}
      {ready && ((r) => (
        <section id="document-print" className="statement-paper">
          <header className="statement-head">
            <h2>{r.companyName}</h2>
            <h3>{r.title}</h3>
            <p>{kind === "balance-sheet" ? `As at ${to}` : `For the period ${from} to ${to}`} · Amounts in {r.currency}</p>
            {kind === "balance-sheet" && !r.balanced && <p className="error">Out of balance by {fmtAmt(r.differences[0])} – review unposted or one-sided entries.</p>}
            {kind === "trial-balance" && <p className={r.balanced ? "good-text" : "error"}>{r.balanced ? "Balanced: debits equal credits." : "Not balanced."}</p>}
          </header>
          {kind === "trial-balance" ? (
            <table className="statement-table tb">
              <thead><tr><th>Account</th><th className="num">Opening Dr</th><th className="num">Opening Cr</th><th className="num">Period Dr</th><th className="num">Period Cr</th><th className="num">Closing Dr</th><th className="num">Closing Cr</th></tr></thead>
              <tbody>
                {r.rows.map((x: Row) => (
                  <tr key={x.id} className={x.hasChildren ? "parent" : ""}>
                    <td style={{ paddingLeft: 8 + x.level * 18 }}><button className="link-btn" onClick={() => drill(x.id, x.name)}>{x.code}</button> {x.name}</td>
                    <td className="num">{x.openingMinor > 0 ? fmtAmt(x.openingMinor) : "–"}</td><td className="num">{x.openingMinor < 0 ? fmtAmt(-x.openingMinor) : "–"}</td>
                    <td className="num">{fmtAmt(x.debitMinor)}</td><td className="num">{fmtAmt(x.creditMinor)}</td>
                    <td className="num">{fmtAmt(x.closingDebitMinor)}</td><td className="num">{fmtAmt(x.closingCreditMinor)}</td>
                  </tr>
                ))}
                {!r.rows.length && <tr><td colSpan={7} className="muted">No postings in this period.</td></tr>}
              </tbody>
              <tfoot><tr><td>Total</td><td className="num">{fmtAmt(r.totals.openingDebitMinor)}</td><td className="num">{fmtAmt(r.totals.openingCreditMinor)}</td><td className="num">{fmtAmt(r.totals.debitMinor)}</td><td className="num">{fmtAmt(r.totals.creditMinor)}</td><td className="num">{fmtAmt(r.totals.closingDebitMinor)}</td><td className="num">{fmtAmt(r.totals.closingCreditMinor)}</td></tr></tfoot>
            </table>
          ) : (
            <table className="statement-table">
              <thead><tr><th />{cols.map((c) => <th key={c.key} className="num">{c.label}</th>)}{variance && <><th className="num">Variance</th><th className="num">%</th></>}</tr></thead>
              <tbody>
                {flat.map((f, i) => (
                  <tr key={i} className={"st-" + f.style.kind}>
                    <td style={{ paddingLeft: 8 + (f.style.indent || 0) * 16 }}>
                      {f.hasChildren && <button className="tree-toggle" aria-label={collapsed.has(f.id) ? "Expand" : "Collapse"} onClick={() => toggle(f.id)}>{collapsed.has(f.id) ? "▸" : "▾"}</button>}
                      {f.style.kind === "line" && typeof f.id === "number" ? <button className="link-btn" title="Open general ledger" onClick={() => drill(f.id, f.label)}>{f.label}</button> : f.label}
                      {f.ratio && f.ratio[0] != null && <span className="ratio"> {f.ratio[0]}% of revenue</span>}
                    </td>
                    {cols.map((c, ci) => <td key={c.key} className="num">{f.values ? fmtAmt(f.values[ci]) : ""}</td>)}
                    {variance && <><td className="num">{f.values ? fmtAmt(f.values[0] - f.values[1]) : ""}</td><td className="num">{f.values && f.values[1] ? (((f.values[0] - f.values[1]) / Math.abs(f.values[1])) * 100).toFixed(1) + "%" : ""}</td></>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <footer className="statement-foot">Generated {new Date(r.generatedAt).toLocaleString()} from posted journals. Click an account to open its general ledger.</footer>
        </section>
      ))(ready)}
      {ledger && (
        <div className="grid-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setLedger(null)}>
          <div className="grid-modal" role="dialog" aria-modal="true" aria-label="General ledger">
            <div className="page-header"><h2>General ledger · {ledger.account.code} {ledger.account.name}</h2><button className="btn secondary" onClick={() => setLedger(null)}>Close</button></div>
            <p className="muted">{ledger.from} to {ledger.to} · includes sub-accounts</p>
            <div className="table-scroll"><table className="data-table">
              <thead><tr><th>Date</th><th>Journal</th><th>Account</th><th>Memo</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
              <tbody>
                <tr className="st-subtotal"><td colSpan={6}>Opening balance</td><td className="num">{fmtAmt(ledger.openingMinor)}</td></tr>
                {ledger.lines.map((l: Row, i: number) => <tr key={i}><td>{l.date}</td><td>#{l.journalId} {l.sourceType}</td><td>{l.accountCode}</td><td>{l.description || l.memo}</td><td className="num">{fmtAmt(l.debitMinor)}</td><td className="num">{fmtAmt(l.creditMinor)}</td><td className="num">{fmtAmt(l.balanceMinor)}</td></tr>)}
                <tr className="st-total"><td colSpan={6}>Closing balance</td><td className="num">{fmtAmt(ledger.closingMinor)}</td></tr>
              </tbody>
            </table></div>
          </div>
        </div>
      )}
    </div>
  );
}
