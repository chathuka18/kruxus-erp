// Bank reconciliation that does itself: statements as banks export them, what the
// system may do alone, what it must leave to a person, and what it must never touch.
import { Book, rs } from "./kit.js";

const b64 = (t) => Buffer.from(t).toString("base64");
export async function runBankAuto(api, host, { code = "bnk" + Date.now().toString(36).slice(-6), log } = {}) {
  const B = new Book("Bank automation", { log }), x = {}, pass = "Audit-user-2026!!";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date()), add = (m, n) => { const d = new Date(m + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
  const M = [add(today.slice(0, 7), -3), add(today.slice(0, 7), -2), add(today.slice(0, 7), -1)], D = (m, d) => `${M[m]}-${String(d).padStart(2, "0")}`, dmy = (v) => v.split("-").reverse().join("/");
  // a statement the way a bank writes it: heading rows, day first, newest on top, totals at the end
  const statement = (acct, open, rows) => {
    let bal = open; const body = rows.map(([d, t, r, v]) => { bal += rs(v); const f = (n) => (Math.abs(n) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }); return `${dmy(d)},${dmy(d)},"${t}",${r || ""},${v < 0 ? `"${f(rs(v))}"` : ""},${v > 0 ? `"${f(rs(v))}"` : ""},"${f(bal)}"`; });
    x.close = bal;
    return b64(`PEOPLES BANK,,,,,,\nStatement of Account,,,,,,\nAccount Number,${acct},,,,,\nCurrency,LKR,,,,,\n,,,,,,\nTran Date,Value Date,Particulars,Cheque No,Withdrawals,Deposits,Balance\n${body.reverse().join("\n")}\n,,Total,,"1,000.00","2,000.00",\n`);
  };
  const ok = await B.step("BA-00", "Set-up", "Company, two bank accounts, a card account, customers and suppliers", async () => {
    await api.call(host, "post", "/tenants", { purpose: "TEST", setupMode: "STANDARD", code, name: "Bank automation", companyName: "Bank Test (Pvt) Ltd", baseCurrency: "LKR", adminName: "Administrator", adminEmail: `admin@${code}.test`, adminPassword: pass });
    const A = (x.A = api.user(await api.login(`admin@${code}.test`, pass, code), 1));
    await A.post("/erp/upgrade"); await A.post("/features", { enableAutomation: true });
    for (let i = 0; i < 4; i++) { const m = add(M[0], i); await A.save("periods", { code: m, name: m, startDate: m + "-01", endDate: new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10) }); }
    for (const [k, r] of [["fm", ["FINANCE_MANAGER"]], ["ac", ["ACCOUNTANT"]]]) { await A.post("/users", { email: `${k}@${code}.test`, fullName: k === "fm" ? "Finance manager" : "Accountant", password: pass, role: "STAFF", access: [{ companyId: 1, roleCodes: r }] }); x[k] = api.user(await api.login(`${k}@${code}.test`, pass, code), 1); }
    for (const [c, n, t, nb, cash] of [["1005", "Current account", "ASSET", "DEBIT", true], ["1006", "Card clearing", "ASSET", "DEBIT", true], ["1007", "Savings account", "ASSET", "DEBIT", true], ["2900", "Unidentified deposits", "LIABILITY", "CREDIT"], ["6700T", "Telephone", "EXPENSE", "DEBIT"]]) await A.save("accounts", { code: c, name: n, accountType: t, normalBalance: nb, isCashAccount: !!cash });
    const w = await A.ws(); x.a = (c) => w.accounts.find((r) => r.code === c).id; const a = x.a;
    x.vat = (await A.save("taxRates", { code: "VAT18", name: "VAT 18%", rateBasisPoints: 1800, pricingMode: "EXCLUSIVE", taxCategory: "VAT", outputAccountId: a("2100"), inputAccountId: a("1300") })).id;
    x.cur = (await A.save("bankAccounts", { code: "CUR", name: "Current account", accountNumber: "204-1-001-1-2233445", glAccountId: a("1005"), bankName: "Peoples Bank" }));
    x.sav = (await A.save("bankAccounts", { code: "SAV", name: "Savings account", accountNumber: "880123456789", glAccountId: a("1007"), bankName: "Peoples Bank" }));
    x.card = (await A.save("bankAccounts", { code: "CARD", name: "Card clearing", accountNumber: "MID-55", glAccountId: a("1006"), bankName: "Peoples Bank" }));
    await A.post("/bank/settings", { bankAccountId: x.cur.id, version: x.cur.version, nextChequeNumber: "500001", lastChequeNumber: "500020", reason: "Cheque book" });
    x.fm.b = { bankAccountId: x.cur.id };
    await x.fm.post("/bank/auto-settings", { ...x.fm.b, chargesAccountId: a("6650"), interestAccountId: a("4900"), suspenseAccountId: a("2900") });
    x.cus = {}; for (const [k, n] of [["a", "Alpha Stores"], ["b", "Beta Holdings (Pvt) Ltd"], ["c", "Gamma Exports"]]) x.cus[k] = (await A.save("customers", { code: "C-" + k, name: n, termsDays: 30 })).id;
    x.sup = (await A.save("suppliers", { code: "S-a", name: "Delta Supplies", termsDays: 30 })).id;
    x.inv = async (p, d, v) => { const i = await A.save("documents", { kind: "AR_INVOICE", partyId: p, date: d, dueDate: d, lines: [{ description: "Goods", quantity: "1", unitPriceMinor: rs(v) }] }); return A.act("documents", i.id, "post"); };
    x.bill = async (d, v, ref) => { const i = await A.save("documents", { kind: "AP_BILL", partyId: x.sup, date: d, dueDate: d, externalRef: ref, lines: [{ description: "Goods", quantity: "1", unitPriceMinor: rs(v) }] }); return A.act("documents", i.id, "post"); };
    x.pay = (kind, party, d, v, doc, o = {}) => x.ac.save("settlements", { kind, partyId: party, date: d, cashAccountId: a(o.cash || "1005"), amountMinor: rs(v), paymentMethod: "TRANSFER", allocations: doc ? [{ documentId: doc.id, amountMinor: rs(v) }] : [], ...o.b });
    B.ok("Ready", true); return true;
  });
  if (!ok) return B;
  const { A, fm, ac, a, cus } = x, cur = { bankAccountId: x.cur.id }, sav = { bankAccountId: x.sav.id };
  const board = (b = cur) => ac.get(`/bank/board?bankAccountId=${b.bankAccountId}`), led = async (c) => (await A.list("journals")).flatMap((j) => j.lines).filter((l) => l.accountId === a(c)).reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
  const others = async () => JSON.stringify([await A.list("documents"), await A.list("settlements"), await A.list("advances"), await A.list("customers"), await A.list("suppliers")].map((r) => r.map((z) => [z.id, z.version, z.outstandingMinor ?? 0])));

  await B.step("BA-01", "One reference", "Receipts and payments carry one Reference, and it may be blank", async () => {
    const i1 = await x.inv(cus.a, D(0, 2), 118000), i2 = await x.inv(cus.b, D(0, 2), 23600), i3 = await x.inv(cus.a, D(0, 3), 50000);
    x.gamma = await x.inv(cus.c, D(0, 3), 64000);
    B.eq("Typed reference kept", (await x.pay("AR_RECEIPT", cus.a, D(0, 5), 118000, i1, { b: { reference: "ceft a1/77" } })).bank_ref, "CEFT A1/77");
    const r2 = await x.pay("AR_RECEIPT", cus.b, D(0, 6), 23600, i2); B.eq("Blank reference: the receipt number", r2.bank_ref, r2.number);
    const c = await x.pay("AR_RECEIPT", cus.a, D(0, 7), 50000, i3, { b: { paymentMethod: "CHEQUE", reference: "BOC 445566" } }); B.eq("Cheque number read from the reference", c.bank_ref, "BOC-445566"); x.chq = c;
    await B.refused("A received cheque without its number", () => x.pay("AR_RECEIPT", cus.a, D(0, 7), 10, null, { b: { paymentMethod: "CHEQUE", reference: "BOC" } }), /six digits/);
    const b1 = await x.bill(D(0, 2), 40000, "D-1"), b2 = await x.bill(D(0, 2), 7200, "D-2"), b3 = await x.bill(D(0, 2), 9100, "D-3");
    x.p1 = await x.pay("AP_PAYMENT", x.sup, D(0, 8), 40000, b1); B.ok("Payment reference issued", /PAY/.test(x.p1.bank_ref), x.p1.bank_ref);
    x.p2 = await x.pay("AP_PAYMENT", x.sup, D(0, 9), 7200, b2, { b: { paymentMethod: "CHEQUE" } });
    B.eq("Own payment reference accepted", (await x.pay("AP_PAYMENT", x.sup, D(0, 10), 9100, b3, { b: { reference: "ONLINE 88123" } })).bank_ref, "ONLINE 88123");
    await A.save("fundTransfers", { fromBankAccountId: x.cur.id, toBankAccountId: x.sav.id, date: D(0, 11), amountMinor: rs(30000), description: "To savings" });
    for (const [d, v, r] of [[12, 10000, "SLIP-1"], [12, 5000, "SLIP-2"], [13, 8000, "SLIP-3"]]) { const i = await x.inv(cus.b, D(0, d), v); await x.pay("AR_RECEIPT", cus.b, D(0, d), v, i, { cash: "1006", b: { paymentMethod: "CARD", reference: r } }); }
  });
  let seen;
  await B.step("BA-02", "Statement", "The bank's own file is loaded without any mapping", async () => {
    seen = await others();
    x.file = statement("204100112233445", 0, [
      [D(0, 5), "CEFT ALPHA STORES A1/77", "", 118000], [D(0, 6), "ONLINE TFR BETA HOLDINGS", "", 23600], [D(0, 9), "CHEQUE DEPOSIT 445566", "", 50000],
      [D(0, 9), `CEFT DELTA ${x.p1.number}`, "", -40000], [D(0, 11), "ONLINE 88123", "", -9100], [D(0, 11), "TRF TO 880123456789", "", -30000], [D(0, 13), "INWARD CHQ", "500001", -7200],
      [D(0, 14), "VISA/MASTER SETTLEMENT MID55", "", 14700], [D(0, 16), "OWN ACC TRANSFER", "", -25000], [D(0, 18), "DIALOG AXIATA BILL 0771234", "", -11800], [D(0, 19), "CASH DEP KANDY BR", "", 9900],
      [D(0, 20), "SLIPS GAMMA EXPORTS LONDON", "", 64000], [D(0, 21), "ATM WDL", "", -5000], [D(0, 22), "ATM WDL REVERSAL", "", 5000], [D(0, 28), "LEDGER FEE", "", -1500], [D(0, 28), "STAMP DUTY", "", -25], [D(0, 28), "CREDIT INT", "", 2500], [D(0, 28), "MANAGEMENT FEE CONSULTING", "", -45000]]);
    await B.refused("Loaded into the wrong account", () => ac.post("/bank/auto-import", { ...sav, fileName: "nov.csv", fileBase64: x.file }), /belongs to Current account/);
    const r = await ac.post("/bank/auto-import", { fileName: "nov.csv", fileBase64: x.file });
    B.eq("Account found from the number on the statement", r.bank, "Current account"); B.eq("Lines", r.imported, 18); B.eq("Closing balance read", r.closingBalanceMinor, x.close, true);
    const v = await board(), how = (t) => { const l = v.done.find((z) => z.description.startsWith(t)); return l ? l.how : "to do"; };
    for (const [t, want] of [["CEFT ALPHA", "AUTO"], ["ONLINE TFR BETA", "AUTO"], ["CHEQUE DEPOSIT", "AUTO"], ["CEFT DELTA", "AUTO"], ["ONLINE 88123", "AUTO"], ["TRF TO", "AUTO"], ["INWARD CHQ", "AUTO"], ["VISA", "AUTO_POSTED"], ["ATM WDL", "CORRECTION"], ["LEDGER FEE", "AUTO_POSTED"], ["STAMP", "AUTO_POSTED"], ["CREDIT INT", "AUTO_POSTED"]]) B.eq(`${t} is done`, how(t), want);
    const p = (t) => v.todo.find((z) => z.description.startsWith(t))?.proposal || {};
    B.eq("Left for a person", v.todo.length, 5);
    B.eq("Large fee above the limit only proposed", p("MANAGEMENT FEE").type, "CHARGE");
    B.eq("Unknown bill: asks", p("DIALOG").type, "ASK"); B.eq("Unknown deposit: hold", p("CASH DEP").type, "SUSPENSE");
    B.eq("Receipt nobody entered: proposed with its invoice", `${p("SLIPS GAMMA").type} ${p("SLIPS GAMMA").allocations?.[0]?.number}`, `AR_RECEIPT ${x.gamma.number}`);
    B.money("Commission posted", await led("6650"), 300 + 1500 + 25); B.money("Card account keeps the second day", await led("1006"), 8000);
    B.eq("Receivables, payables, customers and suppliers untouched", (await others()) === seen, true);
  });
  await B.step("BA-03", "Statement", "The same file twice, and the other account's statement", async () => {
    const r = await ac.post("/bank/auto-import", { ...cur, fileName: "nov again.csv", fileBase64: x.file });
    B.eq("Nothing new", `${r.imported} new, ${r.duplicates} known`, "0 new, 18 known");
    const s = await ac.post("/bank/auto-import", { fileName: "sav.csv", fileBase64: statement("880123456789", 0, [[D(0, 11), "TRANSFER FROM CURRENT", "", 30000], [D(0, 16), "CREDIT OWN ACC", "", 25000]]) });
    B.eq("Both savings lines settled", s.toConfirm, 0);
    B.money("The transfer nobody entered is posted once", await led("1007"), 55000);
    B.ok("And the current account's line is settled with it", (await board()).done.some((l) => l.description === "OWN ACC TRANSFER"));
  });
  await B.step("BA-04", "To confirm", "One click each; the answer is remembered", async () => {
    const line = async (t) => (await board()).todo.find((z) => z.description.startsWith(t));
    const go = async (t, more = {}) => { const l = await line(t); return ac.post("/bank/auto-apply", { ...cur, lineId: l.id, ...l.proposal, ...more }); };
    await go("DIALOG", { type: "OTHER", glAccountId: a("6700T"), taxCode: x.vat });
    B.money("Telephone without its VAT", await led("6700T"), 10000);
    await go("MANAGEMENT FEE", { type: "OTHER", glAccountId: a("6500") });
    await go("CASH DEP"); B.money("Held", await led("2900"), -9900);
    const audit = await api.user(A.token, 1).post("/users", { email: `bk@${code}.test`, fullName: "Bank clerk", password: pass, role: "STAFF", access: [{ companyId: 1, roleIds: [(await A.save("roles", { code: "BANK_ONLY", name: "Bank only", permissions: [{ moduleCode: "BANKING", canRead: true, canWrite: true }] })).id] }] });
    const bk = api.user(await api.login(`bk@${code}.test`, pass, code), 1), l = (await bk.get(`/bank/board?bankAccountId=${x.cur.id}`)).todo.find((z) => /GAMMA/.test(z.description));
    B.eq("Screen shows it is not theirs to enter", l.proposal.allowed, false);
    await B.refused("A bank clerk cannot create a customer receipt", () => bk.post("/bank/auto-apply", { ...cur, lineId: l.id, ...l.proposal }), /Receivables/);
    await go("SLIPS GAMMA"); B.money("Entered by the accountant: invoice paid", (await A.list("documents")).find((d) => d.id === x.gamma.id).outstandingMinor, 0);
    const v = await board(); B.eq("Nothing left", v.todo.length, 0); B.money("Difference", v.balance.differenceMinor, 0);
  });
  await B.step("BA-05", "Undo", "An automatic entry can be taken back, and is not repeated", async () => {
    let l = (await board()).done.find((z) => z.description === "LEDGER FEE");
    await ac.post("/bank/auto-undo", { ...cur, lineId: l.id, reason: "Check" });
    B.money("Charge reversed", await led("6650"), 325);
    await ac.post("/bank/auto-run", cur);
    B.eq("Left to the user after an undo", (await board()).todo.map((z) => z.description).join(), "LEDGER FEE");
    B.eq("Ledger and statement still agree apart from it", (await board()).balance.unrecordedBankItemsMinor, -rs(1500), true);
    const all = await ac.post("/bank/auto-confirm-all", cur); B.eq("Confirm all", all.done, 1); B.money("Charge back", await led("6650"), 1825);
    l = (await board()).done.find((z) => z.description.startsWith("VISA")); await ac.post("/bank/auto-undo", { ...cur, lineId: l.id });
    B.money("Card settlement undone: receipts open again", await led("1006"), 23000);
    B.eq("Offered again", (await board()).todo[0].proposal.type, "CARD"); await ac.post("/bank/auto-confirm-all", cur); B.money("Settled again", await led("1006"), 8000);
  });
  await B.step("BA-06", "Close", "Finish in one step; a second person approves", async () => {
    const r = await ac.post("/bank/auto-finish", cur); B.eq("Sent for approval", r.status, "SUBMITTED");
    B.ok("The finance manager is told", (await fm.get("/notifications")).some((n) => /reconciliation to approve/i.test(n.title)));
    await B.refused("The preparer cannot approve", () => A.post("/bank/session", { ...cur, sessionId: r.id, version: r.version, action: "approve" }).then(() => ac.post("/bank/session", { ...cur, sessionId: r.id, version: r.version, action: "approve" })));
    const v = await board(); B.eq("Reconciled to the last line", v.bank.lastReconciledDate, D(0, 28));
    await B.refused("Undo inside an approved reconciliation", () => ac.post("/bank/auto-undo", { ...cur, lineId: v.history.length ? (x.any = 1, (v.done[0] || {}).id || 1) : 1 }));
  });
  await B.step("BA-07", "Learning", "After two months the third runs alone", async () => {
    const month = (m, extra = []) => statement("204100112233445", x.end, [[D(m, 18), `DIALOG AXIATA BILL 07712${m}`, "", -11800], [D(m, 28), "LEDGER FEE", "", -1500], ...extra]);
    x.end = (await board()).balance.statementClosingBalanceMinor;
    let r = await ac.post("/bank/auto-import", { ...cur, fileName: "m2.csv", fileBase64: month(1, [[D(1, 20), "RETURNED CHQ 445566", "", -50000]]) }); x.end = x.close;
    let v = await board(); B.eq("Second month: proposed the same way", v.todo[0]?.proposal.label, "Post to 6700T Telephone");
    B.eq("A returned cheque is recognised", v.todo.map((l) => l.proposal.type).join(), "OTHER,RETURNED"); B.eq("As the receipt it came from", v.todo[1]?.proposal.settlementId, x.chq.id);
    await ac.post("/bank/auto-confirm-all", cur);
    r = await ac.post("/bank/auto-import", { ...cur, fileName: "m3.csv", fileBase64: month(2) }); x.end = x.close;
    v = await board(); B.ok("Third month: posted alone", v.done.some((l) => l.description.startsWith("DIALOG") && l.date === D(2, 18) && l.how === "AUTO_POSTED"));
    B.eq("Confirm all left the returned cheque to a person", v.todo.map((l) => l.proposal.type).join(), "RETURNED");
    await ac.post("/bank/auto-apply", { ...cur, lineId: v.todo[0].id, ...v.todo[0].proposal }); B.eq("Receipt reversed when confirmed", (await A.list("settlements")).find((r) => r.id === x.chq.id).status, "REVERSED");
    v = await board();
    const rule = v.rules.find((z) => /DIALOG/.test(z.name)); B.eq("Rule shown with what it does", rule.does, "6700T Telephone");
    await ac.post("/bank/auto-rule", { ...cur, ruleId: rule.id, action: "auto", value: false }); B.eq("Can be switched off", (await board()).rules.find((z) => z.id === rule.id).autoConfirm, false);
  });
  await B.step("BA-10", "Statement", "A file without balances is carried on from the last one", async () => {
    const day = D(2, 28), plain = b64(`Date;Details;Amount\n${dmy(day)};SMS ALERT CHARGES;-40.00\n`);
    const r = await ac.post("/bank/auto-import", { ...cur, fileName: "plain.csv", fileBase64: plain }), v = await board();
    B.eq("Read with one amount column", `${r.imported} ${r.posted}`, "1 1"); B.money("Difference stays nil", v.balance.differenceMinor, 0);
    await ac.post("/bank/undo-import", { ...cur, importId: r.importId, reason: "Test" }).catch(() => null);
    const l = v.done.find((z) => z.amountMinor === -4000); await ac.post("/bank/auto-undo", { ...cur, lineId: l.id });
    await ac.post("/bank/undo-import", { ...cur, importId: r.importId, reason: "Test file" }); B.money("Removed again", (await board()).balance.differenceMinor, 0);
  });
  await B.step("BA-08", "Statement feed", "A bank link can deliver statements; a wrong key cannot", async () => {
    const f = await fm.post("/bank/feed-create", cur), send = (key, body) => fetch(api.base.replace("/api/v1", "") + f.path, { method: "POST", headers: { "x-feed-key": key, "x-file-name": "auto.csv", "Content-Type": "text/csv" }, body });
    const body = Buffer.from(statement("204100112233445", x.end, [[D(2, 28), "SMS ALERT CHARGES", "", -100]]), "base64");
    B.eq("Wrong key", (await send("wrong", body)).status, 401);
    const r = await send(f.key, body), j = await r.json(); B.eq("Delivered and handled", `${r.status} ${j.imported} ${j.posted}`, "200 1 1");
    await fm.post("/bank/feed-stop", cur); B.eq("Stopped", (await send(f.key, body)).status, 401);
  });
  await B.step("BA-09", "Settings", "Who may change the automation, and one-person approval", async () => {
    await B.refused("An accountant cannot change the settings", () => ac.post("/bank/auto-settings", { ...cur, approval: "ONE_PERSON" }));
    const s = (await fm.post("/bank/auto-settings", { ...sav, approval: "ONE_PERSON" })).settings; B.eq("Saved", s.approval, "ONE_PERSON");
    B.eq("Finished and approved in one step", (await fm.post("/bank/auto-finish", sav)).status, "APPROVED");
  });
  return B;
}
