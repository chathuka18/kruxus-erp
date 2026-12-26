import * as fiscal from "./fiscal.js";
import * as audit from "./audit.js";
import * as amap from "./accounts-map.js";
import * as vat from "./vat.js";
import * as bankAuto from "./bank-auto.js";
import * as subledger from "./subledger.js";
import * as bankRecon from './bank-recon.js';
import {renderBankReport} from './bank-report.js';
import * as bankReference from './bank-reference.js';
import {universalSearch} from './search.js';
import express from "express";
import { gzip } from "node:zlib";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { connect, transaction, Store, Problem, fail, publicRow, inTenant, currentTenant } from "./db.js";
import * as platform from "./platform.js";
import * as cheques from "./cheques.js";
import * as bins from "./bins.js";
import * as adjustments from "./adjustments.js";
import { hash, text, positive, num, date, version, localDay } from "./values.js";
import { seedCompany } from "./setup.js";
import * as domain from "./domain.js";
import * as ops from "./operations.js";
import { dataset } from "./datasets.js";
import { saveRate } from "./currency.js";
import * as enterprise from "./enterprise.js";
Object.assign(domain.TYPES, enterprise.TYPES);
import * as gridViews from "./grid-views.js";
import * as erp from "./erp.js";
import * as numbering from "./numbering.js";
import * as statements from "./statements.js";
import * as analytics from "./analytics.js";
import * as projects from "./projects.js";
import * as structure from "./structure.js";
import * as jmod from "./journals.js";
import * as hub from "./hub.js";
domain.masterHooks.pre = structure.preMaster;
domain.masterHooks.post = structure.postMaster;
// Approval maps apply only when the company has the feature on (default on).
domain.approvalHooks.gate = async (s, type, record) => { const f = await platform.features(s); if (f.enableApprovalMaps) await platform.mapGate(s, type, record); };
const app = express();
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "14mb" }));
// long answers (ledgers, audit schedules, the workspace) travel compressed: hosts limit the size of one answer
app.use((req, res, next) => {
  const plain = res.json.bind(res);
  res.json = (body) => {
    const s = JSON.stringify(body);
    if (!s || s.length < 60000 || !/\bgzip\b/.test(req.headers["accept-encoding"] || "")) return plain(body);
    gzip(s, (e, zipped) => { if (e) return plain(body); res.set({ "Content-Type": "application/json; charset=utf-8", "Content-Encoding": "gzip", Vary: "Accept-Encoding" }); res.end(zipped); });
    return res;
  };
  next();
});
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
const secret = () => {
  if ((process.env.JWT_SECRET || "").length < 32)
    throw new Error("JWT_SECRET is not configured");
  return process.env.JWT_SECRET;
};
app.get(
  "/api/v1/health",
  wrap(async (req, res) => {
    const { db } = await connect();
    await db.command({ ping: 1 });
    res.json({ status: "UP", stack: "MERN" });
  }),
);
app.post(
  "/api/v1/auth/login",
  wrap(async (req, res) => {
    const tenant = await platform.findTenant(req.body.tenant);
    await inTenant(tenant, () => login(req, res, tenant));
  }),
);
async function login(req, res, tenant) {
    const { db } = await connect();
    const email = String(req.body.email || "")
        .trim()
        .toLowerCase(),
      password = String(req.body.password || "");
    const user = await db.collection("users").findOne({ email });
    // sign-ins, accepted or refused, are kept for the auditor; a failure to write one never stops a sign-in
    const note = (ok, why = "") => db.collection("loginHistory").insertOne({ at: new Date().toISOString(), day: localDay(), email: email.slice(0, 120), userId: user?.id || null, ok, why, ip: String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim().slice(0, 60) }).catch(() => {});
    if (
      !user ||
      user.isActive === false ||
      (user.lockedUntil && new Date(user.lockedUntil) > new Date())
    ) {
      await note(false, !user ? "UNKNOWN_EMAIL" : user.isActive === false ? "INACTIVE_USER" : "LOCKED");
      fail("Invalid email or password", 401);
    }
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      const updated = await db
        .collection("users")
        .findOneAndUpdate(
          { id: user.id },
          { $inc: { failedLogins: 1 } },
          { returnDocument: "after" },
        );
      if (updated.failedLogins >= 5)
        await db.collection("users").updateOne(
          { id: user.id },
          {
            $set: {
              lockedUntil: new Date(Date.now() + 10 * 60000),
              failedLogins: 0,
            },
          },
        );
      await note(false, "WRONG_PASSWORD");
      fail("Invalid email or password", 401);
    }
    await db
      .collection("users")
      .updateOne(
        { id: user.id },
        { $set: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date().toISOString() } },
      );
    await note(true);
    const accessToken = jwt.sign(
      { sub: String(user.id), v: user.tokenVersion, t: tenant.code },
      secret(),
      {
        expiresIn: "8h",
        issuer: "kruxus-mern",
        audience: "kruxus-client",
        algorithm: "HS256",
      },
    );
    user.directPermissions = user.permissions || [];
    user.permissions = await platform.effectivePermissions(db, user);
    res.json({ accessToken, user: publicUser(user), tenant: { code: tenant.code, name: tenant.name } });
}
function publicUser(u) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    isActive: u.isActive,
    permissions: u.permissions || [],
    directPermissions: u.directPermissions || u.permissions || [],
    companyRoles: u.companyRoles || [],
    accessTemplate: u.accessTemplate || "",
    tenant: currentTenant(),
  };
}
app.get("/api/automation-cron", wrap(async (req, res) => { if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) fail("Scheduler authorization required", 401); res.json(await runDueAutomations()); }));
app.get('/api/bank-cron',wrap(async(req,res)=>{if(!process.env.CRON_SECRET||req.headers.authorization!==`Bearer ${process.env.CRON_SECRET}`)fail('Scheduler authorization required',401);const results=await platform.forEveryCompany(async(db,company)=>{const admin=await db.collection('users').findOne({role:'ADMIN',isActive:true});if(!admin||!await db.collection('bankAccounts').findOne({companyId:company.id}))return {skipped:true};return transaction(company.id,admin.id,async s=>{s.authUser=admin;s.isAdmin=true;s.fast();return {summary:await bankAuto.runAll(s)};});});if(process.env.RESEND_API_KEY&&process.env.BANK_RECON_EMAIL_TO&&process.env.BANK_RECON_EMAIL_FROM){const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.BANK_RECON_EMAIL_FROM,to:process.env.BANK_RECON_EMAIL_TO.split(','),subject:'KRUXUS bank reconciliation exceptions',text:JSON.stringify(results,null,2)})});if(!response.ok)fail('Nightly matching completed but email delivery failed; review notification outbox',502);}res.json({results,emailConfigured:!!process.env.RESEND_API_KEY});}));
// Statements sent by a bank link, a mailbox script or a scheduled job. The key belongs to one bank account and can do nothing else.
const feedTries = new Map();
app.post("/api/bank-feed/:tenant/:companyId/:bankId", express.raw({ type: () => true, limit: "4mb" }), wrap(async (req, res) => {
  const who = `${req.params.tenant}:${req.params.bankId}`, t = feedTries.get(who) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 6e5) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 20) fail("Too many attempts. Try again in ten minutes", 429);
  const tenant = await platform.findTenant(String(req.params.tenant)), companyId = positive(req.params.companyId), bankId = positive(req.params.bankId);
  const result = await inTenant(tenant, async () => {
    const { db } = await connect();
    let who2; try { who2 = await bankAuto.feedUser(db, companyId, bankId, req.headers["x-feed-key"]); } catch (e) { t.n++; feedTries.set(who, t); throw e; }
    const body = Buffer.isBuffer(req.body) ? req.body : null, fileBase64 = body ? body.toString("base64") : String(req.body?.fileBase64 || "");
    return transaction(companyId, who2.user.id, async (s) => {
      s.authUser = { ...who2.user, permissions: await platform.effectivePermissions(db, who2.user) }; s.isAdmin = who2.user.role === "ADMIN"; s.fast();
      if (!s.isAdmin && !permitted(s.authUser, companyId, "BANKING", "WRITE")) fail("The person who set up this address no longer has banking rights", 403);
      const r = await bankAuto.importStatement(s, { bankAccountId: bankId, fileBase64, fileName: String(req.headers["x-file-name"] || req.body?.fileName || `statement-${localDay()}`).slice(0, 120) });
      if (r.needsColumns) fail("The columns of this file were not recognised. Load it once on the Bank reconciliation screen");
      const text = `${r.imported} new line(s), ${r.matched} matched, ${r.posted} posted, ${r.toConfirm} to confirm`;
      await s.set("bankFeeds", who2.feed.id, { lastAt: new Date().toISOString(), lastResult: text });
      if (r.toConfirm) await platform.notifyArea(s, "BANKING", "canWrite", `${r.bank}: ${r.toConfirm} statement line(s) to confirm`, text, "#bank-rec", true);
      await bankToApprove(s);
      return { imported: r.imported, duplicates: r.duplicates, matched: r.matched, posted: r.posted, toConfirm: r.toConfirm };
    });
  });
  res.json(result);
}));
async function bankToApprove(s) { if (s.bankToApprove) await platform.notifyArea(s, "BANKING", "canApprove", `Bank reconciliation to approve: ${s.bankToApprove.bank}`, `Statement to ${s.bankToApprove.to}`, "#bank-rec"); }
app.use(
  "/api",
  wrap(async (req, res, next) => {
    const auth = req.headers.authorization;
    if (!auth?.startsWith("Bearer ")) fail("Sign in required", 401);
    let token;
    try {
      token = jwt.verify(auth.slice(7), secret(), {
        issuer: "kruxus-mern",
        audience: "kruxus-client",
        algorithms: ["HS256"],
      });
    } catch {
      fail("Session expired. Sign in again.", 401);
    }
    const tenant = await platform.findTenant(token.t || "main");
    await inTenant(tenant, async () => {
      const { db } = await connect();
      const user = await db
        .collection("users")
        .findOne({ id: Number(token.sub), isActive: true });
      if (!user || user.tokenVersion !== token.v) fail("Session expired", 401);
      user.directPermissions = user.permissions || [];
      user.permissions = await platform.effectivePermissions(db, user);
      req.user = user;
      req.tenant = tenant;
      res.locals.authenticated = true;
      next();
    });
  }),
);
app.get("/api/v1/auth/me", (req, res) => res.json(publicUser(req.user)));
function permitted(user, c, module, action = "READ") {
  if (Array.isArray(module)) return module.some((m) => permitted(user, c, m, action));
  if (user.role === "ADMIN") return true;
  return (user.permissions || []).some(
    (p) =>
      p.companyId === c &&
      p.moduleCode === module &&
      !(module === "BANKING" && action !== "READ" && p.bankRole === "AUDITOR") &&
      p[
        action === "READ"
          ? "canRead"
          : action === "APPROVE"
            ? "canApprove"
            : action === "DELETE"
              ? "canDelete"
              : "canWrite"
      ] === true,
  );
}
function permission(req, c, module, action = "READ") {
  if (module && req.disabledModules?.has(module))
    fail(`This feature is switched off for the company. An administrator can enable it in Administration › Enable/disable features.`, 403);
  if (!module || !permitted(req.user, c, module, action))
    fail(
      `Missing ${module || "module"} ${action.toLowerCase()} permission`,
      403,
    );
}
async function readStore(req) {
  const c = positive(req.query?.companyId || req.body?.companyId, "Company");
  const { db } = await connect();
  const company = await db
    .collection("companies")
    .findOne({ id: c, memberIds: req.user.id });
  if (!company) fail("Company access denied", 403);
  req.disabledModules = await platform.disabledModules(db, c);
  return new Store(db, null, c, req.user.id);
}
async function mutate(req, res, work) {
  const companyId = positive(req.body.companyId, "Company"),
    key = req.headers["idempotency-key"];
  if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(key))
    fail("A unique Idempotency-Key is required");
  const fingerprint = hash({
    method: req.method,
    path: req.originalUrl,
    body: req.body,
  });
  const result = await transaction(companyId, req.user.id, async (s) => {
    // Recheck user state inside the transaction, including permissions changed in flight.
    const current = await s.db
      .collection("users")
      .findOne({ id: req.user.id, isActive: true }, { session: s.session });
    if (!current || current.tokenVersion !== req.user.tokenVersion)
      fail("Session expired", 401);
    current.directPermissions = current.permissions || [];
    current.permissions = await platform.effectivePermissions(s.db, current);
    req.user = current;
    req.disabledModules = await platform.disabledModules(s.db, companyId);
    // 2.2 bins: which bin to take from / put into, when the screen names one.
    const bb = req.body || {};
    s.binPlan = { issue: bb.fromBinId ?? bb.binId ?? null, receive: bb.toBinId ?? bb.binId ?? null };
    const prior = (await s.all("requests", { key }))[0];
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        fail("Request key was already used for different input", 409);
      return prior.result;
    }
    s.authUser=req.user; s.bankReferenceInput=req.body; s.isAdmin=req.user.role==="ADMIN"; s.projectApprover=permitted(req.user,companyId,"PROJECTS","APPROVE");
    const result = await work(s);
    await s.audit(`${req.method} ${req.path}`, Number(result?.id || 0), s.auditNote || {});
    await s.add("requests", { key, fingerprint, result });
    return result;
  });
  res.json(result);
}
// 2.2.2: who may READ a row. Purchase orders and goods receipts are also
// readable with Inventory rights (store keepers receive against them);
// supplier bills and payments stay with Purchasing.
const readModule = (kind, row) =>
  (kind === "orders" || kind === "fulfillments") && row?.kind === "PURCHASE" ? ["PURCHASES", "INVENTORY"] : resourceModule(kind, row);
// 2.2.2: each report needs Reports read AND read rights on its own area.
const REPORT_AREA = {
  stockByStore: "INVENTORY", stockLedger: "INVENTORY", inventoryValuation: "INVENTORY", batchReport: "INVENTORY", fgAgeing: "INVENTORY", wastageSummary: "INVENTORY", highValueControl: "INVENTORY",
  salesByCategory: "SALES", salesByItem: "SALES", salesByRep: "SALES", topCustomers: "SALES", customerAgeing: "SALES", invoicedNotDispatched: "SALES", grossMargin: "SALES",
  openPurchaseOrders: "PURCHASES", topSuppliers: "PURCHASES", rmPriceTrend: "PURCHASES", grni: "PURCHASES",
};
const FINANCE_AREAS = ["ACCOUNTING", "FINANCE", "BANKING"];
function reportPermission(req, c, name) {
  permission(req, c, "REPORTS");
  const area = REPORT_AREA[name] || FINANCE_AREAS;
  if (!permitted(req.user, c, area, "READ")) fail(`This report needs ${Array.isArray(area) ? "accounting or finance" : area.toLowerCase()} read rights`, 403);
}
const resourceModule = (kind, row) =>
  kind === "expenses"
    ? row.entityType === "BANK"
      ? "BANKING"
      : "ACCOUNTING"
    : domain.moduleFor(kind, row);
app.get(
  "/api/v1/companies",
  wrap(async (req, res) => {
    const { db } = await connect();
    // a system administrator opens every company, including those created by others
    if (req.user.role === "ADMIN") await db.collection("companies").updateMany({ memberIds: { $ne: req.user.id } }, { $addToSet: { memberIds: req.user.id } });
    res.json(
      (
        await db
          .collection("companies")
          .find({ memberIds: req.user.id })
          .toArray()
      ).map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        baseCurrency: c.baseCurrency,
        address: c.address,
        phone: c.phone,
        taxNumber: c.taxNumber,
        schemaVersion: c.schemaVersion || 15,
        setupMode: c.setupMode || "STANDARD",
        branding: c.branding || null,
        fiscalYearStart: fiscal.firstMonth(c),
        fiscalYearName: c.fiscalYearName === "END" ? "END" : "START",
        fiscalYearChosen: !!c.fiscalYearStart,
        myRoleCount: req.user.role === "ADMIN" ? 99 : (platform.activeRoles(req.user).find((x) => x.companyId === c.id)?.roleIds || []).length + (req.user.permissions || []).filter((p) => p.companyId === c.id).length,
      })),
    );
  }),
);
app.post(
  "/api/v1/companies",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      if (req.user.role !== "ADMIN") fail("Administrator required", 403);
      await platform.checkLimit(s.db, "companies");
      const counter = await s
        .collection("globalCounters")
        .findOneAndUpdate(
          { _id: "companies" },
          { $inc: { value: 1 } },
          { session: s.session, returnDocument: "after" },
        );
      const name = text(req.body.name, "Company name"),
        currency = text(req.body.baseCurrency, "Currency", 3);
      if (!/^[A-Z]{3}$/.test(currency))
        fail("Use a three-letter currency code");
      // 2.3: companies start CLEAN (nothing pre-made) unless the standard template is chosen.
      const setupMode = req.body.setupMode === "STANDARD" ? "STANDARD" : "CLEAN";
      await seedCompany(
        s.db,
        s.session,
        counter.value,
        req.user.id,
        name,
        currency,
        setupMode,
      );
      const ns = new Store(s.db, s.session, counter.value, req.user.id);
      if (req.body.fiscalYearStart) await s.collection("companies").updateOne({ id: counter.value }, { $set: fiscal.checkSettings(req.body) }, { session: s.session });
      if (setupMode === "STANDARD") {
        await platform.seedRoles(ns);
        await cheques.seedLayout(ns);
      }
      await erp.upgrade(ns);
      const admins = (await s.db.collection("users").find({ role: "ADMIN" }, { session: s.session }).toArray()).map((u) => u.id);
      await s.collection("companies").updateOne({ id: counter.value }, { $addToSet: { memberIds: { $each: admins } } }, { session: s.session });
      for (const g of req.body.people || [])
        await platform.setUserAccess(s, (id) => (id === counter.value ? ns : storeOf(s)(id)), req.user, g.userId, [{ companyId: counter.value, roleIds: g.roleIds, roleCodes: g.roleCodes }], { onlyListed: true });
      return { id: counter.value, name, baseCurrency: currency, setupMode };
    }),
  ),
);
app.patch(
  "/api/v1/companies/:id",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      if (req.user.role !== "ADMIN" || Number(req.params.id) !== s.companyId)
        fail("Administrator of this company required", 403);
      const c = await s.db
        .collection("companies")
        .findOne({ id: s.companyId }, { session: s.session });
      if (req.body.baseCurrency && req.body.baseCurrency !== c.baseCurrency)
        fail("Base currency is immutable");
      const patch = {
        name: text(req.body.name, "Company name"),
        address: String(req.body.address || ""),
        phone: String(req.body.phone || ""),
        taxNumber: String(req.body.taxNumber || ""),
      };
      await s.db
        .collection("companies")
        .updateOne(
          { id: s.companyId },
          { $set: patch },
          { session: s.session },
        );
      await s.audit("COMPANY_UPDATED", s.companyId, { changes: await audit.changes(s, { name: c.name, address: c.address, phone: c.phone, taxNumber: c.taxNumber }, patch) });
      return {
        id: s.companyId,
        ...patch,
        code: c.code,
        baseCurrency: c.baseCurrency,
      };
    }),
  ),
);
// 2.3: company branding — colours and logo used by the whole interface for this company.
const HEX = /^#[0-9a-fA-F]{6}$/;
app.post("/api/v1/companies/:id/branding", wrap(async (req, res) => mutate(req, res, async (s) => {
  if (Number(req.params.id) !== s.companyId) fail("Open the company first", 409);
  companyAdmin(req, s.companyId);
  const b = req.body || {};
  const branding = {};
  for (const k of ["primary", "accent", "sidebar", "topbar"]) {
    if (b[k] == null || b[k] === "") continue;
    if (!HEX.test(String(b[k]))) fail(`${k} must be a colour like #1F6FEB`);
    branding[k] = String(b[k]).toUpperCase();
  }
  branding.mode = b.mode === "dark" ? "dark" : "light";
  branding.density = b.density === "compact" ? "compact" : "comfortable";
  if (b.logo) {
    const logo = String(b.logo);
    if (!/^data:image\/(png|jpeg|svg\+xml|webp);base64,/.test(logo)) fail("Logo must be a PNG, JPG, SVG or WEBP image");
    if (logo.length > 300000) fail("Logo must be smaller than about 200 KB");
    branding.logo = logo;
  } else if (b.logo === null) branding.logo = null;
  else {
    const c = await s.db.collection("companies").findOne({ id: s.companyId }, { session: s.session });
    branding.logo = c?.branding?.logo || null;
  }
  await s.db.collection("companies").updateOne({ id: s.companyId }, { $set: { branding } }, { session: s.session });
  await s.audit("COMPANY_BRANDING", s.companyId, { ...branding, logo: branding.logo ? "set" : null });
  return { id: s.companyId, branding };
})));
app.get(
  "/api/v1/users",
  wrap(async (req, res) => {
    const s = await readStore(req);
    permission(req, s.companyId, "CONTROLS");
    const cs = await s.db.collection("companies").find({}).toArray();
    res.json(
      (
        await s.db
          .collection("users")
          .find({})
          .toArray()
      ).map((u) => ({ ...publicUser(u), companies: cs.filter((c) => u.role === "ADMIN" || (c.memberIds || []).includes(u.id)).map((c) => ({ companyId: c.id, name: c.name })) })),
    );
  }),
);
app.post(
  "/api/v1/users",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      if (req.user.role !== "ADMIN") fail("Administrator required", 403);
      await platform.checkLimit(s.db, "users");
      const b = req.body,
        email = text(b.email, "Email").toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Invalid email");
      const password = text(b.password, "Password", 200);
      if (password.length < 12)
        fail("Use a password of at least 12 characters");
      if (!["ADMIN", "STAFF"].includes(b.role)) fail("Choose ADMIN or STAFF");
      const permissions = validatePermissions(b.permissions, s.companyId);
      const counter = await s
        .collection("globalCounters")
        .findOneAndUpdate(
          { _id: "users" },
          { $inc: { value: 1 } },
          { session: s.session, returnDocument: "after" },
        );
      const user = {
        id: counter.value,
        email,
        fullName: text(b.fullName, "Full name"),
        passwordHash: await bcrypt.hash(password, 12),
        role: b.role,
        isActive: true,
        tokenVersion: 1,
        permissions,
      };
      // Access is given company by company: b.access = [{ companyId, roleIds, roleCodes }].
      user.companyRoles = [];
      await s.collection("users").insertOne(user, { session: s.session });
      if (b.role === "ADMIN") await s.collection("companies").updateMany({}, { $addToSet: { memberIds: user.id } }, { session: s.session });
      else if (permissions.length) await s.collection("companies").updateOne({ id: s.companyId }, { $addToSet: { memberIds: user.id } }, { session: s.session });
      const access = Array.isArray(b.access) ? b.access : b.roleIds?.length ? [{ companyId: s.companyId, roleIds: b.roleIds }] : [];
      if (access.length && b.role !== "ADMIN") user.companyRoles = (await platform.setUserAccess(s, storeOf(s), req.user, user.id, access, { onlyListed: true })).companyRoles;
      await s.audit("USER_CREATED", user.id, { access: user.companyRoles });
      const cs = await s.db.collection("companies").find({ memberIds: user.id }, { session: s.session }).toArray();
      return { ...publicUser(user), companies: cs.map((c) => ({ companyId: c.id, name: c.name })) };
    }),
  ),
);
function storeOf(s) { return (companyId) => (companyId === s.companyId ? s : new Store(s.db, s.session, companyId, s.userId)); }
const PROJECT_SAVE = { jobs: projects.job, jobBudgets: projects.budget, ious: projects.iou, timesheets: projects.timesheet, jobIssues: (s, b, old) => (old ? fail("Material issues are posted; issue a return instead", 409) : projects.materialIssue(s, b)), jobAllocations: (s, b, old) => (old ? fail("Allocations are posted; reverse instead", 409) : projects.allocation(s, b)) };
const STRUCT_SAVE = {
  roles: (s, b, old) => platform.saveRole(s, b, old),
  approvalMaps: (s, b, old) => platform.saveApprovalMap(s, b, old),
  automationSchedules: (s, b, old) => platform.saveSchedule(s, b, old),
  chequeLayouts: (s, b, old) => cheques.saveLayout(s, b, old),
  bins: (s, b, old) => bins.saveBin(s, b, old),
  stockAdjustments: (s, b, old) => adjustments.save(s, b, old),
  binStocks: () => fail("Bin stock changes only through stock movements and bin moves", 409),
  binMoves: () => fail("Use Inventory › Bin move", 409),
  accountMappings: () => fail("Use General ledger › Account mapping", 409),
  assets: (s, b, old) => structure.saveAsset(s, b, old),
  cashTransactions: (s, b, old) => structure.saveCashTransaction(s, b, old),
  fundTransfers: (s, b, old) => (old ? fail("Fund transfers are posted; reverse with a new transfer", 409) : structure.saveFundTransfer(s, b)),
};
const STRUCT_ACTION = {
  stockAdjustments: (s, id, action, b) => adjustments.act(s, id, action, b),
  assets: (s, id, action, b) =>
    action === "capitalize" ? structure.capitalize(s, id, b)
    : action === "dispose" ? structure.disposeAsset(s, id, b)
    : action === "split" ? structure.splitAsset(s, id, b)
    : action === "transfer" ? structure.transferAsset(s, id, b)
    : action === "depreciate" ? structure.depreciateAsset(s, id, b)
    : fail("Unknown asset action", 404),
  cashTransactions: (s, id, action, b) => (action === "release" ? structure.releaseCashTransaction(s, id) : action === "void" ? structure.voidCashTransaction(s, id, b) : fail("Unknown action", 404)),
};
STRUCT_ACTION.faDepreciationRuns = (s, id, action, b) => (action === "reverse" ? structure.reverseRun(s, id, b) : fail("Unknown action", 404));
const PROJECT_ACTION = { jobs: projects.jobAction, jobBudgets: projects.budgetAction, ious: projects.iouAction, timesheets: projects.timesheetAction, jobAllocations: projects.allocationAction };
function validatePermissions(rows, c) {
  const modules = [
    "SALES",
    "PURCHASES",
    "INVENTORY",
    "ACCOUNTING",
    "BANKING",
    "FINANCE",
    "ASSETS",
    "CONTROLS",
    "REPAIRS",
    "REPORTS",
    "POS",
    "PROJECTS",
  ];
  if (!Array.isArray(rows)) return [];
  return rows.map((p) => {
    if (!modules.includes(p.moduleCode)) fail("Invalid permission module");
    return {
      companyId: c,
      moduleCode: p.moduleCode,
      canRead: !!p.canRead,
      canWrite: !!p.canWrite,
      canApprove: !!p.canApprove,
      canDelete: !!p.canDelete,
      ...(p.moduleCode==="BANKING"?{bankRole:["CLERK","SUPERVISOR","FINANCE_MANAGER","AUDITOR"].includes(p.bankRole)?p.bankRole:(p.canApprove?"SUPERVISOR":p.canWrite?"CLERK":"AUDITOR")}:{}),
    };
  });
}
app.patch(
  "/api/v1/users/:id",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      if (req.user.role !== "ADMIN") fail("Administrator required", 403);
      const id = positive(req.params.id);
      if (
        id === req.user.id &&
        (req.body.isActive === false || req.body.role === "STAFF")
      )
        fail("You cannot disable or demote your own administrator account");
      const old = await s
        .collection("users")
        .findOne({ id }, { session: s.session });
      if (!old) fail("User not found", 404);
      const patch = {
        fullName: text(req.body.fullName || old.fullName, "Full name"),
      };
      if (req.body.role) {
        if (!["ADMIN", "STAFF"].includes(req.body.role)) fail("Invalid role");
        patch.role = req.body.role;
      }
      if (req.body.isActive !== undefined) patch.isActive = !!req.body.isActive;
      if (req.body.permissions)
        patch.permissions = [
          ...(old.permissions || []).filter((p) => p.companyId !== s.companyId),
          ...validatePermissions(req.body.permissions, s.companyId),
        ];
      if (req.body.password) {
        if (req.body.password.length < 12)
          fail("Password needs at least 12 characters");
        patch.passwordHash = await bcrypt.hash(req.body.password, 12);
      }
      if (req.body.email && String(req.body.email).toLowerCase() !== old.email) {
        patch.email = text(req.body.email, "Email").toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email)) fail("Invalid email");
        if (await s.collection("users").findOne({ email: patch.email }, { session: s.session })) fail("Another user has this email", 409);
      }
      // signed-in sessions end only when sign-in details, type or status change
      const signOut = patch.passwordHash || patch.email || (patch.role && patch.role !== old.role) || (patch.isActive !== undefined && patch.isActive !== (old.isActive !== false));
      await s.collection("users").updateOne({ id }, { $set: patch, ...(signOut ? { $inc: { tokenVersion: 1 } } : {}) }, { session: s.session });
      if (patch.role === "ADMIN" && old.role !== "ADMIN") await s.collection("companies").updateMany({}, { $addToSet: { memberIds: id } }, { session: s.session });
      if (patch.role === "STAFF" && old.role === "ADMIN" && !Array.isArray(req.body.access)) {
        // no longer an administrator: keep only companies where the person has roles or rights
        const held = new Set([...(old.companyRoles || []).filter((x) => x.roleIds?.length), ...(patch.permissions || old.permissions || [])].map((x) => x.companyId));
        await s.collection("companies").updateMany({ id: { $nin: [...held] } }, { $pull: { memberIds: id } }, { session: s.session });
      }
      let companyRoles = old.companyRoles || [];
      if (Array.isArray(req.body.access) && (patch.role || old.role) !== "ADMIN") ({ companyRoles } = await platform.setUserAccess(s, storeOf(s), req.user, id, req.body.access));
      await s.audit("USER_UPDATED", id, { changes: [...await audit.changes(s, { fullName: old.fullName, email: old.email, role: old.role, active: old.isActive !== false }, { fullName: patch.fullName, email: patch.email || old.email, role: patch.role || old.role, active: patch.isActive ?? (old.isActive !== false) }), ...(patch.passwordHash ? [{ field: "Password", from: "", to: "Changed" }] : [])] });
      return publicUser({ ...old, ...patch, companyRoles });
    }),
  ),
);
function gridModules(screen){const module=domain.TYPES[screen]?.module;if(module==='TRADE')return ['SALES','PURCHASES'];if(module)return [module];return ({companies:['CONTROLS'],users:['CONTROLS'],reports:['REPORTS'],'report-catalog':['REPORTS'],dashboard:['REPORTS'],journal:['ACCOUNTING'],bank:['BANKING'],adjustment:['INVENTORY'],transfer:['INVENTORY'],search:['CONTROLS'],'value-adjustment':['INVENTORY'],'foreign-settlement':['SALES','PURCHASES'],'bank-import':['BANKING'],'bank-auto-match':['BANKING'],'bank-recon':['BANKING'],'master-import':['CONTROLS'],'ar-invoices':['SALES'],'ar-cash-sales':['SALES'],'ar-receipts':['SALES'],'ar-credits':['SALES'],'ar-prepayments':['SALES'],'ar-apply':['SALES'],'ap-bills':['PURCHASES'],'ap-payments':['PURCHASES'],'ap-debits':['PURCHASES'],'ap-prepayments':['PURCHASES'],'ap-apply':['PURCHASES'],'purchase-orders':['PURCHASES'],'sales-orders':['SALES'],grn:['PURCHASES'],'bill-from-grn':['PURCHASES'],'erp-reports':['REPORTS'],statements:['REPORTS'],'stock-dashboard':['INVENTORY'],'month-end':['REPORTS'],'project-dashboard':['PROJECTS'],'job-pl':['PROJECTS'],'project-reports':['PROJECTS'],'access-guide':['CONTROLS'],'fa-reports':['ASSETS'],'fa-depreciation':['ASSETS'],'fa-convert':['ASSETS'],'ar-ageing':['SALES'],'ap-ageing':['PURCHASES'],'ar-balance-gl':['SALES'],'ap-balance-gl':['PURCHASES'],'ar-write-off':['SALES'],'vat-returns':['FINANCE'],'cheque-register':['BANKING'],'bank-rec':['BANKING'],'bank-tick':['BANKING'],'ar-statement':['SALES'],'ap-statement':['PURCHASES'],'run-recognition':['FINANCE'],'data-import':['CONTROLS']})[screen]||[];}
function gridAccess(req,c,screen,all=false){const modules=gridModules(screen);return modules.length>0&&(all?modules.every(m=>permitted(req.user,c,m,'READ')):modules.some(m=>permitted(req.user,c,m,'READ')));}
app.get('/api/v1/grid-views',wrap(async(req,res)=>{const s=await readStore(req),{screen,gridKey}=gridViews.scope(req.query);if(!gridAccess(req,s.companyId,screen))fail('Screen access denied',403);const views=(await s.all('gridViews',{screen,gridKey})).filter(v=>!v.deleted&&(v.ownerId===req.user.id||v.shared&&gridAccess(req,s.companyId,screen,true)));const p=(await s.all('gridPreferences',{screen,gridKey,ownerId:req.user.id}))[0];res.json({views,userId:req.user.id,canShare:req.user.role==='ADMIN',defaultViewId:views.some(v=>v.id===p?.defaultViewId)?p.defaultViewId:null});}));
app.post('/api/v1/grid-views',wrap(async(req,res)=>mutate(req,res,async s=>{const {screen}=gridViews.scope(req.body);if(!gridAccess(req,s.companyId,screen))fail('Screen access denied',403);return gridViews.saveView(s,req.body,req.user,req.user.role==='ADMIN');})));
app.post('/api/v1/grid-views/:id/:action',wrap(async(req,res)=>mutate(req,res,async s=>{const v=await s.get('gridViews',req.params.id);if(!gridAccess(req,s.companyId,v.screen))fail('Screen access denied',403);return gridViews.viewAction(s,positive(req.params.id),req.params.action,req.body,req.user,gridAccess(req,s.companyId,v.screen,true));})));
app.get(
  "/api/v1/data/:kind",
  wrap(async (req, res) => {
    const s = await readStore(req),
      kind = req.params.kind;
    if (!domain.TYPES[kind] && kind !== "expenses")
      fail("Unknown record type", 404);
    const filter = {};
    if (req.query.kind) filter.kind = String(req.query.kind);
    if (req.query.entityType) filter.entityType = String(req.query.entityType);
    if (domain.TYPES[kind]?.module !== "TRADE" && kind !== "expenses")
      permission(req, s.companyId, domain.TYPES[kind].module);
    if (domain.TYPES[kind]?.module === "PROJECTS" && !(await projects.enabled(s))) return res.json([]);
    let rows = await s.all(kind, filter);
    rows = rows.filter((r) =>
      permitted(req.user, s.companyId, readModule(kind, r), "READ"),
    );
    if (kind === "stocks")
      rows = rows.map((r) => ({ ...r, quantity: r.quantity4 / 10000 }));
    res.json(kind==='bankAccounts'?rows.map(r=>({...r,accountNumber:'••••'+String(r.accountNumber||'').slice(-4)})):rows);
  }),
);
app.post(
  "/api/v1/data/:kind",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      const kind = req.params.kind,
        b = req.body;
      // A goods receipt / delivery takes its module from the order it fulfils.
      if (kind === "fulfillments" && b.orderId && !b.kind) b.kind = (await s.get("orders", b.orderId)).kind;
      // 2.2: store keepers (Inventory write) may post goods receipts against purchase orders.
      if (!(kind === "fulfillments" && b.kind === "PURCHASE" && permitted(req.user, s.companyId, "INVENTORY", "WRITE")))
        permission(req, s.companyId, resourceModule(kind, b), "WRITE");
      if (PROJECT_SAVE[kind]) return PROJECT_SAVE[kind](s, b, null);
      if (STRUCT_SAVE[kind]) return STRUCT_SAVE[kind](s, b, null);
      if (domain.TYPES[kind]?.module === "PROJECTS" && !(await projects.enabled(s))) fail("The Projects module is not active", 403);
      if (domain.TYPES[kind]?.fields) return domain.master(s, kind, b, null);
      if (
        [
          "branches",
          "costCenters",
          "budgets",
          "activities",
          "supplierPrices",
        ].includes(kind)
      )
        return enterprise.simple(s, kind, b);
      switch (kind) {
        case "priceLists":
          return erp.priceList(s, b, null);
        case "boms":
          return erp.bom(s, b, null);
        case "productionBatches":
          return erp.batch(s, b, null);
        case "dispatches":
          return erp.dispatch(s, b);
        case "posReturns":
          permission(req, s.companyId, "SALES", "WRITE");
          return enterprise.posReturn(s, b);
        case "repairReservations":
          return enterprise.reservation(s, b);
        case "warrantyClaims":
          return enterprise.warrantyClaim(s, b);
        case "paymentPlans":
          return enterprise.paymentPlan(s, b);
        case "revaluations":
          return enterprise.revalue(s, b);
        case "exchangeRates":
          return saveRate(s, b);
        case "credits":
          return enterprise.credit(s, b);
        case "advances":
          return enterprise.advance(s, b);
        case "fulfillments":
          return enterprise.fulfill(s, b);
        case "stockCounts":
          return enterprise.stockCount(s, b);
        case "posSessions":
          return enterprise.session(s, b);
        case "posSales":
          permission(req, s.companyId, "SALES", "WRITE");
          return enterprise.checkout(s, b);
        case "yearCloses":
          if (req.user.role !== "ADMIN") fail("Administrator required", 403);
          return enterprise.yearClose(s, b);
        case "requisitions":
          return enterprise.requisition(s, b);
        case "cheques":
          return enterprise.cheque(s, b);
        case "documents":
          return domain.document(s, b, null);
        case "settlements":
          return domain.settlement(s, b);
        case "orders":
          return domain.order(s, b, null);
        case "bankLines":
          return domain.bankLine(s, b);
        case "bankReconciliations":
          return domain.reconciliation(s, b);
        case "assets":
          return domain.asset(s, b);
        case "recurring":
          return ops.recurring(s, b);
        case "deferrals":
          return ops.deferral(s, b);
        case "repairs":
          return ops.repair(s, b);
        case "rfqs":
          return ops.rfq(s, b);
        case "supplierQuotes":
          return ops.supplierQuote(s, b);
        default:
          fail("Use the documented workflow action for this record", 405);
      }
    }),
  ),
);
app.patch(
  "/api/v1/data/:kind/:id",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      const kind = req.params.kind,
        b = req.body;
      if (!domain.TYPES[kind]) fail("Unknown record type", 404);
      const old = await s.get(kind, req.params.id);
      permission(req, s.companyId, resourceModule(kind, old), "WRITE");
      const saved = await (async () => {
      if (PROJECT_SAVE[kind]) return PROJECT_SAVE[kind](s, b, old);
      if (STRUCT_SAVE[kind]) return STRUCT_SAVE[kind](s, b, old);
      if (domain.TYPES[kind].fields) return domain.master(s, kind, b, old);
      if (
        [
          "branches",
          "costCenters",
          "budgets",
          "activities",
          "supplierPrices",
        ].includes(kind)
      )
        return enterprise.simple(s, kind, b, old);
      if (kind === "documents") return domain.document(s, b, old);
      if (kind === "orders") return domain.order(s, b, old);
      if (kind === "priceLists") return erp.priceList(s, b, old);
      if (kind === "boms") return erp.bom(s, b, old);
      if (kind === "productionBatches") return erp.batch(s, b, old);
      fail("This record requires its controlled workflow", 409);
      })();
      s.auditNote = { table: kind, changes: await audit.changes(s, old, saved) };
      return saved;
    }),
  ),
);
app.post(
  "/api/v1/actions/:kind/:id/:action",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      const { kind, action } = req.params,
        id = positive(req.params.id),
        b = req.body;
      const table = kind === "expenses" ? "expenses" : kind;
      if (!domain.TYPES[kind] && kind !== "expenses")
        fail("Unknown record type", 404);
      const record = await s.get(table, id);
      // Approval-map decisions are authorised by the map (approver, role or delegate), not by module rights.
      if (!(kind === "approvals" && record.mode === "MAP")) permission(
        req,
        s.companyId,
        resourceModule(kind, record),
        // 2.5: approving a stock count needs the approve right only; the counter has the write right.
        kind === "approvals" || kind === "stockCounts" ? "APPROVE" : "WRITE",
      );
      if (PROJECT_ACTION[kind]) return PROJECT_ACTION[kind](s, id, action, b);
      if (STRUCT_ACTION[kind]) return STRUCT_ACTION[kind](s, id, action, b);
      if (kind === "repairReservations")
        return enterprise.reservationAction(s, id, action, b);
      if (kind === "warrantyClaims")
        return enterprise.claimAction(s, id, action, b);
      if (kind === "repairs" && action === "return-part")
        return enterprise.returnRepairPart(s, id, b);
      if (kind === "procurementAwards" && action === "approve") {
        permission(req, s.companyId, "PURCHASES", "APPROVE");
        if (record.status !== "PENDING" || record.editors.includes(s.userId))
          fail("Independent award approval required", 403);
        await s.audit("PROCUREMENT_AWARD_APPROVED", id);
        return s.set(kind, id, { status: "APPROVED", approvedBy: s.userId });
      }
      if (kind === "paymentPlans") {
        if (action === "approve")
          permission(req, s.companyId, "PURCHASES", "APPROVE");
        return enterprise.paymentPlanAction(s, id, action, b);
      }
      if (kind === "expenses" && action === "reverse")
        return enterprise.reverseBank(s, id, b);
      if (kind === "credits") return enterprise.creditAction(s, id, action, b);
      if (kind === "applications" && action === "reverse") return enterprise.reverseApplication(s, id, b);
      if (kind === "advances")
        return enterprise.advanceAction(s, id, action, b);
      if (kind === "stockCounts") {
        permission(req, s.companyId, "INVENTORY", "APPROVE");
        return enterprise.countAction(s, id, action, b);
      }
      if (kind === "requisitions") {
        if (action === "approve")
          permission(req, s.companyId, "PURCHASES", "APPROVE");
        return enterprise.requisitionAction(s, id, action, b);
      }
      if (kind === "posSessions" && action === "close")
        return enterprise.closeSession(s, id, b);
      if (kind === "cheques") return enterprise.chequeAction(s, id, action, b);
      if (kind === "assets" && action === "dispose")
        return enterprise.dispose(s, id, b);
      if (kind === "assets" && action === "transfer")
        return enterprise.assetTransfer(s, id, b);
      if (kind === "bankLines" && action === "unmatch") {
        if(record.matchId)return bankRecon.unmatch(s,record.matchId,b);
        return enterprise.unmatch(s,id,b);
      }
      if (kind === "journals" && action === "reverse")
        return enterprise.reverseJournal(s, id, b);
      if (kind === "priceLists") {
        if (action === "approve") permission(req, s.companyId, "SALES", "APPROVE");
        return erp.priceListAction(s, id, action, b);
      }
      if (kind === "productionBatches") { if (action === "reopen" || (action === "cancel" && record.status !== "DRAFT")) permission(req, s.companyId, "INVENTORY", "APPROVE"); return erp.batchAction(s, id, action, b); }
      if (kind === "documents") {
        if (action === "post") {
          if (b.overrideCreditLimit) {
            permission(req, s.companyId, "SALES", "APPROVE");
            s.overrideCreditLimit = true;
          }
          return domain.postDocument(s, id);
        }
        if (action === "reverse") return domain.reverseDocument(s, id, b);
        if (action === "void" && record.status === "DRAFT") {
          text(b.reason, "Reason");
          await domain.invalidate(s, "DOCUMENT", id);
          await erp.releaseOrderLines(s, record);
          return s.set(kind, id, { status: "VOID", reason: b.reason });
        }
      }
      if (kind === "settlements" && action === "reverse")
        return domain.reverseSettlement(s, id, b);
      if (kind === "orders") return domain.orderAction(s, id, action, b);
      if (
        kind === "expenses" &&
        action === "void" &&
        record.status === "DRAFT"
      ) {
        text(b.reason, "Reason");
        await domain.invalidate(s, record.entityType, id);
        return s.set(kind, id, { status: "VOID", reason: b.reason });
      }
      if (kind === "expenses" && action === "post")
        return record.entityType === "BANK"
          ? domain.bankPost(s, id)
          : domain.postJournalDraft(s, id);
      if (kind === "approvals" && action === "decide") {
        const a = await s.get("approvals", id);
        if (a.mode === "MAP") return platform.decideMap(s, a, b);
        return domain.decideApproval(s, id, b);
      }
      if (kind === "recurring" && action === "run")
        return ops.recurringRun(s, id, b);
      if (kind === "deferrals" && action === "recognize")
        return ops.recognize(s, id, b);
      if (kind === "repairs") return ops.repairAction(s, id, action, b);
      if (kind === "rfqs") return ops.rfqAction(s, id, action, b);
      if (kind === "assets") return domain.assetAction(s, id, action, b);
      if (kind === "periods") {
        permission(req, s.companyId, "ACCOUNTING", "APPROVE");
        return fiscal.setStatus(s, id, action, b, { admin: req.user.role === "ADMIN" });
      }
      if (kind === "yearCloses" && action === "reopen") {
        if (req.user.role !== "ADMIN") fail("Administrator required", 403);
        return fiscal.reopenYear(s, id, b);
      }
      if (kind === "bankLines" && action === "candidates")
        return enterprise.bankCandidates(s, id);
      if (kind === "bankLines" && action === "match") {
        const result=await bankRecon.match(s,{bankAccountId:record.bankAccountId,bankLineIds:[id],erpItems:[{journalId:Number(b.journalId),lineIndex:Number(b.lineIndex)}],method:'MANUAL'});
        return {...result,journalId:Number(b.journalId),lineIndex:Number(b.lineIndex)};
      }
      if (kind === "bankReconciliations" && action === "reopen") {
        bankRecon.requireFinanceManager(s);
        const later=(await s.all('bankReconciliations',{bankAccountId:record.bankAccountId})).some(r=>r.status==='COMPLETED'&&r.date>record.date)||(await s.all('bankReconSessions',{bankAccountId:record.bankAccountId})).some(r=>r.status==='APPROVED'&&r.periodTo>record.date);if(later)fail('Only the latest closed reconciliation can be reopened',409);
        text(b.reason, "Reopening reason");
        if (record.status !== "COMPLETED")
          fail("Only completed reconciliations can be reopened");
        await s.audit("BANK_RECONCILIATION_REOPENED", id);
        return s.set(kind, id, { status: "REOPENED", reopenReason: b.reason });
      }
      if (kind === "bankReconciliations" && action === "complete") {
        if (record.status === "COMPLETED") return record;
        bankRecon.requireFinanceManager(s);if(record.createdBy===s.userId)fail("The preparer cannot approve their own reconciliation",403);
        await domain.approved(s, "RECONCILIATION", record);
        // Revalidate at completion; preparing a reconciliation is not a balance lock.
        const bank = await s.get("bankAccounts", record.bankAccountId),
          lines = await s.all("bankLines", { bankAccountId: bank.id });
        if (
          lines.some((l) => l.date <= record.date && l.status === "UNMATCHED")
        )
          fail("Statement changed; prepare a new reconciliation", 409);
        const report = await domain.report(s, "trial-balance", record.date);
        if (
          report.rows.find((a) => a.id === bank.glAccountId)?.balanceMinor !==
          record.closingBalanceMinor
        )
          fail("Ledger changed; prepare a new reconciliation", 409);
        await s.audit("BANK_RECONCILED", id);
        return s.set(kind, id, { status: "COMPLETED" });
      }
      fail("Action unavailable in the current record state", 409);
    }),
  ),
);
app.post(
  "/api/v1/workflows/:action",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      const b = req.body,
        action = req.params.action;
      const module = {
        adjustment: "INVENTORY",
        transfer: "INVENTORY",
        "bin-move": "INVENTORY",
        "sscl-accrual": "FINANCE",
        journal: "ACCOUNTING",
        bank: "BANKING",
        approval: "CONTROLS",
        pos: "POS",
        "foreign-settlement": "TRADE",
        "value-adjustment": "INVENTORY",
        "master-import": "CONTROLS",
        "bank-import": "BANKING",
        "bank-auto-match": "BANKING",
        "cash-sale": "SALES",
        apply: "TRADE",
        "bill-from-grn": "PURCHASES",
      }[action];
      // Requesting approval is checked against the document's own module below.
      if (action !== "approval") permission(
        req,
        s.companyId,
        module === "TRADE"
          ? String(b.kind || "").startsWith("AP")
            ? "PURCHASES"
            : "SALES"
          : module,
        "WRITE",
      );
      if (action === "journal" && !String(b.bankRef || "").trim() && Array.isArray(b.lines)) {
        const banks = new Set((await s.all("bankAccounts")).map((x) => x.glAccountId));
        if (b.lines.some((l) => banks.has(Number(l.accountId))))
          fail("This journal moves money in a cash account. Record it in Cash management › Cash transactions (bank charges, interest, stamp duty) or Fund transfers, so the bank reference and reconciliation stay correct.");
      }
      if (action === "adjustment" && b.reasonCodeId) {
        const rc = await domain.active(s, "reasonCodes", b.reasonCodeId);
        b.offsetAccountId = rc.accountId;
        b.reason = b.reason ? `${rc.code}: ${b.reason}` : `${rc.code} ${rc.name}`;
      }
      if (action === "foreign-settlement")
        return enterprise.foreignSettlement(s, b);
      if (action === "value-adjustment")
        return enterprise.valueAdjustment(s, b);
      if (action === "master-import") {
        if (req.user.role !== "ADMIN") fail("Administrator required", 403);
        return enterprise.masterImport(s, b);
      }
      if (action === "bank-import") return enterprise.bankImport(s, b);
      if (action === "bank-auto-match") return enterprise.autoMatch(s, b);
      if (action === "cash-sale") {
        const r = await domain.pos(s, b);
        return { ...r.invoice, receiptNumber: r.receipt.number };
      }
      if (action === "apply") return erp.applyDocuments(s, b);
      if (action === "bill-from-grn") return erp.billFromGrn(s, b);
      if (action === "adjustment") {
        const item = await s.get("items", b.itemId);
        if (item.highValue && !b.opening) permission(req, s.companyId, "INVENTORY", "APPROVE");
        if (!b.opening && (await adjustments.mapsActive(s))) fail("Stock adjustments need approval in this company: use Inventory › Adjustment requests", 409);
        return domain.inventoryAdjustment(s, b);
      }
      if (action === "transfer") return domain.transferStock(s, b);
      if (action === "sscl-accrual") {
        return vat.accrueSscl(s, b);
      }
      if (action === "bin-move") { permission(req, s.companyId, "INVENTORY", "WRITE"); return bins.binMove(s, b); }
      if (action === "journal") return domain.journalDraft(s, b);
      if (action === "bank") return domain.bankDraft(s, b);
      if (action === "pos") {
        permission(req, s.companyId, "SALES", "WRITE");
        return domain.pos(s, b);
      }
      if (action === "approval") {
        const table = {
          DOCUMENT: "documents",
          ORDER: "orders",
          JOURNAL: "expenses",
          BANK: "expenses",
          RECONCILIATION: "bankReconciliations",
          CASH: "cashTransactions",
          PAYMENT: "settlements",
          ADJUSTMENT: "stockAdjustments",
        }[b.entityType];
        if (!table) fail("Invalid approval type");
        const record = await s.get(table, b.entityId);
        permission(req, s.companyId, resourceModule(table, record), "WRITE");
        const viaMap = await platform.requestMapApproval(s, b.entityType, record, table);
        if (viaMap) return viaMap;
        if (["CASH", "PAYMENT", "ADJUSTMENT"].includes(b.entityType)) fail("No approval map applies to this transaction");
        return domain.approvalRequest(s, b);
      }
      fail("Unknown workflow", 404);
    }),
  ),
);
app.get(
  "/api/v1/reports/datasets/:dataset",
  wrap(async (req, res) => {
    const s = await readStore(req);
    reportPermission(req, s.companyId, req.params.dataset);
    res.json((await analytics.erpDataset(s, req.params.dataset, req.query)) ?? (await dataset(s, req.params.dataset, req.query)));
  }),
);
app.get(
  "/api/v1/reports/:kind",
  wrap(async (req, res) => {
    const s = await readStore(req);
    reportPermission(req, s.companyId, req.params.kind);
    res.json(
      (await enterprise.reporting(s, req.params.kind, req.query)) ||
        (await domain.report(
          s,
          req.params.kind,
          req.query.asOf || req.query.to,
        )),
    );
  }),
);
app.get('/api/v1/bank/workspace',wrap(async(req,res)=>{const s=await readStore(req);permission(req,s.companyId,'BANKING');res.json(await bankRecon.workspace(s,positive(req.query.bankAccountId),String(req.query.from),String(req.query.to)));}));
app.get('/api/v1/bank/board',wrap(async(req,res)=>{const s=await readStore(req);permission(req,s.companyId,'BANKING');s.authUser=req.user;s.isAdmin=req.user.role==='ADMIN';res.json(await bankAuto.board(s,positive(req.query.bankAccountId),req.query.to?date(String(req.query.to)):undefined));}));
app.get('/api/v1/bank/candidates/:id',wrap(async(req,res)=>{const s=await readStore(req);permission(req,s.companyId,'BANKING');const l=await s.get('bankLines',req.params.id);res.json(await bankRecon.candidates(s,l,await s.get('bankAccounts',l.bankAccountId)));}));
app.get('/api/v1/bank/report',wrap(async(req,res)=>{const s=await readStore(req);permission(req,s.companyId,'BANKING');const r=await bankRecon.reports(s,{...req.query,bankAccountId:positive(req.query.bankAccountId),reconciliationId:req.query.reconciliationId?positive(req.query.reconciliationId):undefined});for(const key of ['preparedBy','approvedBy'])if(r[key])r[key+'Name']=(await s.collection('users').findOne({id:r[key]}))?.fullName||String(r[key]);res.json(req.query.format?await renderBankReport(r,req.query.format):r);}));
app.get('/api/v1/bank/imports/:id/file',wrap(async(req,res)=>{const s=await readStore(req);permission(req,s.companyId,'BANKING');const r=await s.get('bankStatementImports',req.params.id);res.json({fileName:r.fileName,fileBase64:r.originalBase64,mimeType:'application/octet-stream'});}));
app.post('/api/v1/bank/:action',wrap(async(req,res)=>mutate(req,res,async s=>{const b=req.body,action=req.params.action;permission(req,s.companyId,'BANKING','WRITE');s.fast();switch(action){
case 'preview':return bankRecon.previewImport(s,b);
case 'confirm':return bankRecon.confirmImport(s,positive(b.importId),b);
case 'undo-import':return bankRecon.undoImport(s,positive(b.importId),b);
case 'settings':return bankRecon.saveSettings(s,b);
case 'rule':return bankRecon.saveRule(s,b);
case 'learn-rule':return bankRecon.learnRule(s,b);
case 'auto-match':{const result=await bankRecon.MatchingEngine.run(s,positive(b.bankAccountId));return {...result,entriesCreated:await bankRecon.autoRules(s,positive(b.bankAccountId))};}
case 'match':return bankRecon.match(s,b);
case 'unmatch':return bankRecon.unmatch(s,positive(b.matchId),b);
case 'suggestion':return bankRecon.actSuggestion(s,positive(b.lineId),b);
case 'bulk-accept':return bankRecon.bulkAccept(s,b);
case 'create-entry':return bankRecon.createEntry(s,positive(b.lineId),b);
case 'resolve-suspense':return bankRecon.resolveSuspense(s,positive(b.lineId),b);
case 'exception':return bankRecon.exception(s,positive(b.lineId),b);
case 'start':return bankRecon.startSession(s,b);
case 'session':return bankRecon.sessionAction(s,positive(b.sessionId),b.action,b);
case 'nightly':bankRecon.requireSupervisor(s);return bankAuto.runAll(s);
case 'auto-import':return bankAuto.importStatement(s,b);
case 'auto-run':return bankAuto.run(s,positive(b.bankAccountId));
case 'auto-apply':{const r=await bankAuto.apply(s,positive(b.lineId),b);return {id:positive(b.lineId),type:b.type,matchId:r?.match?.id||r?.id||null};}
case 'auto-confirm-all':return bankAuto.confirmAll(s,positive(b.bankAccountId));
case 'auto-undo':return bankAuto.undo(s,positive(b.lineId),b);
case 'auto-finish':{const r=await bankAuto.finish(s,b);await bankToApprove(s);return r;}
case 'auto-settings':return bankAuto.saveSettings(s,b);
case 'auto-rule':return bankAuto.ruleAction(s,b);
case 'feed-create':return bankAuto.createFeed(s,positive(b.bankAccountId),req.tenant?.code||'main');
case 'feed-stop':return bankAuto.stopFeed(s,positive(b.bankAccountId));
default:fail('Unknown banking action',404);}})));
app.get('/api/v1/bank/missing-references',wrap(async(req,res)=>{const s=await readStore(req);permission(req,s.companyId,'BANKING');res.json(await bankReference.missingReferences(s));}));
app.post('/api/v1/bank/repair-reference',wrap(async(req,res)=>mutate(req,res,async s=>{permission(req,s.companyId,'BANKING','WRITE');return bankReference.repairReference(s,req.body);}))); 
app.get("/api/v1/erp/statements/:kind", wrap(async (req, res) => { const s = await readStore(req); reportPermission(req, s.companyId, "finance"); res.json(await statements.statement(s, req.params.kind, req.query)); }));
// 2.4: GL batches by module, two-way links to source documents, the posted-entries register.
app.get("/api/v1/gl/modules", wrap(async (req, res) => res.json(jmod.MODULES)));
app.get("/api/v1/gl/register", wrap(async (req, res) => { const s = await readStore(req); reportPermission(req, s.companyId, "finance"); res.json(await jmod.register(s, req.query)); }));
app.get("/api/v1/gl/journals/:id", wrap(async (req, res) => {
  const s = await readStore(req); reportPermission(req, s.companyId, "finance");
  const j = await s.get("journals", positive(req.params.id));
  const accounts = new Map((await s.all("accounts")).map((a) => [a.id, a]));
  const reversal = j.reversalJournalId ? await s.get("journals", j.reversalJournalId).catch(() => null) : null;
  const reverses = (await s.all("journals")).find((x) => x.reversalJournalId === j.id) || null;
  res.json({ ...j, module: j.module || (await jmod.moduleOf(s, j.sourceType, j.sourceId)), moduleName: jmod.MODULES[j.module] || "", source: await jmod.resolveSource(s, j),
    lines: j.lines.map((l) => ({ ...l, accountCode: accounts.get(l.accountId)?.code, accountName: accounts.get(l.accountId)?.name })),
    reversal: reversal && { id: reversal.id, batchNumber: reversal.batchNumber }, reverses: reverses && { id: reverses.id, batchNumber: reverses.batchNumber } });
}));
app.get("/api/v1/gl/source-journals", wrap(async (req, res) => {
  const s = await readStore(req); const table = String(req.query.table || ""); const id = positive(req.query.id);
  if (!domain.TYPES[table] && table !== "expenses") fail("Unknown record type", 404);
  const rec = await s.get(table, id);
  if (!permitted(req.user, s.companyId, readModule(table, rec), "READ")) fail("Access denied", 403);
  const accounts = new Map((await s.all("accounts")).map((a) => [a.id, a]));
  res.json((await jmod.journalsOf(s, table, id)).map((j) => ({ ...j, lines: j.lines.map((l) => ({ ...l, accountCode: accounts.get(l.accountId)?.code, accountName: accounts.get(l.accountId)?.name })) })));
}));
// ---------------------------------------------------------------- 2.7 fiscal calendar and audit
const closer = (req, s) => permission(req, s.companyId, "ACCOUNTING", "APPROVE");
app.get("/api/v1/fiscal/calendar", wrap(async (req, res) => { const s = await readStore(req); if (!FINANCE_AREAS.some((m) => permitted(req.user, s.companyId, m, "READ"))) fail("The fiscal calendar needs accounting read rights", 403); res.json(await fiscal.calendar(s)); }));
app.post("/api/v1/fiscal/settings", wrap(async (req, res) => mutate(req, res, async (s) => { companyAdmin(req, s.companyId); return fiscal.saveSettings(s, req.body); })));
app.post("/api/v1/fiscal/years", wrap(async (req, res) => mutate(req, res, async (s) => { closer(req, s); return fiscal.createYear(s, req.body); })));
app.post("/api/v1/fiscal/periods", wrap(async (req, res) => mutate(req, res, async (s) => { closer(req, s); return fiscal.act(s, req.body, { admin: req.user.role === "ADMIN" }); })));
app.post("/api/v1/fiscal/areas", wrap(async (req, res) => mutate(req, res, async (s) => { closer(req, s); return fiscal.setArea(s, req.body); })));
const auditCan = (req, s) => (m) => !req.disabledModules?.has(m) && permitted(req.user, s.companyId, m, "READ");
const auditor = (req, s) => { permission(req, s.companyId, "REPORTS"); if (!permitted(req.user, s.companyId, ["FINANCE", "CONTROLS"], "READ")) fail("The audit file needs finance read rights", 403); };
app.get("/api/v1/audit/checks", wrap(async (req, res) => { const s = await readStore(req); auditor(req, s); res.json(await audit.checks(s, req.query, auditCan(req, s))); }));
app.get("/api/v1/audit/schedule/:key", wrap(async (req, res) => { const s = await readStore(req); auditor(req, s); res.json(await audit.schedule(s, req.params.key, req.query, auditCan(req, s))); }));
app.get("/api/v1/audit/sample", wrap(async (req, res) => { const s = await readStore(req); auditor(req, s); res.json(await audit.sample(s, req.query, auditCan(req, s))); }));
app.get("/api/v1/audit/trail", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "CONTROLS"); res.json({ ...(await audit.trail(s, req.query)), types: audit.TYPES }); }));
app.get("/api/v1/audit/record", wrap(async (req, res) => {
  const s = await readStore(req), table = String(req.query.table || ""), id = positive(req.query.id);
  if (!domain.TYPES[table] && table !== "expenses") fail("Unknown record type", 404);
  if (!permitted(req.user, s.companyId, readModule(table, await s.get(table, id)), "READ")) fail("Access denied", 403);
  res.json(await audit.recordTrail(s, table, id));
}));
app.get("/api/v1/hub/:segment", wrap(async (req, res) => { const s = await readStore(req); res.json(await hub.segment(s, req.params.segment, (m) => permitted(req.user, s.companyId, m, "READ"))); }));
app.get("/api/v1/erp/ledger", wrap(async (req, res) => { const s = await readStore(req); reportPermission(req, s.companyId, "finance"); res.json(await statements.accountLedger(s, req.query)); }));
app.get("/api/v1/erp/dashboard/:kind", wrap(async (req, res) => { const s = await readStore(req); reportPermission(req, s.companyId, "finance"); res.json(await analytics.dashboard(s, req.params.kind, req.query)); }));
app.get("/api/v1/erp/sequences", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "CONTROLS"); res.json(await numbering.listSequences(s)); }));
app.post("/api/v1/erp/sequences", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "CONTROLS", "WRITE"); return numbering.saveSequence(s, req.body); })));
app.get("/api/v1/erp/sequence-mode", wrap(async (req, res) => { const s = await readStore(req); res.json(Object.fromEntries((await numbering.listSequences(s)).map((x) => [x.code, x.mode]))); }));
app.get("/api/v1/erp/bank-rec", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "BANKING"); res.json(await erp.bankRecView(s, req.query)); }));
app.post("/api/v1/erp/bank-rec", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "BANKING", "WRITE"); return erp.saveBankRec(s, req.body); })));
app.post("/api/v1/erp/bank-rec/:id/reopen", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "BANKING", "APPROVE"); return erp.undoBankRec(s, req.params.id); })));
app.get("/api/v1/erp/month-end", wrap(async (req, res) => { const s = await readStore(req); reportPermission(req, s.companyId, "finance"); res.json(await erp.monthEnd(s, req.query)); }));
app.get("/api/v1/projects/status", wrap(async (req, res) => { const s = await readStore(req); res.json({ enabled: await projects.enabled(s), canRead: permitted(req.user, s.companyId, "PROJECTS"), canApprove: permitted(req.user, s.companyId, "PROJECTS", "APPROVE"), isAdmin: req.user.role === "ADMIN" }); }));
app.post("/api/v1/projects/activate", wrap(async (req, res) => mutate(req, res, async (s) => { if (req.user.role !== "ADMIN") fail("Only an administrator can activate or deactivate the Projects module", 403); if (req.body.enabled !== false && !platform.licensed(await platform.licence(), "enableProjects")) fail("Projects & job costing is not in your licence. Contact your service provider.", 403); return projects.activate(s, req.body.enabled !== false); })));
app.get("/api/v1/projects/jobs/:id/summary", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "PROJECTS"); res.json(await projects.summary(s, positive(req.params.id), req.query)); }));
app.get("/api/v1/projects/dashboard/:kind", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "PROJECTS"); res.json(await projects.projectDashboard(s, req.params.kind, req.user)); }));
app.get("/api/v1/projects/report/:kind", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "PROJECTS"); const rows = await projects.dataset(s, req.params.kind, req.query); if (rows === null) fail("Unknown project report or module inactive", 404); res.json(rows); }));
app.get("/api/v1/projects/jobs", wrap(async (req, res) => { const s = await readStore(req); if (!(await projects.enabled(s))) return res.json([]); res.json((await s.all("jobs")).filter((j) => ["APPROVED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "FINANCIAL_CLOSURE"].includes(j.status)).map((j) => ({ id: j.id, number: j.number, name: j.name, status: j.status, customerId: j.customerId }))); }));
app.post("/api/v1/projects/post-timesheets", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "PROJECTS", "APPROVE"); return projects.postTimesheets(s, req.body); })));
app.post("/api/v1/projects/access/:userId", wrap(async (req, res) => mutate(req, res, async (s) => {
  if (req.user.role !== "ADMIN") fail("Administrator required", 403);
  const target = await s.db.collection("users").findOne({ id: positive(req.params.userId) }, { session: s.session });
  if (!target) fail("User not found", 404);
  const company = await s.db.collection("companies").findOne({ id: s.companyId }, { session: s.session });
  const incoming = validatePermissions(req.body.permissions || [], s.companyId);
  // 2.2.1: applying a template gives access to this company if the user had none.
  if (!company.memberIds.includes(target.id) && incoming.length) await s.db.collection("companies").updateOne({ id: s.companyId }, { $addToSet: { memberIds: target.id } }, { session: s.session });
  const mode = req.body.mode === "REPLACE" ? "REPLACE" : "MERGE";
  const others = (target.permissions || []).filter((p) => p.companyId !== s.companyId);
  let mine = mode === "REPLACE" ? [] : (target.permissions || []).filter((p) => p.companyId === s.companyId);
  for (const p of incoming) {
    const old = mine.find((x) => x.moduleCode === p.moduleCode);
    mine = mine.filter((x) => x.moduleCode !== p.moduleCode);
    mine.push(old && mode === "MERGE" ? { ...p, canRead: p.canRead || old.canRead, canWrite: p.canWrite || old.canWrite, canApprove: p.canApprove || old.canApprove, canDelete: p.canDelete || old.canDelete } : p);
  }
  await s.db.collection("users").updateOne({ id: target.id }, { $set: { permissions: [...others, ...mine], accessTemplate: String(req.body.template || "") } }, { session: s.session });
  await s.audit("ACCESS_TEMPLATE_APPLIED", target.id, { template: req.body.template, mode, modules: incoming.map((p) => p.moduleCode) });
  return { id: target.id, permissions: mine, template: req.body.template };
})));
app.post("/api/v1/erp/upgrade", wrap(async (req, res) => mutate(req, res, async (s) => { if (req.user.role !== "ADMIN") fail("Administrator required", 403); const co = await s.collection("companies").findOne({ id: s.companyId }, { session: s.session }); if (co?.setupMode !== "CLEAN") { await platform.seedRoles(s); await cheques.seedLayout(s); } return erp.upgrade(s); })));
app.post("/api/v1/erp/settings", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "CONTROLS", "WRITE"); const was = (await s.all("controlSettings"))[0], now = await erp.saveSettings(s, req.body); s.auditNote = { table: "controlSettings", changes: await audit.changes(s, was, now) }; return now; })));
app.delete("/api/v1/data/:kind/:id", wrap(async (req, res) => mutate(req, res, async (s) => {
  const kind = req.params.kind;
  if (!domain.TYPES[kind] && !["expenses", "boms"].includes(kind)) fail("Unknown record type", 404);
  const record = await s.get(kind, req.params.id);
  const module = resourceModule(kind, record);
  if (req.user.role !== "ADMIN" && !permitted(req.user, s.companyId, module, "DELETE"))
    fail("Deleting records needs the special Delete authority for " + module, 403);
  return erp.deleteRecord(s, kind, record.id, req.body);
})));
app.get(
  "/api/v1/search",
  wrap(async (req, res) => {
    const s = await readStore(req);
    res.json(await universalSearch(s,req.user,req.query,(u,c,m,a)=>!(typeof m==="string"&&req.disabledModules?.has(m))&&permitted(u,c,m,a),readModule));
  }),
);
app.get(
  "/api/v1/workspace",
  wrap(async (req, res) => {
    const s = await readStore(req),
      data = {};
    const kinds = [];
    for (const kind of [...Object.keys(domain.TYPES), "expenses", "controlSettings"]) {
      if (
        [
          "fulfillments",
          "recurring",
          "deferrals",
          "repairs",
          "rfqs",
          "supplierQuotes",
          "counts",
        ].includes(kind) &&
        !permitted(req.user, s.companyId, domain.TYPES[kind]?.module, "READ")
      )
        continue;
      // 2.2.2: nothing from an area switched off for this company.
      if (req.disabledModules?.has(domain.TYPES[kind]?.module)) continue;
      if (
        domain.TYPES[kind]?.module !== "TRADE" &&
        kind !== "expenses" && kind !== "controlSettings" &&
        !permitted(req.user, s.companyId, domain.TYPES[kind]?.module, "READ")
      )
        continue;
      kinds.push(kind);
    }
    // Load collections in parallel; audit history is capped to the latest 500 entries.
    await Promise.all(kinds.map(async (kind) => {
      const rows = kind === "audit"
        ? await s.collection("audit").find({ companyId: s.companyId }, { projection: { _id: 0 } }).sort({ id: -1 }).limit(500).toArray()
        : await s.all(kind);
      data[kind] = rows
        .filter((r) =>
          kind === "controlSettings" || (permitted(req.user, s.companyId, readModule(kind, r), "READ") && !req.disabledModules?.has(resourceModule(kind, r))),
        )
        .map((r) =>
          kind === "stocks" ? { ...r, quantity: r.quantity4 / 10000 } : kind==='bankAccounts'?{...r,accountNumber:'••••'+String(r.accountNumber||'').slice(-4)}:r,
        );
    }));
    // 2.2.2: the effective switches (company setting AND licence) so menus match what the server allows.
    data.features = await platform.features(s);
    // Names of the company's users (for approvals, delegation and history), never their rights.
    data.users = await s.db.collection("users").find({ id: { $in: (await s.db.collection("companies").findOne({ id: s.companyId })).memberIds || [] } }, { projection: { _id: 0, id: 1, fullName: 1, email: 1, isActive: 1 } }).toArray();
    // Every user who can tag documents sees the open job list (number, name, status only).
    if (await projects.enabled(s)) data.people = await s.db.collection("users").find({ id: { $in: (await s.db.collection("companies").findOne({ id: s.companyId })).memberIds }, isActive: true }, { projection: { _id: 0, id: 1, fullName: 1 } }).toArray();
    data.jobRefs = (await projects.enabled(s)) ? (await s.all("jobs")).filter((j) => ["APPROVED", "IN_PROGRESS", "ON_HOLD"].includes(j.status)).map((j) => ({ id: j.id, number: j.number, name: j.name, status: j.status, customerId: j.customerId })) : [];
    res.json(data);
  }),
);
// ---------------------------------------------------------------- 2.0 platform routes
const hostAdmin = (req) => { if (req.user.role !== "ADMIN" || req.tenant?.code !== "main") fail("Only a system administrator of the main tenant manages tenants", 403); };
const companyAdmin = (req, c) => { if (req.user.role !== "ADMIN" && !permitted(req.user, c, "CONTROLS", "APPROVE")) fail("Company administrator rights are required", 403); };
app.get("/api/v1/tenants", wrap(async (req, res) => { hostAdmin(req); res.json(await platform.listTenants()); }));
app.post("/api/v1/tenants", wrap(async (req, res) => { hostAdmin(req); res.json(await platform.createTenant(req.body, req.user)); }));
app.delete("/api/v1/tenants/:code", wrap(async (req, res) => { hostAdmin(req); res.json(await platform.removeTestTenant(String(req.params.code))); }));
app.post("/api/v1/tenants/:code/status", wrap(async (req, res) => { hostAdmin(req); res.json(await platform.setTenantStatus(String(req.params.code), String(req.body.status))); }));
app.get("/api/v1/access", wrap(async (req, res) => { const s = await readStore(req); companyAdmin(req, s.companyId); res.json({ users: await platform.accessMatrix(s), roles: await s.all("roles") }); }));
app.post("/api/v1/access/seed-roles", wrap(async (req, res) => mutate(req, res, async (s) => { companyAdmin(req, s.companyId); return { id: 0, added: (await platform.seedRoles(s)).length }; })));
app.post("/api/v1/access/roles/:roleId/members", wrap(async (req, res) => mutate(req, res, async (s) => { companyAdmin(req, s.companyId); return platform.setRoleMembers(s, req.params.roleId, req.body.userIds); })));
app.post("/api/v1/access/users/:userId", wrap(async (req, res) => mutate(req, res, async (s) => { companyAdmin(req, s.companyId); return platform.setAccess(s, req.params.userId, req.body, req.user, storeOf(s)); })));
app.get("/api/v1/users/directory", wrap(async (req, res) => { const s = await readStore(req); companyAdmin(req, s.companyId); res.json(await platform.directory(s.db, null, req.user)); }));
app.post("/api/v1/users/:userId/access", wrap(async (req, res) => mutate(req, res, async (s) => { companyAdmin(req, s.companyId); return platform.setUserAccess(s, storeOf(s), req.user, req.params.userId, req.body.access); })));
app.get("/api/v1/features", wrap(async (req, res) => { const s = await readStore(req); const lic = await platform.licence(); res.json({ features: await platform.features(s), licence: lic, catalog: platform.FEATURES.map(([key, label, description, module]) => ({ key, label, description, module, licensed: !lic.features || lic.features.includes(key) })) }); }));
// 2.3: which areas a company uses is decided by the top (system) administrator only.
app.post("/api/v1/features", wrap(async (req, res) => mutate(req, res, async (s) => { if (req.user.role !== "ADMIN") fail("Only the system administrator chooses the areas a company uses", 403); if (typeof req.body.enableProjects === "boolean" && req.body.enableProjects !== (await projects.enabled(s))) await projects.activate(s, req.body.enableProjects); return platform.setFeatures(s, req.body); })));
app.get("/api/v1/approvals/types", wrap(async (req, res) => res.json(Object.entries(platform.APPROVAL_TYPES).map(([key, t]) => ({ key, label: t.label })))));
app.get("/api/v1/approvals/inbox", wrap(async (req, res) => { const s = await readStore(req); res.json(await platform.inbox(s, req.user.id)); }));
app.get("/api/v1/approvals/for", wrap(async (req, res) => { const s = await readStore(req); const rows = (await s.all("approvals", { entityType: String(req.query.entityType || ""), entityId: Number(req.query.entityId) })); res.json(rows); }));
app.post("/api/v1/approvals/delegations", wrap(async (req, res) => mutate(req, res, async (s) => platform.saveDelegation(s, req.body, req.user.role === "ADMIN" || permitted(req.user, s.companyId, "CONTROLS", "APPROVE")))));
app.post("/api/v1/approvals/delegations/:id/end", wrap(async (req, res) => mutate(req, res, async (s) => { const r = await s.get("approvalDelegations", req.params.id); if (r.fromUserId !== req.user.id) companyAdmin(req, s.companyId); return s.set("approvalDelegations", r.id, { isActive: false, endDate: localDay() }); })));
app.get("/api/v1/approvals/delegations", wrap(async (req, res) => { const s = await readStore(req); res.json(await s.all("approvalDelegations")); }));
app.get("/api/v1/notifications", wrap(async (req, res) => { const s = await readStore(req); res.json(await platform.myNotifications(s, req.user.id)); }));
app.post("/api/v1/notifications/read", wrap(async (req, res) => mutate(req, res, async (s) => ({ id: 0, ...(await platform.markRead(s, req.user.id, req.body.ids)) }))));
const automationHelpers = { depreciationPreview: structure.depreciationPreview, runDepreciation: structure.runDepreciation, runRecognition: (s, b) => structure.runRecognition(s, b, ops.recognize), recurringRun: ops.recurringRun, requisition: enterprise.requisition, bankAuto, bankRecon, document: domain.document, monthEnd: erp.monthEnd, vatPreview: vat.preview, accrueSscl: vat.accrueSscl, controls: domain.controls, iouBalance: projects.iouBalance };
app.post("/api/v1/automation/:id/run", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "CONTROLS", "WRITE"); const sch = await s.get("automationSchedules", req.params.id); res.json(await platform.runOne(s.companyId, sch, automationHelpers)); }));
app.get("/api/v1/automation/board", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "CONTROLS"); res.json(await platform.automationBoard(s)); }));
app.post("/api/v1/automation/start-usual", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "CONTROLS", "WRITE"); return platform.startUsual(s); })));
app.get("/api/v1/automation/runs", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "CONTROLS"); res.json((await s.all("automationRuns")).slice(0, 200)); }));
app.get("/api/v1/automation/catalog", wrap(async (req, res) => res.json(platform.AUTOMATIONS)));
app.get("/api/v1/implementation/checklist", wrap(async (req, res) => { const s = await readStore(req); res.json(await platform.checklist(s)); }));
// Works without any timer: opening a company runs what is due in it.
app.post("/api/v1/automation/run-due", wrap(async (req, res) => { const s = await readStore(req); if (!(await platform.features(s)).enableAutomation) return res.json([]); res.json(await platform.runDueFor(s.db, s.companyId, automationHelpers)); }));
export const runDueAutomations = () => platform.runDue(automationHelpers);
app.post("/api/v1/tenants/:code/licence", wrap(async (req, res) => { hostAdmin(req); res.json(await platform.setLicence(String(req.params.code), req.body)); }));
app.get("/api/v1/licence", wrap(async (req, res) => res.json({ tenant: req.tenant?.code || "main", ...(await platform.licence()) })));
// Cheques: data to print, record a print (reprint needs a reason and approval rights), test print of a layout.
app.get("/api/v1/cheques/register", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "BANKING"); res.json(await cheques.register(s, req.query)); }));
app.get("/api/v1/cheques/data", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "BANKING"); res.json(await cheques.chequeData(s, String(req.query.sourceType), Number(req.query.id))); }));
app.post("/api/v1/cheques/print", wrap(async (req, res) => mutate(req, res, async (s) => {
  permission(req, s.companyId, "BANKING", "WRITE");
  return cheques.recordPrint(s, req.body, { canApprove: req.user.role === "ADMIN" || permitted(req.user, s.companyId, "BANKING", "APPROVE"), gate: (st, rec) => (req.body.sourceType === "settlements" && !rec.chequeApproved ? platform.paymentApproved(st, rec) : null) });
})));
app.get("/api/v1/vat/preview", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "FINANCE"); res.json(await vat.preview(s, req.query)); }));
app.post("/api/v1/vat/returns", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "FINANCE", "APPROVE"); return vat.file(s, req.body); })));
app.post("/api/v1/vat/returns/:id/reopen", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "FINANCE", "APPROVE"); return vat.reopen(s, positive(req.params.id), req.body); })));
app.get("/api/v1/account-mapping", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "ACCOUNTING"); res.json(await amap.list(s)); }));
app.post("/api/v1/account-mapping", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "ACCOUNTING", "APPROVE"); return amap.save(s, req.body); })));
app.get("/api/v1/bins/stock", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "INVENTORY"); res.json(await bins.binStock(s, req.query)); }));
app.get("/api/v1/cheques/test/:layoutId", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "BANKING"); const l = await s.get("chequeLayouts", req.params.layoutId); res.json(cheques.testCheque(l, await s.db.collection("companies").findOne({ id: s.companyId }))); }));
// ---------------------------------------------------------------- 1.9 structure routes
app.get("/api/v1/fa/depreciation-preview", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "ASSETS"); res.json(await structure.depreciationPreview(s, String(req.query.period || ""), req.query.classId)); }));
app.post("/api/v1/fa/depreciation-run", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "ASSETS", "WRITE"); return structure.runDepreciation(s, req.body); })));
app.get("/api/v1/fa/purchase-candidates", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "ASSETS"); res.json(await structure.purchaseCandidates(s)); }));
app.post("/api/v1/fa/convert", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "ASSETS", "WRITE"); return structure.convertPurchase(s, req.body); })));
app.get("/api/v1/fa/report", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "ASSETS"); res.json(await structure.faReport(s, req.query)); }));
app.get("/api/v1/ar/write-off-candidates", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, "SALES"); res.json(await structure.writeOffCandidates(s, req.query)); }));
app.post("/api/v1/ar/write-off", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "SALES", "APPROVE"); return structure.writeOff(s, req.body); })));
app.get("/api/v1/subledger/statement", wrap(async (req, res) => { const s = await readStore(req), ap = req.query.side === "AP"; permission(req, s.companyId, ap ? "PURCHASES" : "SALES"); res.json(await subledger.statementRows(s, ap ? "AP" : "AR", date(req.query.to), { from: date(req.query.from), partyId: positive(req.query.partyId) })); }));
app.get("/api/v1/subledger/ageing", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, req.query.side === "AP" ? "PURCHASES" : "SALES"); res.json(await structure.ageing(s, req.query)); }));
app.get("/api/v1/subledger/balance-by-gl", wrap(async (req, res) => { const s = await readStore(req); permission(req, s.companyId, req.query.side === "AP" ? "PURCHASES" : "SALES"); res.json(await structure.balanceByGl(s, req.query)); }));
app.post("/api/v1/finance/run-recognition", wrap(async (req, res) => mutate(req, res, async (s) => { permission(req, s.companyId, "FINANCE", "WRITE"); return structure.runRecognition(s, req.body, ops.recognize); })));
app.get("/api/v1/import/specs", wrap(async (req, res) => { res.json(structure.IMPORT_SPECS); }));
app.get("/api/v1/import/lookups/:kind", wrap(async (req, res) => { const s = await readStore(req); const spec = structure.IMPORT_SPECS[req.params.kind]; if (!spec) fail("Unknown import", 404); permission(req, s.companyId, spec.module); res.json(await structure.importLookups(s, req.params.kind)); }));
app.post("/api/v1/import/masters", wrap(async (req, res) => mutate(req, res, async (s) => {
  const spec = structure.IMPORT_SPECS[req.body.kind];
  if (!spec) fail("Choose a master to import");
  permission(req, s.companyId, spec.module, "WRITE");
  if (req.user.role !== "ADMIN" && !permitted(req.user, s.companyId, "CONTROLS", "WRITE")) fail("Importing masters needs an administrator or Controls write access", 403);
  return structure.importMasters(s, req.body, (st, kind, body) => domain.master(st, kind, body, null));
})));
const attachModule = async (s, kind, id) => {
  if (kind === "expenses") return "ACCOUNTING";
  const rec = (await s.all(kind, { id: Number(id) }))[0];
  return resourceModule(kind, rec || {});
};
app.get("/api/v1/attachments", wrap(async (req, res) => { const s = await readStore(req); const kind = String(req.query.kind || ""); if (!domain.TYPES[kind] && kind !== "expenses") fail("Unknown record type", 404); permission(req, s.companyId, await attachModule(s, kind, req.query.id)); res.json(await structure.attachments(s, kind, req.query.id)); }));
app.get("/api/v1/attachments/counts", wrap(async (req, res) => { const s = await readStore(req); res.json(await structure.attachmentCounts(s)); }));
app.get("/api/v1/attachments/:id/file", wrap(async (req, res) => {
  const s = await readStore(req);
  const r = (await s.collection("attachments").find({ companyId: s.companyId, id: Number(req.params.id), deleted: { $ne: true } }).toArray())[0];
  if (!r) fail("File not found", 404);
  permission(req, s.companyId, await attachModule(s, r.entityKind, r.entityId));
  res.json({ fileName: r.fileName, mimeType: r.mimeType, size: r.size, dataBase64: r.dataBase64 });
}));
app.post("/api/v1/attachments", wrap(async (req, res) => mutate(req, res, async (s) => {
  const kind = String(req.body.entityKind || "");
  if (!domain.TYPES[kind] && kind !== "expenses") fail("Unknown record type", 404);
  permission(req, s.companyId, await attachModule(s, kind, req.body.entityId), "WRITE");
  return structure.attach(s, req.body);
})));
app.post("/api/v1/attachments/:id/remove", wrap(async (req, res) => mutate(req, res, async (s) => {
  const r = await s.get("attachments", req.params.id);
  permission(req, s.companyId, await attachModule(s, r.entityKind, r.entityId), "WRITE");
  return structure.removeAttachment(s, r.id);
})));
app.use("/api", (req, res) =>
  res.status(404).json({
    error: {
      message:
        "This API route is not available in this MERN build. See the feature coverage document.",
    },
  }),
);
app.use((err, req, res, next) => {
  if (err instanceof structure.ImportResult) return res.json(err.result);
  if (err instanceof enterprise.ImportPreview)
    return res.json({ preview: true, count: err.rows.length, rows: err.rows });
  if (err.code === 11000)
    return res.status(409).json({
      error: {
        message:
          "A record with this code, reference or request key already exists.",
      },
    });
  if (err instanceof SyntaxError && err.status === 400)
    return res.status(400).json({ error: { message: "Invalid JSON request" } });
  const status = err.status || 500;
  if (status === 500)
    console.error("KRUXUS request failed", req.method, req.path, err.stack || err);
    if(process.env.NODE_ENV==="test"&&!(err instanceof Problem))console.error(err.stack);
  res.status(status).json({
    error: {
      message:
        status === 500
          ? "The operation failed. Check database connectivity and server logs; retry with the same request."
          : err.message,
    },
  });
});
export default app;
