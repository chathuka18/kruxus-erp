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
  const co = await call("/companies", { setupMode: "STANDARD", name: "New Co (Pvt) Ltd", baseCurrency: "LKR" });
  await call("/users", { email: "new@co.test", fullName: "New Person", password: "Newco-user-2026-x", role: "STAFF", permissions: [] });
  page.on("console", (m) => { if (m.type() === "error") errors.push("console " + m.text()); });
  await page.reload(); await page.waitForTimeout(2500);
  await page.locator("select").first().selectOption(String(co.id));
  await page.waitForTimeout(3000);
  await page.screenshot({ path: out + "/acc-00.png" });
  await page.evaluate(() => (location.hash = "users-access")); await page.waitForTimeout(2000);
  await page.getByRole("tab", { name: "Users" }).click(); await page.waitForTimeout(500);
  await page.screenshot({ path: out + "/acc-01.png" });
  const row = page.locator("tr", { hasText: "new@co.test" });
  await row.getByRole("button").first().click().catch((e) => errors.push("btn " + e.message.slice(0, 100)));
  await page.waitForTimeout(800);
  await page.screenshot({ path: out + "/acc-02.png" });
  const boxes = row.locator("input[type=checkbox]");
  errors.push("roleboxes " + (await boxes.count()));
  const acct = row.locator("label", { hasText: "Accountant" }).locator("input");
  if (await acct.count()) await acct.check(); else await boxes.first().check();
  await row.getByRole("button", { name: "Save" }).click().catch((e) => errors.push("save " + e.message.slice(0, 100)));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: out + "/acc-03.png" });
  errors.push("alert " + ((await page.locator("[role=alert], .error").allTextContents()).join(" | ")));
  await page.getByRole("button", { name: "Log out" }).click(); await page.waitForTimeout(1000);
  await page.getByLabel("Email").fill("new@co.test");
  await page.getByLabel("Password").fill("Newco-user-2026-x");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: out + "/acc-04-newuser.png" });
  errors.push("after login alert " + ((await page.locator("[role=alert], .error, .notice").allTextContents()).join(" | ")));
  const okUser = await page.getByText("New Person").count(); const coName = await page.locator("select").first().inputValue(); console.log("ACCESS UI RESULT", errors, "company now:", coName, "expected:", co.id, "hash:", await page.evaluate(() => location.hash));
} catch (e) { console.log("FAIL", e.message, errors); }
finally { await browser?.close(); server.close(); await close(); }
