// KRUXUS 2.2 bins screens in the browser (built bundle + API on a test double).
// Seeds a Lakrasa-style flow through the API, then drives the UI: auto-upgrade,
// segment hubs, the single top search, AR receipt allocation, Acumatica-style
// column filters, statements, dashboards, production and GIN screens.
// Usage: npm run build && PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome node test/browser.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import express from "express";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { installTestDatabase, close } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
import { bootstrap } from "../server/setup.js";
import app from "../server/app.js";
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-browser-only-at-least-32-characters";
process.env.MONGODB_DB = "kruxus_areas_ui";
process.env.MONGODB_URI = "test-double";
process.env.BOOTSTRAP_EMAIL = "admin@example.test";
process.env.BOOTSTRAP_PASSWORD = "test-browser-password-123";
installTestDatabase(modelDatabase());
await bootstrap();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "test-output");
await mkdir(out, { recursive: true });
app.use(express.static(path.join(root, "dist")));
app.get("/{*path}", (req, res) => res.sendFile(path.join(root, "dist/index.html")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const base = "http://127.0.0.1:" + server.address().port;
const steps = [], errors = [];
let browser, token;
const call = async (p, body, method = body ? "POST" : "GET") => {
  const r = await fetch(base + "/api/v1" + p, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, ...(body ? { "Idempotency-Key": randomUUID() } : {}) }, body: body ? JSON.stringify({ companyId: 1, ...body }) : undefined });
  const j = await r.json();
  if (!r.ok) throw Error(p + ": " + JSON.stringify(j));
  return j;
};
try {
  token = (await (await fetch(base + "/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.BOOTSTRAP_EMAIL, password: process.env.BOOTSTRAP_PASSWORD }) })).json()).accessToken;
  await call("/data/periods", { code: "FY", name: "2026", startDate: "2026-01-01", endDate: "2026-12-31" });
  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), headless: true, args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror " + e.message));
  await page.goto(base);
  await page.getByLabel("Email").fill(process.env.BOOTSTRAP_EMAIL);
  await page.getByLabel("Password").fill(process.env.BOOTSTRAP_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText(/Company settings updated/).waitFor({ timeout: 20000 });
  await call("/erp/upgrade", {});
  const co = await call("/companies", { setupMode: "STANDARD", name: "ByteFix Retail (Pvt) Ltd", baseCurrency: "LKR" });
  await call("/features", { enableProjects: true, enablePos: false });
  const callB = (path, body) => fetch(base + "/api/v1" + path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ companyId: co.id, ...body }) }).then((r) => r.json());
  await callB("/features", { enableProjects: false, enablePos: true });
  const acc1 = await call("/access?companyId=1"); const accB = await fetch(base + `/api/v1/access?companyId=${co.id}`, { headers: { Authorization: "Bearer " + token } }).then((r) => r.json());
  const rid = (a, c) => a.roles.find((r) => r.code === c).id;
  const pm = await call("/users", { email: "pm@grp.test", fullName: "Priya PM", password: "Grp-user-2026-xxx", role: "STAFF", permissions: [], roleIds: [rid(acc1, "PROJECT_MANAGER")] });
  await callB(`/access/users/${pm.id}`, { roleIds: [rid(accB, "ACCOUNTANT")] });
  await callB("/users", { email: "sk@grp.test", fullName: "Malith Stores", password: "Grp-user-2026-xxx", role: "STAFF", permissions: [], roleIds: [rid(accB, "STORE_KEEPER")] });
  page.on("console", (m) => { if (m.type() === "error") errors.push("console " + m.text().slice(0, 160)); });
  const nav = async () => (await page.locator("nav, aside").first().innerText()).replace(/\s+/g, " ");
  const as = async (email) => {
    await page.getByRole("button", { name: "Log out" }).click(); await page.waitForTimeout(800);
    await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill("Grp-user-2026-xxx");
    await page.getByRole("button", { name: "Sign in" }).click(); await page.waitForTimeout(3500);
  };
  await as("pm@grp.test");
  errors.push("PM company: " + await page.locator("select").first().inputValue());
  errors.push("PM nav co1: " + await nav());
  await page.screenshot({ path: out + "/ar-01-pm-co1.png" });
  await page.locator("select").first().selectOption(String(co.id)); await page.waitForTimeout(3500);
  errors.push("PM nav coB: " + await nav());
  await page.locator("nav, aside").first().getByText("Sales", { exact: true }).click().catch(() => {}); await page.waitForTimeout(500); errors.push("PM B Sales items: " + (await page.locator("nav, aside").first().innerText()).replace(/\s+/g, " ").slice(0, 400));
  await page.screenshot({ path: out + "/ar-02-pm-coB.png" });
  await as("sk@grp.test");
  errors.push("SK nav: " + await nav());
  for (const ws of ["Sales", "Point of sale", "Purchasing"]) { await page.locator("nav, aside").first().getByText(ws, { exact: true }).click().catch(() => {}); await page.waitForTimeout(500); await page.screenshot({ path: out + `/ar-sk-${ws.replace(/ /g, "")}.png` }); }
  await page.screenshot({ path: out + "/ar-03-sk.png" });
  await page.evaluate(() => (location.hash = "project-dashboard")); await page.waitForTimeout(1500);
  errors.push("SK on project URL: " + (await page.locator("main").innerText()).slice(0, 160).replace(/\s+/g, " "));
  console.log("AREAS UI RESULT\n" + errors.join("\n"));
} catch (e) { console.log("FAIL", e.message, errors); }
finally { await browser?.close(); server.close(); await close(); }
