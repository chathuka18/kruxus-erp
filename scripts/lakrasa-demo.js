// Loads the Lakrasa demo month into a running KRUXUS server, in a new company
// "Lakrasa Demo". Your existing companies are not touched.
//   node scripts/lakrasa-demo.js --url https://your-kruxus --email admin@you --password '...'
// or with BOOTSTRAP_EMAIL / BOOTSTRAP_PASSWORD from .env:  npm run demo:lakrasa
import { randomUUID } from "node:crypto";
import { seedLakrasaDemo, PASSWORD } from "./lakrasa-demo-data.js";
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const base = String(arg("url", process.env.KRUXUS_URL || `http://localhost:${process.env.PORT || 8080}`)).replace(/\/$/, "") + "/api/v1";
const email = arg("email", process.env.BOOTSTRAP_EMAIL), password = arg("password", process.env.BOOTSTRAP_PASSWORD);
const domain = arg("domain", "lakrasa-demo.test");
if (!email || !password) { console.error("Give --email and --password of an administrator"); process.exit(1); }
const api = {
  async login(e, p) {
    const r = await fetch(base + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: p }) });
    const j = await r.json(); if (!r.ok) throw Error(`Login ${e}: ${JSON.stringify(j)}`); return j.accessToken;
  },
  async call(token, method, path, body) {
    const r = await fetch(base + path, { method: method.toUpperCase(), headers: { authorization: "Bearer " + token, "content-type": "application/json", "idempotency-key": randomUUID() }, body: method === "get" ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({})); if (!r.ok) { const e = Error(`${method.toUpperCase()} ${path} → ${r.status} ${JSON.stringify(j)}`); e.status = r.status; throw e; } return j;
  },
};
try {
  const out = await seedLakrasaDemo(api, { email, password }, { domain, log: (m) => console.log("✓ " + m) });
  const line = (code) => out.tb.rows.find((r) => r.code === code)?.closingMinor ?? 0;
  console.log(`\nDone. Switch to company "Lakrasa Demo" (id ${out.companyId}).`);
  console.log(`Demo users (password ${PASSWORD}): ${Object.values(out.users).join(", ")}`);
  console.log(`Trial balance balanced: ${out.tb.balanced}; FG stock 1230: ${(line("1230") / 100).toLocaleString()}; GRNI 2200: ${(-line("2200") / 100).toLocaleString()}`);
} catch (e) { console.error("Stopped: " + e.message); process.exit(1); }
