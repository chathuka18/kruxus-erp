// KRUXUS 2.0 administration and decision screens: tenant console, users &
// roles, features, approval maps, My approvals, automation, go-live checklist,
// executive dashboard, notifications and the approval panel on documents.
import React, { useEffect, useMemo, useState } from "react";
import { api, day, money, Row } from "./client";

type Perform = (path: string, b: Row, method?: string) => Promise<any>;
const qs = (company: Row, extra = "") => `companyId=${company.id}${extra}`;
const MODULE_LABELS: [string, string][] = [["SALES", "Sales & receivables"], ["PURCHASES", "Purchasing & payables"], ["INVENTORY", "Inventory & production"], ["ACCOUNTING", "General ledger"], ["FINANCE", "Finance (periods, deferrals, budgets)"], ["BANKING", "Cash management"], ["ASSETS", "Fixed assets"], ["PROJECTS", "Projects"], ["POS", "Point of sale"], ["REPAIRS", "Service & repairs"], ["REPORTS", "Reports & dashboards"], ["CONTROLS", "Administration & controls"]];
const RIGHTS: [string, string][] = [["canRead", "View"], ["canWrite", "Create / edit"], ["canApprove", "Approve / post"], ["canDelete", "Delete / void"]];
const userName = (data: Row, id: number) => (data.users || []).find((u: Row) => u.id === id)?.fullName || `User ${id}`;
function useLoad<T>(path: string | null, deps: any[] = []): [T | null, () => void, string] {
  const [v, setV] = useState<T | null>(null), [err, setErr] = useState("");
  const load = () => { if (path) api(path).then(setV).catch((e) => setErr(e.message)); };
  useEffect(load, [path, ...deps]);
  return [v, load, err];
}

// ---------------------------------------------------------------- tenants
export function TenantConsole() {
  const [rows, reload, err] = useLoad<Row[]>("/tenants");
  const [f, setF] = useState<Row>({ baseCurrency: "LKR" }), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false), [e2, setE2] = useState("");
  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setE2(""); setMsg("");
    try { const t = await api("/tenants", { maxCompanies: 1, maxUsers: 10, ...f }); setMsg(`Tenant ${t.code} created with its own database. Its administrator signs in with tenant code "${t.code}".`); setF({ baseCurrency: "LKR" }); reload(); } catch (x: any) { setE2(x.message); } finally { setBusy(false); }
  }
  const status = async (code: string, s: string) => { try { await api(`/tenants/${code}/status`, { status: s }); reload(); } catch (x: any) { setE2(x.message); } };
  const [lic, setLic] = useState<Row | null>(null);
  const FEATURE_KEYS: [string, string][] = [["enableSales", "Sales & receivables"], ["enablePurchasing", "Purchasing & payables"], ["enableBanking", "Cash management & banking"], ["enableInventory", "Inventory"], ["enableManufacturing", "Manufacturing"], ["enableDispatch", "Dispatch (GIN)"], ["enableBatches", "Lot / serial"], ["enableFixedAssets", "Fixed assets"], ["enableProjects", "Projects"], ["enablePos", "Point of sale"], ["enableService", "Service & repairs"], ["enableMultiCurrency", "Multi-currency"], ["enableBidding", "Bidding"], ["enableDeferrals", "Deferrals"], ["enableApprovalMaps", "Approval maps"], ["enableAutomation", "Automation"]];
  const saveLic = async () => { setE2(""); try { await api(`/tenants/${lic!.code}/licence`, { licensedFeatures: lic!.all ? null : lic!.features, maxCompanies: Number(lic!.maxCompanies || 0), maxUsers: Number(lic!.maxUsers || 0), validUntil: lic!.validUntil || null, plan: lic!.plan }); setLic(null); reload(); } catch (x: any) { setE2(x.message); } };
  return (
    <div>
      {err && <p className="error">{err}</p>}
      <div className="card"><table className="data-table record-lines"><thead><tr><th>Tenant code</th><th>Name</th><th>Database</th><th className="num">Companies</th><th className="num">Users</th><th>Status</th><th></th></tr></thead>
        <tbody>{(rows || []).map((t) => <tr key={t.code}><td><strong>{t.code}</strong></td><td>{t.name}</td><td><code>{t.dbName}</code></td><td className="num">{t.companies}</td><td className="num">{t.users}</td><td><span className={"status-pill " + (t.status === "ACTIVE" ? "ok" : "warn")}>{t.status}</span></td>
          <td>{!t.isMain && <>{t.status === "ACTIVE" ? <button className="btn secondary" onClick={() => status(t.code, "SUSPENDED")}>Suspend</button> : <button className="btn secondary" onClick={() => status(t.code, "ACTIVE")}>Activate</button>} <button className="btn secondary" onClick={() => setLic({ code: t.code, name: t.name, plan: t.plan || "STANDARD", all: !Array.isArray(t.licensedFeatures), features: t.licensedFeatures || FEATURE_KEYS.map(([k]) => k), maxCompanies: t.maxCompanies || 0, maxUsers: t.maxUsers || 0, validUntil: t.validUntil || "" })}>Licence</button></>}
            {!t.isMain && <small className="muted" style={{ display: "block" }}>{t.plan || "STANDARD"} · {Array.isArray(t.licensedFeatures) ? `${t.licensedFeatures.length} features` : "all features"} · {t.maxCompanies ? `${t.maxCompanies} co.` : "∞ co."} · {t.maxUsers ? `${t.maxUsers} users` : "∞ users"}{t.validUntil ? ` · until ${t.validUntil}` : ""}</small>}</td></tr>)}</tbody></table></div>
      {lic && (
        <div className="card editor"><h3>Licence for {lic.name} ({lic.code})</h3>
          <div className="editor-grid">
            <label>Plan<input value={lic.plan} onChange={(e) => setLic({ ...lic, plan: e.target.value })} /></label>
            <label>Max companies (0 = unlimited)<input type="number" min={0} value={lic.maxCompanies} onChange={(e) => setLic({ ...lic, maxCompanies: e.target.value })} /></label>
            <label>Max active users (0 = unlimited)<input type="number" min={0} value={lic.maxUsers} onChange={(e) => setLic({ ...lic, maxUsers: e.target.value })} /></label>
            <label>Valid until (blank = no end)<input type="date" value={lic.validUntil} onChange={(e) => setLic({ ...lic, validUntil: e.target.value })} /></label>
            <label className="check"><input type="checkbox" checked={lic.all} onChange={(e) => setLic({ ...lic, all: e.target.checked })} /><span>All features</span></label>
          </div>
          {!lic.all && <div className="role-picker">{FEATURE_KEYS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={lic.features.includes(k)} onChange={(e) => setLic({ ...lic, features: e.target.checked ? [...lic.features, k] : lic.features.filter((x: string) => x !== k) })} /><span>{l}</span></label>)}</div>}
          <button className="btn" onClick={saveLic}>Save licence</button> <button className="btn secondary" onClick={() => setLic(null)}>Cancel</button>
        </div>
      )}
      <form className="card editor" onSubmit={create}>
        <h3>New tenant</h3>
        <div className="editor-grid">
          <label>Tenant code<input required pattern="[a-z][a-z0-9]{1,19}" value={f.code || ""} onChange={(e) => setF({ ...f, code: e.target.value.toLowerCase() })} placeholder="e.g. acme" /></label>
          <label>Client name<input required value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Client name" /></label>
          <label>First company<input value={f.companyName || ""} onChange={(e) => setF({ ...f, companyName: e.target.value })} placeholder="Same as client name" /></label>
          <label>Start with<select value={f.setupMode || "CLEAN"} onChange={(e) => setF({ ...f, setupMode: e.target.value })}><option value="CLEAN">Clean company (nothing pre-made)</option><option value="STANDARD">Standard template</option></select></label>
          <label>Base currency<input maxLength={3} value={f.baseCurrency || ""} onChange={(e) => setF({ ...f, baseCurrency: e.target.value.toUpperCase() })} /></label>
          <label>Administrator name<input value={f.adminName || ""} onChange={(e) => setF({ ...f, adminName: e.target.value })} /></label>
          <label>Administrator email<input required type="email" value={f.adminEmail || ""} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} /></label>
          <label>Initial password (12+ characters)<input required type="password" minLength={12} value={f.adminPassword || ""} onChange={(e) => setF({ ...f, adminPassword: e.target.value })} autoComplete="new-password" /></label>
          <label>Plan<input value={f.plan || ""} onChange={(e) => setF({ ...f, plan: e.target.value })} placeholder="STANDARD" /></label>
          <label>Max companies (0 = unlimited)<input type="number" min={0} value={f.maxCompanies ?? 1} onChange={(e) => setF({ ...f, maxCompanies: Number(e.target.value) })} /></label>
          <label>Max users (0 = unlimited)<input type="number" min={0} value={f.maxUsers ?? 10} onChange={(e) => setF({ ...f, maxUsers: Number(e.target.value) })} /></label>
          <label>Licence valid until<input type="date" value={f.validUntil || ""} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></label>
        </div>
        {e2 && <p className="error" role="alert">{e2}</p>}{msg && <p className="notice" role="status">{msg}</p>}
        <button className="btn" disabled={busy}>{busy ? "Creating…" : "Create tenant"}</button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- users & roles
export function AccessCenter({ company, data, perform }: { company: Row; data: Row; perform: Perform }) {
  // 2.3: access is role-centred: a company role carries the rights, and its members are the people
  // who may use this company. Users are created once and added to roles company by company.
  const [tab, setTab] = useState<"roles" | "users">("roles");
  const [res, reload, err] = useLoad<Row>(`/access?${qs(company)}`, [company.id, data.roles?.length]);
  const [edit, setEdit] = useState<Row | null>(null), [role, setRole] = useState<Row | null>(null), [e2, setE2] = useState(""), [find, setFind] = useState("");
  const roles = (res?.roles || []) as Row[], users = (res?.users || []) as Row[];
  const membersOf = (id: number) => users.filter((u) => (u.roleIds || []).includes(id)).map((u) => u.id);
  async function saveAccess(u: Row, access: boolean, roleIds: number[]) {
    setE2("");
    try { await perform(`/access/users/${u.id}`, { access, roleIds }); setEdit(null); reload(); } catch (x: any) { setE2(x.message); }
  }
  async function saveRole() {
    setE2("");
    try {
      const body: Row = { ...role!, code: role!.code || String(role!.name || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) };
      delete body.members;
      const saved: Row = await perform(role!.id ? `/data/roles/${role!.id}` : "/data/roles", body, role!.id ? "PATCH" : undefined);
      await perform(`/access/roles/${saved.id}/members`, { userIds: role!.members || [] });
      setRole(null); reload();
    } catch (x: any) { setE2(x.message); }
  }
  const rightsOf = (r: Row, m: string) => (r.permissions || []).find((p: Row) => p.moduleCode === m) || {};
  const level = (p: Row) => (p.canDelete ? "Full" : p.canApprove ? "Approve" : p.canWrite ? "Edit" : p.canRead ? "View" : "");
  return (
    <div className="access">
      <div className="tabs" role="tablist">{[["roles", "Company roles"], ["users", "Users"]].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={"tab " + (tab === k ? "active" : "")} onClick={() => { setTab(k as any); setRole(null); }}>{l}</button>)}</div>
      {(err || e2) && <p className="error" role="alert">{err || e2}</p>}
      {tab === "roles" && !role && (
        <>
          <div className="toolbar-row">
            <button className="btn" onClick={() => setRole({ code: "", name: `${company.name} user`, description: "", permissions: [], members: [] })}>New role</button>
            {!roles.some((r) => r.isSystem) && <button className="btn secondary" onClick={() => perform("/access/seed-roles", {}).then(reload)}>Add standard roles</button>}
          </div>
          {!roles.length && <div className="empty-state"><strong>No roles in {company.name}</strong><span>Create a role, choose its rights and add its members.</span></div>}
          <div className="role-cards">
            {roles.map((r) => {
              const mem = membersOf(r.id), rights = MODULE_LABELS.map(([m, l]) => [l, level(rightsOf(r, m))]).filter(([, v]) => v);
              return (
                <article key={r.id} className={"role-card" + (r.isActive === false ? " inactive" : "")}>
                  <header><h3>{r.name}</h3><span className="pill">{mem.length} {mem.length === 1 ? "member" : "members"}</span></header>
                  {r.description && <p className="muted">{r.description}</p>}
                  <div className="chips">{rights.length ? rights.slice(0, 8).map(([l, v]) => <span key={l} className="chip">{l} · {v}</span>) : <span className="muted">No rights yet</span>}{rights.length > 8 && <span className="chip">+{rights.length - 8}</span>}</div>
                  <div className="avatars">{users.filter((u) => mem.includes(u.id)).slice(0, 6).map((u) => <span key={u.id} className="avatar" title={u.fullName}>{u.fullName.split(" ").map((x: string) => x[0]).join("").slice(0, 2).toUpperCase()}</span>)}</div>
                  <footer>
                    <button className="btn secondary" onClick={() => setRole({ ...structuredClone(r), members: mem })}>Open</button>
                    <button className="btn link" onClick={() => setRole({ ...structuredClone(r), id: undefined, isSystem: false, code: "", name: r.name + " (copy)", members: [] })}>Copy</button>
                  </footer>
                </article>
              );
            })}
          </div>
        </>
      )}
      {tab === "roles" && role && (
        <div className="card editor role-editor">
          <div className="editor-grid">
            <label>Role name<input value={role.name} onChange={(e) => setRole({ ...role, name: e.target.value })} autoFocus /></label>
            <label>Description<input value={role.description || ""} onChange={(e) => setRole({ ...role, description: e.target.value })} /></label>
            <label>Code<input value={role.code} placeholder="From the name" disabled={role.isSystem} onChange={(e) => setRole({ ...role, code: e.target.value.toUpperCase() })} /></label>
          </div>
          <div className="role-editor-cols">
            <section>
              <h3>Rights in {company.name}</h3>
              <table className="data-table record-lines"><thead><tr><th>Area</th>{RIGHTS.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
                <tbody>{MODULE_LABELS.map(([m, l]) => { const p = rightsOf(role, m); const set = (k: string, v: boolean) => { const others = (role.permissions || []).filter((x: Row) => x.moduleCode !== m); const next = { ...p, moduleCode: m, [k]: v }; if (k !== "canRead" && v) next.canRead = true; if (k === "canRead" && !v) Object.assign(next, { canWrite: false, canApprove: false, canDelete: false }); setRole({ ...role, permissions: [...others, next] }); };
                  return <tr key={m}><td>{l}</td>{RIGHTS.map(([k]) => <td key={k}><input type="checkbox" aria-label={`${l} ${k}`} checked={!!p[k]} onChange={(e) => set(k, e.target.checked)} /></td>)}</tr>; })}</tbody></table>
            </section>
            <section>
              <h3>Members</h3>
              <input className="search-input" placeholder="Find a user" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a user" />
              <div className="member-list">
                {users.filter((u) => !u.systemAdmin && u.isActive).filter((u) => !find || `${u.fullName} ${u.email}`.toLowerCase().includes(find.toLowerCase())).map((u) => (
                  <label key={u.id} className="member"><input type="checkbox" checked={(role.members || []).includes(u.id)} onChange={(e) => setRole({ ...role, members: e.target.checked ? [...(role.members || []), u.id] : (role.members || []).filter((x: number) => x !== u.id) })} /><span><strong>{u.fullName}</strong><small>{u.email}</small></span></label>
                ))}
                {!users.some((u) => !u.systemAdmin) && <span className="muted">No users yet. Create users under Users.</span>}
              </div>
            </section>
          </div>
          <div className="toolbar-row"><button className="btn" onClick={saveRole}>Save role</button><button className="btn secondary" onClick={() => setRole(null)}>Cancel</button></div>
        </div>
      )}
      {tab === "users" && (
        <div className="card">
          <div className="toolbar-row"><a className="btn" href="#users">New user</a></div>
          <table className="data-table record-lines"><thead><tr><th>User</th><th>Email</th><th>Roles in {company.name}</th><th></th></tr></thead>
            <tbody>{users.map((u) => (
              <tr key={u.id}><td><strong>{u.fullName}</strong>{u.systemAdmin && <span className="status-pill ok" style={{ marginLeft: 6 }}>System admin</span>}{!u.isActive && <span className="status-pill warn" style={{ marginLeft: 6 }}>Inactive</span>}</td><td>{u.email}</td>
                <td>{edit?.id === u.id ? (
                  <div className="role-picker">{roles.filter((r) => r.isActive !== false).map((r) => <label key={r.id} className="check"><input type="checkbox" checked={edit.roleIds.includes(r.id)} onChange={(e) => setEdit({ ...edit, roleIds: e.target.checked ? [...edit.roleIds, r.id] : edit.roleIds.filter((x: number) => x !== r.id) })} /><span>{r.name}</span></label>)}</div>
                ) : (u.systemAdmin ? <span className="muted">All companies</span> : u.roles.join(", ") || <span className="muted">No access</span>)}</td>
                <td>{edit?.id === u.id ? <><button className="btn" onClick={() => saveAccess(u, true, edit.roleIds)}>Save</button> <button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button></> : !u.systemAdmin && <><button className="btn secondary" onClick={() => setEdit({ id: u.id, roleIds: u.roleIds })}>{u.access ? "Change roles" : "Give access"}</button>{u.access && <button className="btn link" onClick={() => saveAccess(u, false, [])}>Remove access</button>}</>}</td></tr>
            ))}</tbody></table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- features
export function Features({ company, perform, isAdmin }: { company: Row; perform: Perform; isAdmin: boolean }) {
  const [res, reload, err] = useLoad<Row>(`/features?${qs(company)}`, [company.id]);
  const [e2, setE2] = useState(""), [msg, setMsg] = useState("");
  const toggle = async (key: string, on: boolean) => {
    setE2(""); setMsg("");
    try { const r: Row = await perform("/features", { [key]: on }); if (r?.also?.length) setMsg("Also changed: " + r.also.join(" · ")); reload(); } catch (x: any) { setE2(x.message); }
  };
  const GROUPS: [string, string[]][] = [
    ["Core business", ["enableSales", "enablePurchasing", "enableBanking", "enableInventory"]],
    ["Operations", ["enableManufacturing", "enableDispatch", "enableBatches", "enablePos", "enableService", "enableProjects", "enableFixedAssets"]],
    ["Finance & control", ["enableMultiCurrency", "enableDeferrals", "enableBidding", "enableApprovalMaps", "enableAutomation"]],
  ];
  const cat = new Map((res?.catalog || []).map((f: Row) => [f.key, f]));
  const on = (res?.catalog || []).filter((f: Row) => res!.features[f.key]).length;
  return (
    <div className="modules">
      <div className="modules-head">
        <div><p className="muted">{company.name} · general ledger is always on · {on} of {(res?.catalog || []).length} modules active</p></div>
        {!isAdmin && <span className="pill">Read only — set by the system administrator</span>}
      </div>
      {(err || e2) && <p className="error" role="alert">{err || e2}</p>}
      {msg && <p className="notice">{msg}</p>}
      {GROUPS.map(([g, keys]) => (
        <section key={g} className="module-group">
          <h3>{g}</h3>
          <div className="module-grid">
            {keys.map((k) => cat.get(k)).filter(Boolean).map((f: any) => (
              <label key={f.key} className={"module-card" + (res!.features[f.key] ? " on" : "") + (f.licensed ? "" : " unlicensed")}>
                <span className="module-text"><strong>{f.label}</strong><small>{f.description}</small>{!f.licensed && <small className="error">Not licensed</small>}</span>
                <span className="switch"><input type="checkbox" role="switch" aria-label={f.label} disabled={!isAdmin || !f.licensed} checked={!!res!.features[f.key]} onChange={(e) => toggle(f.key, e.target.checked)} /><i /></span>
              </label>
            ))}
          </div>
        </section>
      ))}
      {res?.licence && (res.licence.maxUsers || res.licence.maxCompanies || res.licence.validUntil) ? <p className="muted">Licence {res.licence.plan}{res.licence.maxCompanies ? ` · ${res.licence.maxCompanies} companies` : ""}{res.licence.maxUsers ? ` · ${res.licence.maxUsers} users` : ""}{res.licence.validUntil ? ` · until ${res.licence.validUntil}` : ""}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------- approval maps
export function ApprovalMaps({ company, data, perform }: { company: Row; data: Row; perform: Perform }) {
  const [types] = useLoad<Row[]>("/approvals/types");
  const [m, setM] = useState<Row | null>(null), [err, setErr] = useState("");
  const maps = (data.approvalMaps || []) as Row[];
  const users = (data.users || []).filter((u: Row) => u.isActive !== false) as Row[];
  const roles = (data.roles || []) as Row[];
  const label = (k: string) => types?.find((t) => t.key === k)?.label || k;
  const setStep = (i: number, patch: Row) => setM({ ...m!, steps: m!.steps.map((s: Row, j: number) => (j === i ? { ...s, ...patch } : s)) });
  async function save() {
    setErr("");
    const body = { ...m, steps: m!.steps.map((s: Row) => ({ ...s, minAmountMinor: s.min === "" || s.min == null ? null : Math.round(Number(String(s.min).replace(/,/g, "")) * 100), maxAmountMinor: s.max === "" || s.max == null ? null : Math.round(Number(String(s.max).replace(/,/g, "")) * 100) })) };
    try { await perform(m!.id ? `/data/approvalMaps/${m!.id}` : "/data/approvalMaps", body, m!.id ? "PATCH" : undefined); setM(null); } catch (x: any) { setErr(x.message); }
  }
  const open = (x: Row) => setM({ ...structuredClone(x), steps: x.steps.map((s: Row) => ({ ...s, min: s.minAmountMinor == null ? "" : s.minAmountMinor / 100, max: s.maxAmountMinor == null ? "" : s.maxAmountMinor / 100 })) });
  if (!m) return (
    <div>
      <div className="card"><table className="data-table record-lines"><thead><tr><th>Map</th><th>Document type</th><th>Steps</th><th>Status</th><th></th></tr></thead>
        <tbody>{maps.map((x) => <tr key={x.id}><td><strong>{x.code}</strong> {x.name}</td><td>{label(x.documentType)}</td><td>{x.steps.map((s: Row, i: number) => <div key={i}>{i + 1}. {s.name}: {s.roleId ? `role ${roles.find((r) => r.id === s.roleId)?.name || ""}` : ""}{s.approverIds?.length ? `${s.roleId ? " + " : ""}${s.approverIds.map((id: number) => userName(data, id)).join(", ")}` : ""} · {s.mode === "ALL" ? "all must approve" : "any one"}{s.minAmountMinor != null ? ` · from ${money(s.minAmountMinor, company.baseCurrency)}` : ""}{s.maxAmountMinor != null ? ` · up to ${money(s.maxAmountMinor, company.baseCurrency)}` : ""}</div>)}</td><td>{x.isActive === false ? "Inactive" : "Active"}</td><td><button className="btn secondary" onClick={() => open(x)}>Edit</button></td></tr>)}</tbody></table>
        {!maps.length && <p className="muted">No approval maps yet: documents post without approval.</p>}
        <button className="btn" onClick={() => setM({ code: "", name: "", documentType: "PURCHASE_ORDER", skipRepeatedApprover: true, isActive: true, steps: [{ name: "Manager", mode: "ANY", approverIds: [], roleId: "", min: "", max: "" }] })}>New approval map</button>
      </div>
    </div>
  );
  return (
    <div className="card editor">
      <h3>{m.id ? `Approval map ${m.code}` : "New approval map"}</h3>
      <div className="editor-grid">
        <label>Code<input value={m.code} onChange={(e) => setM({ ...m, code: e.target.value.toUpperCase() })} /></label>
        <label>Name<input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} /></label>
        <label>Document type<select value={m.documentType} onChange={(e) => setM({ ...m, documentType: e.target.value })}>{(types || []).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={m.skipRepeatedApprover !== false} onChange={(e) => setM({ ...m, skipRepeatedApprover: e.target.checked })} /><span>Skip a step the same person already approved</span></label>
        <label className="check"><input type="checkbox" checked={m.isActive !== false} onChange={(e) => setM({ ...m, isActive: e.target.checked })} /><span>Active</span></label>
      </div>
      <h4>Steps (in order)</h4>
      {m.steps.map((s: Row, i: number) => (
        <fieldset key={i} className="step-box"><legend>Step {i + 1}</legend>
          <div className="editor-grid">
            <label>Step name<input value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} /></label>
            <label>Approvers by role<select value={s.roleId || ""} onChange={(e) => setStep(i, { roleId: e.target.value ? Number(e.target.value) : "" })}><option value="">—</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
            <label>Who must approve<select value={s.mode} onChange={(e) => setStep(i, { mode: e.target.value })}><option value="ANY">Any one approver</option><option value="ALL">Every listed approver</option></select></label>
            <label>Applies from amount<input inputMode="decimal" placeholder="Any amount" value={s.min} onChange={(e) => setStep(i, { min: e.target.value })} /></label>
            <label>Up to amount<input inputMode="decimal" placeholder="No limit" value={s.max} onChange={(e) => setStep(i, { max: e.target.value })} /></label>
          </div>
          <div className="role-picker"><span className="muted">Named approvers:</span>{users.map((u) => <label key={u.id} className="check"><input type="checkbox" checked={(s.approverIds || []).includes(u.id)} onChange={(e) => setStep(i, { approverIds: e.target.checked ? [...(s.approverIds || []), u.id] : (s.approverIds || []).filter((x: number) => x !== u.id) })} /><span>{u.fullName}</span></label>)}</div>
          {m.steps.length > 1 && <button type="button" className="btn secondary" onClick={() => setM({ ...m, steps: m.steps.filter((_: Row, j: number) => j !== i) })}>Remove step</button>}
        </fieldset>
      ))}
      <button type="button" className="btn secondary" onClick={() => setM({ ...m, steps: [...m.steps, { name: `Step ${m.steps.length + 1}`, mode: "ANY", approverIds: [], roleId: "", min: "", max: "" }] })}>Add step</button>
      {err && <p className="error" role="alert">{err}</p>}
      <div><button className="btn" onClick={save}>Save map</button> <button className="btn secondary" onClick={() => setM(null)}>Cancel</button></div>
    </div>
  );
}

// ---------------------------------------------------------------- my approvals + delegations
export function MyApprovals({ company, data, perform, user, onOpen }: { company: Row; data: Row; perform: Perform; user: Row; onOpen: (table: string, id: number) => void }) {
  const [rows, reload, err] = useLoad<Row[]>(`/approvals/inbox?${qs(company)}`, [data.approvals?.length]);
  const [dels, reloadDels] = useLoad<Row[]>(`/approvals/delegations?${qs(company)}`);
  const [reason, setReason] = useState<Record<number, string>>({}), [e2, setE2] = useState(""), [d, setD] = useState<Row>({ startDate: day() });
  const decide = async (a: Row, decision: string) => { setE2(""); try { await perform(`/actions/approvals/${a.id}/decide`, { decision, reason: reason[a.id] || "" }); reload(); } catch (x: any) { setE2(x.message); } };
  const mine = (rows || []).filter((r) => r.mine), others = (rows || []).filter((r) => !r.mine);
  const table = (list: Row[], act: boolean) => (
    <table className="data-table record-lines"><thead><tr><th>Document</th><th>Type</th><th>Party</th><th className="num">Amount</th><th>Requested</th><th>Waiting at</th>{act && <th>Decision</th>}</tr></thead>
      <tbody>{list.map((a) => <tr key={a.id}><td><button className="link-btn" onClick={() => onOpen(a.table, a.entityId)}>{a.number}</button>{a.outdated && <small className="error"> changed since request</small>}</td><td>{a.typeLabel}</td><td>{a.party}</td><td className="num">{money(a.amountMinor, company.baseCurrency)}</td><td>{a.requestedBy}<br /><small className="muted">{new Date(a.requestedAt).toLocaleString()}</small></td><td>{a.step || "—"}</td>
        {act && <td><input placeholder="Comment (required to reject)" value={reason[a.id] || ""} onChange={(e) => setReason({ ...reason, [a.id]: e.target.value })} aria-label={"Comment for " + a.number} /><div><button className="btn" onClick={() => decide(a, "APPROVE")}>Approve</button> <button className="btn secondary" onClick={() => decide(a, "REJECT")}>Reject</button></div></td>}</tr>)}</tbody></table>
  );
  return (
    <div>
      {(err || e2) && <p className="error" role="alert">{err || e2}</p>}
      <div className="card"><h3>Waiting for my approval ({mine.length})</h3>{mine.length ? table(mine, true) : <p className="muted">Nothing waiting for you.</p>}</div>
      <div className="card"><h3>Other pending approvals ({others.length})</h3>{others.length ? table(others, false) : <p className="muted">None.</p>}</div>
      <div className="card editor"><h3>Delegate my approvals</h3><p>While you are away, someone else can approve on your behalf. Their decisions are recorded as “on behalf of” you.</p>
        <div className="editor-grid">
          <label>Delegate to<select value={d.toUserId || ""} onChange={(e) => setD({ ...d, toUserId: Number(e.target.value) })}><option value="">Choose…</option>{(data.users || []).filter((u: Row) => u.id !== user.id && u.isActive !== false).map((u: Row) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</select></label>
          <label>From<input type="date" value={d.startDate} onChange={(e) => setD({ ...d, startDate: e.target.value })} /></label>
          <label>Until<input type="date" value={d.endDate || ""} onChange={(e) => setD({ ...d, endDate: e.target.value })} /></label>
          <label>Reason<input value={d.reason || ""} onChange={(e) => setD({ ...d, reason: e.target.value })} placeholder="Annual leave" /></label>
        </div>
        <button className="btn" disabled={!d.toUserId} onClick={() => perform("/approvals/delegations", d).then(() => { setD({ startDate: day() }); reloadDels(); }).catch((x) => setE2(x.message))}>Delegate</button>
        {!!(dels || []).length && <table className="data-table record-lines"><thead><tr><th>From</th><th>To</th><th>Period</th><th>Reason</th><th></th></tr></thead><tbody>{(dels || []).map((x) => <tr key={x.id}><td>{userName(data, x.fromUserId)}</td><td>{userName(data, x.toUserId)}</td><td>{x.startDate} → {x.endDate || "open"}</td><td>{x.reason}</td><td>{x.isActive !== false ? <button className="btn secondary" onClick={() => perform(`/approvals/delegations/${x.id}/end`, {}).then(reloadDels)}>End</button> : "Ended"}</td></tr>)}</tbody></table>}
      </div>
    </div>
  );
}
// Approval status and actions inside a document.
const LEGACY: Record<string, (r: Row) => string> = { stockAdjustments: () => "ADJUSTMENT", settlements: (r) => (r.kind === "AP_PAYMENT" ? "PAYMENT" : ""), documents: () => "DOCUMENT", orders: () => "ORDER", expenses: (r) => (r.kind === "BANK" ? "BANK" : "JOURNAL"), cashTransactions: () => "CASH", bankReconciliations: () => "RECONCILIATION" };
export const approvalEntity = (kind: string, r: Row) => (LEGACY[kind] ? LEGACY[kind](r) || null : null);
export function ApprovalPanel({ kind, record, company, data, perform, user }: { kind: string; record: Row; company: Row; data: Row; perform: Perform; user: Row }) {
  const entity = approvalEntity(kind, record)!;
  const [rows, reload] = useLoad<Row[]>(`/approvals/for?${qs(company, `&entityType=${entity}&entityId=${record.id}`)}`, [record.version, data.approvals?.length]);
  const [reason, setReason] = useState(""), [err, setErr] = useState("");
  const current = (rows || []).filter((a) => a.mode === "MAP").sort((a, b) => b.id - a.id)[0];
  const request = async () => { setErr(""); try { await perform("/workflows/approval", { entityType: entity, entityId: record.id }); reload(); } catch (x: any) { setErr(x.message); } };
  const decide = async (decision: string) => { setErr(""); try { await perform(`/actions/approvals/${current.id}/decide`, { decision, reason }); setReason(""); reload(); } catch (x: any) { setErr(x.message); } };
  const draft = ["DRAFT", "SUBMITTED"].includes(record.status) || (entity === "PAYMENT" && record.status === "POSTED" && !record.chequeApproved);
  return (
    <div className="approval-panel">
      {err && <p className="error" role="alert">{err}</p>}
      {!current && <p className="muted">No approval requested. If an approval map applies, posting or confirming will ask for it.</p>}
      {current && (
        <>
          <p>Status: <span className={"status-pill " + (current.status === "APPROVED" || current.status === "CONSUMED" ? "ok" : current.status === "REJECTED" ? "bad" : "warn")}>{current.status}</span> {current.entityVersion !== record.version && current.status !== "CONSUMED" && <small className="error">The document changed after the request: request approval again.</small>}</p>
          {current.chains.map((c: Row) => (
            <div key={c.mapId} className="chain"><strong>{c.mapName}</strong>
              <ol className="steps">{c.steps.map((st: Row, i: number) => <li key={i} className={"step " + st.status.toLowerCase()}><span className="step-name">{st.name}</span> <span className="muted">({st.mode === "ALL" ? "all of" : "any of"} {st.approverIds.map((id: number) => userName(data, id)).join(", ")})</span>
                {st.approvedBy.map((a: Row, j: number) => <div key={j} className="decision">{a.decision === "REJECT" ? "✕" : "✓"} {userName(data, a.userId)}{a.onBehalfOf ? ` on behalf of ${userName(data, a.onBehalfOf)}` : ""}{a.auto ? " (automatic)" : ""} · {new Date(a.date).toLocaleString()}{a.reason ? ` · ${a.reason}` : ""}</div>)}
                <span className="step-status">{st.status === "PENDING" ? "Waiting" : st.status === "APPROVED" ? "Approved" : "Not started"}</span></li>)}</ol></div>
          ))}
          {current.status === "PENDING" && current.createdBy !== user.id && record.createdBy !== user.id && <div><input placeholder="Comment (required to reject)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Approval comment" /> <button className="btn" onClick={() => decide("APPROVE")}>Approve</button> <button className="btn secondary" onClick={() => decide("REJECT")}>Reject</button></div>}
        </>
      )}
      {draft && (!current || ["REJECTED", "CANCELLED"].includes(current.status) || current.entityVersion !== record.version) && <button className="btn" onClick={request}>Request approval</button>}
    </div>
  );
}

// ---------------------------------------------------------------- notifications
export function NotificationBell({ company, onGo }: { company: Row; onGo: (link: string) => void }) {
  const [rows, setRows] = useState<Row[]>([]), [open, setOpen] = useState(false);
  const load = () => api(`/notifications?${qs(company)}`).then(setRows).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [company.id]);
  const unread = rows.filter((r) => !r.read).length;
  const markAll = () => api("/notifications/read", { companyId: company.id, ids: [] }, undefined).then(load).catch(() => {});
  return (
    <div className="bell">
      <button className="bell-btn" aria-label={`Notifications, ${unread} unread`} onClick={() => setOpen(!open)}>🔔{unread > 0 && <span className="bell-count">{unread}</span>}</button>
      {open && (
        <div className="bell-pop" role="dialog" aria-label="Notifications">
          <div className="bell-head"><strong>Notifications</strong>{unread > 0 && <button className="link-btn" onClick={markAll}>Mark all read</button>}</div>
          {!rows.length && <p className="muted">Nothing yet.</p>}
          {rows.slice(0, 20).map((n) => <button key={n.id} className={"bell-item " + (n.read ? "" : "unread")} onClick={() => { setOpen(false); if (n.link) onGo(n.link.replace(/^#/, "")); }}><strong>{n.title}</strong><span>{n.body}</span><small>{new Date(n.createdAt).toLocaleString()}</small></button>)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- automation
export function Automation({ company, data, perform }: { company: Row; data: Row; perform: Perform }) {
  const [catalog] = useLoad<Record<string, string>>("/automation/catalog");
  const [runs, reloadRuns] = useLoad<Row[]>(`/automation/runs?${qs(company)}`);
  const [f, setF] = useState<Row>({ action: "DEPRECIATION", frequency: "MONTHLY", dayOfMonth: 1, dayOfWeek: 1, hour: 6 }), [err, setErr] = useState(""), [msg, setMsg] = useState("");
  const list = (data.automationSchedules || []) as Row[];
  const create = async () => { setErr(""); try { await perform("/data/automationSchedules", { ...f, minimumCashMinor: f.minimumCash ? Math.round(Number(f.minimumCash) * 100) : 0 }); } catch (x: any) { setErr(x.message); } };
  const runNow = async (x: Row) => { setErr(""); setMsg(""); try { const r = await api(`/automation/${x.id}/run`, { companyId: company.id }); setMsg(`${x.name}: ${r.status} — ${r.message}`); reloadRuns(); } catch (e: any) { setErr(e.message); } };
  const toggle = (x: Row) => perform(`/data/automationSchedules/${x.id}`, { isActive: x.isActive === false }, "PATCH").catch((e) => setErr(e.message));
  return (
    <div>
      {err && <p className="error" role="alert">{err}</p>}{msg && <p className="notice" role="status">{msg}</p>}
      <div className="card"><table className="data-table record-lines"><thead><tr><th>Schedule</th><th>When</th><th>Next run</th><th>Last run</th><th></th></tr></thead>
        <tbody>{list.map((x) => <tr key={x.id}><td><strong>{x.name}</strong>{x.isActive === false && <span className="status-pill warn"> Paused</span>}</td><td>{x.frequency === "MONTHLY" ? `Monthly, day ${x.dayOfMonth}` : x.frequency === "WEEKLY" ? `Weekly, ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][x.dayOfWeek]}` : "Daily"} at {String(x.hour).padStart(2, "0")}:00 UTC</td><td>{x.nextRunAt ? new Date(x.nextRunAt).toLocaleString() : ""}</td><td>{x.lastRunAt ? <>{x.lastStatus} · {x.lastMessage}</> : "—"}</td>
          <td><button className="btn secondary" onClick={() => runNow(x)}>Run now</button> <button className="btn secondary" onClick={() => toggle(x)}>{x.isActive === false ? "Resume" : "Pause"}</button></td></tr>)}</tbody></table>
        {!list.length && <p className="muted">No schedules yet.</p>}
      </div>
      <div className="card editor"><h3>New schedule</h3>
        <div className="editor-grid">
          <label>Does<select value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}>{Object.entries(catalog || {}).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>Frequency<select value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option></select></label>
          {f.frequency === "MONTHLY" && <label>Day of month<input type="number" min={1} max={28} value={f.dayOfMonth} onChange={(e) => setF({ ...f, dayOfMonth: Number(e.target.value) })} /></label>}
          {f.frequency === "WEEKLY" && <label>Day of week<select value={f.dayOfWeek} onChange={(e) => setF({ ...f, dayOfWeek: Number(e.target.value) })}>{["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((x, i) => <option key={i} value={i}>{x}</option>)}</select></label>}
          <label>Hour (UTC)<input type="number" min={0} max={23} value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })} /></label>
          {f.action === "LOW_CASH_ALERT" && <label>Minimum cash<input inputMode="decimal" value={f.minimumCash || ""} onChange={(e) => setF({ ...f, minimumCash: e.target.value })} /></label>}
        </div>
        <button className="btn" onClick={create}>Create schedule</button>
      </div>
      <div className="card"><h3>Run history</h3>{!(runs || []).length ? <p className="muted">No runs yet.</p> : <table className="data-table record-lines"><thead><tr><th>When</th><th>Schedule</th><th>Result</th><th>Details</th></tr></thead><tbody>{(runs || []).slice(0, 50).map((r) => <tr key={r.id}><td>{new Date(r.startedAt).toLocaleString()}</td><td>{list.find((x) => x.id === r.scheduleId)?.name || r.action}</td><td><span className={"status-pill " + (r.status === "OK" ? "ok" : r.status === "FAILED" ? "bad" : "")}>{r.status}</span></td><td>{r.message}</td></tr>)}</tbody></table>}</div>
    </div>
  );
}

// ---------------------------------------------------------------- go-live checklist
export function Checklist({ company }: { company: Row }) {
  const [res, reload, err] = useLoad<Row>(`/implementation/checklist?${qs(company)}`, [company.id]);
  if (err) return <p className="error">{err}</p>;
  if (!res) return <p>Loading…</p>;
  const phases = [...new Set(res.steps.map((s: Row) => s.phase))] as string[];
  const pct = Math.round((res.done / res.total) * 100);
  return (
    <div>
      <div className="card"><h3>{company.name}: {res.done} of {res.total} implementation steps done</h3><div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div style={{ width: pct + "%" }} /></div><button className="btn secondary" onClick={reload}>Check again</button></div>
      <div className="phase-grid">{phases.map((p) => (
        <div key={p} className="card"><h3>{p}</h3><ul className="checklist">{res.steps.filter((s: Row) => s.phase === p).map((s: Row) => <li key={s.title} className={s.done ? "done" : ""}><span className="tick" aria-hidden>{s.done ? "✓" : "○"}</span><div><a href={s.link}>{s.title}</a><small>{s.hint}</small></div></li>)}</ul></div>
      ))}</div>
    </div>
  );
}

// ---------------------------------------------------------------- executive dashboard
const months12 = () => { const out: string[] = []; const t = new Date(); t.setUTCDate(1); for (let i = 11; i >= 0; i--) { const x = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1)); out.push(x.toISOString().slice(0, 7)); } return out; };
function Bars({ title, series, months, currency }: { title: string; series: { name: string; values: number[]; color: string }[]; months: string[]; currency: string }) {
  const W = 640, H = 220, pad = 36, bw = (W - pad - 12) / months.length;
  const max = Math.max(1, ...series.flatMap((s) => s.values.map((v) => Math.abs(v))));
  const each = (bw - 6) / series.length;
  return (
    <figure className="chart-card card">
      <figcaption><strong>{title}</strong><span className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H + 28}`} role="img" aria-label={title}>
        {[0, 0.5, 1].map((g) => <line key={g} x1={pad} x2={W - 8} y1={H - g * (H - 16)} y2={H - g * (H - 16)} stroke="var(--line, #e4e7ec)" />)}
        <text x={pad - 4} y={20} textAnchor="end" fontSize="10" fill="#667085">{(max / 100000).toFixed(0)}k</text>
        {months.map((m, i) => <g key={m}>
          {series.map((s, j) => { const v = Math.max(0, s.values[i]); const h = (v / max) * (H - 16); return <rect key={s.name} x={pad + i * bw + 3 + j * each} y={H - h} width={Math.max(2, each - 2)} height={h} rx={3} fill={s.color}><title>{`${s.name} ${m}: ${money(s.values[i], currency)}`}</title></rect>; })}
          <text x={pad + i * bw + bw / 2} y={H + 16} textAnchor="middle" fontSize="10" fill="#667085">{m.slice(5)}/{m.slice(2, 4)}</text>
        </g>)}
      </svg>
    </figure>
  );
}
export function Cockpit({ company, data, allowed }: { company: Row; data: Row; allowed: (id: string) => boolean }) {
  const cur = company.baseCurrency;
  const m = useMemo(() => {
    const months = months12();
    const acc = new Map((data.accounts || []).map((a: Row) => [a.id, a]));
    const rev = months.map(() => 0), cos = months.map(() => 0), opex = months.map(() => 0);
    let cash = 0;
    const cashIds = new Set((data.bankAccounts || []).map((b: Row) => b.glAccountId));
    for (const j of data.journals || []) {
      const i = months.indexOf(String(j.entryDate).slice(0, 7));
      for (const l of j.lines) {
        const a: Row = acc.get(l.accountId) || {};
        const net = (l.debitMinor || 0) - (l.creditMinor || 0);
        if (cashIds.has(l.accountId) || a.isCashAccount) cash += net;
        if (i < 0) continue;
        if (a.accountType === "INCOME") rev[i] -= net;
        else if (a.reportGroup === "COST_OF_SALES" || a.code === "5000") cos[i] += net;
        else if (a.accountType === "EXPENSE") opex[i] += net;
      }
    }
    const gp = rev.map((r, i) => r - cos[i]), np = gp.map((g, i) => g - opex[i]);
    const today = day();
    const ar = (data.documents || []).filter((x: Row) => x.kind === "AR_INVOICE" && x.status === "POSTED" && x.outstandingMinor > 0);
    const ap = (data.documents || []).filter((x: Row) => x.kind === "AP_BILL" && x.status === "POSTED" && x.outstandingMinor > 0);
    const sum = (l: Row[]) => l.reduce((n, x) => n + x.outstandingMinor, 0);
    const overdue = (l: Row[]) => l.filter((x) => (x.dueDate || x.date) < today);
    const stockValue = (data.stocks || []).reduce((n: number, x: Row) => n + (x.valueMinor || 0), 0);
    const low = (data.items || []).filter((it: Row) => Number(it.reorderLevel) > 0 && (data.stocks || []).filter((x: Row) => x.itemId === it.id).reduce((n: number, x: Row) => n + (x.quantity4 || 0), 0) / 10000 < Number(it.reorderLevel));
    const pending = (data.approvals || []).filter((a: Row) => a.status === "PENDING").length;
    const drafts = (data.documents || []).filter((x: Row) => x.status === "DRAFT").length;
    const ytd = (arr: number[]) => arr.slice(-((new Date().getUTCMonth()) + 1)).reduce((a, b) => a + b, 0);
    const last = rev.length - 1;
    const growth = rev[last - 1] ? Math.round(((rev[last] - rev[last - 1]) / Math.abs(rev[last - 1])) * 100) : null;
    return { months, rev, cos, opex, gp, np, cash, ar, ap, sum, overdue, stockValue, low, pending, drafts, ytd, growth, last };
  }, [data]);
  const kpi = (label: string, value: string, sub: string, link: string, tone = "") => <a className={"kpi card " + tone} href={"#" + link}><span>{label}</span><strong>{value}</strong><small>{sub}</small></a>;
  const margin = m.rev[m.last] ? Math.round((m.gp[m.last] / m.rev[m.last]) * 1000) / 10 : 0;
  const alerts: [string, string, string][] = [];
  if (m.overdue(m.ar).length) alerts.push(["Overdue customer invoices", `${m.overdue(m.ar).length} invoices · ${money(m.sum(m.overdue(m.ar)), cur)}`, "ar-ageing"]);
  if (m.overdue(m.ap).length) alerts.push(["Supplier bills past due", `${m.overdue(m.ap).length} bills · ${money(m.sum(m.overdue(m.ap)), cur)}`, "ap-ageing"]);
  if (m.pending) alerts.push(["Approvals waiting", `${m.pending} document(s)`, "my-approvals"]);
  if (m.low.length) alerts.push(["Items below reorder level", m.low.slice(0, 4).map((x: Row) => x.code).join(", ") + (m.low.length > 4 ? "…" : ""), "items"]);
  if (m.drafts) alerts.push(["Unposted draft documents", `${m.drafts} draft(s)`, "ar-invoices"]);
  if (m.cash < 0) alerts.push(["Cash is negative", money(m.cash, cur), "bankAccounts"]);
  return (
    <div className="cockpit">
      <div className="kpi-row">
        {kpi("Revenue this month", money(m.rev[m.last], cur), m.growth == null ? "vs last month: —" : `${m.growth >= 0 ? "▲" : "▼"} ${Math.abs(m.growth)}% vs last month`, "statements?k=profit-loss")}
        {kpi("Gross margin this month", `${margin}%`, `Gross profit ${money(m.gp[m.last], cur)}`, "statements?k=profit-loss")}
        {kpi("Net profit year to date", money(m.ytd(m.np), cur), `Revenue YTD ${money(m.ytd(m.rev), cur)}`, "statements?k=profit-loss", m.ytd(m.np) < 0 ? "bad" : "")}
        {kpi("Cash & bank", money(m.cash, cur), `${(data.bankAccounts || []).length} cash account(s)`, "bankAccounts", m.cash < 0 ? "bad" : "")}
        {kpi("Receivables", money(m.sum(m.ar), cur), `Overdue ${money(m.sum(m.overdue(m.ar)), cur)}`, "ar-ageing", m.overdue(m.ar).length ? "warn" : "")}
        {kpi("Payables", money(m.sum(m.ap), cur), `Overdue ${money(m.sum(m.overdue(m.ap)), cur)}`, "ap-ageing")}
        {kpi("Stock value", money(m.stockValue, cur), `${m.low.length} item(s) below reorder`, "stock-dashboard", m.low.length ? "warn" : "")}
        {kpi("Approvals waiting", String(m.pending), "Open My approvals", "my-approvals", m.pending ? "warn" : "")}
      </div>
      <div className="cockpit-grid">
        <Bars title="Revenue and gross profit, last 12 months" months={m.months} currency={cur} series={[{ name: "Revenue", values: m.rev, color: "#2a78c4" }, { name: "Gross profit", values: m.gp, color: "#1f9d74" }]} />
        <Bars title="Operating expenses and net profit, last 12 months" months={m.months} currency={cur} series={[{ name: "Operating expenses", values: m.opex, color: "#d4822a" }, { name: "Net profit", values: m.np, color: "#7a5cc4" }]} />
        <div className="card alerts"><h3>Needs attention</h3>{!alerts.length ? <p className="muted">Nothing needs attention.</p> : <ul>{alerts.filter(([, , l]) => allowed(l.split("?")[0])).map(([t, d, l]) => <li key={t}><a href={"#" + l}><strong>{t}</strong><span>{d}</span></a></li>)}</ul>}</div>
      </div>
    </div>
  );
}
