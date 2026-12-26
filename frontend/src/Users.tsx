// 2.5: users, the companies each one can open and the roles held there, on one screen.
import React, { useEffect, useMemo, useState } from "react";
import { api, Row } from "./client";
import { MODULE_LABELS, RIGHTS } from "./Platform";

type Grant = { companyId: number; roleIds: number[]; roleCodes: string[]; until?: string };
const initials = (n: string) => n.split(" ").filter(Boolean).map((x) => x[0]).join("").slice(0, 2).toUpperCase();
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);

export function UsersAndRoles({ company, systemAdmin, me, initialTab, onChanged }: { company: Row; systemAdmin: boolean; me: Row; initialTab: "users" | "roles"; onChanged: () => void }) {
  const [tab, setTab] = useState(initialTab), [dir, setDir] = useState<Row | null>(null), [err, setErr] = useState(""), [note, setNote] = useState(""), [open, setOpen] = useState<Row | null>(null);
  useEffect(() => setTab(initialTab), [initialTab]);
  const load = () => api(`/users/directory?companyId=${company.id}`).then(setDir).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [company.id]);
  if (err && !dir) return <p className="error" role="alert">{err}</p>;
  if (!dir) return <p className="muted">Loading…</p>;
  const done = (msg: string) => { setNote(msg); setOpen(null); setErr(""); load(); onChanged(); };
  return (
    <div className="access">
      {!open && <div className="tabs" role="tablist">{([["users", "Users"], ["roles", "Roles"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={"tab " + (tab === k ? "active" : "")} onClick={() => { setTab(k); setNote(""); }}>{l}</button>)}</div>}
      {note && !open && <p className="notice" role="status">{note}</p>}
      {open ? <UserEditor key={open.id || "new"} user={open} dir={dir} company={company} systemAdmin={systemAdmin} me={me} onClose={() => setOpen(null)} onSaved={done} />
        : tab === "users" ? <UserList dir={dir} systemAdmin={systemAdmin} onOpen={(u) => { setNote(""); setOpen(u); }} />
        : <Roles dir={dir} company={company} onChanged={() => { load(); onChanged(); }} />}
    </div>
  );
}

function UserList({ dir, systemAdmin, onOpen }: { dir: Row; systemAdmin: boolean; onOpen: (u: Row) => void }) {
  const [find, setFind] = useState(""), [company, setCompany] = useState(""), [state, setState] = useState("");
  const users = (dir.users as Row[])
    .filter((u) => !find || `${u.fullName} ${u.email}`.toLowerCase().includes(find.toLowerCase()))
    .filter((u) => !company || (company === "none" ? !u.companies.length : u.companies.some((c: Row) => c.companyId === Number(company))))
    .filter((u) => !state || (state === "active") === u.isActive);
  return (
    <div className="card">
      <div className="toolbar-row">
        <input className="search-input" style={{ maxWidth: 280 }} placeholder="Find a user" aria-label="Find a user" value={find} onChange={(e) => setFind(e.target.value)} />
        <select aria-label="Company" value={company} onChange={(e) => setCompany(e.target.value)}><option value="">All companies</option>{dir.companies.map((c: Row) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="none">No company</option></select>
        <select aria-label="Status" value={state} onChange={(e) => setState(e.target.value)}><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select>
        <span style={{ flex: 1 }} />
        {systemAdmin && <button className="btn" onClick={() => onOpen({ companies: [], role: "STAFF", isActive: true })}>New user</button>}
      </div>
      <table className="data-table record-lines users-table">
        <thead><tr><th>User</th><th>Companies and roles</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td><div className="user-cell"><span className="avatar">{initials(u.fullName)}</span><span><strong>{u.fullName}</strong><small>{u.email}</small></span></div></td>
              <td>{u.role === "ADMIN" ? <span className="status-pill ok">System administrator · all companies</span>
                : u.companies.length ? <div className="chips">{u.companies.map((c: Row) => <span key={c.companyId} className="access-tag"><strong>{c.name}</strong>{[...c.roles, ...(c.individualRights.length ? ["Individual rights"] : [])].join(", ") || "No role"}</span>)}</div>
                : <span className="status-pill warn">No company</span>}</td>
              <td>{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "—"}</td>
              <td><span className={"status-pill " + (u.isActive ? "ok" : "")}>{u.isActive ? "Active" : "Inactive"}</span></td>
              <td><button className="btn secondary" aria-label={`Open ${u.fullName}`} onClick={() => onOpen(u)}>Open</button></td>
            </tr>
          ))}
          {!users.length && <tr><td colSpan={5} className="muted">No users match.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function UserEditor({ user, dir, company, systemAdmin, me, onClose, onSaved }: { user: Row; dir: Row; company: Row; systemAdmin: boolean; me: Row; onClose: () => void; onSaved: (msg: string) => void }) {
  const isNew = !user.id;
  const [f, setF] = useState<Row>({ fullName: user.fullName || "", email: user.email || "", role: user.role, isActive: user.isActive, password: "" });
  const start: Grant[] = useMemo(() => user.companies.map((c: Row) => ({ companyId: c.companyId, roleIds: c.roleIds, roleCodes: [], until: c.until || "" })), [user]);
  const [grants, setGrants] = useState<Grant[]>(start), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [find, setFind] = useState("");
  const admin = f.role === "ADMIN", self = me.id === user.id;
  const grantOf = (id: number) => grants.find((g) => g.companyId === id);
  const put = (g: Grant) => setGrants([...grants.filter((x) => x.companyId !== g.companyId), g]);
  const nameOf = (c: Row, g: Grant) => [...c.roles.filter((r: Row) => g.roleIds.includes(r.id)).map((r: Row) => r.name), ...g.roleCodes.map((k) => dir.standardRoles.find((r: Row) => r.code === k)?.name)];
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    for (const g of admin ? [] : grants) {
      const c = dir.companies.find((x: Row) => x.id === g.companyId), rights = user.companies.find((x: Row) => x.companyId === g.companyId)?.individualRights?.length;
      if (!g.roleIds.length && !g.roleCodes.length && !rights) return setErr(`Choose a role in ${c.name}.`);
    }
    setBusy(true);
    try {
      const access = admin ? undefined : grants;
      const body: Row = { companyId: company.id, ...f, access };
      if (!f.password) delete body.password;
      if (isNew) await api("/users", body);
      else if (systemAdmin) await api(`/users/${user.id}`, body, "PATCH");
      else await api(`/users/${user.id}/access`, { companyId: company.id, access: grants });
      const names = admin ? "all companies" : grants.map((g) => dir.companies.find((c: Row) => c.id === g.companyId)?.name).join(", ");
      onSaved(`${f.fullName} saved. ${names ? "Can open: " + names + "." : "No company selected, so this user cannot open anything yet."}`);
    } catch (x: any) { setErr(x.message); setBusy(false); }
  }
  const list = (dir.companies as Row[]).filter((c) => !find || c.name.toLowerCase().includes(find.toLowerCase()));
  return (
    <form className="user-editor" onSubmit={save}>
      <section className="card">
        <h3>{isNew ? "New user" : user.fullName}</h3>
        <div className="editor-grid">
          <label>Full name<input required disabled={!systemAdmin} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} autoFocus={isNew} /></label>
          <label>Email<input required type="email" disabled={!systemAdmin} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" /></label>
          {systemAdmin && <label>{isNew ? "Password" : "New password"}<input type="password" required={isNew} minLength={12} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" /><small className="muted">At least 12 characters</small></label>}
          <label>User type<select disabled={!systemAdmin || self} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="STAFF">Company user</option><option value="ADMIN">System administrator</option></select></label>
          {!isNew && <label>Status<select disabled={!systemAdmin || self} value={f.isActive ? "1" : "0"} onChange={(e) => setF({ ...f, isActive: e.target.value === "1" })}><option value="1">Active</option><option value="0">Inactive</option></select></label>}
        </div>
      </section>
      <section className="card">
        <div className="access-head"><h3>Company access</h3>{!admin && <span className="muted">{grants.length} of {dir.companies.length} companies</span>}<span style={{ flex: 1 }} />{dir.companies.length > 8 && <input className="search-input" style={{ maxWidth: 240 }} placeholder="Find a company" aria-label="Find a company" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
        {admin ? <p className="muted">A system administrator opens every company with full rights.</p> : (
          <table className="data-table record-lines company-access-table">
            <thead><tr><th>Can open</th><th>Company</th><th>Roles</th><th>Access ends</th></tr></thead>
            <tbody>
              {list.map((c) => {
                const g = grantOf(c.id), was = user.companies.find((x: Row) => x.companyId === c.id);
                const missing = (dir.standardRoles as Row[]).filter((r) => !c.roles.some((x: Row) => x.code === r.code) && !g?.roleCodes.includes(r.code));
                return (
                  <tr key={c.id} className={g ? "on" : ""}>
                    <td><label className="switch"><input type="checkbox" aria-label={`Can open ${c.name}`} checked={!!g} onChange={(e) => (e.target.checked ? put({ companyId: c.id, roleIds: was?.roleIds || [], roleCodes: [] }) : setGrants(grants.filter((x) => x.companyId !== c.id)))} /><i /></label></td>
                    <td><strong>{c.name}</strong></td>
                    <td>{!g ? <span className="muted">—</span> : (
                      <div className="role-chips" role="group" aria-label={`Roles in ${c.name}`}>
                        {c.roles.map((r: Row) => { const on = g.roleIds.includes(r.id); return <button type="button" key={r.id} aria-pressed={on} className={"chip" + (on ? " active" : "")} onClick={() => put({ ...g, roleIds: on ? g.roleIds.filter((x) => x !== r.id) : [...g.roleIds, r.id] })}>{r.name}</button>; })}
                        {g.roleCodes.map((k) => <button type="button" key={k} aria-pressed className="chip active" onClick={() => put({ ...g, roleCodes: g.roleCodes.filter((x) => x !== k) })}>{dir.standardRoles.find((r: Row) => r.code === k)?.name}</button>)}
                        {missing.length > 0 && <select aria-label={`Add a standard role in ${c.name}`} value="" onChange={(e) => e.target.value && put({ ...g, roleCodes: [...g.roleCodes, e.target.value] })}><option value="">{c.roles.length || g.roleCodes.length ? "Add role…" : "Choose role…"}</option>{missing.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</select>}
                        {was?.individualRights?.length > 0 && <span className="muted">+ individual rights</span>}
                      </div>)}</td>
                    <td>{g && <input type="date" aria-label={`Access to ${c.name} ends`} value={g.until || ""} onChange={(e) => put({ ...g, until: e.target.value })} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="toolbar-row"><button className="btn" disabled={busy || (!systemAdmin && self) || (!isNew && !f.password && same(grants, start) && f.fullName === user.fullName && f.email === user.email && f.role === user.role && f.isActive === user.isActive)}>{busy ? "Saving…" : isNew ? "Create user" : "Save"}</button><button type="button" className="btn secondary" onClick={onClose}>Back</button>
        {!admin && grants.length > 0 && <span className="muted">{grants.map((g) => { const c = dir.companies.find((x: Row) => x.id === g.companyId); return c ? `${c.name}: ${nameOf(c, g).join(", ") || "no role"}` : ""; }).join(" · ")}</span>}
      </div>
    </form>
  );
}

function Roles({ dir, company, onChanged }: { dir: Row; company: Row; onChanged: () => void }) {
  const [cid, setCid] = useState<number>(dir.companies.some((c: Row) => c.id === company.id) ? company.id : dir.companies[0]?.id);
  const co = dir.companies.find((c: Row) => c.id === cid) || dir.companies[0];
  const [res, setRes] = useState<Row | null>(null), [role, setRole] = useState<Row | null>(null), [err, setErr] = useState(""), [find, setFind] = useState("");
  const load = () => api(`/access?companyId=${cid}`).then(setRes).catch((e) => setErr(e.message));
  useEffect(() => { setRes(null); setRole(null); setErr(""); if (cid) load(); }, [cid]);
  if (!co) return <p className="muted">No companies.</p>;
  const roles = (res?.roles || []) as Row[], users = (res?.users || []) as Row[];
  const membersOf = (id: number) => users.filter((u) => (u.roleIds || []).includes(id)).map((u) => u.id);
  const rightsOf = (r: Row, m: string) => (r.permissions || []).find((p: Row) => p.moduleCode === m) || {};
  const level = (p: Row) => (p.canDelete ? "Full" : p.canApprove ? "Approve" : p.canWrite ? "Edit" : p.canRead ? "View" : "");
  async function saveRole() {
    setErr("");
    try {
      const body: Row = { ...role!, companyId: cid, code: role!.code || String(role!.name || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) };
      delete body.members;
      const saved: Row = await api(role!.id ? `/data/roles/${role!.id}` : "/data/roles", body, role!.id ? "PATCH" : "POST");
      await api(`/access/roles/${saved.id}/members`, { companyId: cid, userIds: role!.members || [] });
      setRole(null); load(); onChanged();
    } catch (x: any) { setErr(x.message); }
  }
  return (
    <>
      {err && <p className="error" role="alert">{err}</p>}
      {!role && (
        <>
          <div className="toolbar-row">
            <select aria-label="Company" value={cid} onChange={(e) => setCid(Number(e.target.value))}>{dir.companies.map((c: Row) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <span style={{ flex: 1 }} />
            {res && !roles.some((r) => r.isSystem) && <button className="btn secondary" onClick={() => api("/access/seed-roles", { companyId: cid }).then(() => { load(); onChanged(); }).catch((e) => setErr(e.message))}>Add standard roles</button>}
            <button className="btn" onClick={() => setRole({ code: "", name: "", description: "", permissions: [], members: [] })}>New role</button>
          </div>
          {res && !roles.length && <div className="empty-state"><strong>No roles in {co.name}</strong><span>Create a role or add the standard roles.</span></div>}
          <div className="role-cards">
            {roles.map((r) => {
              const mem = membersOf(r.id), rights = MODULE_LABELS.map(([m, l]) => [l, level(rightsOf(r, m))]).filter(([, v]) => v);
              return (
                <article key={r.id} className={"role-card" + (r.isActive === false ? " inactive" : "")}>
                  <header><h3>{r.name}</h3><span className="pill">{mem.length} {mem.length === 1 ? "user" : "users"}</span></header>
                  {r.description && <p className="muted">{r.description}</p>}
                  <div className="chips">{rights.length ? rights.slice(0, 8).map(([l, v]) => <span key={l} className="access-tag">{l} · {v}</span>) : <span className="muted">No rights yet</span>}{rights.length > 8 && <span className="access-tag">+{rights.length - 8}</span>}</div>
                  <div className="avatars">{users.filter((u) => mem.includes(u.id)).slice(0, 6).map((u) => <span key={u.id} className="avatar" title={u.fullName}>{initials(u.fullName)}</span>)}</div>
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
      {role && (
        <div className="card editor role-editor">
          <div className="editor-grid">
            <label>Role name<input value={role.name} onChange={(e) => setRole({ ...role, name: e.target.value })} autoFocus /></label>
            <label>Description<input value={role.description || ""} onChange={(e) => setRole({ ...role, description: e.target.value })} /></label>
            <label>Status<select value={role.isActive === false ? "0" : "1"} onChange={(e) => setRole({ ...role, isActive: e.target.value === "1" })}><option value="1">Active</option><option value="0">Inactive</option></select></label>
          </div>
          <div className="role-editor-cols">
            <section>
              <h3>Rights in {co.name}</h3>
              <table className="data-table record-lines"><thead><tr><th>Area</th>{RIGHTS.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
                <tbody>{MODULE_LABELS.map(([m, l]) => {
                  const p = rightsOf(role, m);
                  const set = (k: string, v: boolean) => {
                    const next: Row = { ...p, moduleCode: m, [k]: v };
                    if (k !== "canRead" && v) next.canRead = true;
                    if (k === "canRead" && !v) Object.assign(next, { canWrite: false, canApprove: false, canDelete: false });
                    setRole({ ...role, permissions: [...(role.permissions || []).filter((x: Row) => x.moduleCode !== m), next] });
                  };
                  return <tr key={m}><td>{l}</td>{RIGHTS.map(([k]) => <td key={k}><input type="checkbox" aria-label={`${l} ${k}`} checked={!!p[k]} onChange={(e) => set(k, e.target.checked)} /></td>)}</tr>;
                })}</tbody></table>
            </section>
            <section>
              <h3>Users with this role</h3>
              <input className="search-input" placeholder="Find a user" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a user" />
              <div className="member-list">
                {users.filter((u) => !u.systemAdmin && u.isActive).filter((u) => !find || `${u.fullName} ${u.email}`.toLowerCase().includes(find.toLowerCase())).map((u) => (
                  <label key={u.id} className="member"><input type="checkbox" checked={(role.members || []).includes(u.id)} onChange={(e) => setRole({ ...role, members: e.target.checked ? [...(role.members || []), u.id] : (role.members || []).filter((x: number) => x !== u.id) })} /><span><strong>{u.fullName}</strong><small>{u.email}</small></span></label>
                ))}
                {!users.some((u) => !u.systemAdmin) && <span className="muted">No users yet.</span>}
              </div>
            </section>
          </div>
          <div className="toolbar-row"><button className="btn" onClick={saveRole}>Save role</button><button className="btn secondary" onClick={() => setRole(null)}>Cancel</button></div>
        </div>
      )}
    </>
  );
}

// On the new-company form: who will be able to open the company, and in which role.
export function CompanyPeople({ companyId, value, onChange }: { companyId: number; value: Row[]; onChange: (v: Row[]) => void }) {
  const [dir, setDir] = useState<Row | null>(null);
  useEffect(() => { if (companyId) api(`/users/directory?companyId=${companyId}`).then(setDir).catch(() => setDir(null)); }, [companyId]);
  const users = ((dir?.users || []) as Row[]).filter((u) => u.role !== "ADMIN" && u.isActive);
  if (!users.length) return null;
  const roleOf = (id: number) => value.find((x) => x.userId === id)?.roleCodes?.[0] || "";
  return (
    <div className="company-people">
      <h3>Users</h3>
      <table className="data-table record-lines"><thead><tr><th>User</th><th>Role in the new company</th></tr></thead>
        <tbody>{users.map((u) => <tr key={u.id}><td><div className="user-cell"><span className="avatar">{initials(u.fullName)}</span><span><strong>{u.fullName}</strong><small>{u.email}</small></span></div></td>
          <td><select aria-label={`Role for ${u.fullName}`} value={roleOf(u.id)} onChange={(e) => onChange([...value.filter((x) => x.userId !== u.id), ...(e.target.value ? [{ userId: u.id, roleCodes: [e.target.value] }] : [])])}><option value="">No access</option>{dir!.standardRoles.map((r: Row) => <option key={r.code} value={r.code}>{r.name}</option>)}</select></td></tr>)}</tbody></table>
    </div>
  );
}
