// Opens every screen of a company that is full of data and reports any that fails.
// Usage: KRUXUS_URL, KRUXUS_TENANT, KRUXUS_EMAIL, KRUXUS_PASSWORD, PLAYWRIGHT_CHROMIUM_EXECUTABLE
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
const base = process.env.KRUXUS_URL || "http://127.0.0.1:8090", out = "test-output/tour"; await mkdir(out, { recursive: true });
const login = await (await fetch(base + "/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.KRUXUS_EMAIL, password: process.env.KRUXUS_PASSWORD, tenant: process.env.KRUXUS_TENANT || undefined }) })).json();
if (!login.accessToken) { console.error("Cannot sign in: " + (login.error?.message || "")); process.exit(2); }
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
let where = "start", opened = 0, forms = 0; const problems = [];
page.on("pageerror", (e) => problems.push(`${where}: ${e.message}`));
page.on("response", (r) => { if (r.url().includes("/api/") && r.status() >= 400) problems.push(`${where}: ${r.status()} ${r.url().split("/api/v1")[1]}`); });
await page.addInitScript((t) => localStorage.setItem("kruxus_mern_token", t), login.accessToken);
await page.goto(base); await page.waitForTimeout(3500);
const want = process.argv.slice(2);
let screens = want.length ? want : await page.evaluate(() => 0) || [];
if (!want.length) {
  const src = await (await import("node:fs/promises")).readFile("frontend/src/WorkspaceNav.tsx", "utf8");
  const block = src.slice(src.indexOf("export const workspaces"), src.indexOf("const REPORT_TITLES"));
  screens = [...new Set([...block.matchAll(/R\("([^"]+)"\)|"([a-zA-Z][^"\s]*)"/g)].filter((m) => m[1] || !/^[A-Z]/.test(m[2])).map((m) => (m[1] ? "erp-reports?d=" + m[1] : m[2])))].filter((x) => !/^(chart|shield|minus|plus|bank|building|cart|tag|box|tool|percent|grid|star|file|settings|fixed-assets|finance|payables|receivables|banking|purchasing|sales|inventory|production|tax|pos|repairs|projects|reports|audit-ws|admin)$/.test(x));
  for (const w of ["finance", "payables", "receivables", "banking", "fixed-assets", "purchasing", "sales", "inventory", "production", "tax", "pos", "repairs", "projects", "reports", "audit", "admin"]) screens.push("ws-" + w);
}
for (const h of screens) {
  where = h;
  await page.evaluate((x) => (location.hash = x), h); await page.waitForTimeout(want.length ? 1800 : 700);
  const text = await page.locator("main, .content").first().innerText().catch(() => "");
  if (text.trim().length < 20) problems.push(h + ": empty screen");
  if (/Not available|undefined|NaN|\[object/.test(text)) problems.push(`${h}: shows "${text.match(/.{0,40}(Not available|undefined|NaN|\[object).{0,30}/)?.[0]}"`);
  const alert = await page.locator("[role=alert]").allInnerTexts(); if (alert.some((a) => a.trim())) problems.push(`${h}: ${alert.join(" ")}`);
  // nothing on a screen may be known by its number only: lists, forms and opened records
  const bare = async (at) => { for (const b of await page.evaluate(() => {
    const out = [], idish = /\b(id|ids)$|basis points/i;
    for (const th of document.querySelectorAll(".content th, .content .record-summary small, .content dt")) { const s = th.textContent.trim(); if (idish.test(s) && !/^(Customer|Supplier|Party|Item|Job|Asset) ID$/.test(s) && s !== "ID") out.push("heading " + s); }
    for (const l of document.querySelectorAll(".content label > span, .grid-modal label > span, .field-block > span")) if (idish.test(l.textContent.trim()) && !/^(Job) ID/.test(l.textContent)) out.push("field " + l.textContent.slice(0, 60));
    for (const l of document.querySelectorAll(".content label, .grid-modal label")) if (/\b(user|item|record|supplier|customer|warehouse|quotation)\s+ids?\b|YYYY-MM|basis point/i.test(l.textContent)) out.push("field " + l.textContent.slice(0, 60));
    for (const x of document.querySelectorAll(".content .record-summary span, .content h2, .content td")) if (/^#\d+$|^User \d+$/.test(x.textContent.trim())) out.push("value " + x.textContent.trim());
    return [...new Set(out)].slice(0, 6);
  })) problems.push(`${at}: ${b}`); };
  await bare(h);
  if (!want.length) {
    const cell = page.locator(".content .grid-card tbody tr td").first();
    if (await cell.count()) { await cell.click({ timeout: 1500 }).catch(() => {}); await cell.dblclick({ timeout: 800 }).catch(() => {}); await page.waitForTimeout(350); if (await page.locator(".record-view").count()) { opened++; await bare(h + " (record)"); const u = await page.locator(".record-view").innerText(); if (/undefined|NaN|\[object/.test(u)) problems.push(`${h} (record): shows undefined`); } }
    const add = page.getByRole("button", { name: /^New / }).first();
    await page.evaluate(() => (location.hash = "dashboard")); await page.waitForTimeout(150); await page.evaluate((x) => (location.hash = x), h); await page.waitForTimeout(450);
    if (await add.count()) { await add.click({ timeout: 1500 }).catch(() => {}); await page.waitForTimeout(300); forms++; await bare(h + " (new)"); }
  }
  if (process.env.TRACE) console.log(h); if (want.length) await page.screenshot({ path: `${out}/${h.replace(/[^a-z0-9]+/gi, "-")}.png`, fullPage: true });
}
console.log(`${screens.length} screens, ${opened} records and ${forms} new-record forms opened, ${problems.length} problems`); for (const p of problems) console.log(" -", p);
await browser.close(); process.exitCode = problems.length ? 1 : 0;
