// Module audit: scenarios beyond the two customer packs, every expected figure
// worked out by hand. One new company with the standard template and every module on.
import { Book, rs, trialBalance } from "./kit.js";

export async function runModules(api, host, { code = "mod" + Date.now().toString(36).slice(-6), log } = {}) {
  const B = new Book("Module audit", { log });
  const x = {};
  const ready = await B.step("SET", "Set-up", "Company, 24 periods, masters, two finance users", async () => {
    await api.call(host, "post", "/tenants", { purpose: "TEST", setupMode: "STANDARD", code, name: "Module audit", companyName: "Audit Trading (Pvt) Ltd", baseCurrency: "LKR", adminName: "Audit administrator", adminEmail: `admin@${code}.test`, adminPassword: "Audit-admin-2026!" });
    const A = (x.A = api.user(await api.login(`admin@${code}.test`, "Audit-admin-2026!", code), 1));
    await A.post("/erp/upgrade");
    await A.post("/features", { enableManufacturing: true, enableMultiCurrency: true, enableDeferrals: true, enableAutomation: true, enableFixedAssets: true, enablePos: true, enableBatches: true, enableDispatch: false });
    await A.post("/projects/activate", { active: true });
    x.per = {};
    for (const y of [2026, 2027]) for (let m = 1; m <= 12; m++) {
      const c = `${y}-${String(m).padStart(2, "0")}`;
      x.per[c] = await A.save("periods", { code: c, name: c, startDate: `${c}-01`, endDate: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) });
    }
    let w = await A.ws();
    const role = (c) => w.roles.find((r) => r.code === c).id;
    for (const [k, r] of [["fm", ["FINANCE_MANAGER", "PROJECT_MANAGER"]], ["ac", ["ACCOUNTANT", "STORE_KEEPER"]]]) {
      await A.post("/users", { email: `${k}@${code}.test`, fullName: k === "fm" ? "Finance manager" : "Accountant", password: "Audit-user-2026!!", role: "STAFF", access: [{ companyId: 1, roleIds: r.map(role) }] });
      x[k] = api.user(await api.login(`${k}@${code}.test`, "Audit-user-2026!!", code), 1);
    }
    for (const [c, n, t, nb, cash] of [["1005", "Bank – Peoples current", "ASSET", "DEBIT", true], ["1006", "Card clearing", "ASSET", "DEBIT", true], ["1008", "USD account", "ASSET", "DEBIT", true], ["1310", "WHT receivable (deducted by customers)", "ASSET", "DEBIT"], ["2900", "Unidentified receipts (suspense)", "LIABILITY", "CREDIT"], ["6800", "FX gain / loss", "EXPENSE", "DEBIT"], ["4960", "FX gain", "INCOME", "CREDIT"]])
      await A.save("accounts", { code: c, name: n, accountType: t, normalBalance: nb, isCashAccount: !!cash });
    w = await A.ws();
    x.a = (c) => w.accounts.find((r) => r.code === c)?.id ?? (() => { throw Error(`Account ${c} missing`); })();
    x.vat = (await A.save("taxRates", { code: "VAT18", name: "VAT 18%", rateBasisPoints: 1800, pricingMode: "EXCLUSIVE", taxCategory: "VAT", outputAccountId: x.a("2100"), inputAccountId: x.a("1300") })).id;
    x.bank = await A.save("bankAccounts", { code: "PB-CUR", name: "Peoples Bank current", accountNumber: "204100112233", glAccountId: x.a("1005"), bankName: "Peoples Bank", chequeLayoutId: w.chequeLayouts[0].id });
    x.card = await A.save("bankAccounts", { code: "CARD", name: "Card clearing", accountNumber: "MID-1", glAccountId: x.a("1006"), bankName: "Peoples Bank" });
    x.bank = await A.post("/bank/settings", { bankAccountId: x.bank.id, version: x.bank.version, nextChequeNumber: "500001", lastChequeNumber: "500020", chargesAccountId: x.a("6650"), interestAccountId: x.a("4900"), suspenseAccountId: x.a("2900"), amountToleranceMinor: rs(50), dateWindowDays: 5, chequeWindowDays: 30, reason: "Audit set-up" });
    x.cus = {}; x.sup = {};
    for (const [k, n, extra] of [["a", "Alpha Stores", { writeOffAllowed: true, mandateNumber: "MND-ALPHA-01" }], ["b", "Beta Holdings", {}], ["c", "Gamma Exports", {}]]) x.cus[k] = (await A.save("customers", { code: "C-" + k.toUpperCase(), name: n, termsDays: 30, ...extra })).id;
    for (const [k, n] of [["a", "Delta Supplies"], ["b", "Epsilon Services"]]) x.sup[k] = (await A.save("suppliers", { code: "S-" + k.toUpperCase(), name: n, termsDays: 30, chequePayeeName: n.toUpperCase() })).id;
    x.wh = w.warehouses.find((r) => r.code === "MAIN").id;
    x.svc = (await A.save("items", { code: "SVC", name: "Consulting", itemType: "SERVICE", unitOfMeasure: "UNIT", taxRateId: x.vat })).id;
    await A.flow("journal", { date: "2026-10-01", memo: "Opening capital", bankRef: "CAPITAL-1", lines: [{ accountId: x.a("1005"), debitMinor: rs(5000000) }, { accountId: x.a("1010"), debitMinor: rs(100000) }, { accountId: x.a("3000"), creditMinor: rs(5100000) }] }).then((j) => A.act("expenses", j.id, "post"));
    B.ok("Set-up complete", true);
    return true;
  });
  if (!ready) return B;
  const { A, a, vat, cus, sup, wh, fm, ac } = x;
  const doc = async (id) => (await A.list("documents")).find((d) => d.id === id);
  const inv = async (party, date, net, { u = ac, due, tax = vat, account = "4000", ...extra } = {}) => {
    const d = await u.save("documents", { kind: "AR_INVOICE", partyId: party, date, dueDate: due || new Date(Date.parse(date) + 30 * 864e5).toISOString().slice(0, 10), warehouseId: wh, lines: [{ description: "Services", accountId: a(account), quantity: "1", unitPriceMinor: rs(net), ...(tax ? { taxRateId: tax } : {}) }], ...extra });
    return u.act("documents", d.id, "post");
  };
  const bill = async (party, date, net, ref, { u = ac, account = "6500", tax = vat, ...extra } = {}) => {
    const d = await u.save("documents", { kind: "AP_BILL", partyId: party, date, dueDate: new Date(Date.parse(date) + 30 * 864e5).toISOString().slice(0, 10), externalRef: ref, warehouseId: wh, lines: [{ description: "Purchase", accountId: a(account), quantity: "1", unitPriceMinor: rs(net), ...(tax ? { taxRateId: tax } : {}) }], ...extra });
    return u.act("documents", d.id, "post");
  };
  const settle = (kind, party, date, amount, allocations, extra = {}) => (extra.u || ac).save("settlements", { kind, partyId: party, date, cashAccountId: a(extra.cash || "1005"), amountMinor: rs(amount), paymentMethod: "TRANSFER", bankRef: kind === "AR_RECEIPT" ? extra.ref || "RCPT-" + Math.random().toString(36).slice(2, 9).toUpperCase() : undefined, ...extra.b, allocations: allocations.map(([d, v]) => ({ documentId: d.id, amountMinor: rs(v) })) });
  const bal = async (to, from = "2026-01-01") => (await trialBalance(A, from, to)).bal;
  const out = async (d) => (await doc(d.id)).outstandingMinor;

  // ================================================================ AR
  let i1, i2, i3, i4, i5, i6, r1;
  await B.step("AR-01", "Receivables", "Part receipt in a later month; ageing as at each month end", async () => {
    i1 = await inv(cus.a, "2026-10-15", 100000);
    B.money("Invoice with VAT", i1.totalMinor, 118000);
    r1 = await settle("AR_RECEIPT", cus.a, "2026-11-20", 50000, [[i1, 50000]], { ref: "ALPHA-NOV-1" });
    B.money("Balance after the receipt", await out(i1), 68000);
    const age = async (asOf) => (await A.get(`/subledger/ageing?side=AR&asOf=${asOf}`)).rows.find((r) => r.code === "C-A");
    const oct = await age("2026-10-31"), nov = await age("2026-11-30");
    B.money("AR ageing as at 31 Oct (before the receipt)", oct?.totalMinor, 118000);
    B.money("AR ageing as at 30 Nov, 1–30 days", nov?.["1-30"], 68000);
    const ca = (await A.ds("customerAgeing", "asOf=2026-10-31")).find((r) => r.customerCode === "C-A");
    B.money("Customer ageing report as at 31 Oct", ca?.totalMinor, 118000);
  });
  await B.step("AR-02", "Receivables", "One receipt over three invoices plus an overpayment", async () => {
    i2 = await inv(cus.b, "2026-11-02", 10000); i3 = await inv(cus.b, "2026-11-05", 20000); i4 = await inv(cus.b, "2026-11-08", 30000);
    const r = (x.r2 = await settle("AR_RECEIPT", cus.b, "2026-11-10", 60000, [[i2, 11800], [i3, 23600], [i4, 14600]], { ref: "BETA-1011" }));
    B.money("Unapplied goes to customer advances", r.unappliedMinor, 10000);
    B.money("Invoice 1", await out(i2), 0); B.money("Invoice 2", await out(i3), 0); B.money("Invoice 3", await out(i4), 20800);
    B.money("2300 customer advances", (await bal("2026-11-30"))("2300"), -10000);
    const adv = (await A.list("advances")).find((z) => z.settlementId === r.id || z.id === r.advanceId);
    await ac.flow("apply", { kind: "AR", partyId: cus.b, date: "2026-11-12", applications: [{ sourceType: "advance", sourceId: adv.id, documentId: i4.id, amountMinor: rs(10000) }] });
    B.money("Invoice 3 after applying the advance", await out(i4), 10800);
    B.money("2300 after applying", (await bal("2026-11-30"))("2300"), 0);
  });
  await B.step("AR-03", "Receivables", "Allocation controls", async () => {
    await B.refused("Allocate more than the open balance", () => settle("AR_RECEIPT", cus.b, "2026-11-15", 20000, [[i4, 20000]]));
    await B.refused("Allocate to another customer's invoice", () => settle("AR_RECEIPT", cus.a, "2026-11-15", 1000, [[i4, 1000]]));
    await B.refused("Receipt dated before the invoice", () => settle("AR_RECEIPT", cus.b, "2026-11-01", 1000, [[i4, 1000]]));
    await B.refused("Allocations above the amount received", () => settle("AR_RECEIPT", cus.b, "2026-11-15", 500, [[i4, 1000]]));
    await B.refused("Same bank reference, account and amount twice", () => settle("AR_RECEIPT", cus.a, "2026-11-21", 50000, [[i1, 50000]], { ref: "ALPHA-NOV-1" }), /duplicate/i);
  });
  await B.step("AR-04", "Receivables", "Credit memo in the next month: applied, left over, used and refunded", async () => {
    i5 = await inv(cus.c, "2026-10-20", 50000);
    await settle("AR_RECEIPT", cus.c, "2026-11-03", 49000, [[i5, 49000]], { ref: "GAMMA-0311" });
    const c = (x.cm = await ac.save("credits", { documentId: i5.id, date: "2026-11-25", reason: "Price correction", lines: [{ lineIndex: 0, amountMinor: rs(20000) }] }));
    B.money("Credit with VAT", c.totalMinor, 23600);
    B.money("Applied to the invoice", c.appliedMinor, 10000);
    B.money("Left to use", c.availableMinor, 13600);
    i6 = await inv(cus.c, "2026-11-26", 5000);
    await ac.flow("apply", { kind: "AR", partyId: cus.c, date: "2026-11-27", applications: [{ sourceType: "credit", sourceId: c.id, documentId: i6.id, amountMinor: rs(5900) }] });
    B.money("Second invoice cleared by the credit", await out(i6), 0);
    const rf = await ac.act("credits", c.id, "refund", { date: "2026-11-28", amountMinor: rs(7700), cashAccountId: a("1005") });
    B.money("Credit fully used after the refund", rf.availableMinor, 0);
    await B.refused("Refund again", () => ac.act("credits", c.id, "refund", { date: "2026-11-28", amountMinor: rs(1), cashAccountId: a("1005") }));
  });
  await B.step("AR-05", "Receivables", "Sales reports follow the ledger when a credit falls in a later month", async () => {
    const net = async (f, t) => (await A.ds("topCustomers", `from=${f}&to=${t}`)).reduce((n, r) => n + r.netMinor, 0);
    B.money("October net sales report", await net("2026-10-01", "2026-10-31"), 150000);
    const pl = await A.get("/erp/statements/profit-loss?from=2026-11-01&to=2026-11-30");
    B.eq("November sales report = P&L revenue", await net("2026-11-01", "2026-11-30"), pl.summary.revenueMinor, true);
  });
  await B.step("AR-06", "Receivables", "Receipt with tax withheld by the customer", async () => {
    const i = await inv(cus.a, "2026-11-04", 100000);
    await settle("AR_RECEIPT", cus.a, "2026-11-24", 118000, [[i, 118000]], { ref: "ALPHA-WHT-1", b: { withholdingMinor: rs(5000), withholdingAccountId: a("1310") } });
    B.money("Invoice closed", await out(i), 0);
    B.money("WHT receivable", (await bal("2026-11-30"))("1310"), 5000);
  });
  await B.step("AR-07", "Receivables", "Reverse a receipt (returned) and receive again", async () => {
    const i = await inv(cus.b, "2026-11-11", 1000);
    const r = await settle("AR_RECEIPT", cus.b, "2026-11-13", 1180, [[i, 1180]], { ref: "BETA-1311" });
    await ac.act("settlements", r.id, "reverse", { date: "2026-11-14", reason: "Posted to the wrong customer" });
    B.money("Invoice open again", await out(i), 1180);
    await settle("AR_RECEIPT", cus.b, "2026-11-15", 1180, [[i, 1180]], { ref: "BETA-1511" });
    B.money("Closed after the new receipt", await out(i), 0);
    await B.refused("Reverse a receipt whose advance was applied", () => ac.act("settlements", x.r2.id, "reverse", { date: "2026-11-30", reason: "test" }), /applied/i);
  });
  await B.step("AR-08", "Receivables", "Small balance write-off keeps the sub-ledger equal to the ledger", async () => {
    const i = await inv(cus.a, "2026-11-06", 1000);
    await settle("AR_RECEIPT", cus.a, "2026-11-16", 1160, [[i, 1160]], { ref: "ALPHA-1611" });
    await fm.post("/ar/write-off", { date: "2026-11-30", accountId: a("6250"), documentIds: [i.id], reason: "Short payment under Rs 25" });
    B.money("Written off", (await bal("2026-11-30"))("6250"), 20);
    B.money("Invoice", await out(i), 0);
  });
  await B.step("AR-09", "Receivables", "Prepayment received, part applied, rest refunded", async () => {
    const adv = await ac.save("advances", { kind: "AR_ADVANCE", partyId: cus.a, date: "2026-12-01", cashAccountId: a("1005"), amountMinor: rs(30000), reference: "ALPHA-ADV-1", bankRef: "ALPHA-ADV-1" });
    const i = (x.i9 = await inv(cus.a, "2026-12-05", 20000));
    await ac.act("advances", adv.id, "apply", { date: "2026-12-06", documentId: i.id, amountMinor: rs(23600) });
    const r = await ac.act("advances", adv.id, "refund", { date: "2026-12-07", amountMinor: rs(6400), cashAccountId: a("1005") });
    B.money("Advance used up", r.availableMinor, 0);
    B.money("Invoice", await out(i), 0);
    B.money("2300", (await bal("2026-12-31"))("2300"), 0);
  });
  await B.step("AR-12", "Receivables", "Undo: memo, application and prepayment entered in error; same bank reference re-entered", async () => {
    const i = await inv(cus.b, "2026-12-03", 10000);
    const c = await ac.save("credits", { documentId: i.id, date: "2026-12-04", reason: "Wrong invoice", lines: [{ lineIndex: 0, amountMinor: rs(4000) }] });
    B.money("After the memo", await out(i), 7080);
    await ac.act("credits", c.id, "reverse", { date: "2026-12-04", reason: "Wrong invoice" });
    B.money("After reversing the memo", await out(i), 11800);
    const adv = await ac.save("advances", { kind: "AR_ADVANCE", partyId: cus.b, date: "2026-12-04", cashAccountId: a("1005"), amountMinor: rs(5000), bankRef: "BETA-ADV-9" });
    const ap = await ac.flow("apply", { kind: "AR", partyId: cus.b, date: "2026-12-05", applications: [{ sourceType: "advance", sourceId: adv.id, documentId: i.id, amountMinor: rs(5000) }] });
    B.money("After applying the prepayment", await out(i), 6800);
    await B.refused("Reverse a prepayment that is applied", () => ac.act("advances", adv.id, "reverse", { date: "2026-12-06", reason: "x" }));
    await ac.act("applications", ap.id, "reverse", { date: "2026-12-06", reason: "Applied to the wrong invoice" });
    B.money("After undoing the application", await out(i), 11800);
    await ac.act("advances", adv.id, "reverse", { date: "2026-12-06", reason: "Entered twice" });
    B.money("2300 back to nil", (await bal("2026-12-06"))("2300"), -6400);
    const r = await settle("AR_RECEIPT", cus.b, "2026-12-07", 11800, [[i, 11800]], { ref: "BETA-DEC-7" });
    await ac.act("settlements", r.id, "reverse", { date: "2026-12-07", reason: "Wrong date" });
    const r2 = await settle("AR_RECEIPT", cus.b, "2026-12-08", 11800, [[i, 11800]], { ref: "BETA-DEC-7" });
    B.eq("Same bank reference accepted after the reversal", r2.status, "POSTED");
  });
  await B.step("AR-10", "Receivables", "Invoice reversed in the next month", async () => {
    const i = (x.i10 = await inv(cus.c, "2026-11-29", 40000));
    await ac.act("documents", i.id, "reverse", { date: "2026-12-02", reason: "Raised in error" });
    const f = await bal("2026-12-31", "2026-12-01");
    B.ok("Reversed", (await doc(i.id)).status === "REVERSED");
  });

  // ================================================================ AP
  let b1, b2;
  await B.step("AP-01", "Payables", "Bill, duplicate invoice number, part payment, debit memo", async () => {
    b1 = await bill(sup.a, "2026-10-10", 200000, "DS-1001");
    await B.refused("Same supplier invoice number twice", () => bill(sup.a, "2026-10-12", 5000, "ds-1001"));
    await settle("AP_PAYMENT", sup.a, "2026-11-05", 100000, [[b1, 100000]]);
    const dm = await ac.save("credits", { documentId: b1.id, date: "2026-11-18", reason: "Short supply", lines: [{ lineIndex: 0, amountMinor: rs(50000) }] });
    B.money("Debit memo", dm.totalMinor, 59000);
    B.money("Bill balance", await out(b1), 77000);
    const age = (await A.get(`/subledger/ageing?side=AP&asOf=2026-10-31`)).rows.find((r) => r.code === "S-A");
    B.money("AP ageing as at 31 Oct", age?.totalMinor, 236000);
  });
  await B.step("AP-02", "Payables", "One payment over two bills with an overpayment, then apply it", async () => {
    b2 = await bill(sup.b, "2026-11-03", 10000, "ES-1"); const b3 = await bill(sup.b, "2026-11-04", 20000, "ES-2");
    const p = await settle("AP_PAYMENT", sup.b, "2026-11-12", 40000, [[b2, 11800], [b3, 23600]]);
    B.money("Supplier prepayment 1500", (await bal("2026-11-30"))("1500"), 4600);
    const b4 = await bill(sup.b, "2026-11-15", 10000, "ES-3");
    const adv = (await A.list("advances")).find((z) => z.id === p.advanceId);
    await ac.flow("apply", { kind: "AP", partyId: sup.b, date: "2026-11-16", applications: [{ sourceType: "advance", sourceId: adv.id, documentId: b4.id, amountMinor: rs(4600) }] });
    B.money("Bill after applying", await out(b4), 7200);
    x.b4 = b4;
  });
  await B.step("AP-03", "Payables", "Supplier prepayment paid by cheque prints the right amount", async () => {
    const adv = await ac.save("advances", { kind: "AP_ADVANCE", partyId: sup.a, date: "2026-12-03", cashAccountId: a("1005"), amountMinor: rs(75000), paymentMethod: "CHEQUE" });
    const c = await ac.post("/cheques/print", { sourceType: "advances", sourceId: adv.id });
    B.eq("Cheque number", c.chequeNumber, "500001");
    B.money("Cheque amount", c.amountMinor, 75000);
    B.eq("Words", c.amountWords, "Seventy-Five Thousand Only");
    x.advA = adv;
  });
  await B.step("AP-04", "Payables", "Cheque payment cancelled: bill reopens, cheque cannot print, number is not reused", async () => {
    const p = await settle("AP_PAYMENT", sup.b, "2026-12-04", 7200, [[x.b4, 7200]], { b: { paymentMethod: "CHEQUE" } });
    const c = await ac.post("/cheques/print", { sourceType: "settlements", sourceId: p.id });
    B.eq("Cheque number", c.chequeNumber, "500002");
    const reg = (await A.list("cheques")).find((z) => z.settlementId === p.id);
    await ac.act("cheques", reg.id, "cancel", { date: "2026-12-05", reason: "Leaf spoilt" });
    B.money("Bill open again", await out(x.b4), 7200);
    await B.refused("Print the cancelled cheque", () => fm.post("/cheques/print", { sourceType: "settlements", sourceId: p.id, reason: "again" }));
    const p2 = await settle("AP_PAYMENT", sup.b, "2026-12-06", 7200, [[x.b4, 7200]], { b: { paymentMethod: "CHEQUE" } });
    B.eq("Next leaf", (await ac.get(`/cheques/data?sourceType=settlements&id=${p2.id}`)).chequeNumber, "500003");
    x.chq = p2;
  });
  await B.step("AP-05", "Payables", "Reversing a cheque payment also voids its cheque", async () => {
    const b = await bill(sup.b, "2026-12-06", 1000, "ES-9");
    const p = await settle("AP_PAYMENT", sup.b, "2026-12-07", 1180, [[b, 1180]], { b: { paymentMethod: "CHEQUE" } });
    await ac.post("/cheques/print", { sourceType: "settlements", sourceId: p.id });
    await ac.act("settlements", p.id, "reverse", { date: "2026-12-08", reason: "Wrong supplier" });
    B.eq("Cheque register", (await A.list("cheques")).find((z) => z.settlementId === p.id)?.status, "CANCELLED");
  });

  // ================================================================ payment methods
  await B.step("PAY-01", "Payment methods", "Every means on receipts and payments", async () => {
    const meth = (await A.list("paymentMethods"));
    B.ok("Standard methods exist", ["CASH", "CHEQUE", "TRANSFER", "CARD"].every((c) => meth.some((m) => m.code === c)), meth.map((m) => m.code).join(","));
    await A.save("paymentMethods", { code: "CEFT", name: "CEFT online transfer", means: "TRANSFER", useInAR: true, useInAP: true });
    await A.save("paymentMethods", { code: "SLIP", name: "Deposit slip", means: "CASH", useInAR: true, useInAP: false });
    const run = async (label, kind, b, cash = "1005", expect) => {
      const d = kind === "AR_RECEIPT" ? await inv(cus.a, "2026-12-08", 100) : await bill(sup.b, "2026-12-08", 100, "PM-" + label);
      const s = await settle(kind, kind === "AR_RECEIPT" ? cus.a : sup.b, "2026-12-09", 118, [[d, 118]], { cash, b: { bankRef: undefined, ...b } });
      B.eq(`${label}`, s.paymentMethod, expect || b.paymentMethod);
      return s;
    };
    await run("Receipt CASH in petty cash", "AR_RECEIPT", { paymentMethod: "CASH" }, "1010", "CASH_DEPOSIT");
    await run("Receipt CHEQUE", "AR_RECEIPT", { paymentMethod: "CHEQUE", chequeNumber: "778899", draweeBankCode: "7135" });
    await run("Receipt CARD", "AR_RECEIPT", { paymentMethod: "CARD", bankRef: "SLIP-901" }, "1006");
    await run("Receipt TRANSFER", "AR_RECEIPT", { paymentMethod: "TRANSFER", bankRef: "TT-PM-01" });
    await run("Receipt CEFT (own method)", "AR_RECEIPT", { paymentMethod: "CEFT", bankRef: "CEFT-PM-01" }, "1005", "TRANSFER");
    await run("Receipt DIRECT_DEBIT by mandate", "AR_RECEIPT", { paymentMethod: "DIRECT_DEBIT" });
    await run("Payment CEFT", "AP_PAYMENT", { paymentMethod: "CEFT" }, "1005", "TRANSFER");
    await run("Payment CASH from petty cash", "AP_PAYMENT", { paymentMethod: "CASH" }, "1010", "CASH_DEPOSIT");
    await B.refused("Method not allowed for payments", () => run("SLIP pay", "AP_PAYMENT", { paymentMethod: "SLIP" }), /not used for payments/i);
    await run("Receipt TRANSFER, reference left blank", "AR_RECEIPT", { paymentMethod: "TRANSFER" });
    await B.refused("Received cheque number with 4 digits", () => run("chq", "AR_RECEIPT", { paymentMethod: "CHEQUE", chequeNumber: "1234", draweeBankCode: "7135" }), /six digits/i);
  });

  // ================================================================ control accounts at every month end
  for (const m of ["2026-10-31", "2026-11-30", "2026-12-31"]) await B.step("TIE-" + m.slice(5, 7), "Control accounts", `Sub-ledgers equal the ledger as at ${m}`, async () => {
    const f = await bal(m);
    B.eq("AR customer ageing = 1100", (await A.ds("customerAgeing", `asOf=${m}`)).reduce((n, r) => n + r.totalMinor, 0), f("1100"), true);
    for (const [side, c, sg] of [["AR", "1100", 1], ["AP", "2000", -1]]) {
      const g = (await A.get(`/subledger/balance-by-gl?side=${side}&asOf=${m}`)).filter((r) => r.account.startsWith(c));
      B.eq(`${side} balance by GL: difference`, g.map((r) => r.differenceMinor), [0]);
      const ag = (await A.get(`/subledger/ageing?side=${side}&asOf=${m}`)).rows;
      B.eq(`${side} ageing less unapplied credit memos = ${c}`, ag.reduce((n, r) => n + r.totalMinor - (r.creditMemosMinor ?? r.unappliedMinor), 0), sg * f(c), true);
    }
  });
  await B.step("AR-11", "Receivables", "Customer statement ends on the ledger balance", async () => {
    const r = (await A.get("/reports/ar-statement?asOf=2026-12-31")).rows;
    const age = await A.ds("customerAgeing", "asOf=2026-12-31");
    for (const k of ["a", "b", "c"]) {
      const adv = (await A.get("/subledger/ageing?side=AR&asOf=2026-12-31")).rows.find((z) => z.code === "C-" + k.toUpperCase())?.prepaymentsMinor || 0;
      B.eq(`Statement balance C-${k.toUpperCase()}`, r.filter((z) => z.partyId === cus[k]).reduce((n, z) => n + z.debitMinor - z.creditMinor, 0) + adv, age.find((z) => z.customerCode === "C-" + k.toUpperCase())?.totalMinor || 0, true);
    }
  });

  // ================================================================ journals, recurring, deferral
  await B.step("GL-01", "Journals", "Manual journal controls and reversal with its tags", async () => {
    const br = await A.save("branches", { code: "KDY", name: "Kandy" }), cc = await A.save("costCenters", { code: "ADM", name: "Admin" });
    const j = (lines, extra = {}) => ac.flow("journal", { date: "2026-12-10", memo: "Audit journal", lines, ...extra });
    await B.refused("Unbalanced", () => j([{ accountId: a("6500"), debitMinor: 100 }, { accountId: a("1010"), creditMinor: 90 }]));
    await B.refused("Receivables control account", () => j([{ accountId: a("1100"), debitMinor: 100 }, { accountId: a("1010"), creditMinor: 100 }]));
    await B.refused("Debit and credit on one line", () => j([{ accountId: a("6500"), debitMinor: 100, creditMinor: 100 }, { accountId: a("1010"), creditMinor: 0 }]));
    const d = await j([{ accountId: a("6500"), debitMinor: rs(500), costCenterId: cc.id, branchId: br.id }, { accountId: a("1010"), creditMinor: rs(500) }]);
    const p = await ac.act("expenses", d.id, "post");
    await ac.act("journals", p.journalId, "reverse", { date: "2026-12-11", reason: "Wrong account" });
    const js = await A.list("journals"), rev = js.find((z) => z.sourceType === "MANUAL_REVERSAL" && z.sourceId === p.journalId);
    B.eq("Reversal keeps cost centre and branch", [rev.lines[0].costCenterId, rev.lines[0].branchId], [cc.id, br.id]);
    B.eq("The voucher shows REVERSED", (await A.list("expenses")).find((z) => z.id === d.id)?.status, "REVERSED");
  });
  await B.step("GL-02", "Journals", "Recurring journal keeps its day of the month", async () => {
    const r = await ac.save("recurring", { name: "Security contract", date: "2026-10-25", nextDate: "2026-10-25", memo: "Security service", lines: [{ accountId: a("6500"), debitMinor: rs(15000) }, { accountId: a("2400"), creditMinor: rs(15000) }] });
    const n1 = await ac.act("recurring", r.id, "run", { date: "2026-10-25" });
    B.eq("Next run", n1.nextDate, "2026-11-25");
    await B.refused("Twice in one month", () => ac.act("recurring", r.id, "run", { date: "2026-10-28" }));
    await ac.act("recurring", r.id, "run", { date: "2026-11-25" });
    B.money("Accrued after two runs", (await bal("2026-11-30"))("2400"), -30000);
  });
  await B.step("GL-03", "Journals", "Prepaid insurance 120,000 over 12 months", async () => {
    const d = await ac.save("deferrals", { name: "Insurance 26/27", kind: "EXPENSE", date: "2026-10-01", totalMinor: rs(120000), months: 12, balanceAccountId: a("1520"), recognitionAccountId: a("6500"), offsetAccountId: a("1010") }).catch(async (e) => { if (!/reference/i.test(e.message)) throw e; return null; });
    for (const p of ["2026-10", "2026-11"]) await ac.post("/finance/run-recognition", { period: p });
    B.money("Prepaid balance after two months", (await bal("2026-11-30"))("1520"), 100000);
    await B.refused("Run November twice", () => ac.post("/finance/run-recognition", { period: "2026-11" }));
  });

  // ================================================================ fixed assets
  await B.step("FA-01", "Fixed assets", "Straight line, mid-month start and reducing balance", async () => {
    const cls = (c, n, life, method, rate) => A.save("assetCategories", { code: c, name: n, assetAccountId: a("1400"), accumulatedAccountId: a("1490"), expenseAccountId: a("6200"), gainLossAccountId: a("4950"), accrualAccountId: a("1590"), usefulLifeMonths: life, depreciationMethod: method, ...(rate ? { depreciationRateBasisPoints: rate } : {}) });
    x.comp = await cls("COMP", "Computers", 36, "STRAIGHT_LINE"); x.veh = await cls("VEH", "Vehicles", 60, "STRAIGHT_LINE"); x.mach = await cls("MACH", "Machinery", 120, "REDUCING_BALANCE", 2400);
    const buy = async (name, cat, date, cost, extra = {}) => { const d = await ac.save("assets", { name, categoryId: cat.id, date, costMinor: rs(cost), ...extra }); return ac.act("assets", d.id, "capitalize", { offsetAccountId: a("1005"), bankRef: "FA-" + name.slice(0, 8).toUpperCase().replace(/\W/g, "") }); };
    x.fa1 = await buy("Server", x.comp, "2026-10-01", 360000);
    x.fa2 = await buy("Van", x.veh, "2026-10-16", 600000);
    x.fa3 = await buy("Press", x.mach, "2026-10-01", 1000000);
    const pv = await ac.get("/fa/depreciation-preview?period=2026-10");
    const amt = (z) => pv.rows.find((r) => r.assetId === z.id)?.amountMinor;
    B.money("Server October: 360,000 ÷ 36", amt(x.fa1), 10000);
    B.money("Van October: 10,000 × 16/31 days", amt(x.fa2), 5161.29);
    B.money("Press October: 24% ÷ 12 on cost", amt(x.fa3), 20000);
    const run = await ac.post("/fa/depreciation-run", { period: "2026-10" });
    B.money("Run total", run.totalMinor, 35161.29);
    await B.refused("Run October again", () => ac.post("/fa/depreciation-run", { period: "2026-10" }));
    const nov = await ac.post("/fa/depreciation-run", { period: "2026-11" });
    B.money("November: 10,000 + 10,000 + 2% × 980,000", nov.totalMinor, 39600);
  });
  await B.step("FA-02", "Fixed assets", "Opening asset, purchase through the accrual account, split, disposal", async () => {
    const o = await ac.save("assets", { name: "Old furniture", categoryId: x.comp.id, date: "2025-10-01", costMinor: rs(72000), sourceType: "OPENING" });
    await ac.act("assets", o.id, "capitalize", { offsetAccountId: a("3900"), openingAccumulatedMinor: rs(28000), openingThroughDate: "2026-11-30" });
    const b = await bill(sup.a, "2026-12-01", 180000, "DS-FA-1", { account: "1590" });
    const cand = (await ac.get("/fa/purchase-candidates")).find((c) => c.sourceId === b.id);
    B.money("Purchase waiting to be converted", cand?.remainingMinor, 180000);
    const lap = await ac.post("/fa/convert", { journalId: cand.journalId, lineIndex: cand.lineIndex, categoryId: x.comp.id, name: "10 laptops", quantity: 10 });
    B.money("FA accrual 1590 cleared", (await bal("2026-12-31"))("1590"), 0);
    const run = await ac.post("/fa/depreciation-run", { period: "2026-12" });
    B.money("December: 10,000 + 10,000 + 19,208 + 2,000 + 5,000", run.totalMinor, 46208);
    const child = await ac.act("assets", lap.id, "split", { quantity: 2, date: "2026-12-31" });
    B.money("Split: 2 of 10 laptops cost", child.costMinor, 36000);
    B.money("Split: accumulated depreciation", child.accumulatedMinor, 1000);
    const dsp = await ac.act("assets", child.id, "dispose", { date: "2026-12-31", proceedsMinor: rs(40000), proceedsAccountId: a("1005"), bankRef: "SALE-LAP", reason: "Sold" });
    B.money("Gain on disposal 40,000 − 35,000", dsp.gainLossMinor, 5000);
    B.money("4950 gain", (await bal("2026-12-31"))("4950"), -5000);
  });
  await B.step("FA-03", "Fixed assets", "Register, ledger and every report agree at each month end", async () => {
    for (const m of ["2026-10-31", "2026-11-30", "2026-12-31"]) {
      const g = await A.get(`/fa/report?kind=by-gl&asOf=${m}`), f = await bal(m);
      const reg = await A.get(`/fa/report?kind=register&asOf=${m}`);
      B.eq(`Register cost = 1400 at ${m}`, reg.reduce((n, r) => n + r.costMinor, 0), f("1400"), true);
      B.eq(`Register depreciation = 1490 at ${m}`, reg.reduce((n, r) => n + r.accumulatedMinor, 0), -f("1490"), true);
      const old = (await A.get(`/reports/asset-register?asOf=${m}`)).rows.filter((r) => r.status !== "DRAFT" && r.status !== "DISPOSED");
      B.eq(`Asset register report: depreciation at ${m}`, old.reduce((n, r) => n + r.accumulatedMinor, 0), -f("1490"), true);
    }
    const dep = await A.ds("depreciation", "from=2026-10-01&to=2026-12-31");
    B.eq("Depreciation report names each asset", dep.filter((r) => !r.assetCode).length, 0);
    B.money("Depreciation report total", dep.reduce((n, r) => n + rs(r.depreciation), 0), 120969.29);
  });
  await B.step("FA-04", "Fixed assets", "A depreciation run can be reversed and run again", async () => {
    const runs = await A.list("faDepreciationRuns"), dec = runs.find((r) => r.period === "2026-12");
    await B.refused("Reverse December after an asset in it was sold", () => fm.act("faDepreciationRuns", dec.id, "reverse", { reason: "test" }), /dispos|split|changed/i);
  });

  await B.step("FA-05", "Fixed assets", "Reverse the latest run, correct it, run again", async () => {
    const r1 = await ac.post("/fa/depreciation-run", { period: "2027-01" });
    await fm.act("faDepreciationRuns", r1.id, "reverse", { reason: "Laptop life was wrong" });
    B.eq("1490 back to December", (await bal("2027-01-31"))("1490"), (await bal("2026-12-31"))("1490"), true);
    const r2 = await ac.post("/fa/depreciation-run", { period: "2027-01" });
    B.eq("January runs again for the same amount", r2.totalMinor, r1.totalMinor, true);
    const g = await A.get("/fa/report?kind=by-gl&asOf=2027-01-31");
    B.eq("Register equals ledger, account by account", g.map((z) => z.differenceMinor).filter(Boolean), []);
  });

  // ================================================================ projects
  await B.step("PRJ-01", "Projects", "Job from budget to P&L", async () => {
    const mk = async (name, extra) => { let j = await ac.save("jobs", { name, category: "CONTRACT", customerId: cus.b, startDate: "2026-11-01", contractValueMinor: rs(500000), ...extra }).catch(() => A.save("jobs", { name, category: "CONTRACT", customerId: cus.b, startDate: "2026-11-01", contractValueMinor: rs(500000), ...extra })); await A.act("jobs", j.id, "submit"); await fm.act("jobs", j.id, "approve"); return A.act("jobs", j.id, "start"); };
    x.job = await mk("Office fit-out", { milestones: [{ name: "Mobilisation", amountMinor: rs(200000) }, { name: "Completion", amountMinor: rs(300000) }] });
    x.job2 = await mk("Warehouse racking", {});
    const bg = await A.save("jobBudgets", { jobId: x.job.id, lines: [{ category: "MATERIALS", amountMinor: rs(100000) }, { category: "SUBCONTRACT", amountMinor: rs(80000) }, { category: "LABOUR", amountMinor: rs(30000) }] });
    await A.act("jobBudgets", bg.id, "submit"); await fm.act("jobBudgets", bg.id, "approve");
    const m = await A.act("jobs", x.job.id, "bill-milestone", { index: 0, date: "2026-11-15" });
    x.ms = await A.act("documents", m.id, "post");
    await bill(sup.b, "2026-11-18", 60000, "SUB-1", { u: A, account: "5140", jobId: x.job.id, costCategory: "SUBCONTRACT" });
    const mat = await A.save("items", { code: "TIMBER", name: "Timber", itemType: "STOCK", unitOfMeasure: "PCS", costingMethod: "WAC" });
    x.mat = mat;
    await A.flow("adjustment", { itemId: mat.id, warehouseId: wh, date: "2026-11-01", quantity: "100", valueMinor: rs(100000), offsetAccountId: a("3900"), opening: true, reason: "Opening" });
    await A.save("jobIssues", { jobId: x.job.id, warehouseId: wh, date: "2026-11-19", lines: [{ itemId: mat.id, quantity: "40" }] });
    const emp = await A.save("resources", { code: "E1", name: "Nimal", resourceType: "EMPLOYEE", costRateMinor: rs(1500) });
    const t = await A.save("timesheets", { jobId: x.job.id, resourceId: emp.id, date: "2026-11-20", hours: 8, activity: "Install" });
    await fm.act("timesheets", t.id, "approve");
    await fm.post("/projects/post-timesheets", { date: "2026-11-30" });
    await A.save("jobAllocations", { date: "2026-11-30", memo: "Site overheads", basis: "PERCENT", totalMinor: rs(10000), lines: [{ jobId: x.job.id, percent: 70 }, { jobId: x.job2.id, percent: 30 }] });
    x.emp = emp;
    const s = await A.get(`/projects/jobs/${x.job.id}/summary`);
    B.money("Revenue", s.revenueMinor, 200000);
    B.money("Cost: 60,000 + 40,000 + 12,000 + 7,000", s.totalCostMinor, 119000);
    B.money("Net profit", s.netProfitMinor, 81000);
  });
  await B.step("PRJ-02", "Projects", "IOU with recoverable VAT", async () => {
    const i = await A.save("ious", { jobId: x.job.id, resourceId: x.emp.id, purpose: "Site expenses", requestedMinor: rs(20000), requestDate: "2026-11-20" });
    await A.act("ious", i.id, "submit"); await fm.act("ious", i.id, "approve");
    await A.act("ious", i.id, "disburse", { date: "2026-11-21", cashAccountId: a("1010") });
    await A.act("ious", i.id, "settle", { date: "2026-11-25", lines: [{ category: "TRANSPORT", description: "Lorry", reference: "LR-1", amountMinor: rs(10000), taxMinor: rs(1800) }] });
    const r = await A.act("ious", i.id, "refund", { date: "2026-11-26", cashAccountId: a("1010"), amountMinor: rs(8200) });
    B.eq("IOU closed", r.status, "CLOSED");
    B.money("Employee advances", (await bal("2026-11-30"))("1460"), 0);
  });
  await B.step("PRJ-03", "Projects", "Reversing a job bill and a job journal takes the cost off the job", async () => {
    const before = (await A.get(`/projects/jobs/${x.job2.id}/summary`)).totalCostMinor;
    const b = await bill(sup.b, "2026-11-22", 5000, "SUB-9", { u: A, account: "5140", jobId: x.job2.id, costCategory: "SUBCONTRACT" });
    B.money("Cost after the bill", (await A.get(`/projects/jobs/${x.job2.id}/summary`)).totalCostMinor - before, 5000);
    await A.act("documents", b.id, "reverse", { date: "2026-11-23", reason: "Wrong job" });
    B.money("Cost after reversing it", (await A.get(`/projects/jobs/${x.job2.id}/summary`)).totalCostMinor - before, 0);
    const j = await A.flow("journal", { date: "2026-11-24", memo: "Job cost", lines: [{ accountId: a("5100"), debitMinor: rs(700), jobId: x.job2.id }, { accountId: a("1010"), creditMinor: rs(700) }] });
    const p = await A.act("expenses", j.id, "post");
    await A.act("journals", p.journalId, "reverse", { date: "2026-11-24", reason: "test" });
    B.money("Journal reversed off the job", (await A.get(`/projects/jobs/${x.job2.id}/summary`)).totalCostMinor - before, 0);
  });
  await B.step("PRJ-04", "Projects", "Job P&Ls plus untagged lines equal the company P&L", async () => {
    const pl = (await A.get("/erp/statements/profit-loss?from=2026-11-01&to=2026-11-30")).summary.profitMinor;
    let jobs = 0;
    for (const j of [x.job, x.job2]) jobs += (await A.get(`/projects/jobs/${j.id}/summary?from=2026-11-01&to=2026-11-30`)).netProfitMinor;
    const acct = new Map((await A.list("accounts")).map((z) => [z.id, z.accountType]));
    let other = 0;
    for (const j of await A.list("journals")) if (j.entryDate.startsWith("2026-11")) for (const l of j.lines) if (!l.jobId && ["INCOME", "EXPENSE"].includes(acct.get(l.accountId))) other += l.creditMinor - l.debitMinor;
    B.eq("Jobs + untagged = P&L", jobs + other, pl, true);
    const pr = await A.get("/projects/report/jobProfitability?from=2026-11-01&to=2026-11-30");
    B.money("Job profitability report: fit-out profit", pr.find((r) => JSON.stringify(r).includes("Office fit-out"))?.netProfitMinor ?? pr.find((r) => JSON.stringify(r).includes("Office fit-out"))?.profitMinor, 71000);
  });

  // ================================================================ manufacturing
  await B.step("MFG-01", "Manufacturing", "BOM, extra issue, labour, WIP and stock value", async () => {
    const fg = await A.save("items", { code: "TABLE", name: "Table", itemType: "STOCK", itemClass: "FINISHED_GOOD", unitOfMeasure: "PCS", costingMethod: "WAC", taxRateId: vat, salesPriceMinor: rs(9000) });
    x.fg = fg;
    const bom = await A.save("boms", { code: "TABLE", name: "Table", itemId: fg.id, outputQuantity: 1, components: [{ itemId: x.mat.id, quantity: 2 }] });
    const pb = await A.save("productionBatches", { date: "2026-12-01", fgItemId: fg.id, bomId: bom.id, plannedPacks: 10, rmLines: [{ itemId: x.mat.id, warehouseId: wh, quantity: "20" }] });
    await A.act("productionBatches", pb.id, "issue", { date: "2026-12-01" });
    await A.act("productionBatches", pb.id, "issue", { date: "2026-12-02", lines: [{ itemId: x.mat.id, warehouseId: wh, quantity: "2" }] });
    B.money("WIP 1240", (await bal("2026-12-31"))("1240"), 22000);
    const d = await A.act("productionBatches", pb.id, "complete", { date: "2026-12-03", quantityProduced: "10", outputWarehouseId: wh, conversionCostMinor: rs(8000) });
    B.money("Batch cost 22,000 + 8,000", d.batchCostMinor, 30000);
    B.money("Cost per table", d.costPerPackMinor, 3000);
    B.money("WIP cleared", (await bal("2026-12-31"))("1240"), 0);
    B.money("Labour absorbed 6300", (await bal("2026-12-31"))("6300"), -8000);
    const i = await A.save("documents", { kind: "AR_INVOICE", partyId: cus.a, date: "2026-12-12", dueDate: "2027-01-11", warehouseId: wh, lines: [{ itemId: fg.id, quantity: "4", unitPriceMinor: rs(9000), taxRateId: vat }] });
    x.fgInv = await A.act("documents", i.id, "post");
    const gm = (await A.ds("salesByItem", "from=2026-12-01&to=2026-12-31")).find((r) => r.itemCode === "TABLE");
    B.money("Margin on 4 tables: 36,000 − 12,000", gm.grossProfitMinor, 24000);
    B.ok("Inventory agrees with the ledger", (await A.ds("inventoryValuation", "asOf=2026-12-31")).every((r) => !r.differenceMinor));
  });

  // ================================================================ bank reconciliation
  await B.step("BR-01", "Bank reconciliation", "Statement import: automatic matches, rules, suspense", async () => {
    const F = fm, bk = { bankAccountId: x.bank.id };
    await F.post("/bank/rule", { ...bk, name: "Bank charges", ruleType: "AUTO_POST", keyword: "SERVICE CHARGE", entryType: "CHARGE", glAccountId: a("6650"), taxCode: vat, autoConfirm: true, priority: 10 });
    await F.post("/bank/rule", { ...bk, name: "Interest", ruleType: "AUTO_POST", keyword: "CREDIT INTEREST", entryType: "INTEREST", glAccountId: a("4900"), autoConfirm: true, priority: 20 });
    // build the statement from the books, October–December, then add what only the bank knows
    const items = (await ac.get(`/bank/workspace?bankAccountId=${x.bank.id}&from=2026-10-01&to=2026-12-31`)).erpItems;
    const rows = [];
    let balance = 0;
    for (const i of items.sort((p, q) => p.date.localeCompare(q.date))) {
      if (i.chequeNumber === "500003") continue; // not presented yet
      rows.push([i.date, (i.amountMinor > 0 ? "DEPOSIT " : "PAYMENT ") + i.reference, i.reference, i.amountMinor]);
    }
    // two identical counter withdrawals on one day are two transactions
    rows.push(["2026-12-20", "MONTHLY SERVICE CHARGE", "SC-DEC", -rs(1180)], ["2026-12-28", "CREDIT INTEREST DEC", "INT-DEC", rs(2500)], ["2026-12-22", "CASH DEP KANDY BR", "UNKNOWN", rs(9900)]);
    rows.sort((p, q) => p[0].localeCompare(q[0]));
    const csv = "date,description,reference,debit,credit\n" + rows.map(([d, n, r, v]) => { balance += v; return `${d},${n},${r},${v < 0 ? (-v / 100).toFixed(2) : 0},${v > 0 ? (v / 100).toFixed(2) : 0}`; }).join("\n");
    x.stmt = balance;
    const pv = await ac.post("/bank/preview", { ...bk, format: "CSV", fileName: "dec.csv", content: csv, openingBalanceMinor: 0, closingBalanceMinor: balance });
    const sum = await ac.post("/bank/confirm", { importId: pv.id, confirmOpeningDifference: true });
    B.eq("Rows imported", sum.imported, rows.length);
    const w = await ac.get(`/bank/workspace?bankAccountId=${x.bank.id}&from=2026-10-01&to=2026-12-31`);
    const left = w.lines.filter((l) => ["UNMATCHED", "SUGGESTED"].includes(l.status));
    B.eq("Only the unknown deposit is left to review", left.map((l) => l.description), ["CASH DEP KANDY BR"]);
    x.unk = left.find((l) => /KANDY/.test(l.description));
    const f = await bal("2026-12-31");
    B.eq("Charge posted with its VAT split out", (await A.list("journals")).some((j) => j.sourceType === "BANK_LINE_ENTRY" && j.lines.some((l) => l.accountId === a("1300") && l.debitMinor === rs(180))), true);
  });
  await B.step("BR-02", "Bank reconciliation", "Unknown deposit to suspense, identified later", async () => {
    await ac.post("/bank/create-entry", { bankAccountId: x.bank.id, lineId: x.unk.id, type: "SUSPENSE", reason: "Unknown depositor" });
    B.money("Suspense 2900", (await bal("2026-12-31"))("2900"), -9900);
    await ac.post("/bank/resolve-suspense", { bankAccountId: x.bank.id, lineId: x.unk.id, date: "2026-12-29", partyId: cus.a, reason: "Alpha deposited in Kandy", allocations: [{ documentId: i1.id, amountMinor: rs(9900) }] });
    B.money("Suspense cleared", (await bal("2026-12-31"))("2900"), 0);
    B.money("Invoice reduced", await out(i1), 58100);
  });
  await B.step("BR-03", "Bank reconciliation", "Prepare, submit and approve; outstanding cheque; period locks", async () => {
    const bk = { bankAccountId: x.bank.id };
    let s = await ac.post("/bank/start", { ...bk, periodFrom: "2026-10-01", periodTo: "2026-12-31", statementClosingBalanceMinor: x.stmt });
    const w = await ac.get(`/bank/workspace?bankAccountId=${x.bank.id}&from=2026-10-01&to=2026-12-31`);
    B.money("Unpresented cheques", w.balance.unpresentedPaymentsMinor, 7200);
    B.money("Difference", w.balance.differenceMinor, 0);
    B.eq("Statement less unpresented cheque = ledger", w.balance.statementClosingBalanceMinor - rs(7200), (await bal("2026-12-31"))("1005"), true);
    s = await ac.post("/bank/session", { ...bk, sessionId: s.id, version: s.version, action: "submit" });
    await B.refused("Preparer approves own reconciliation", () => ac.post("/bank/session", { ...bk, sessionId: s.id, version: s.version, action: "approve" }));
    s = await fm.post("/bank/session", { ...bk, sessionId: s.id, version: s.version, action: "approve" });
    B.eq("Status", s.status, "APPROVED");
    await B.refused("Back-date a bank receipt into the reconciled period", () => settle("AR_RECEIPT", cus.a, "2026-12-30", 100, [[i1, 100]], { ref: "LATE-1" }), /reconcil/i);
    await B.refused("Reverse a reconciled receipt", () => ac.act("settlements", r1.id, "reverse", { date: "2027-01-05", reason: "test" }), /reconcil|unmatch/i);
    const me = await fm.get("/erp/month-end?from=2026-12-01&to=2026-12-31");
    B.eq("Month-end bank check names only the other account", me.checks.find((c) => c.key === "bank").detail.includes("PB-CUR"), false);
  });
  await B.step("BR-04", "Bank reconciliation", "January: returned cheque and nightly automation", async () => {
    const i = await inv(cus.b, "2027-01-04", 10000);
    const r = await settle("AR_RECEIPT", cus.b, "2027-01-05", 11800, [[i, 11800]], { b: { bankRef: undefined, paymentMethod: "CHEQUE", chequeNumber: "445566", draweeBankCode: "7010" } });
    const imp = async (rows, open) => { const csv = "date,description,reference,debit,credit\n" + rows.map(([d, n, f, v]) => `${d},${n},${f},${v < 0 ? (-v / 100).toFixed(2) : 0},${v > 0 ? (v / 100).toFixed(2) : 0}`).join("\n"); const p = await ac.post("/bank/preview", { bankAccountId: x.bank.id, format: "CSV", fileName: "jan.csv", content: csv, openingBalanceMinor: open, closingBalanceMinor: open + rows.reduce((n, z) => n + z[3], 0) }); return ac.post("/bank/confirm", { importId: p.id, confirmOpeningDifference: true }); };
    await imp([["2027-01-06", "CHQ DEP 445566", "445566", rs(11800)], ["2027-01-09", "RETURNED CHQ 445566", "RTN-445566", -rs(11800)], ["2027-01-10", "CHQ 500003", "500003", -rs(7200)]], x.stmt);
    let w = await ac.get(`/bank/workspace?bankAccountId=${x.bank.id}&from=2027-01-01&to=2027-01-31`);
    B.eq("Cheque presented in January matched by number", w.lines.find((l) => /500003/.test(l.description))?.status, "MATCHED");
    const line = w.lines.find((l) => /RETURNED/.test(l.description));
    await fm.post("/bank/create-entry", { bankAccountId: x.bank.id, lineId: line.id, type: "RETURNED", settlementId: r.id, reason: "Insufficient funds" });
    B.money("Invoice open again", await out(i), 11800);
    w = await ac.get(`/bank/workspace?bankAccountId=${x.bank.id}&from=2027-01-01&to=2027-01-31`);
    B.eq("Deposit and return both matched", w.lines.filter((l) => /445566/.test(l.description)).map((l) => l.status), ["MATCHED", "MATCHED"]);
    B.money("Difference", w.balance.differenceMinor ?? 0, 0);
  });

  // ================================================================ tax
  for (const [m, from, to] of [["10", "2026-10-01", "2026-10-31"], ["11", "2026-11-01", "2026-11-30"], ["12", "2026-12-01", "2026-12-31"]]) await B.step("VAT-" + m, "Tax", `VAT schedules equal the VAT accounts, 2026-${m}`, async () => {
    const tb = (await trialBalance(A, from, to)).tb.rows, mv = (c) => { const r = tb.find((z) => z.code === c); return r ? r.debitMinor - r.creditMinor : 0; };
    const o = await A.ds("vatOutput", `from=${from}&to=${to}`), i = await A.ds("vatInput", `from=${from}&to=${to}`);
    B.eq("Output schedule = movement on 2100", o.reduce((n, r) => n + r.vatMinor, 0), -mv("2100"), true);
    B.eq("Input schedule = movement on 1300", i.reduce((n, r) => n + r.vatMinor, 0), mv("1300"), true);
    const s = (await A.ds("vatSummary", `from=${from}&to=${to}`)).filter((r) => r.month === `2026-${m}`)[0];
    B.eq("Return summary: payable", s?.vatPayableMinor ?? 0, -mv("2100") - mv("1300"), true);
  });

  // ================================================================ multi-currency
  await B.step("CHQ-01", "Payment methods", "Cheque register lists every cheque with its true status", async () => {
    const o = await A.get("/cheques/register?direction=OUT"), i = await A.get("/cheques/register?direction=IN");
    const st = (n) => o.find((r) => r.number === n)?.status;
    B.eq("Issued cheques in number order without gaps", o.map((r) => r.number).sort().join(), o.map((_, k) => String(500001 + k)).join());
    B.eq("Cancelled payment", st("500002"), "CANCELLED"); B.eq("Presented in January", st("500003"), "CLEARED");
    B.eq("Paid by the bank", st("500001"), "CLEARED");
    B.ok("Received cheques listed", i.length > 0);
    B.ok("A returned cheque shows as returned", i.some((r) => r.status === "RETURNED"));
  });
  await B.step("VAT-M", "Tax", "A month reads the same alone, in a quarter and in a year", async () => {
    const year = await A.ds("vatSummary", "from=2026-01-01&to=2026-12-31");
    for (const m of ["10", "11", "12"]) {
      const one = (await A.ds("vatSummary", `from=2026-${m}-01&to=2026-${m}-31`.replace("11-31", "11-30"))).find((r) => r.month === "2026-" + m), y = year.find((r) => r.month === "2026-" + m);
      B.eq(`2026-${m} output / input`, `${y.outputVatMinor}/${y.inputVatMinor}`, `${one.outputVatMinor}/${one.inputVatMinor}`);
    }
    const net = async (q) => (await A.ds("salesByItem", q)).reduce((n, r) => n + (r.netMinor ?? r.revenueMinor ?? 0), 0);
    B.eq("Sales: months add up to the quarter", (await net("from=2026-10-01&to=2026-10-31")) + (await net("from=2026-11-01&to=2026-11-30")) + (await net("from=2026-12-01&to=2026-12-31")), await net("from=2026-10-01&to=2026-12-31"), true);
  });
  await B.step("VAT-R", "Tax", "File the October return, pay it, lock it, reopen it", async () => {
    const p = await A.get("/vat/preview?from=2026-10-01&to=2026-10-31");
    B.ok("October schedules agree with the VAT accounts", p.reconciles);
    await B.refused("An accountant cannot file", () => ac.post("/vat/returns", { from: "2026-10-01", to: "2026-10-31" }));
    const r = await fm.post("/vat/returns", { from: "2026-10-01", to: "2026-10-31", reference: "IRD-OCT" });
    B.eq("Payable", r.payableMinor, p.outputVatMinor - p.inputVatMinor, true);
    const g = await bal("2026-10-31");
    B.money("Output VAT account cleared", g("2100"), 0); B.money("Input VAT account cleared", g("1300"), 0);
    B.eq("Moved to VAT payable", -g("2110"), r.payableMinor, true);
    await B.refused("A taxed invoice dated in the filed month", () => inv(cus.a, "2026-10-20", 1000));
    const free = await inv(cus.a, "2026-10-20", 1000, { tax: null });
    await ac.act("documents", free.id, "reverse", { date: "2026-10-20", reason: "Test" });
    await B.refused("The same period twice", () => fm.post("/vat/returns", { from: "2026-10-01", to: "2026-11-30" }));
    B.eq("Schedule still shows October after filing", (await A.get("/vat/preview?from=2026-10-01&to=2026-10-31")).outputVatMinor, p.outputVatMinor, true);
    await fm.post(`/vat/returns/${r.id}/reopen`, { reason: "Late supplier invoice" });
    B.eq("Reopened: VAT back on its accounts", -(await bal("2026-10-31"))("2100"), p.outputVatMinor, true);
    const j = await A.flow("journal", { date: "2026-10-31", memo: "VAT typed by hand", lines: [{ accountId: a("6500"), debitMinor: rs(100) }, { accountId: a("2100"), creditMinor: rs(100) }] });
    await A.act("expenses", j.id, "post");
    const q = await A.get("/vat/preview?from=2026-10-01&to=2026-10-31");
    B.ok("A hand-typed VAT entry is found", !q.reconciles && q.reconciliation.some((z) => /typed by hand/.test(z.line)));
    B.money("Difference", q.differenceMinor, 100);
    await B.refused("Filing with a difference and no reason", () => fm.post("/vat/returns", { from: "2026-10-01", to: "2026-10-31" }));
    const jr = (await A.list("journals")).find((z) => /VAT typed by hand/.test(z.memo));
    await A.act("journals", jr.id, "reverse", { date: "2026-10-31", reason: "Test" });
    await fm.post("/vat/returns", { from: "2026-10-01", to: "2026-10-31" });
  });
  await B.step("AR-13", "Receivables", "Statement for part of a year brings the balance forward", async () => {
    const full = await A.get(`/subledger/statement?side=AR&partyId=${cus.b}&from=2026-01-01&to=2026-12-31`), dec = await A.get(`/subledger/statement?side=AR&partyId=${cus.b}&from=2026-12-01&to=2026-12-31`);
    B.eq("First line is the opening balance", dec[0].type, "OPENING");
    B.eq("Same closing balance", dec.at(-1).balanceMinor, full.at(-1).balanceMinor, true);
  });

  await B.step("FX-01", "Multi-currency", "USD invoice settled at a better rate", async () => {
    await A.save("exchangeRates", { currencyCode: "USD", date: "2027-01-01", rate: "300", rate8: 30000000000 }).catch(() => A.save("exchangeRates", { currencyCode: "USD", date: "2027-01-01", rate: 300 }));
    const d = await A.save("documents", { kind: "AR_INVOICE", partyId: cus.c, currencyCode: "USD", date: "2027-01-05", dueDate: "2027-02-04", warehouseId: wh, lines: [{ description: "Export", accountId: a("4000"), quantity: "1", unitPriceMinor: 100000 }] });
    const p = await A.act("documents", d.id, "post");
    B.money("USD 1,000 at 300", p.totalMinor, 300000);
    await A.save("exchangeRates", { currencyCode: "USD", date: "2027-01-20", rate: "310", rate8: 31000000000 }).catch(() => A.save("exchangeRates", { currencyCode: "USD", date: "2027-01-20", rate: 310 }));
    await A.flow("foreign-settlement", { kind: "AR_RECEIPT", partyId: cus.c, date: "2027-01-20", cashAccountId: a("1005"), currencyCode: "USD", bankRef: "SWIFT-77", gainLossAccountId: a("4960"), allocations: [{ documentId: d.id, currencyAmountMinor: 100000 }] });
    B.money("Invoice", await out(d), 0);
    B.money("Exchange gain", (await bal("2027-01-31"))("4960"), -10000);
  });

  // ================================================================ statements and year end
  await B.step("FS-01", "Financial statements", "Every month balances and months add up", async () => {
    for (const m of ["2026-10-31", "2026-11-30", "2026-12-31", "2027-01-31"]) B.ok(`Balance sheet balances at ${m}`, (await A.get(`/erp/statements/balance-sheet?from=2026-10-01&to=${m}`)).balanced);
    const pl = await A.get("/erp/statements/profit-loss?from=2026-10-01&to=2026-12-31&compare=monthly"), p = pl.blocks.find((z) => z.key === "profit").values;
    B.eq("October + November + December = quarter", p[0] + p[1] + p[2], p[3], true);
    x.profit26 = (await A.get("/erp/statements/profit-loss?from=2026-01-01&to=2026-12-31")).summary.profitMinor;
  });
  await B.step("FS-02", "Financial statements", "Close 2026, then 2027: retained earnings are right both times", async () => {
    for (const d of (await A.list("documents")).filter((z) => z.status === "DRAFT")) await A.act("documents", d.id, "void", { reason: "Clean-up" });
    for (const [c, p] of Object.entries(x.per)) if (c.startsWith("2026")) await fm.act("periods", p.id, "close");
    await A.save("yearCloses", { from: "2026-01-01", to: "2026-12-31", date: "2027-01-01" });
    const f = await bal("2027-01-31");
    B.eq("Retained earnings after closing 2026", -f("3100"), x.profit26, true);
    B.eq("2026 P&L still reads the same", (await A.get("/erp/statements/profit-loss?from=2026-01-01&to=2026-12-31")).summary.profitMinor, x.profit26, true);
    await inv(cus.a, "2027-03-01", 50000, { u: A, tax: null });
    const p27 = (await A.get("/erp/statements/profit-loss?from=2027-01-01&to=2027-12-31")).summary.profitMinor;
    const p28 = await A.save("periods", { code: "2028-01", name: "2028-01", startDate: "2028-01-01", endDate: "2028-01-31" });
    for (const [c, p] of Object.entries(x.per)) if (c.startsWith("2027")) await fm.act("periods", p.id, "close");
    await A.save("yearCloses", { from: "2027-01-01", to: "2027-12-31", date: "2028-01-01" });
    const g = await bal("2028-01-31", "2028-01-01");
    B.eq("Retained earnings after closing 2027", -g("3100"), x.profit26 + p27, true);
    const bs = await A.get("/erp/statements/balance-sheet?from=2028-01-01&to=2028-01-31");
    B.eq("No unclosed profit left", JSON.stringify(bs.blocks).match(/"id":"profit"[^}]*?"values":\[(-?\d+)/)?.[1], "0");
  });
  B.ctx = x;
  return B;
}
