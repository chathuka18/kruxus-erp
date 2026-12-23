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
process.env.MONGODB_DB = "kruxus_ui23";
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
  const co = await call("/companies", { name: "X Holdings (Pvt) Ltd", baseCurrency: "LKR" });
  const callB = (path, body, method = "POST") => fetch(base + "/api/v1" + path, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ companyId: co.id, ...body }) }).then((r) => r.json());
  await callB("/erp/upgrade", {});
  await callB("/features", { enableSales: true, enablePurchasing: true, enableInventory: true, enableBanking: true });
  const acc = {};
  for (const [code, name, accountType, normalBalance] of [["A110", "Trade debtors", "ASSET", "DEBIT"], ["L200", "Trade creditors", "LIABILITY", "CREDIT"], ["I400", "Sales", "INCOME", "CREDIT"], ["X600", "Overheads", "EXPENSE", "DEBIT"], ["L210", "VAT payable", "LIABILITY", "CREDIT"], ["A130", "VAT receivable", "ASSET", "DEBIT"]])
    acc[code] = (await callB("/data/accounts", { code, name, accountType, normalBalance })).id;
  await callB("/account-mapping", { mappings: [["1100", "A110"], ["2000", "L200"], ["4000", "I400"], ["6000", "X600"]].map(([key, c]) => ({ key, accountId: acc[c] })) });
  await callB("/data/warehouses", { code: "HQ", name: "Head office", storeType: "GENERAL" });
  await callB("/data/suppliers", { code: "S1", name: "Office Landlord", termsDays: 30 });
  for (const [e, n] of [["nimal@x.test", "Nimal Perera"], ["kumari@x.test", "Kumari Silva"], ["ravi@x.test", "Ravi Fernando"]]) await callB("/users", { email: e, fullName: n, password: "Xhold-user-2026-x", role: "STAFF", permissions: [] });
  const role = await callB("/data/roles", { code: "X_USER", name: "X user", description: "Day-to-day accounting in X Holdings", permissions: [{ moduleCode: "SALES", canRead: true, canWrite: true }, { moduleCode: "PURCHASES", canRead: true, canWrite: true }, { moduleCode: "ACCOUNTING", canRead: true }] });
  const accx = await fetch(base + `/api/v1/access?companyId=${co.id}`, { headers: { Authorization: "Bearer " + token } }).then((r) => r.json());
  await callB(`/access/roles/${role.id}/members`, { userIds: accx.users.filter((u) => !u.systemAdmin).slice(0, 2).map((u) => u.id) });
  await callB("/data/roles", { code: "X_ADMIN", name: "X administrator", description: "Company set-up", permissions: [{ moduleCode: "CONTROLS", canRead: true, canWrite: true, canApprove: true }] });
  await page.reload(); await page.waitForTimeout(2000);
  await page.locator("select").first().selectOption(String(co.id)); await page.waitForTimeout(3000);
  const go = async (h) => { await page.evaluate((x) => (location.hash = x), h); await page.waitForTimeout(1500); };
  await go("company-branding");
  await page.getByRole("button", { name: "Emerald" }).click(); await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Save" }).click(); await page.waitForTimeout(1500);
  await page.screenshot({ path: out + "/23-branding.png" });
  await go("users-access"); await page.screenshot({ path: out + "/23-roles.png" });
  await page.getByRole("button", { name: "Open" }).first().click(); await page.waitForTimeout(800);
  await page.screenshot({ path: out + "/23-role-editor.png", fullPage: true });
  await go("account-mapping"); await page.screenshot({ path: out + "/23-mapping.png" });
  await go("features"); await page.screenshot({ path: out + "/23-modules-clean.png" });
  await go("ap-bills"); await page.getByRole("button", { name: /^New/ }).first().click().catch((e) => errors.push("new " + e.message.slice(0, 80))); await page.waitForTimeout(1000);
  const fi = page.locator('.attach-drop input[type=file]');
  if (await fi.count()) await fi.setInputFiles({ name: "supplier-invoice-INV-889.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") }); else errors.push("no attach input");
  await page.waitForTimeout(500);
  await page.screenshot({ path: out + "/23-bill-attach.png", fullPage: true });
  await go("dashboard"); await page.screenshot({ path: out + "/23-dashboard-clean.png" });
  console.log("UI23 RESULT\n" + errors.join("\n"));
} catch (e) { console.log("FAIL", e.message, errors); }
finally { await browser?.close(); server.close(); await close(); }
