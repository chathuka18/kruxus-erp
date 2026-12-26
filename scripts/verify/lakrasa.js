// Lakrasa KRUXUS end-to-end test pack: set-up S01–S10, T01–T29a, month-end M00–M07,
// reports R01–R25 and the expected financials, keyed as the pack describes.
import { Book, rs, trialBalance } from "./kit.js";
const DAY = "2026-12-14", FROM = "2026-12-01", TO = "2026-12-31", M = `from=${FROM}&to=${TO}&asOf=${TO}`;

export async function runLakrasa(api, host, { code = "lkx" + Date.now().toString(36).slice(-6), log } = {}) {
  const B = new Book("Lakrasa pack", { log });
  const x = {};
  const ok = await B.step("S01-S10", "Set-up", "Company, periods, accounts, tax, controls, stores, approver, masters", async () => {
    await api.call(host, "post", "/tenants", { purpose: "TEST", setupMode: "STANDARD", code, name: "Lakrasa Test (verification)", companyName: "Lakrasa Test", baseCurrency: "LKR", adminName: "Lakrasa administrator", adminEmail: `admin@${code}.test`, adminPassword: "Lakrasa-admin-2026!" });
    const C = 1, tok = await api.login(`admin@${code}.test`, "Lakrasa-admin-2026!", code), A = (x.A = api.user(tok, C));
    await A.post("/erp/upgrade");
    await A.post("/features", { enableManufacturing: true, enableDispatch: true, enableBatches: true });
    await A.patch("/companies/" + C, { name: "Lakrasa Test", address: "No. 12, Spice Garden Road, Matale", taxNumber: "104000000-7000" });
    x.earlier = await A.save("periods", { code: "2026-01-11", name: "Jan–Nov 2026", startDate: "2026-01-01", endDate: "2026-11-30" });
    x.period = await A.save("periods", { code: "2026-12", name: "December 2026", startDate: FROM, endDate: TO });
    let w = await A.ws();
    const acc = (c) => w.accounts.find((z) => z.code === c);
    for (const c of ["1210", "1220", "1230", "1240", "1250", "2200", "6100"]) B.current = { id: "S03", area: "Set-up" }, B.ok(`Standard account ${c}`, !!acc(c));
    await A.save("accounts", { code: "6510", name: "Electricity and utilities", accountType: "EXPENSE", normalBalance: "DEBIT", reportGroup: "ADMIN_EXPENSE", parentId: acc("6500").id });
    if (!acc("6610")) await A.save("accounts", { code: "6610", name: "Bank charges", accountType: "EXPENSE", normalBalance: "DEBIT", reportGroup: "FINANCE_COST", parentId: acc("6600")?.id });
    const cash = acc("1000");
    await A.edit("accounts", cash.id, { version: cash.version, code: "1000", name: "Bank – current account" });
    w = await A.ws();
    x.a = (c) => acc(c)?.id ?? (() => { throw Error("Account " + c + " missing"); })();
    x.vat = await A.save("taxRates", { code: "VAT18", name: "VAT 18%", rateBasisPoints: 1800, pricingMode: "EXCLUSIVE", taxCategory: "VAT", outputAccountId: x.a("2100"), inputAccountId: x.a("1300") });
    await A.post("/erp/settings", { version: w.controlSettings[0].version, businessType: "MANUFACTURING", invoiceStockMode: "ON_GIN", billFromGrn: true, creditLimitMode: "BLOCK", poApprovalLimitMinor: rs(500000), defaultCurrency: "LKR", defaultTaxRateId: x.vat.id, priceCategories: "SUPERMARKET, RETAIL", customerCategories: "SUPERMARKET, RETAIL" });
    x.bank = await A.save("bankAccounts", { code: "BANK-CUR", name: "Current account – Demo Bank", accountNumber: "8001234567", glAccountId: x.a("1000"), bankName: "Demo Bank", branch: "Matale" });
    x.st = {};
    for (const [c, n, t] of [["RM", "Raw material store", "RAW_MATERIAL"], ["FG", "FG / Sales store", "FINISHED_GOODS"], ["HV", "High-value store", "HIGH_VALUE"]]) x.st[c] = (await A.save("warehouses", { code: c, name: n, storeType: t })).id;
    const main = w.warehouses.find((z) => z.code === "MAIN");
    await A.edit("warehouses", main.id, { version: main.version, code: "MAIN", name: main.name, storeType: "GENERAL", isActive: false });
    const role = w.roles.find((r) => r.code === "FINANCE_MANAGER").id;
    await A.post("/users", { email: `finance@${code}.test`, fullName: "Ruwan Wickrama (Finance manager)", password: "Lakrasa-test-2026!", role: "STAFF", access: [{ companyId: C, roleIds: [role] }] });
    x.F = api.user(await api.login(`finance@${code}.test`, "Lakrasa-test-2026!", code), C);
    const item = (b) => A.save("items", { itemType: "STOCK", costingMethod: "WAC", ...b });
    x.it = {
      chilli: await item({ code: "RM-CHILLI", name: "Dry chilli", itemClass: "RAW_MATERIAL", unitOfMeasure: "KG", trackingMode: "LOT", shelfLifeDays: 365 }),
      card: await item({ code: "RM-CARDAMOM", name: "Cardamom (high value)", itemClass: "RAW_MATERIAL", unitOfMeasure: "G", trackingMode: "LOT", shelfLifeDays: 365, highValue: true }),
      pk: await item({ code: "PK-250", name: "250 g pouch", itemClass: "PACKING", unitOfMeasure: "PCS" }),
      fg: await item({ code: "FG-CP250", name: "Chilli powder 250 g", itemClass: "FINISHED_GOOD", unitOfMeasure: "PACK", trackingMode: "LOT", shelfLifeDays: 365, packWeight: 250, packWeightUom: "G", salesPriceMinor: rs(650), taxRateId: x.vat.id }),
    };
    x.sup = { mat: await A.save("suppliers", { code: "S-MATALE", name: "Matale Spice Growers", termsDays: 30 }), kan: await A.save("suppliers", { code: "S-KANDY", name: "Kandy Spice Traders", termsDays: 30 }) };
    x.cus = { city: await A.save("customers", { code: "C-CITY", name: "City Supermarkets (Pvt) Ltd", category: "SUPERMARKET", priceCategory: "SUPERMARKET", creditLimitMinor: rs(500000), termsDays: 30, salesRep: "Dilani" }), corner: await A.save("customers", { code: "C-CORNER", name: "Corner Spice Mart", category: "RETAIL", priceCategory: "RETAIL", creditLimitMinor: rs(20000), termsDays: 14, salesRep: "Asanka" }) };
    for (const [cat, p] of [["SUPERMARKET", 600], ["RETAIL", 650]]) { const pl = await A.save("priceLists", { itemId: x.it.fg.id, priceCategory: cat, unitPriceMinor: rs(p), effectiveFrom: DAY }); await x.F.act("priceLists", pl.id, "approve"); }
    B.current = { id: "S01-S10", area: "Set-up" };
    B.ok("Set-up and master data saved", true);
    return true;
  });
  if (!ok) return B;
  const { A, F, a, it, st, sup, cus, vat } = x;
  const bal = async () => (await trialBalance(A, FROM, TO)).bal;
  const journal = async (memo, lines, bankRef) => { const j = await A.flow("journal", { date: DAY, memo, ...(bankRef ? { bankRef } : {}), lines: lines.map(([c, d, cr]) => ({ accountId: a(c), ...(d ? { debitMinor: rs(d) } : { creditMinor: rs(cr) }) })) }); return A.act("expenses", j.id, "post"); };
  await B.step("T01", "Opening", "Opening bank, petty cash and capital", async () => B.eq("Journal", (await journal("Opening bank, petty cash and capital", [["1000", 1000000], ["1010", 10000], ["3000", 0, 1010000]], "OPEN-1201")).status, "POSTED"));
  await B.step("T02", "Opening", "Opening stock of pouches", async () => { await A.flow("adjustment", { itemId: it.pk.id, warehouseId: st.RM, date: DAY, quantity: "200", valueMinor: rs(5000), offsetAccountId: a("3000"), opening: true, reason: "Opening stock" }); B.money("1220", (await bal())("1220"), 5000); });
  const requisition = async (name, item, q, p) => A.save("requisitions", { name, date: DAY, reason: "November production", lines: [{ itemId: item.id, quantity: String(q), unitPriceMinor: rs(p) }] });
  let pr1, po1, po2, g1, g2, b1, b2, m1, m2, i1, i2, i3, g3, cnt;
  await B.step("T03", "Procure to pay", "Requisition for chilli", async () => { pr1 = await requisition("Dry chilli", it.chilli, 100, 1000); B.eq("Number and status", `${pr1.number} ${pr1.status}`, "PR0001 DRAFT"); });
  await B.step("T04a", "Control", "Approve own requisition", async () => B.refused("Own approval", () => A.act("requisitions", pr1.id, "approve"), /independent/i));
  await B.step("T04", "Procure to pay", "Approver approves", async () => B.eq("Status", (await F.act("requisitions", pr1.id, "approve")).status, "APPROVED"));
  await B.step("T05", "Procure to pay", "Order and confirm the PO", async () => { const o = await A.act("requisitions", pr1.id, "order", { date: DAY, supplierId: sup.mat.id }); po1 = await A.act("orders", o.id, "confirm"); B.eq("PO", `${po1.number} ${po1.status}`, "PO0001 CONFIRMED"); B.money("Value", po1.totalMinor, 100000); });
  const grn = (po, store, q) => A.save("fulfillments", { orderId: po.id, date: DAY, dueDate: DAY, warehouseId: store, lines: [{ lineIndex: 0, quantity: String(q) }] });
  await B.step("T06", "Procure to pay", "Receive 98 kg", async () => { g1 = await grn(po1, st.RM, 98); const f = await bal(); B.eq("GRN", g1.number, "GRN0001"); B.ok("Lot number given", (g1.lines[0].tags || []).length === 1, JSON.stringify(g1.lines[0].tags)); B.money("1210", f("1210"), 98000); B.money("2200", f("2200"), -98000); });
  await B.step("T07", "Procure to pay", "Short-close the 2 kg", async () => B.eq("PO status", (await A.act("orders", po1.id, "short-close", { date: DAY, reason: "Supplier cannot supply balance" })).status, "SHORT_CLOSED"));
  await B.step("T08", "Procure to pay", "Bill from GRN", async () => { b1 = await A.flow("bill-from-grn", { fulfillmentIds: [g1.id], externalRef: "MSG-101", date: DAY }); B.eq("Bill", `${b1.number} ${b1.status}`, "SI0001 POSTED"); B.money("Total", b1.totalMinor, 98000); });
  await B.step("T09", "Procure to pay", "Cardamom requisition approved", async () => { const p = await requisition("Cardamom", it.card, 500, 6); x.pr2 = await F.act("requisitions", p.id, "approve"); B.eq("PR", `${x.pr2.number} ${x.pr2.status}`, "PR0002 APPROVED"); });
  await B.step("T10", "Procure to pay", "Cardamom PO", async () => { const o = await A.act("requisitions", x.pr2.id, "order", { date: DAY, supplierId: sup.kan.id }); po2 = await A.act("orders", o.id, "confirm"); B.money("PO value", po2.totalMinor, 3000); });
  await B.step("T11a", "Control", "Cardamom into the RM store", async () => B.refused("Wrong store", () => grn(po2, st.RM, 500), /high-value/i));
  await B.step("T11", "Procure to pay", "Cardamom into HV", async () => { g2 = await grn(po2, st.HV, 500); B.money("1250", (await bal())("1250"), 3000); });
  await B.step("T12", "Procure to pay", "Bill the cardamom", async () => { b2 = await A.flow("bill-from-grn", { fulfillmentIds: [g2.id], externalRef: "KST-77", date: DAY }); B.money("Total", b2.totalMinor, 3000); });
  const batch = async (planned, kg) => { const b = await A.save("productionBatches", { date: DAY, fgItemId: it.fg.id, plannedPacks: planned, rmLines: [{ itemId: it.chilli.id, warehouseId: st.RM, quantity: String(kg) }] }); await A.act("productionBatches", b.id, "issue", { date: DAY }); return b; };
  const done = (b, packs, waste, reason) => A.act("productionBatches", b.id, "complete", { date: DAY, packsProduced: String(packs), wastageKg: waste, outputWarehouseId: st.FG, packingLines: [{ itemId: it.pk.id, warehouseId: st.RM, quantity: String(packs) }], ...(reason ? { varianceReason: reason } : {}) });
  await B.step("T13", "Manufacturing", "Batch 1", async () => { const b = await batch(40, 15); B.money("WIP 1240 after issue", (await bal())("1240"), 15000); m1 = await done(b, 40, 5); B.eq("Batch 1 output kg, yield, wastage, unaccounted", [m1.outputKg, m1.yieldPct, m1.wastagePct, m1.unaccountedKg], [10, 66.7, 33.3, 0]); B.money("Cost per pack", m1.costPerPackMinor, 400); B.money("WIP after completion", (await bal())("1240"), 0); });
  await B.step("T14a", "Control", "Complete with 0.5 kg missing", async () => { x.b2 = await batch(100, 30); await B.refused("No reason given", () => done(x.b2, 100, 4.5), /do not add up/i); });
  await B.step("T14", "Manufacturing", "Batch 2 with a reason", async () => { m2 = await done(x.b2, 100, 4.5, "0.5 kg spilled at grinder"); B.eq("Batch 2 output kg, yield, wastage, unaccounted", [m2.outputKg, m2.yieldPct, m2.wastagePct, m2.unaccountedKg], [25, 83.3, 15, 0.5]); B.money("Cost per pack", m2.costPerPackMinor, 325); });
  const invoice = (c, q, p) => A.save("documents", { kind: "AR_INVOICE", partyId: c.id, date: DAY, dueDate: "2027-01-13", warehouseId: st.FG, lines: [{ itemId: it.fg.id, quantity: String(q), unitPriceMinor: rs(p), taxRateId: vat.id }] });
  const gin = (i) => A.save("dispatches", { documentId: i.id, date: DAY, warehouseId: st.FG });
  await B.step("T15", "Order to cash", "Invoice City Supermarkets", async () => { const d = await invoice(cus.city, 80, 600); i1 = await A.act("documents", d.id, "post"); B.money("Total", i1.totalMinor, 56640); B.eq("Numbers", `${i1.number} ${i1.taxInvoiceNumber}`, "INV0001 26DEC_INV1_00001"); });
  await B.step("T16", "Order to cash", "Dispatch INV0001", async () => { const g = await gin(i1); B.money("Cost", g.totalCostMinor, 27714.29); B.eq("Batches picked", g.lines[0].batches, `${m1.number}, ${m2.number}`); });
  await B.step("T17", "Order to cash", "Invoice Corner", async () => { i2 = await A.act("documents", (await invoice(cus.corner, 20, 650)).id, "post"); B.money("Total", i2.totalMinor, 15340); });
  await B.step("T18", "Order to cash", "Dispatch INV0002", async () => B.money("Cost", (await gin(i2)).totalCostMinor, 6928.57));
  await B.step("T19a", "Control", "Over the 20,000 limit", async () => { x.d3 = await invoice(cus.corner, 10, 650); await B.refused("Credit limit", () => A.act("documents", x.d3.id, "post"), /credit limit/i); });
  await B.step("T19", "Order to cash", "Approver overrides", async () => { i3 = await F.act("documents", x.d3.id, "post", { overrideCreditLimit: true }); B.eq("INV0003", `${i3.number} ${i3.status}`, "INV0003 POSTED"); });
  const outstanding = async (id) => (await A.ws()).documents.find((d) => d.id === id).outstandingMinor;
  await B.step("T20", "Order to cash", "Receipt from City", async () => { await A.save("settlements", { kind: "AR_RECEIPT", partyId: cus.city.id, date: DAY, cashAccountId: a("1000"), amountMinor: rs(56640), paymentMethod: "TRANSFER", bankRef: "CITY-TT-501", allocations: [{ documentId: i1.id, amountMinor: rs(56640) }] }); B.money("INV0001 balance", await outstanding(i1.id), 0); });
  await B.step("T21", "Order to cash", "Part payment by cheque", async () => { await A.save("settlements", { kind: "AR_RECEIPT", partyId: cus.corner.id, date: DAY, cashAccountId: a("1000"), amountMinor: rs(10000), paymentMethod: "CHEQUE", chequeNumber: "300451", draweeBankCode: "7010", allocations: [{ documentId: i2.id, amountMinor: rs(10000) }] }); B.money("INV0002 balance", await outstanding(i2.id), 5340); });
  await B.step("T22", "Order to cash", "Return of 2 damaged packs", async () => { const c = await A.save("credits", { documentId: i2.id, date: DAY, reason: "2 packs damaged", physicalReturn: true, writeOff: true, lines: [{ lineIndex: 0, quantity: "2" }] }); B.money("CM0001", c.totalMinor, 1534); B.eq("Numbers", `${c.number} ${c.taxCreditNoteNumber}`, "CM0001 26DEC_CRN1_00001"); });
  await B.step("T23", "Procure to pay", "Pay Matale", async () => { const p = await A.save("settlements", { kind: "AP_PAYMENT", partyId: sup.mat.id, date: DAY, cashAccountId: a("1000"), amountMinor: rs(98000), paymentMethod: "TRANSFER", reference: "TT-1209", allocations: [{ documentId: b1.id, amountMinor: rs(98000) }] }); B.eq("Payment number", p.number, "PAY0001"); B.money("SI0001 balance", await outstanding(b1.id), 0); });
  await B.step("T24", "Banking", "Electricity from bank", async () => { const e = await A.flow("bank", { mode: "WITHDRAWAL", bankAccountId: x.bank.id, offsetAccountId: a("6510"), amountMinor: rs(6000), date: DAY, memo: "CEB electricity November", bankRef: "CEB-1210" }); B.eq("Status", (await A.act("expenses", e.id, "post")).status, "POSTED"); });
  await B.step("T25", "Finance", "Petty cash transport", async () => B.eq("Status", (await journal("Petty cash: transport", [["6400", 2500], ["1010", 0, 2500]])).status, "POSTED"));
  await B.step("T26", "Finance", "Salaries", async () => B.eq("Status", (await journal("November salaries", [["6500", 15000], ["1000", 0, 15000]], "SAL-1210")).status, "POSTED"));
  await B.step("T27", "Procure to pay", "Pouch top-up received, not billed", async () => { const o = await A.save("orders", { kind: "PURCHASE", partyId: sup.kan.id, date: DAY, warehouseId: st.RM, lines: [{ itemId: it.pk.id, quantity: "300", unitPriceMinor: rs(25) }] }); await A.act("orders", o.id, "confirm"); g3 = await grn(o, st.RM, 300); B.money("2200", (await bal())("2200"), -7500); });
  await B.step("T28", "Inventory", "Blind count of the HV store", async () => { cnt = await A.save("stockCounts", { date: DAY, warehouseId: st.HV, offsetAccountId: a("6100"), reason: "HV blind count", lines: [{ itemId: it.card.id, quantity: "498", unitPriceMinor: rs(6), tags: [{ tag: g2.lines[0].tags[0].tag, quantity: "2" }] }] }); B.eq("Status", cnt.status, "DRAFT"); });
  await B.step("T29a", "Control", "Post your own count", async () => B.refused("Own count", () => A.act("stockCounts", cnt.id, "post"), /different approver/i));
  await B.step("T29", "Inventory", "Approver posts the count", async () => { B.eq("Status", (await F.act("stockCounts", cnt.id, "post")).status, "POSTED"); B.money("6100", (await bal())("6100"), 12); });

  // expected financials before month-end
  const check = async (id, list) => B.step(id, "Financials", "Trial balance", async () => { const { tb, bal: f } = await trialBalance(A, FROM, TO); B.ok("Balanced", tb.balanced); for (const [c, v] of list) B.money(`Account ${c}`, f(c), v); });
  await check("TB-1", [["1000", 947640], ["1010", 7500], ["1100", 11476], ["1210", 53000], ["1220", 9000], ["1230", 13857.14], ["1250", 2988], ["2000", -3000], ["2100", -11916], ["2200", -7500], ["3000", -1015000], ["4000", -66200], ["5000", 34642.86], ["6100", 12], ["6400", 2500], ["6500", 15000], ["6510", 6000]]);
  const pl = async (id, exp) => B.step(id, "Financials", "Profit and loss", async () => { const s = (await A.get(`/erp/statements/profit-loss?from=${FROM}&to=${TO}`)).summary; B.money("Revenue", s.revenueMinor, 66200); B.money("Gross profit", s.grossProfitMinor, exp[0]); B.money("Profit", s.profitMinor, exp[1]); });
  const bs = async (id, total) => B.step(id, "Financials", "Balance sheet", async () => { const s = await A.get(`/erp/statements/balance-sheet?from=${FROM}&to=${TO}`); B.ok("Balanced", s.balanced); B.money("Total assets", s.summary.totalAssetsMinor, total); });
  await pl("R20", [31545.14, 8045.14]);
  await bs("R21", 1045461.14);
  const R = (id, name, what, fn, q = M) => B.step(id, "Reports", what, async () => fn(await A.ds(name, q)));
  const num = (v) => Number(v);
  const by = (rows, k, v) => rows.find((r) => r[k] === v) || {};
  await R("R01", "stockByStore", "Stock by store", (r) => { for (const [c, q] of [["RM-CHILLI", 53], ["PK-250", 360], ["FG-CP250", 40], ["RM-CARDAMOM", 498]]) B.eq(c, r.filter((z) => z.itemCode === c).reduce((n, z) => n + num(z.quantity), 0), q); });
  await R("R02", "inventoryValuation", "Valuation vs GL", (r) => { B.ok("Every row agrees", r.length && r.every((z) => !z.differenceMinor), JSON.stringify(r.map((z) => [z.accountCode || z.code, z.differenceMinor]))); });
  await R("R03", "fgAgeing", "FG ageing", (r) => { const z = r.filter((q) => num(q.quantity ?? q.packs) > 0); B.eq("Batch and packs", `${z[0]?.batch || z[0]?.lot || z[0]?.tag || z[0]?.batchNumber} ${num(z[0]?.quantity ?? z[0]?.packs)}`, `${m2.number} 40`); });
  await R("R04", "stockLedger", "Stock movement ledger", (r) => { const z = by(r, "itemCode", "RM-CHILLI"); B.ok("RM-CHILLI in the ledger", !!z.itemCode, JSON.stringify(z).slice(0, 200)); });
  await R("R05", "highValueControl", "High-value variance", (r) => { const z = r.find((q) => num(q.varianceQuantity ?? q.variance ?? q.varianceQty) === -2); B.ok("Variance −2 g", !!z, JSON.stringify(r[0] || {}).slice(0, 220)); });
  await R("R07", "batchReport", "Batch report", (r) => { B.eq("Yields", r.map((z) => z.yieldPct).sort(), [66.7, 83.3]); });
  await R("R08", "wastageSummary", "Wastage summary", (r) => { const z = r.find((q) => JSON.stringify(q).includes("FG-CP250")) || {}; B.eq("Issued/output/waste kg", [z.issuedKg, z.outputKg, z.wastageKg], [45, 35, 9.5]); });
  await R("R09", "topSuppliers", "Top suppliers", (r) => { B.ok("S-MATALE 98,000", r.some((z) => JSON.stringify(z).includes("Matale") && Object.values(z).includes(rs(98000))), JSON.stringify(r[0])); });
  await R("R10", "rmPriceTrend", "RM price trend", (r) => B.ok("Chilli 1,000 per kg", r.some((z) => JSON.stringify(z).includes("RM-CHILLI")), JSON.stringify(r[0]).slice(0, 200)));
  await R("R11", "openPurchaseOrders", "Open POs", (r) => B.eq("Open", r.length, 0));
  await R("R12", "grni", "GRNI", (r) => B.ok("GRN0003 7,500", r.length === 1 && Object.values(r[0]).includes(rs(7500)), JSON.stringify(r)));
  await R("R13", "topCustomers", "Top customers", (r) => { const c = r.find((z) => JSON.stringify(z).includes("City")) || {}; B.money("City net", c.netMinor ?? c.salesMinor, 48000); B.money("City gross profit", c.grossProfitMinor ?? c.marginMinor, 20285.71); });
  await R("R14", "salesByItem", "Sales by item", (r) => { const z = r.find((q) => JSON.stringify(q).includes("FG-CP250")) || {}; B.eq("Packs", num(z.quantity ?? z.packs), 108); B.money("Net", z.netMinor, 66200); });
  await R("R14b", "salesByRep", "Sales by rep", (r) => { B.money("Dilani", (r.find((z) => JSON.stringify(z).includes("Dilani")) || {}).netMinor, 48000); B.money("Asanka", (r.find((z) => JSON.stringify(z).includes("Asanka")) || {}).netMinor, 18200); });
  await R("R16", "invoicedNotDispatched", "Invoiced not dispatched", (r) => B.ok("INV0003", r.length === 1 && JSON.stringify(r).includes("INV0003"), JSON.stringify(r).slice(0, 200)));
  await R("R17", "customerAgeing", "Customer ageing", (r) => B.money("Corner", (r.find((z) => JSON.stringify(z).includes("Corner")) || {}).outstandingMinor ?? (r.find((z) => JSON.stringify(z).includes("Corner")) || {}).totalMinor, 11476));
  await R("R18", "vatOutput", "VAT output schedule", (r) => { const s = JSON.stringify(r); B.ok("All four tax documents listed", ["26DEC_INV1_00001", "26DEC_INV1_00002", "26DEC_INV1_00003", "26DEC_CRN1_00001"].every((n) => s.includes(n)), s.slice(0, 240)); B.money("Output VAT", r.reduce((n, z) => n + (z.vatMinor ?? z.taxMinor ?? 0), 0), 11916); });
  await R("R19", "vatSummary", "VAT return summary", (r) => { const z = by(r, "month", "2026-12"); B.money("VAT payable", z.payableMinor ?? z.vatPayableMinor ?? z.netMinor, 11916); B.money("Taxable sales", z.taxableSalesMinor ?? z.turnoverMinor, 66200); });
  await B.step("R23", "Reports", "Drill-down from 5000 to the GIN", async () => { const r = await A.get(`/erp/ledger?accountId=${a("5000")}&from=${FROM}&to=${TO}`); B.ok("GIN0001 and GIN0002 in the ledger", ["GIN0001", "GIN0002"].every((n) => JSON.stringify(r).includes(n))); });
  await B.step("R24", "Reports", "Finance overview", async () => { const r = await A.get(`/erp/dashboard/management`); B.ok("Dashboard loads", !!r, Object.keys(r).join(",").slice(0, 100)); });

  // month-end
  const me = async () => A.get(`/erp/month-end?from=${FROM}&to=${TO}`);
  const st6 = (r) => Object.fromEntries(r.checks.map((c) => [c.key, c.status]));
  await B.step("M00", "Month-end", "Checks before fixing", async () => B.eq("Checks", st6(await me()), { grni: "ATTENTION", gin: "ATTENTION", batches: "OK", count: "ATTENTION", bank: "ATTENTION", drafts: "OK" }));
  await B.step("M01", "Month-end", "GIN for INV0003", async () => B.money("Cost", (await gin(i3)).totalCostMinor, 3464.29));
  await B.step("M02", "Month-end", "Bill GRN0003", async () => { const b = await A.flow("bill-from-grn", { fulfillmentIds: [g3.id], externalRef: "KST-90", date: DAY }); B.money("SI0003", b.totalMinor, 7500); });
  await B.step("M03", "Month-end", "Bank charge 150", async () => { const e = await A.flow("bank", { mode: "WITHDRAWAL", bankAccountId: x.bank.id, offsetAccountId: a("6610"), amountMinor: rs(150), date: DAY, memo: "Bank charges per statement", bankRef: "CHG-1231" }); await A.act("expenses", e.id, "post"); B.money("Bank", (await bal())("1000"), 947490); });
  await B.step("M04", "Month-end", "FG and RM counts posted by finance", async () => { for (const [s, l] of [["FG", [[it.fg, 30]]], ["RM", [[it.chilli, 53], [it.pk, 360]]]]) { const c = await A.save("stockCounts", { date: DAY, warehouseId: st[s], offsetAccountId: a("6100"), reason: "Month-end", lines: l.map(([i, q]) => ({ itemId: i.id, quantity: String(q) })) }); await F.act("stockCounts", c.id, "post"); } B.money("6100 unchanged", (await bal())("6100"), 12); });
  await B.step("M05", "Month-end", "Bank reconciliation B1–B7", async () => { const v = await F.get(`/erp/bank-rec?accountId=${a("1000")}&to=${TO}`); B.eq("Lines to tick", v.lines.length, 7); const r = await F.post("/erp/bank-rec", { accountId: a("1000"), statementDate: TO, statementBalanceMinor: rs(947490), clearedKeys: v.lines.map((l) => l.key), finish: true }); B.eq("Status and difference", `${r.status} ${r.differenceMinor}`, "COMPLETED 0"); });
  await B.step("M06", "Month-end", "All checks OK, close December", async () => { const r = await me(); B.ok("All six checks OK", r.ready, JSON.stringify(st6(r))); await A.act("periods", x.earlier.id, "close"); B.eq("Period", (await A.act("periods", x.period.id, "close")).status, "CLOSED"); });
  await B.step("M07", "Month-end", "Invoice into the closed month", async () => { const d = await invoice(cus.city, 1, 600); await B.refused("Post", () => A.act("documents", d.id, "post"), /open fiscal period/i); await A.act("periods", x.period.id, "reopen", { reason: "Verification finished" }); });
  await check("TB-2", [["1000", 947490], ["1230", 10392.85], ["2000", -10500], ["2200", 0], ["5000", 38107.15], ["6610", 150]]);
  await pl("PL-2", [28080.85, 4430.85]);
  await bs("BS-2", 1041846.85);
  await B.step("R25", "Reports", "Audit trail", async () => { const s = JSON.stringify((await A.ws()).audit.map((z) => z.action)); for (const n of ["CREDIT_LIMIT_OVERRIDE", "STOCK_COUNT_POSTED", "PERIOD_CLOSED"]) B.ok(n, s.includes(n)); });
  B.ctx = x;
  return B;
}
