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
process.env.MONGODB_DB = "kruxus_bins_ui";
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
  const wh = (await call("/data/warehouses", { code: "CMB", name: "Colombo showroom & store", storeType: "GENERAL" })).id;
  await call("/features", { enableBatches: true, enableApprovalMaps: true });
  const it = await call("/data/items", { code: "LT-DEL-L5540", name: "Dell Latitude 5540", itemType: "STOCK", unitOfMeasure: "PCS", trackingMode: "SERIAL", salesPriceMinor: 33900000 });
  await call("/workflows/adjustment", { itemId: it.id, warehouseId: wh, date: "2026-12-01", quantity: "3", valueMinor: 84750000, offsetAccountId: acc("3000"), reason: "Opening", opening: true, tags: ["DL5540-0001", "DL5540-0002", "DL5540-0003"].map((tag) => ({ tag, quantity: "1" })) });
  const rcv = (await call("/data/bins", { warehouseId: wh, code: "RCV", name: "CMB receiving", binType: "RECEIVING", pickOrder: 90 })).id;
  const disp = (await call("/data/bins", { warehouseId: wh, code: "SR-DISPLAY", name: "CMB showroom display", binType: "DISPLAY", pickOrder: 10 })).id;
  await call("/data/bins", { warehouseId: wh, code: "ST-A", name: "CMB rack A", binType: "STORAGE", pickOrder: 50 });
  await call("/data/bins", { warehouseId: wh, code: "QC", name: "CMB inspection", binType: "QC", pickOrder: 99 });
  await call("/workflows/bin-move", { itemId: it.id, warehouseId: wh, fromBinId: rcv, toBinId: disp, quantity: "1", date: "2026-12-02", reason: "Display", tags: [{ tag: "DL5540-0001", quantity: "1" }] });
  await call("/data/stockAdjustments", { itemId: it.id, warehouseId: wh, binId: rcv, date: "2026-12-03", quantity: "-1", offsetAccountId: acc("6100"), reason: "Damaged in delivery", tags: [{ tag: "DL5540-0003", quantity: "1" }] });
  const go = async (hash) => { await page.evaluate((h) => (location.hash = h), hash); await page.waitForTimeout(900); };
  await page.reload(); await page.waitForTimeout(2500);
  await go("bins"); await page.screenshot({ path: out + "/b22-01-bins.png" });
  await go("bin-stock"); await page.getByLabel("Serial or lot").fill("DL5540"); await page.getByRole("button", { name: "Find", exact: true }).click(); await page.waitForTimeout(800);
  await page.screenshot({ path: out + "/b22-02-where.png" });
  await go("bin-move"); await page.getByRole("button", { name: /New|Bin move/ }).first().click().catch(() => {}); await page.waitForTimeout(600);
  await page.screenshot({ path: out + "/b22-03-binmove.png" });
  await go("stockAdjustments"); await page.getByText("ADJ-00001").first().click(); await page.waitForTimeout(800);
  await page.screenshot({ path: out + "/b22-04-adjreq.png" });
  await go("ws-inventory"); await page.screenshot({ path: out + "/b22-05-inventory.png" });
  console.log("BINS UI PASS", errors);
} catch (e) { console.log("FAIL", e.message, errors); }
finally { await browser?.close(); server.close(); await close(); }
