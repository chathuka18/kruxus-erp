// KRUXUS 2.0 platform services: tenants (one database per client), roles and
// company access, feature switches, approval maps with delegation, in-app
// notifications, automation schedules, opening-balance imports and the
// implementation (go-live) checklist.
import * as amap from "./accounts-map.js";
import bcrypt from "bcryptjs";
import { connect, systemDb, systemDbName, inTenant, currentTenant, indexes, Store, fail, transaction } from "./db.js";
import { seedCompany } from "./setup.js";
import * as d from "./domain.js";
import { nextNumber } from "./numbering.js";
import * as automations from "./automations.js";
import { num, positive, text, date, localDay, zoneOffset } from "./values.js";

const iso = (x) => String(x || "").slice(0, 10);
const todayIso = () => localDay();

// ================================================================ tenants
const MAIN = () => ({ code: "main", name: "Main tenant", dbName: systemDbName(), status: "ACTIVE", isMain: true });
export async function findTenant(code) {
  const c = String(code || "main").trim().toLowerCase();
  if (c === "main") return MAIN();
  const t = await (await systemDb()).collection("tenants").findOne({ code: c }, { projection: { _id: 0 } });
  if (!t) fail("Unknown tenant. Check the tenant code with your administrator.", 401);
  if (t.status !== "ACTIVE") fail("This tenant is suspended. Contact your service provider.", 403);
  if (t.validUntil && t.validUntil < todayIso()) fail(`The licence for this tenant ended on ${t.validUntil}. Contact your service provider.`, 403);
  return t;
}
// ---- licence: what the provider allows a tenant (main tenant: everything)
export async function licence() {
  const t = await findTenant(currentTenant());
  return { plan: t.plan || "UNLIMITED", features: Array.isArray(t.licensedFeatures) ? t.licensedFeatures : null, maxCompanies: Number(t.maxCompanies || 0), maxUsers: Number(t.maxUsers || 0), validUntil: t.validUntil || null };
}
// 2.3: Sales, Purchasing and Banking became switchable in 2.3; a licence written
// before then (listing none of them) keeps them.
const CORE_23 = ["enableSales", "enablePurchasing", "enableBanking"];
export const licensed = (lic, key) => !lic.features || lic.features.includes(key) || (CORE_23.includes(key) && !lic.features.some((k) => CORE_23.includes(k)));
export async function setLicence(code, b) {
  if (code === "main") fail("The main tenant has no licence limits");
  const keys = FEATURES.map(([k]) => k);
  const patch = {};
  if (b.licensedFeatures !== undefined) {
    if (b.licensedFeatures !== null && (!Array.isArray(b.licensedFeatures) || b.licensedFeatures.some((k) => !keys.includes(k)))) fail("Unknown feature in the licence");
    patch.licensedFeatures = b.licensedFeatures;
  }
  for (const k of ["maxCompanies", "maxUsers"]) if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isInteger(n) || n < 0) fail(`${k} must be 0 (unlimited) or more`); patch[k] = n; }
  if (b.validUntil !== undefined) patch.validUntil = b.validUntil ? date(String(b.validUntil).slice(0, 10)) : null;
  if (b.plan !== undefined) patch.plan = String(b.plan).slice(0, 40);
  const r = await (await systemDb()).collection("tenants").findOneAndUpdate({ code }, { $set: { ...patch, updatedAt: new Date().toISOString() } }, { returnDocument: "after", projection: { _id: 0 } });
  if (!r) fail("Tenant not found", 404);
  return r;
}
export async function checkLimit(db, what) {
  const lic = await licence();
  const max = what === "companies" ? lic.maxCompanies : lic.maxUsers;
  if (!max) return;
  const n = what === "companies" ? await db.collection("companies").countDocuments({}) : (await db.collection("users").find({}).toArray()).filter((u) => u.isActive !== false).length;
  if (n >= max) fail(`Your licence allows ${max} ${what}. Contact your service provider to extend it.`, 403);
}
export async function allTenants() {
  const rows = await (await systemDb()).collection("tenants").find({}, { projection: { _id: 0 } }).sort({ code: 1 }).toArray();
  return [MAIN(), ...rows];
}
export async function listTenants() {
  const out = [];
  for (const t of await allTenants()) {
    const stats = await inTenant(t, async () => {
      const { db } = await connect();
      return { companies: await db.collection("companies").countDocuments({}), users: await db.collection("users").countDocuments({ isActive: { $ne: false } }) };
    });
    out.push({ ...t, ...stats });
  }
  return out;
}
export async function createTenant(b, actor) {
  const code = String(b.code || "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9]{1,19}$/.test(code) || code === "main") fail("Tenant code: 2–20 letters or digits, starting with a letter (not 'main')");
  const name = text(b.name, "Tenant name", 120);
  const email = text(b.adminEmail, "Administrator email", 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail("Enter a valid administrator email");
  const password = String(b.adminPassword || "");
  if (password.length < 12) fail("The administrator password needs at least 12 characters");
  const companyName = text(b.companyName || name, "First company name", 120);
  const currency = String(b.baseCurrency || "LKR").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) fail("Currency must be a 3-letter code");
  const sys = await systemDb();
  if (await sys.collection("tenants").findOne({ code })) fail("That tenant code is already used", 409);
  const keys = FEATURES.map(([k]) => k);
  const licensedFeatures = Array.isArray(b.licensedFeatures) ? b.licensedFeatures.filter((k) => keys.includes(k)) : null;
  const tenant = { code, name, dbName: `${systemDbName()}_${code}`.slice(0, 60), status: "ACTIVE", contactEmail: email, plan: String(b.plan || "STANDARD"), licensedFeatures, maxCompanies: Number(b.maxCompanies || 0), maxUsers: Number(b.maxUsers || 0), validUntil: b.validUntil ? String(b.validUntil).slice(0, 10) : null, createdAt: new Date().toISOString(), createdBy: actor?.email || "system", ...(b.purpose === "TEST" ? { purpose: "TEST" } : {}) };
  await sys.collection("tenants").insertOne({ ...tenant });
  try {
    await inTenant(tenant, () => initialiseDatabase({ email, password, fullName: String(b.adminName || "Tenant administrator"), companyName, currency, setupMode: b.setupMode === "STANDARD" ? "STANDARD" : "CLEAN" }));
  } catch (e) {
    await sys.collection("tenants").deleteOne({ code });
    throw e;
  }
  return tenant;
}
export async function setTenantStatus(code, status) {
  if (code === "main") fail("The main tenant cannot be suspended");
  if (!["ACTIVE", "SUSPENDED"].includes(status)) fail("Status must be ACTIVE or SUSPENDED");
  const sys = await systemDb();
  const r = await sys.collection("tenants").findOneAndUpdate({ code }, { $set: { status, updatedAt: new Date().toISOString() } }, { returnDocument: "after", projection: { _id: 0 } });
  if (!r) fail("Tenant not found", 404);
  return r;
}
// Only a tenant created for testing can ever be removed, with its database. Client tenants are suspended, never deleted.
export async function removeTestTenant(code) {
  const sys = await systemDb(), t = await sys.collection("tenants").findOne({ code });
  if (!t) fail("Tenant not found", 404);
  if (t.purpose !== "TEST" || t.dbName === systemDbName()) fail("Only a test tenant can be removed. Suspend a client tenant instead", 409);
  await inTenant(t, async () => { const { db } = await connect(); if (db.databaseName !== t.dbName && process.env.NODE_ENV !== "test") fail("Tenant database mismatch", 500); await db.dropDatabase(); });
  await sys.collection("tenants").deleteOne({ code });
  return { code, removed: true };
}
// A brand-new tenant database: indexes, first administrator and first company.
export async function initialiseDatabase({ email, password, fullName, companyName, currency, setupMode = "CLEAN" }) {
  const { client, db } = await connect();
  await indexes(db);
  const session = client.startSession();
  try {
    return await session.withTransaction(async () => {
      if (await db.collection("users").countDocuments({}, { session })) fail("This tenant database is already initialised", 409);
      await db.collection("users").insertOne({ id: 1, email, fullName, passwordHash: await bcrypt.hash(password, 12), role: "ADMIN", isActive: true, tokenVersion: 1, permissions: [], companyRoles: [] }, { session });
      await db.collection("globalCounters").insertOne({ _id: "users", value: 1 }, { session });
      await db.collection("globalCounters").insertOne({ _id: "companies", value: 1 }, { session });
      await seedCompany(db, session, 1, 1, companyName, currency, setupMode);
      return { initialized: true };
    });
  } finally {
    await session.endSession();
  }
}
// Run `work(s)` for every active company of every tenant (scheduler, cron).
export async function forEveryCompany(work) {
  const results = [];
  for (const t of await allTenants()) {
    if (t.status !== "ACTIVE") continue;
    await inTenant(t, async () => {
      const { db } = await connect();
      for (const company of await db.collection("companies").find({}).toArray()) {
        try {
          results.push({ tenant: t.code, companyId: company.id, ...(await work(db, company, t)) });
        } catch (e) {
          results.push({ tenant: t.code, companyId: company.id, error: e.message });
        }
      }
    });
  }
  return results;
}

// ================================================================ roles and access
const MODULES = ["SALES", "PURCHASES", "INVENTORY", "ACCOUNTING", "BANKING", "FINANCE", "ASSETS", "CONTROLS", "REPAIRS", "REPORTS", "POS", "PROJECTS"];
const P = (spec) => {
  // spec: { MODULE: "RWAD" } letters = read / write / approve / delete
  return Object.entries(spec).map(([moduleCode, f]) => ({ moduleCode, canRead: f.includes("R"), canWrite: f.includes("W"), canApprove: f.includes("A"), canDelete: f.includes("D"), ...(moduleCode === "BANKING" ? { bankRole: f.includes("A") ? (f.includes("D") ? "FINANCE_MANAGER" : "SUPERVISOR") : f.includes("W") ? "CLERK" : "AUDITOR" } : {}) }));
};
const ALL = (f) => Object.fromEntries(MODULES.map((m) => [m, f]));
export const ROLE_TEMPLATES = [
  ["COMPANY_ADMIN", "Company administrator", "Full rights in the company, including users, roles, approval maps and settings.", ALL("RWAD")],
  ["FINANCE_MANAGER", "Finance manager", "Approves and posts finance documents, closes periods, manages banking and fixed assets.", { ACCOUNTING: "RWAD", FINANCE: "RWAD", BANKING: "RWAD", ASSETS: "RWAD", REPORTS: "RWAD", SALES: "RWA", PURCHASES: "RWA", INVENTORY: "RA", PROJECTS: "R", CONTROLS: "R" }],
  ["ACCOUNTANT", "Accountant", "Prepares journals, bills, invoices, cash transactions and reconciliations; cannot approve.", { ACCOUNTING: "RW", FINANCE: "RW", BANKING: "RW", ASSETS: "RW", SALES: "RW", PURCHASES: "RW", REPORTS: "R", INVENTORY: "R" }],
  ["AP_CLERK", "AP clerk", "Enters supplier bills, debit memos and payment drafts.", { PURCHASES: "RW", ACCOUNTING: "R", REPORTS: "R" }],
  ["AR_CLERK", "AR clerk", "Enters customer invoices, credit memos and receipts.", { SALES: "RW", ACCOUNTING: "R", REPORTS: "R" }],
  ["PURCHASING_OFFICER", "Purchasing officer", "Requisitions, quotations and purchase orders.", { PURCHASES: "RW", INVENTORY: "R", REPORTS: "R" }],
  ["PURCHASING_MANAGER", "Purchasing manager", "Approves requisitions and purchase orders.", { PURCHASES: "RWA", INVENTORY: "R", REPORTS: "R" }],
  ["STORE_KEEPER", "Store keeper", "Goods receipts against purchase orders, bin moves, transfers and stock counts. Sees purchase orders to receive them, not supplier bills or payments.", { INVENTORY: "RW", REPORTS: "R" }],
  ["CASHIER", "Cashier (POS)", "Opens and closes a POS session, sells and takes returns. Sees customers and stock, not supplier bills, banking or financial reports.", { POS: "RW", SALES: "RW", INVENTORY: "R" }],
  ["PRODUCTION_OFFICER", "Production officer", "Production batches, material issues and completions.", { INVENTORY: "RW", REPORTS: "R" }],
  ["SALES_OFFICER", "Sales officer", "Quotations, sales orders and invoices.", { SALES: "RW", INVENTORY: "R", REPORTS: "R" }],
  ["PROJECT_MANAGER", "Project manager", "Jobs, budgets, timesheets and job approvals.", { PROJECTS: "RWA", REPORTS: "R", PURCHASES: "R" }],
  ["AUDITOR", "Auditor (read only)", "Reads everything, changes nothing.", ALL("R")],
];
// 2.2.2: system roles whose rights were narrowed; updated only if nobody edited them.
const OLD_TEMPLATES = { FINANCE_MANAGER: { ACCOUNTING: "RWAD", FINANCE: "RWAD", BANKING: "RWAD", ASSETS: "RWAD", REPORTS: "RWAD", SALES: "RWA", PURCHASES: "RWA", INVENTORY: "R", PROJECTS: "R", CONTROLS: "R" }, STORE_KEEPER: { INVENTORY: "RW", PURCHASES: "R", REPORTS: "R" } };
const sameRights = (a, b) => JSON.stringify([...a].sort((x, y) => x.moduleCode.localeCompare(y.moduleCode))) === JSON.stringify([...b].sort((x, y) => x.moduleCode.localeCompare(y.moduleCode)));
export async function seedRoles(s) {
  const have = await s.all("roles");
  for (const [code, , description, spec] of ROLE_TEMPLATES) {
    const r = have.find((x) => x.code === code && x.isSystem);
    if (r && OLD_TEMPLATES[code] && sameRights(r.permissions || [], P(OLD_TEMPLATES[code]))) await s.set("roles", r.id, { permissions: P(spec), description });
  }
  const added = [];
  for (const [code, name, description, spec] of ROLE_TEMPLATES) {
    if (have.some((r) => r.code === code)) continue;
    added.push(await s.add("roles", { code, name, description, permissions: P(spec), isSystem: true, isActive: true }));
  }
  return added;
}
function cleanPermissions(rows) {
  if (!Array.isArray(rows)) fail("Permissions must be a list");
  const out = new Map();
  for (const p of rows) {
    if (!MODULES.includes(p.moduleCode)) fail(`Unknown module ${p.moduleCode}`);
    const any = p.canRead || p.canWrite || p.canApprove || p.canDelete;
    if (!any) continue;
    out.set(p.moduleCode, { moduleCode: p.moduleCode, canRead: true, canWrite: !!p.canWrite, canApprove: !!p.canApprove, canDelete: !!p.canDelete, ...(p.moduleCode === "BANKING" ? { bankRole: ["CLERK", "SUPERVISOR", "FINANCE_MANAGER", "AUDITOR"].includes(p.bankRole) ? p.bankRole : p.canApprove ? "SUPERVISOR" : p.canWrite ? "CLERK" : "AUDITOR" } : {}) });
  }
  return [...out.values()];
}
export async function saveRole(s, b, old) {
  if (old?.isSystem && b.code && b.code !== old.code) fail("A predefined role keeps its code");
  const row = {
    code: text(b.code ?? old?.code, "Role code", 40).toUpperCase().replace(/\s+/g, "_"),
    name: text(b.name ?? old?.name, "Role name", 120),
    description: String(b.description ?? old?.description ?? "").slice(0, 500),
    permissions: cleanPermissions(b.permissions ?? old?.permissions ?? []),
    isActive: b.isActive ?? old?.isActive ?? true,
  };
  if (!old && (await s.all("roles", { code: row.code })).length) fail("A role with this code exists");
  const saved = old ? await s.set("roles", old.id, row) : await s.add("roles", { ...row, isSystem: false });
  await s.audit(old ? "ROLE_CHANGED" : "ROLE_CREATED", saved.id, { code: row.code });
  return saved;
}
// Effective permissions = the user's direct permissions OR the rights of every
// role assigned to the user in that company.
// access given to a date, such as an external auditor's, stops by itself after it
export const activeRoles = (user) => (user.companyRoles || []).filter((x) => x.roleIds?.length && !(x.until && x.until < localDay()));
export async function effectivePermissions(db, user) {
  const direct = user.permissions || [];
  const assignments = activeRoles(user);
  if (!assignments.length) return direct;
  const want = new Set(assignments.flatMap((a) => a.roleIds.map((id) => `${a.companyId}:${id}`)));
  const roles = (await db.collection("roles").find({ companyId: { $in: assignments.map((a) => a.companyId) } }).toArray()).filter((r) => r.isActive !== false && want.has(`${r.companyId}:${r.id}`));
  const merged = new Map();
  const RANK = { AUDITOR: 0, CLERK: 1, SUPERVISOR: 2, FINANCE_MANAGER: 3 };
  const add = (companyId, p) => {
    const k = `${companyId}:${p.moduleCode}`;
    const m = merged.get(k) || { companyId, moduleCode: p.moduleCode, canRead: false, canWrite: false, canApprove: false, canDelete: false };
    for (const f of ["canRead", "canWrite", "canApprove", "canDelete"]) m[f] = m[f] || !!p[f];
    if (p.moduleCode === "BANKING" && (RANK[p.bankRole] ?? -1) > (RANK[m.bankRole] ?? -1)) m.bankRole = p.bankRole;
    merged.set(k, m);
  };
  for (const p of direct) add(p.companyId, p);
  for (const r of roles) for (const p of r.permissions || []) add(r.companyId, p);
  return [...merged.values()];
}
// 2.5: access is kept on the user, company by company. `access` is the full list of
// companies the person may open and the roles held in each. A role may be named by id or,
// for a company that has no roles yet, by the code of a standard role, which is then created.
export async function roleFor(s, code) {
  const have = (await s.all("roles", { code })).find((r) => r.isActive !== false);
  if (have) return have.id;
  const t = ROLE_TEMPLATES.find((x) => x[0] === code) || fail(`Unknown role ${code}`);
  return (await s.add("roles", { code, name: t[1], description: t[2], permissions: P(t[3]), isSystem: true, isActive: true })).id;
}
export async function setUserAccess(s, storeOf, actor, userId, access, { onlyListed = false } = {}) {
  const users = s.db.collection("users"), companies = s.db.collection("companies"), opt = { session: s.session };
  const target = (await users.findOne({ id: positive(userId, "User") }, opt)) || fail("User not found", 404);
  if (!Array.isArray(access)) fail("Company access must be a list");
  const all = await companies.find({}, opt).toArray();
  const mayManage = (id) => actor.role === "ADMIN" || (actor.permissions || []).some((p) => p.companyId === id && p.moduleCode === "CONTROLS" && p.canApprove);
  if (actor.role !== "ADMIN" && actor.id === target.id) fail("You cannot change your own access", 403);
  const wanted = new Map(), until = new Map(), ends = new Map((target.companyRoles || []).map((x) => [x.companyId, x.until || null]));
  for (const g of access) {
    const id = Number(g.companyId), c = all.find((x) => x.id === id);
    if (!c) fail(`Company ${g.companyId} not found`, 404);
    if (!mayManage(id)) fail(`You do not administer ${c.name}`, 403);
    if (wanted.has(id)) fail(`${c.name} is listed twice`);
    const cs = storeOf(id), roleIds = [];
    for (const r of g.roleIds || []) roleIds.push((await d.active(cs, "roles", Number(r))).id);
    for (const code of g.roleCodes || []) roleIds.push(await roleFor(cs, String(code)));
    if (!roleIds.length && target.role !== "ADMIN" && !(target.permissions || []).some((p) => p.companyId === id)) fail(`Choose at least one role in ${c.name}`);
    wanted.set(id, [...new Set(roleIds)]);
    until.set(id, g.until ? date(String(g.until)) : null);
  }
  const before = new Map((target.companyRoles || []).map((x) => [x.companyId, x.roleIds]));
  const companyRoles = [], changes = [];
  let permissions = target.permissions || [];
  for (const c of all) {
    const member = (c.memberIds || []).includes(target.id), keep = !mayManage(c.id) || (onlyListed && !wanted.has(c.id));
    if (keep) { if (before.has(c.id)) companyRoles.push({ companyId: c.id, roleIds: before.get(c.id), ...(ends.get(c.id) ? { until: ends.get(c.id) } : {}) }); continue; }
    if (wanted.has(c.id)) {
      const roleIds = wanted.get(c.id);
      if (roleIds.length) companyRoles.push({ companyId: c.id, roleIds, ...(until.get(c.id) ? { until: until.get(c.id) } : {}) });
      if (!member) await companies.updateOne({ id: c.id }, { $addToSet: { memberIds: target.id } }, opt);
      if (!member || JSON.stringify([...(before.get(c.id) || [])].sort()) !== JSON.stringify([...roleIds].sort()) || (ends.get(c.id) || null) !== until.get(c.id)) changes.push({ companyId: c.id, roleIds, note: `Roles: ${(await storeOf(c.id).all("roles")).filter((r) => roleIds.includes(r.id)).map((r) => r.name).join(", ") || "none"}${until.get(c.id) ? `, until ${until.get(c.id)}` : ""}` });
    } else if (target.role !== "ADMIN") {
      permissions = permissions.filter((p) => p.companyId !== c.id);
      if (member) { await companies.updateOne({ id: c.id }, { $pull: { memberIds: target.id } }, opt); changes.push({ companyId: c.id, removed: true }); }
    }
  }
  await users.updateOne({ id: target.id }, { $set: { companyRoles, permissions } }, opt);
  for (const x of changes) await storeOf(x.companyId).audit("USER_ACCESS_CHANGED", target.id, x);
  return { id: target.id, companyRoles };
}
// Used by one company's screens and the older API: only the open company changes.
export async function setAccess(s, userId, b, actor = { role: "ADMIN" }, storeOf = () => s) {
  if (b.access !== false) {
    const r = await setUserAccess(s, storeOf, actor, userId, [{ companyId: s.companyId, roleIds: b.roleIds || [], roleCodes: b.roleCodes, until: b.until }], { onlyListed: true });
    return { id: r.id, access: true, roleIds: r.companyRoles.find((x) => x.companyId === s.companyId)?.roleIds || [] };
  }
  const t = (await s.db.collection("users").findOne({ id: positive(userId, "User") }, { session: s.session })) || fail("User not found", 404);
  if (t.role === "ADMIN") fail("A system administrator always has access to every company");
  const keep = [];
  for (const c of await s.db.collection("companies").find({ memberIds: t.id }, { session: s.session }).toArray()) if (c.id !== s.companyId && (actor.role === "ADMIN" || (actor.permissions || []).some((p) => p.companyId === c.id && p.moduleCode === "CONTROLS" && p.canApprove))) { const has = (t.companyRoles || []).find((x) => x.companyId === c.id); keep.push({ companyId: c.id, roleIds: has?.roleIds || [], until: has?.until }); }
  await setUserAccess(s, storeOf, actor, userId, keep);
  return { id: t.id, access: false, roleIds: [] };
}
// Every user with the companies and roles they hold, and every company with its roles.
export async function directory(db, storeOf, actor) {
  const mayManage = (id) => actor.role === "ADMIN" || (actor.permissions || []).some((p) => p.companyId === id && p.moduleCode === "CONTROLS" && p.canApprove);
  const companies = (await db.collection("companies").find({}).toArray()).filter((c) => mayManage(c.id));
  const roles = await db.collection("roles").find({ companyId: { $in: companies.map((c) => c.id) } }).toArray();
  const users = await db.collection("users").find({}, { projection: { _id: 0, passwordHash: 0 } }).toArray();
  return {
    standardRoles: ROLE_TEMPLATES.map(([code, name, description]) => ({ code, name, description })),
    companies: companies.map((c) => ({ id: c.id, code: c.code, name: c.name, roles: roles.filter((r) => r.companyId === c.id && r.isActive !== false).map((r) => ({ id: r.id, code: r.code, name: r.name })) })),
    users: users.map((u) => ({
      id: u.id, email: u.email, fullName: u.fullName, role: u.role, isActive: u.isActive !== false, lastLoginAt: u.lastLoginAt || null,
      companies: companies.filter((c) => u.role === "ADMIN" || (c.memberIds || []).includes(u.id)).map((c) => {
        const roleIds = (u.companyRoles || []).find((x) => x.companyId === c.id)?.roleIds || [];
        return { companyId: c.id, name: c.name, roleIds, until: (u.companyRoles || []).find((x) => x.companyId === c.id)?.until || "", roles: roleIds.map((id) => roles.find((r) => r.companyId === c.id && r.id === id)?.name).filter(Boolean), individualRights: (u.permissions || []).filter((p) => p.companyId === c.id).map((p) => p.moduleCode) };
      }),
    })),
  };
}
// 2.3: role-centred access. Members of a company role have access to that
// company; removing someone from their last role there removes the access.
export async function setRoleMembers(s, roleId, userIds) {
  const role = await d.active(s, "roles", Number(roleId));
  const want = new Set((userIds || []).map(Number).filter(Boolean));
  const users = await s.db.collection("users").find({}, { session: s.session }).toArray();
  const company = await s.db.collection("companies").findOne({ id: s.companyId }, { session: s.session });
  const members = new Set(company.memberIds || []);
  const changed = [];
  for (const u of users) {
    const mine = (u.companyRoles || []).find((x) => x.companyId === s.companyId);
    const has = !!mine?.roleIds?.includes(role.id);
    const should = want.has(u.id);
    if (has === should) continue;
    if (should && u.isActive === false) fail(`${u.fullName} is inactive`);
    const roleIds = should ? [...new Set([...(mine?.roleIds || []), role.id])] : (mine?.roleIds || []).filter((x) => x !== role.id);
    const others = (u.companyRoles || []).filter((x) => x.companyId !== s.companyId);
    const keep = roleIds.length || u.role === "ADMIN" || (u.permissions || []).some((p) => p.companyId === s.companyId);
    await s.db.collection("users").updateOne({ id: u.id }, { $set: { companyRoles: roleIds.length ? [...others, { companyId: s.companyId, roleIds, ...(mine?.until ? { until: mine.until } : {}) }] : others } }, { session: s.session });
    if (keep) members.add(u.id);
    else members.delete(u.id);
    changed.push({ userId: u.id, added: should });
  }
  for (const id of want) if (!users.some((u) => u.id === id)) fail(`User ${id} not found`, 404);
  await s.db.collection("companies").updateOne({ id: s.companyId }, { $set: { memberIds: [...members] } }, { session: s.session });
  await s.audit("ROLE_MEMBERS_CHANGED", role.id, { changed });
  return { id: role.id, members: [...want] };
}
export async function accessMatrix(s) {
  const company = await s.db.collection("companies").findOne({ id: s.companyId });
  const users = await s.db.collection("users").find({}, { projection: { _id: 0, passwordHash: 0 } }).toArray();
  const roles = await s.all("roles");
  return users.map((u) => ({
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    systemAdmin: u.role === "ADMIN",
    isActive: u.isActive !== false,
    access: u.role === "ADMIN" || (company.memberIds || []).includes(u.id),
    roleIds: (u.companyRoles || []).find((x) => x.companyId === s.companyId)?.roleIds || [],
    roles: ((u.companyRoles || []).find((x) => x.companyId === s.companyId)?.roleIds || []).map((id) => roles.find((r) => r.id === id)?.name).filter(Boolean),
    directModules: (u.permissions || []).filter((p) => p.companyId === s.companyId).map((p) => p.moduleCode),
  }));
}

// ================================================================ features
export const FEATURES = [
  ["enableSales", "Sales & receivables", "Customers, quotes, sales orders, invoices, credit notes, receipts.", "SALES"],
  ["enablePurchasing", "Purchasing & payables", "Suppliers, requisitions, purchase orders, bills, debit notes, payments.", "PURCHASES"],
  ["enableBanking", "Cash management & banking", "Bank and cash accounts, cheques, transfers, reconciliation.", "BANKING"],
  ["enableInventory", "Inventory & warehouses", "Stock items, stores, bins, receipts, issues, counts.", "INVENTORY"],
  ["enableManufacturing", "Manufacturing", "Bills of material, production batches, yield and costing.", null],
  ["enableDispatch", "Goods issue notes (dispatch)", "Separate dispatch step after the sales invoice.", null],
  ["enableBatches", "Lot and serial tracking", "Lots and serial numbers on receipts, issues and counts.", null],
  ["enableFixedAssets", "Fixed assets", "Asset register, depreciation, disposals and FA reports.", "ASSETS"],
  ["enableProjects", "Projects & job costing", "Jobs, budgets, IOUs, timesheets, job P&L.", "PROJECTS"],
  ["enablePos", "Point of sale", "Registers, shifts, POS sales and returns.", "POS"],
  ["enableService", "Service & repairs", "Service jobs, parts and warranty claims.", "REPAIRS"],
  ["enableMultiCurrency", "Multi-currency", "Foreign-currency documents, rates and revaluation.", null],
  ["enableBidding", "Supplier quotations & bidding", "RFQs, supplier quotes and award approvals.", null],
  ["enableDeferrals", "Deferred revenue & expense", "Deferral codes and recognition schedules.", null],
  ["enableApprovalMaps", "Approval maps", "Multistage and parallel approvals on documents.", null],
  ["enableAutomation", "Automation schedules", "Scheduled depreciation, recognition, recurring journals, reorder and alerts.", null],
];
const DEFAULT_OFF = new Set(["enableManufacturing", "enableProjects", "enableMultiCurrency"]);
// 2.3: an area needs the areas it posts through.
export const DEPENDS = {
  enablePos: ["enableSales", "enableInventory"],
  enableDispatch: ["enableSales", "enableInventory"],
  enableService: ["enableSales", "enableInventory"],
  enableManufacturing: ["enableInventory"],
  enableBatches: ["enableInventory"],
  enableBidding: ["enablePurchasing"],
};
// A clean company starts with every area off: the top administrator chooses.
const defaultOn = (company, k) => company?.setupMode === "CLEAN" ? false : !DEFAULT_OFF.has(k);
async function companyOf(db, session, companyId) {
  return db.collection("companies").findOne({ id: companyId }, session ? { session } : {});
}
export async function features(s) {
  const c = (await s.all("controlSettings"))[0] || {};
  const lic = await licence();
  const co = await companyOf(s.db, s.session, s.companyId);
  return Object.fromEntries(FEATURES.map(([k]) => [k, licensed(lic, k) && (c[k] ?? defaultOn(co, k))]));
}
export async function disabledModules(db, companyId) {
  const c = (await db.collection("controlSettings").find({ companyId }).toArray())[0] || {};
  const lic = await licence();
  const co = await companyOf(db, null, companyId);
  const off = new Set();
  for (const [k, , , mod] of FEATURES) if (mod && (!licensed(lic, k) || (c[k] ?? defaultOn(co, k)) === false)) off.add(mod);
  return off;
}
export async function setFeatures(s, b) {
  const current = (await s.all("controlSettings"))[0];
  const lic = await licence();
  const now = await features(s);
  const label = Object.fromEntries(FEATURES.map(([k, l]) => [k, l]));
  const patch = {};
  for (const [k] of FEATURES) if (typeof b[k] === "boolean") patch[k] = b[k];
  if (!Object.keys(patch).length) fail("Nothing to change");
  const also = [];
  // switching an area on switches on what it needs; switching an area off switches off what needs it
  let changed = true;
  while (changed) {
    changed = false;
    for (const [k, needs] of Object.entries(DEPENDS)) {
      const on = patch[k] ?? now[k];
      if (on) for (const n of needs) if (!(patch[n] ?? now[n])) {
        if (patch[n] === false) { patch[k] = false; also.push(`${label[k]} off (needs ${label[n]})`); }
        else { patch[n] = true; also.push(`${label[n]} on (needed by ${label[k]})`); }
        changed = true;
      }
    }
  }
  for (const [k, v] of Object.entries(patch)) if (v && !licensed(lic, k)) fail(`${label[k]} is not in your licence. Contact your service provider.`, 403);
  const saved = current ? await s.set("controlSettings", current.id, patch) : await s.add("controlSettings", patch);
  await s.audit("FEATURES_CHANGED", saved.id, { ...patch, also });
  return { id: saved.id, ...(await features(s)), also };
}

// ================================================================ approval maps
// Document types an approval map can govern, how to find the record and the
// figures its conditions use.
export const APPROVAL_TYPES = {
  PURCHASE_ORDER: { label: "Purchase orders", table: "orders", legacy: "ORDER", is: (r) => r.kind === "PURCHASE", amount: (r) => r.totalMinor || 0 },
  SALES_ORDER: { label: "Sales orders", table: "orders", legacy: "ORDER", is: (r) => r.kind === "SALES", amount: (r) => r.totalMinor || 0 },
  AP_BILL: { label: "Supplier bills", table: "documents", legacy: "DOCUMENT", is: (r) => r.kind === "AP_BILL" && !/DEBIT|CREDIT/.test(r.docType || ""), amount: (r) => r.totalMinor || 0 },
  AP_DEBIT: { label: "Supplier debit memos", table: "documents", legacy: "DOCUMENT", is: (r) => r.kind === "AP_BILL" && /DEBIT|CREDIT/.test(r.docType || ""), amount: (r) => r.totalMinor || 0 },
  AR_INVOICE: { label: "Customer invoices", table: "documents", legacy: "DOCUMENT", is: (r) => r.kind === "AR_INVOICE" && !/CREDIT/.test(r.docType || ""), amount: (r) => r.totalMinor || 0 },
  AR_CREDIT: { label: "Customer credit memos", table: "documents", legacy: "DOCUMENT", is: (r) => r.kind === "AR_INVOICE" && /CREDIT/.test(r.docType || ""), amount: (r) => r.totalMinor || 0 },
  JOURNAL: { label: "Manual journals", table: "expenses", legacy: "JOURNAL", is: (r) => r.kind !== "BANK", amount: (r) => (r.lines || []).reduce((n, l) => n + (l.debitMinor || 0), 0) },
  BANK_TRANSACTION: { label: "Bank deposits & withdrawals", table: "expenses", legacy: "BANK", is: () => true, amount: (r) => r.amountMinor || (r.lines || []).reduce((n, l) => n + (l.debitMinor || 0), 0) },
  CASH_TRANSACTION: { label: "Cash transactions", table: "cashTransactions", legacy: "CASH", is: () => true, amount: (r) => r.amountMinor || 0 },
  AP_PAYMENT: { label: "Supplier payments (before the cheque is printed)", table: "settlements", legacy: "PAYMENT", is: (r) => r.kind === "AP_PAYMENT", amount: (r) => r.cashMinor ?? (r.totalMinor || 0) - (r.withholdingMinor || 0) },
  STOCK_ADJUSTMENT: { label: "Stock adjustments (write-offs and corrections)", table: "stockAdjustments", legacy: "ADJUSTMENT", is: () => true, amount: (r) => Math.abs(r.estimatedValueMinor || 0) },
  RECONCILIATION: { label: "Bank reconciliation statements", table: "bankReconciliations", legacy: "RECONCILIATION", is: () => true, amount: () => 0 },
};
export function typeOf(legacy, record) {
  return Object.entries(APPROVAL_TYPES).find(([, t]) => t.legacy === legacy && t.is(record))?.[0] || null;
}
export async function saveApprovalMap(s, b, old) {
  const type = String(b.documentType ?? old?.documentType ?? "");
  if (!APPROVAL_TYPES[type]) fail("Choose the document type this map approves");
  const steps = (b.steps ?? old?.steps ?? []).map((st, i) => {
    const mode = st.mode === "ALL" ? "ALL" : "ANY";
    const approverIds = [...new Set((st.approverIds || []).map(Number).filter(Boolean))];
    const roleId = st.roleId ? Number(st.roleId) : null;
    if (!approverIds.length && !roleId) fail(`Step ${i + 1}: choose approvers or a role`);
    const minAmountMinor = st.minAmountMinor === "" || st.minAmountMinor == null ? null : num(st.minAmountMinor, "Minimum amount");
    const maxAmountMinor = st.maxAmountMinor === "" || st.maxAmountMinor == null ? null : num(st.maxAmountMinor, "Maximum amount");
    if (minAmountMinor != null && maxAmountMinor != null && maxAmountMinor < minAmountMinor) fail(`Step ${i + 1}: maximum is below minimum`);
    return { name: text(st.name || `Step ${i + 1}`, "Step name", 120), mode, approverIds, roleId, minAmountMinor, maxAmountMinor, branchId: st.branchId ? Number(st.branchId) : null, partyIds: (st.partyIds || []).map(Number).filter(Boolean) };
  });
  if (!steps.length) fail("Add at least one step");
  for (const st of steps) if (st.roleId) await d.active(s, "roles", st.roleId);
  // an approver must be able to open this company
  const named = [...new Set(steps.flatMap((st) => st.approverIds))], members = new Set((await s.db.collection("companies").findOne({ id: s.companyId }, { session: s.session }))?.memberIds || []);
  for (const u of await s.db.collection("users").find({ id: { $in: named } }, { session: s.session }).toArray()) if (!members.has(u.id) && u.role !== "ADMIN") fail(`${u.fullName} has no access to this company. Add it under Users first`);
  const row = { code: text(b.code ?? old?.code, "Code", 40).toUpperCase(), name: text(b.name ?? old?.name, "Name", 120), documentType: type, steps, skipRepeatedApprover: (b.skipRepeatedApprover ?? old?.skipRepeatedApprover) !== false, isActive: (b.isActive ?? old?.isActive) !== false, description: String(b.description ?? old?.description ?? "").slice(0, 500) };
  if (!old && (await s.all("approvalMaps", { code: row.code })).length) fail("An approval map with this code exists");
  const saved = old ? await s.set("approvalMaps", old.id, row) : await s.add("approvalMaps", row);
  await s.audit(old ? "APPROVAL_MAP_CHANGED" : "APPROVAL_MAP_CREATED", saved.id);
  return saved;
}
async function usersWithRole(s, roleId) {
  const rows = await s.db.collection("users").find({}).toArray();
  return rows.filter((u) => u.isActive !== false && activeRoles(u).some((x) => x.companyId === s.companyId && (x.roleIds || []).includes(roleId))).map((u) => u.id);
}
// The chains (one per matching map) and steps that apply to this record.
export async function routes(s, type, record) {
  const maps = (await s.all("approvalMaps", { documentType: type })).filter((m) => m.isActive !== false);
  const amount = APPROVAL_TYPES[type].amount(record);
  const chains = [];
  for (const m of maps.reverse()) {
    const steps = [];
    for (const st of m.steps) {
      if (st.minAmountMinor != null && amount < st.minAmountMinor) continue;
      if (st.maxAmountMinor != null && amount > st.maxAmountMinor) continue;
      if (st.branchId && record.branchId && st.branchId !== record.branchId) continue;
      if (st.partyIds?.length && !st.partyIds.includes(record.partyId)) continue;
      const ids = new Set(st.approverIds);
      if (st.roleId) for (const u of await usersWithRole(s, st.roleId)) ids.add(u);
      steps.push({ name: st.name, mode: st.mode, approverIds: [...ids], approvedBy: [], status: "WAITING" });
    }
    if (steps.length) chains.push({ mapId: m.id, mapCode: m.code, mapName: m.name, skipRepeatedApprover: m.skipRepeatedApprover !== false, steps });
  }
  return { amount, chains };
}
async function delegationsTo(s, userId, on = todayIso()) {
  return (await s.all("approvalDelegations", { toUserId: userId })).filter((x) => x.isActive !== false && x.startDate <= on && (!x.endDate || x.endDate >= on)).map((x) => x.fromUserId);
}
// Users who may act on a step: the approvers, or anyone they delegated to, never the preparer.
async function canAct(s, step, userId, record) {
  const blocked = new Set([record.createdBy, ...(record.editors || [])]);
  if (blocked.has(userId)) return null;
  if (step.approverIds.includes(userId) && !step.approvedBy.some((a) => a.userId === userId)) return userId;
  for (const from of await delegationsTo(s, userId)) if (step.approverIds.includes(from) && !step.approvedBy.some((a) => a.onBehalfOf === from || a.userId === from)) return from;
  return null;
}
function stepDone(st) {
  if (st.mode === "ALL") return st.approverIds.every((id) => st.approvedBy.some((a) => a.userId === id || a.onBehalfOf === id));
  return st.approvedBy.length > 0;
}
function advance(chains) {
  for (const c of chains) {
    const seen = new Set();
    for (const st of c.steps) {
      if (st.status === "APPROVED") { st.approvedBy.forEach((a) => seen.add(a.userId)); continue; }
      if (c.skipRepeatedApprover && st.mode === "ANY" && st.approverIds.some((id) => seen.has(id))) {
        st.status = "APPROVED";
        st.approvedBy.push({ userId: st.approverIds.find((id) => seen.has(id)), decision: "APPROVE", reason: "Already approved at an earlier step", auto: true, date: new Date().toISOString() });
        continue;
      }
      if (stepDone(st)) { st.status = "APPROVED"; st.approvedBy.forEach((a) => seen.add(a.userId)); continue; }
      st.status = "PENDING";
      break;
    }
  }
  return chains.every((c) => c.steps.every((st) => st.status === "APPROVED"));
}
// everyone who works in the area, whether the right comes from a role or directly
export async function areaUsers(s, module, flag = "canWrite") {
  const out = [];
  for (const u of await s.db.collection("users").find({ isActive: { $ne: false } }).toArray())
    if (u.role === "ADMIN" || (await effectivePermissions(s.db, u)).some((p) => p.companyId === s.companyId && p.moduleCode === module && p[flag])) out.push(u.id);
  return out;
}
export async function notifyArea(s, module, flag, title, body, link, self = false) { return notify(s, await areaUsers(s, module, flag), title, body, link, self); }
// `self`: an automation runs in someone's name, and that person must hear about it too
async function notify(s, userIds, title, body, link, self = false) {
  for (const userId of [...new Set(userIds)]) if (userId && (self || userId !== s.userId)) await s.add("notifications", { userId, title: String(title).slice(0, 200), body: String(body || "").slice(0, 1000), link: link || "", read: false });
}
const recordLabel = (type, r) => `${APPROVAL_TYPES[type].label.replace(/s$/, "")} ${r.number || r.code || r.memo || "#" + r.id}`;
async function notifyPending(s, a, record) {
  const ids = [];
  for (const c of a.chains) {
    const st = c.steps.find((x) => x.status === "PENDING");
    if (st) ids.push(...st.approverIds);
    if (st) for (const id of st.approverIds) for (const dl of (await s.all("approvalDelegations", { fromUserId: id })).filter((x) => x.isActive !== false)) ids.push(dl.toUserId);
  }
  await notify(s, ids, `Approval needed: ${recordLabel(a.documentType, record)}`, `${a.amountMinor ? "Amount " + (a.amountMinor / 100).toFixed(2) + ". " : ""}Open My approvals to approve or reject.`, "#my-approvals");
}
export async function requestMapApproval(s, legacy, record, table) {
  const type = typeOf(legacy, record);
  if (!type) return null;
  const { amount, chains } = await routes(s, type, record);
  if (!chains.length) return null;
  for (const c of chains) for (const st of c.steps) {
    const eligible = st.approverIds.filter((id) => id !== record.createdBy && !(record.editors || []).includes(id));
    if (!eligible.length) fail(`Approval map ${c.mapCode}, step "${st.name}": no approver other than the preparer. Add an approver or a delegate.`);
  }
  const existing = (await s.all("approvals", { entityType: legacy, entityId: record.id, entityVersion: record.version })).find((x) => ["PENDING", "APPROVED"].includes(x.status));
  if (existing) return existing;
  advance(chains);
  const a = await s.add("approvals", { mode: "MAP", documentType: type, entityType: legacy, entityId: record.id, entityVersion: record.version, recordTable: table, number: record.number || record.code || record.memo || "", partyId: record.partyId || null, amountMinor: amount, chains, decisions: [], status: "PENDING", requestedBy: s.userId });
  await notifyPending(s, a, record);
  await s.audit("APPROVAL_REQUESTED", a.id, { documentType: type, entityId: record.id });
  return a;
}
// Called before posting/confirming/releasing: is approval needed, and is it done?
export async function mapGate(s, legacy, record) {
  const type = typeOf(legacy, record);
  if (!type) return;
  const { chains } = await routes(s, type, record);
  if (!chains.length) return;
  const match = (await s.all("approvals", { entityType: legacy, entityId: record.id, status: "APPROVED" })).find((a) => a.mode === "MAP" && a.entityVersion === record.version);
  if (!match) fail(`Approval required (${chains.map((c) => c.mapName).join(", ")}). Use "Request approval"; approvers act in My approvals.`, 409);
  await s.set("approvals", match.id, { status: "CONSUMED" });
}
export async function decideMap(s, a, b) {
  const record = await s.get(a.recordTable, a.entityId);
  if (record.version !== a.entityVersion) fail("The document changed after approval was requested; request approval again", 409);
  if (!["APPROVE", "REJECT"].includes(b.decision)) fail("Choose approve or reject");
  const reason = b.decision === "REJECT" ? text(b.reason, "Reason for rejection", 1000) : String(b.reason || "").slice(0, 1000);
  const chains = structuredClone(a.chains);
  let acted = false;
  for (const c of chains) {
    const st = c.steps.find((x) => x.status === "PENDING");
    if (!st) continue;
    const as = await canAct(s, st, s.userId, record);
    if (as == null) continue;
    st.approvedBy.push({ userId: s.userId, ...(as !== s.userId ? { onBehalfOf: as } : {}), decision: b.decision, reason, date: new Date().toISOString() });
    acted = true;
  }
  if (!acted) fail("You are not an approver for the current step of this document (or you prepared it)", 403);
  const decisions = [...(a.decisions || []), { userId: s.userId, decision: b.decision, reason, date: new Date().toISOString() }];
  if (b.decision === "REJECT") {
    const r = await s.set("approvals", a.id, { chains, decisions, status: "REJECTED" });
    await notify(s, [a.requestedBy, record.createdBy], `Rejected: ${recordLabel(a.documentType, record)}`, reason, "");
    return r;
  }
  const done = advance(chains);
  const r = await s.set("approvals", a.id, { chains, decisions, status: done ? "APPROVED" : "PENDING" });
  if (done) await notify(s, [a.requestedBy, record.createdBy], `Approved: ${recordLabel(a.documentType, record)}`, "You can now post or confirm it.", "");
  else await notifyPending(s, r, record);
  return r;
}
export async function inbox(s, userId) {
  const rows = (await s.all("approvals", { status: "PENDING" })).filter((a) => a.mode === "MAP");
  const out = [];
  const users = await s.db.collection("users").find({}, { projection: { id: 1, fullName: 1 } }).toArray();
  for (const a of rows) {
    let record;
    try { record = await s.get(a.recordTable, a.entityId); } catch { continue; }
    let mine = false, step = "";
    for (const c of a.chains) {
      const st = c.steps.find((x) => x.status === "PENDING");
      if (st && (await canAct(s, st, userId, record)) != null) { mine = true; step = `${c.mapName} › ${st.name}`; }
    }
    const party = record.partyId ? (await s.all(a.recordTable === "orders" && record.kind === "SALES" || record.kind === "AR_INVOICE" ? "customers" : "suppliers", { id: record.partyId }))[0] : null;
    out.push({ id: a.id, mine, step, documentType: a.documentType, typeLabel: APPROVAL_TYPES[a.documentType]?.label, number: record.number || record.code || record.memo || recordLabel(a.documentType, record).replace(/ #\d+$/, ""), entityId: record.id, table: a.recordTable, party: party ? `${party.code} ${party.name}` : "", amountMinor: a.amountMinor, requestedBy: users.find((u) => u.id === a.requestedBy)?.fullName || "", requestedAt: a.createdAt, outdated: record.version !== a.entityVersion });
  }
  return out;
}
export async function saveDelegation(s, b, isAdmin) {
  const fromUserId = Number(b.fromUserId || s.userId);
  if (fromUserId !== s.userId && !isAdmin) fail("You can only delegate your own approvals", 403);
  const toUserId = positive(b.toUserId, "Delegate");
  if (toUserId === fromUserId) fail("Choose another user as delegate");
  const startDate = date(iso(b.startDate || todayIso()));
  const endDate = b.endDate ? date(iso(b.endDate)) : null;
  if (endDate && endDate < startDate) fail("End date precedes the start date");
  const r = await s.add("approvalDelegations", { fromUserId, toUserId, startDate, endDate, reason: String(b.reason || "").slice(0, 300), isActive: true });
  await s.audit("APPROVAL_DELEGATED", r.id, { fromUserId, toUserId });
  return r;
}

// ================================================================ notifications
export async function myNotifications(s, userId) {
  return (await s.all("notifications", { userId })).slice(0, 100);
}
export async function markRead(s, userId, ids) {
  for (const n of await s.all("notifications", { userId, read: false })) if (!ids?.length || ids.includes(n.id)) await s.set("notifications", n.id, { read: true });
  return { ok: true };
}

// ================================================================ automation
export const AUTOMATIONS = automations.LABELS;
export function nextRun(sch, from = new Date()) {
  // worked out on the local clock, then turned back into UTC
  const off = zoneOffset(from), t = new Date(from.getTime() + off), hour = Number(sch.hour ?? 6);
  const at = (x) => { x.setUTCHours(hour, 0, 0, 0); return x; };
  const utc = (x) => new Date(x.getTime() - off).toISOString();
  if (sch.frequency === "DAILY") { const n = at(new Date(t)); if (n <= t) n.setUTCDate(n.getUTCDate() + 1); return utc(n); }
  if (sch.frequency === "WEEKLY") { const n = at(new Date(t)); const dow = Number(sch.dayOfWeek ?? 1); while (n <= t || n.getUTCDay() !== dow) n.setUTCDate(n.getUTCDate() + 1); return utc(n); }
  const dom = Math.min(28, Math.max(1, Number(sch.dayOfMonth ?? 1)));
  const n = at(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), dom)));
  if (n <= t) n.setUTCMonth(n.getUTCMonth() + 1);
  return utc(n);
}
export async function saveSchedule(s, b, old) {
  const action = String(b.action ?? old?.action ?? "");
  if (!AUTOMATIONS[action]) fail("Choose what the schedule does");
  const frequency = String(b.frequency ?? old?.frequency ?? "MONTHLY");
  if (!["DAILY", "WEEKLY", "MONTHLY"].includes(frequency)) fail("Frequency must be DAILY, WEEKLY or MONTHLY");
  const row = { name: text(b.name ?? old?.name ?? AUTOMATIONS[action], "Name", 160), action, frequency, dayOfMonth: Number(b.dayOfMonth ?? old?.dayOfMonth ?? 1), dayOfWeek: Number(b.dayOfWeek ?? old?.dayOfWeek ?? 1), hour: Number(b.hour ?? old?.hour ?? 6), isActive: (b.isActive ?? old?.isActive) !== false, runAsUserId: old?.runAsUserId || s.userId, options: automations.options(action, b, old?.options) };
  row.nextRunAt = nextRun(row);
  const saved = old ? await s.set("automationSchedules", old.id, row) : await s.add("automationSchedules", row);
  await s.audit(old ? "AUTOMATION_CHANGED" : "AUTOMATION_CREATED", saved.id);
  return saved;
}
const addMonth = (m, n = 1) => { const t = new Date(m + "-01T00:00:00Z"); t.setUTCMonth(t.getUTCMonth() + n); return t.toISOString().slice(0, 7); };
const prevMonth = () => addMonth(todayIso().slice(0, 7), -1);
// Runs one schedule inside the caller's transaction. Returns { status, message }.
export async function runSchedule(s, sch, helpers) {
  const usersWith = (module, flag) => areaUsers(s, module, flag), tell = (area, flag, ...m) => notifyArea(s, area, flag, ...m, true);
  if (automations.RUN[sch.action]) return automations.RUN[sch.action](s, sch.options || {}, helpers, tell);
  switch (sch.action) {
    case "DEPRECIATION": {
      // every month since the last run, so a missed month gets its own entry in its own period
      const last = prevMonth(), runs = (await s.all("faDepreciationRuns")).filter((r) => r.status !== "REVERSED").map((r) => r.period).sort();
      let m = runs.length && addMonth(runs.at(-1)) < last ? addMonth(runs.at(-1)) : last;
      if (m < addMonth(last, -11)) m = addMonth(last, -11);
      const done = [], periods = await s.all("periods");
      for (; m <= last; m = addMonth(m)) {
        if (!(await helpers.depreciationPreview(s, m)).rows.length) continue;
        const open = periods.some((p) => p.startDate <= m + "-28" && p.endDate >= m + "-28" && p.status === "OPEN");
        if (!open && m < last) continue; // a closed month is included in the next open one
        const run = await helpers.runDepreciation(s, { period: m });
        done.push(`${run.number} for ${m}: ${(run.totalMinor / 100).toFixed(2)}`);
      }
      return done.length ? { status: "OK", message: `Depreciation posted. ${done.join("; ")}` } : { status: "NOTHING", message: `No depreciation due for ${last}` };
    }
    case "DEFERRAL_RECOGNITION": {
      const p = prevMonth();
      try { const r = await helpers.runRecognition(s, { period: p }); return { status: "OK", message: `Recognised ${r.count} schedule(s) for ${p}` }; }
      catch (e) { if (/No recognition/.test(e.message)) return { status: "NOTHING", message: e.message }; throw e; }
    }
    case "RECURRING_JOURNALS": {
      const today = todayIso();
      let n = 0;
      for (let r of await s.all("recurring"))
        // each journal is dated its own scheduled day, including any the server missed
        for (let i = 0; i < 12 && r.status === "ACTIVE" && r.nextDate <= today; i++) { r = await helpers.recurringRun(s, r.id, { date: r.nextDate }); n++; }
      return { status: n ? "OK" : "NOTHING", message: n ? `${n} recurring journal(s) posted` : "No recurring journals due" };
    }
    case "REORDER_REQUISITIONS": {
      const stocks = await s.all("stocks");
      const open = (await s.all("requisitions")).filter((r) => ["DRAFT", "SUBMITTED", "APPROVED"].includes(r.status)).flatMap((r) => r.lines.map((l) => l.itemId));
      const lines = [];
      for (const it of await s.all("items")) {
        if (it.itemType !== "STOCK" || !(Number(it.reorderLevel) > 0) || it.isActive === false || open.includes(it.id)) continue;
        const onHand = stocks.filter((x) => x.itemId === it.id).reduce((n, x) => n + (x.quantity4 || 0), 0) / 10000;
        if (onHand >= Number(it.reorderLevel)) continue;
        const qty = Math.max(Number(it.reorderQuantity || 0), Number(it.reorderLevel) * 2 - onHand);
        lines.push({ itemId: it.id, description: `Reorder: on hand ${onHand}, level ${it.reorderLevel}`, quantity: String(Math.ceil(qty)), unitPriceMinor: Math.max(1, it.purchasePriceMinor || 100) });
      }
      if (!lines.length) return { status: "NOTHING", message: "All items are above their reorder level" };
      const r = await helpers.requisition(s, { date: todayIso(), name: "Automatic reorder", reason: "Stock below reorder level (automation)", lines });
      await notify(s, await usersWith("PURCHASES"), `Reorder requisition ${r.number} raised`, `${lines.length} item(s) below reorder level.`, "#requisitions", true);
      return { status: "OK", message: `Requisition ${r.number} with ${lines.length} line(s)` };
    }
    case "OVERDUE_ALERTS": {
      const today = todayIso();
      const over = (await s.all("documents", { kind: "AR_INVOICE", status: "POSTED" })).filter((x) => x.outstandingMinor > 0 && (x.dueDate || x.date) < today);
      if (!over.length) return { status: "NOTHING", message: "No overdue invoices" };
      const total = over.reduce((n, x) => n + x.outstandingMinor, 0);
      await notify(s, await usersWith("SALES"), `${over.length} overdue customer invoice(s)`, `Total overdue ${(total / 100).toFixed(2)}. See AR ageing.`, "#ar-ageing", true);
      return { status: "OK", message: `${over.length} overdue invoices, ${(total / 100).toFixed(2)}` };
    }
    case "APPROVAL_REMINDERS": {
      const old = (await s.all("approvals", { status: "PENDING" })).filter((a) => a.mode === "MAP" && Date.now() - Date.parse(a.createdAt) > 2 * 864e5);
      for (const a of old) { const r = (await s.all(a.recordTable, { id: a.entityId }))[0]; if (r) await notifyPending(s, a, r); }
      return { status: old.length ? "OK" : "NOTHING", message: `${old.length} reminder(s) sent` };
    }
    case "LOW_CASH_ALERT": {
      const min = sch.options?.minimumCashMinor || 0;
      const low = [];
      const journals = await s.all("journals");
      for (const b of await s.all("bankAccounts")) {
        const bal = journals.flatMap((j) => j.lines).filter((l) => l.accountId === b.glAccountId).reduce((n, l) => n + (l.debitMinor || 0) - (l.creditMinor || 0), 0);
        if (bal < min) low.push(`${b.code} ${(bal / 100).toFixed(2)}`);
      }
      if (!low.length) return { status: "NOTHING", message: "All cash accounts above the minimum" };
      await notify(s, await usersWith("BANKING"), "Cash below minimum", low.join("; "), "#bankAccounts", true);
      return { status: "OK", message: low.join("; ") };
    }
  }
  fail("Unknown automation");
}
// Scheduler entry: runs every due schedule of every company of every tenant.
export async function runDue(helpers, now = new Date()) {
  return forEveryCompany(async (db, company) => ({ ran: (await runDueFor(db, company.id, helpers, now)).length }));
}
// Due schedules of one company. Each is claimed first, so two servers (or the
// timer and a person opening the company) can never run the same one twice.
export async function runDueFor(db, companyId, helpers, now = new Date()) {
  const done = [];
  for (const sch of await db.collection("automationSchedules").find({ companyId, isActive: { $ne: false }, nextRunAt: { $lte: now.toISOString() } }).toArray()) {
    if (sch.isActive === false || sch.nextRunAt > now.toISOString()) continue;
    const mine = await db.collection("automationSchedules").findOneAndUpdate({ companyId, id: sch.id, nextRunAt: sch.nextRunAt }, { $set: { nextRunAt: nextRun(sch, now) } }, { returnDocument: "after" });
    if (mine) done.push({ name: sch.name, ...(await runOne(companyId, sch, helpers, now)) });
  }
  return done;
}
export async function runOne(companyId, sch, helpers, now = new Date()) {
  let outcome;
  try {
    outcome = await transaction(companyId, sch.runAsUserId || 1, async (s) => {
      s.authUser = await s.db.collection("users").findOne({ id: sch.runAsUserId || 1 });
      s.isAdmin = s.authUser?.role === "ADMIN";
      return runSchedule(s, sch, helpers);
    });
  } catch (e) {
    outcome = { status: "FAILED", message: e.message };
  }
  try { const { db } = await connect(); await automations.deliver(db, companyId); } catch (e) { console.error("mail", e.message); }
  await transaction(companyId, sch.runAsUserId || 1, async (s) => {
    await s.add("automationRuns", { scheduleId: sch.id, action: sch.action, startedAt: now.toISOString(), status: outcome.status, message: outcome.message });
    await s.set("automationSchedules", sch.id, { lastRunAt: now.toISOString(), lastStatus: outcome.status, lastMessage: outcome.message, nextRunAt: nextRun(sch, now) });
  });
  return outcome;
}

// ================================================================ opening balances
// Opening balances follow the usual ERP order: GL trial balance (without the
// receivable, payable and stock control accounts), then open AR and AP items
// and opening stock, all against the opening-balance clearing account 3900,
// which must end at zero.
async function clearing(s) {
  const a = await amap.find(s, "3900");
  if (a) return a;
  fail('Create an opening balance clearing account (equity) and map it as "Opening balance clearing" under General ledger › Account mapping');
}
export async function openingGl(s, rows, when) {
  date(when);
  const clear = await clearing(s);
  const parties = [...(await s.all("customers")), ...(await s.all("suppliers"))].map((p) => p.controlAccountId);
  const stockAccts = (await s.all("items")).map((i) => i.inventoryAccountId);
  const blocked = new Set([...parties, ...stockAccts].filter(Boolean));
  const lines = [];
  for (const r of rows) {
    const a = r.account;
    if (blocked.has(a.id)) throw Object.assign(Error(`${a.code} ${a.name} is a receivable, payable or stock account: import open items or opening stock instead`), { row: r.rowNumber });
    if (r.debitMinor) lines.push({ accountId: a.id, debitMinor: r.debitMinor, description: r.description || "Opening balance" });
    if (r.creditMinor) lines.push({ accountId: a.id, creditMinor: r.creditMinor, description: r.description || "Opening balance" });
  }
  const diff = lines.reduce((n, l) => n + (l.debitMinor || 0) - (l.creditMinor || 0), 0);
  if (diff) lines.push({ accountId: clear.id, [diff > 0 ? "creditMinor" : "debitMinor"]: Math.abs(diff), description: "Balance carried by open items and opening stock" });
  const prior = s.bankReferenceInput;
  s.bankReferenceInput = { paymentMethod: "TRANSFER", bankRef: "OPENING-BALANCE" };
  const j = await d.journal(s, when, "Opening trial balance", lines, "OPENING_BALANCE", 0);
  s.bankReferenceInput = prior;
  return { journalId: j.id, lines: lines.length, clearingMinor: diff };
}
export async function openingItem(s, kind, r) {
  const ar = kind === "AR";
  const clear = await clearing(s);
  const party = r.party;
  const base = (await s.db.collection("companies").findOne({ id: s.companyId })).baseCurrency;
  const number = await nextNumber(s, ar ? "AR_INVOICE" : "AP_BILL", { date: r.date }).catch(() => `OPEN-${r.reference}`);
  const doc = await s.add("documents", { kind: ar ? "AR_INVOICE" : "AP_BILL", docType: "INVOICE", number, externalRef: String(r.reference || "").slice(0, 60), partyId: party.id, date: r.date, dueDate: r.dueDate || r.date, currencyCode: base, lines: [], netMinor: r.amountMinor, taxMinor: 0, totalMinor: r.amountMinor, outstandingMinor: r.amountMinor, outstandingCurrencyMinor: r.amountMinor, status: "POSTED", isOpeningBalance: true, notes: `Opening balance ${r.reference || ""}`.trim() });
  const lines = ar ? [{ accountId: party.controlAccountId, debitMinor: r.amountMinor, description: `Opening ${r.reference || number}` }, { accountId: clear.id, creditMinor: r.amountMinor }] : [{ accountId: clear.id, debitMinor: r.amountMinor }, { accountId: party.controlAccountId, creditMinor: r.amountMinor, description: `Opening ${r.reference || number}` }];
  const j = await d.journal(s, r.openingDate || r.date, `Opening ${ar ? "receivable" : "payable"} ${party.code} ${r.reference || ""}`, lines, "OPENING_BALANCE", doc.id);
  return s.set("documents", doc.id, { journalId: j.id });
}

// ================================================================ implementation checklist
export async function checklist(s) {
  const c = await s.db.collection("companies").findOne({ id: s.companyId });
  const count = async (k, f = {}) => (await s.all(k, f)).length;
  const feats = await features(s);
  const users = await s.db.collection("users").find({ isActive: { $ne: false } }).toArray();
  const withRoles = users.filter((u) => (u.companyRoles || []).some((x) => x.companyId === s.companyId && x.roleIds?.length)).length;
  const opening = (await s.all("journals", { sourceType: "OPENING_BALANCE" })).length;
  const clear = await amap.find(s, "3900");
  const clearBal = clear ? (await s.all("journals")).flatMap((j) => j.lines).filter((l) => l.accountId === clear.id).reduce((n, l) => n + (l.debitMinor || 0) - (l.creditMinor || 0), 0) : 0;
  const month = todayIso().slice(0, 7);
  const periods = await s.all("periods");
  const steps = [
    ["Prepare", "Company details and tax number", !!(c.name && (c.taxNumber || c.tin || c.vatNumber)), "#companies", "Name, address, TIN/VAT number printed on invoices."],
    ["Prepare", "Enable the features this company uses", (await count("controlSettings")) > 0, "#features", "Switch on only what the client bought: fixed assets, manufacturing, projects…"],
    ["Prepare", "Fiscal periods open for the current month", periods.some((p) => p.startDate <= `${month}-28` && p.endDate >= `${month}-01` && p.status === "OPEN"), "#periods", "Choose the first month of the financial year and open the periods."],
    ["Financials", "Chart of accounts with statement lines", (await count("accounts")) >= 25, "#accounts", "Import with Data import › Chart of accounts."],
    ["Financials", "Tax codes", (await count("taxRates")) > 0, "#taxRates", "VAT and other tax codes with their GL accounts."],
    ["Financials", "Cash accounts, payment methods and entry types", (await count("bankAccounts")) > 0, "#bankAccounts", "Every bank and petty-cash account."],
    ["Financials", "Customer and vendor classes", (await count("customerClasses")) > 0 && (await count("vendorClasses")) > 0, "#customerClasses", "Classes carry the AR/AP account and terms."],
    ["Operations", "Stores, item classes and items", (await count("items")) > 0, "#items", "Import items after classes and stores."],
    ["Operations", "Fixed asset classes", !feats.enableFixedAssets || (await count("assetCategories")) > 0, "#assetCategories", "Only when Fixed assets is enabled."],
    ["Security", "Users assigned with their roles", withRoles > 0, "#users", "Open each user and choose the companies and roles."],
    ["Security", "Approval flows for purchase orders and bills", !feats.enableApprovalMaps || (await count("approvalMaps")) > 0, "#approvalMaps", "Who approves what, from which amount."],
    ["Data", "Opening balances imported", opening > 0, "#data-import", "GL trial balance, open AR and AP items, opening stock."],
    ["Data", "Opening balance clearing (3900) is zero", opening > 0 && clearBal === 0, "#statements?k=trial-balance", clear ? `Balance now ${(clearBal / 100).toFixed(2)}` : "Appears after the first opening import."],
    ["Go-live", "Automation schedules", !feats.enableAutomation || (await count("automationSchedules")) > 0, "#automationSchedules", "Monthly depreciation, recognition, reorder and alerts."],
    ["Go-live", "Test month-end close", (await count("monthEnds").catch(() => 0)) > 0 || periods.some((p) => p.status === "CLOSED"), "#month-end", "Run a full month-end on test data before go-live."],
  ].map(([phase, title, done, link, hint]) => ({ phase, title, done: !!done, link, hint }));
  return { steps, done: steps.filter((x) => x.done).length, total: steps.length };
}

// Cheque release: an approved (not consumed) approval for the current version.
export async function paymentApproved(s, record) {
  const f = await features(s);
  if (!f.enableApprovalMaps) return;
  const { chains } = await routes(s, "AP_PAYMENT", record);
  if (!chains.length) return;
  const ok = (await s.all("approvals", { entityType: "PAYMENT", entityId: record.id })).some((a) => a.mode === "MAP" && ["APPROVED", "CONSUMED"].includes(a.status) && a.entityVersion === record.version);
  if (!ok) fail(`This payment needs approval before its cheque is printed (${chains.map((c) => c.mapName).join(", ")}). Use Request approval on the payment.`, 409);
}

// 2.6: one switch per automation; the usual ones can be switched on together.
export async function automationBoard(s) {
  const f = await features(s), schedules = await s.all("automationSchedules");
  return { on: !!f.enableAutomation, list: automations.list(f).map((a) => ({ ...a, usual: USUAL.includes(a.key), schedules: schedules.filter((x) => x.action === a.key).sort((p, q) => p.id - q.id) })) };
}
const USUAL = ["BANK_RECONCILE", "BANK_ALERTS", "OVERDUE_ALERTS", "BILLS_DUE", "DEPRECIATION", "RECURRING_JOURNALS", "DEFERRAL_RECOGNITION", "OPEN_PERIOD", "MONTH_END_CHECK", "VAT_RETURN_DUE", "APPROVAL_REMINDERS"];
export async function startUsual(s) {
  const b = await automationBoard(s), made = [];
  for (const a of b.list) if (USUAL.includes(a.key) && !a.schedules.length) { await saveSchedule(s, { action: a.key, name: a.label, ...a.every }); made.push(a.key); }
  return { id: 0, started: made };
}
