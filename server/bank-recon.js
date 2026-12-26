import {
  rate as currencyRate,
  convert as currencyConvert,
} from "./currency.js";
import * as d from "./domain.js";
import * as e from "./enterprise.js";
import { fail } from "./db.js";
import { date, num, text, hash, version, localDay } from "./values.js";
import {
  parseStatement,
  normalizedLine,
  extractReferences,
} from "./bank-import.js";
import {
  normalizeReference,
  missingReferences,
  assertUnlocked,
} from "./bank-reference.js";
const signed = (l) => l.amountMinor ?? l.creditMinor - l.debitMinor,
  dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000),
  sum = (a) => a.reduce((n, x) => n + x, 0);
export function bankSupervisor(s) {
  return (
    s.authUser?.role === "ADMIN" ||
    s.authUser?.permissions?.some(
      (p) =>
        p.companyId === s.companyId &&
        p.moduleCode === "BANKING" &&
        p.canApprove &&
        p.bankRole !== "AUDITOR",
    )
  );
}
export function requireFinanceManager(s) {
  if (
    s.authUser?.role !== "ADMIN" &&
    !s.authUser?.permissions?.some(
      (p) =>
        p.companyId === s.companyId &&
        p.moduleCode === "BANKING" &&
        p.canApprove &&
        p.bankRole === "FINANCE_MANAGER",
    )
  )
    fail("Finance Manager bank role is required", 403);
}
export function requireSupervisor(s) {
  if (!bankSupervisor(s)) fail("Banking approval permission is required", 403);
}
async function safeOffset(s,id){const protectedIds=new Set([...(await s.all('customers')).map(p=>p.controlAccountId),...(await s.all('suppliers')).map(p=>p.controlAccountId),...(await s.all('items')).filter(i=>i.itemType==='STOCK').map(i=>i.inventoryAccountId),...(await s.all('accounts')).filter(a=>['1100','1200','2000','2300','1500'].includes(a.code)).map(a=>a.id)]);if(protectedIds.has(Number(id)))fail('Use the customer/supplier/inventory workflow for control accounts');}
async function audit(s, action, id, before, after, reason) {
  return s.audit(action, id, { before, after, reason: reason || null });
}
async function unlocked(s, bank, when) {
  await assertUnlocked(s, bank.glAccountId, when);
}
const active = (m) => m.status === "ACTIVE";
// A name as banks shorten it: without (Pvt), Ltd, PLC and punctuation
export const plainName = (v) => String(v || "").toUpperCase().replace(/\(?\b(PVT|PRIVATE)\b\)?/g, " ").replace(/\b(LTD|LIMITED|PLC|COMPANY|CO|THE)\b/g, " ").replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const NOISE = new Set("JAN FEB MAR APR MAY JUN JUL AUG SEP SEPT OCT NOV DEC JANUARY FEBRUARY MARCH APRIL JUNE JULY AUGUST SEPTEMBER OCTOBER NOVEMBER DECEMBER REF NO DATE ON DT LKR RS THE OF FOR".split(" "));
// What is constant in the bank's text from month to month: "LEDGER FEE NOV 2026 00123" → "LEDGER FEE"
export const signature = (l) => {
  const w = String(l.description || "").toUpperCase().replace(/[^A-Z0-9& ]+/g, " ").split(" ").filter((x) => x && !/\d/.test(x) && x.length > 1 && !NOISE.has(x)).slice(0, 6);
  return w.length ? (signed(l) > 0 ? "+" : "-") + w.join(" ") : "";
};
export async function bankItems(
  s,
  bank,
  { asOf, includeMatched = false } = {},
) {
  const [journals, refs, bankLines, matches] = await Promise.all([
    s.all("journals"),
    s.all("bankReferences"),
    s.all("bankLines", { bankAccountId: bank.id }),
    s.all("bankMatches", { bankAccountId: bank.id }),
  ]);
  const result = [];
  for (const j of journals) {
    if (asOf && j.entryDate > asOf) continue;
    j.lines.forEach((l, index) => {
      if (
        l.accountId !== bank.glAccountId ||
        index !== j.lines.findIndex((x) => x.accountId === bank.glAccountId)
      )
        return;
      const net = j.lines
        .filter((x) => x.accountId === bank.glAccountId)
        .reduce((n, x) => n + x.debitMinor - x.creditMinor, 0);
      if (!net) return;
      const key = `${j.id}:${index}`,
        ref = refs.find(
          (r) => r.journalId === j.id && r.glAccountId === bank.glAccountId,
        );
      const match = matches.find(
        (m) =>
          active(m) &&
          m.erpItems.some((x) => x.key === key) &&
          (!asOf || !m.clearedOn || m.clearedOn <= asOf) &&
          (!asOf ||
            m.bankLineIds.every(
              (id) => bankLines.find((x) => x.id === id)?.date <= asOf,
            )),
      );
      const legacy = bankLines.find(
        (x) =>
          ["MATCHED", "RECONCILED"].includes(x.status) &&
          x.journalId === j.id &&
          x.lineIndex === index &&
          (!asOf || x.date <= asOf),
      );
      if (
        !includeMatched &&
        (match || legacy || ref?.recon_id || j.excludeFromMatching || (j.offsetDate && (!asOf || j.offsetDate <= asOf)))
      )
        return;
      result.push({
        key,
        journalId: j.id,
        lineIndex: index,
        date: j.entryDate,
        amountMinor: ref ? Math.sign(net) * ref.amountMinor : net,
        baseAmountMinor: net,
        reference: ref?.bank_ref || "",
        bank_ref_norm: ref?.bank_ref_norm || "",
        paymentMethod: ref?.paymentMethod || "",
        chequeNumber: ref?.chequeNumber || null,
        partyId: ref?.partyId || null,
        sourceType: j.sourceType,
        sourceId: j.sourceId,
        transfer: j.lines.length === 2 && refs.filter((r) => r.journalId === j.id).length === 2,
        number: ref?.documentNumber || `JRN-${j.id}`,
        description: l.description || j.memo,
        matched: !!(match || legacy),
        reconId: ref?.recon_id || null,
        bankReferenceId: ref?.id,
      });
    });
  }
  return result;
}
function levenshtein(a, b) {
  if (a.length > 80 || b.length > 80) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prior = row;
    row = [i];
    for (let j = 1; j <= b.length; j++)
      row[j] = Math.min(
        row[j - 1] + 1,
        prior[j] + 1,
        prior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
  }
  return 1 - row[b.length] / Math.max(1, a.length, b.length);
}
export async function candidates(s, line, bank, pool, context) {
  const items = pool || (await bankItems(s, bank)),
    refs = extractReferences(line, bank.referencePatterns || []),
    narrative = (line.description || "").toUpperCase(),
    packed = normalizeReference(`${line.reference || ""} ${line.description || ""}`),
    sig = signature(line),
    // the reference, cheque or document number may stand anywhere in the bank's text
    inText = (v) => !!v && v.length >= 6 && /\d/.test(v) && packed.includes(v),
    tol = bank.amountToleranceMinor || 0;
  const parties = context?.parties || [
      ...(await s.all("customers")),
      ...(await s.all("suppliers")),
    ],
    rules = (context?.rules || (await s.all("bankMatchRules"))).filter(
      (r) =>
        r.isActive !== false &&
        (!r.bankAccountId || r.bankAccountId === bank.id),
    );
  const out = [];
  for (const item of items) {
    if (Math.sign(signed(line)) !== Math.sign(item.amountMinor)) continue;
    const delta = dayDiff(line.date, item.date),
      window =
        item.paymentMethod === "CHEQUE"
          ? (bank.chequeWindowDays ?? 15)
          : (bank.dateWindowDays ?? 5),
      inWindow =
        item.paymentMethod === "CHEQUE"
          ? delta >= 0 && delta <= window
          : Math.abs(delta) <= window;
    const exactRef = item.bank_ref_norm && (refs.includes(item.bank_ref_norm) || (item.paymentMethod !== "CHEQUE" && (inText(item.bank_ref_norm) || inText(normalizeReference(item.number))))),
      exactAmount = signed(line) === item.amountMinor,
      amountDelta = Math.abs(signed(line) - item.amountMinor),
      party = parties.find((x) => x.id === item.partyId),
      aliases = [
        party?.name,
        ...(plainName(party?.name).length >= 4 ? [plainName(party.name)] : []),
        party?.bankAccountNumber,
        ...(party?.bankPayerNames || "").split(";"),
      ].filter(Boolean);
    const nameHit =
      aliases.some((n) => narrative.includes(n.toUpperCase())) ||
      rules.some(
        (r) =>
          r.ruleType === "NARRATIVE_KEYWORD" &&
          r.counterpartyId === item.partyId &&
          narrative.includes(r.keyword.toUpperCase()),
      ) ||
      (["FUND_TRANSFER", "BANK_TRANSACTION"].includes(item.sourceType) && item.transfer && /\b(TRF|TFR|TRANSFER|OWN|INTERNAL|SWEEP)\b|\d{8,}/.test(narrative)) ||
      (!!item.partyId && !!sig && rules.some((r) => r.ruleType === "LEARNED" && r.counterpartyId === item.partyId && r.signature === sig));
    let score = 0,
      tier = 0,
      reason = "";
    if (exactRef && exactAmount && inWindow) {
      score = 100;
      tier = 1;
      reason = "Exact bank reference, amount and date window";
    } else if (
      item.chequeNumber &&
      delta >= 0 &&
      exactAmount &&
      (refs.includes(normalizeReference(item.chequeNumber)) || new RegExp(`(^|\\D)0*${normalizeReference(item.chequeNumber)}(\\D|$)`).test(`${line.reference || ""} ${narrative}`))
    ) {
      score = 98;
      tier = 2;
      reason = "Cheque number and amount after issue date";
    } else if (exactRef && inWindow && amountDelta <= tol) {
      score = 90;
      tier = 3;
      reason = "Reference matches; difference within tolerance";
    } else if (exactRef && inWindow) {
      score = 75;
      tier = 4;
      reason = "Reference matches but amount differs; review required";
    } else if (inWindow && exactAmount) {
      score = nameHit ? 70 : 60;
      tier = nameHit ? 7 : 8;
      reason = nameHit
        ? "Amount/date and counterparty name"
        : "Amount/date only";
    }
    if (!score && exactRef && exactAmount && Math.abs(delta) <= 60) {
      score = 88;
      tier = 9;
      reason = `Reference and amount agree; dates are ${Math.abs(delta)} days apart`;
    }
    let similarity = 0;
    for (const ref of refs) {
      if (item.bank_ref_norm === ref) similarity = 50;
      else if (
        item.bank_ref_norm &&
        (ref.includes(item.bank_ref_norm) || item.bank_ref_norm.includes(ref))
      )
        similarity = Math.max(similarity, 40);
      else if (levenshtein(item.bank_ref_norm, ref) >= 0.8)
        similarity = Math.max(similarity, 30);
    }
    const ranking =
      similarity +
      (exactAmount ? 30 : amountDelta <= tol ? 20 : 0) +
      Math.max(0, 10 - 2 * Math.abs(delta)) +
      (nameHit ? 10 : 0);
    if (!score && inWindow && ranking >= 60) {
      score = Math.min(89, ranking);
      tier = 7;
      reason = "Reference similarity, amount/date and name ranking";
    }
    if (score >= (bank.suggestScore ?? 60))
      out.push({
        erpItems: [item],
        score,
        tier,
        ranking,
        reason,
        differenceMinor: signed(line) - item.amountMinor,
      });
  }
  // Group subset search is bounded by candidates, size and wall time; ambiguity stays a suggestion.
  if (bank.allowGroups !== false && !out.some((o) => o.score >= 90)) {
    const choices = items
      .filter(
        (i) =>
          Math.sign(i.amountMinor) === Math.sign(signed(line)) &&
          Math.abs(dayDiff(line.date, i.date)) <= (bank.dateWindowDays ?? 5),
      )
      .slice(0, Math.min(20, bank.maxGroupItems || 20));
    const groups = subsets(choices, signed(line));
    for (const group of groups) {
      const common = group.every(
          (i) => i.bank_ref_norm && i.bank_ref_norm === group[0].bank_ref_norm,
        ),
        hit = common && refs.includes(group[0].bank_ref_norm);
      out.push({
        erpItems: group,
        score: hit ? 95 : 85,
        tier: 5,
        ranking: 0,
        reason: hit
          ? "Exact deposit/batch reference and group total"
          : "Group total; review required",
        differenceMinor: 0,
      });
    }
  }
  return out
    .sort(
      (a, b) =>
        (b.score >= 90 ? 1 : 0) - (a.score >= 90 ? 1 : 0) ||
        (a.score >= 90 && b.score >= 90
          ? a.tier - b.tier
          : b.score - a.score) ||
        b.ranking - a.ranking,
    )
    .slice(0, 30);
}
function subsets(items, target) {
  // largest first, with what is still available known at each step, so hopeless branches stop at once;
  // a fixed number of steps keeps the answer the same on a fast and a slow server
  const found = [], sorted = [...items].sort((a, b) => Math.abs(b.amountMinor) - Math.abs(a.amountMinor)), want = Math.abs(target), rest = Array(sorted.length + 1).fill(0);
  for (let i = sorted.length - 1; i >= 0; i--) rest[i] = rest[i + 1] + Math.abs(sorted[i].amountMinor);
  let steps = 0;
  function walk(i, total, group) {
    if (++steps > 40000 || found.length >= 8) return;
    if (total === want) { if (group.length > 1) found.push([...group]); return; }
    if (i >= sorted.length || total > want || total + rest[i] < want) return;
    walk(i + 1, total + Math.abs(sorted[i].amountMinor), [...group, sorted[i]]);
    walk(i + 1, total, group);
  }
  walk(0, 0, []);
  return found;
}
export class MatchingEngine {
  // level: CAREFUL = reference or cheque number only · STANDARD = also amount with a known name ·
  // FULL = also an amount that fits one entry only. Anything with a second candidate is left to the user.
  static async run(s, bankAccountId, level = "CAREFUL") {
    const bank = await s.get("bankAccounts", bankAccountId),
      lines = (await s.all("bankLines", { bankAccountId })).filter(
        (l) =>
          ["UNMATCHED", "SUGGESTED"].includes(l.status) && !l.exceptionType,
      );
    let matched = 0,
      suggested = 0;
    if (!lines.length) return { matched: 0, suggested: 0, unmatched: 0 };
    const plans = [];
    let pool = await bankItems(s, bank);
    const context = {
      parties: [...(await s.all("customers")), ...(await s.all("suppliers"))],
      rules: await s.all("bankMatchRules"),
    };
    for (const line of lines) {
      const options = await candidates(s, line, bank, pool, context);
      plans.push({ line, options });
    }
    const claims = new Map();
    for (const p of plans)
      if (p.options[0])
        for (const item of p.options[0].erpItems)
          claims.set(item.key, (claims.get(item.key) || 0) + 1);
    for (const { line, options } of plans) {
      const top = options[0],
        ties =
          top &&
          options.filter((o) => o.score === top.score && o.tier === top.tier)
            .length > 1;
      const single = top && top.erpItems.length === 1 && !top.differenceMinor && options.filter((o) => o.erpItems.length === 1 && !o.differenceMinor).length === 1,
        byLevel = single && ((level !== "CAREFUL" && [7, 9].includes(top.tier) && top.erpItems[0].amountMinor === signed(line)) || (level === "FULL" && top.tier === 8));
      const auto =
        top &&
        !ties &&
        !line.autoExcluded &&
        (byLevel || (top.score >= (bank.autoConfirmScore ?? 90) &&
        [1, 2, 3, 5].includes(top.tier))) &&
        top.erpItems.every((i) => claims.get(i.key) === 1) &&
        top.erpItems.every((i) => pool.some((p) => p.key === i.key));
      if (auto) {
        await match(
          s,
          {
            bankAccountId,
            bankLineIds: [line.id],
            erpItems: top.erpItems,
            method: "AUTO",
            score: top.score,
            ruleId: top.tier,
            differenceAccountId: bank.chargesAccountId,
            why: top.reason,
          },
          pool,
        );
        pool = pool.filter(
          (item) => !top.erpItems.some((i) => i.key === item.key),
        );
        matched++;
      } else {
        const status = options.length ? "SUGGESTED" : "UNMATCHED";
        if (status !== line.status || JSON.stringify(options) !== JSON.stringify(line.suggestions || []))
          await s.collection("bankLines").updateOne({ companyId: s.companyId, id: line.id }, { $set: { status, suggestions: options }, $inc: { version: 1 } }, { session: s.session });
        if (options.length) suggested++;
      }
    }
    // Split clearing: several statement lines can propose one still-open ERP item.
    const waiting = pool.length ? await s.all("bankLines", { bankAccountId }) : [];
    for (const item of pool) {
      const open = waiting
        .filter(
          (l) =>
            ["UNMATCHED", "SUGGESTED"].includes(l.status) &&
            !l.exceptionType &&
            Math.sign(signed(l)) === Math.sign(item.amountMinor) &&
            Math.abs(dayDiff(l.date, item.date)) <= (bank.dateWindowDays ?? 5),
        )
        .slice(0, 20);
      const groups = subsets(
        open.map((l) => ({ ...l, amountMinor: signed(l) })),
        item.amountMinor,
      );
      for (const group of groups.slice(0, 2)) {
        const proposal = {
          erpItems: [item],
          bankLineIds: group.map((l) => l.id),
          score: 80,
          tier: 6,
          reason: "Several bank lines equal one ERP item",
          differenceMinor: 0,
        };
        for (const l of group) {
          const fresh = await s.get("bankLines", l.id);
          await s.set("bankLines", l.id, {
            status: "SUGGESTED",
            suggestions: [...(fresh.suggestions || []), proposal],
          });
        }
      }
    }
    return {
      matched,
      suggested,
      unmatched: lines.length - matched - suggested,
    };
  }
}
export async function match(s, b, trustedPool) {
  const bank = await s.get("bankAccounts", b.bankAccountId),
    ids = [...new Set(b.bankLineIds || [])];
  if (!ids.length || ids.length > 20) fail("Select 1-20 bank lines");
  const lines = await Promise.all(ids.map((id) => s.get("bankLines", id)));
  for (const l of lines) {
    if (
      l.bankAccountId !== bank.id ||
      !["UNMATCHED", "SUGGESTED"].includes(l.status) ||
      l.exceptionType === "BANK_ERROR"
    )
      fail("A bank line is unavailable for matching", 409);
    await unlocked(s, bank, l.date);
  }
  const pool = trustedPool || (await bankItems(s, bank)),
    keys = (b.erpItems || []).map(
      (i) => i.key || `${i.journalId}:${i.lineIndex}`,
    );
  if (!keys.length || keys.length > 20 || new Set(keys).size !== keys.length)
    fail("Select 1-20 distinct ERP items");
  const selected = keys.map((key) => {
    const item = pool.find((i) => i.key === key);
    if (!item) fail("ERP item already matched or unavailable", 409);
    return item;
  });
  if (
    lines.some((l) => Math.sign(signed(l)) !== Math.sign(signed(lines[0]))) ||
    selected.some(
      (i) => Math.sign(i.amountMinor) !== Math.sign(signed(lines[0])),
    )
  )
    fail("Match items must have the same direction");
  const bankTotal = sum(lines.map(signed)),
    erpTotal = sum(selected.map((i) => i.amountMinor)),
    difference = bankTotal - erpTotal;
  let adjustmentJournalId = null;
  if (difference) {
    if (Math.abs(difference) > (bank.amountToleranceMinor || 0))
      fail("Selected bank and ERP totals differ beyond tolerance");
    const gl = Number(b.differenceAccountId || bank.chargesAccountId);
    if (!gl) fail("Select an adjustment GL");
    await safeOffset(s,gl);
    const a = await d.account(s, gl);
    if (!["EXPENSE", "INCOME"].includes(a.accountType))
      fail("Adjustment requires expense or income GL");
    const prior = s.bankReferenceInput;
    s.bankReferenceInput = {
      bankRef: lines[0].reference || `MATCH-${lines[0].id}`,
      paymentMethod: "CARD",
    };
    const fx = await currencyRate(s, bank.currencyCode, lines[0].date),
      baseDifference = currencyConvert(Math.abs(difference), fx.rate8);
    const j = await d.journal(
      s,
      lines[0].date,
      "Bank reconciliation difference",
      [
        {
          accountId: bank.glAccountId,
          ...(difference > 0
            ? { debitMinor: baseDifference }
            : { creditMinor: baseDifference }),
        },
        {
          accountId: gl,
          ...(difference > 0
            ? { creditMinor: baseDifference }
            : { debitMinor: baseDifference }),
        },
      ],
      "BANK_MATCH_ADJUSTMENT",
      lines[0].id,
    );
    s.bankReferenceInput = prior;
    adjustmentJournalId = j.id;
    selected.push({
      key: `${j.id}:0`,
      journalId: j.id,
      lineIndex: 0,
      date: j.entryDate,
      amountMinor: difference,
      reference: lines[0].reference,
    });
  }
  const m = await s.add("bankMatches", {
    bankAccountId: bank.id,
    bankLineIds: ids,
    erpItems: selected,
    bankTotalMinor: bankTotal,
    erpTotalMinor: erpTotal,
    differenceMinor: difference,
    adjustmentJournalId,
    matchType:
      ids.length > 1
        ? "MANY_TO_ONE"
        : selected.length > 1
          ? "ONE_TO_MANY"
          : "ONE_TO_ONE",
    method: b.method || "MANUAL",
    why: b.why || null,
    score: b.score || 100,
    ruleId: b.ruleId || null,
    status: "ACTIVE",
    matchedBy: s.userId,
    matchedAt: new Date().toISOString(),
    reconId: null,
  });
  for (const l of lines)
    await s.set("bankLines", l.id, {
      status: "MATCHED",
      matchId: m.id,
      matchMethod: m.method,
      suggestions: [],
    });
  for (const item of selected)
    for (const ref of await s.all("bankReferences", {
      journalId: item.journalId,
      glAccountId: bank.glAccountId,
    }))
      await s.set("bankReferences", ref.id, {
        recon_status: "MATCHED",
        matchId: m.id,
      });
  await audit(s, "BANK_MATCHED", m.id, null, m, b.reason);
  return m;
}
export async function unmatch(s, id, b) {
  const m = await s.get("bankMatches", id);
  if (!active(m)) fail("Match is not active");
  if (m.reconId)
    fail("Reopen the approved reconciliation before unmatching", 409);
  const bank = await s.get("bankAccounts", m.bankAccountId);
  for (const lid of m.bankLineIds) {
    const l = await s.get("bankLines", lid);
    await unlocked(s, bank, l.date);
    await s.set("bankLines", lid, {
      status: "UNMATCHED",
      matchId: null,
      suggestions: [],
    });
  }
  for (const item of m.erpItems)
    for (const ref of await s.all("bankReferences", {
      journalId: item.journalId,
      glAccountId: bank.glAccountId,
    }))
      await s.set("bankReferences", ref.id, {
        recon_status: "UNRECONCILED",
        matchId: null,
      });
  if (m.adjustmentJournalId) {
    const original = await s.get("journals", m.adjustmentJournalId);
    const reverse = await d.journal(
      s,
      date(b.date || original.entryDate),
      "Reverse unmatched bank adjustment",
      original.lines.map((l) => ({
        accountId: l.accountId,
        debitMinor: l.creditMinor,
        creditMinor: l.debitMinor,
      })),
      "BANK_ADJUSTMENT_REVERSAL",
      m.id,
    );
    await s.set("journals", original.id, {
      reversalJournalId: reverse.id,
      excludeFromMatching: true,
    });
    await s.set("journals", reverse.id, { excludeFromMatching: true });
    for (const jid of [original.id, reverse.id])
      for (const ref of await s.all("bankReferences", { journalId: jid }))
        await s.set("bankReferences", ref.id, { status: "REVERSED" });
  }
  const next = await s.set("bankMatches", id, {
    status: "UNMATCHED",
    unmatchedBy: s.userId,
    unmatchedAt: new Date().toISOString(),
    reason: text(b.reason, "Unmatch reason", 1000),
  });
  await audit(s, "BANK_UNMATCHED", id, m, next, b.reason);
  return next;
}
export async function previewImport(s, b) {
  const bank = await s.get("bankAccounts", b.bankAccountId),
    parsed = await parseStatement(bank, b),
    prior = await s.all("bankLines", { bankAccountId: bank.id });
  const priorImports = (
    await s.all("bankStatementImports", { bankAccountId: bank.id })
  ).filter((r) => r.status === "ACTIVE");
  const previous =
    priorImports[0]?.closingBalanceMinor ??
    bank.lastReconciledBalanceMinor ??
    bank.openingReconciledBalanceMinor;
  const warning =
    previous != null &&
    parsed.openingBalanceMinor != null &&
    previous !== parsed.openingBalanceMinor
      ? "Opening balance differs from last reconciled balance"
      : null;
  const r = await s.add("bankStatementImports", {
    ...parsed,
    ...(b.keep || {}),
    bankAccountId: bank.id,
    status: "PREVIEW",
    warning,
    importedBy: s.userId,
  });
  await audit(s, "BANK_IMPORT_PREVIEW", r.id, null, {
    fileName: r.fileName,
    format: r.format,
    rowErrors: r.errors.length,
  });
  return {
    ...r,
    originalBase64: undefined,
    ...(b.keep ? { originalBase64: undefined } : {}),
    lines: r.lines.slice(0, 20),
    totalLines: r.lines.length,
    duplicates: r.lines.filter((l) =>
      prior.some((p) => (p.line_hash || p.fingerprint) === l.line_hash),
    ).length,
  };
}
export async function confirmImport(s, id, b) {
  const r = await s.get("bankStatementImports", id);
  if (r.status === "ACTIVE") return r.summary;
  if (r.status !== "PREVIEW") fail("Import is not a preview");
  if (r.warning && !b.confirmOpeningDifference)
    fail("Confirm or correct the opening-balance warning");
  if (r.errors.length && !b.acceptValidRows)
    fail("Review row errors and explicitly choose to import valid rows");
  const bank = await s.get("bankAccounts", r.bankAccountId);
  const known = new Set((await s.all("bankLines", { bankAccountId: bank.id })).filter((p) => p.status !== "DELETED").map((p) => p.line_hash || p.fingerprint)),
    fresh = r.lines.filter((l) => !known.has(l.line_hash)),
    duplicates = r.lines.length - fresh.length,
    imported = fresh.length;
  if (fresh.length) {
    await unlocked(s, bank, fresh.map((l) => l.date).sort()[0]);
    await s.addMany("bankLines", fresh.map((l) => ({ ...l, importId: id })));
  }
  if (!b.auto)
    await s.set("bankAccounts", bank.id, {
      columnMapping: r.mapping,
      statementFormat: r.format,
    });
  const result = b.auto ? await b.auto(s, bank.id) : await MatchingEngine.run(s, bank.id);
  if (!b.auto) await autoRules(s, bank.id);
  const summary = {
    importId: id,
    imported,
    duplicates,
    rowErrors: r.errors.length,
    ...result,
  };
  await s.set("bankStatementImports", id, {
    status: "ACTIVE",
    summary,
    confirmedBy: s.userId,
    confirmedAt: new Date().toISOString(),
  });
  await audit(s, "BANK_IMPORTED", id, { status: "PREVIEW" }, summary);
  return summary;
}
export async function undoImport(s, id, b) {
  const r = await s.get("bankStatementImports", id),
    lines = await s.all("bankLines", { importId: id });
  if (
    r.status !== "ACTIVE" ||
    lines.some(
      (l) => ["MATCHED", "RECONCILED"].includes(l.status) || l.exceptionType,
    )
  )
    fail("Only an import with no matches or generated entries can be undone");
  const bank = await s.get("bankAccounts", r.bankAccountId);
  for (const l of lines) {
    await unlocked(s, bank, l.date);
    await s.set("bankLines", l.id, { status: "DELETED", line_hash: null, fingerprint: null });
  }
  await audit(
    s,
    "BANK_IMPORT_DELETED",
    id,
    r,
    { status: "DELETED" },
    text(b.reason, "Undo reason", 1000),
  );
  return s.set("bankStatementImports", id, {
    status: "DELETED",
    deleteReason: b.reason,
  });
}
export async function saveSettings(s, b) {
  requireFinanceManager(s);
  const bank = await s.get("bankAccounts", b.bankAccountId);
  version(bank, b);
  const patch = {};
  for (const [key, min, max] of [
    ["amountToleranceMinor", 0, 10000000],
    ["dateWindowDays", 0, 90],
    ["chequeWindowDays", 1, 365],
    ["autoConfirmScore", 90, 100],
    ["suggestScore", 0, 89],
    ["maxGroupItems", 2, 20],
  ])
    if (b[key] != null) {
      patch[key] = num(b[key], key, min);
      if (patch[key] > max) fail(`${key} exceeds maximum`);
    }
  for (const [key, type] of [
    ["chargesAccountId", "EXPENSE"],
    ["interestAccountId", "INCOME"],
    ["suspenseAccountId", "LIABILITY"],
    ["clearingAccountId", "ASSET"],
  ])
    if (b[key]) patch[key] = (await d.account(s, b[key], type)).id;
  if (b.fxAccountId) patch.fxAccountId = (await d.account(s, b.fxAccountId)).id;
  for (const key of [
    "openingReconciledDate",
    "currencyCode",
    "nextChequeNumber",
    "lastChequeNumber",
    "referencePatterns",
  ])
    if (b[key] != null) patch[key] = b[key];
  if (patch.openingReconciledDate) date(patch.openingReconciledDate);
  if (b.openingReconciledBalanceMinor != null)
    patch.openingReconciledBalanceMinor = Number(
      b.openingReconciledBalanceMinor,
    );
  if (Object.hasOwn(patch,'currencyCode') && !/^[A-Z]{3}$/.test(patch.currencyCode))
    fail("Use a three-letter currency");
  if (
    patch.currencyCode &&
    patch.currencyCode !== (bank.currencyCode || "LKR") &&
    (await s.all("journals")).some((j) =>
      j.lines.some((l) => l.accountId === bank.glAccountId),
    )
  )
    fail("Bank currency cannot change after transactions");
  if (patch.referencePatterns)
    extractReferences({ description: "TEST" }, patch.referencePatterns);
  const after = await s.set("bankAccounts", bank.id, patch);
  await audit(
    s,
    "BANK_SETTINGS_CHANGED",
    bank.id,
    bank,
    after,
    text(b.reason, "Settings reason", 1000),
  );
  return after;
}
export async function saveRule(s, b) {
  requireSupervisor(s);
  const bank = await s.get("bankAccounts", b.bankAccountId);
  if (!["NARRATIVE_KEYWORD", "AUTO_POST", "REF_REGEX"].includes(b.ruleType))
    fail("Invalid rule type");
  if (b.ruleType === "REF_REGEX")
    extractReferences({ description: "TEST" }, [b.pattern]);
  if (b.glAccountId) await d.account(s, b.glAccountId);
  const body = {
    bankAccountId: bank.id,
    name: text(b.name, "Rule name"),
    ruleType: b.ruleType,
    keyword: String(b.keyword || "")
      .trim()
      .toUpperCase(),
    pattern: String(b.pattern || ""),
    counterpartyId: b.counterpartyId ? Number(b.counterpartyId) : null,
    counterpartyType: b.counterpartyType || "customers",
    glAccountId: b.glAccountId ? Number(b.glAccountId) : null,
    taxCode: b.taxCode || null,
    entryType: b.entryType || "CHARGE",
    autoConfirm: !!b.autoConfirm,
    isActive: b.isActive !== false,
    priority: num(b.priority || 100),
  };
  if (body.taxCode) await d.active(s, "taxRates", Number(body.taxCode));
  let old = null,
    r;
  if (b.id) {
    old = await s.get("bankMatchRules", b.id);
    version(old, b);
    r = await s.set("bankMatchRules", b.id, body);
  } else r = await s.add("bankMatchRules", body);
  if (body.ruleType === "REF_REGEX") {
    const remaining = (
      await s.all("bankMatchRules", { bankAccountId: bank.id })
    )
      .filter((x) => x.ruleType === "REF_REGEX" && x.isActive)
      .map((x) => x.pattern);
    const patterns = [...new Set(remaining)];
    await s.set("bankAccounts", bank.id, { referencePatterns: patterns });
  }
  if (body.ruleType === "NARRATIVE_KEYWORD" && body.counterpartyId) await s.get(body.counterpartyType, body.counterpartyId);
  await audit(s, "BANK_RULE_SAVED", r.id, old, r, b.reason);
  return r;
}
export async function createEntry(s, lineId, b) {
  const line = await s.get("bankLines", lineId),
    bank = await s.get("bankAccounts", line.bankAccountId);
  if (!["UNMATCHED", "SUGGESTED"].includes(line.status))
    fail("Line is not available");
  await unlocked(s, bank, line.date);
  if(line.exceptionType==='BANK_ERROR')fail('Clear the bank error with its correcting line; do not post it');
  const amount = signed(line),
    fx = await currencyRate(s, bank.currencyCode, line.date),
    baseAmount = currencyConvert(Math.abs(signed(line)), fx.rate8),
    beforeJournalIds = new Set((await s.all("journals")).map((j) => j.id)),
    prior = s.bankReferenceInput;
  let ref = line.reference || line.extracted_refs?.[0] || `STMT-${line.id}`;
  // the bank may use one text, such as "FEE", every month: then the line number makes it unique
  const norm = normalizeReference(ref);
  if (!norm || (await s.all("bankReferences", { glAccountId: bank.glAccountId, bank_ref_norm: norm })).some((r) => r.status !== "REVERSED" && r.amountMinor === Math.abs(amount) && Math.abs(dayDiff(r.date, line.date)) <= 90)) ref = `STMT-${line.id}`;
  s.bankReferenceInput = {
    ...b,
    bankRef: ref,
    paymentMethod: b.paymentMethod || "TRANSFER",
  };
  let result;
  if (["AR_RECEIPT", "AP_PAYMENT"].includes(b.type)) {
    if ((b.type === "AR_RECEIPT") !== amount > 0) fail("Wrong entry direction");
    const allocations = b.allocations || [];
    const allocated = sum(allocations.map((a) => a.amountMinor));
    if (allocated > Math.abs(amount)) fail("Allocations exceed bank amount");
    if (allocated) {
      if (fx.rate8 !== 100000000)
        result = await e.foreignSettlement(s, {
          ...b,
          ...s.bankReferenceInput,
          kind: b.type,
          date: line.date,
          cashAccountId: bank.glAccountId,
          currencyCode: bank.currencyCode,
          gainLossAccountId: b.glAccountId || bank.fxAccountId,
          allocations: allocations.map((a) => ({
            documentId: a.documentId,
            currencyAmountMinor: a.amountMinor,
          })),
        });
      else
        result = await d.settlement(s, {
          ...b,
          ...s.bankReferenceInput,
          kind: b.type,
          date: line.date,
          cashAccountId: bank.glAccountId,
        });
    }
    if (Math.abs(amount) > allocated) {
      if (fx.rate8 !== 100000000)
        fail(
          "Allocate the full foreign-currency receipt or post a separate reviewed advance",
        );
      result = await e.advance(s, {
        kind: amount > 0 ? "AR_ADVANCE" : "AP_ADVANCE",
        partyId: b.partyId,
        date: line.date,
        cashAccountId: bank.glAccountId,
        amountMinor: Math.abs(amount) - allocated,
        reference: ref,
      });
    }
  } else if (b.type === "RETURNED") {
    const original = await s.get("settlements", b.settlementId);
    if (
      original.kind !== "AR_RECEIPT" ||
      amount >= 0 ||
      original.totalMinor !== -amount
    )
      fail("Select the original receipt for the full returned amount");
    s.bankReturn = original.id;
    result = await d.reverseSettlement(s, original.id, { date: line.date, reason: text(b.reason, "Return reason", 1000) });
    s.bankReturn = null;
  } else {
    let target =
      b.glAccountId ||
      {
        CHARGE: bank.chargesAccountId,
        INTEREST: bank.interestAccountId,
        SUSPENSE: bank.suspenseAccountId,
      }[b.type];
    if (b.type === "TRANSFER") {
      const other = await s.get("bankAccounts", b.toBankAccountId);
      if (other.id === bank.id) fail("Choose another bank");
      target = other.glAccountId;
    }
    if (
      (b.type === "CHARGE" && amount >= 0) ||
      (["INTEREST", "SUSPENSE"].includes(b.type) && amount <= 0)
    )
      fail("Wrong entry direction");
    if (!target) fail("Configure the quick-entry GL account");
    await d.account(
      s,
      target,
      b.type === "CHARGE"
        ? "EXPENSE"
        : b.type === "INTEREST"
          ? "INCOME"
          : b.type === "SUSPENSE"
            ? "LIABILITY"
            : undefined,
    );
    if(b.type!=='TRANSFER')await safeOffset(s,target);
    const postingLines = [
      {
        accountId: bank.glAccountId,
        ...(amount > 0
          ? { debitMinor: baseAmount }
          : { creditMinor: baseAmount }),
      },
    ];
    let net = baseAmount;
    if (b.taxCode) {
      if (!["CHARGE", "INTEREST", "OTHER"].includes(b.type))
        fail("Tax applies to charges, interest and other entries only");
      const tax = await d.active(s, "taxRates", Number(b.taxCode));
      const taxAmount = Math.round(
        (baseAmount * tax.rateBasisPoints) / (10000 + tax.rateBasisPoints),
      );
      net -= taxAmount;
      if (taxAmount)
        postingLines.push({
          accountId: amount > 0 ? tax.outputAccountId : tax.inputAccountId,
          ...(amount > 0
            ? { creditMinor: taxAmount }
            : { debitMinor: taxAmount }),
        });
    }
    postingLines.push({
      accountId: Number(target),
      ...(amount > 0 ? { creditMinor: net } : { debitMinor: net }),
    });
    result = await d.journal(
      s,
      line.date,
      `${b.type}: ${line.description}`,
      postingLines,
      "BANK_LINE_ENTRY",
      line.id,
    );
    if (b.type === "SUSPENSE")
      await s.set("bankLines", line.id, {
        exceptionType: "SUSPENSE",
        suspenseAccountId: Number(target),
        unidentified: true,
      });
  }
  s.bankReferenceInput = prior;
  const items = (await bankItems(s, bank)).filter(
    (i) => !beforeJournalIds.has(i.journalId),
  );
  if (!items.length) fail("No bank journal was created");
  const m = await match(s, {
    bankAccountId: bank.id,
    bankLineIds: [line.id],
    erpItems: items,
    method: b.method || "CREATED_FROM_LINE",
    why: b.why,
    reason: b.reason,
  });
  await audit(
    s,
    "BANK_ENTRY_CREATED",
    line.id,
    line,
    { result, matchId: m.id },
    b.reason,
  );
  return { result, match: m };
}
export async function resolveSuspense(s, id, b) {
  const l = await s.get("bankLines", id);
  if (!l.unidentified) fail("Not an unidentified receipt");
  date(b.date);
  if (b.date < l.date) fail("Resolution cannot precede receipt");
  const bank = await s.get("bankAccounts", l.bankAccountId),
    p = await d.active(s, "customers", b.partyId);
  const alloc = b.allocations || [];
  if (sum(alloc.map((a) => a.amountMinor)) !== signed(l))
    fail("Allocate the entire suspense receipt");
  for (const a of alloc) {
    const inv = await s.get("documents", a.documentId);
    if (
      inv.partyId !== p.id ||
      inv.kind !== "AR_INVOICE" ||
      inv.status !== "POSTED" ||
      a.amountMinor > inv.outstandingMinor
    )
      fail("Invalid suspense allocation");
    await s.set("documents", inv.id, {
      outstandingMinor: inv.outstandingMinor - a.amountMinor,
      outstandingCurrencyMinor:
        (inv.outstandingCurrencyMinor ?? inv.outstandingMinor) - a.amountMinor,
    });
  }
  const j = await d.journal(
    s,
    date(b.date),
    text(b.reason, "Resolution reason"),
    [
      { accountId: l.suspenseAccountId, debitMinor: signed(l) },
      { accountId: p.controlAccountId, creditMinor: signed(l) },
    ],
    "SUSPENSE_RESOLUTION",
    id,
  );
  await s.set("bankLines", id, {
    unidentified: false,
    resolvedJournalId: j.id,
    resolution: { date: b.date, allocations: alloc.map((a) => ({ documentId: Number(a.documentId), amountMinor: Number(a.amountMinor) })) },
    partyId: p.id,
  });
  await audit(
    s,
    "SUSPENSE_RESOLVED",
    id,
    l,
    { partyId: p.id, journalId: j.id },
    b.reason,
  );
  return j;
}
export async function workspace(s, bankAccountId, from, to, { light = false } = {}) {
  date(from);
  date(to);
  if (from > to) fail("Invalid statement period");
  const bank = await s.get("bankAccounts", bankAccountId),
    allLines = (await s.all("bankLines", { bankAccountId })).filter(
      (l) => l.status !== "DELETED",
    ),
    lines = allLines.filter(
      (l) =>
        l.date <= to &&
        (l.date >= from || ["UNMATCHED", "SUGGESTED"].includes(l.status)),
    ),
    items = await bankItems(s, bank, { asOf: to }),
    allItems = await bankItems(s, bank, { asOf: to, includeMatched: true });
  const history = await s.all("bankReconSessions", { bankAccountId }),
    imports = await s.all("bankStatementImports", { bankAccountId });
  const session = history.find(
    (r) => !["APPROVED", "CANCELLED"].includes(r.status),
  );
  const closing =
    session && session.periodTo === to
      ? session.statementClosingBalanceMinor
      : (imports.find(
          (r) =>
            r.status === "ACTIVE" &&
            r.lines.some((l) => l.date <= to) &&
            r.closingBalanceMinor != null,
        )?.closingBalanceMinor ?? null);
  const deposits = sum(
      items.filter((i) => i.amountMinor > 0).map((i) => i.amountMinor),
    ),
    unpresented = -sum(
      items.filter((i) => i.amountMinor < 0).map((i) => i.amountMinor),
    ),
    errors = lines.filter((l) => l.exceptionType === "BANK_ERROR"),
    errorAdjustment = -sum(errors.map(signed)),
    book = sum(allItems.map((i) => i.amountMinor)),
    unrecorded = sum(
      lines
        .filter(
          (l) =>
            ["UNMATCHED", "SUGGESTED"].includes(l.status) && !l.exceptionType,
        )
        .map(signed),
    );
  const adjustedBank =
    (closing ?? 0) + deposits - unpresented + errorAdjustment;
  return {
    bank: {
      ...bank,
      accountNumber: bank.accountNumber
        ? "••••" + String(bank.accountNumber).slice(-4)
        : "",
    },
    periodFrom: from,
    periodTo: to,
    balance: {
      statementClosingBalanceMinor: closing,
      bookBalanceMinor: book,
      depositsInTransitMinor: deposits,
      unpresentedPaymentsMinor: unpresented,
      bankErrorAdjustmentMinor: errorAdjustment,
      unrecordedBankItemsMinor: unrecorded,
      adjustedBankBalanceMinor: adjustedBank,
      adjustedBookBalanceMinor: book + unrecorded,
      differenceMinor: adjustedBank - (book + unrecorded),
    },
    lines,
    erpItems: items,
    history,
    session: session || null,
    matches: await s.all("bankMatches", { bankAccountId }),
    imports: imports.map(({ originalBase64, lines, ...r }) => ({
      ...r,
      totalLines: lines?.length || 0,
    })),
    rules: await s.all("bankMatchRules", { bankAccountId }),
    unidentified: allLines.filter((l) => l.unidentified),
    legacyMissing: light ? [] : await missingReferences(s),
    audit:light?[]:(await s.all('audit')).filter(a=>/^(BANK_|RECON_|SUSPENSE_|LEGACY_BANK_|DRAFT_BANK_)/.test(a.action)).map(a=>({...a,before:sanitizeAudit(a.before),after:sanitizeAudit(a.after)})),
  };
}
export async function startSession(s, b) {
  const bank = await s.get("bankAccounts", b.bankAccountId);
  date(b.periodFrom);
  date(b.periodTo);
  if (b.periodFrom > b.periodTo) fail("Invalid period");
  const existing = (
    await s.all("bankReconSessions", { bankAccountId: bank.id })
  ).find((r) => !["APPROVED", "CANCELLED"].includes(r.status));
  if (existing) fail("Only one open reconciliation per bank account", 409);
  if (bank.lastReconciledDate && b.periodFrom <= bank.lastReconciledDate)
    fail("Close periods in date order");
  const balance = Number(b.statementClosingBalanceMinor);
  if (!Number.isSafeInteger(balance))
    fail("Closing balance must use minor units");
  const r = await s.add("bankReconSessions", {
    bankAccountId: bank.id,
    periodFrom: b.periodFrom,
    periodTo: b.periodTo,
    date: b.periodTo,
    statementClosingBalanceMinor: balance,
    status: "IN_PROGRESS",
    preparedBy: s.userId,
  });
  await audit(s, "RECON_STARTED", r.id, null, r);
  return r;
}
export async function sessionAction(s, id, action, b) {
  const r = await s.get("bankReconSessions", id);
  version(r, b);
  const bank = await s.get("bankAccounts", r.bankAccountId);
  if (action === "update") {
    if (!["DRAFT", "IN_PROGRESS", "REJECTED"].includes(r.status))
      fail("Reconciliation is not editable");
    const value = Number(b.statementClosingBalanceMinor);
    if (!Number.isSafeInteger(value)) fail("Invalid closing balance");
    const next = await s.set("bankReconSessions", id, {
      statementClosingBalanceMinor: value,
      status: "IN_PROGRESS",
      preparedBy: s.userId,
    });
    await audit(s, "RECON_UPDATED", id, r, next, b.reason);
    return next;
  }
  if (action === "reject") {
    requireSupervisor(s);
    if (r.status !== "SUBMITTED")
      fail("Only submitted reconciliations can be rejected");
    const next = await s.set("bankReconSessions", id, {
      status: "IN_PROGRESS",
      rejectionReason: text(b.reason, "Rejection reason", 1000),
    });
    await audit(s, "RECON_REJECTED", id, r, next, b.reason);
    return next;
  }
  if (action === "submit" || action === "approve") {
    if (
      (action === "submit" &&
        !["IN_PROGRESS", "REJECTED", "DRAFT"].includes(r.status)) ||
      (action === "approve" && r.status !== "SUBMITTED")
    )
      fail("Invalid reconciliation status");
    const w = await workspace(s, bank.id, r.periodFrom, r.periodTo);
    if (
      w.balance.differenceMinor !== 0 ||
      w.lines.some(
        (l) =>
          ["UNMATCHED", "SUGGESTED"].includes(l.status) &&
          l.exceptionType !== "BANK_ERROR",
      )
    )
      fail(
        "Resolve unmatched bank lines and bring Difference to 0.00 before closing",
        409,
      );
    if (action === "submit") {
      const snapshot = { ...w.balance, lines: w.lines, erpItems: w.erpItems };
      const next = await s.set("bankReconSessions", id, {
        status: "SUBMITTED",
        preparedBy: s.userId,
        submittedBy: s.userId,
        submittedAt: new Date().toISOString(),
        submittedHash: hash(snapshot),
      });
      await audit(s, "RECON_SUBMITTED", id, r, next);
      return next;
    }
    requireFinanceManager(s);
    if (bank.automation?.approval !== "ONE_PERSON" && [r.preparedBy, r.submittedBy].includes(s.userId))
      fail("The preparer cannot approve their own reconciliation", 403);
    const currentHash = hash({
      ...w.balance,
      lines: w.lines,
      erpItems: w.erpItems,
    });
    if (currentHash !== r.submittedHash)
      fail("Reconciliation changed since submission; reject and resubmit", 409);
    const snapshot = {
      ...w.balance,
      lines: w.lines,
      erpItems: w.erpItems,
      preparedBy: r.preparedBy,
      approvedBy: s.userId,
      preparedAt: r.submittedAt,
      approvedAt: new Date().toISOString(),
    };
    for (const l of w.lines.filter((l) => l.status === "MATCHED")) {
      await s.set("bankLines", l.id, { status: "RECONCILED", reconId: id });
      if (l.matchId) {
        const m = await s.get("bankMatches", l.matchId);
        if (!m.reconId) {
          await s.set("bankMatches", m.id, { reconId: id });
          for (const i of m.erpItems)
            for (const ref of await s.all("bankReferences", {
              journalId: i.journalId,
              glAccountId: bank.glAccountId,
            }))
              await s.set("bankReferences", ref.id, {
                recon_id: id,
                recon_status: "RECONCILED",
              });
        }
      }
    }
    await s.set("bankAccounts", bank.id, {
      lastReconciledDate: r.periodTo,
      lastReconciledBalanceMinor: r.statementClosingBalanceMinor,
    });
    const next = await s.set("bankReconSessions", id, {
      status: "APPROVED",
      approvedBy: s.userId,
      approvedAt: snapshot.approvedAt,
      snapshot,
    });
    await audit(s, "RECON_APPROVED", id, r, next);
    return next;
  }
  if (action === "reopen") {
    requireFinanceManager(s);
    if (r.status !== "APPROVED")
      fail("Only approved reconciliations can be reopened");
    if (
      (await s.all("bankReconSessions", { bankAccountId: bank.id })).some(
        (x) =>
          x.id !== r.id &&
          (x.periodTo > r.periodTo ||
            (x.status !== "APPROVED" && x.status !== "CANCELLED")),
      )
    )
      fail(
        "Only the latest closed reconciliation can be reopened; close/cancel later drafts first",
        409,
      );
    const reason = text(b.reason, "Reopen reason", 1000);
    for (const l of await s.all("bankLines", { reconId: id }))
      await s.set("bankLines", l.id, { status: "MATCHED", reconId: null });
    for (const m of await s.all("bankMatches", { reconId: id }))
      await s.set("bankMatches", m.id, { reconId: null });
    for (const ref of await s.all("bankReferences", { recon_id: id }))
      await s.set("bankReferences", ref.id, {
        recon_id: null,
        recon_status: "MATCHED",
      });
    const prior = (await s.all("bankReconSessions", { bankAccountId: bank.id }))
      .filter((x) => x.status === "APPROVED" && x.id !== id)
      .sort((a, b) => b.periodTo.localeCompare(a.periodTo))[0];
    await s.set("bankAccounts", bank.id, {
      lastReconciledDate: prior?.periodTo || bank.openingReconciledDate || null,
      lastReconciledBalanceMinor:
        prior?.statementClosingBalanceMinor ??
        bank.openingReconciledBalanceMinor ??
        0,
    });
    const next = await s.set("bankReconSessions", id, {
      status: "IN_PROGRESS",
      reopenReason: reason,
      approvedBy: null,
      submittedHash: null,
    });
    await audit(s, "RECON_REOPENED", id, r, next, reason);
    return next;
  }
  fail("Unknown reconciliation action");
}
export async function exception(s, id, b) {
  const l = await s.get("bankLines", id),
    bank = await s.get("bankAccounts", l.bankAccountId);
  if(!(b.type==="CLEAR_ERROR"&&l.exceptionType==="BANK_ERROR"))await unlocked(s, bank, l.date);
  if (!["UNMATCHED", "SUGGESTED"].includes(l.status)) fail("Unmatch first");
  const reason = text(b.reason, "Exception reason", 1000);
  if (b.type === "BANK_ERROR") {
    const next = await s.set("bankLines", id, {
      exceptionType: "BANK_ERROR",
      exceptionReason: reason,
      status: "UNMATCHED",
    });
    await audit(s, "BANK_ERROR_MARKED", id, l, next, reason);
    return next;
  }
  if (b.type === "CLEAR_ERROR") {
    if(l.exceptionType!=='BANK_ERROR')fail('Mark the original line as a bank error first');
    const other = await s.get("bankLines", b.correctingLineId);
    if (
      other.bankAccountId !== bank.id ||
      signed(other) !== -signed(l) ||
      !["UNMATCHED", "SUGGESTED"].includes(other.status)
    )
      fail("Choose an opposite correcting line from the same bank");
    await unlocked(s, bank, other.date);
    for (const item of [l, other])
      await s.set("bankLines", item.id, {
        exceptionType: "BANK_ERROR_CORRECTED",
        status: "EXCLUDED",
        correctingLineId: item.id === l.id ? other.id : l.id,
        exceptionReason: reason,
      });
    await audit(
      s,
      "BANK_ERROR_CORRECTED",
      id,
      l,
      { correctingLineId: other.id },
      reason,
    );
    return { corrected: true };
  }
  fail("Unknown exception");
}
export async function actSuggestion(s, lineId, b) {
  const l = await s.get("bankLines", lineId),
    bank = await s.get("bankAccounts", l.bankAccountId);
  await unlocked(s, bank, l.date);
  if (l.status !== "SUGGESTED") fail("No available suggestion");
  if (b.action === "reject") {
    await audit(
      s,
      "SUGGESTION_REJECTED",
      lineId,
      l,
      { status: "UNMATCHED" },
      text(b.reason, "Rejection reason", 1000),
    );
    return s.set("bankLines", lineId, {
      status: "UNMATCHED",
      suggestions: [],
      rejectedSuggestions: l.suggestions,
    });
  }
  const choice = l.suggestions?.[Number(b.index || 0)];
  if (!choice) fail("Select an available suggestion");
  return match(s, {
    ...b,
    bankAccountId: bank.id,
    bankLineIds: choice.bankLineIds || [lineId],
    erpItems: choice.erpItems,
    method: "SUGGESTED_ACCEPTED",
    why: b.why || choice.reason,
    score: choice.score,
    ruleId: choice.tier,
  });
}
export async function autoRules(s, bankId) {
  const rules = (await s.all("bankMatchRules", { bankAccountId: bankId }))
    .filter((r) => r.ruleType === "AUTO_POST" && r.isActive && r.autoConfirm)
    .sort((a, b) => a.priority - b.priority);
  let created = 0;
  for (const line of await s.all("bankLines", { bankAccountId: bankId })) {
    if (!["UNMATCHED", "SUGGESTED"].includes(line.status) || line.exceptionType)
      continue;
    const matches = rules.filter((r) =>
      (line.description || "").toUpperCase().includes(r.keyword),
    );
    if (matches.length !== 1) continue;
    const r = matches[0];
    await createEntry(s, line.id, {
      type: r.entryType,
      glAccountId: r.glAccountId,
      taxCode: r.taxCode,
      reason: `Auto rule ${r.id}: ${r.name}`,
    });
    created++;
  }
  return created;
}
export async function bulkAccept(s, b) {
  let accepted = 0,
    skipped = 0;
  for (const l of await s.all("bankLines", {
    bankAccountId: Number(b.bankAccountId),
  })) {
    if (l.status !== "SUGGESTED") continue;
    const top = l.suggestions?.[0];
    if (
      !top ||
      top.score < Number(b.minScore || 90) ||
      l.suggestions.some((x, i) => i > 0 && x.score === top.score)
    ) {
      skipped++;
      continue;
    }
    await actSuggestion(s, l.id, {
      action: "accept",
      index: 0,
      differenceAccountId: b.differenceAccountId,
    });
    accepted++;
  }
  return { accepted, skipped };
}
export async function reports(s, b) {
  const bank = await s.get("bankAccounts", b.bankAccountId),
    asOf = date(b.to || localDay());
  if (b.kind === "statement") {
    const r = await s.get("bankReconSessions", b.reconciliationId);
    if (r.bankAccountId !== bank.id) fail("Wrong bank");
    if (r.status === "APPROVED")
      return {
        kind: "statement",
        bank,
        periodFrom: r.periodFrom,
        periodTo: r.periodTo,
        ...r.snapshot,
      };
    const w = await workspace(s, bank.id, r.periodFrom, r.periodTo);
    return {
      kind: "statement",
      bank,
      ...w.balance,
      lines: w.lines,
      erpItems: w.erpItems,
      preparedBy: r.preparedBy,
      approvedBy: null,
    };
  }
  const items = await bankItems(s, bank, { asOf }),
    lines = await s.all("bankLines", { bankAccountId: bank.id });
  if (b.kind === "missing-references")
    return {
      rows: (await missingReferences(s)).filter(
        (x) => x.bankAccountId === bank.id,
      ),
    };
  if (b.kind === "unidentified")
    return { rows: lines.filter((l) => l.unidentified) };
  if (b.kind === "stale-cheques")
    return {
      rows: items.filter(
        (i) =>
          i.paymentMethod === "CHEQUE" &&
          (() => {
            const cutoff = new Date(asOf + "T00:00:00Z");
            cutoff.setUTCMonth(cutoff.getUTCMonth() - 6);
            return i.date < cutoff.toISOString().slice(0, 10);
          })(),
      ),
    };
  if (b.kind === "outstanding-ageing")
    return {
      rows: items.map((i) => ({
        ...i,
        ageDays: dayDiff(asOf, i.date),
        bucket:
          dayDiff(asOf, i.date) <= 30
            ? "0-30"
            : dayDiff(asOf, i.date) <= 60
              ? "31-60"
              : dayDiff(asOf, i.date) <= 90
                ? "61-90"
                : "90+",
      })),
    };
  if (b.kind === "auto-match-rate") {
    const months = [...new Set(lines.map((l) => l.date.slice(0, 7)))];
    return {
      rows: months.map((month) => {
        const rows = lines.filter(
            (l) => l.date.startsWith(month) && l.status !== "DELETED",
          ),
          auto = rows.filter(
            (l) =>
              ["AUTO", "AUTO_POSTED"].includes(l.matchMethod) &&
              ["MATCHED", "RECONCILED"].includes(l.status),
          ).length;
        return {
          month,
          total: rows.length,
          autoMatched: auto,
          autoMatchPercent: rows.length ? (auto / rows.length) * 100 : 0,
        };
      }),
    };
  }
  fail("Unknown bank report");
}
export async function learnRule(s, b) {
  const m = await s.get("bankMatches", b.matchId);
  if (m.method === "AUTO") fail("Choose a manually reviewed match");
  const r = await saveRule(s, {
    ...b,
    bankAccountId: m.bankAccountId,
    ruleType: "NARRATIVE_KEYWORD",
    isActive: true,
  });
  await audit(s, "BANK_RULE_LEARNED", m.id, m, { ruleId: r.id }, b.reason);
  return r;
}

function sanitizeAudit(value){if(!value||typeof value!=='object')return value;if(Array.isArray(value))return value.map(sanitizeAudit);return Object.fromEntries(Object.entries(value).filter(([key])=>!['originalBase64','passwordHash'].includes(key)).map(([key,v])=>[key,key==='accountNumber'?'••••'+String(v||'').slice(-4):sanitizeAudit(v)]));}
