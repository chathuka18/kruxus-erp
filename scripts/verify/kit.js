// Verification kit: talks to any running KRUXUS server over HTTP, exactly like
// the browser does, and records expected against actual for every check.
import { randomUUID } from "node:crypto";

export const rs = (n) => Math.round(n * 100);
export const lkr = (minor) => (minor == null ? "–" : (minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export class Api {
  constructor(base) { this.base = base.replace(/\/+$/, "") + "/api/v1"; this.calls = 0; this.slowest = { ms: 0 }; }
  async raw(token, method, path, body) {
    const t0 = performance.now();
    const r = await fetch(this.base + path, {
      method: method.toUpperCase(),
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}), "Idempotency-Key": randomUUID() },
      body: method.toLowerCase() === "get" ? undefined : JSON.stringify(body || {}),
    });
    const ms = Math.round(performance.now() - t0);
    this.calls++;
    if (ms > this.slowest.ms) this.slowest = { ms, what: `${method} ${path.split("?")[0]}` };
    let json; const txt = await r.text();
    try { json = JSON.parse(txt); } catch { json = { error: txt.slice(0, 200) }; }
    return { status: r.status, body: json };
  }
  async call(token, method, path, body) {
    const r = await this.raw(token, method, path, body);
    if (r.status >= 300) { const e = Error(r.body?.error?.message || (typeof r.body?.error === "string" ? r.body.error : "") || r.body?.message || `HTTP ${r.status}`); e.status = r.status; e.where = `${method} ${path}`; throw e; }
    return r.body;
  }
  async login(email, password, tenant) { return (await this.call(null, "post", "/auth/login", { email, password, tenant })).accessToken; }
  // everything a person does in one company
  user(token, companyId) {
    const q = (p) => p + (p.includes("?") ? "&" : "?") + "companyId=" + companyId;
    const b = (x) => ({ companyId, ...(x || {}) });
    return {
      token, companyId,
      get: (p) => this.call(token, "get", q(p)),
      post: (p, x) => this.call(token, "post", p, b(x)),
      patch: (p, x) => this.call(token, "patch", p, b(x)),
      save: (kind, x) => this.call(token, "post", "/data/" + kind, b(x)),
      edit: (kind, id, x) => this.call(token, "patch", `/data/${kind}/${id}`, b(x)),
      act: (kind, id, action, x) => this.call(token, "post", `/actions/${kind}/${id}/${action}`, b(x)),
      flow: (action, x) => this.call(token, "post", "/workflows/" + action, b(x)),
      list: (kind) => this.call(token, "get", q("/data/" + kind)),
      ws: () => this.call(token, "get", q("/workspace")),
      ds: (name, extra = "") => this.call(token, "get", q(`/reports/datasets/${name}${extra ? "?" + extra : ""}`)),
    };
  }
}

export class Book {
  constructor(suite, { log = () => {} } = {}) { this.suite = suite; this.rows = []; this.log = log; this.current = null; }
  push(ok, id, area, what, expected, actual, note = "") {
    const row = { suite: this.suite, id, area, what, expected: String(expected), actual: String(actual), pass: !!ok, note };
    this.rows.push(row);
    this.log(`${ok ? "  ok  " : " FAIL "} ${id.padEnd(9)} ${what}${ok ? "" : `  | expected ${row.expected} | got ${row.actual}`}`);
    return ok;
  }
  // run a step; everything inside reports on its own, an exception is a failure of the step
  async step(id, area, what, fn) {
    this.current = { id, area };
    try { return await fn(); }
    catch (e) { this.push(false, id, area, what, "step completes", `${e.status || ""} ${e.message}${e.where ? ` (${e.where.split("?")[0]})` : ""}`); return undefined; }
  }
  eq(what, actual, expected, money = false) {
    const f = money ? lkr : (x) => (typeof x === "object" ? JSON.stringify(x) : x);
    return this.push(JSON.stringify(actual) === JSON.stringify(expected), this.current.id, this.current.area, what, f(expected), f(actual));
  }
  money(what, actual, expected) { return this.eq(what, Math.round(actual ?? NaN), rs(expected), true); }
  ok(what, cond, actual = cond ? "yes" : "no", expected = "yes") { return this.push(!!cond, this.current.id, this.current.area, what, expected, actual); }
  // a control: the system must refuse
  async refused(what, fn, pattern) {
    try { await fn(); return this.push(false, this.current.id, this.current.area, what, "refused", "ACCEPTED"); }
    catch (e) {
      const hit = e.status >= 400 && e.status < 500 && (!pattern || pattern.test(e.message));
      return this.push(hit, this.current.id, this.current.area, what, `refused${pattern ? " " + pattern : ""}`, `${e.status} ${e.message}`);
    }
  }
  get failed() { return this.rows.filter((r) => !r.pass); }
}

export async function trialBalance(u, from, to) {
  const tb = await u.get(`/erp/statements/trial-balance?from=${from}&to=${to}`);
  return { tb, bal: (code) => tb.rows.find((r) => r.code === code)?.closingMinor ?? 0 };
}
export const tags = (...t) => t.map((tag) => ({ tag, quantity: "1" }));
