// VAT returns (2.5). A return takes the VAT of a period out of the output and
// input VAT accounts into the VAT payable account, and locks that VAT: nothing
// that carries VAT can then be dated inside a filed period.
import * as amap from "./accounts-map.js";
import * as analytics from "./analytics.js";
import * as d from "./domain.js";
import { fail } from "./db.js";
import { date, text } from "./values.js";

const sum = (rows, k) => rows.reduce((n, r) => n + (r[k] || 0), 0);
export async function preview(s, q) {
  const from = date(q.from), to = date(q.to);
  if (to < from) fail("The return period ends before it starts");
  const accounts = await analytics.vatAccountIds(s), names = new Map((await s.all("accounts")).map((a) => [a.id, a]));
  const [outRows, inRows, reconciliation, months] = [await analytics.erpDataset(s, "vatOutput", { from, to }), await analytics.erpDataset(s, "vatInput", { from, to }), await analytics.erpDataset(s, "vatReconciliation", { from, to }), await analytics.erpDataset(s, "vatSummary", { from, to })];
  const journals = (await s.all("journals")).filter((j) => j.entryDate >= from && j.entryDate <= to && !/^VAT_RETURN/.test(j.sourceType));
  const balance = (ids, sign) => [...ids].map((id) => ({ accountId: id, code: names.get(id)?.code, name: names.get(id)?.name, amountMinor: sign * journals.reduce((n, j) => n + j.lines.reduce((m, l) => m + (l.accountId === id ? l.debitMinor - l.creditMinor : 0), 0), 0) })).filter((x) => x.amountMinor);
  const output = balance(accounts.output, -1), input = balance(accounts.input, 1);
  const outputVatMinor = sum(output, "amountMinor"), inputVatMinor = sum(input, "amountMinor");
  return {
    from, to, output, input, outputVatMinor, inputVatMinor, payableMinor: outputVatMinor - inputVatMinor,
    outputScheduleMinor: sum(outRows, "vatMinor"), inputScheduleMinor: sum(inRows, "vatMinor"),
    differenceMinor: outputVatMinor - sum(outRows, "vatMinor") - (inputVatMinor - sum(inRows, "vatMinor")),
    reconciles: outputVatMinor === sum(outRows, "vatMinor") && inputVatMinor === sum(inRows, "vatMinor"),
    taxableSalesMinor: sum(outRows, "valueExclVatMinor"), taxablePurchasesMinor: sum(inRows, "valueExclVatMinor"),
    zeroRatedMinor: sum(months, "zeroRatedSalesMinor"), exemptMinor: sum(months, "exemptSalesMinor"),
    documents: { output: outRows.length, input: inRows.length }, reconciliation,
  };
}
export async function file(s, b) {
  const p = await preview(s, b);
  for (const r of await s.all("vatReturns")) if (r.status === "FILED" && r.from <= p.to && r.to >= p.from) fail(`The VAT return ${r.number} already covers ${r.from} to ${r.to}`, 409);
  const reason = String(b.reason || "").trim();
  if (!p.reconciles && !reason) fail("The VAT schedules and the VAT accounts differ. Correct the entries listed, or enter the reason for the difference.", 409);
  if (!p.output.length && !p.input.length) fail("There is no VAT in this period");
  const payable = await amap.id(s, "2110"), side = (id, amount, debit) => ({ accountId: id, ...((amount > 0) === debit ? { debitMinor: Math.abs(amount) } : { creditMinor: Math.abs(amount) }) });
  const lines = [...p.output.map((x) => side(x.accountId, x.amountMinor, true)), ...p.input.map((x) => side(x.accountId, x.amountMinor, false))];
  if (p.payableMinor) lines.push(side(payable, p.payableMinor, false));
  const month = p.from.slice(0, 7) === p.to.slice(0, 7) ? p.from.slice(0, 7) : `${p.from.slice(0, 7)} to ${p.to.slice(0, 7)}`;
  const row = await s.add("vatReturns", { number: `VAT ${month}`, from: p.from, to: p.to, date: p.to, outputVatMinor: p.outputVatMinor, inputVatMinor: p.inputVatMinor, payableMinor: p.payableMinor, taxableSalesMinor: p.taxableSalesMinor, zeroRatedMinor: p.zeroRatedMinor, exemptMinor: p.exemptMinor, differenceMinor: p.differenceMinor, reference: String(b.reference || "").slice(0, 80), reason, status: "FILED" });
  const j = await d.journal(s, p.to, `VAT return ${month}`, lines, "VAT_RETURN", row.id);
  await s.audit("VAT_RETURN_FILED", row.id, { from: p.from, to: p.to, payableMinor: p.payableMinor });
  return s.set("vatReturns", row.id, { journalId: j.id });
}
export async function reopen(s, id, b) {
  const r = await s.get("vatReturns", id);
  if (r.status !== "FILED") fail("This return is not filed", 409);
  const reason = text(b.reason, "Reason", 500);
  await s.set("vatReturns", r.id, { status: "REOPENED", reopenReason: reason });
  const j = await d.journal(s, r.date, `Reopen ${r.number}: ${reason}`, d.mirror((await s.get("journals", r.journalId)).lines), "VAT_RETURN_REVERSAL", r.id);
  await s.audit("VAT_RETURN_REOPENED", r.id, { reason });
  return s.set("vatReturns", r.id, { reversalJournalId: j.id });
}
d.postingGuards.push(async (s, when, lines, sourceType) => {
  if (/^VAT_RETURN/.test(sourceType)) return;
  const filed = (await s.all("vatReturns", { status: "FILED" })).find((r) => r.from <= when && r.to >= when);
  if (!filed) return;
  const ids = await analytics.vatAccountIds(s);
  if (lines.some((l) => ids.output.has(Number(l.accountId)) || ids.input.has(Number(l.accountId)))) fail(`${filed.number} is filed. Use a later date, or reopen the return under Tax › VAT returns`, 409);
});
// SSCL on the turnover of a month
export async function accrueSscl(s, b) {
  const m = String(b.month || "");
  if (!/^\d{4}-\d{2}$/.test(m)) fail("Enter the month as YYYY-MM");
  if ((await s.all("ssclAccruals", { month: m })).some((x) => x.status === "POSTED")) fail(`SSCL for ${m} is already accrued`, 409);
  const bp = b.rateBasisPoints == null ? 250 : Number(b.rateBasisPoints);
  if (!Number.isInteger(bp) || bp < 0 || bp > 2000) fail("Enter the SSCL rate in basis points (2.5% = 250)");
  const end = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const row = ((await analytics.erpDataset(s, "vatSummary", { from: `${m}-01`, to: end, ssclRateBasisPoints: bp })) || []).find((r) => r.month === m);
  const amount = row?.ssclMinor || 0;
  if (amount <= 0) fail(`No turnover in ${m}; nothing to accrue`);
  const exp = await amap.find(s, "6720"), pay = await amap.find(s, "2360");
  if (!exp || !pay) fail("Map the SSCL levy expense and SSCL payable accounts under General ledger › Account mapping");
  const j = await d.journal(s, b.date || end, `SSCL ${m}: ${bp / 100}% of turnover ${(row.turnoverMinor / 100).toFixed(2)}`, [{ accountId: Number(b.expenseAccountId || exp.id), debitMinor: amount }, { accountId: Number(b.payableAccountId || pay.id), creditMinor: amount }], "SSCL_ACCRUAL", null);
  await s.audit("SSCL_ACCRUED", j.id, { month: m, amount });
  return s.add("ssclAccruals", { month: m, rateBasisPoints: bp, turnoverMinor: row.turnoverMinor, amountMinor: amount, journalId: j.id, date: b.date || end, status: "POSTED" });
}
