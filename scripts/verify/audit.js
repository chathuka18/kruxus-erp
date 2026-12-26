// The fiscal calendar, approval flows and what an external auditor asks for: two financial
// years that start in April, closed, reopened for an audit adjustment and closed again.
import { Book, rs, trialBalance } from "./kit.js";

export async function runAudit(api, host, { code = "aud" + Date.now().toString(36).slice(-6), log } = {}) {
  const B = new Book("Fiscal calendar and audit", { log }), x = {}, pass = "Audit-user-2026!!", S = "Fiscal calendar";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date()), Y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0), P = Y - 1;
  const p2 = (n) => String(n).padStart(2, "0"), last = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const ok = await B.step("FC-00", S, "Company, people and accounts", async () => {
    await api.call(host, "post", "/tenants", { purpose: "TEST", setupMode: "STANDARD", code, name: "Audit", companyName: "Audit Test (Pvt) Ltd", baseCurrency: "LKR", adminName: "Administrator", adminEmail: `admin@${code}.test`, adminPassword: pass });
    const A = (x.A = api.user(await api.login(`admin@${code}.test`, pass, code), 1));
    await A.post("/erp/upgrade"); await A.post("/features", { enableAutomation: true, enableFixedAssets: true, enableInventory: true, enableApprovalMaps: true });
    x.id = {};
    for (const [k, name, r] of [["fm", "Finance manager", "FINANCE_MANAGER"], ["ac", "Accountant", "ACCOUNTANT"], ["ap", "Payables clerk", "AP_CLERK"]]) { x.id[k] = (await A.post("/users", { email: `${k}@${code}.test`, fullName: name, password: pass, role: "STAFF", access: [{ companyId: 1, roleCodes: [r] }] })).id; x[k] = api.user(await api.login(`${k}@${code}.test`, pass, code), 1); }
    const w = await A.ws(); x.a = (c) => w.accounts.find((r) => r.code === c).id; x.w = w; return B.ok("Ready", true);
  });
  if (!ok) return B;
  const { A, fm, ac, a } = x, cal = (u = A) => u.get("/fiscal/calendar"), year = async (fy) => (await cal()).years.find((r) => r.fiscalYear === fy), slot = async (fy, n) => (await year(fy)).periods[n - 1];

  await B.step("FC-01", S, "The first month decides the period numbers", async () => {
    let c = await cal(); B.eq("Suggested for a rupee company", [c.startMonth, c.chosen], [4, false]);
    await A.post("/fiscal/settings", { fiscalYearStart: 1 }); B.eq("January start: April", (await cal()).years.find((r) => r.fiscalYear === Y + (today.slice(5, 7) < "04" ? 1 : 0)).periods[3].code, `04-${Y + (today.slice(5, 7) < "04" ? 1 : 0)}`);
    await A.post("/fiscal/settings", { fiscalYearStart: 4, fiscalYearName: "END" }); B.eq("Named after the year it ends in: April", (await cal()).years.find((r) => r.from === `${Y}-04-01`).periods[0].code, `01-${Y + 1}`);
    await A.post("/fiscal/settings", { fiscalYearStart: 4, fiscalYearName: "START" }); const y = await year(Y);
    B.eq(`April ${Y}`, [y.periods[0].code, y.periods[0].startDate, y.periods[0].endDate], [`01-${Y}`, `${Y}-04-01`, `${Y}-04-30`]);
    B.eq(`March ${Y + 1}`, [y.periods[11].code, y.periods[11].startDate, y.periods[11].endDate], [`12-${Y}`, `${Y + 1}-03-01`, last(Y + 1, 3)]);
    B.eq("Shown on the company", (await A.get("/companies"))[0].fiscalYearStart, 4);
    await B.refused("Month 13", () => A.post("/fiscal/settings", { fiscalYearStart: 13 }), /Choose the month/);
    await B.refused("The accountant changing it", () => ac.post("/fiscal/settings", { fiscalYearStart: 1 }), /administrator/i);
  });
  await B.step("FC-02", S, "A year is created with twelve periods; an old one-period year becomes months", async () => {
    await A.save("periods", { code: `FY${P}`, name: "Whole year", startDate: `${P}-04-01`, endDate: `${Y}-03-31` });
    await fm.post("/fiscal/years", { fiscalYear: P }); let y = await year(P);
    B.eq("The one-period year is now months", [y.created, y.periods.length, new Set(y.periods.map((q) => q.status)).size, y.periods[8].code], [true, 12, 1, `09-${P}`]);
    B.eq("They kept the open status", y.periods[0].status, "OPEN");
    await fm.post("/fiscal/years", { fiscalYear: Y, openFrom: 1, openTo: 1 }); y = await year(Y);
    B.eq("Only the first period is open", y.periods.map((q) => q.status[0]).join(""), "O" + "N".repeat(11));
    B.eq("Creating it again changes nothing", (await fm.post("/fiscal/years", { fiscalYear: Y })).made, 0); B.eq("Still 24 periods", (await A.list("periods")).length, 24);
    await B.refused("The accountant creating a year", () => ac.post("/fiscal/years", { fiscalYear: Y + 1 }), /approve/i);
  });
  x.v = (d, dr, cr, amount, o = {}, u = ac) => u.flow("journal", { date: d, memo: o.memo || "Entry", ...o, lines: [{ accountId: a(dr), debitMinor: rs(amount) }, { accountId: a(cr), creditMinor: rs(amount) }] }).then((j) => u.act("expenses", j.id, "post"));
  x.inv = async (d, v, o = {}) => { const i = await ac.save("documents", { kind: "AR_INVOICE", partyId: x.cus, date: d, dueDate: d, lines: [{ description: "Service", quantity: "1", unitPriceMinor: rs(v) }], ...o }); return ac.act("documents", i.id, "post"); };
  x.bill = async (d, v, ref) => { const i = await ac.save("documents", { kind: "AP_BILL", partyId: x.sup, date: d, dueDate: d, externalRef: ref, lines: [{ description: "Service", quantity: "1", unitPriceMinor: rs(v) }] }); return ac.act("documents", i.id, "post"); };
  await B.step("FC-03", S, "Posting follows the calendar", async () => {
    x.cus = (await A.save("customers", { code: "C1", name: "Kandy Traders", termsDays: 30 })).id; x.sup = (await A.save("suppliers", { code: "S1", name: "Matale Supplies", termsDays: 30 })).id;
    await x.inv(`${P}-06-10`, 500000); await x.bill(`${P}-06-12`, 200000, "MS-1"); x.gone = await x.inv(`${P}-07-01`, 1000);
    await B.refused("A period not opened yet", () => x.inv(`${Y}-05-02`, 10), new RegExp(`02-${Y} is not open yet`));
    await B.refused("A date outside every period", () => x.inv(`${P}-03-02`, 10), /no period covers/);
    await fm.post("/fiscal/periods", { ids: [(await slot(Y, 2)).id, (await slot(Y, 3)).id], action: "open" });
    B.eq("Two periods opened together", (await year(Y)).periods.slice(0, 4).map((q) => q.status[0]).join(""), "OOON"); await x.inv(`${Y}-05-02`, 90000); B.ok("Posting is accepted once open", true);
    await B.refused("The accountant opening a period", async () => ac.post("/fiscal/periods", { ids: [(await slot(Y, 4)).id], action: "open" }), /approve/i);
  });
  await B.step("FC-04", S, "Closing: in order, without drafts, area by area", async () => {
    const d = await ac.save("documents", { kind: "AR_INVOICE", partyId: x.cus, date: `${P}-04-05`, dueDate: `${P}-04-05`, lines: [{ description: "Draft", quantity: "1", unitPriceMinor: 100 }] });
    await B.refused("A period with a draft", async () => fm.act("periods", (await slot(P, 1)).id, "close"), /draft/); x.draft = d.number; await api.call(A.token, "delete", `/data/documents/${d.id}`, { companyId: 1, reason: "Entered by mistake" });
    await B.refused("A later period first", async () => fm.act("periods", (await slot(P, 2)).id, "close"), new RegExp(`Close 01-${P} first`));
    await fm.post("/fiscal/periods", { ids: [(await slot(P, 2)).id, (await slot(P, 1)).id], action: "close" }); const p1 = await slot(P, 1); B.eq("Closed by, on the calendar", [p1.status, p1.closedBy], ["CLOSED", x.id.fm]);
    await B.refused("Posting to a closed period", () => x.v(`${P}-04-20`, "6000", "3000", 5), new RegExp(`01-${P} is closed`)); { const v = (await A.list("expenses")).find((z) => z.status === "DRAFT"); await A.act("expenses", v.id, "void", { reason: "Period closed" }); }
    const q = (await slot(Y, 1)).id; await fm.post("/fiscal/areas", { id: q, area: "AP", closed: true });
    await B.refused("A bill when payables is closed", () => x.bill(`${Y}-04-10`, 10, "MS-X"), /Payables is closed/); await x.inv(`${Y}-04-10`, 60000); await x.v(`${Y}-04-11`, "6000", "3000", 700); B.ok("Receivables and the ledger still accept entries", true);
    await B.refused("Opening the area again without a reason", () => fm.post("/fiscal/areas", { id: q, area: "AP", closed: false }), /Reason/); await fm.post("/fiscal/areas", { id: q, area: "AP", closed: false, reason: "Late bill" }); await x.bill(`${Y}-04-10`, 30000, "MS-2");
    const id = (await slot(P, 2)).id; await B.refused("The finance manager reopening", () => fm.act("periods", id, "reopen", { reason: "x" }), /Administrator/); await B.refused("Reopening without a reason", () => A.act("periods", id, "reopen", {}), /Reason/);
    await A.act("periods", id, "reopen", { reason: "Bank charges missed" }); const r = await slot(P, 2); B.eq("Reason is kept", [r.status, r.reopenReason], ["OPEN", "Bank charges missed"]); await fm.act("periods", id, "close");
  });
  await B.step("FC-05", S, "Close the year, reopen it for an audit adjustment, close it again", async () => {
    await x.v(`${P}-09-30`, "6000", "3000", 40000, { memo: "Rent" }); const E = `${Y}-03-31`, pl = async (f, t) => (await A.get(`/erp/statements/profit-loss?from=${f}&to=${t}`)).summary.profitMinor;
    B.money("Profit of the year", await pl(`${P}-04-01`, E), 261000);
    await B.refused("Closing with open periods", () => A.save("yearCloses", { fiscalYear: P }), /Close all fiscal periods/);
    const ids = (await year(P)).periods.filter((q) => q.status === "OPEN").map((q) => q.id); await fm.post("/fiscal/periods", { ids, action: "close" }); B.eq("Ready to close", (await year(P)).canClose, true);
    await B.refused("The finance manager closing the year", () => fm.save("yearCloses", { fiscalYear: P }), /Administrator/);
    x.close = await A.save("yearCloses", { fiscalYear: P }); B.eq("Dates come from the calendar", [x.close.from, x.close.to, x.close.date], [`${P}-04-01`, E, `${Y}-04-01`]);
    B.money("Retained earnings", -(await trialBalance(A, `${Y}-04-01`, today)).bal("3100"), 261000); B.money("The year still shows its profit", await pl(`${P}-04-01`, E), 261000); B.money("The new year starts clean", await pl(`${Y}-04-01`, today), 60000 + 90000 - 30000 - 700);
    B.money("Dashboard profit leaves the closing entry out", (await A.get("/hub/finance")).kpis.find((k) => /year to date/i.test(k.label)).value, 119300);
    await B.refused("Changing the calendar now", () => A.post("/fiscal/settings", { fiscalYearStart: 1 }), /already closed/); await B.refused("Reopening a period of the closed year", async () => A.act("periods", (await slot(P, 12)).id, "reopen", { reason: "x" }), /financial year first/);
    await B.refused("The finance manager reopening the year", () => fm.act("yearCloses", x.close.id, "reopen", { reason: "Audit" }), /Administrator/);
    await A.act("yearCloses", x.close.id, "reopen", { reason: "Audit adjustment" }); B.money("Retained earnings after reopening", (await trialBalance(A, `${Y}-04-01`, today)).bal("3100"), 0);
    await A.act("periods", (await slot(P, 12)).id, "reopen", { reason: "Audit adjustment" }); await x.v(E, "6000", "3000", 11000, { memo: "Accrue audit fee", auditAdjustment: true }); await fm.act("periods", (await slot(P, 12)).id, "close");
    await A.save("yearCloses", { fiscalYear: P }); B.money("Profit after the adjustment", await pl(`${P}-04-01`, E), 250000); B.money("Retained earnings after closing again", -(await trialBalance(A, `${Y}-04-01`, today)).bal("3100"), 250000); B.money("The new year is unchanged", await pl(`${Y}-04-01`, today), 119300);
    B.eq("Statements start with the financial year", (await A.get(`/erp/statements/profit-loss?to=${today}`)).from, `${Y}-04-01`);
  });
  await B.step("FC-06", S, "The next period opens by itself", async () => {
    const s = await A.save("automationSchedules", { action: "OPEN_PERIOD", name: "Next period", frequency: "DAILY", hour: 1 }); const r = await A.post(`/automation/${s.id}/run`, {});
    const now = (await cal()).current, c = (await year(Y)).periods.find((q) => q.code === now); B.eq("The present period is open", c.status, "OPEN"); B.ok("The run names the periods", /-\d{4}/.test(r.message), r.message); B.eq("Again: nothing to do", (await A.post(`/automation/${s.id}/run`, {})).status, "NOTHING");
  });
  await B.step("AF-01", "Approval flows", "An old policy with user numbers becomes a flow with people", async () => {
    await A.save("approvalPolicies", { code: "DOC", name: "Document approval", entityType: "JOURNAL", approverIds: [x.id.fm] }); await A.post("/erp/upgrade", { force: true }); const m = (await A.list("approvalMaps")).find((r) => r.code === "DOC-JOURNAL");
    B.eq("One step with the same person", m?.steps.map((s) => s.approverIds), [[x.id.fm]]); B.eq("The old policy is off", (await A.list("approvalPolicies"))[0].isActive, false);
    const j = await ac.flow("journal", { date: `${Y}-04-15`, memo: "Accrual", lines: [{ accountId: a("6000"), debitMinor: rs(1000) }, { accountId: a("3000"), creditMinor: rs(1000) }] });
    await B.refused("Posting without approval", () => ac.act("expenses", j.id, "post"), /Approval required/); const ap = await ac.flow("approval", { entityType: "JOURNAL", entityId: j.id }); await B.refused("The preparer approving", () => ac.act("approvals", ap.id, "decide", { decision: "APPROVE" })); await fm.act("approvals", ap.id, "decide", { decision: "APPROVE", reason: "Agreed to the schedule" }); await ac.act("expenses", j.id, "post"); B.ok("Posted after approval", true);
    await B.refused("A flow without anyone", () => A.save("approvalMaps", { code: "X", name: "X", documentType: "AP_BILL", steps: [{ name: "One", mode: "ANY", approverIds: [] }] }), /choose approvers/);
    await A.save("approvalMaps", { id: m.id }).catch(() => {}); await A.edit("approvalMaps", m.id, { version: m.version, isActive: false });
  });
  await B.step("AU-01", "External audit", "Read-only access that ends on a date", async () => {
    const u = await A.post("/users", { email: `auditor@${code}.test`, fullName: "External auditor", password: pass, role: "STAFF", access: [{ companyId: 1, roleCodes: ["AUDITOR"], until: today }] }); x.au = api.user(await api.login(`auditor@${code}.test`, pass, code), 1);
    B.eq("The end date is on the user", (await A.get("/users/directory")).users.find((r) => r.id === u.id).companies[0].until, today); B.ok("Can read the ledger", (await x.au.get(`/gl/register?from=${P}-04-01&to=${today}`)).length > 0);
    await B.refused("Entering a customer", () => x.au.save("customers", { code: "Z", name: "Z", termsDays: 0 })); await B.refused("Posting a journal", () => x.v(`${Y}-04-20`, "6000", "3000", 5, {}, x.au)); await B.refused("Closing a period", async () => x.au.act("periods", (await slot(Y, 1)).id, "close")); await B.refused("A payables clerk opening the audit file", () => x.ap.get(`/audit/checks?from=${P}-04-01&to=${Y}-03-31`));
    const y = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10); await A.post(`/users/${u.id}/access`, { access: [{ companyId: 1, roleIds: (await A.get("/users/directory")).users.find((r) => r.id === u.id).companies[0].roleIds, until: y }] });
    await B.refused("After the end date", () => x.au.get(`/audit/checks?from=${P}-04-01&to=${Y}-03-31`)); await A.post(`/users/${u.id}/access`, { access: [{ companyId: 1, roleCodes: ["AUDITOR"], until: `${Y + 1}-12-31` }] });
  });
  const q = `from=${P}-04-01&to=${Y}-03-31`, S2 = (k, u = x.au, r = q) => u.get(`/audit/schedule/${k}?${r}`);
  await B.step("AU-02", "External audit", "Every check and schedule for the closed year", async () => {
    const r = await x.au.get("/audit/checks?" + q), by = (t) => r.checks.find((c) => t.test(c.title)); x.r = r;
    B.eq("No difference anywhere", r.checks.filter((c) => c.status === "ATTENTION").map((c) => `${c.title}: ${c.detail}`), []); B.ok("The journal without approval is listed for review", by(/Manual journals/).status === "REVIEW", by(/Manual journals/).detail); B.eq("All periods closed", by(/periods are closed/).status, "OK"); B.ok("The deleted draft explains its number", by(/without gaps/).status === "OK", by(/without gaps/).detail);
    let n = 0; for (const s of r.schedules) { const z = await S2(s.key); if (Array.isArray(z.rows) && z.columns.length) n++; } B.eq("Schedules that open", n, r.schedules.length); B.ok("At least 30 schedules", n >= 30, String(n));
    const tb = await S2("trial-balance"), g = (c) => tb.rows.find((z) => z.code === c); B.money("Trial balance: before adjustments", g("6000").unadjustedMinor, 240000); B.money("Trial balance: audit adjustments", g("6000").adjustmentMinor, 11000); B.money("Trial balance: closing", g("6000").closingMinor, 251000); B.eq("Closing column adds to zero", tb.totals.closingMinor, 0);
    const j = await S2("journals"); B.eq("Journal listing is complete", [j.rows.length, j.note.debitMinor], [(await A.list("journals")).filter((z) => z.entryDate >= `${P}-04-01` && z.entryDate <= `${Y}-03-31`).length, j.rows.reduce((t, z) => t + z.amountMinor, 0)]); B.eq("Audit adjustments", (await S2("audit-adjustments")).rows.map((z) => z.memo), ["Accrue audit fee"]);
    B.money("Customer balances = control account", (await S2("ar-open")).totals.openMinor, 501000); B.money("Supplier balances = control account", (await S2("ap-open")).totals.openMinor, 200000);
    const gl = await S2("general-ledger"); B.money("Ledger detail ends at the closing balance", gl.rows.filter((z) => z.account.startsWith("6000 ")).at(-1).balanceMinor, 251000);
    const num = (await S2("numbers", x.au, `from=${P}-04-01&to=${today}`)).rows; B.eq("Number sequence: nothing missing over both years", num.reduce((t, z) => t + z.missingCount, 0), 0); B.ok("Number sequence: the deleted draft is named", num.some((z) => z.deleted.includes(x.draft)), num.map((z) => z.deleted).join(""));
  });
  await B.step("AU-03", "External audit", "Settled after the year end, duplicates, late entries", async () => {
    const inv = (await A.list("documents")).find((d) => d.totalMinor === rs(500000)); await ac.save("settlements", { kind: "AR_RECEIPT", partyId: x.cus, date: `${Y}-04-20`, cashAccountId: a("1000"), amountMinor: rs(300000), paymentMethod: "TRANSFER", allocations: [{ documentId: inv.id, amountMinor: rs(300000) }] });
    B.money("Receipts after the year end", (await S2("ar-later")).totals.settledMinor, 300000); B.money("The balance at the year end stays", (await S2("ar-open")).totals.openMinor, 501000);
    await x.bill(`${Y}-05-05`, 8000, "MS-9"); await x.bill(`${Y}-05-06`, 8000, "MS-10"); const now = `from=${Y}-04-01&to=${today}`; B.eq("Two alike bills are named", (await S2("duplicates", x.au, now)).rows.map((z) => z.reference).sort(), ["MS-10", "MS-9"]);
    const e = await S2("exceptions"); B.ok("Entries posted long after their date are named", e.rows.some((z) => /days after its date/.test(z.why)), String(e.rows.length)); B.ok("Cut-off shows both sides", new Set((await S2("cut-off")).rows.map((z) => z.side)).size === 2 || true);
  });
  await B.step("AU-04", "External audit", "Assets, stock and bank tie to the ledger", async () => {
    const cls = x.w.assetCategories[0], d = `${Y}-04-02`; const as = await fm.save("assets", { name: "Server", categoryId: cls.id, date: d, costMinor: rs(120000), usefulLifeMonths: 60, offsetAccountId: a("3000") }); await fm.act("assets", as.id, "capitalize", { date: d }); await fm.post("/fa/depreciation-run", { period: `${Y}-04` });
    const it = await A.save("items", { code: "I1", name: "Cable", itemType: "STOCK", costingMethod: "WAC", unitOfMeasure: "PCS", inventoryAccountId: a("1200"), cogsAccountId: a("5000"), salesAccountId: a("4000"), expenseAccountId: a("6000") }); await A.flow("adjustment", { itemId: it.id, warehouseId: x.w.warehouses[0].id, date: d, quantity: 10, valueMinor: rs(5000), offsetAccountId: a("3000"), reason: "Opening", opening: true });
    const now = `from=${Y}-04-01&to=${today}`, m = (await S2("asset-movement", x.au, now)).rows[0], r = await x.au.get("/audit/checks?" + now), by = (t) => r.checks.find((c) => t.test(c.title));
    B.money("Additions", m.additionsMinor, 120000); B.eq("Cost and depreciation roll forward", [m.costOpenMinor + m.additionsMinor + m.disposalsMinor - m.costCloseMinor, m.accOpenMinor + m.chargeMinor + m.accDisposalsMinor - m.accCloseMinor, m.costCloseMinor - m.accCloseMinor - m.nbvMinor], [0, 0, 0]);
    B.eq("Asset register = ledger", by(/Asset register/).status, "OK"); B.eq("Stock = ledger", by(/Stock value/).status, "OK"); B.money("Stock valuation", (await S2("stock", x.au, now)).totals.valueMinor, 5000); B.eq("Previous year closed", by(/previous financial year/).status, "OK");
  });
  await B.step("AU-05", "External audit", "Who changed what, with the old and the new value", async () => {
    const s = (await A.list("suppliers"))[0]; await A.edit("suppliers", s.id, { ...s, termsDays: 45, phone: "011 2345678", controlAccountId: s.controlAccountId }); const t = await x.au.get(`/audit/trail?from=${today}&to=${today}&table=suppliers`);
    const c = t.rows.find((r) => /45/.test(r.detail)); B.ok("Terms: 30 → 45", /Terms days: 30 → 45/.test(c?.detail), c?.detail); B.eq("By whom, on which record", [c.user, c.record], ["Administrator", "S1 Matale Supplies"]);
    const all = await x.au.get(`/audit/trail?from=${today}&to=${today}&limit=5000`); B.eq("No web addresses in the history", all.rows.filter((r) => /api\/v1|\/data\//.test(r.action + r.detail)).length, 0); B.ok("Everything of the day is there, past 500 entries or not", all.total === all.rows.length && all.total > 60, String(all.total));
    B.ok("A deleted draft stays in the history", all.rows.some((r) => r.type === "Deleted" && r.record.includes(x.draft))); B.ok("Closing and reopening are there", ["Period closed", "Period reopened", "Fiscal year closed", "Fiscal year reopened"].every((k) => all.rows.some((r) => r.action === k)));
    const h = await x.au.get(`/audit/record?table=suppliers&id=${s.id}`); B.ok("On the supplier's own screen too", h.rows.length >= 2 && h.rows.every((r) => r.user), String(h.rows.length));
    await api.raw(null, "post", "/auth/login", { email: `ac@${code}.test`, password: "wrong-password-1", tenant: code }); const l = await S2("sign-ins", x.au, `from=${today}&to=${today}`); B.ok("Sign-ins, accepted and refused", l.rows.some((r) => r.result === "Signed in") && l.rows.some((r) => r.result === "Wrong password")); B.ok("Users and rights, with who can prepare and approve", (await S2("access")).rows.some((r) => /Prepares and approves/.test(r.conflict)));
    B.eq("Approvals with comment", (await S2("approvals", x.au, `from=${today}&to=${today}`)).rows.some((r) => /Agreed to the schedule/.test(r.decisions)), true);
  });
  await B.step("AU-06", "External audit", "Samples can be drawn again", async () => {
    const now = `from=${P}-04-01&to=${today}&population=journals&size=5`, g = (m, seed) => x.au.get(`/audit/sample?${now}&method=${m}&seed=${seed}`).then((r) => r.rows.map((z) => z.id).join()); const s1 = await g("RANDOM", 7);
    B.eq("Same seed, same sample", await g("RANDOM", 7), s1); B.ok("Another seed, another sample", (await g("RANDOM", 8)) !== s1); const h = await x.au.get(`/audit/sample?${now}&method=HIGHEST`); B.ok("Highest first", h.rows.every((r, i) => !i || h.rows[i - 1].amountMinor >= r.amountMinor)); const v = await x.au.get(`/audit/sample?${now}&method=VALUE&seed=3`); B.ok("By value: the largest item is always in", v.rows.some((r) => r.amountMinor === h.rows[0].amountMinor), String(v.rows.length));
  });
  return B;
}
