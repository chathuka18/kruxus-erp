// Lakrasa demo dataset: one full month (November 2026) of the Lakrasa ERP
// Implementation Map run through KRUXUS, in its own company "Lakrasa Demo".
// Every step uses the public API, as a user would, with the right person for
// each approval. The expected results it prints are the figures the demo guide
// (FRD tab "Demo walkthrough") tells you to check on screen.
//
// Use from the command line against a running server:
//   node scripts/lakrasa-demo.js --url http://localhost:3000 --email admin@x --password ...
// or from a test with an in-process adapter (test/lakrasa-demo.test.js).

export const PASSWORD = "Lakrasa-demo-2026!";
export const PEOPLE = [
  ["stores", "Saman Perera (Store keeper)", [["INVENTORY", "W"], ["PURCHASES", "W"], ["SALES", "R"]]],
  ["purchasing", "Nimali Silva (Purchasing manager)", [["PURCHASES", "A"], ["INVENTORY", "R"], ["REPORTS", "R"]]],
  ["production", "Kamal Fernando (Production supervisor)", [["INVENTORY", "W"], ["REPORTS", "R"]]],
  ["sales", "Dilani Jayasuriya (Sales & receivables)", [["SALES", "W"], ["INVENTORY", "R"], ["REPORTS", "R"]]],
  ["finance", "Ruwan Wickrama (Finance manager)", [["ACCOUNTING", "A"], ["FINANCE", "A"], ["INVENTORY", "A"], ["SALES", "A"], ["PURCHASES", "A"], ["BANKING", "A"], ["REPORTS", "R"], ["CONTROLS", "R"]]],
];
const perm = ([m, l]) => ({ moduleCode: m, canRead: true, canWrite: l !== "R", canApprove: l === "A", canDelete: false, ...(m === "BANKING" ? { bankRole: "FINANCE_MANAGER" } : {}) });
const rs = (n) => Math.round(n * 100); // rupees → minor units

/**
 * @param api { login(email,password) → token, call(token, method, path, body) → json (throws on non-2xx) }
 * @param admin { email, password }
 * @param opts { domain: e-mail domain for demo users, log }
 */
export async function seedLakrasaDemo(api, admin, opts = {}) {
  const log = opts.log || (() => {});
  const domain = opts.domain || "lakrasa-demo.test";
  const A = await api.login(admin.email, admin.password);
  const home = (await api.call(A, "get", "/companies"))[0];
  const company = await api.call(A, "post", "/companies", { companyId: home.id, name: "Lakrasa Demo", baseCurrency: "LKR", setupMode: "STANDARD" });
  const C = company.id;
  const as = (tok) => ({
    get: (p) => api.call(tok, "get", p + (p.includes("?") ? "&" : "?") + "companyId=" + C),
    post: (p, b = {}) => api.call(tok, "post", p, { ...b, companyId: C }),
    save: (kind, b) => api.call(tok, "post", "/data/" + kind, { ...b, companyId: C }),
    act: (kind, id, action, b = {}) => api.call(tok, "post", `/actions/${kind}/${id}/${action}`, { ...b, companyId: C }),
  });
  const adm = as(A);
  log(`Company "Lakrasa Demo" created (id ${C})`);

  // ---------- 1. Set-up: period, upgrade, profile, stores, VAT ----------
  // Monthly periods for the demo months, so closing November locks only November.
  await adm.save("periods", { code: "2026-01-10", name: "Jan–Oct 2026", startDate: "2026-01-01", endDate: "2026-10-31" });
  await adm.save("periods", { code: "2026-11", name: "November 2026", startDate: "2026-11-01", endDate: "2026-11-30" });
  await adm.save("periods", { code: "2026-12", name: "December 2026", startDate: "2026-12-01", endDate: "2026-12-31" });
  await adm.post("/erp/upgrade");
  let ws = await adm.get("/workspace");
  const acc = (code) => ws.accounts.find((a) => a.code === code).id;
  const vat = await adm.save("taxRates", { code: "VAT18", name: "VAT 18%", rateBasisPoints: 1800, outputAccountId: acc("2100"), inputAccountId: acc("1300") });
  await adm.post("/erp/settings", { version: ws.controlSettings[0].version, businessType: "MANUFACTURING", invoiceStockMode: "ON_GIN", billFromGrn: true, creditLimitMode: "BLOCK", poApprovalLimitMinor: rs(500000), defaultCurrency: "LKR", defaultTaxRateId: vat.id, placeOfSupply: "Colombo", priceCategories: "SUPERMARKET, HOTEL, HOSPITAL, CATERER, RETAIL", customerCategories: "SUPERMARKET, HOTEL, HOSPITAL, CATERER, RETAIL" });
  await api.call(A, "patch", "/companies/" + C, { companyId: C, name: "Lakrasa Demo", address: "No. 12, Spice Garden Road, Matale", phone: "066 222 0000", taxNumber: "104000000-7000" });
  await adm.save("bankAccounts", { code: "BANK-CUR", name: "Current account – Demo Bank", accountNumber: "8001234567", glAccountId: acc("1000"), bankName: "Demo Bank", branch: "Matale", isActive: true });
  const stores = {};
  for (const [code, name, storeType] of [["RM", "Raw material store", "RAW_MATERIAL"], ["FG", "FG / Sales store", "FINISHED_GOODS"], ["HV", "High-value store", "HIGH_VALUE"]]) stores[code] = (await adm.save("warehouses", { code, name, storeType })).id;
  for (const w of (await adm.get("/workspace")).warehouses.filter((x) => !stores[x.code])) await api.call(A, "patch", "/data/warehouses/" + w.id, { companyId: C, version: w.version, code: w.code, name: w.name, storeType: w.storeType || "GENERAL", isActive: false });
  log("Set-up: monthly periods, Manufacturing profile, VAT 18%, stores RM / FG / HV");

  // ---------- 2. People ----------
  const users = {};
  for (const [key, fullName, perms] of PEOPLE) {
    const email = `${key}@${domain}`;
    const u = await api.call(A, "post", "/users", { companyId: C, email, fullName, password: PASSWORD, role: "STAFF", permissions: perms.map(perm).map((p) => ({ ...p, companyId: C })) }).catch((e) => {
      throw Error(`Could not create demo user ${email} (${e.message}). If the demo was loaded before, run again with --domain demo2.test`);
    });
    users[key] = { ...u, email, api: as(await api.login(email, PASSWORD)) };
  }
  log("Users: " + PEOPLE.map(([k]) => `${k}@${domain}`).join(", "));

  // ---------- 3. Masters ----------
  const items = {};
  const item = async (k, b) => (items[k] = await adm.save("items", { itemType: "STOCK", costingMethod: "WAC", ...b }));
  await item("chilli", { code: "RM-CHILLI", name: "Dry chilli", itemClass: "RAW_MATERIAL", unitOfMeasure: "KG", trackingMode: "LOT", shelfLifeDays: 365 });
  await item("pepper", { code: "RM-PEPPER", name: "Black pepper", itemClass: "RAW_MATERIAL", unitOfMeasure: "KG", trackingMode: "LOT", shelfLifeDays: 365 });
  await item("cardamom", { code: "RM-CARDAMOM", name: "Cardamom (high value)", itemClass: "RAW_MATERIAL", unitOfMeasure: "G", highValue: true, trackingMode: "LOT", shelfLifeDays: 365 });
  await item("pk250", { code: "PK-250", name: "250 g pouch", itemClass: "PACKING", unitOfMeasure: "PCS" });
  await item("pk100", { code: "PK-100", name: "100 g pouch", itemClass: "PACKING", unitOfMeasure: "PCS" });
  await item("cp250", { code: "FG-CP250", name: "Chilli powder 250 g", itemClass: "FINISHED_GOOD", unitOfMeasure: "PACK", packWeight: 250, packWeightUom: "G", trackingMode: "LOT", shelfLifeDays: 365, salesPriceMinor: rs(650), taxRateId: vat.id });
  await item("pp100", { code: "FG-PP100", name: "Pepper powder 100 g", itemClass: "FINISHED_GOOD", unitOfMeasure: "PACK", packWeight: 100, packWeightUom: "G", trackingMode: "LOT", shelfLifeDays: 365, salesPriceMinor: rs(450), taxRateId: vat.id });
  const sup = {}, cus = {};
  for (const [k, code, name, itemsSupplied] of [["farm", "S-MATALE", "Matale Spice Growers", "Dry chilli"], ["pepper", "S-KANDY", "Kandy Pepper Traders", "Black pepper, cardamom"], ["pack", "S-PACK", "Lanka Flexible Packaging", "Pouches"]])
    sup[k] = await adm.save("suppliers", { code, name, termsDays: 30, itemsSupplied, taxNumber: "1140" + code.length + "0000-7000", bankName: "Demo Bank", bankAccountNumber: "000" + code.length + "1234" });
  for (const [k, code, name, category, limit, terms, rep] of [["super", "C-CITY", "City Supermarkets (Pvt) Ltd", "SUPERMARKET", 500000, 30, "Dilani"], ["hotel", "C-OCEAN", "Ocean View Hotel", "HOTEL", 150000, 30, "Dilani"], ["hospital", "C-CARE", "CareWell Hospital Catering", "HOSPITAL", 200000, 45, "Asanka"], ["retail", "C-CORNER", "Corner Spice Mart", "RETAIL", 20000, 14, "Asanka"]])
    cus[k] = await adm.save("customers", { code, name, category, priceCategory: category, creditLimitMinor: rs(limit), termsDays: terms, salesRep: rep, taxNumber: "1090" + code.length + "0000-7000" });
  const prices = [["cp250", "SUPERMARKET", 600], ["cp250", "HOTEL", 580], ["cp250", "HOSPITAL", 590], ["cp250", "RETAIL", 650], ["pp100", "SUPERMARKET", 420], ["pp100", "HOTEL", 400], ["pp100", "HOSPITAL", 410], ["pp100", "RETAIL", 450]];
  for (const [k, cat, p] of prices) {
    const pl = await users.sales.api.save("priceLists", { itemId: items[k].id, priceCategory: cat, unitPriceMinor: rs(p), effectiveFrom: "2026-11-01" });
    await users.finance.api.act("priceLists", pl.id, "approve");
  }
  log("Masters: 7 items, 3 suppliers, 4 customers, 8 approved prices");

  // ---------- 4. Opening balances (1 Nov) ----------
  await adm.post("/workflows/journal", { date: "2026-11-01", memo: "Opening cash and capital", bankRef: "OPENING-2026-11", lines: [{ accountId: acc("1000"), debitMinor: rs(3000000) }, { accountId: acc("1010"), debitMinor: rs(25000) }, { accountId: acc("3000"), creditMinor: rs(3025000) }] }).then((j) => adm.act("expenses", j.id, "post"));
  await adm.post("/workflows/adjustment", { itemId: items.pk250.id, warehouseId: stores.RM, date: "2026-11-01", quantity: "500", valueMinor: rs(500 * 25), opening: true, reason: "Opening stock: pouches" });
  await adm.post("/workflows/adjustment", { itemId: items.pk100.id, warehouseId: stores.RM, date: "2026-11-01", quantity: "500", valueMinor: rs(500 * 15), opening: true, reason: "Opening stock: pouches" });
  log("Opening: cash 3,000,000, petty cash 25,000, 500 × PK-250 @25, 500 × PK-100 @15");

  // ---------- 5. Procure to pay ----------
  const st = users.stores.api, pu = users.purchasing.api, fin = users.finance.api, sa = users.sales.api, pr = users.production.api;
  const buy = async ({ name, date, supplier, lines, grn, store }) => {
    const req = await st.save("requisitions", { name, date, reason: "Production plan November", lines: lines.map(([k, q, p]) => ({ itemId: items[k].id, quantity: String(q), unitPriceMinor: rs(p) })) });
    await pu.act("requisitions", req.id, "approve");
    const po = await pu.act("requisitions", req.id, "order", { date, supplierId: sup[supplier].id });
    await pu.act("orders", po.id, "confirm");
    let g = null;
    if (grn) g = await st.save("fulfillments", { orderId: po.id, date: grn.date, dueDate: grn.date, warehouseId: stores[store], lines: grn.lines.map((q, i) => ({ lineIndex: i, quantity: String(q) })) });
    return { req, po, grn: g };
  };
  const chilli = await buy({ name: "Dry chilli for November", date: "2026-11-02", supplier: "farm", lines: [["chilli", 100, 1000]], grn: { date: "2026-11-03", lines: [98] }, store: "RM" });
  await pu.act("orders", chilli.po.id, "short-close", { date: "2026-11-05", reason: "Supplier cannot deliver the 2 kg balance" });
  const billChilli = await fin.post("/workflows/bill-from-grn", { fulfillmentIds: [chilli.grn.id], externalRef: "MSG-4471", date: "2026-11-04" });
  const pepper = await buy({ name: "Black pepper", date: "2026-11-02", supplier: "pepper", lines: [["pepper", 30, 2400]], grn: { date: "2026-11-04", lines: [30] }, store: "RM" });
  const billPepper = await fin.post("/workflows/bill-from-grn", { fulfillmentIds: [pepper.grn.id], externalRef: "KPT-0912", date: "2026-11-05" });
  const card = await buy({ name: "Cardamom (high value)", date: "2026-11-06", supplier: "pepper", lines: [["cardamom", 2000, 6]], grn: { date: "2026-11-07", lines: [2000] }, store: "HV" });
  const billCard = await fin.post("/workflows/bill-from-grn", { fulfillmentIds: [card.grn.id], externalRef: "KPT-0950", date: "2026-11-07" });
  await fin.save("settlements", { kind: "AP_PAYMENT", partyId: sup.farm.id, date: "2026-11-15", cashAccountId: acc("1000"), amountMinor: billChilli.totalMinor, paymentMethod: "TRANSFER", reference: "TT-1115-01", allocations: [{ documentId: billChilli.id, amountMinor: billChilli.totalMinor }] });
  log(`Procurement: 4 PR → PO → GRN; chilli 98 of 100 kg (PO short-closed); 3 bills (${billChilli.number}, ${billPepper.number}, ${billCard.number}); chilli bill paid; pouch GRN left unbilled`);

  // ---------- 6. Production ----------
  const batch = async ({ date, fg, planned, rm, rmQty, packs, wastage, pk, reason }) => {
    const b = await pr.save("productionBatches", { date, fgItemId: items[fg].id, plannedPacks: planned, rmLines: [{ itemId: items[rm].id, warehouseId: stores.RM, quantity: String(rmQty) }] });
    await pr.act("productionBatches", b.id, "issue", { date });
    return pr.act("productionBatches", b.id, "complete", { date, packsProduced: String(packs), wastageKg: wastage, outputWarehouseId: stores.FG, packingLines: [{ itemId: items[pk].id, warehouseId: stores.RM, quantity: String(packs) }], ...(reason ? { varianceReason: reason } : {}) });
  };
  const b1 = await batch({ date: "2026-11-06", fg: "cp250", planned: 40, rm: "chilli", rmQty: 15, packs: 40, wastage: 5, pk: "pk250" });
  const b2 = await batch({ date: "2026-11-12", fg: "cp250", planned: 220, rm: "chilli", rmQty: 75, packs: 220, wastage: 19.5, pk: "pk250", reason: "0.5 kg spilled at grinder discharge" });
  const b3 = await batch({ date: "2026-11-13", fg: "pp100", planned: 260, rm: "pepper", rmQty: 28, packs: 260, wastage: 2, pk: "pk100" });
  log(`Production: ${b1.number} ${b1.yieldPct}% yield, ${b2.number} ${b2.yieldPct}%, ${b3.number} ${b3.yieldPct}%`);

  // ---------- 7. Order to cash ----------
  const invoice = async (party, date, lines, by = sa) => {
    const c = cus[party];
    const inv = await by.save("documents", { kind: "AR_INVOICE", partyId: c.id, date, dueDate: new Date(Date.parse(date) + c.termsDays * 864e5).toISOString().slice(0, 10), warehouseId: stores.FG, supplyDate: date, paymentMode: "Credit", lines: lines.map(([k, q, p]) => ({ itemId: items[k].id, description: items[k].name, quantity: String(q), unitPriceMinor: rs(p), taxRateId: vat.id })) });
    return by.act("documents", inv.id, "post");
  };
  const inv1 = await invoice("super", "2026-11-14", [["cp250", 120, 600], ["pp100", 100, 420]]);
  const inv2 = await invoice("hotel", "2026-11-16", [["cp250", 60, 580], ["pp100", 40, 400]]);
  const inv3 = await invoice("hospital", "2026-11-18", [["cp250", 50, 590], ["pp100", 60, 410]]);
  const inv4 = await invoice("retail", "2026-11-28", [["cp250", 20, 650]]);
  for (const inv of [inv1, inv2, inv3]) await st.save("dispatches", { documentId: inv.id, date: inv.date, warehouseId: stores.FG });
  // pouch top-up after production; the GRN is deliberately left unbilled → shows in GRNI at month end
  const pouches = await buy({ name: "Pouches", date: "2026-11-20", supplier: "pack", lines: [["pk250", 1000, 25], ["pk100", 500, 15]], grn: { date: "2026-11-25", lines: [1000, 500] }, store: "RM" });
  // inv4 deliberately not dispatched → "Invoiced not dispatched"
  await sa.save("settlements", { kind: "AR_RECEIPT", partyId: cus.super.id, date: "2026-11-24", cashAccountId: acc("1000"), amountMinor: inv1.totalMinor, paymentMethod: "TRANSFER", reference: "CITY-TT-8812", bankRef: "CITY-TT-8812", allocations: [{ documentId: inv1.id, amountMinor: inv1.totalMinor }] });
  await sa.save("settlements", { kind: "AR_RECEIPT", partyId: cus.hotel.id, date: "2026-11-26", cashAccountId: acc("1000"), amountMinor: rs(30000), paymentMethod: "CHEQUE", reference: "CHQ 448812", bankRef: "448812", chequeNumber: "448812", draweeBankCode: "7010", allocations: [{ documentId: inv2.id, amountMinor: rs(30000) }] });
  // credit limit: Corner Spice Mart (limit 20,000) — a second invoice is blocked
  let blocked = false;
  try { await invoice("retail", "2026-11-29", [["cp250", 10, 650]]); } catch (e) { blocked = e.status === 409; if (!blocked) throw e; }
  const ret = await sa.save("credits", { documentId: inv2.id, date: "2026-11-27", reason: "5 packs damaged in transit", physicalReturn: true, writeOff: true, lines: [{ lineIndex: 0, quantity: 5 }] });
  log(`Sales: ${inv1.number}–${inv4.number}; GINs for 3; ${inv4.number} not dispatched; receipts; return ${ret.number} (damaged); credit block on 2nd Corner invoice: ${blocked}`);

  // ---------- 8. Expenses ----------
  const exp = await fin.save("documents", { kind: "AP_BILL", partyId: sup.pack.id, date: "2026-11-30", dueDate: "2026-12-30", warehouseId: stores.RM, externalRef: "LFP-INV-2231", lines: [{ description: "Printing of pouch artwork plates", quantity: "1", unitPriceMinor: rs(18000), accountId: acc("6400") }] });
  await fin.act("documents", exp.id, "post");
  const pc = await fin.post("/workflows/journal", { date: "2026-11-21", memo: "Petty cash: lorry hire and tea", lines: [{ accountId: acc("6400"), debitMinor: rs(6500) }, { accountId: acc("6500"), debitMinor: rs(1500) }, { accountId: acc("1010"), creditMinor: rs(8000) }] });
  await adm.act("expenses", pc.id, "post");
  const sal = await fin.post("/workflows/journal", { date: "2026-11-30", memo: "November salaries (payroll summary)", bankRef: "SAL-2026-11", lines: [{ accountId: acc("6500"), debitMinor: rs(45000) }, { accountId: acc("1000"), creditMinor: rs(45000) }] });
  await adm.act("expenses", sal.id, "post");
  log("Expenses: packaging artwork bill 18,000; petty cash 8,000; salaries 45,000");

  // ---------- 9. High-value blind count ----------
  const lot = (await adm.get("/data/stockTags")).find((x) => x.itemId === items.cardamom.id && x.warehouseId === stores.HV);
  const cnt = await st.save("stockCounts", { date: "2026-11-30", warehouseId: stores.HV, offsetAccountId: acc("6100"), reason: "Month-end blind count, high-value store", lines: [{ itemId: items.cardamom.id, quantity: 1995, unitPriceMinor: rs(6), tags: [{ tag: lot.tag, quantity: "5" }] }] });
  await fin.act("stockCounts", cnt.id, "post");
  const fgCnt = await st.save("stockCounts", { date: "2026-11-30", warehouseId: stores.FG, offsetAccountId: acc("6100"), reason: "Month-end FG count", lines: [{ itemId: items.cp250.id, quantity: 30, unitPriceMinor: 0 }, { itemId: items.pp100.id, quantity: 60, unitPriceMinor: 0 }] });
  log(`Counts: cardamom 1,995 g vs 2,000 g book (5 g loss) posted by finance; FG count saved as a draft (${fgCnt.id}) for the demo`);

  // ---------- 10. Results ----------
  const q = "from=2026-11-01&to=2026-11-30";
  const pl = await adm.get(`/erp/statements/profit-loss?${q}`);
  const tb = await adm.get(`/erp/statements/trial-balance?${q}`);
  const me = await adm.get(`/erp/month-end?period=2026-11`).catch(() => null);
  return { companyId: C, stores, items, cus, acc: Object.fromEntries(ws.accounts.map((a) => [a.code, a.id])), tokens: { admin: A, finance: users.finance.api, stores: users.stores.api }, users: Object.fromEntries(Object.entries(users).map(([k, u]) => [k, u.email])), docs: { inv1, inv2, inv3, inv4, ret, b1, b2, b3, billChilli, billPepper, billCard, pouches: pouches.grn, fgCount: fgCnt }, creditBlocked: blocked, pl, tb, monthEnd: me };
}
