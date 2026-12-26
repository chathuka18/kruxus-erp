// ByteFix KRUXUS 2.2 test pack: all 44 tests in calendar order, each by the user
// named in the pack, plus set-up S1–S5 and the R1–R6 expected results.
import { Book, rs, tags, trialBalance } from "./kit.js";
const D = (d) => `2026-12-${String(d).padStart(2, "0")}`;
const PW = { sahan: "Bfc#Admin2026!", ishara: "Bfc#Review2026!", chamodi: "Bfc#Prepare2026!", pradeep: "Bfc#Purch2026!!", malith: "Bfc#Stores2026!", nadeesha: "Bfc#Sales2026!!", ayesha: "Bfc#PosCmb2026!", supun: "Bfc#PosKdy2026!" };

export async function runByteFix(api, host, { code = "bfx" + Date.now().toString(36).slice(-6), log } = {}) {
  const B = new Book("ByteFix pack", { log });
  const mail = (n) => `${n}@${code}.test`;
  const x = { code };
  // ---------------------------------------------------------------- S1–S5
  const ready = await B.step("S1", "Set-up", "Tenant, licence, features, users, roles, approval maps", async () => {
    await api.call(host, "post", "/tenants", { purpose: "TEST", setupMode: "STANDARD", code, name: "ByteFix Computers (verification)", companyName: "ByteFix Computers (Pvt) Ltd", baseCurrency: "LKR", adminName: "Sahan Gunawardena", adminEmail: mail("sahan"), adminPassword: PW.sahan, plan: "RETAIL", maxCompanies: 1, maxUsers: 10, validUntil: "2027-12-31",
      licensedFeatures: ["enableSales", "enablePurchasing", "enableBanking", "enableInventory", "enableBatches", "enablePos", "enableService", "enableMultiCurrency", "enableFixedAssets", "enableDeferrals", "enableApprovalMaps", "enableAutomation"] });
    const C = 1, tok = await api.login(mail("sahan"), PW.sahan, code);
    const S = (x.sahan = api.user(tok, C));
    await S.post("/erp/upgrade");
    await S.post("/features", { enablePos: true, enableBatches: true, enableInventory: true, enableApprovalMaps: true, enableService: true });
    await B.refused("Projects is not in the RETAIL licence", () => S.post("/features", { enableProjects: true }), /licen/i);
    const w = await S.ws(), role = (c) => w.roles.find((r) => r.code === c).id;
    x.role = role;
    const people = { ishara: ["Ishara Senanayake", ["FINANCE_MANAGER"]], chamodi: ["Chamodi Herath", ["ACCOUNTANT"]], pradeep: ["Pradeep Kumara", ["PURCHASING_OFFICER"]], malith: ["Malith Dissanayake", ["STORE_KEEPER"]], nadeesha: ["Nadeesha Ranasinghe", ["SALES_OFFICER"]], ayesha: ["Ayesha Nazeer", ["CASHIER"]], supun: ["Supun Rathnayake", ["CASHIER", "STORE_KEEPER"]] };
    for (const [k, [fullName, roles]] of Object.entries(people)) {
      await S.post("/users", { email: mail(k), fullName, password: PW[k], role: "STAFF", access: [{ companyId: C, roleIds: roles.map(role) }] });
      x[k] = api.user(await api.login(mail(k), PW[k], code), C);
    }
    B.ok("8 users created and signed in with their role", true);
    const map = (c, documentType, steps) => S.save("approvalMaps", { code: c, name: c, documentType, steps });
    await map("PO", "PURCHASE_ORDER", [{ name: "Finance", roleId: role("FINANCE_MANAGER"), mode: "ANY", minAmountMinor: rs(250000) }, { name: "Company administrator", approverIds: [1], mode: "ANY", minAmountMinor: rs(1000000) }]);
    await map("PAY", "AP_PAYMENT", [{ name: "Finance", roleId: role("FINANCE_MANAGER"), mode: "ANY" }]);
    await map("ADJ", "STOCK_ADJUSTMENT", [{ name: "Finance", roleId: role("FINANCE_MANAGER"), mode: "ANY" }]);
    return true;
  });
  if (!ready) return B;
  const S = x.sahan;
  const setup = await B.step("S2-S4", "Set-up", "Company, tax, accounts, bank, locations, masters", async () => {
    await S.save("periods", { code: "2026-12", name: "December 2026", startDate: D(1), endDate: D(31) });
    for (const [c, n, t, nb, cash] of [["1015", "Commercial Bank current account", "ASSET", "DEBIT", true], ["1020", "Card terminal clearing", "ASSET", "DEBIT", true], ["1030", "POS till – Colombo CMB-REG1", "ASSET", "DEBIT", true], ["1035", "POS till – Kandy KDY-REG1", "ASSET", "DEBIT", true], ["4300", "IT services & warranty income", "INCOME", "CREDIT"], ["6510", "Rent", "EXPENSE", "DEBIT"]])
      await S.save("accounts", { code: c, name: n, accountType: t, normalBalance: nb, isCashAccount: !!cash });
    let w = await S.ws();
    x.a = (c) => w.accounts.find((r) => r.code === c)?.id ?? (() => { throw Error("Account " + c + " missing"); })();
    x.tax = {};
    for (const [c, bp, mode, cat] of [["VAT18", 1800, "EXCLUSIVE", "VAT"], ["VAT18I", 1800, "INCLUSIVE", "VAT"], ["VAT0", 0, "EXCLUSIVE", "VAT"], ["EXEMPT", 0, "EXCLUSIVE", "EXEMPT"]])
      x.tax[c] = (await S.save("taxRates", { code: c, name: c, rateBasisPoints: bp, pricingMode: mode, taxCategory: cat, outputAccountId: x.a("2100"), inputAccountId: x.a("1300") })).id;
    const bank = (c, n, no, gl, extra) => S.save("bankAccounts", { code: c, name: n, accountNumber: no, glAccountId: x.a(gl), bankName: "Commercial Bank of Ceylon PLC", ...extra });
    x.bnk = await bank("BNK-COM-CUR", "Commercial Bank – current", "1001234567", "1015", { chequeLayoutId: w.chequeLayouts[0].id });
    x.card = await bank("CARD-CLR", "Card terminal clearing", "4455667788", "1020");
    await S.post("/bank/settings", { bankAccountId: x.bnk.id, version: x.bnk.version, nextChequeNumber: "200001", lastChequeNumber: "200050", reason: "Cheque book 200001–200050" });
    const main = w.warehouses.find((r) => r.code === "MAIN");
    await S.edit("warehouses", main.id, { version: main.version, code: "CMB", name: "Colombo 03 showroom & back store", storeType: "GENERAL", isActive: true });
    const cmb = main.id, kdy = (await S.save("warehouses", { code: "KDY", name: "Kandy outlet", storeType: "GENERAL" })).id;
    x.wh = { CMB: cmb, KDY: kdy };
    x.bin = {};
    for (const [wh, c, t, o] of [["CMB", "RCV", "RECEIVING", 90], ["CMB", "SR", "DISPLAY", 10], ["CMB", "ST-A", "STORAGE", 50], ["CMB", "ST-B", "STORAGE", 60], ["CMB", "QC", "QC", 99], ["KDY", "RCV", "RECEIVING", 90], ["KDY", "SR", "DISPLAY", 10], ["KDY", "ST", "STORAGE", 50]])
      x.bin[`${wh}/${c}`] = (await S.save("bins", { warehouseId: x.wh[wh], code: c, name: c, binType: t, pickOrder: o })).id;
    x.it = {};
    for (const [c, tr, cost, price, tax, acc] of [["LT-DEL-L5540", 1, 282500, 339000], ["LT-LEN-TPE14", 1, 208000, 252000], ["LT-ASU-VB15", 1, 136500, 168000], ["DT-HP-PD400", 1, 196500, 239000], ["MN-DEL-P2423", 1, 51500, 64500], ["PR-HP-M211", 1, 51500, 65000], ["KB-LOG-MK270", 0, 6850, 9500], ["MS-LOG-M185", 0, 2650, 3950], ["CB-HDMI-2M", 0, 640, 1450], ["SW-TPL-SG108", 0, 6150, 8900], ["BAG-15", 0, 3200, 5500], ["SV-OS-W11", null, 0, 4500], ["SV-EXTW", null, 0, 12000, "EXEMPT"]])
      x.it[c] = { ...(await S.save("items", { code: c, name: c, itemType: tr === null ? "SERVICE" : "STOCK", unitOfMeasure: "PCS", costingMethod: "FIFO", trackingMode: tr ? "SERIAL" : "NONE", taxRateId: x.tax[tax || "VAT18"], salesPriceMinor: rs(price), ...(tr === null ? { salesAccountId: x.a("4300") } : {}) })), cost, price };
    x.cus = {}; x.sup = {};
    for (const [c, n, terms, lim, vat] of [["C0001", "Walk-in Customer – Colombo", 0, 0], ["C0002", "Walk-in Customer – Kandy", 0, 0], ["C1001", "Lakeview International School (Pvt) Ltd", 30, 3000000, "114455667-7000"], ["C1002", "Ceylon Freight Lines (Pvt) Ltd", 30, 1500000, "114782233-7000"], ["C1003", "Dr. Anura Perera Medical Centre", 14, 500000], ["C1009", "Malé Office Supplies Pvt Ltd (Maldives)", 30, 500000]])
      x.cus[c] = (await S.save("customers", { code: c, name: n, termsDays: terms, ...(lim ? { creditLimitMinor: rs(lim) } : {}), taxNumber: vat })).id;
    for (const [c, n, terms, payee] of [["S1001", "Lanka Tech Distributors (Pvt) Ltd", 30, "LANKA TECH DISTRIBUTORS (PVT) LTD"], ["S1004", "Unity Plaza Components Hub", 14, "UNITY PLAZA COMPONENTS HUB"], ["S1009", "Capital Properties (Pvt) Ltd", 5, "CAPITAL PROPERTIES (PVT) LTD"]])
      x.sup[c] = (await S.save("suppliers", { code: c, name: n, termsDays: terms, chequePayeeName: payee })).id;
    B.ok("All set-up records saved", true);
    return true;
  });
  if (!setup) return B;
  const { a, tax, it, cus, sup, wh, bin } = x;
  const whOf = (b) => wh[b.split("/")[0]];
  const at = async (serial) => { const r = await S.get(`/bins/stock?tag=${serial}`); return r.map((z) => `${z.warehouseCode || ""}/${z.binCode}`).join(",") || "Nothing found"; };
  const qty = async (b, item) => (await S.get(`/bins/stock?warehouseId=${whOf(b)}`)).filter((r) => r.binCode === b.split("/")[1] && r.itemCode === item).reduce((n, r) => n + Number(r.quantity), 0);
  await B.step("S5", "Opening", "Opening stock by bin and serial, opening GL balances", async () => {
    const seq = (p, f, t) => Array.from({ length: t - f + 1 }, (_, i) => `${p}-${String(f + i).padStart(4, "0")}`);
    for (const [i, b, q, ser] of [["LT-DEL-L5540", "CMB/ST-A", 4, seq("DL5540", 1, 4)], ["LT-DEL-L5540", "CMB/SR", 1, ["DL5540-0005"]], ["LT-LEN-TPE14", "CMB/ST-A", 3, seq("LNE14", 1, 3)], ["LT-LEN-TPE14", "KDY/ST", 2, seq("LNE14", 4, 5)], ["LT-ASU-VB15", "CMB/SR", 2, seq("ASVB", 1, 2)], ["LT-ASU-VB15", "CMB/ST-A", 2, seq("ASVB", 3, 4)], ["DT-HP-PD400", "CMB/ST-A", 3, seq("HPD4", 1, 3)], ["MN-DEL-P2423", "CMB/ST-B", 6, seq("DP24", 1, 6)], ["MN-DEL-P2423", "CMB/SR", 2, seq("DP24", 7, 8)], ["PR-HP-M211", "CMB/ST-B", 3, seq("HPM2", 1, 3)], ["KB-LOG-MK270", "CMB/SR", 10], ["KB-LOG-MK270", "CMB/ST-B", 20], ["KB-LOG-MK270", "KDY/SR", 6], ["MS-LOG-M185", "CMB/SR", 20], ["MS-LOG-M185", "CMB/ST-B", 30], ["MS-LOG-M185", "KDY/SR", 10], ["CB-HDMI-2M", "CMB/SR", 40], ["CB-HDMI-2M", "KDY/SR", 15], ["SW-TPL-SG108", "CMB/ST-B", 8], ["BAG-15", "CMB/SR", 12], ["BAG-15", "KDY/SR", 6]])
      await S.flow("adjustment", { itemId: it[i].id, warehouseId: whOf(b), binId: bin[b], date: D(1), quantity: String(q), valueMinor: rs(q * it[i].cost), offsetAccountId: a("3900"), reason: "Opening stock", opening: true, ...(ser ? { tags: tags(...ser) } : {}) });
    const recs = [{ date: D(1), accountCode: "1015", debit: "4850000" }, { date: D(1), accountCode: "1030", debit: "25000" }, { date: D(1), accountCode: "1035", debit: "15000" }];
    await S.post("/import/masters", { kind: "glOpening", records: recs, preview: false });
    const { bal } = await trialBalance(S, D(1), D(1));
    B.money("Opening stock value on 1200", bal("1200"), 4702100);
    B.money("Opening clearing 3900", bal("3900"), -9592100);
    B.money("Bank 1015", bal("1015"), 4850000);
  });
  const approve = async (requester, entityType, id, ...approvers) => {
    const ap = await requester.flow("approval", { entityType, entityId: id });
    for (const u of approvers) await u.act("approvals", ap.id, "decide", { decision: "APPROVE" });
    return ap;
  };
  const L = (item, q, extra = {}) => ({ itemId: it[item].id, quantity: String(q), unitPriceMinor: rs(it[item].price), taxRateId: tax.VAT18, ...extra });

  // ---------------------------------------------------------------- 2–9 December
  await B.step("PUR-01", "Purchasing", "PO with two-step approval", async () => {
    const po = await x.pradeep.save("orders", { kind: "PURCHASE", partyId: sup.S1001, date: D(2), warehouseId: wh.CMB, lines: [{ itemId: it["LT-DEL-L5540"].id, quantity: "3", unitPriceMinor: rs(282500), taxRateId: tax.VAT18 }, { itemId: it["LT-LEN-TPE14"].id, quantity: "2", unitPriceMinor: rs(208000), taxRateId: tax.VAT18 }] });
    B.money("PO total", po.totalMinor, 1490930);
    await B.refused("Confirm before approval", () => x.pradeep.act("orders", po.id, "confirm"));
    const ap = await x.pradeep.flow("approval", { entityType: "ORDER", entityId: po.id });
    await B.refused("Pradeep approves his own PO", () => x.pradeep.act("approvals", ap.id, "decide", { decision: "APPROVE" }));
    await x.ishara.act("approvals", ap.id, "decide", { decision: "APPROVE" });
    await B.refused("Confirm after step 1 only", () => x.pradeep.act("orders", po.id, "confirm"));
    await S.act("approvals", ap.id, "decide", { decision: "APPROVE" });
    B.eq("PO status after both approvals", (await x.pradeep.act("orders", po.id, "confirm")).status, "CONFIRMED");
    x.po1 = po;
  });
  await B.step("LOC-01", "Locations", "Two Dell 5540s from rack A to the showroom", async () => {
    const mv = (ser) => x.malith.flow("bin-move", { itemId: it["LT-DEL-L5540"].id, warehouseId: wh.CMB, fromBinId: bin["CMB/ST-A"], toBinId: bin["CMB/SR"], quantity: String(ser.length), date: D(3), tags: tags(...ser), reason: "Display" });
    await mv(["DL5540-0001", "DL5540-0002"]);
    B.eq("DL5540-0001 now at", await at("DL5540-0001"), "CMB/SR");
    await B.refused("Move a serial that is not in ST-A", () => mv(["DL5540-0005"]), /not in bin/i);
  });
  await B.step("PUR-02", "Purchasing", "Store keeper receives PUR-01 into rack A by serial", async () => {
    const line = (ser1) => ({ orderId: x.po1.id, date: D(4), dueDate: D(4), warehouseId: wh.CMB, binId: bin["CMB/ST-A"], lines: [{ lineIndex: 0, quantity: "3", tags: tags(...ser1) }, { lineIndex: 1, quantity: "2", tags: tags("LNE14-0006", "LNE14-0007") }] });
    await B.refused("Same serial entered twice", () => x.malith.save("fulfillments", line(["DL5540-0006", "DL5540-0006", "DL5540-0008"])));
    await B.refused("Serial already in stock", () => x.malith.save("fulfillments", line(["DL5540-0002", "DL5540-0007", "DL5540-0008"])));
    x.grn1 = await x.malith.save("fulfillments", line(["DL5540-0006", "DL5540-0007", "DL5540-0008"]));
    B.eq("DL5540-0006 at", await at("DL5540-0006"), "CMB/ST-A");
    B.eq("LNE14-0007 at", await at("LNE14-0007"), "CMB/ST-A");
    B.money("GRNI 2200", (await trialBalance(S, D(1), D(4))).bal("2200"), -1263500);
  });
  await B.step("BNK-01a", "Bank", "Rent bill 250,000 exempt", async () => {
    const r = await x.chamodi.save("documents", { kind: "AP_BILL", partyId: sup.S1009, date: D(1), dueDate: D(6), externalRef: "RENT-DEC-26", warehouseId: wh.CMB, lines: [{ description: "Rent December 2026 – Galle Road", accountId: a("6510"), quantity: "1", unitPriceMinor: rs(250000), taxRateId: tax.EXEMPT }] });
    x.rent = await x.chamodi.act("documents", r.id, "post");
    B.money("Rent bill total, no VAT", x.rent.totalMinor, 250000);
  });
  await B.step("BNK-01", "Bank", "Rent paid by cheque with 10% WHT, printed after approval", async () => {
    const p = await x.chamodi.save("settlements", { kind: "AP_PAYMENT", partyId: sup.S1009, date: D(5), cashAccountId: a("1015"), amountMinor: rs(250000), withholdingMinor: rs(25000), withholdingAccountId: a("2350"), paymentMethod: "CHEQUE", allocations: [{ documentId: x.rent.id, amountMinor: rs(250000) }] });
    await B.refused("Print before approval", () => x.chamodi.post("/cheques/print", { sourceType: "settlements", sourceId: p.id }));
    await approve(x.chamodi, "PAYMENT", p.id, x.ishara);
    const c = await x.chamodi.post("/cheques/print", { sourceType: "settlements", sourceId: p.id });
    B.eq("Cheque number", c.chequeNumber, "200001");
    B.money("Cheque amount net of WHT", c.amountMinor, 225000);
    B.eq("Amount in words", c.amountWords.replace(/\s+/g, " "), "Two Hundred Twenty-Five Thousand Only");
    B.eq("Payee", c.payee, "CAPITAL PROPERTIES (PVT) LTD");
  });
  await B.step("PUR-03", "Purchasing", "Bill from GRN LTD-INV-8841", async () => {
    x.bill1 = await x.chamodi.flow("bill-from-grn", { fulfillmentIds: [x.grn1.id], externalRef: "LTD-INV-8841", date: D(5) });
    B.eq("Status", x.bill1.status, "POSTED");
    B.money("Bill total", x.bill1.totalMinor, 1490930);
    B.money("Input VAT", x.bill1.taxMinor, 227430);
    B.money("GRNI 2200 cleared", (await trialBalance(S, D(1), D(5))).bal("2200"), 0);
    await B.refused("Bill the same GRN twice", () => x.chamodi.flow("bill-from-grn", { fulfillmentIds: [x.grn1.id], externalRef: "LTD-INV-8841B", date: D(5) }), /already billed/i);
  });
  await B.step("PUR-04", "Purchasing", "Accessories PO, one approval, partial GRN into rack B", async () => {
    const po = await x.pradeep.save("orders", { kind: "PURCHASE", partyId: sup.S1004, date: D(6), warehouseId: wh.CMB, lines: [["KB-LOG-MK270", 20], ["MS-LOG-M185", 30], ["CB-HDMI-2M", 50], ["BAG-15", 20]].map(([i, q]) => ({ itemId: it[i].id, quantity: String(q), unitPriceMinor: rs(it[i].cost), taxRateId: tax.VAT18 })) });
    B.money("PO total", po.totalMinor, 368750);
    await approve(x.pradeep, "ORDER", po.id, x.ishara);
    await x.pradeep.act("orders", po.id, "confirm");
    x.grn2 = await x.malith.save("fulfillments", { orderId: po.id, date: D(8), dueDate: D(8), warehouseId: wh.CMB, binId: bin["CMB/ST-B"], lines: [20, 30, 50, 10].map((q, i) => ({ lineIndex: i, quantity: String(q) })) });
    x.po2 = (await S.ws()).orders.find((o) => o.id === po.id);
    B.eq("PO status", x.po2.status, "PARTIAL");
    B.eq("Backpacks in ST-B", await qty("CMB/ST-B", "BAG-15"), 10);
  });
  await B.step("LOC-02", "Locations", "Send one Dell 5540 to the Kandy back store", async () => {
    await x.malith.flow("transfer", { itemId: it["LT-DEL-L5540"].id, fromWarehouseId: wh.CMB, toWarehouseId: wh.KDY, fromBinId: bin["CMB/ST-A"], toBinId: bin["KDY/ST"], quantity: "1", date: D(7), tags: tags("DL5540-0006") });
    B.eq("DL5540-0006 at", await at("DL5540-0006"), "KDY/ST");
  });
  await B.step("LOC-03", "Locations", "Kandy: ThinkPad on the showroom table (Supun)", async () => {
    await x.supun.flow("bin-move", { itemId: it["LT-LEN-TPE14"].id, warehouseId: wh.KDY, fromBinId: bin["KDY/ST"], toBinId: bin["KDY/SR"], quantity: "1", date: D(9), tags: tags("LNE14-0004"), reason: "Display" });
    B.eq("LNE14-0004 at", await at("LNE14-0004"), "KDY/SR");
  });
  for (const [id, item, q, sr, stb] of [["LOC-04a", "KB-LOG-MK270", 10, 20, 30], ["LOC-04b", "MS-LOG-M185", 20, 40, 40]])
    await B.step(id, "Locations", `Refill the accessory wall: ${q} × ${item}`, async () => {
      await x.malith.flow("bin-move", { itemId: it[item].id, warehouseId: wh.CMB, fromBinId: bin["CMB/ST-B"], toBinId: bin["CMB/SR"], quantity: String(q), date: D(9), reason: "Refill" });
      B.eq("CMB/SR quantity", await qty("CMB/SR", item), sr);
      B.eq("CMB/ST-B quantity", await qty("CMB/ST-B", item), stb);
    });
  await B.step("PUR-05", "Purchasing", "Bill the received quantity, short-close the rest", async () => {
    x.bill2 = await x.chamodi.flow("bill-from-grn", { fulfillmentIds: [x.grn2.id], externalRef: "UPC-5521", date: D(9) });
    B.money("Bill total", x.bill2.totalMinor, 330990);
    B.money("VAT", x.bill2.taxMinor, 50490);
    B.eq("PO after short-close", (await x.pradeep.act("orders", x.po2.id, "short-close", { date: D(9), reason: "Supplier out of stock" })).status, "SHORT_CLOSED");
    await B.refused("Receive against the short-closed PO", () => x.malith.save("fulfillments", { orderId: x.po2.id, date: D(9), dueDate: D(9), warehouseId: wh.CMB, lines: [{ lineIndex: 3, quantity: "10" }] }));
  });

  // ---------------------------------------------------------------- POS
  const cash = (v, till = "1030") => ({ cashAccountId: a(till), amountMinor: rs(v), paymentMethod: "CASH" });
  const card = (v, ref) => ({ cashAccountId: a("1020"), amountMinor: rs(v), paymentMethod: "CARD", bankRef: ref });
  await B.step("POS-01", "POS", "Open CMB-REG1", async () => {
    x.se = await x.ayesha.save("posSessions", { register: "CMB-REG1", date: D(10), warehouseId: wh.CMB, cashAccountId: a("1030"), openingMinor: rs(25000) });
    B.eq("Session", x.se.status, "OPEN");
    await B.refused("Second session for Ayesha", () => x.ayesha.save("posSessions", { register: "CMB-REG9", date: D(10), warehouseId: wh.CMB, cashAccountId: a("1030"), openingMinor: 0 }));
    await B.refused("Second session on CMB-REG1", () => x.supun.save("posSessions", { register: "CMB-REG1", date: D(10), warehouseId: wh.CMB, cashAccountId: a("1030"), openingMinor: 0 }));
  });
  const sell = (u, se, party, d, lines, tenders) => u.save("posSales", { sessionId: se.id, partyId: party, date: D(d), lines, tenders });
  const doc = async (id) => (await S.ws()).documents.find((z) => z.id === id);
  await B.step("POS-02", "POS", "Cash sale: 2 mice + 3 HDMI", async () => {
    const s = await sell(x.ayesha, x.se, cus.C0001, 10, [L("MS-LOG-M185", 2), L("CB-HDMI-2M", 3)], [cash(14455)]);
    B.money("Total", s.totalMinor, 14455);
    const d = await doc(s.documentId);
    B.ok("Tax invoice number like 26DEC_INV1_00001", /^26DEC_INV1_\d{5}$/.test(d.taxInvoiceNumber || ""), d.taxInvoiceNumber, "26DEC_INV1_nnnnn");
    B.eq("Mice left in SR", await qty("CMB/SR", "MS-LOG-M185"), 38);
  });
  await B.step("POS-03", "POS", "Card sale: Dell DL5540-0001 + backpack", async () => {
    const s = await sell(x.ayesha, x.se, cus.C0001, 10, [L("LT-DEL-L5540", 1, { tags: tags("DL5540-0001") }), L("BAG-15", 1)], [card(406510, "448812")]);
    B.money("Total", s.totalMinor, 406510);
    B.eq("DL5540-0001", await at("DL5540-0001"), "Nothing found");
  });
  await B.step("POS-04", "POS", "Split tender: Vivobook + keyboard", async () => {
    const lines = [L("LT-ASU-VB15", 1, { tags: tags("ASVB-0001") }), L("KB-LOG-MK270", 1)];
    await B.refused("Tenders that do not add up", () => sell(x.ayesha, x.se, cus.C0001, 10, lines, [cash(20000), card(189000, "448813")]));
    x.pos4 = await sell(x.ayesha, x.se, cus.C0001, 10, lines, [cash(20000), card(189450, "448813")]);
    B.money("Total", x.pos4.totalMinor, 209450);
  });
  await B.step("POS-05", "POS", "VAT-inclusive shelf price", async () => {
    const s = await sell(x.ayesha, x.se, cus.C0001, 10, [{ itemId: it["MS-LOG-M185"].id, quantity: "1", unitPriceMinor: rs(4661), taxRateId: tax.VAT18I }], [cash(4661)]);
    const d = await doc(s.documentId);
    B.money("Net", d.lines[0].netMinor, 3950);
    B.money("VAT", d.lines[0].taxMinor, 711);
  });
  await B.step("POS-06", "POS", "Close CMB-REG1 counting 64,100", async () => {
    await B.refused("Close with a variance and no reason", () => x.ayesha.act("posSessions", x.se.id, "close", { date: D(10), countedMinor: rs(64100) }), /reason/i);
    const c = await x.ayesha.act("posSessions", x.se.id, "close", { date: D(10), countedMinor: rs(64100), reason: "Short Rs 16 in coins" });
    B.money("Expected cash", c.expectedMinor, 64116);
    B.money("Variance", c.varianceMinor, -16);
  });

  // ---------------------------------------------------------------- B2B, card settlement
  const invoice = async (u, party, d, lines, binName, terms = 30) => {
    const i = await u.save("documents", { kind: "AR_INVOICE", partyId: party, date: D(d), dueDate: new Date(Date.parse(D(d)) + terms * 864e5).toISOString().slice(0, 10), warehouseId: wh.CMB, ...(binName ? { binId: bin[binName] } : {}), lines });
    return u.act("documents", i.id, "post");
  };
  await B.step("SAL-01", "Sales", "Lakeview: 2 ThinkPads less 5% + 2 set-ups", async () => {
    x.sal1 = await invoice(x.nadeesha, cus.C1001, 11, [L("LT-LEN-TPE14", 2, { discountBasisPoints: 500, tags: tags("LNE14-0001", "LNE14-0002") }), L("SV-OS-W11", 2)], "CMB/ST-A");
    B.money("Net", x.sal1.netMinor, 487800);
    B.money("VAT", x.sal1.taxMinor, 87804);
    B.money("Total", x.sal1.totalMinor, 575604);
    B.ok("Tax invoice number issued", !!x.sal1.taxInvoiceNumber, x.sal1.taxInvoiceNumber);
    B.eq("LNE14-0001", await at("LNE14-0001"), "Nothing found");
  });
  const settle = async (id, d, net, mdr, batch) => B.step(id, "Bank", `Card batch settles less 2.5% MDR`, async () => {
    const t = await x.chamodi.save("fundTransfers", { fromBankAccountId: x.card.id, toBankAccountId: x.bnk.id, date: D(d), amountMinor: rs(net), reference: batch, description: "Card settlement" });
    B.money("Transfer", t.amountMinor, net);
    const et = (await S.ws()).entryTypes.find((e) => e.code === "BANKCHG");
    const ct = await x.chamodi.save("cashTransactions", { bankAccountId: x.card.id, entryTypeId: et.id, offsetAccountId: a("6650"), date: D(d), amountMinor: rs(mdr), reference: batch + "-MDR", description: "Card MDR 2.5%", release: true });
    B.eq("Bank charge released", ct.status, "RELEASED");
  });
  await settle("BNK-02", 12, 581061, 14899, "CMB-1012");
  await B.step("BNK-02c", "Bank", "Card clearing 1020 after the batch", async () => B.money("1020 balance", (await trialBalance(S, D(1), D(12))).bal("1020"), 0));
  await B.step("POS-08", "POS", "Kandy register: ThinkPad + HDMI by card", async () => {
    const se = await x.supun.save("posSessions", { register: "KDY-REG1", date: D(12), warehouseId: wh.KDY, cashAccountId: a("1035"), openingMinor: rs(15000) });
    const s = await sell(x.supun, se, cus.C0002, 12, [L("LT-LEN-TPE14", 1, { tags: tags("LNE14-0004") }), L("CB-HDMI-2M", 1)], [card(299071, "551201")]);
    B.money("Total", s.totalMinor, 299071);
    await B.refused("Supun uses Ayesha's session", () => sell(x.supun, x.se, cus.C0001, 12, [L("CB-HDMI-2M", 1)], [cash(1711)]));
    const c = await x.supun.act("posSessions", se.id, "close", { date: D(12), countedMinor: rs(15000) });
    B.money("Variance", c.varianceMinor, 0);
  });
  await B.step("SAL-02", "Sales", "Ceylon Freight: 4 monitors + printer from rack B", async () => {
    x.sal2 = await invoice(x.nadeesha, cus.C1002, 12, [L("MN-DEL-P2423", 4, { tags: tags("DP24-0001", "DP24-0002", "DP24-0003", "DP24-0004") }), L("PR-HP-M211", 1, { tags: tags("HPM2-0001") })], "CMB/ST-B");
    B.money("Total", x.sal2.totalMinor, 381140);
    B.eq("Display monitor DP24-0007 untouched", await at("DP24-0007"), "CMB/SR");
  });
  await settle("BNK-03", 14, 291594.22, 7476.78, "KDY-1212");
  await B.step("SAL-03", "Sales", "Zero-rated export", async () => {
    x.sal3 = await invoice(x.nadeesha, cus.C1009, 14, [L("SW-TPL-SG108", 5, { taxRateId: tax.VAT0 }), L("PR-HP-M211", 1, { taxRateId: tax.VAT0, tags: tags("HPM2-0002") })], "CMB/ST-B");
    B.money("Total", x.sal3.totalMinor, 109500);
    B.eq("Tax invoice number", x.sal3.taxInvoiceNumber || "none", "none");
  });
  await B.step("BNK-04", "Bank", "Lanka Tech paid by cheque 200002", async () => {
    const p = await x.chamodi.save("settlements", { kind: "AP_PAYMENT", partyId: sup.S1001, date: D(15), cashAccountId: a("1015"), amountMinor: rs(1490930), paymentMethod: "CHEQUE", allocations: [{ documentId: x.bill1.id, amountMinor: rs(1490930) }] });
    await B.refused("Print before approval", () => x.chamodi.post("/cheques/print", { sourceType: "settlements", sourceId: p.id }));
    await approve(x.chamodi, "PAYMENT", p.id, x.ishara);
    const c = await x.chamodi.post("/cheques/print", { sourceType: "settlements", sourceId: p.id });
    B.eq("Cheque number", c.chequeNumber, "200002");
    B.eq("Amount in words", c.amountWords, "One Million Four Hundred Ninety Thousand Nine Hundred Thirty Only");
    await B.refused("Chamodi reprints", () => x.chamodi.post("/cheques/print", { sourceType: "settlements", sourceId: p.id, reason: "Printer jam" }));
    await B.refused("Ishara reprints without a reason", () => x.ishara.post("/cheques/print", { sourceType: "settlements", sourceId: p.id }), /reason/i);
    B.eq("Ishara reprints with a reason", (await x.ishara.post("/cheques/print", { sourceType: "settlements", sourceId: p.id, reason: "Printer jam" })).printNumber, 2);
  });
  await B.step("POS-07", "POS", "Return the Vivobook, refund by original tenders", async () => {
    x.se2 = await x.ayesha.save("posSessions", { register: "CMB-REG1", date: D(15), warehouseId: wh.CMB, cashAccountId: a("1030"), openingMinor: rs(25000) });
    const r = await x.ayesha.save("posReturns", { documentId: x.pos4.documentId, sessionId: x.se2.id, date: D(15), reason: "Customer changed mind", lines: [{ lineIndex: 0, quantity: "1", tags: tags("ASVB-0001") }] });
    B.money("Credit", r.totalMinor, 198240);
    B.money("Cash part", r.tenders.find((t) => t.cashAccountId === a("1030"))?.amountMinor, 18929.58);
    B.money("Card part", r.tenders.find((t) => t.cashAccountId === a("1020"))?.amountMinor, 179310.42);
    B.eq("ASVB-0001 at", await at("ASVB-0001"), "CMB/RCV");
  });
  await B.step("LOC-05", "Locations", "Returned Vivobook to inspection", async () => {
    await x.malith.flow("bin-move", { itemId: it["LT-ASU-VB15"].id, warehouseId: wh.CMB, fromBinId: bin["CMB/RCV"], toBinId: bin["CMB/QC"], quantity: "1", date: D(15), tags: tags("ASVB-0001"), reason: "Inspection" });
    B.eq("ASVB-0001 at", await at("ASVB-0001"), "CMB/QC");
  });
  await B.step("POS-07x", "POS", "Selling a unit that is in the QC bin", async () => {
    await B.refused("Sale of ASVB-0001 from QC", () => sell(x.ayesha, x.se2, cus.C0001, 15, [L("LT-ASU-VB15", 1, { tags: tags("ASVB-0001") })], [cash(198240)]), /QC|pickable|bin/i);
    const c = await x.ayesha.act("posSessions", x.se2.id, "close", { date: D(15), countedMinor: rs(6070.42) });
    B.money("Session closes with variance", c.varianceMinor, 0);
  });
  await B.step("BNK-05", "Bank", "Unity Plaza paid by CEFT", async () => {
    const p = await x.chamodi.save("settlements", { kind: "AP_PAYMENT", partyId: sup.S1004, date: D(16), cashAccountId: a("1015"), amountMinor: rs(330990), paymentMethod: "TRANSFER", allocations: [{ documentId: x.bill2.id, amountMinor: rs(330990) }] });
    B.ok("System bank reference issued", !!(p.bankRef || p.bank_ref), p.bankRef || p.bank_ref || "none");
    const b = (await S.ws()).bankAccounts.find((r) => r.id === x.bnk.id);
    B.eq("Next cheque number", String(b.nextChequeNumber), "200003");
  });
  await B.step("LOC-06", "Locations", "Vivobook passes inspection", async () => {
    await x.malith.flow("bin-move", { itemId: it["LT-ASU-VB15"].id, warehouseId: wh.CMB, fromBinId: bin["CMB/QC"], toBinId: bin["CMB/ST-A"], quantity: "1", date: D(17), tags: tags("ASVB-0001"), reason: "Passed" });
    B.eq("ASVB-0001 at", await at("ASVB-0001"), "CMB/ST-A");
  });
  await B.step("SAL-04", "Sales", "Ceylon Freight returns one monitor", async () => {
    await B.refused("Credit more than invoiced", () => x.nadeesha.save("credits", { documentId: x.sal2.id, date: D(18), reason: "x", physicalReturn: true, lines: [{ lineIndex: 0, quantity: "5", tags: tags("DP24-0001", "DP24-0002", "DP24-0003", "DP24-0004", "DP24-0009") }] }));
    const c = await x.nadeesha.save("credits", { documentId: x.sal2.id, date: D(18), reason: "Dead pixels", physicalReturn: true, lines: [{ lineIndex: 0, quantity: "1", tags: tags("DP24-0004") }] });
    B.money("Credit memo", c.totalMinor, 76110);
    B.eq("DP24-0004 at", await at("DP24-0004"), "CMB/RCV");
    B.money("Invoice balance", (await doc(x.sal2.id)).outstandingMinor, 305030);
  });
  await B.step("LOC-07", "Locations", "Returned monitor to inspection", async () => {
    await x.malith.flow("bin-move", { itemId: it["MN-DEL-P2423"].id, warehouseId: wh.CMB, fromBinId: bin["CMB/RCV"], toBinId: bin["CMB/QC"], quantity: "1", date: D(18), tags: tags("DP24-0004"), reason: "Inspection" });
    B.eq("DP24-0004 at", await at("DP24-0004"), "CMB/QC");
  });
  await B.step("SAL-05", "Sales", "Mixed VAT18 + EXEMPT on one invoice", async () => {
    x.sal5 = await invoice(x.nadeesha, cus.C1003, 19, [L("KB-LOG-MK270", 5), L("SV-EXTW", 1, { taxRateId: tax.EXEMPT })], "CMB/ST-B", 14);
    B.money("Total", x.sal5.totalMinor, 68050);
    B.money("VAT on keyboards only", x.sal5.taxMinor, 8550);
  });
  await B.step("BNK-06", "Bank", "Lakeview pays SAL-01 by CEFT", async () => {
    await x.chamodi.save("settlements", { kind: "AR_RECEIPT", partyId: cus.C1001, date: D(20), cashAccountId: a("1015"), amountMinor: rs(575604), paymentMethod: "TRANSFER", bankRef: "CEFT-882014", allocations: [{ documentId: x.sal1.id, amountMinor: rs(575604) }] });
    B.money("SAL-01 balance", (await doc(x.sal1.id)).outstandingMinor, 0);
  });

  // ---------------------------------------------------------------- stock control
  await B.step("INV-01", "Stock control", "Count Colombo: one mouse short", async () => {
    const c = await x.malith.save("stockCounts", { date: D(20), warehouseId: wh.CMB, offsetAccountId: a("6100"), reason: "Showroom count", lines: [{ itemId: it["MS-LOG-M185"].id, quantity: "76" }] });
    await B.refused("Malith posts his own count", () => x.malith.act("stockCounts", c.id, "post"));
    await x.ishara.act("stockCounts", c.id, "post");
    B.eq("Mice in SR (was 37)", await qty("CMB/SR", "MS-LOG-M185"), 36);
    B.money("6100 stock adjustments", (await trialBalance(S, D(1), D(20))).bal("6100"), 2650);
  });
  await B.step("INV-02", "Stock control", "Write off DP24-0004 through an adjustment request", async () => {
    const r = await x.malith.save("stockAdjustments", { itemId: it["MN-DEL-P2423"].id, warehouseId: wh.CMB, binId: bin["CMB/QC"], date: D(21), quantity: "-1", offsetAccountId: a("6100"), reason: "Dead pixels – beyond repair", tags: tags("DP24-0004") });
    B.money("Estimated value", r.estimatedValueMinor, -51500);
    B.eq("Number", r.number, "ADJ-00001");
    await B.refused("Post before approval", () => x.malith.act("stockAdjustments", r.id, "post"));
    const ap = await x.malith.flow("approval", { entityType: "ADJUSTMENT", entityId: r.id });
    await B.refused("Malith approves his own request", () => x.malith.act("approvals", ap.id, "decide", { decision: "APPROVE" }));
    await x.ishara.act("approvals", ap.id, "decide", { decision: "APPROVE" });
    B.eq("Posted", (await x.malith.act("stockAdjustments", r.id, "post")).status, "POSTED");
    B.eq("DP24-0004", await at("DP24-0004"), "Nothing found");
  });
  await B.step("INV-03", "Stock control", "Kandy count: no differences", async () => {
    const c = await x.supun.save("stockCounts", { date: D(22), warehouseId: wh.KDY, offsetAccountId: a("6100"), reason: "Kandy count", lines: [["KB-LOG-MK270", 6], ["MS-LOG-M185", 10], ["CB-HDMI-2M", 14], ["BAG-15", 6], ["LT-LEN-TPE14", 1], ["LT-DEL-L5540", 1]].map(([i, q]) => ({ itemId: it[i].id, quantity: String(q) })) });
    B.eq("Lines with a difference", c.lines.filter((l) => l.expected4 !== l.counted4).length, 0);
    await x.ishara.act("stockCounts", c.id, "post");
  });
  await B.step("INV-04", "Stock control", "Serial location audit", async () => {
    for (const [s, w] of [["DL5540-0002", "CMB/SR"], ["DL5540-0005", "CMB/SR"], ["DL5540-0006", "KDY/ST"], ["DL5540-0008", "CMB/ST-A"], ["LNE14-0003", "CMB/ST-A"], ["LNE14-0005", "KDY/ST"], ["ASVB-0001", "CMB/ST-A"], ["DP24-0008", "CMB/SR"], ["LNE14-0002", "Nothing found"], ["HPM2-0002", "Nothing found"]]) B.eq(s, await at(s), w);
  });
  await B.step("INV-05", "Stock control", "Controls", async () => {
    const mv = (ser, from) => x.malith.flow("bin-move", { itemId: it["LT-DEL-L5540"].id, warehouseId: wh.CMB, fromBinId: bin[from], toBinId: bin["CMB/QC"], quantity: "1", date: D(23), tags: tags(ser), reason: "test" });
    await B.refused("Move a sold serial", () => mv("DL5540-0001", "CMB/SR"));
    await B.refused("Move a serial from the wrong bin", () => mv("DL5540-0002", "CMB/ST-A"), /not in bin/i);
    const sr = (await S.ws()).bins.find((b) => b.id === bin["CMB/SR"]);
    await B.refused("Deactivate a bin that holds stock", () => x.malith.edit("bins", sr.id, { ...sr, isActive: false }));
    await B.refused("Direct adjustment while map ADJ is active", () => x.malith.flow("adjustment", { itemId: it["BAG-15"].id, warehouseId: wh.CMB, date: D(23), quantity: "-1", offsetAccountId: a("6100"), reason: "x" }));
  });

  // ---------------------------------------------------------------- tax close
  const F = x.ishara, m = `from=${D(1)}&to=${D(31)}`;
  await B.step("TAX-01", "Tax", "VAT output schedule", async () => {
    const r = await F.ds("vatOutput", m);
    B.money("Output VAT", r.reduce((n, z) => n + (z.vatMinor ?? z.taxMinor ?? 0), 0), 255141);
    B.eq("Tax invoice numbers issued", (await S.ws()).documents.filter((d) => d.taxInvoiceNumber).length, 8);
  });
  await B.step("TAX-02", "Tax", "VAT input schedule", async () => {
    const r = await F.ds("vatInput", m);
    B.money("Input VAT", r.reduce((n, z) => n + (z.vatMinor ?? z.taxMinor ?? 0), 0), 277920);
  });
  await B.step("TAX-03", "Tax", "VAT return summary", async () => {
    const r = (await F.ds("vatSummary", m)).find((z) => z.month === "2026-12");
    x.vat = r;
    B.money("Output VAT", r.outputVatMinor ?? r.outputTaxMinor, 255141);
    B.money("Input VAT", r.inputVatMinor ?? r.inputTaxMinor, 277920);
    B.money("VAT payable / (refundable)", r.payableMinor ?? r.vatPayableMinor ?? r.netMinor, -22779);
    B.money("Zero-rated supplies", r.zeroRatedSalesMinor, 109500);
    B.money("Exempt supplies", r.exemptSalesMinor, 12000);
    B.money("Turnover", r.turnoverMinor, 1538950);
  });
  await B.step("TAX-04", "Tax", "Withholdings", async () => {
    const r = (await F.list("taxWithholdings")).filter((z) => z.status === "POSTED");
    B.money("WHT on BNK-01", r.reduce((n, z) => n + z.amountMinor, 0), 25000);
    B.money("GL 2350", (await trialBalance(F, D(1), D(31))).bal("2350"), -25000);
  });
  await B.step("TAX-06", "Tax", "SSCL accrual", async () => {
    const r = await F.flow("sscl-accrual", { month: "2026-12", rateBasisPoints: 250, date: D(31) });
    B.money("SSCL", r.amountMinor, 38473.75);
    await B.refused("Accrue December twice", () => F.flow("sscl-accrual", { month: "2026-12", date: D(31) }));
  });
  await B.step("TAX-05", "Tax", "Trial balance and control accounts", async () => {
    const { tb, bal } = await trialBalance(F, D(1), D(31));
    B.ok("Trial balance balances", tb.balanced);
    for (const [c, v] of [["1000", 0], ["1015", 4251339.22], ["1020", -179310.42], ["1030", 45186.42], ["1035", 15000], ["1100", 482580], ["1200", 4942390], ["1300", 277920], ["2000", 0], ["2100", -255141], ["2200", 0], ["2350", -25000], ["3900", -9592100], ["4000", -1517950], ["4300", -21000], ["5000", 1249560], ["6100", 54150], ["6510", 250000], ["6650", 22375.78], ["2360", -38473.75], ["6720", 38473.75]]) B.money(`Account ${c}`, bal(c), v);
    const age = await F.ds("customerAgeing", `asOf=${D(31)}`);
    B.money("AR ageing total = 1100", age.reduce((n, z) => n + (z.outstandingMinor ?? z.totalMinor ?? 0), 0), 482580);
    const val = await F.ds("inventoryValuation", `asOf=${D(31)}`);
    B.ok("Inventory valuation agrees with GL", val.every((z) => !z.differenceMinor), JSON.stringify(val.map((z) => z.differenceMinor)), "0 difference");
  });
  await B.step("R2", "Sign-off", "Closing units by bin", async () => {
    const all = [...(await S.get(`/bins/stock?warehouseId=${wh.CMB}`)), ...(await S.get(`/bins/stock?warehouseId=${wh.KDY}`)).map((r) => ({ ...r, k: 1 }))];
    for (const [b, q] of [["CMB/SR", 108], ["CMB/ST-A", 13], ["CMB/ST-B", 131], ["CMB/RCV", 0], ["CMB/QC", 0], ["KDY/SR", 36], ["KDY/ST", 2], ["KDY/RCV", 0]])
      B.eq(`Units in ${b}`, all.filter((r) => !!r.k === b.startsWith("KDY") && r.binCode === b.split("/")[1]).reduce((n, r) => n + Number(r.quantity), 0), q);
  });
  x.api = api;
  B.ctx = x;
  return B;
}
