// 2.4 segment dashboards. Each workspace opens on live figures from the server
// (/hub/:segment): KPIs with 12-month spark lines, ageing, trends, breakdowns,
// top lists, recent activity and exceptions, then quick actions and the full
// screen directory.
import React, { useEffect, useMemo, useState } from "react";
import { api, money, Row } from "./client";
import { workspaces, linkTitle, WorkspaceIcon } from "./WorkspaceNav";

type Kpi = { label: string; value: number | null; money?: boolean; unit?: string; note?: string; href?: string; tone?: string; spark?: number[]; change?: number | null };
const compact = (n: number, cur: string) => {
  const v = n / 100, a = Math.abs(v);
  const s = a >= 1e9 ? (v / 1e9).toFixed(1) + "B" : a >= 1e6 ? (v / 1e6).toFixed(1) + "M" : a >= 1e4 ? (v / 1e3).toFixed(0) + "K" : v.toFixed(0);
  return `${cur} ${s}`;
};
const fmt = (k: Kpi, cur: string) => (k.value == null ? "–" : k.money ? money(k.value, cur) : `${k.value.toLocaleString()}${k.unit ? (k.unit === "%" || k.unit === "×" ? k.unit : " " + k.unit) : ""}`);

function Spark({ values, label }: { values: number[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!values?.length || values.every((v) => !v)) return <div className="spark empty" />;
  const w = 120, h = 32, max = Math.max(...values), min = Math.min(0, ...values), span = max - min || 1;
  const x = (i: number) => (i / (values.length - 1)) * (w - 4) + 2, y = (v: number) => h - 3 - ((v - min) / span) * (h - 6);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${label}: 12-month trend`} onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); setHover(Math.max(0, Math.min(values.length - 1, Math.round(((e.clientX - r.left) / r.width) * (values.length - 1))))); }}>
      <path d={`${d}L${x(values.length - 1)},${h - 2}L${x(0)},${h - 2}Z`} className="spark-area" />
      <path d={d} className="spark-line" />
      <circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r="2.5" className="spark-dot" />
      {hover != null && <><line x1={x(hover)} x2={x(hover)} y1="0" y2={h} className="spark-cross" /><circle cx={x(hover)} cy={y(values[hover])} r="3" className="spark-dot" /></>}
    </svg>
  );
}

function KpiCard({ k, cur }: { k: Kpi; cur: string }) {
  const body = (
    <>
      <small>{k.label}</small>
      <strong className={k.tone ? "tone-" + k.tone : ""}>{fmt(k, cur)}</strong>
      <div className="kpi-foot">
        {k.change != null && <span className={"delta " + (k.change >= 0 ? "up" : "down")} title="Change on last month">{k.change >= 0 ? "▲" : "▼"} {Math.abs(k.change)}%</span>}
        {k.note && <span className="muted">{k.note}</span>}
      </div>
      {k.spark && <Spark values={k.spark} label={k.label} />}
    </>
  );
  return k.href ? <a className="kpi-card" href={k.href}>{body}</a> : <div className="kpi-card">{body}</div>;
}

function TrendChart({ trend, cur }: { trend: Row; cur: string }) {
  const [hover, setHover] = useState<number | null>(null), [table, setTable] = useState(false);
  const series: { name: string; values: number[] }[] = trend.series || [];
  const n = trend.months.length, max = Math.max(1, ...series.flatMap((s) => s.values));
  const W = 640, H = 220, L = 56, B = 26, T = 10, plotW = W - L - 8, plotH = H - B - T;
  const gw = plotW / n, bw = Math.max(3, Math.min(18, (gw - 6) / series.length - 2));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const val = (v: number) => (trend.unit ? `${v.toLocaleString()} ${trend.unit}` : compact(v, cur));
  const full = (v: number) => (trend.unit ? `${v.toLocaleString()} ${trend.unit}` : money(v, cur));
  const label = (m: string) => (/^\d{4}-\d{2}$/.test(m) ? new Date(m + "-01T00:00:00Z").toLocaleString("en", { month: "short", timeZone: "UTC" }) : m);
  return (
    <section className="hub-card chart-card">
      <header><h3>{trend.title}</h3>
        <div className="legend">{series.length > 1 && series.map((s, i) => <span key={s.name}><i className={"sw s" + (i + 1)} />{s.name}</span>)}
          <button className="link-btn" onClick={() => setTable(!table)}>{table ? "Chart" : "Table"}</button></div>
      </header>
      {series.every((x) => x.values.every((v) => !v)) ? <p className="empty-state">Nothing posted in this period yet.</p> : table ? (
        <div className="table-scroll"><table className="data-table compact"><thead><tr><th>Month</th>{series.map((s) => <th key={s.name} className="num">{s.name}</th>)}</tr></thead>
          <tbody>{trend.months.map((m: string, i: number) => <tr key={m}><td>{m}</td>{series.map((s) => <td key={s.name} className="num">{full(s.values[i])}</td>)}</tr>)}</tbody></table></div>
      ) : (
        <div className="chart-wrap" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={trend.title}>
            {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - 8} y1={T + plotH - (t / max) * plotH} y2={T + plotH - (t / max) * plotH} className={i ? "grid" : "axis"} /><text x={L - 6} y={T + plotH - (t / max) * plotH + 4} className="tick" textAnchor="end">{val(t)}</text></g>)}
            {trend.months.map((m: string, i: number) => (
              <g key={m} onMouseEnter={() => setHover(i)}>
                <rect x={L + i * gw} y={T} width={gw} height={plotH} className={"hit" + (hover === i ? " on" : "")} />
                {series.map((s, j) => { const h = (Math.max(0, s.values[i]) / max) * plotH; const x = L + i * gw + (gw - (bw + 2) * series.length) / 2 + j * (bw + 2); return <path key={j} className={"bar s" + (j + 1)} d={h ? `M${x},${T + plotH}V${T + plotH - h + Math.min(3, h)}q0,-3 3,-3h${bw - 6}q3,0 3,3V${T + plotH}Z` : ""} />; })}
                <text x={L + i * gw + gw / 2} y={H - 8} className="tick" textAnchor="middle">{label(m)}</text>
              </g>
            ))}
          </svg>
          {hover != null && (
            <div className="chart-tip" style={{ left: `${((L + hover * gw + gw / 2) / W) * 100}%` }}>
              <strong>{trend.months[hover]}</strong>
              {series.map((s, i) => <span key={s.name}><i className={"sw s" + (i + 1)} />{s.name}: {full(s.values[hover])}</span>)}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Ageing({ rows, cur, total }: { rows: Row[]; cur: string; total: number }) {
  return (
    <section className="hub-card">
      <header><h3>Ageing by due date</h3><span className="muted">{money(total, cur)}</span></header>
      <div className="ageing-bar" role="img" aria-label="Ageing">{rows.map((b, i) => b.value > 0 && <span key={b.label} className={"age a" + i} style={{ width: (b.value / (total || 1)) * 100 + "%" }} title={`${b.label}: ${money(b.value, cur)}`} />)}</div>
      <ul className="ageing-list">{rows.map((b, i) => <li key={b.label}><i className={"sw age a" + i} /><span>{b.label === "Current" ? "Not yet due" : `${b.label} days overdue`}</span><strong>{money(b.value, cur)}</strong><small className="muted">{total ? Math.round((b.value / total) * 100) : 0}%</small></li>)}</ul>
    </section>
  );
}

function BarList({ title, rows, cur, count, onOpen }: { title: string; rows: Row[]; cur: string; count?: boolean; onOpen: (t: string, r: Row) => void }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <section className="hub-card">
      <header><h3>{title}</h3></header>
      {!rows.length ? <p className="empty-state">No figures yet.</p> : (
        <ol className="bar-list">{rows.map((r, i) => (
          <li key={i}>
            <div className="bl-head">
              {r.table && r.id ? <button className="link-btn" onClick={() => onOpen(r.table, { id: r.id })}>{r.label}</button> : r.href ? <a href={r.href}>{r.label}</a> : <span>{r.label}</span>}
              <strong>{count || r.count === true ? r.value : money(r.value, cur)}</strong>
            </div>
            <div className="bl-track"><span style={{ width: (Math.abs(r.value) / max) * 100 + "%" }} className={r.value < 0 ? "neg" : ""} /></div>
            {(r.note || r.overdue > 0) && <small className="muted">{r.note || `${money(r.overdue, cur)} overdue`}</small>}
          </li>
        ))}</ol>
      )}
    </section>
  );
}

function Recent({ recent, cur, onOpen }: { recent: Row; cur: string; onOpen: (t: string, r: Row) => void }) {
  return (
    <section className="hub-card">
      <header><h3>{recent.title}</h3></header>
      {!recent.rows.length ? <p className="empty-state">Nothing yet.</p> : (
        <table className="data-table compact activity"><tbody>{recent.rows.map((r: Row, i: number) => (
          <tr key={i}>
            <td><button className="link-btn strong" onClick={() => onOpen(r.table, { id: r.id })}>{r.number}</button></td>
            <td className="muted">{r.date}</td><td className="ellipsis">{r.party}</td>
            <td className="num">{r.amountMinor != null ? money(r.amountMinor, cur) : r.quantity || ""}</td>
            <td>{r.status && <span className={"status-badge s-" + String(r.status).toLowerCase().replace(/ /g, "_")}>{String(r.status).replace(/_/g, " ")}</span>}</td>
          </tr>
        ))}</tbody></table>
      )}
    </section>
  );
}

const ICON: Record<string, string> = { critical: "⛔", serious: "▲", warning: "!", info: "i", good: "✓" };

export function SegmentHub({ id, company, allowed, onOpen }: { id: string; company: Row; allowed: (id: string) => boolean; onOpen: (t: string, r: Row) => void }) {
  const w = workspaces.find((x) => x.id === id);
  const [hub, setHub] = useState<Row | null>(null), [err, setErr] = useState("");
  const cur = company?.baseCurrency || "LKR";
  // 2.2.2: report links are checked with their report name; the area's own
  // figures show only to people who can open the area's main screens.
  const ok = (link: string) => allowed(link === "ar-statement-report" ? "report-catalog" : link.startsWith("erp-reports?d=") ? link : link.startsWith("gl-register") ? link : link.split("?")[0]);
  const OWN: Record<string, string[]> = { sales: ["ar-invoices"], purchasing: ["purchase-orders"], pos: ["posSales", "pos"], inventory: ["stocks"], payables: ["ap-bills"], receivables: ["ar-invoices"], banking: ["cashTransactions"], finance: ["journals"], "fixed-assets": ["assets"], tax: ["taxRates"], production: ["productionBatches"], projects: ["jobs"], repairs: ["repairs"] };
  const showFigures = (OWN[id] || []).some((v) => allowed(v)) || !OWN[id];
  useEffect(() => {
    setHub(null); setErr("");
    if (!showFigures || !company) return;
    api(`/hub/${id}?companyId=${company.id}`).then(setHub).catch((e) => setErr(e.message));
  }, [id, company?.id, showFigures]);
  const sections = useMemo(() => (w ? Object.entries(w.sections).map(([n, l]) => [n, l.filter(ok)] as [string, string[]]).filter(([, l]) => l.length) : []), [w, allowed]);
  if (!w) return <p>Unknown workspace.</p>;
  const actions = (sections.find(([n]) => n === "Transactions")?.[1] || sections[0]?.[1] || []).slice(0, 6);
  const total = (hub?.ageing || []).reduce((n: number, b: Row) => n + b.value, 0);
  return (
    <div className="segment-hub v24">
      <div className="hub-head">
        <div className="hub-title-row"><WorkspaceIcon type={w.icon} /><div><h2>{w.name}</h2><p className="muted">{w.description}{hub?.asOf ? ` · as of ${hub.asOf}` : ""}</p></div></div>
        {actions.length > 0 && <div className="quick-actions">{actions.map((l) => <a key={l} className="qa" href={"#" + l}><span aria-hidden="true">＋</span>{linkTitle(l)}</a>)}</div>}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {showFigures && !hub && !err && <div className="kpi-grid v24 skeleton">{Array.from({ length: 4 }, (_, i) => <div key={i} className="kpi-card" />)}</div>}
      {hub && !hub.locked && (
        <>
          {hub.alerts?.length > 0 && <div className="alert-row">{hub.alerts.map((a: Row, i: number) => <a key={i} href={a.href} className={"alert-chip tone-" + a.tone}><b aria-hidden="true">{ICON[a.tone] || "i"}</b>{a.text}<span aria-hidden="true">›</span></a>)}</div>}
          <div className="kpi-grid v24">{hub.kpis.map((k: Kpi) => <KpiCard key={k.label} k={k} cur={cur} />)}</div>
          <div className="hub-grid">
            {hub.trend && <TrendChart trend={hub.trend} cur={cur} />}
            {hub.ageing ? <Ageing rows={hub.ageing} cur={cur} total={total} /> : hub.breakdown ? <BarList title={hub.breakdown.title} rows={hub.breakdown.rows} cur={cur} count={hub.breakdown.count} onOpen={onOpen} /> : null}
          </div>
          <div className="hub-grid two">
            {hub.top && <BarList title={hub.top.title} rows={hub.top.rows} cur={cur} onOpen={onOpen} />}
            {hub.ageing && hub.breakdown && <BarList title={hub.breakdown.title} rows={hub.breakdown.rows} cur={cur} onOpen={onOpen} />}
            {hub.recent && <Recent recent={hub.recent} cur={cur} onOpen={onOpen} />}
          </div>
        </>
      )}
      <section className="hub-directory">
        <h3>All {w.name.replace(/ \(.*\)$/, "").toLowerCase()} screens</h3>
        <div className="dir-grid">
          {sections.map(([name, links]) => (
            <div key={name} className="dir-col">
              <h4>{name}</h4>
              {links.map((link) => <a key={link} href={"#" + link}>{linkTitle(link)}</a>)}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
