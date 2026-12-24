// KRUXUS 2.4 in the browser: data-driven segment dashboards, the GL register,
// GL entries on an AR invoice and the journal → source document link.
// Usage: npm run build && PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome node test/ui24.mjs
import { mkdir } from "node:fs/promises";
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
import { seedLakrasaDemo } from "../scripts/lakrasa-demo-data.js";
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-browser-only-at-least-32-characters";
process.env.MONGODB_DB = "kruxus_ui24";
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
const api = {
  async login(email, password) { const r = await fetch(base + "/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) }); return (await r.json()).accessToken; },
  async call(tok, method, p, body) {
    const r = await fetch(base + "/api/v1" + p, { method: method.toUpperCase(), headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok, "Idempotency-Key": randomUUID() }, body: method === "get" ? undefined : JSON.stringify(body) });
    const j = await r.json(); if (!r.ok) { const e = Error(p + " " + JSON.stringify(j)); e.status = r.status; throw e; } return j;
  },
};
const errors = [];
let browser;
try {
  const demo = await seedLakrasaDemo(api, { email: process.env.BOOTSTRAP_EMAIL, password: process.env.BOOTSTRAP_PASSWORD });
  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), headless: true, args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console " + m.text()); });
  await page.goto(base);
  await page.getByLabel("Email").fill(process.env.BOOTSTRAP_EMAIL);
  await page.getByLabel("Password").fill(process.env.BOOTSTRAP_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(2500);
  await page.getByLabel("Company").selectOption(String(demo.companyId));
  await page.waitForTimeout(3000);
  const shots = [["receivables", "ar"], ["payables", "ap"], ["finance", "gl"], ["fixed-assets", "fa"], ["inventory", "in"], ["production", "mf"], ["banking", "ca"], ["sales", "sales"]];
  for (const [seg, name] of shots) {
    await page.goto(base + "/#ws-" + seg);
    await page.locator(".kpi-card strong").first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(out, `ui24-hub-${name}.png`), fullPage: true });
  }
  await page.goto(base + "/#ws-receivables");
  await page.locator(".chart-wrap svg").first().hover({ position: { x: 560, y: 120 } });
  await page.locator(".chart-tip").waitFor({ timeout: 5000 });
  assert.equal(await page.locator(".ageing-list li").count(), 5);
  // GL register for November
  await page.goto(base + "/#gl-register?from=2026-11-01&to=2026-11-30");
  await page.locator(".gl-table .batch-head").first().waitFor({ timeout: 15000 });
  assert.match(await page.locator(".kpi-strip").innerText(), /Balanced/);
  await page.screenshot({ path: path.join(out, "ui24-register.png"), fullPage: false });
  await page.getByRole("button", { name: /Receivables/ }).click();
  await page.waitForTimeout(800);
  const mods = await page.locator(".gl-table .batch-head .mod-badge").allInnerTexts();
  assert.ok(mods.length && mods.every((m) => m === "AR"), "module filter: " + mods.join(","));
  // open an invoice from the register, then its GL tab
  const inv = page.locator(".gl-table .batch-head button", { hasText: /^INV/ }).first();
  const invNo = await inv.innerText();
  await inv.click();
  await page.locator(".record-title h2", { hasText: invNo }).waitFor({ timeout: 8000 });
  await page.getByRole("tab", { name: /GL entries/ }).or(page.getByRole("button", { name: /GL entries/ })).first().click();
  await page.locator(".gl-batches .journal-block").first().waitFor({ timeout: 8000 });
  const batch = await page.locator(".gl-batches .journal-block header .link-btn").first().innerText();
  assert.match(batch, /^AR-\d{6}$/);
  await page.screenshot({ path: path.join(out, "ui24-invoice-gl.png"), fullPage: false });
  // the batch opens the journal, which links back to the invoice
  await page.locator(".gl-batches .journal-block header .link-btn").first().click();
  await page.locator(".journal-source").waitFor({ timeout: 8000 });
  assert.match(await page.locator(".journal-source").innerText(), new RegExp(invNo));
  await page.screenshot({ path: path.join(out, "ui24-journal-source.png"), fullPage: false });
  await page.locator(".journal-source .link-btn.strong").click();
  await page.locator(".record-title h2", { hasText: invNo }).waitFor({ timeout: 8000 });
  // data import shows journal transactions without example labels
  await page.goto(base + "/#data-import");
  await page.waitForTimeout(1200);
  const txt = await page.locator("body").innerText();
  assert.ok(txt.includes("Journal transactions (GL)"));
  assert.ok(!/WMS|e\.g\. from/i.test(txt), "no example system names on the import screen");
  assert.deepEqual(errors.filter((e) => !/favicon|401/.test(e)), []);
  console.log("UI 2.4 PASS");
} catch (e) {
  console.error("UI 2.4 FAIL", e, errors);
  try { const p = browser?.contexts()[0]?.pages()[0]; if (p) await p.screenshot({ path: path.join(out, "ui24-fail.png"), fullPage: true }); } catch {}
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.close();
  await close();
}
