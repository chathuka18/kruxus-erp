// Management and stock dashboards. Plain SVG charts with hover tooltips; every
// tile links to the screen or report behind it.
import React, { useEffect, useState } from "react";
import { api, day, Row } from "./client";
import { moneyShort } from "./format";

const S1 = "#257de0", S2 = "#f47230";
const money = (n: any, c = "LKR") => new Intl.NumberFormat("en-LK", { style: "currency", currency: c, maximumFractionDigits: 0 }).format(Number(n || 0) / 100);

export function Tile({ label, value, sub, href, tone }: { label: string; value: string; sub?: string; href?: string; tone?: "good" | "warn" | "bad" }) {
  const body = (<><small>{label}</small><strong>{value}</strong>{sub && <span>{sub}</span>}</>);
  return href ? <a className={"kpi-tile " + (tone || "")} href={href}>{body}</a> : <div className={"kpi-tile " + (tone || "")}>{body}</div>;
}
export function BarList({ rows, labelKey, valueKey, currency, href }: { rows: Row[]; labelKey: string; valueKey: string; currency: string; href?: string }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r[valueKey] || 0)));
  if (!rows.length) return <p className="muted">No data yet.</p>;
  return (
    <ul className="bar-list">
      {rows.map((r, i) => (
        <li key={i} title={`${r[labelKey]}: ${money(r[valueKey], currency)}`}>
          <span className="bar-label">{r[labelKey] || "—"}</span>
          <span className="bar-track"><span className="bar-fill" style={{ width: `${(Math.abs(r[valueKey] || 0) / max) * 100}%`, background: S1 }} /></span>
          <span className="bar-value">{money(r[valueKey], currency)}</span>
        </li>
      ))}
      {href && <li className="bar-more"><a href={href}>Open full report ›</a></li>}
    </ul>
  );
}
function Trend({ rows, currency }: { rows: Row[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1100, H = 250, P = { l: 52, r: 10, t: 12, b: 28 };
  const max = Math.max(1, ...rows.map((r) => Math.max(r.netMinor, r.grossProfitMinor)));
  const min = Math.min(0, ...rows.map((r) => r.grossProfitMinor));
  const y = (v: number) => P.t + (H - P.t - P.b) * (1 - (v - min) / (max - min || 1));
  const bw = (W - P.l - P.r) / rows.length;
  const ticks = [0, 0.5, 1].map((k) => min + (max - min) * k);
  return (
    <div className="chart-wrap">
      <div className="chart-legend"><span><i style={{ background: S1 }} />Net sales</span><span><i style={{ background: S2 }} />Gross profit</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Net sales and gross profit, last 12 months" onMouseLeave={() => setHover(null)}>
        {ticks.map((t, i) => <g key={i}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="#e6e8eb" /><text x={P.l - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#777">{moneyShort(t)}</text></g>)}
        {rows.map((r, i) => (
          <g key={r.month} onMouseEnter={() => setHover(i)}>
            <rect x={P.l + i * bw} y={P.t} width={bw} height={H - P.t - P.b} fill={hover === i ? "#f4f5f7" : "transparent"} />
            <rect x={P.l + i * bw + bw * 0.2} y={y(Math.max(0, r.netMinor))} width={bw * 0.6} height={Math.max(0, y(0) - y(Math.max(0, r.netMinor)))} rx="3" fill={S1} />
            <text x={P.l + i * bw + bw / 2} y={H - 10} textAnchor="middle" fontSize="10" fill="#777">{r.month.slice(5)}</text>
          </g>
        ))}
        <polyline fill="none" stroke={S2} strokeWidth="2" points={rows.map((r, i) => `${P.l + i * bw + bw / 2},${y(r.grossProfitMinor)}`).join(" ")} />
        {rows.map((r, i) => <circle key={i} cx={P.l + i * bw + bw / 2} cy={y(r.grossProfitMinor)} r={hover === i ? 5 : 3.5} fill={S2} stroke="#fff" strokeWidth="2" />)}
      </svg>
      {hover != null && <div className="chart-tip" style={{ left: `${((P.l + hover * bw + bw / 2) / W) * 100}%` }}><strong>{rows[hover].month}</strong><span>Net sales {money(rows[hover].netMinor, currency)}</span><span>Gross profit {money(rows[hover].grossProfitMinor, currency)}</span></div>}
    </div>
  );
}
function useDash(company: Row, kind: string, asOf: string, refresh: any) {
  const [d, setD] = useState<Row | null>(null), [error, setError] = useState("");
  useEffect(() => { setError(""); api(`/erp/dashboard/${kind}?companyId=${company.id}&asOf=${asOf}`).then(setD).catch((e) => setError(e.message)); }, [company.id, kind, asOf, refresh]);
  return { d, error };
}

export function ManagementDashboard({ company, refresh, canReport }: { company: Row; refresh: any; canReport: boolean }) {
  const [asOf, setAsOf] = useState(day());
  const { d, error } = useDash(company, "management", asOf, refresh);
  const c = company.baseCurrency;
  if (!canReport) return <p className="muted">Ask an administrator for Reports access to see the dashboard.</p>;
  return (
    <div className="dashboard">
      <div className="dash-toolbar"><label>As of<input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></label><a className="btn secondary" href="#statements">Financial statements</a><a className="btn secondary" href="#stock-dashboard">Stock dashboard</a><a className="btn secondary" href="#month-end">Month-end close</a></div>
      {error && <p className="error">{error}</p>}
      {!d ? <p role="status">Loading dashboard…</p> : <>
        <div className="kpi-grid">
          <Tile label="Today's sales" value={money(d.kpis.todaySalesMinor, c)} sub={`Gross profit ${money(d.kpis.todayGrossProfitMinor, c)}`} href="#ar-invoices" />
          <Tile label="Month-to-date sales" value={money(d.kpis.mtdSalesMinor, c)} sub={`GP ${money(d.kpis.mtdGrossProfitMinor, c)} · ${d.kpis.mtdMarginPct}%`} href="#statements" />
          <Tile label="Receivables" value={money(d.kpis.receivablesMinor, c)} sub={`${d.kpis.overdueCount} overdue · ${money(d.kpis.overdueMinor, c)}`} tone={d.kpis.overdueMinor > 0 ? "warn" : undefined} href="#erp-reports?d=customerAgeing" />
          <Tile label="Payables" value={money(d.kpis.payablesMinor, c)} sub={`Due in 7 days ${money(d.kpis.payablesDue7Minor, c)}`} href="#ap-payments" />
          <Tile label="Cash and bank" value={money(d.kpis.cashMinor, c)} href="#bank-recon" />
          <Tile label="Stock value" value={money(d.kpis.stockValueMinor, c)} href="#stock-dashboard" />
          <Tile label="FG older than 60 days" value={money(d.kpis.fgOver60Minor, c)} sub={`${d.kpis.fgOver60Batches} batch(es)`} tone={d.kpis.fgOver60Minor > 0 ? "warn" : "good"} href="#erp-reports?d=fgAgeing" />
          <Tile label="Wastage this month" value={d.kpis.wastagePct == null ? "–" : d.kpis.wastagePct + "%"} sub={`${d.kpis.batchesClosed} batch(es) closed`} href="#erp-reports?d=wastageSummary" />
          <Tile label="Invoiced, not dispatched" value={String(d.kpis.notDispatchedCount)} sub={money(d.kpis.notDispatchedMinor, c)} tone={d.kpis.notDispatchedCount ? "warn" : "good"} href="#dispatches" />
          <Tile label="Unbilled GRNs (GRNI)" value={String(d.kpis.grniCount)} sub={money(d.kpis.grniMinor, c)} tone={d.kpis.grniCount ? "warn" : "good"} href="#bill-from-grn" />
        </div>
        <div className="dash-grid">
          <section className="card dash-card wide"><h3>Net sales and gross profit · last 12 months</h3><Trend rows={d.trend} currency={c} /></section>
          <section className="card dash-card"><h3>Stock value by store</h3><BarList rows={d.stockByStore} labelKey="store" valueKey="valueMinor" currency={c} href="#erp-reports?d=stockByStore" /></section>
          <section className="card dash-card"><h3>Top 10 customers · year to date</h3><BarList rows={d.topCustomers} labelKey="name" valueKey="netMinor" currency={c} href="#erp-reports?d=topCustomers" /></section>
          <section className="card dash-card"><h3>Top 10 suppliers · year to date</h3><BarList rows={d.topSuppliers} labelKey="name" valueKey="netMinor" currency={c} href="#erp-reports?d=topSuppliers" /></section>
          <section className="card dash-card"><h3>Most overdue receivables</h3>
            <table className="data-table compact"><thead><tr><th>Invoice</th><th>Customer</th><th className="num">Days</th><th className="num">Balance</th></tr></thead><tbody>
              {d.overdue.map((r: Row) => <tr key={r.number}><td>{r.number}</td><td>{r.customerName}</td><td className="num">{r.overdueDays}</td><td className="num">{money(r.outstandingMinor, c)}</td></tr>)}
              {!d.overdue.length && <tr><td colSpan={4} className="muted">Nothing overdue.</td></tr>}
            </tbody></table>
          </section>
        </div>
      </>}
    </div>
  );
}

export function StockDashboard({ company, refresh }: { company: Row; refresh: any }) {
  const [asOf, setAsOf] = useState(day());
  const { d, error } = useDash(company, "stock", asOf, refresh);
  const c = company.baseCurrency;
  return (
    <div className="dashboard">
      <div className="dash-toolbar"><label>As of<input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></label><a className="btn secondary" href="#erp-reports?d=stockLedger">Stock movement ledger</a><a className="btn secondary" href="#erp-reports?d=inventoryValuation">Valuation vs GL</a><a className="btn secondary" href="#stockCounts">Stock counts</a></div>
      {error && <p className="error">{error}</p>}
      {!d ? <p role="status">Loading stock dashboard…</p> : <>
        <div className="kpi-grid">
          <Tile label="Stock value" value={money(d.kpis.stockValueMinor, c)} href="#erp-reports?d=stockByStore" />
          <Tile label="SKUs in stock" value={String(d.kpis.skuCount)} href="#stocks" />
          <Tile label="Below reorder level" value={String(d.kpis.lowStockCount)} tone={d.kpis.lowStockCount ? "warn" : "good"} href="#requisitions" />
          <Tile label="Batches expiring ≤ 30 days" value={String(d.kpis.expiring30)} tone={d.kpis.expiring30 ? "bad" : "good"} href="#erp-reports?d=fgAgeing" />
          <Tile label="Received this month" value={money(d.kpis.inValueMinor, c)} />
          <Tile label="Issued this month" value={money(d.kpis.outValueMinor, c)} />
          <Tile label="High-value stock" value={money(d.kpis.highValueMinor, c)} href="#erp-reports?d=highValueControl" />
        </div>
        <div className="dash-grid">
          <section className="card dash-card"><h3>Value by store</h3><BarList rows={d.byStore} labelKey="key" valueKey="valueMinor" currency={c} /></section>
          <section className="card dash-card"><h3>Value by item class</h3><BarList rows={d.byClass.map((x: Row) => ({ ...x, key: String(x.key).replace(/_/g, " ").toLowerCase().replace(/^./, (c: string) => c.toUpperCase()) }))} labelKey="key" valueKey="valueMinor" currency={c} /></section>
          <section className="card dash-card"><h3>Finished goods ageing</h3><BarList rows={d.fgAgeing} labelKey="key" valueKey="valueMinor" currency={c} href="#erp-reports?d=fgAgeing" /></section>
          <section className="card dash-card"><h3>Top 10 items by value</h3><BarList rows={d.topItems.map((x: Row) => ({ ...x, label: `${x.itemCode} · ${x.quantity} ${x.unitOfMeasure || ""}` }))} labelKey="label" valueKey="valueMinor" currency={c} /></section>
          <section className="card dash-card"><h3>Below reorder level</h3>
            <table className="data-table compact"><thead><tr><th>Item</th><th className="num">On hand</th><th className="num">Reorder at</th></tr></thead><tbody>
              {d.lowStock.map((r: Row) => <tr key={r.itemCode}><td>{r.itemCode} {r.itemName}</td><td className="num">{r.onHand} {r.unitOfMeasure}</td><td className="num">{r.reorderLevel}</td></tr>)}
              {!d.lowStock.length && <tr><td colSpan={3} className="muted">All items are above reorder level.</td></tr>}
            </tbody></table></section>
          <section className="card dash-card"><h3>Expiring batches (60 days)</h3>
            <table className="data-table compact"><thead><tr><th>Batch</th><th>Item</th><th>Store</th><th className="num">Qty</th><th className="num">Days left</th></tr></thead><tbody>
              {d.expiring.map((r: Row, i: number) => <tr key={i} className={r.daysToExpiry <= 30 ? "overdue-row" : ""}><td>{r.batch}</td><td>{r.itemCode}</td><td>{r.storeCode}</td><td className="num">{r.quantity}</td><td className="num">{r.daysToExpiry}</td></tr>)}
              {!d.expiring.length && <tr><td colSpan={5} className="muted">No batches expire in the next 60 days.</td></tr>}
            </tbody></table></section>
        </div>
      </>}
    </div>
  );
}
