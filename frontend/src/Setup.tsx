// 2.3: account mapping and company branding.
import React, { useEffect, useMemo, useState } from "react";
import { api, Row } from "./client";

type Perform = (path: string, body: Row, method?: string) => Promise<any>;

export function AccountMapping({ company, data, perform, canEdit }: { company: Row; data: Row; perform: Perform; canEdit: boolean }) {
  const [rows, setRows] = useState<Row[]>([]), [draft, setDraft] = useState<Record<string, string>>({}), [err, setErr] = useState(""), [msg, setMsg] = useState(""), [area, setArea] = useState("");
  const load = () => api(`/account-mapping?companyId=${company.id}`).then((r: Row[]) => { setRows(r); setDraft({}); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [company.id]);
  const accounts = useMemo(() => ((data.accounts || []) as Row[]).filter((a) => a.isActive !== false).sort((a, b) => String(a.code).localeCompare(String(b.code))), [data.accounts]);
  const areas = [...new Set(rows.map((r) => r.area))];
  const missing = rows.filter((r) => r.source === "MISSING" && r.core).length;
  const dirty = Object.keys(draft).length > 0;
  async function save() {
    setErr(""); setMsg("");
    try {
      const r = await perform("/account-mapping", { mappings: Object.entries(draft).map(([key, accountId]) => ({ key, accountId: accountId ? Number(accountId) : null })) });
      setRows(r); setDraft({});
    } catch (e: any) { setErr(e.message); }
  }
  return (
    <div className="mapping">
      <div className="modules-head">
        <div><p className="muted">{rows.length - rows.filter((r) => r.source === "MISSING").length} of {rows.length} roles mapped{missing ? ` · ${missing} required roles missing` : ""}</p></div>
        <div className="toolbar-row">
          <select value={area} onChange={(e) => setArea(e.target.value)} aria-label="Area"><option value="">All areas</option>{areas.map((a) => <option key={a}>{a}</option>)}</select>
          {canEdit && <button className="btn" disabled={!dirty} onClick={save}>Save</button>}
        </div>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {msg && <p className="notice">{msg}</p>}
      {!accounts.length && <div className="empty-state"><strong>No accounts yet</strong><span>Build the chart under General ledger › Chart of accounts, or import it from Excel, then map each role here.</span></div>}
      <table className="data-table record-lines">
        <thead><tr><th>Posting role</th><th>Area</th><th>Account</th><th>Status</th></tr></thead>
        <tbody>
          {rows.filter((r) => !area || r.area === area).map((r) => {
            const value = draft[r.key] ?? (r.source === "MAPPED" ? String(r.accountId) : "");
            return (
              <tr key={r.key}>
                <td><strong>{r.label}</strong>{r.core && <span className="req">required</span>}</td>
                <td>{r.area}</td>
                <td>
                  <select disabled={!canEdit} value={value} onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })} aria-label={r.label}>
                    <option value="">{r.source === "TEMPLATE_CODE" ? `${r.accountCode} ${r.accountName} (by code)` : "— not mapped —"}</option>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                  </select>
                </td>
                <td><span className={"status-pill " + (r.source === "MISSING" ? (r.core ? "warn" : "") : "ok")}>{r.source === "MAPPED" ? "Mapped" : r.source === "TEMPLATE_CODE" ? "Template code" : "Not mapped"}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export const DEFAULT_BRAND = { primary: "#2563EB", accent: "#0EA5E9", sidebar: "#0F172A", topbar: "#FFFFFF", mode: "light", density: "comfortable" };
const PRESETS: [string, Row][] = [
  ["Ocean", { primary: "#2563EB", accent: "#0EA5E9", sidebar: "#0F172A", topbar: "#FFFFFF" }],
  ["Emerald", { primary: "#059669", accent: "#10B981", sidebar: "#052E2B", topbar: "#FFFFFF" }],
  ["Crimson", { primary: "#DC2626", accent: "#F97316", sidebar: "#1F1416", topbar: "#FFFFFF" }],
  ["Violet", { primary: "#7C3AED", accent: "#EC4899", sidebar: "#1E1B3A", topbar: "#FFFFFF" }],
  ["Graphite", { primary: "#334155", accent: "#F59E0B", sidebar: "#111827", topbar: "#F8FAFC" }],
  ["Saffron", { primary: "#C2410C", accent: "#EAB308", sidebar: "#1C1917", topbar: "#FFFFFF" }],
];

export function applyBrand(b?: Row | null) {
  const x = { ...DEFAULT_BRAND, ...(b || {}) };
  const root = document.documentElement;
  root.style.setProperty("--brand", x.primary);
  root.style.setProperty("--brand-accent", x.accent);
  root.style.setProperty("--brand-soft", x.primary + "1A");
  root.style.setProperty("--sidebar-bg", x.sidebar);
  root.style.setProperty("--topbar-bg", x.topbar);
  root.dataset.theme = x.mode;
  root.dataset.density = x.density;
}

export function CompanyBranding({ company, perform, onSaved, canEdit }: { company: Row; perform: Perform; onSaved: () => void; canEdit: boolean }) {
  const [b, setB] = useState<Row>({ ...DEFAULT_BRAND, ...(company.branding || {}) }), [err, setErr] = useState(""), [msg, setMsg] = useState("");
  useEffect(() => { setB({ ...DEFAULT_BRAND, ...(company.branding || {}) }); }, [company.id]);
  useEffect(() => { applyBrand(b); }, [b]);
  async function logo(f?: File) {
    if (!f) return;
    if (f.size > 200 * 1024) { setErr("Logo must be smaller than 200 KB"); return; }
    const url = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(f); });
    setB({ ...b, logo: url });
  }
  async function save() {
    setErr(""); setMsg("");
    try { await perform(`/companies/${company.id}/branding`, b); onSaved(); } catch (e: any) { setErr(e.message); }
  }
  const colour = (k: string, l: string) => (
    <label className="colour"><span>{l}</span><span className="colour-pick"><input type="color" value={b[k]} disabled={!canEdit} onChange={(e) => setB({ ...b, [k]: e.target.value.toUpperCase() })} /><input value={b[k]} disabled={!canEdit} onChange={(e) => setB({ ...b, [k]: e.target.value })} aria-label={l} /></span></label>
  );
  return (
    <div className="branding">
      <div className="modules-head"><div><p className="muted">{company.name} · applies to everyone working in this company</p></div>{canEdit && <button className="btn" onClick={save}>Save</button>}</div>
      {err && <p className="error" role="alert">{err}</p>}
      {msg && <p className="notice">{msg}</p>}
      <div className="branding-cols">
        <section className="card">
          <h3>Theme</h3>
          <div className="presets">{PRESETS.map(([n, p]) => <button key={n} type="button" className="preset" disabled={!canEdit} onClick={() => setB({ ...b, ...p })}><i style={{ background: `linear-gradient(135deg, ${p.sidebar} 0 35%, ${p.primary} 35% 70%, ${p.accent} 70%)` }} /><span>{n}</span></button>)}</div>
          <div className="editor-grid">
            {colour("primary", "Primary")}
            {colour("accent", "Accent")}
            {colour("sidebar", "Sidebar")}
            {colour("topbar", "Top bar")}
            <label>Mode<select value={b.mode} disabled={!canEdit} onChange={(e) => setB({ ...b, mode: e.target.value })}><option value="light">Light</option><option value="dark">Dark</option></select></label>
            <label>Density<select value={b.density} disabled={!canEdit} onChange={(e) => setB({ ...b, density: e.target.value })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label>
          </div>
        </section>
        <section className="card">
          <h3>Logo</h3>
          <div className="logo-box">{b.logo ? <img src={b.logo} alt="Company logo" /> : <span className="muted">No logo</span>}</div>
          {canEdit && <div className="toolbar-row"><label className="btn secondary">Upload<input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden onChange={(e) => logo(e.target.files?.[0])} /></label>{b.logo && <button className="btn link" onClick={() => setB({ ...b, logo: null })}>Remove</button>}</div>}
          <h3>Preview</h3>
          <div className="brand-preview">
            <aside style={{ background: b.sidebar }}><i style={{ background: b.primary }} /><i /><i /><i /></aside>
            <div><header style={{ background: b.topbar }} /><div className="pv-body"><span style={{ background: b.primary }}>Primary</span><span style={{ background: b.accent }}>Accent</span></div></div>
          </div>
        </section>
      </div>
    </div>
  );
}

// 2.3.1: on the New user form — which companies the person may use, and their roles in each.
export function UserCompanyAccess({ companies, currentId, value, onChange }: { companies: Row[]; currentId: number; value: Row[]; onChange: (v: Row[]) => void }) {
  const [roles, setRoles] = useState<Record<number, Row[]>>({});
  useEffect(() => {
    for (const g of value) if (g.companyId && !roles[g.companyId])
      api(`/access?companyId=${g.companyId}`).then((r: Row) => setRoles((x) => ({ ...x, [g.companyId]: (r.roles || []).filter((y: Row) => y.isActive !== false) }))).catch(() => setRoles((x) => ({ ...x, [g.companyId]: [] })));
  }, [JSON.stringify(value.map((g) => g.companyId))]);
  const used = new Set(value.map((g) => g.companyId));
  const set = (i: number, g: Row) => onChange(value.map((x, j) => (j === i ? g : x)));
  return (
    <div className="company-access">
      <h3>Company access</h3>
      {value.map((g, i) => (
        <div key={i} className="company-access-row">
          <label>Company
            <select value={g.companyId || ""} onChange={(e) => set(i, { companyId: Number(e.target.value), roleIds: [] })} aria-label={`Company ${i + 1}`}>
              <option value="">Choose…</option>
              {companies.filter((c) => c.id === g.companyId || !used.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <div className="role-picker">
            {(roles[g.companyId] || []).map((r) => (
              <label key={r.id} className="check">
                <input type="checkbox" checked={g.roleIds.includes(r.id)} onChange={(e) => set(i, { ...g, roleIds: e.target.checked ? [...g.roleIds, r.id] : g.roleIds.filter((x: number) => x !== r.id) })} />
                <span>{r.name}</span>
              </label>
            ))}
            {g.companyId && roles[g.companyId] && !roles[g.companyId].length && <span className="muted">No roles in this company yet — create one under Company roles &amp; access.</span>}
          </div>
          {value.length > 1 && <button type="button" className="btn link" onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove</button>}
        </div>
      ))}
      {companies.length > value.length && <button type="button" className="btn secondary" onClick={() => onChange([...value, { companyId: 0, roleIds: [] }])}>Add another company</button>}
    </div>
  );
}
