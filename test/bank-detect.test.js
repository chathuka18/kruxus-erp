// 2.6: a statement is read as the bank wrote it.
import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { read, amount } from "../server/bank-detect.js";
const go = async (t) => (await read(Buffer.from(t))).table;
const brief = (t) => t.lines.map((l) => [l.date, l.amountMinor, l.description]);
test("semicolons, month names, separate columns, continued narrative", async () => {
  const t = await go("Account Statement\nPeriod;01-Nov-2026 to 30-Nov-2026\n\nTxn Date;Narration;Chq No;Debit;Credit;Balance\n02-Nov-2026;Balance B/F;;;;1,000.00\n03-Nov-2026;CEFT ALPHA;;;500.00;1,500.00\n;STORES REF 77;;;;\n04-Nov-2026;CHQ PAID;000123;200.00;;1,300.00\nTotal;;;200.00;500.00;\n");
  assert.deepEqual(brief(t), [["2026-11-03", 50000, "CEFT ALPHA STORES REF 77"], ["2026-11-04", -20000, "CHQ PAID"]]);
  assert.equal(t.openingMinor, 100000); assert.equal(t.closingMinor, 130000); assert.equal(t.lines[1].chequeNumber, "000123");
});
test("one amount with a DR/CR column, and month-first dates shown by the data", async () => {
  const t = await go('Date,Description,Type,Amount\n11/05/2026,FEE,DR,25.00\n11/25/2026,SALARY REFUND,CR,"1,250.50"\n');
  assert.deepEqual(brief(t), [["2026-11-05", -2500, "FEE"], ["2026-11-25", 125050, "SALARY REFUND"]]);
});
test("signed amounts, compact dates, newest first", async () => {
  const t = await go("Posting Date\tDetails\tReference\tAmount\tRunning Balance\n20261109\tCARD SETTLEMENT\tMS1\t980.00\t1880.00\n20261103\tATM\t\t-100.00\t900.00\n");
  assert.deepEqual(brief(t), [["2026-11-03", -10000, "ATM"], ["2026-11-09", 98000, "CARD SETTLEMENT"]]);
  assert.equal(t.openingMinor, 100000);
});
test("day first by default; a value date never replaces the transaction date", async () => {
  const t = await go("Value Date,Transaction Date,Remarks,Withdrawal (LKR),Deposit (LKR),Balance (LKR)\n02/11/2026,01/11/2026,TRF,10.00,,90.00\n");
  assert.deepEqual(brief(t), [["2026-11-01", -1000, "TRF"]]);
});
test("Excel with heading rows, real dates and numbers", async () => {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Statement");
  ws.addRows([["Any Bank PLC"], ["Account No", "0012 3456 7890"], [], ["Date", "Particulars", "Debit", "Credit", "Balance"], [new Date(Date.UTC(2026, 10, 2)), "DEPOSIT", null, 2500.5, 2500.5], [new Date(Date.UTC(2026, 10, 3)), "FEE", 50.25, null, 2450.25]]);
  const f = await read(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(f.format, "XLSX"); assert.deepEqual(f.accounts, ["001234567890"]);
  assert.deepEqual(brief(f.table), [["2026-11-02", 250050, "DEPOSIT"], ["2026-11-03", -5025, "FEE"]]); assert.equal(f.table.openingMinor, 0);
});
test("amount styles", () => {
  for (const [v, n] of [["1,250.00", 125000], ["(1,250.00)", -125000], ["1,250.00 DR", -125000], ["1,250.00Cr", 125000], ["LKR 10", 1000], ["1.250,75", 125075], ["100.00-", -10000], ["-", null], ["", null], ["abc", undefined]]) assert.equal(amount(v), n, v);
});
test("what cannot be read is said, not guessed", async () => {
  await assert.rejects(read(Buffer.from("%PDF-1.7 ...")), /PDF/);
  assert.equal(await go("a,b,c\n1,2,3\n"), null);
  assert.equal((await read(Buffer.from("x\n:20:1\n:25:123456789012\n:60F:C261101LKR1,00\n"))).format, "MT940");
});
