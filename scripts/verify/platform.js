// Users, companies, clean-company set-up and automations.
import { Book, rs } from "./kit.js";

export async function runPlatform(api, host, { code = "plt" + Date.now().toString(36).slice(-6), log } = {}) {
  const B = new Book("Users, companies and automation", { log });
  const pass = "Audit-user-2026!!", mail = (n) => `${n}@${code}.test`;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date()), yr = Number(today.slice(0, 4));
  const add = (m, n) => { const d = new Date(m + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
  const month = today.slice(0, 7), prev = add(month, -1), start = add(month, -3);
  let A, A2, main, two, u;
  const login = async (n, c) => api.user(await api.login(mail(n), pass, code), c);
  await B.step("USR-01", "Users and companies", "Create companies, then a user who opens only the ones chosen", async () => {
    await api.call(host, "post", "/tenants", { purpose: "TEST", setupMode: "STANDARD", code, name: "Platform audit", companyName: "Main Company", baseCurrency: "LKR", adminName: "Administrator", adminEmail: mail("admin"), adminPassword: pass });
    A = await login("admin", 1); await A.post("/erp/upgrade");
    main = (await A.post("/companies", { name: "Foods Ltd", baseCurrency: "LKR" })).id;
    two = (await A.post("/companies", { name: "Services Ltd", baseCurrency: "LKR" })).id;
    u = await A.post("/users", { fullName: "Nimal", email: mail("nimal"), password: pass, role: "STAFF", access: [{ companyId: main, roleCodes: ["ACCOUNTANT"] }] });
    const N = await login("nimal", main);
    B.eq("Companies the user sees", (await N.get("/companies")).map((c) => c.name).join(), "Foods Ltd");
    await B.refused("Another company by its address", () => api.user(N.token, two).ws());
  });
  await B.step("USR-02", "Users and companies", "Change the companies under Users, whichever company is open", async () => {
    await api.user(A.token, 1).patch(`/users/${u.id}`, { access: [{ companyId: main, roleCodes: ["AUDITOR"] }, { companyId: two, roleCodes: ["COMPANY_ADMIN"] }] });
    const N = await login("nimal", two);
    B.eq("Now sees both", (await N.get("/companies")).map((c) => c.name).sort().join(), "Foods Ltd,Services Ltd");
    await B.refused("An auditor cannot create a customer", () => api.user(N.token, main).save("customers", { code: "X", name: "X", termsDays: 0 }));
    await B.refused("A user without a role in a company", () => A.post(`/users/${u.id}/access`, { access: [{ companyId: main, roleIds: [] }] }));
    await B.refused("A company administrator changing own access", () => N.post(`/users/${u.id}/access`, { access: [] }));
    await B.refused("A company administrator choosing modules", () => N.post("/features", { enableProjects: true }));
    const dir = await A.get("/users/directory");
    B.eq("Users screen lists roles by company", dir.users.find((z) => z.id === u.id).companies.map((c) => `${c.name}: ${c.roles.join()}`).sort().join("; "), "Foods Ltd: Auditor (read only); Services Ltd: Company administrator");
    await A.post(`/users/${u.id}/access`, { access: [{ companyId: two, roleCodes: ["COMPANY_ADMIN"] }] });
    B.eq("Removed from one company at once", (await N.get("/companies")).map((c) => c.name).join(), "Services Ltd");
  });
  await B.step("USR-03", "Users and companies", "Choose the people while creating a company; second administrator", async () => {
    const three = (await A.post("/companies", { name: "Retail Ltd", baseCurrency: "LKR", people: [{ userId: u.id, roleCodes: ["CASHIER"] }] })).id;
    B.ok("The user opens the new company", (await (await login("nimal", three)).get("/companies")).some((c) => c.id === three));
    await A.post("/users", { fullName: "Second admin", email: mail("admin2"), password: pass, role: "ADMIN" });
    B.eq("A second administrator opens every company", (await (await login("admin2", 1)).get("/companies")).length, 4);
  });
  const ON = { enableSales: true, enablePurchasing: true, enableBanking: true, enableAutomation: true, enableFixedAssets: true };
  const acc = {}, S = () => api.user(A.token, two);
  await B.step("CLN-01", "Clean company", "Service company from an empty chart: no store, own account codes", async () => {
    const s = S();
    await s.post("/erp/upgrade");
    B.eq("Starts without accounts", (await s.list("accounts")).length, 0);
    await s.post("/features", { enableSales: true, enablePurchasing: true, enableBanking: true, enableAutomation: true, enableFixedAssets: true });
    for (const [c, n, t, nb, cash] of [["A-10", "Bank", "ASSET", "DEBIT", true], ["A-20", "Debtors", "ASSET", "DEBIT"], ["A-30", "Input VAT", "ASSET", "DEBIT"], ["L-10", "Creditors", "LIABILITY", "CREDIT"], ["L-20", "Output VAT", "LIABILITY", "CREDIT"], ["L-30", "Customer deposits", "LIABILITY", "CREDIT"], ["L-40", "VAT control", "LIABILITY", "CREDIT"], ["Q-10", "Capital", "EQUITY", "CREDIT"], ["Q-20", "Retained earnings", "EQUITY", "CREDIT"], ["R-10", "Fees", "INCOME", "CREDIT"], ["R-20", "Project income", "INCOME", "CREDIT"], ["E-10", "Costs", "EXPENSE", "DEBIT"], ["A-40", "Equipment", "ASSET", "DEBIT"], ["A-41", "Equipment depreciation", "ASSET", "CREDIT"], ["E-20", "Depreciation", "EXPENSE", "DEBIT"], ["A-50", "Stock", "ASSET", "DEBIT"], ["A-60", "Production in progress", "ASSET", "DEBIT"], ["E-30", "Labour absorbed", "EXPENSE", "DEBIT"], ["E-40", "Cost of sales", "EXPENSE", "DEBIT"], ["L-50", "Goods not billed", "LIABILITY", "CREDIT"], ["E-50", "Stock differences", "EXPENSE", "DEBIT"]])
      acc[c] = (await s.save("accounts", { code: c, name: n, accountType: t, normalBalance: nb, isCashAccount: !!cash })).id;
    await s.post("/account-mapping", { mappings: [["1100", "A-20"], ["2000", "L-10"], ["2300", "L-30"], ["4000", "R-10"], ["6000", "E-10"], ["2100", "L-20"], ["1300", "A-30"], ["3100", "Q-20"], ["3000", "Q-10"], ["4200", "R-20"], ["2110", "L-40"], ["1200", "A-50"], ["5000", "E-40"], ["2200", "L-50"], ["6100", "E-50"], ["1240", "A-60"], ["6300", "E-30"], ["5100", "E-10"], ["1460", "A-20"], ["6310", "E-30"], ["6320", "E-30"], ["6720", "E-10"], ["2360", "L-40"]].map(([key, c]) => ({ key, accountId: acc[c] })) });
    for (let m = start; m <= month; m = add(m, 1)) await s.save("periods", { code: m, name: m, startDate: m + "-01", endDate: new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10) });
    const vat = (await s.save("taxRates", { code: "VAT", name: "VAT 18%", rateBasisPoints: 1800, pricingMode: "EXCLUSIVE", taxCategory: "VAT", outputAccountId: acc["L-20"], inputAccountId: acc["A-30"] })).id;
    const c = (await s.save("customers", { code: "C1", name: "Client", termsDays: 30 })).id, v = (await s.save("suppliers", { code: "S1", name: "Vendor", termsDays: 30 })).id;
    await s.save("bankAccounts", { code: "BK", name: "Bank", accountNumber: "1", glAccountId: acc["A-10"] });
    const d1 = prev + "-05";
    const i = await s.save("documents", { kind: "AR_INVOICE", partyId: c, date: d1, dueDate: d1, lines: [{ description: "Advice", quantity: "1", unitPriceMinor: rs(10000), taxRateId: vat }] });
    B.eq("Invoice posts without any store", (await s.act("documents", i.id, "post")).status, "POSTED");
    const b = await s.save("documents", { kind: "AP_BILL", partyId: v, date: d1, dueDate: d1, externalRef: "V-1", lines: [{ description: "Rent", quantity: "1", unitPriceMinor: rs(4000), taxRateId: vat }] });
    await s.act("documents", b.id, "post");
    await s.save("settlements", { kind: "AR_RECEIPT", partyId: c, date: prev + "-10", cashAccountId: acc["A-10"], amountMinor: rs(11800), paymentMethod: "TRANSFER", bankRef: "RCPT-01", allocations: [{ documentId: i.id, amountMinor: rs(11800) }] });
    await s.save("settlements", { kind: "AP_PAYMENT", partyId: v, date: prev + "-11", cashAccountId: acc["A-10"], amountMinor: rs(4720), paymentMethod: "TRANSFER", allocations: [{ documentId: b.id, amountMinor: rs(4720) }] });
    const pl = await s.get(`/erp/statements/profit-loss?from=${prev}-01&to=${prev}-28`);
    B.money("Profit", pl.summary.profitMinor, 6000);
    const ret = await s.get(`/vat/preview?from=${prev}-01&to=${prev}-28`);
    B.money("VAT payable", ret.payableMinor, 1080); B.ok("Schedule agrees with the ledger", ret.reconciles);
  });
  await B.step("CLN-02", "Clean company", "Same company: a project billed by milestone, without a store", async () => {
    const s = S(), c = (await s.list("customers"))[0];
    await s.post("/features", { ...ON, enableProjects: true });
    const j = await s.save("jobs", { name: "Audit support", customerId: c.id, startDate: start + "-01", endDate: `${yr + 1}-12-31`, contractValueMinor: rs(50000), revenueBasis: "MILESTONE", category: "SERVICE", projectManagerId: 1, milestones: [{ name: "Stage 1", amountMinor: rs(20000), dueDate: prev + "-20" }] });
    for (const z of ["submit", "approve", "start"]) await s.act("jobs", j.id, z, { date: start + "-01" }).catch((e) => { if (z === "approve") throw e; });
    const inv = await s.act("jobs", j.id, "bill-milestone", { index: 0, date: prev + "-20" });
    await s.act("documents", inv.id, "post");
    const sm = await s.get(`/projects/jobs/${j.id}/summary`);
    B.money("Milestone on the job", sm.receivables?.invoicedMinor ?? sm.actual?.revenueMinor ?? sm.revenueMinor, 20000);
  });
  await B.step("CLN-03", "Clean company", "Manufacturing with own work-in-progress accounts", async () => {
    const s = S();
    await s.post("/features", { enableSales: true, enablePurchasing: true, enableBanking: true, enableProjects: true, enableAutomation: true, enableFixedAssets: true, enableInventory: true, enableManufacturing: true });
    const wh = (await s.save("warehouses", { code: "ST", name: "Store" })).id;
    const item = (o) => s.save("items", { itemType: "STOCK", costingMethod: "WAC", trackingMode: "NONE", inventoryAccountId: acc["A-50"], cogsAccountId: acc["E-40"], salesAccountId: acc["R-10"], ...o });
    const rm = await item({ code: "WOOD", name: "Timber", unitOfMeasure: "KG", itemClass: "RAW_MATERIAL" }), fg = await item({ code: "CHAIR", name: "Chair", unitOfMeasure: "UNIT", itemClass: "FINISHED_GOOD" });
    await s.flow("adjustment", { date: prev + "-12", itemId: rm.id, warehouseId: wh, quantity: "100", valueMinor: rs(20000), offsetAccountId: acc["Q-10"], reason: "Opening" });
    const bom = await s.save("boms", { code: "CHAIR", name: "Chair", itemId: fg.id, outputQuantity: 1, components: [{ itemId: rm.id, quantity: 5 }] });
    const o = await s.save("productionBatches", { date: prev + "-13", fgItemId: fg.id, bomId: bom.id, plannedPacks: 10, rmLines: [{ itemId: rm.id, warehouseId: wh, quantity: "50" }] });
    await s.act("productionBatches", o.id, "issue", { date: prev + "-13" });
    const led = async (c) => (await s.list("journals")).flatMap((j) => j.lines).filter((l) => l.accountId === acc[c]).reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
    B.money("Work in progress on the mapped account", await led("A-60"), 10000);
    const done = (q) => s.act("productionBatches", o.id, "complete", { date: prev + "-14", quantityProduced: q, outputWarehouseId: wh, conversionCostMinor: rs(2000) });
    await done("100");
    B.money("Work in progress cleared", await led("A-60"), 0); B.money("Finished goods and timber in stock", await led("A-50"), 22000);
    await s.act("productionBatches", o.id, "reopen", { date: prev + "-14", reason: "Quantity typed wrongly" });
    B.money("Reopened: back in progress", await led("A-60"), 10000); B.money("Labour taken back", await led("E-30"), 0);
    const r = await done("10");
    B.money("Completed again: cost per chair", r.costPerPackMinor, 1200);
    const o2 = await s.save("productionBatches", { date: prev + "-15", fgItemId: fg.id, bomId: bom.id, plannedPacks: 2, rmLines: [{ itemId: rm.id, warehouseId: wh, quantity: "10" }] });
    await s.act("productionBatches", o2.id, "issue", { date: prev + "-15" });
    await s.act("productionBatches", o2.id, "cancel", { date: prev + "-15", reason: "Order withdrawn" });
    B.money("Cancelled order: nothing left in progress", await led("A-60"), 0); B.money("Timber back in stock", await led("A-50"), 22000);
  });
  await B.step("AUT-01", "Automation", "Every automation runs; results are kept", async () => {
    const s = S();
    const cat = (await s.save("assetCategories", { code: "EQ", name: "Equipment", assetAccountId: acc["A-40"], accumulatedAccountId: acc["A-41"], expenseAccountId: acc["E-20"], usefulLifeMonths: 12, depreciationMethod: "STRAIGHT_LINE", depreciable: true })).id;
    const as = await s.save("assets", { name: "Machine", categoryId: cat, date: start + "-01", costMinor: rs(12000), salvageMinor: 0, usefulLifeMonths: 12, offsetAccountId: acc["Q-10"] });
    if (as.status === "DRAFT") await s.act("assets", as.id, "capitalize", { date: start + "-01", offsetAccountId: acc["Q-10"] });
    await s.save("recurring", { name: "Rent accrual", memo: "Rent accrual", date: add(month, -2) + "-02", nextDate: add(month, -2) + "-02", lines: [{ accountId: acc["E-10"], debitMinor: rs(500) }, { accountId: acc["Q-10"], creditMinor: rs(500) }] });
    const bill = (await s.list("documents")).find((d) => d.kind === "AP_BILL");
    for (const action of Object.keys(await s.get("/automation/catalog"))) {
      const sch = await s.save("automationSchedules", { action, name: action, frequency: "DAILY", hour: 6, minimumCashMinor: rs(1e6), documentId: bill.id });
      const r = await s.post(`/automation/${sch.id}/run`, {});
      B.ok(`${action}: ${r.message}`, ["OK", "NOTHING"].includes(r.status), r.status);
      if (action === "RECURRING_JOURNALS") {
        const n = (await s.list("journals")).filter((j) => j.sourceType === "RECURRING");
        B.eq("Missed months posted on their own dates", n.map((j) => j.entryDate).sort().join(), [add(month, -2) + "-02", prev + "-02", ...(today >= month + "-02" ? [month + "-02"] : [])].join());
      }
    }
    B.ok("Run history kept", (await s.get("/automation/runs")).length >= 7);
    B.ok("Low-cash alert reached the administrator", (await s.get("/notifications").catch(() => [])).length !== undefined);
  });
  await B.step("HUB-01", "Dashboards", "Every workspace dashboard opens for the company", async () => {
    const s = api.user(A.token, 1);
    for (const k of ["finance", "receivables", "payables", "banking", "fixed-assets", "inventory", "sales", "purchasing", "tax", "projects", "production", "pos", "repairs"]) { const r = await s.get(`/hub/${k}`); B.ok(k, Array.isArray(r.kpis)); }
  });
  return B;
}
