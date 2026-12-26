// 2.7: the fiscal calendar, linked fields, approval flows, dialogs and the audit file in the browser.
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
process.env.MONGODB_DB = "kruxus_fiscal_ui";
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
  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), headless: true, args: ["--no-sandbox"] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage();
  page.on("pageerror", (e) => errors.push("pageerror " + e.message)); page.on("dialog", (d) => { errors.push("browser dialog: " + d.message()); d.dismiss(); });
  const people = {}; for (const [k, n] of [["nimal", "Nimal Perera"], ["kamala", "Kamala Silva"]]) people[k] = (await call("/users", { companyId: 1, email: `${k}@example.test`, fullName: n, password: "test-browser-password-123", role: "STAFF", access: [{ companyId: 1, roleCodes: ["FINANCE_MANAGER"] }] })).id;
  await page.goto(base);
  await page.getByLabel("Email").fill(process.env.BOOTSTRAP_EMAIL); await page.getByLabel("Password").fill(process.env.BOOTSTRAP_PASSWORD); await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText(/Company settings updated/).waitFor({ timeout: 20000 });
  const go = async (h) => { await page.evaluate((x) => (location.hash = x), h); await page.waitForTimeout(900); }, shot = (n) => page.screenshot({ path: `${out}/27-${n}.png`, fullPage: true });
  const dlg = () => page.getByRole("dialog"), today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date()), Y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0), now = String(((Number(today.slice(5, 7)) + 8) % 12) + 1).padStart(2, "0"), first = `01-${Y}`;
  // ---- the calendar: choose April, create the year, open and close by clicking months
  await go("periods");
  await page.getByRole("radio", { name: "January" }).click(); await page.getByText(/^01-\d{4} is January/).waitFor(); await page.getByRole("radio", { name: "April" }).click(); await page.getByText(`${first} is April ${Y}`).waitFor(); await shot("setup");
  await page.getByRole("button", { name: "Save" }).click(); await page.getByRole("button", { name: `Create ${Y}` }).click();
  await dlg().getByLabel("Open from").selectOption({ label: `${first} · April ${Y}` }); await dlg().getByRole("button", { name: "Create" }).click();
  const tile = (c) => page.locator(".period", { hasText: c });
  await tile(first).getByText("Open", { exact: true }).waitFor(); await tile(`${now}-${Y}`).getByText("Now").count(); steps.push("year created and opened from the calendar");
  await tile(first).click(); await page.locator(".period-bar").getByRole("button", { name: "Close" }).click(); await tile(first).getByText("Closed").waitFor();
  await tile(first).click(); await page.locator(".period-bar").getByRole("button", { name: "Reopen" }).click(); await dlg().getByRole("button", { name: "Reopen" }).click(); await dlg().getByText("Reason is required").waitFor(); await dlg().getByLabel("Reason").fill("Late invoice"); await dlg().getByRole("button", { name: "Reopen" }).click(); await tile(first).getByText("Open", { exact: true }).waitFor();
  await tile(first).click(); await page.getByLabel("Payables open").locator("..").click(); await tile(first).getByText("1 area(s) closed").waitFor(); await shot("calendar"); steps.push("closed, reopened with a reason, one area closed");
  // ---- a customer is found and added from the invoice itself
  await go("ar-invoices"); await page.locator(".record-actions").getByRole("button", { name: /^New / }).click();
  await page.getByRole("button", { name: "Find customer" }).click(); await dlg().getByRole("button", { name: "New customer" }).click();
  const quick = page.locator(".quick-form"); await quick.getByLabel("Code", { exact: true }).fill("K1"); await quick.getByLabel("Name", { exact: true }).fill("Kandy Traders"); await quick.locator("form > *").last().scrollIntoViewIfNeeded(); await quick.getByRole("button", { name: /^(Save|Create)/ }).click(); await quick.waitFor({ state: "detached" }); await page.waitForTimeout(500);
  assert.match(await page.locator("form.editor select").first().evaluate((s) => [...document.querySelectorAll("form.editor select")].map((x) => x.selectedOptions[0]?.text).join("|")), /K1 — Kandy Traders/, "the new customer is chosen on the invoice"); await shot("invoice"); steps.push("customer added from the invoice");
  await page.getByRole("button", { name: "Find account" }).first().click(); await dlg().getByLabel("Search").fill("retained"); await page.keyboard.press("Enter"); assert.match(await page.getByLabel("Account line 1").evaluate((s) => s.selectedOptions[0].text), /Retained/); steps.push("account found by name");
  // ---- approval flow with people, not numbers
  await go("approvalMaps"); await page.getByRole("button", { name: "New approval flow" }).click(); await page.getByLabel("Code").fill("BILL"); await page.getByLabel("Name", { exact: true }).fill("Bill approval"); await page.getByLabel("Document type").selectOption({ label: "Supplier bills" });
  await page.getByRole("button", { name: "Find user" }).click(); await dlg().getByLabel("Search").fill("kamala"); await dlg().getByRole("cell", { name: "Kamala Silva" }).click(); await page.locator(".multi .chip", { hasText: "Kamala Silva" }).waitFor(); await shot("approval"); await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByText(/1\. Manager: Kamala Silva/).waitFor(); steps.push("approver chosen by name");
  assert.deepEqual((await call("/data/approvalMaps?companyId=1"))[0].steps[0].approverIds, [people.kamala]);
  // ---- percentages, and suppliers of a quotation request picked from the list
  await go("taxRates"); await page.locator(".record-actions").getByRole("button", { name: /^New / }).click(); await page.getByLabel("Code", { exact: true }).fill("V18"); await page.getByLabel("Name", { exact: true }).fill("VAT"); await page.getByLabel("Rate %").fill("18"); await page.getByRole("button", { name: /^(Save|Create)/ }).last().click(); await page.waitForTimeout(1200);
  assert.equal((await call("/data/taxRates?companyId=1")).find((t) => t.code === "V18").rateBasisPoints, 1800); await go("dashboard"); await go("taxRates"); await page.getByRole("cell", { name: "18%", exact: true }).first().waitFor(); steps.push("rate typed as 18, shown as 18%");
  // ---- periods on reports
  await go("statements?k=profit-loss"); await page.getByLabel("Fiscal period").selectOption({ label: `${first} · April ${Y}` }); await page.getByText(new RegExp(`${Y}-04-01 to ${Y}-04-30`)).first().waitFor(); await shot("statement"); steps.push("statement for a fiscal period");
  // ---- audit file and history
  await go("audit-file"); await page.getByText("Trial balance agrees").waitFor({ timeout: 20000 }); await shot("checks"); await page.getByRole("tab", { name: "Schedules" }).click(); await page.getByRole("button", { name: "Users and rights" }).click(); await page.getByRole("cell", { name: "Kamala Silva" }).waitFor(); await shot("schedule");
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.getByRole("button", { name: "Export audit file" }).click()]); await file.saveAs(out + "/audit-file.xlsx"); const Excel = (await import("exceljs")).default, wb = new Excel.Workbook(); await wb.xlsx.readFile(out + "/audit-file.xlsx"); assert.ok(wb.worksheets.length >= 30, "one sheet for every schedule"); steps.push(`audit file with ${wb.worksheets.length} sheets`);
  await go("audit"); await page.getByText("Late invoice").first().waitFor(); assert.equal(await page.getByText(/api\/v1/).count(), 0); await shot("trail"); await go("customers"); await page.getByRole("cell", { name: "Kandy Traders" }).first().click(); await page.waitForTimeout(400); if (!(await page.locator(".record-view").count())) await page.getByRole("cell", { name: "Kandy Traders" }).first().dblclick(); await page.getByRole("tab", { name: "History" }).click(); await page.getByText("Customer created").waitFor(); await shot("history"); steps.push("history on the record");
  // ---- deleting asks in the page itself
  await page.getByRole("button", { name: "More actions" }).click(); await page.getByRole("menuitem", { name: "Delete" }).click(); await dlg().getByText("This cannot be undone.").waitFor(); await dlg().getByRole("button", { name: "Cancel" }).click(); steps.push("dialogs replace browser prompts");
  assert.deepEqual(errors, []); console.log("FISCAL UI PASS", steps);
} catch (e) { console.log("FAIL", e.message.slice(0, 900), errors, steps); try { await (browser.contexts()[0].pages()[0]).screenshot({ path: out + "/27-fail.png" }); } catch {} process.exitCode = 1; }
finally { await browser?.close(); server.close(); await close(); }
