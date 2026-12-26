// 2.6 automatic bank reconciliation. Everything here works on the bank side only:
// it reads receipts and payments through the reference they already carry and posts
// nothing but cash-management entries (charges, interest, transfers, card settlements,
// deposits held). Customer, supplier, stock and project records are never changed
// unless a person with rights in that area presses the button.
import crypto from "node:crypto";
import * as d from "./domain.js";
import * as amap from "./accounts-map.js";
import * as bankRecon from "./bank-recon.js";
import * as bankReference from "./bank-reference.js";
import { read } from "./bank-detect.js";
import { fail } from "./db.js";
import { localDay, num, text, version } from "./values.js";

const { signature } = bankRecon;
const signed = (l) => l.amountMinor ?? l.creditMinor - l.debitMinor;
const gap = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const open = (l) => ["UNMATCHED", "SUGGESTED"].includes(l.status) && !l.exceptionType;
const addDays = (v, n) => new Date(Date.parse(v) + n * 864e5).toISOString().slice(0, 10);
const day = (v) => v.split("-").reverse().join("/");

export const DEFAULTS = { level: "STANDARD", postCharges: true, limitMinor: 1000000, learnAfter: 2, matchTransfers: true, cardClearingId: null, cardFeePct: 4, holdAfterDays: 0, autoSubmit: false, approval: "TWO_PERSON" };
export const settingsOf = (bank) => ({ ...DEFAULTS, ...(bank.automation || {}) });

const CHARGE = /\b(CHARGES?|CHGS?|COMM|COMMISSION|FEES?|LEDGER FEE|SERVICE CHG|STAMP DUTY|SMS ALERTS?|CHE?QUE ?BOOK|MAINTENANCE|DEBIT TAX|SWIFT COST|POSTAGE|ANNUAL FEE|PENALTY)\b/;
const INTEREST = /\b(INTEREST|CREDIT INT|INT CR|INT PAID|SAVINGS INT)\b/;
const RETURNED = /\b(RETURN(ED)?|RTN|DISHONOU?RED|UNPAID|BOUNCED?|INSUFFICIENT FUNDS|REFER TO DRAWER)\b/;
const TRANSFER = /\b(TRF|TFR|TRANSFER|OWN (A\/?C|ACC(OUNT)?)|INTERNAL|SWEEP|FUND ?TRANSFER|CEFT|SLIPS|RTGS)\b/;
const CARDS = /\b(VISA|MASTER(CARD)?|AMEX|MERCHANT|POS|CARD|IPG|SETTLEMENT|ACQUIR)/;
const CORRECTED = /\b(REVERSAL|REVERSED|REV|CORRECTION|CORRECTED|ERROR|CANCELLED|CONTRA)\b/;

// ------------------------------------------------------------------ what the lines could be
async function facts(s, bank) {
  const names = ["bankAccounts", "bankMatchRules", "customers", "suppliers", "accounts", "documents", "settlements", "bankReferences", "bankLines", "bankReconSessions", "taxRates"];
  const v = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await s.all(n)])));
  const account = new Map(v.accounts.map((a) => [a.id, a]));
  const cfg = settingsOf(bank), active = (id) => id && account.get(Number(id))?.isActive !== false && account.has(Number(id));
  return { ...v, account, bank, cfg, active, others: v.bankAccounts.filter((b) => b.id !== bank.id && b.isActive !== false), rules: v.bankMatchRules.filter((r) => r.isActive !== false && (!r.bankAccountId || r.bankAccountId === bank.id)), clearing: new Map() };
}
async function clearingItems(s, c, id) {
  if (!c.clearing.has(id)) c.clearing.set(id, await bankRecon.bankItems(s, c.bankAccounts.find((b) => b.id === id)));
  return c.clearing.get(id);
}
const nameOf = (c, id) => { const a = c.account.get(Number(id)); return a ? `${a.code} ${a.name}` : ""; };
const bankName = (b) => b.name || b.code;

// The best thing to do with a line, in the user's words, and whether it is safe to do alone.
export async function propose(s, c, line) {
  const { bank, cfg } = c, value = signed(line), size = Math.abs(value), says = ` ${line.reference || ""} ${line.description || ""} `.toUpperCase().replace(/[_\-]+/g, " "), sig = signature(line);
  const small = size <= cfg.limitMinor, out = (type, label, why, more = {}) => ({ type, label, why, auto: false, ready: true, ...more });

  // 1. an entry that is already in the ledger
  const best = line.suggestions?.[0];
  if (best && best.score >= 70) {
    const one = best.erpItems[0], what = best.erpItems.length > 1 ? `${best.erpItems.length} entries` : best.bankLineIds?.length > 1 ? `${one.number}, with ${best.bankLineIds.length - 1} other line(s)` : `${one.number}`;
    const twins = line.suggestions.filter((x) => x.score === best.score).length > 1;
    return out("MATCH", `Match ${what}`, twins ? `${line.suggestions.filter((x) => x.score === best.score).length} entries fit equally well` : best.reason, { index: 0, ready: !twins && !(best.differenceMinor && Math.abs(best.differenceMinor) > (bank.amountToleranceMinor || 0)) });
  }
  const exact = (line.suggestions || []).some((x) => !x.differenceMinor);

  // 2. the bank put its own mistake right
  const twin = c.bankLines.filter((l) => l.bankAccountId === bank.id && l.id !== line.id && open(l) && signed(l) === -value && Math.abs(gap(l.date, line.date)) <= 15 && !(l.suggestions || []).length);
  if (twin.length === 1 && !exact && [line, twin[0]].some((l) => CORRECTED.test(` ${l.description} `.toUpperCase())))
    return out("CORRECTION", "Clear against its reversal", `${twin[0].description} on ${day(twin[0].date)} is the same amount the other way`, { otherLineId: twin[0].id, auto: true });

  // the ledger already has this amount near this date: never offer to enter it a second time
  if (exact) { const fit = line.suggestions.filter((x) => !x.differenceMinor), x = fit[0]; return out("MATCH", `Match ${x.erpItems.length > 1 ? `${x.erpItems.length} entries` : x.erpItems[0].number}`, fit.length > 1 ? `${fit.length} entries fit equally well` : x.reason, { index: line.suggestions.indexOf(x), ready: fit.length === 1 }); }

  // 3. a cheque or transfer from a customer that came back
  if (value < 0 && RETURNED.test(says)) {
    const back = c.settlements.filter((r) => r.kind === "AR_RECEIPT" && r.status === "POSTED" && r.cashAccountId === bank.glAccountId && (r.cashMinor ?? r.totalMinor) === size && r.date <= line.date && gap(line.date, r.date) <= 60);
    const by = back.filter((r) => { const f = c.bankReferences.find((x) => x.journalId === r.journalId); return f?.chequeNumber && new RegExp(`(^|\\D)0*${Number(f.chequeNumber)}(\\D|$)`).test(says); });
    const hit = by.length === 1 ? by[0] : back.length === 1 ? back[0] : null;
    if (hit) return out("RETURNED", `Returned receipt ${hit.number}`, `${c.customers.find((p) => p.id === hit.partyId)?.name || ""} · received ${day(hit.date)}`, { settlementId: hit.id, module: "SALES" });
  }

  // 4. what this company did the last times it saw the same text, then its own rules
  const taught = c.rules.find((r) => r.ruleType === "LEARNED" && r.signature === sig && sig && r.action);
  if (taught) {
    const a = taught.action, target = a.type === "TRANSFER" ? bankName(c.bankAccounts.find((b) => b.id === a.toBankAccountId) || {}) : nameOf(c, a.glAccountId);
    const usable = a.type === "TRANSFER" ? c.others.some((b) => b.id === a.toBankAccountId) : c.active(a.glAccountId);
    if (usable) return out(a.type, a.type === "TRANSFER" ? `Transfer ${value < 0 ? "to" : "from"} ${target}` : `Post to ${target}`, `Done this way ${taught.seen} time${taught.seen === 1 ? "" : "s"}`, { glAccountId: a.glAccountId, taxCode: a.taxCode, toBankAccountId: a.toBankAccountId, ruleId: taught.id, auto: !exact && (taught.autoConfirm === true || (!taught.undone && cfg.postCharges && small && ((a.type === "CHARGE" && CHARGE.test(says) && a.glAccountId === bank.chargesAccountId) || (a.type === "INTEREST" && INTEREST.test(says) && a.glAccountId === bank.interestAccountId)))) && (small || size <= (taught.maxAmountMinor || 0) * 1.5) });
  }
  const rule = c.rules.filter((r) => r.ruleType === "AUTO_POST" && r.keyword && says.includes(r.keyword)).sort((a, b) => a.priority - b.priority);
  if (rule.length && c.active(rule[0].glAccountId || (rule[0].entryType === "INTEREST" ? bank.interestAccountId : bank.chargesAccountId))) {
    const r = rule[0], gl = r.glAccountId || (r.entryType === "INTEREST" ? bank.interestAccountId : bank.chargesAccountId);
    if ((r.entryType === "CHARGE") === value < 0 || !["CHARGE", "INTEREST"].includes(r.entryType)) return out(r.entryType, `Post to ${nameOf(c, gl)}`, `Rule: ${r.name}`, { glAccountId: gl, taxCode: r.taxCode, ruleId: r.id, auto: !!r.autoConfirm && rule.length === 1 && !exact });
  }

  // 5. money moved between the company's own accounts
  const mirror = c.bankLines.filter((l) => l.bankAccountId !== bank.id && c.others.some((b) => b.id === l.bankAccountId) && open(l) && signed(l) === -value && Math.abs(gap(l.date, line.date)) <= 3 && !(l.suggestions || []).some((x) => x.score >= 70));
  const rival = (l) => c.bankLines.filter((x) => x.bankAccountId === bank.id && open(x) && signed(x) === value && Math.abs(gap(l.date, x.date)) <= 3).length;
  const named = c.others.filter((b) => (b.currencyCode || "") === (bank.currencyCode || "") && b.accountNumber && String(b.accountNumber).replace(/\D/g, "").length >= 6 && says.replace(/\D/g, " ").split(" ").some((x) => x.length >= 6 && String(b.accountNumber).replace(/\D/g, "").endsWith(x)));
  if (mirror.length === 1 && rival(mirror[0]) === 1) {
    const o = c.bankAccounts.find((b) => b.id === mirror[0].bankAccountId), sure = named.some((b) => b.id === o.id) || TRANSFER.test(says) || TRANSFER.test(` ${mirror[0].description} `.toUpperCase());
    return out("TRANSFER", `Transfer ${value < 0 ? "to" : "from"} ${bankName(o)}`, `${bankName(o)} shows the same amount on ${day(mirror[0].date)}`, { toBankAccountId: o.id, otherLineId: mirror[0].id, auto: cfg.matchTransfers && !exact && (sure || cfg.level === "FULL") });
  }
  if (named.length === 1) return out("TRANSFER", `Transfer ${value < 0 ? "to" : "from"} ${bankName(named[0])}`, "The bank's text shows that account number", { toBankAccountId: named[0].id });

  // 6. card takings paid out by the bank, less its commission
  const clear = c.others.find((b) => b.id === Number(cfg.cardClearingId)) || (cfg.cardClearingId ? null : c.others.filter((b) => /\b(CARD|MERCHANT)/i.test(`${b.code} ${b.name}`)).length === 1 ? c.others.find((b) => /\b(CARD|MERCHANT)/i.test(`${b.code} ${b.name}`)) : null);
  if (value > 0 && clear && CARDS.test(says)) {
    const items = (await clearingItems(s, c, clear.id)).filter((i) => i.date <= line.date && gap(line.date, i.date) <= 10), days = [...new Set(items.map((i) => i.date))].sort(), fits = [];
    for (let i = 0; i < days.length; i++) for (let j = i; j < days.length; j++) {
      const set = items.filter((x) => x.date >= days[i] && x.date <= days[j]), gross = set.reduce((n, x) => n + x.amountMinor, 0);
      if (gross >= value && (gross - value) / gross <= cfg.cardFeePct / 100) fits.push({ set, gross, from: days[i], to: days[j] });
    }
    const feeGl = c.active(cfg.cardFeeAccountId) ? Number(cfg.cardFeeAccountId) : bank.chargesAccountId;
    const pick = fits.length === 1 ? fits[0] : cfg.lastCardFee != null ? fits.map((f) => [Math.abs((f.gross - value) / f.gross - cfg.lastCardFee), f]).filter(([x]) => x < 0.0011).sort((a, b) => a[0] - b[0]).map(([, f]) => f)[0] : null;
    if (pick) {
      const fee = pick.gross - value;
      return out("CARD", `Card takings ${day(pick.from)}${pick.to === pick.from ? "" : " – " + day(pick.to)}`, `${pick.set.length} card receipt(s) of ${(pick.gross / 100).toFixed(2)}${fee ? `, commission ${(fee / 100).toFixed(2)} (${((fee / pick.gross) * 100).toFixed(2)}%)` : ""}`, { clearingId: clear.id, keys: pick.set.map((x) => x.key), feeMinor: fee, glAccountId: feeGl, ready: !fee || c.active(feeGl), auto: !exact && (!fee || c.active(feeGl)) });
    }
  }

  // 7. charges and interest every bank writes in much the same words
  if (value < 0 && CHARGE.test(says)) return out("CHARGE", c.active(bank.chargesAccountId) ? `Post to ${nameOf(c, bank.chargesAccountId)}` : "Bank charge", "Bank charge", { glAccountId: bank.chargesAccountId || null, ready: c.active(bank.chargesAccountId), auto: cfg.postCharges && small && !exact && c.active(bank.chargesAccountId) });
  if (value > 0 && INTEREST.test(says)) return out("INTEREST", c.active(bank.interestAccountId) ? `Post to ${nameOf(c, bank.interestAccountId)}` : "Bank interest", "Interest received", { glAccountId: bank.interestAccountId || null, ready: c.active(bank.interestAccountId), auto: cfg.postCharges && small && !exact && c.active(bank.interestAccountId) });

  if (best) return out("MATCH", `Match ${best.erpItems.length > 1 ? best.erpItems.length + " entries" : best.erpItems[0].number}`, best.reason, { index: 0, ready: line.suggestions.length === 1 && !best.differenceMinor });

  // 8. a receipt or payment nobody has entered yet
  const ar = value > 0, parties = ar ? c.customers : c.suppliers, docs = c.documents.filter((x) => x.kind === (ar ? "AR_INVOICE" : "AP_BILL") && x.status === "POSTED" && x.outstandingMinor > 0 && x.date <= line.date && (!x.currencyCode || x.currencyCode === (bank.currencyCode || x.currencyCode)));
  const packed = bankReference.normalizeReference(says), quoted = docs.filter((x) => { const n = bankReference.normalizeReference(x.number), e = bankReference.normalizeReference(x.externalRef); return (n.length >= 5 && packed.includes(n)) || (!ar && e.length >= 5 && packed.includes(e)); });
  const known = c.rules.find((r) => r.ruleType === "LEARNED" && r.signature === sig && sig && r.counterpartyId)?.counterpartyId;
  const words = (p) => bankRecon.plainName(p.name);
  let party = quoted.length && new Set(quoted.map((x) => x.partyId)).size === 1 ? parties.find((p) => p.id === quoted[0].partyId) : parties.find((p) => p.id === known);
  if (!party) { const hits = parties.filter((p) => { const w = words(p); return w.length >= 4 && says.includes(w); }); if (hits.length === 1) party = hits[0]; }
  let from = party ? docs.filter((x) => x.partyId === party.id) : [];
  if (!party) { const same = docs.filter((x) => x.outstandingMinor === size); if (same.length === 1) { party = parties.find((p) => p.id === same[0].partyId); from = same; } }
  if (party) {
    from.sort((a, b) => Number(quoted.includes(b)) - Number(quoted.includes(a)) || (a.dueDate || a.date).localeCompare(b.dueDate || b.date));
    const only = from.find((x) => x.outstandingMinor === size && (quoted.includes(x) || !quoted.length)), allocations = [];
    let left = size;
    for (const x of only ? [only] : from) { if (!left) break; const take = Math.min(left, x.outstandingMinor); allocations.push({ documentId: x.id, number: x.number, amountMinor: take }); left -= take; }
    return out(ar ? "AR_RECEIPT" : "AP_PAYMENT", `${ar ? "Receipt from" : "Payment to"} ${party.name}`, allocations.length ? `Not entered yet · ${allocations.map((x) => x.number).join(", ")}${left ? " and prepayment" : ""}` : "Not entered yet · prepayment", { partyId: party.id, allocations, module: ar ? "SALES" : "PURCHASES" });
  }
  if (value > 0 && c.active(bank.suspenseAccountId)) return out("SUSPENSE", "Hold until identified", nameOf(c, bank.suspenseAccountId), { ready: true, auto: cfg.holdAfterDays > 0 && gap(localDay(), line.date) >= cfg.holdAfterDays, last: true });
  return out("ASK", "Choose what this is", "Nothing in the ledger fits", { ready: false });
}

// ------------------------------------------------------------------ doing it
const allowed = (s, module) => s.isAdmin || s.authUser?.role === "ADMIN" || (s.authUser?.permissions || []).some((p) => p.companyId === s.companyId && p.moduleCode === module && p.canWrite);
async function learn(s, line, p) {
  const sig = signature(line);
  if (!sig) return;
  const old = (await s.all("bankMatchRules", { bankAccountId: line.bankAccountId, ruleType: "LEARNED" })).find((r) => r.signature === sig);
  const bank = await s.get("bankAccounts", line.bankAccountId), need = settingsOf(bank).learnAfter;
  const posting = ["CHARGE", "INTEREST", "OTHER", "TRANSFER"].includes(p.type) ? { type: p.type, glAccountId: p.glAccountId ? Number(p.glAccountId) : null, taxCode: p.taxCode || null, toBankAccountId: p.toBankAccountId ? Number(p.toBankAccountId) : null } : null;
  const same = old && (posting ? JSON.stringify(old.action) === JSON.stringify(posting) : old.counterpartyId === p.partyId), seen = same ? old.seen + 1 : 1;
  const row = { name: sig.slice(1), action: posting, counterpartyId: posting ? null : p.partyId, seen, maxAmountMinor: Math.max(same ? old.maxAmountMinor || 0 : 0, Math.abs(signed(line))), autoConfirm: !!posting && need > 0 && seen >= need, ...(seen >= need ? { undone: false } : {}) };
  if (old) return s.set("bankMatchRules", old.id, row);
  return s.add("bankMatchRules", { bankAccountId: line.bankAccountId, ruleType: "LEARNED", signature: sig, keyword: "", priority: 50, isActive: true, ...row });
}
export async function apply(s, lineId, p, { auto = false } = {}) {
  const line = await s.get("bankLines", lineId), bank = await s.get("bankAccounts", line.bankAccountId), method = auto ? "AUTO_POSTED" : undefined, why = p.why || p.label || (p.glAccountId ? await s.get("accounts", p.glAccountId).then((a) => `${a.code} ${a.name}`) : null);
  if (!open(line)) fail("This line has already been dealt with", 409);
  const need = p.type === "RETURNED" || p.type === "AR_RECEIPT" ? "SALES" : p.type === "AP_PAYMENT" ? "PURCHASES" : null;
  if (need && auto) fail("Receipts and payments are entered by a person");
  if (need && !allowed(s, need)) fail(`This creates an entry in ${need === "SALES" ? "Receivables" : "Payables"}. You need write rights there`, 403);
  const reason = p.reason || (auto ? `Automatic: ${why || p.type}` : `Bank reconciliation: ${why || p.type}`);
  let result;
  if (p.type === "MATCH") {
    if (p.keys?.length) result = await bankRecon.match(s, { bankAccountId: bank.id, bankLineIds: [line.id], erpItems: p.keys.map((key) => ({ key })), differenceAccountId: p.glAccountId, method: "SUGGESTED_ACCEPTED", why: "Chosen by the user" });
    else result = await bankRecon.actSuggestion(s, line.id, { action: "accept", index: p.index || 0, differenceAccountId: p.glAccountId || bank.chargesAccountId, why });
    const item = result.erpItems.find((i) => i.partyId);
    if (item && result.bankLineIds.length === 1) await learn(s, line, { type: "MATCH", partyId: item.partyId });
  } else if (p.type === "CORRECTION") {
    const other = await s.get("bankLines", p.otherLineId), first = other.date <= line.date ? other : line, last = first === other ? line : other;
    await bankRecon.exception(s, first.id, { type: "BANK_ERROR", reason });
    result = await bankRecon.exception(s, first.id, { type: "CLEAR_ERROR", correctingLineId: last.id, reason });
  } else if (p.type === "CARD") result = await cardSettlement(s, bank, line, p, { method, reason, why });
  else {
    const gl = Number(p.glAccountId) || undefined;
    if (["CHARGE", "INTEREST", "OTHER"].includes(p.type) && !gl) fail("Choose the account to post to");
    if (p.type === "OTHER") { const a = await d.account(s, gl); if ((await s.all("bankAccounts")).some((b) => b.glAccountId === a.id)) fail("Use Transfer for money moved to another cash account"); }
    result = await bankRecon.createEntry(s, line.id, { type: p.type, glAccountId: gl, taxCode: p.taxCode || null, toBankAccountId: p.toBankAccountId, partyId: p.partyId, allocations: (p.allocations || []).map(({ documentId, amountMinor }) => ({ documentId: Number(documentId), amountMinor: num(amountMinor, "Amount", 1) })), settlementId: p.settlementId, method, why, reason });
    // the first charge or interest account chosen becomes the account's setting
    if (p.type === "CHARGE" && !bank.chargesAccountId) await s.set("bankAccounts", bank.id, { chargesAccountId: gl });
    if (p.type === "INTEREST" && !bank.interestAccountId) await s.set("bankAccounts", bank.id, { interestAccountId: gl });
    if (p.type === "TRANSFER") {
      // the other account's line belongs to the same entry
      const to = await s.get("bankAccounts", p.toBankAccountId), item = (await bankRecon.bankItems(s, to)).find((i) => i.journalId === result.result.id);
      const twin = p.otherLineId ? await s.get("bankLines", p.otherLineId) : null;
      if (item && twin && open(twin) && signed(twin) === item.amountMinor) await bankRecon.match(s, { bankAccountId: to.id, bankLineIds: [twin.id], erpItems: [item], method: method || "CREATED_FROM_LINE", why, reason });
    }
    if (!auto && p.remember !== false && p.type !== "SUSPENSE" && p.type !== "RETURNED") await learn(s, line, p);
  }
  if (auto && p.ruleId) { const r = (await s.all("bankMatchRules", { id: p.ruleId }))[0]; if (r) await s.set("bankMatchRules", r.id, { used: (r.used || 0) + 1, lastUsed: line.date }); }
  return result;
}
async function cardSettlement(s, bank, line, p, { method, reason, why }) {
  const clear = await s.get("bankAccounts", p.clearingId), items = (await bankRecon.bankItems(s, clear)).filter((i) => p.keys.includes(i.key)), value = signed(line);
  if (items.length !== p.keys.length) fail("Some of these card receipts are already settled", 409);
  const gross = items.reduce((n, i) => n + i.baseAmountMinor, 0), fee = gross - value;
  if (fee < 0) fail("The bank paid more than the card receipts chosen");
  if (fee && !p.glAccountId) fail("Choose the account for card commission");
  if (fee) await d.account(s, p.glAccountId, "EXPENSE");
  const prior = s.bankReferenceInput;
  s.bankReferenceInput = { bankRef: `STMT-${line.id}`, paymentMethod: "CARD" };
  const j = await d.journal(s, line.date, `Card settlement: ${line.description}`, [{ accountId: bank.glAccountId, debitMinor: value }, ...(fee ? [{ accountId: Number(p.glAccountId), debitMinor: fee }] : []), { accountId: clear.glAccountId, creditMinor: gross }], "BANK_LINE_ENTRY", line.id);
  s.bankReferenceInput = prior;
  const mine = (await bankRecon.bankItems(s, bank)).find((i) => i.journalId === j.id), theirs = (await bankRecon.bankItems(s, clear)).find((i) => i.journalId === j.id);
  const m = await bankRecon.match(s, { bankAccountId: bank.id, bankLineIds: [line.id], erpItems: [mine], method: method || "CREATED_FROM_LINE", why, reason });
  // inside the card account the receipts and the payout clear each other
  await s.add("bankMatches", { bankAccountId: clear.id, bankLineIds: [], erpItems: [...items, theirs], bankTotalMinor: 0, erpTotalMinor: 0, differenceMinor: 0, adjustmentJournalId: null, matchType: "INTERNAL", method: "AUTO", why, status: "ACTIVE", clearedOn: line.date, matchedBy: s.userId, matchedAt: new Date().toISOString(), reconId: null });
  await s.set("bankAccounts", bank.id, { automation: { ...settingsOf(await s.get("bankAccounts", bank.id)), cardClearingId: clear.id, lastCardFee: gross ? fee / gross : 0 } });
  return { result: j, match: m };
}
// Takes back what was done with a line, including the entry that was made for it.
export async function undo(s, lineId, b = {}) {
  const line = await s.get("bankLines", lineId), reason = String(b.reason || "").trim() || "Undone in bank reconciliation";
  if (line.status === "RECONCILED") fail("This line is in an approved reconciliation. Reopen the reconciliation first", 409);
  if (line.exceptionType === "BANK_ERROR_CORRECTED") {
    for (const id of [line.id, line.correctingLineId]) await s.set("bankLines", id, { exceptionType: null, exceptionReason: null, status: "UNMATCHED", correctingLineId: null, autoExcluded: true });
    await s.audit("BANK_CORRECTION_UNDONE", line.id, { reason });
    return { undone: true };
  }
  if (line.status !== "MATCHED" || !line.matchId) fail("There is nothing to undo on this line");
  const m = await s.get("bankMatches", line.matchId), own = [];
  for (const i of m.erpItems) { const j = await s.get("journals", i.journalId); if (j.sourceType === "BANK_LINE_ENTRY" && !j.reversalJournalId) own.push(j); }
  if (line.resolvedJournalId) fail("This deposit has been identified and allocated. Reverse the allocation in Receivables first", 409);
  for (const x of (await s.all("bankMatches")).filter((x) => x.status === "ACTIVE" && (x.id === m.id || x.erpItems.some((i) => own.some((j) => j.id === i.journalId))))) await bankRecon.unmatch(s, x.id, { reason });
  for (const j of own) {
    const back = await d.journal(s, j.entryDate, `Undo: ${j.memo}`.slice(0, 1000), d.mirror(j.lines), "BANK_LINE_ENTRY_REVERSAL", j.sourceId);
    await s.set("journals", j.id, { reversalJournalId: back.id, reversalDate: j.entryDate });
    await bankReference.offsetPair(s, j.id, back.id, j.entryDate);
  }
  await s.set("bankLines", line.id, { autoExcluded: true, ...(line.exceptionType === "SUSPENSE" ? { exceptionType: null, unidentified: false, suspenseAccountId: null } : {}) });
  // a rule that was wrong once asks again before it acts alone
  const sig = signature(line);
  for (const r of await s.all("bankMatchRules", { bankAccountId: line.bankAccountId, ruleType: "LEARNED" })) if (r.signature === sig) await s.set("bankMatchRules", r.id, { seen: 0, autoConfirm: false, undone: true });
  await s.audit("BANK_LINE_UNDONE", line.id, { reason, journals: own.map((j) => j.id) });
  const c = await facts(s, await s.get("bankAccounts", line.bankAccountId)), fresh = await s.get("bankLines", line.id);
  const options = await bankRecon.candidates(s, fresh, c.bank);
  await s.set("bankLines", line.id, { status: options.length ? "SUGGESTED" : "UNMATCHED", suggestions: options });
  return { undone: true, reversed: own.length };
}

// ------------------------------------------------------------------ one run
export async function run(s, bankId) {
  const bank = await s.get("bankAccounts", bankId), cfg = settingsOf(bank);
  const matched = await bankRecon.MatchingEngine.run(s, bank.id, cfg.level);
  let posted = 0;
  const notes = [];
  if ((await s.all("bankLines", { bankAccountId: bank.id })).some((l) => open(l) && !l.autoExcluded)) {
    const c = await facts(s, bank);
    for (const line of c.bankLines.filter((l) => l.bankAccountId === bank.id && open(l) && !l.autoExcluded).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
      if (!open(line) || (bank.lastReconciledDate && line.date <= bank.lastReconciledDate)) continue;
      const p = await propose(s, c, line);
      if (!p.auto || !p.ready) continue;
      if (p.type !== "CORRECTION") { try { await d.openPeriod(s, line.date); } catch (e) { notes.push(`${line.date} ${line.description}: ${e.message}`); continue; } }
      const before = (s.createdJournalIds || []).length;
      // a filed VAT month, a closed account or another account's approved reconciliation leaves the line to the user
      try { await apply(s, line.id, p, { auto: true }); } catch (e) { if (!e.status || e.status >= 500 || (s.createdJournalIds || []).length > before) throw e; notes.push(`${line.date} ${line.description}: ${e.message}`); continue; }
      for (const id of [line.id, p.otherLineId]) { const x = c.bankLines.find((l) => l.id === id); if (x) x.status = "MATCHED"; }
      if (p.type === "CARD") c.clearing.delete(p.clearingId);
      posted++;
    }
  }
  const left = (await s.all("bankLines", { bankAccountId: bank.id })).filter(open);
  await s.set("bankAccounts", bank.id, { automationRunAt: new Date().toISOString() });
  let submitted = null;
  if (cfg.autoSubmit && !left.length && (matched.matched || posted)) { try { submitted = await finish(s, { bankAccountId: bank.id }); } catch (e) { if (!e.status) throw e; notes.push(e.message); } }
  return { matched: matched.matched, posted, toConfirm: left.length, suggested: matched.suggested, unmatched: left.filter((l) => l.status === "UNMATCHED").length, notes, submitted: submitted?.id || null };
}
// Every bank of the company: the nightly timer and the automation schedule.
export async function runAll(s) {
  const out = [];
  for (const bank of await s.all("bankAccounts")) {
    if (bank.isActive === false) continue;
    const r = await run(s, bank.id), today = localDay(), old = (await s.all("bankLines", { bankAccountId: bank.id })).filter((l) => open(l) && gap(today, l.date) > 7).length;
    await s.add("bankNotifications", { bankAccountId: bank.id, date: today, unmatchedOlderThan7Days: old, status: "PENDING", ...r });
    out.push({ bankAccountId: bank.id, bank: bankName(bank), ...r, unmatchedOlderThan7Days: old });
  }
  return out;
}

// ------------------------------------------------------------------ statements
export async function importStatement(s, b) {
  const bytes = Buffer.from(String(b.fileBase64 || ""), "base64"), given = b.map ? { map: b.map, headerRow: b.headerRow } : null;
  const file = await read(bytes, given), banks = (await s.all("bankAccounts")).filter((x) => x.isActive !== false), digits = (x) => String(x.accountNumber || "").replace(/\D/g, "");
  const same = (x) => digits(x).length >= 6 && file.accounts.some((n) => n.endsWith(digits(x)) || digits(x).endsWith(n));
  const owner = banks.find(same);
  let bank = b.bankAccountId ? banks.find((x) => x.id === Number(b.bankAccountId)) : owner || (banks.length === 1 ? banks[0] : null);
  if (!bank) fail("Choose the bank account for this statement");
  if (owner && owner.id !== bank.id) fail(`This statement belongs to ${bankName(owner)}, not ${bankName(bank)}`, 409);
  if (["CSV", "XLSX"].includes(file.format) && !file.table) return { needsColumns: true, sample: file.sample, fileName: b.fileName };
  const keep = { originalBase64: b.fileBase64, fileName: String(b.fileName || "statement").slice(0, 200) };
  let request = { bankAccountId: bank.id, format: file.format, fileBase64: b.fileBase64, fileName: b.fileName }, skipped = [], early = 0;
  if (file.table) {
    const t = file.table, q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`, lines = t.lines.filter((l) => !bank.lastReconciledDate || l.date > bank.lastReconciledDate);
    early = t.lines.length - lines.length; skipped = t.skipped;
    if (!lines.length) fail(early ? `All ${early} lines are on or before ${bank.lastReconciledDate}, which is already reconciled` : "The statement has no transactions", 409);
    const whole = !early && t.openingMinor != null && t.closingMinor != null;
    request = { bankAccountId: bank.id, format: "CSV", mapping: { date: "date", description: "description", reference: "reference", chequeNumber: "cheque", amount: "amount", dateFormat: "YYYY-MM-DD" }, content: "date,description,reference,cheque,amount\n" + lines.map((l) => [l.date, q(l.description), q(l.reference), q(l.chequeNumber), (l.amountMinor / 100).toFixed(2)].join(",")).join("\n"), ...(whole ? { openingBalanceMinor: t.openingMinor, closingBalanceMinor: t.closingMinor } : t.closingMinor != null ? { closingBalanceMinor: t.closingMinor } : {}) };
  }
  const pv = await bankRecon.previewImport(s, { ...request, keep: { ...keep, format: file.format } });
  const sum = await bankRecon.confirmImport(s, pv.id, { confirmOpeningDifference: true, acceptValidRows: true, auto: run });
  return { ...sum, bankAccountId: bank.id, bank: bankName(bank), skipped: [...skipped, ...pv.errors.map((e) => ({ row: e.row, message: e.message }))].slice(0, 50), early, warning: pv.warning && !sum.duplicates ? pv.warning : null, from: pv.lines.map((l) => l.date).sort()[0], closingBalanceMinor: pv.closingBalanceMinor };
}

// ------------------------------------------------------------------ the screen
export async function board(s, bankId, to) {
  s.fast();
  const c = await facts(s, await s.get("bankAccounts", bankId)), { bank } = c, mine = c.bankLines.filter((l) => l.bankAccountId === bank.id && l.status !== "DELETED");
  const last = mine.map((l) => l.date).sort().at(-1) || localDay(), session = c.bankReconSessions.find((r) => r.bankAccountId === bank.id && !["APPROVED", "CANCELLED"].includes(r.status));
  const end = session?.periodTo || to || last, from = bank.lastReconciledDate ? addDays(bank.lastReconciledDate, 1) : [mine.map((l) => l.date).sort()[0] || end, end].sort()[0];
  const w = await bankRecon.workspace(s, bank.id, from <= end ? from : end, end, { light: true }), matches = new Map(w.matches.map((m) => [m.id, m]));
  // The balance the bank shows after the last line. A file without balances is carried on
  // from the last balance that is known: an earlier statement or the last reconciliation.
  if (!session || session.periodTo !== end || session.status === "IN_PROGRESS") {
    const upTo = mine.filter((l) => l.date <= end), final = upTo.map((l) => l.date).sort().at(-1);
    const bases = (await s.all("bankStatementImports", { bankAccountId: bank.id })).filter((r) => r.status === "ACTIVE" && r.closingBalanceMinor != null && r.lines?.length).map((r) => ({ date: r.lines.map((l) => l.date).sort().at(-1), balance: r.closingBalanceMinor, importId: r.id }));
    if (bank.lastReconciledDate && bank.lastReconciledBalanceMinor != null) bases.push({ date: bank.lastReconciledDate, balance: bank.lastReconciledBalanceMinor });
    const base = bases.filter((x) => x.date <= end).sort((a, b) => b.date.localeCompare(a.date) || (b.importId || 0) - (a.importId || 0))[0], after = (l) => l.date > base.date || (l.date === base.date && !!base.importId && l.importId > base.importId);
    if (base && final) {
      const b = w.balance, closing = base.balance + upTo.filter(after).reduce((n, l) => n + signed(l), 0);
      Object.assign(b, { statementClosingBalanceMinor: closing, worked: upTo.some(after), adjustedBankBalanceMinor: closing + b.depositsInTransitMinor - b.unpresentedPaymentsMinor + b.bankErrorAdjustmentMinor });
      b.differenceMinor = b.adjustedBankBalanceMinor - b.adjustedBookBalanceMinor;
    }
  }
  const todo = [], done = [];
  for (const l of mine.filter((l) => l.date <= end).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const row = { id: l.id, date: l.date, description: l.description, reference: l.reference, amountMinor: signed(l) };
    if (open(l)) { const p = await propose(s, c, l); todo.push({ ...row, proposal: { ...p, allowed: !p.module || allowed(s, p.module) }, choices: (l.suggestions || []).slice(0, 8).map((x, index) => ({ index, score: x.score, reason: x.reason, differenceMinor: x.differenceMinor, items: x.erpItems.map(({ key, number, date, description, reference, amountMinor }) => ({ key, number, date, description, reference, amountMinor })) })) }); }
    else if (l.date >= from || l.status === "MATCHED") { const m = matches.get(l.matchId); done.push({ ...row, status: l.status, how: l.exceptionType === "BANK_ERROR" ? "BANK_ERROR" : l.exceptionType === "BANK_ERROR_CORRECTED" ? "CORRECTION" : m?.method || "MANUAL", why: m?.why || l.exceptionReason || "", items: (m?.erpItems || []).map((i) => ({ number: i.number, journalId: i.journalId, description: i.description, amountMinor: i.amountMinor })), held: !!l.unidentified }); }
  }
  const rules = c.bankMatchRules.filter((r) => !r.bankAccountId || r.bankAccountId === bank.id).map((r) => ({ id: r.id, version: r.version, ruleType: r.ruleType, name: r.name, does: r.ruleType === "LEARNED" ? (r.action ? (r.action.type === "TRANSFER" ? `Transfer · ${bankName(c.bankAccounts.find((b) => b.id === r.action.toBankAccountId) || {})}` : nameOf(c, r.action.glAccountId)) : `Recognises ${[...c.customers, ...c.suppliers].find((p) => p.id === r.counterpartyId)?.name || "a party"}`) : r.ruleType === "AUTO_POST" ? nameOf(c, r.glAccountId || (r.entryType === "INTEREST" ? bank.interestAccountId : bank.chargesAccountId)) : r.ruleType === "NARRATIVE_KEYWORD" ? `Recognises ${[...c.customers, ...c.suppliers].find((p) => p.id === r.counterpartyId)?.name || "a party"}` : "Finds references", keyword: r.ruleType === "LEARNED" ? r.signature.slice(1) : r.keyword || r.pattern, seen: r.seen || 0, used: r.used || 0, autoConfirm: !!r.autoConfirm, posts: r.ruleType === "AUTO_POST" || !!r.action, isActive: r.isActive !== false }));
  const auto = done.filter((l) => ["AUTO", "AUTO_POSTED", "CORRECTION"].includes(l.how)).length;
  const feed = (await s.all("bankFeeds", { bankAccountId: bank.id })).find((f) => f.status === "ACTIVE");
  return {
    bank: { id: bank.id, code: bank.code, name: bank.name, accountNumber: bank.accountNumber ? "•••• " + String(bank.accountNumber).slice(-4) : "", currencyCode: bank.currencyCode, chargesAccountId: bank.chargesAccountId || null, interestAccountId: bank.interestAccountId || null, suspenseAccountId: bank.suspenseAccountId || null, amountToleranceMinor: bank.amountToleranceMinor || 0, dateWindowDays: bank.dateWindowDays ?? 5, openingReconciledBalanceMinor: bank.openingReconciledBalanceMinor || 0, version: bank.version, lastReconciledDate: bank.lastReconciledDate || null, runAt: bank.automationRunAt || null },
    settings: c.cfg, from, to: end, balance: w.balance, todo, done: done.reverse(), auto,
    outstanding: w.erpItems.map(({ key, date, number, reference, description, amountMinor, paymentMethod, chequeNumber }) => ({ key, date, number, reference, description, amountMinor, paymentMethod, chequeNumber, days: gap(localDay(), date) })).sort((a, b) => a.date.localeCompare(b.date)),
    rules, session: session ? { id: session.id, version: session.version, status: session.status, periodFrom: session.periodFrom, periodTo: session.periodTo, preparedBy: session.preparedBy, rejectionReason: session.rejectionReason || "" } : null,
    history: w.history.filter((r) => r.status === "APPROVED").sort((a, b) => b.periodTo.localeCompare(a.periodTo)).map((r) => ({ id: r.id, version: r.version, periodFrom: r.periodFrom, periodTo: r.periodTo, statementClosingBalanceMinor: r.statementClosingBalanceMinor, approvedAt: r.approvedAt })),
    imports: w.imports.filter((r) => r.status === "ACTIVE").slice(0, 24).map((r) => ({ id: r.id, fileName: r.fileName, confirmedAt: r.confirmedAt, imported: r.summary?.imported, duplicates: r.summary?.duplicates, closingBalanceMinor: r.closingBalanceMinor })),
    feed: feed ? { createdAt: feed.createdAt, lastAt: feed.lastAt || null, lastResult: feed.lastResult || "" } : null,
  };
}
export async function confirmAll(s, bankId) {
  let done = 0;
  const skipped = [], c = await facts(s, await s.get("bankAccounts", bankId));
  for (const line of c.bankLines.filter((l) => l.bankAccountId === c.bank.id && open(l))) {
    if (!open(line)) continue;
    const p = await propose(s, c, line);
    // entries in other areas and deposits to hold are always confirmed one by one
    if (!p.ready || p.module || p.last) { skipped.push(line.id); continue; }
    try { await d.openPeriod(s, line.date); } catch { skipped.push(line.id); continue; }
    const fresh = await s.get("bankLines", line.id);
    if (!open(fresh) || (p.type === "MATCH" && !(await stillFree(s, c.bank, fresh)))) { skipped.push(line.id); continue; }
    await apply(s, line.id, p);
    for (const id of [line.id, p.otherLineId, ...(p.type === "MATCH" ? line.suggestions[0].bankLineIds || [] : [])]) { const x = c.bankLines.find((l) => l.id === id); if (x) x.status = "MATCHED"; }
    if (p.type === "CARD") c.clearing.delete(p.clearingId);
    done++;
  }
  return { done, left: skipped.length };
}
async function stillFree(s, bank, line) { const keys = new Set((await bankRecon.bankItems(s, bank)).map((i) => i.key)); return line.suggestions[0].erpItems.every((i) => keys.has(i.key)); }

// Closes the period: the reconciliation is opened, checked and sent for approval in one step.
export async function finish(s, b) {
  const v = await board(s, b.bankAccountId, b.to), { bank } = v;
  if (v.session?.status === "SUBMITTED") fail("This reconciliation is already waiting for approval", 409);
  const closing = b.closingBalanceMinor ?? v.balance.statementClosingBalanceMinor;
  if (closing == null) fail("Enter the closing balance on the statement");
  if (v.todo.length) fail(`${v.todo.length} statement line(s) still need an answer`, 409);
  let r = v.session;
  if (!r) r = await bankRecon.startSession(s, { bankAccountId: bank.id, periodFrom: v.from, periodTo: v.to, statementClosingBalanceMinor: closing });
  else if (b.closingBalanceMinor != null) r = await bankRecon.sessionAction(s, r.id, "update", { version: r.version, statementClosingBalanceMinor: closing });
  r = await bankRecon.sessionAction(s, r.id, "submit", { version: r.version });
  if (v.settings.approval === "ONE_PERSON" && b.approve !== false && approver(s)) r = await bankRecon.sessionAction(s, r.id, "approve", { version: r.version });
  else s.bankToApprove = { bank: bankName(bank), to: v.to };
  return { id: r.id, version: r.version, status: r.status };
}
const approver = (s) => { try { bankRecon.requireFinanceManager(s); return true; } catch { return false; } };

// ------------------------------------------------------------------ settings, rules, feed
export async function saveSettings(s, b) {
  bankRecon.requireFinanceManager(s);
  const bank = await s.get("bankAccounts", b.bankAccountId), old = settingsOf(bank), n = { ...old };
  if (b.level != null) { if (!["CAREFUL", "STANDARD", "FULL"].includes(b.level)) fail("Unknown matching level"); n.level = b.level; }
  if (b.approval != null) { if (!["TWO_PERSON", "ONE_PERSON"].includes(b.approval)) fail("Unknown approval setting"); n.approval = b.approval; }
  for (const k of ["postCharges", "matchTransfers", "autoSubmit"]) if (b[k] != null) n[k] = !!b[k];
  for (const [k, max] of [["limitMinor", 1e11], ["learnAfter", 10], ["cardFeePct", 15], ["holdAfterDays", 365]]) if (b[k] != null) { const v = Number(b[k]); if (!(v >= 0 && v <= max)) fail(`Check the value of ${k}`); n[k] = k === "cardFeePct" ? v : Math.round(v); }
  if (b.cardClearingId !== undefined) { n.cardClearingId = b.cardClearingId ? (await s.get("bankAccounts", b.cardClearingId)).id : null; if (n.cardClearingId === bank.id) fail("Choose another cash account for card takings"); }
  if (b.cardFeeAccountId !== undefined) n.cardFeeAccountId = b.cardFeeAccountId ? (await d.account(s, b.cardFeeAccountId, "EXPENSE")).id : null;
  const patch = { automation: n };
  for (const [k, type] of [["chargesAccountId", "EXPENSE"], ["interestAccountId", "INCOME"], ["suspenseAccountId", "LIABILITY"]]) if (b[k] !== undefined) patch[k] = b[k] ? (await d.account(s, b[k], type)).id : null;
  for (const [k, max] of [["amountToleranceMinor", 1e7], ["dateWindowDays", 90]]) if (b[k] != null) { const v = num(b[k], k); if (v > max) fail(`Check the value of ${k}`); patch[k] = v; }
  const r = await s.set("bankAccounts", bank.id, patch);
  await s.audit("BANK_AUTOMATION_CHANGED", bank.id, { before: old, after: n });
  return { id: bank.id, settings: settingsOf(r) };
}
export async function ruleAction(s, b) {
  const r = await s.get("bankMatchRules", b.ruleId);
  if (b.action === "delete") { await s.collection("bankMatchRules").deleteOne({ companyId: s.companyId, id: r.id }, { session: s.session }); await s.audit("BANK_RULE_DELETED", r.id, { rule: r }); return { id: r.id, deleted: true }; }
  if (b.action === "auto") { if (r.ruleType === "LEARNED" && !r.action) fail("This rule only recognises a name"); return s.set("bankMatchRules", r.id, { autoConfirm: !!b.value }); }
  if (b.action === "active") return s.set("bankMatchRules", r.id, { isActive: !!b.value });
  fail("Unknown rule action");
}
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
// A private address that a bank link, a mailbox script or a scheduled job can send statements to.
export async function createFeed(s, bankId, tenant) {
  bankRecon.requireFinanceManager(s);
  const bank = await s.get("bankAccounts", bankId);
  for (const f of await s.all("bankFeeds", { bankAccountId: bank.id })) if (f.status === "ACTIVE") await s.set("bankFeeds", f.id, { status: "REPLACED" });
  const key = crypto.randomBytes(32).toString("base64url");
  const f = await s.add("bankFeeds", { bankAccountId: bank.id, keyHash: sha(key), userId: s.userId, status: "ACTIVE" });
  await s.audit("BANK_FEED_CREATED", f.id, { bankAccountId: bank.id });
  return { id: f.id, path: `/api/bank-feed/${tenant}/${s.companyId}/${bank.id}`, key };
}
export async function stopFeed(s, bankId) {
  bankRecon.requireSupervisor(s);
  for (const f of await s.all("bankFeeds", { bankAccountId: Number(bankId) })) if (f.status === "ACTIVE") { await s.set("bankFeeds", f.id, { status: "STOPPED" }); await s.audit("BANK_FEED_STOPPED", f.id); }
  return { id: Number(bankId), stopped: true };
}
export async function feedUser(db, companyId, bankId, key) {
  const f = await db.collection("bankFeeds").findOne({ companyId, bankAccountId: bankId, status: "ACTIVE" });
  const given = Buffer.from(sha(String(key || ""))), want = Buffer.from(f?.keyHash || sha("no feed"));
  if (!f || !crypto.timingSafeEqual(given, want)) fail("This statement address or its key is not valid", 401);
  const user = await db.collection("users").findOne({ id: f.userId, isActive: true });
  if (!user) fail("The person who set up this address is no longer active", 401);
  return { feed: f, user };
}
