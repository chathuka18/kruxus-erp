import { queryRows, validateState } from "../shared/grid-query.js";
import { masterColumns } from "../shared/master-columns.js";
import * as enhancements from "./enhancements.js";
import * as bankRecon from "./bank-recon.js";
import { renderBankReport } from "./bank-report.js";
import * as bankReference from "./bank-reference.js";
import { universalSearch } from "./search.js";
import express from "express";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { connect, transaction, Store, Problem, fail, publicRow } from "./db.js";
import { hash, text, positive, num, date, version } from "./values.js";
import { seedCompany } from "./setup.js";
import * as domain from "./domain.js";
import * as ops from "./operations.js";
import { dataset } from "./datasets.js";
import { saveRate } from "./currency.js";
import * as enterprise from "./enterprise.js";
Object.assign(domain.TYPES, enterprise.TYPES);
import * as gridViews from "./grid-views.js";
const app = express();
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy:
      process.env.NODE_ENV === "production" ||
      process.env.KRUXUS_TEST_CSP === "1"
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", "data:", "blob:"],
              connectSrc: ["'self'"],
              fontSrc: ["'self'", "data:"],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              frameAncestors: ["'none'"],
              formAction: ["'self'"],
              upgradeInsecureRequests:
                process.env.NODE_ENV === "production" ? [] : null,
            },
          }
        : false,
  }),
);
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
const sessionCookie = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/api",
  maxAge: 8 * 60 * 60 * 1000,
};
app.use(express.json({ limit: "4mb" }));
app.use("/api", (req, res, next) => {
  if (
    ["POST", "PATCH", "PUT"].includes(req.method) &&
    (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
  )
    return res
      .status(400)
      .json({ error: { message: "A JSON object body is required" } });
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
    const { db } = await connect();
    const email = String(req.body.email || "")
        .trim()
        .toLowerCase(),
      password = String(req.body.password || "");
    const user = await db.collection("users").findOne({ email });
    if (
      !user ||
      user.isActive === false ||
      (user.lockedUntil && new Date(user.lockedUntil) > new Date())
    )
      fail("Invalid email or password", 401);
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
      fail("Invalid email or password", 401);
    }
    await db
      .collection("users")
      .updateOne(
        { id: user.id },
        { $set: { failedLogins: 0, lockedUntil: null } },
      );
    const accessToken = jwt.sign(
      { sub: String(user.id), v: user.tokenVersion },
      secret(),
      {
        expiresIn: "8h",
        issuer: "kruxus-mern",
        audience: "kruxus-client",
        algorithm: "HS256",
      },
    );
    res.cookie("kruxus_session", accessToken, sessionCookie);
    res.json(
      req.body.sessionOnly
        ? { user: publicUser(user) }
        : { accessToken, user: publicUser(user) },
    );
  }),
);
function publicUser(u) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    isActive: u.isActive,
    permissions: u.permissions || [],
  };
}
app.get(
  "/api/bank-cron",
  wrap(async (req, res) => {
    if (
      !process.env.CRON_SECRET ||
      req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`
    )
      fail("Scheduler authorization required", 401);
    const { db } = await connect();
    const results = [];
    for (const company of await db.collection("companies").find({}).toArray()) {
      const admin = await db.collection("users").findOne({
        id: { $in: company.memberIds },
        role: "ADMIN",
        isActive: true,
      });
      if (!admin) continue;
      results.push(
        await transaction(company.id, admin.id, async (s) => {
          s.authUser = admin;
          s.skipAutoMatch = true;
          return { companyId: company.id, summary: await bankRecon.nightly(s) };
        }),
      );
    }
    if (
      process.env.RESEND_API_KEY &&
      process.env.BANK_RECON_EMAIL_TO &&
      process.env.BANK_RECON_EMAIL_FROM
    ) {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: process.env.BANK_RECON_EMAIL_FROM,
          to: process.env.BANK_RECON_EMAIL_TO.split(","),
          subject: "KRUXUS bank reconciliation exceptions",
          text: JSON.stringify(results, null, 2),
        }),
      });
      if (!response.ok)
        fail(
          "Nightly matching completed but email delivery failed; review notification outbox",
          502,
        );
    }
    res.json({ results, emailConfigured: !!process.env.RESEND_API_KEY });
  }),
);
app.use(
  "/api",
  wrap(async (req, res, next) => {
    const auth = req.headers.authorization;
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const cookie = String(req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("kruxus_session="))
      ?.slice("kruxus_session=".length);
    const credential = bearer || cookie;
    if (!credential) fail("Sign in required", 401);
    if (
      !bearer &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin
    ) {
      let origin;
      try {
        origin = new URL(req.headers.origin);
      } catch {
        fail("Invalid request origin", 403);
      }
      const allowed = process.env.APP_ORIGIN
        ? new URL(process.env.APP_ORIGIN).host
        : req.get("host");
      if (origin.host !== allowed)
        fail("Cross-site mutations are not allowed", 403);
    }
    let token;
    try {
      token = jwt.verify(credential, secret(), {
        issuer: "kruxus-mern",
        audience: "kruxus-client",
        algorithms: ["HS256"],
      });
    } catch {
      fail("Session expired. Sign in again.", 401);
    }
    const { db } = await connect();
    const user = await db
      .collection("users")
      .findOne({ id: Number(token.sub), isActive: true });
    if (!user || user.tokenVersion !== token.v) fail("Session expired", 401);
    req.user = user;
    res.locals.authenticated = true;
    next();
  }),
);
app.get("/api/v1/auth/me", (req, res) => res.json(publicUser(req.user)));
app.post(
  "/api/v1/auth/logout",
  wrap(async (req, res) => {
    const { db } = await connect();
    await db
      .collection("users")
      .updateOne({ id: req.user.id }, { $inc: { tokenVersion: 1 } });
    res.clearCookie("kruxus_session", { ...sessionCookie, maxAge: undefined });
    res.json({ signedOut: true });
  }),
);
function permitted(user, c, module, action = "READ") {
  if (user.role === "ADMIN") return true;
  return (user.permissions || []).some(
    (p) =>
      p.companyId === c &&
      p.moduleCode === module &&
      !(
        module === "BANKING" &&
        action !== "READ" &&
        p.bankRole === "AUDITOR"
      ) &&
      p[
        action === "READ"
          ? "canRead"
          : action === "APPROVE"
            ? "canApprove"
            : "canWrite"
      ] === true,
  );
}
function permission(req, c, module, action = "READ") {
  if (!module || !permitted(req.user, c, module, action))
    fail(
      `Missing ${module || "module"} ${action.toLowerCase()} permission`,
      403,
    );
}
async function readStore(req) {
  const c = positive(req.query.companyId || req.body.companyId, "Company");
  const { db } = await connect();
  const company = await db
    .collection("companies")
    .findOne({ id: c, memberIds: req.user.id });
  if (!company) fail("Company access denied", 403);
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
    req.user = current;
    const prior = (await s.all("requests", { key }))[0];
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        fail("Request key was already used for different input", 409);
      return prior.result;
    }
    s.authUser = req.user;
    s.bankReferenceInput = req.body;
    const result = await work(s);
    if (s.createdJournalIds?.length && !s.skipAutoMatch)
      for (const id of s.affectedBankIds || [])
        await bankRecon.MatchingEngine.run(s, id);
    await s.audit(`${req.method} ${req.path}`, Number(result?.id || 0));
    await s.add("requests", { key, fingerprint, result });
    return result;
  });
  res.json(result);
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
      })),
    );
  }),
);
app.post(
  "/api/v1/companies",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      if (req.user.role !== "ADMIN") fail("Administrator required", 403);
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
      await seedCompany(
        s.db,
        s.session,
        counter.value,
        req.user.id,
        name,
        currency,
      );
      return { id: counter.value, name, baseCurrency: currency };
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
      await s.audit("COMPANY_UPDATED", s.companyId);
      return {
        id: s.companyId,
        ...patch,
        code: c.code,
        baseCurrency: c.baseCurrency,
      };
    }),
  ),
);
app.get(
  "/api/v1/users",
  wrap(async (req, res) => {
    const s = await readStore(req);
    permission(req, s.companyId, "CONTROLS");
    const c = await s.db.collection("companies").findOne({ id: s.companyId });
    res.json(
      (
        await s.db
          .collection("users")
          .find({ id: { $in: c.memberIds } })
          .toArray()
      ).map(publicUser),
    );
  }),
);
app.post(
  "/api/v1/users",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      if (req.user.role !== "ADMIN") fail("Administrator required", 403);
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
      await s.collection("users").insertOne(user, { session: s.session });
      await s
        .collection("companies")
        .updateOne(
          { id: s.companyId },
          { $addToSet: { memberIds: user.id } },
          { session: s.session },
        );
      await s.audit("USER_CREATED", user.id);
      return publicUser(user);
    }),
  ),
);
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
      canDelete: ["SALES", "PURCHASES"].includes(p.moduleCode) && !!p.canDelete,
      ...(p.moduleCode === "BANKING"
        ? {
            bankRole: [
              "CLERK",
              "SUPERVISOR",
              "FINANCE_MANAGER",
              "AUDITOR",
            ].includes(p.bankRole)
              ? p.bankRole
              : p.canApprove
                ? "SUPERVISOR"
                : p.canWrite
                  ? "CLERK"
                  : "AUDITOR",
          }
        : {}),
    };
  });
}
app.patch(
  "/api/v1/users/:id",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      if (req.user.role !== "ADMIN") fail("Administrator required", 403);
      const id = positive(req.params.id);
      const c = await s
        .collection("companies")
        .findOne({ id: s.companyId }, { session: s.session });
      if (!c.memberIds.includes(id)) fail("User not in this company", 404);
      if (
        id === req.user.id &&
        (req.body.isActive === false || req.body.role === "STAFF")
      )
        fail("You cannot disable or demote your own administrator account");
      const old = await s
        .collection("users")
        .findOne({ id }, { session: s.session });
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
      await s
        .collection("users")
        .updateOne(
          { id },
          { $set: patch, $inc: { tokenVersion: 1 } },
          { session: s.session },
        );
      await s.audit("USER_UPDATED", id);
      return publicUser({ ...old, ...patch });
    }),
  ),
);
function gridModules(screen) {
  if (screen.startsWith("ar-")) return ["SALES"];
  if (screen.startsWith("ap-")) return ["PURCHASES"];
  const module = domain.TYPES[screen]?.module;
  if (module === "TRADE") return ["SALES", "PURCHASES"];
  if (module) return [module];
  return (
    {
      companies: ["CONTROLS"],
      users: ["CONTROLS"],
      reports: ["REPORTS"],
      "report-catalog": ["REPORTS"],
      dashboard: ["REPORTS"],
      journal: ["ACCOUNTING"],
      bank: ["BANKING"],
      adjustment: ["INVENTORY"],
      transfer: ["INVENTORY"],
      search: ["CONTROLS"],
      "value-adjustment": ["INVENTORY"],
      "foreign-settlement": ["SALES", "PURCHASES"],
      "bank-import": ["BANKING"],
      "bank-auto-match": ["BANKING"],
      "bank-recon": ["BANKING"],
      "master-import": ["CONTROLS"],
    }[screen] || []
  );
}
function gridAccess(req, c, screen, all = false) {
  const modules = gridModules(screen);
  return (
    modules.length > 0 &&
    (all
      ? modules.every((m) => permitted(req.user, c, m, "READ"))
      : modules.some((m) => permitted(req.user, c, m, "READ")))
  );
}
app.get(
  "/api/v1/grid-views",
  wrap(async (req, res) => {
    const s = await readStore(req),
      { screen, gridKey } = gridViews.scope(req.query);
    if (!gridAccess(req, s.companyId, screen))
      fail("Screen access denied", 403);
    const views = (await s.all("gridViews", { screen, gridKey })).filter(
      (v) =>
        !v.deleted &&
        (v.ownerId === req.user.id ||
          (v.shared && gridAccess(req, s.companyId, screen, true))),
    );
    const p = (
      await s.all("gridPreferences", { screen, gridKey, ownerId: req.user.id })
    )[0];
    res.json({
      views,
      userId: req.user.id,
      canShare: req.user.role === "ADMIN",
      defaultViewId: views.some((v) => v.id === p?.defaultViewId)
        ? p.defaultViewId
        : null,
    });
  }),
);
app.post(
  "/api/v1/grid-views",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      const { screen } = gridViews.scope(req.body);
      if (!gridAccess(req, s.companyId, screen))
        fail("Screen access denied", 403);
      return gridViews.saveView(
        s,
        req.body,
        req.user,
        req.user.role === "ADMIN",
      );
    }),
  ),
);
app.post(
  "/api/v1/grid-views/:id/:action",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      const v = await s.get("gridViews", req.params.id);
      if (!gridAccess(req, s.companyId, v.screen))
        fail("Screen access denied", 403);
      return gridViews.viewAction(
        s,
        positive(req.params.id),
        req.params.action,
        req.body,
        req.user,
        gridAccess(req, s.companyId, v.screen, true),
      );
    }),
  ),
);
app.get(
  "/api/v1/masters/:kind/grid",
  wrap(async (req, res) => {
    const s = await readStore(req),
      kind = req.params.kind;
    if (!["customers", "suppliers"].includes(kind))
      fail("Unsupported grid", 404);
    permission(req, s.companyId, domain.TYPES[kind].module);
    const offset = num(req.query.offset || 0, "Offset"),
      limit = num(req.query.limit || 25, "Limit", 1);
    if (limit > 20000 || offset > 1000000) fail("Invalid page");
    let state;
    try {
      state = validateState(JSON.parse(String(req.query.state || "{}")));
    } catch (e) {
      fail(e.message);
    }
    const rows = await s
      .collection(kind)
      .find(
        { companyId: s.companyId, deleted: { $ne: true } },
        { projection: { _id: 0 } },
      )
      .limit(50001)
      .toArray();
    if (rows.length > 50000)
      fail(
        "This master list exceeds the current 50,000-record evaluation limit; arrange an indexed-query upgrade before expanding it.",
        413,
      );
    let matched;
    try {
      matched = queryRows(
        rows,
        state,
        masterColumns,
        new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Colombo",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date()),
      );
    } catch (e) {
      fail(e.message);
    }
    res.json({
      rows: matched.slice(offset, offset + limit),
      total: matched.length,
      unfilteredTotal: rows.length,
    });
  }),
);
app.get(
  "/api/v1/masters/:kind",
  wrap(async (req, res) => {
    const s = await readStore(req),
      kind = req.params.kind;
    if (!["customers", "suppliers", "items"].includes(kind))
      fail("Unsupported master list", 404);
    permission(req, s.companyId, domain.TYPES[kind].module);
    const offset = num(req.query.offset || 0, "Offset"),
      limit = num(req.query.limit || 25, "Limit", 1);
    if (limit > 100 || offset > 1000000) fail("Invalid pagination");
    const q = String(req.query.q || "").trim();
    if (q.length > 100) fail("Search is too long");
    const filter = { companyId: s.companyId, deleted: { $ne: true } };
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = ["code", "name", "email", "phone", "barcode"].map((key) => ({
        [key]: { $regex: escaped, $options: "i" },
      }));
    }
    const fields = ["code", "name", "email", "phone", "isActive"];
    const sort = String(req.query.sort || "code"),
      direction = req.query.direction === "desc" ? -1 : 1;
    if (!fields.includes(sort)) fail("Invalid sort field");
    const field = String(req.query.field || ""),
      value = String(req.query.value || "");
    if (value.length > 100) fail("Filter is too long");
    if (field && value) {
      if (!fields.includes(field)) fail("Invalid filter field");
      if (field === "isActive") {
        if (!["true", "false", "yes", "no"].includes(value.toLowerCase()))
          fail("Active filter must be Yes or No");
        filter[field] = ["true", "yes"].includes(value.toLowerCase());
      } else
        filter[field] = {
          $regex: value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          $options: "i",
        };
    }
    const collection = s.collection(kind),
      total = await collection.countDocuments(filter);
    const rows = await collection
      .find(filter, { projection: { _id: 0 } })
      .sort({ [sort]: direction, id: 1 })
      .skip(offset)
      .limit(limit)
      .toArray();
    res.json({ rows, total, offset, limit });
  }),
);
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
    let rows = await s.all(kind, filter);
    rows = rows.filter(
      (r) =>
        !r.deleted &&
        permitted(req.user, s.companyId, resourceModule(kind, r), "READ"),
    );
    if (kind === "stocks")
      rows = rows.map((r) => ({ ...r, quantity: r.quantity4 / 10000 }));
    res.json(
      kind === "bankAccounts"
        ? rows.map((r) => ({
            ...r,
            accountNumber: "••••" + String(r.accountNumber || "").slice(-4),
          }))
        : rows,
    );
  }),
);
app.get(
  "/api/v1/data/:kind/:id",
  wrap(async (req, res) => {
    const s = await readStore(req);
    if (!domain.TYPES[req.params.kind]) fail("Unknown record type", 404);
    const row = await s.get(req.params.kind, positive(req.params.id));
    permission(req, s.companyId, resourceModule(req.params.kind, row));
    if (row.deleted) fail("Record was deleted", 404);
    res.json(row);
  }),
);
app.post(
  "/api/v1/data/:kind",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      const kind = req.params.kind,
        b = req.body;
      const scope =
        kind === "credits" ? await s.get("documents", b.documentId) : b;
      permission(req, s.companyId, resourceModule(kind, scope), "WRITE");
      if (kind === "memos") return enhancements.memo(s, b, null);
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
      if (kind === "memos") return enhancements.memo(s, b, old);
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
      fail("This record requires its controlled workflow", 409);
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
      permission(
        req,
        s.companyId,
        resourceModule(kind, record),
        kind === "approvals" ? "APPROVE" : "WRITE",
      );
      if (action === "delete" && ["customers", "suppliers"].includes(kind))
        return enhancements.deleteParty(s, kind, id, b);
      if (kind === "memos") return enhancements.memoAction(s, id, action, b);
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
        if (record.matchId) return bankRecon.unmatch(s, record.matchId, b);
        return enterprise.unmatch(s, id, b);
      }
      if (kind === "journals" && action === "reverse")
        return enterprise.reverseJournal(s, id, b);
      if (kind === "documents") {
        if (action === "post") return domain.postDocument(s, id);
        if (action === "reverse") return domain.reverseDocument(s, id, b);
        if (action === "void" && record.status === "DRAFT") {
          text(b.reason, "Reason");
          await domain.invalidate(s, "DOCUMENT", id);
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
      if (kind === "approvals" && action === "decide")
        return domain.decideApproval(s, id, b);
      if (kind === "recurring" && action === "run")
        return ops.recurringRun(s, id, b);
      if (kind === "deferrals" && action === "recognize")
        return ops.recognize(s, id, b);
      if (kind === "repairs") return ops.repairAction(s, id, action, b);
      if (kind === "rfqs") return ops.rfqAction(s, id, action, b);
      if (kind === "assets") return domain.assetAction(s, id, action, b);
      if (kind === "periods") {
        if (action === "close") {
          const pending = (await s.all("documents", { status: "DRAFT" })).some(
            (d) => d.date >= record.startDate && d.date <= record.endDate,
          );
          const unposted = (await s.all("expenses", { status: "DRAFT" })).some(
            (d) => d.date >= record.startDate && d.date <= record.endDate,
          );
          if (pending || unposted)
            fail("Post or void draft documents in this period first");
          await s.audit("PERIOD_CLOSED", id);
          return s.set(kind, id, { status: "CLOSED" });
        }
        if (action === "reopen") {
          if (req.user.role !== "ADMIN") fail("Administrator required", 403);
          text(b.reason, "Reason");
          if (
            (await s.all("yearCloses")).some(
              (c) => c.from <= record.endDate && c.to >= record.startDate,
            )
          )
            fail(
              "A completed fiscal year cannot be reopened through period maintenance",
              409,
            );
          await s.audit("PERIOD_REOPENED", id);
          return s.set(kind, id, { status: "OPEN", reopenReason: b.reason });
        }
      }
      if (kind === "bankLines" && action === "candidates")
        return enterprise.bankCandidates(s, id);
      if (kind === "bankLines" && action === "match") {
        const result = await bankRecon.match(s, {
          bankAccountId: record.bankAccountId,
          bankLineIds: [id],
          erpItems: [
            { journalId: Number(b.journalId), lineIndex: Number(b.lineIndex) },
          ],
          method: "MANUAL",
        });
        return {
          ...result,
          journalId: Number(b.journalId),
          lineIndex: Number(b.lineIndex),
        };
      }
      if (kind === "bankReconciliations" && action === "reopen") {
        bankRecon.requireFinanceManager(s);
        const later =
          (
            await s.all("bankReconciliations", {
              bankAccountId: record.bankAccountId,
            })
          ).some((r) => r.status === "COMPLETED" && r.date > record.date) ||
          (
            await s.all("bankReconSessions", {
              bankAccountId: record.bankAccountId,
            })
          ).some((r) => r.status === "APPROVED" && r.periodTo > record.date);
        if (later)
          fail("Only the latest closed reconciliation can be reopened", 409);
        text(b.reason, "Reopening reason");
        if (record.status !== "COMPLETED")
          fail("Only completed reconciliations can be reopened");
        await s.audit("BANK_RECONCILIATION_REOPENED", id);
        return s.set(kind, id, { status: "REOPENED", reopenReason: b.reason });
      }
      if (kind === "bankReconciliations" && action === "complete") {
        if (record.status === "COMPLETED") return record;
        bankRecon.requireFinanceManager(s);
        if (record.createdBy === s.userId)
          fail("The preparer cannot approve their own reconciliation", 403);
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
        journal: "ACCOUNTING",
        bank: "BANKING",
        approval: "CONTROLS",
        pos: "POS",
        "foreign-settlement": "TRADE",
        "value-adjustment": "INVENTORY",
        "master-import": "CONTROLS",
        "bank-import": "BANKING",
        "bank-auto-match": "BANKING",
      }[action];
      permission(
        req,
        s.companyId,
        module === "TRADE"
          ? String(b.kind).startsWith("AP")
            ? "PURCHASES"
            : "SALES"
          : module,
        "WRITE",
      );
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
      if (action === "adjustment") return domain.inventoryAdjustment(s, b);
      if (action === "transfer") return domain.transferStock(s, b);
      if (action === "journal") return domain.journalDraft(s, b);
      if (action === "bank") return domain.bankDraft(s, b);
      if (action === "pos") {
        permission(req, s.companyId, "SALES", "WRITE");
        return domain.pos(s, b);
      }
      if (action === "approval") {
        const table = {
          DOCUMENT: "documents",
          MEMO: "memos",
          ORDER: "orders",
          JOURNAL: "expenses",
          BANK: "expenses",
          RECONCILIATION: "bankReconciliations",
        }[b.entityType];
        if (!table) fail("Invalid approval type");
        const record = await s.get(table, b.entityId);
        permission(req, s.companyId, resourceModule(table, record), "WRITE");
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
    permission(req, s.companyId, "REPORTS");
    res.json(await dataset(s, req.params.dataset, req.query));
  }),
);
app.get(
  "/api/v1/reports/:kind",
  wrap(async (req, res) => {
    const s = await readStore(req);
    permission(req, s.companyId, "REPORTS");
    let report =
      (await enterprise.reporting(s, req.params.kind, req.query)) ||
      (await domain.report(s, req.params.kind, req.query.asOf || req.query.to));
    if (req.params.kind === "profit-loss")
      report = enhancements.statement(report);
    if (req.params.kind === "general-ledger") {
      const subs = await s.all("subaccounts");
      report.rows = report.rows.map((r) => ({
        ...r,
        subaccount: subs.find((a) => a.id === r.subaccountId)?.code || "",
      }));
      if (req.query.subaccountId)
        report.rows = report.rows.filter(
          (r) => r.subaccountId === positive(req.query.subaccountId),
        );
    }
    res.json(report);
  }),
);
app.get(
  "/api/v1/bank/workspace",
  wrap(async (req, res) => {
    const s = await readStore(req);
    permission(req, s.companyId, "BANKING");
    res.json(
      await bankRecon.workspace(
        s,
        positive(req.query.bankAccountId),
        String(req.query.from),
        String(req.query.to),
      ),
    );
  }),
);
app.get(
  "/api/v1/bank/candidates/:id",
  wrap(async (req, res) => {
    const s = await readStore(req);
    permission(req, s.companyId, "BANKING");
    const l = await s.get("bankLines", req.params.id);
    res.json(
      await bankRecon.candidates(
        s,
        l,
        await s.get("bankAccounts", l.bankAccountId),
      ),
    );
  }),
);
app.get(
  "/api/v1/bank/report",
  wrap(async (req, res) => {
    const s = await readStore(req);
    permission(req, s.companyId, "BANKING");
    const r = await bankRecon.reports(s, {
      ...req.query,
      bankAccountId: positive(req.query.bankAccountId),
      reconciliationId: req.query.reconciliationId
        ? positive(req.query.reconciliationId)
        : undefined,
    });
    for (const key of ["preparedBy", "approvedBy"])
      if (r[key])
        r[key + "Name"] =
          (await s.collection("users").findOne({ id: r[key] }))?.fullName ||
          String(r[key]);
    res.json(
      req.query.format ? await renderBankReport(r, req.query.format) : r,
    );
  }),
);
app.get(
  "/api/v1/bank/imports/:id/file",
  wrap(async (req, res) => {
    const s = await readStore(req);
    permission(req, s.companyId, "BANKING");
    const r = await s.get("bankStatementImports", req.params.id);
    res.json({
      fileName: r.fileName,
      fileBase64: r.originalBase64,
      mimeType: "application/octet-stream",
    });
  }),
);
app.post(
  "/api/v1/bank/:action",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      const b = req.body,
        action = req.params.action;
      permission(req, s.companyId, "BANKING", "WRITE");
      s.skipAutoMatch = true;
      switch (action) {
        case "preview":
          return bankRecon.previewImport(s, b);
        case "confirm":
          return bankRecon.confirmImport(s, positive(b.importId), b);
        case "undo-import":
          return bankRecon.undoImport(s, positive(b.importId), b);
        case "settings":
          return bankRecon.saveSettings(s, b);
        case "rule":
          return bankRecon.saveRule(s, b);
        case "learn-rule":
          return bankRecon.learnRule(s, b);
        case "auto-match": {
          const result = await bankRecon.MatchingEngine.run(
            s,
            positive(b.bankAccountId),
          );
          return {
            ...result,
            entriesCreated: await bankRecon.autoRules(
              s,
              positive(b.bankAccountId),
            ),
          };
        }
        case "match":
          return bankRecon.match(s, b);
        case "unmatch":
          return bankRecon.unmatch(s, positive(b.matchId), b);
        case "suggestion":
          return bankRecon.actSuggestion(s, positive(b.lineId), b);
        case "bulk-accept":
          return bankRecon.bulkAccept(s, b);
        case "create-entry":
          return bankRecon.createEntry(s, positive(b.lineId), b);
        case "resolve-suspense":
          return bankRecon.resolveSuspense(s, positive(b.lineId), b);
        case "exception":
          return bankRecon.exception(s, positive(b.lineId), b);
        case "start":
          return bankRecon.startSession(s, b);
        case "session":
          return bankRecon.sessionAction(s, positive(b.sessionId), b.action, b);
        case "nightly":
          bankRecon.requireSupervisor(s);
          return bankRecon.nightly(s);
        default:
          fail("Unknown banking action", 404);
      }
    }),
  ),
);
app.get(
  "/api/v1/bank/missing-references",
  wrap(async (req, res) => {
    const s = await readStore(req);
    permission(req, s.companyId, "BANKING");
    res.json(await bankReference.missingReferences(s));
  }),
);
app.post(
  "/api/v1/bank/repair-reference",
  wrap(async (req, res) =>
    mutate(req, res, async (s) => {
      permission(req, s.companyId, "BANKING", "WRITE");
      return bankReference.repairReference(s, req.body);
    }),
  ),
);
app.get(
  "/api/v1/search",
  wrap(async (req, res) => {
    const s = await readStore(req);
    res.json(
      await universalSearch(s, req.user, req.query, permitted, resourceModule),
    );
  }),
);
app.get(
  "/api/v1/workspace",
  wrap(async (req, res) => {
    const s = await readStore(req),
      data = {};
    await Promise.all(
      [...Object.keys(domain.TYPES), "expenses"].map(async (kind) => {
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
          return;
        if (
          domain.TYPES[kind]?.module !== "TRADE" &&
          kind !== "expenses" &&
          !permitted(req.user, s.companyId, domain.TYPES[kind]?.module, "READ")
        )
          return;
        const selected =
          req.query.compact === "1" && ["customers", "suppliers"].includes(kind)
            ? await s
                .collection(kind)
                .find(
                  { companyId: s.companyId, deleted: { $ne: true } },
                  { projection: { _id: 0 } },
                )
                .sort({ code: 1, id: 1 })
                .limit(100)
                .toArray()
            : await s.all(kind);
        data[kind] = selected
          .filter(
            (r) =>
              !r.deleted &&
              permitted(req.user, s.companyId, resourceModule(kind, r), "READ"),
          )
          .map((r) =>
            kind === "stocks"
              ? { ...r, quantity: r.quantity4 / 10000 }
              : kind === "bankAccounts"
                ? {
                    ...r,
                    accountNumber:
                      "••••" + String(r.accountNumber || "").slice(-4),
                  }
                : r,
          );
      }),
    );
    res.json(data);
  }),
);
app.use("/api", (req, res) =>
  res.status(404).json({
    error: {
      message:
        "This API route is not available in this MERN build. See the feature coverage document.",
    },
  }),
);
app.use((err, req, res, next) => {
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
    console.error("KRUXUS request failed", err.name, err.code || "");
  if (process.env.NODE_ENV === "test" && !(err instanceof Problem))
    console.error(err.stack);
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
