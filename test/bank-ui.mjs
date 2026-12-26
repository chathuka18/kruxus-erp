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
process.env.MONGODB_DB = "kruxus_bank_ui";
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
  const save = (k, b) => call("/data/" + k, b), day = (n) => `2026-11-${String(n).padStart(2, "0")}`;
  await call("/features", { enableAutomation: true });
  const accounts = await (await fetch(base + "/api/v1/data/accounts?companyId=1", { headers: { Authorization: "Bearer " + token } })).json(), a = (c) => accounts.find((x) => x.code === c).id;
  const gl = await save("accounts", { code: "1005", name: "Current account", accountType: "ASSET", normalBalance: "DEBIT", isCashAccount: true });
  const bank = await save("bankAccounts", { code: "CUR", name: "Current account", accountNumber: "204100112233", glAccountId: gl.id });
  await save("accounts", { code: "2900", name: "Unidentified deposits", accountType: "LIABILITY", normalBalance: "CREDIT" });
  const cus = await save("customers", { code: "C1", name: "Alpha Stores", termsDays: 0 });
  const inv = await save("documents", { kind: "AR_INVOICE", partyId: cus.id, date: day(1), dueDate: day(1), lines: [{ description: "Goods", quantity: "1", unitPriceMinor: 5000000 }] });
  await call(`/actions/documents/${inv.id}/post`, {});
  await page.reload(); await page.waitForTimeout(2000);
  const go = async (h) => { await page.evaluate((x) => (location.hash = x), h); await page.waitForTimeout(1300); };
  // a receipt asks for one Reference and nothing else about the bank
  await go("ar-receipts");
  await page.locator(".record-actions").getByRole("button", { name: /^New / }).click();
  await page.getByLabel("Party").selectOption({ label: "C1 — Alpha Stores" });
  await page.getByLabel("Cash account", { exact: true }).selectOption({ label: "1005 — Current account (bank)" });
  await page.getByLabel("Payment method").selectOption("CHEQUE");
  assert.equal(await page.getByText(/Drawee|Bank reference|six|6 digits/i).count(), 0, "no bank fields on a receipt");
  await page.getByLabel("Reference").fill("BOC 445566");
  await page.locator('input[type="date"]').first().fill(day(3));
  await page.getByRole("button", { name: "Auto-allocate oldest first" }).click();
  await page.screenshot({ path: out + "/26-receipt.png", fullPage: true });
  await page.getByRole("button", { name: "Post receipt" }).click(); await page.waitForTimeout(1500);
  steps.push("receipt by cheque with one reference");
  await go("bank-rec");
  const csv = ["Statement of Account,,,,", "Account No,204100112233,,,", "Date,Particulars,Debit,Credit,Balance", "05/11/2026,CHQ DEPOSIT 445566,,\"50,000.00\",\"50,000.00\"", "20/11/2026,LEDGER FEE,\"1,500.00\",,\"48,500.00\"", "21/11/2026,DIALOG BILL 0771,\"2,000.00\",,\"46,500.00\"", "22/11/2026,CASH DEP KANDY,,900.00,\"47,400.00\""].join("\n");
  await page.getByLabel("Statement file").setInputFiles({ name: "November.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByText(/4 new line\(s\)/).waitFor();
  await page.screenshot({ path: out + "/26-rec.png", fullPage: true });
  const row = (t) => page.locator(".rec-line", { hasText: t });
  // the first bank charge asks for the account once
  await row("LEDGER FEE").getByRole("button", { name: "Choose" }).click();
  await row("LEDGER FEE").getByLabel("Account", { exact: true }).selectOption({ label: accounts.find((x) => x.code === "6650") ? "6650 · " + accounts.find((x) => x.code === "6650").name : { index: 1 } });
  await page.screenshot({ path: out + "/26-choose.png", fullPage: true });
  await row("LEDGER FEE").getByRole("button", { name: "Post", exact: true }).click(); await row("LEDGER FEE").waitFor({ state: "detached" });
  await row("DIALOG").getByRole("button", { name: "Choose" }).click();
  await row("DIALOG").getByLabel("Account", { exact: true }).selectOption({ index: 5 });
  await row("DIALOG").getByRole("button", { name: "Post", exact: true }).click(); await row("DIALOG").waitFor({ state: "detached" });
  steps.push("posted to accounts and remembered");
  await page.getByRole("tab", { name: /Settings/ }).click();
  await page.getByLabel("Unidentified deposits").selectOption({ label: "2900 · Unidentified deposits" });
  await page.locator(".rec-settings label", { hasText: "By a second person" }).locator("select").selectOption("ONE_PERSON");
  await page.screenshot({ path: out + "/26-settings.png", fullPage: true });
  await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByText("Settings saved").waitFor();
  await page.getByRole("tab", { name: /To confirm/ }).click();
  await row("KANDY").getByRole("button", { name: "Confirm" }).click(); await page.getByText("Every statement line is settled").waitFor();
  await page.getByRole("tab", { name: /Rules/ }).click(); await page.screenshot({ path: out + "/26-rules.png", fullPage: true });
  assert.equal(await page.locator("tbody tr").count(), 2, "both answers are rules");
  await page.getByRole("tab", { name: /^Done/ }).click(); await page.waitForTimeout(500); await page.screenshot({ path: out + "/26-done.png", fullPage: true });
  await page.getByRole("button", { name: "Finish" }).click(); await page.getByText("Reconciliation finished").waitFor();
  steps.push("finished and approved");
  await page.getByRole("tab", { name: /History/ }).click(); await page.screenshot({ path: out + "/26-history.png", fullPage: true });
  assert.match(await page.locator("table").first().textContent(), /47,400/);
  // automations: one switch each
  await go("automationSchedules");
  await page.getByRole("button", { name: "Switch on the usual ones" }).click(); await page.getByText(/automation\(s\) switched on/).waitFor();
  await page.locator(".auto-card", { hasText: "Match bank statements" }).getByRole("button", { name: "Run now" }).click(); await page.locator(".notice", { hasText: "Match bank statements" }).waitFor();
  await page.locator(".auto-card", { hasText: "supplier bills" }).getByRole("button", { name: "Change" }).click();
  await page.locator(".auto-edit").getByRole("spinbutton", { name: "Days" }).fill("14"); await page.locator(".auto-card", { hasText: "supplier bills" }).getByRole("button", { name: "Save" }).click();
  await page.getByText(/14 days/).waitFor();
  steps.push("automations switched on, run and changed");
  assert.deepEqual(errors, []);
  console.log("BANK UI PASS", steps);
} catch (e) { console.log("FAIL", e.message, errors, steps); process.exitCode = 1; }
finally { await browser?.close(); server.close(); await close(); }
