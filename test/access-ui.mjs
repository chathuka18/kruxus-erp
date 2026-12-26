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
process.env.MONGODB_DB = "kruxus_access_ui";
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
  page.on("console", (m) => { if (m.type() === "error") errors.push("console " + m.text()); });
  const co1 = await call("/companies", { name: "Lakrasa Foods (Pvt) Ltd", baseCurrency: "LKR" });
  const co2 = await call("/companies", { setupMode: "STANDARD", name: "ByteFix Computers (Pvt) Ltd", baseCurrency: "LKR" });
  await page.reload(); await page.waitForTimeout(2000);
  const go = async (h) => { await page.evaluate((x) => (location.hash = x), h); await page.waitForTimeout(1500); };
  // the main company is open; the new user gets two other companies
  await go("users");
  await page.getByRole("button", { name: "New user" }).click();
  await page.getByLabel("Full name").fill("Nimal Perera");
  await page.locator(".user-editor").getByLabel("Email").fill("nimal@example.test");
  await page.locator(".user-editor").getByLabel(/^Password/).fill("Nimal-user-2026-x");

  await page.getByLabel("Can open Lakrasa Foods (Pvt) Ltd").check({ force: true });
  await page.getByLabel("Add a standard role in Lakrasa Foods (Pvt) Ltd").selectOption("ACCOUNTANT");
  await page.getByLabel("Can open ByteFix Computers (Pvt) Ltd").check({ force: true });
  await page.getByRole("group", { name: "Roles in ByteFix Computers (Pvt) Ltd" }).getByRole("button", { name: "Store keeper" }).click();
  await page.screenshot({ path: out + "/25-user-new.png", fullPage: true });
  await page.getByRole("button", { name: "Create user" }).click();
  await page.getByText(/Can open: /).waitFor();
  await page.screenshot({ path: out + "/25-users.png" });
  steps.push("user created with two companies");
  await page.getByRole("tab", { name: "Roles" }).click(); await page.waitForTimeout(700);
  await page.getByLabel("Company", { exact: true }).last().selectOption({ label: "ByteFix Computers (Pvt) Ltd" }); await page.waitForTimeout(1000);
  await page.screenshot({ path: out + "/25-roles.png" });
  assert.match(await page.locator(".role-card", { hasText: "Store keeper" }).textContent(), /1 user/);
  steps.push("roles of another company");
  // a new company, with the user chosen on its form
  await go("companies");
  await page.locator(".record-actions").getByRole("button", { name: /^New / }).click();
  await page.waitForTimeout(1200);
  await page.getByLabel(/^Name|Company name/i).first().fill("Third Company");
  await page.getByLabel("Role for Nimal Perera").selectOption("COMPANY_ADMIN");
  await page.screenshot({ path: out + "/25-company-new.png", fullPage: true });
  await page.locator("form").getByRole("button", { name: /Save|Create/ }).last().click();
  await page.waitForTimeout(2500);
  steps.push("company created with its user");
  // take one company away
  await go("users");
  await page.getByRole("button", { name: "Open Nimal Perera" }).click();
  assert.equal(await page.locator(".company-access-table tr.on").count(), 3);
  await page.getByLabel("Can open Lakrasa Foods (Pvt) Ltd").uncheck({ force: true });
  await page.locator(".user-editor").getByRole("button", { name: "Save" }).click();
  await page.getByText(/Nimal Perera saved/).waitFor();
  steps.push("company removed");
  assert.equal(await page.getByText(/this company/i).count(), 0, "no 'this company' wording");
  await page.getByRole("button", { name: "Log out" }).click(); await page.waitForTimeout(800);
  await page.getByLabel("Email").fill("nimal@example.test");
  await page.getByLabel("Password").fill("Nimal-user-2026-x");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(3500);
  const names = (await page.locator("select").first().locator("option").allTextContents());
  await page.screenshot({ path: out + "/25-as-user.png" });
  assert.deepEqual(names.sort(), ["ByteFix Computers (Pvt) Ltd (LKR)", "Third Company (LKR)"]);
  steps.push("user signs in and sees exactly the companies given");
  assert.deepEqual(errors, []);
  console.log("ACCESS UI PASS", steps);
} catch (e) { console.log("FAIL", e.message, errors, steps); process.exitCode = 1; }
finally { await browser?.close(); server.close(); await close(); }
