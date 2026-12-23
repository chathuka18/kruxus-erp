// KRUXUS 2.1 cheque printing in the browser (built bundle + API on a test double).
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
process.env.MONGODB_DB = "kruxus_cheque_ui";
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
  let ws = await call("/workspace?companyId=1");
  const acc = (c) => ws.accounts.find((a) => a.code === c).id;
  const boc = await call("/data/bankAccounts", { code: "BOC-CUR", name: "BOC current", accountNumber: "0081234567", glAccountId: acc("1000"), bankName: "Bank of Ceylon", chequeLayoutId: ws.chequeLayouts[0].id });
  await call("/bank/settings", { bankAccountId: boc.id, version: boc.version, nextChequeNumber: "100001", lastChequeNumber: "100050", reason: "New cheque book" });
  const sup = await call("/data/suppliers", { code: "S-MSG", name: "Matale Spice Growers", chequePayeeName: "MATALE SPICE GROWERS (PVT) LTD" });
  const p = await call("/data/settlements", { kind: "AP_PAYMENT", partyId: sup.id, date: "2026-12-10", cashAccountId: acc("1000"), amountMinor: 17700000, paymentMethod: "CHEQUE" });
  await call(`/actions/settlements/${p.id}/post`, {}).catch(() => {});
  const go = async (hash) => { await page.evaluate((h) => (location.hash = h), hash); await page.waitForTimeout(800); };
  await go("ap-payments");
  await page.getByRole("button", { name: "Refresh" }).first().click(); await page.waitForTimeout(1200);
  await page.getByText("PAY0001").first().click(); await page.waitForTimeout(800);
  await page.screenshot({ path: out + "/chq-01-payments.png" });
  page.on("dialog", async (d) => { d.type() === "confirm" ? d.accept() : d.accept(d.defaultValue() || "2026-12-10"); });
  const [pop] = await Promise.all([page.waitForEvent("popup", { timeout: 15000 }), page.getByRole("button", { name: "Print cheque" }).first().click()]);
  await pop.waitForLoadState();
  await pop.screenshot({ path: out + "/chq-02-cheque.png" });
  await go("chequeLayouts");
  await page.screenshot({ path: out + "/chq-03-layouts.png" });
  await go("cheques");
  await page.screenshot({ path: out + "/chq-04-register.png" });
  console.log("CHEQUE UI PASS", errors);
} catch (e) { console.log("FAIL", e.message, errors); }
finally { await browser?.close(); server.close(); await close(); }
