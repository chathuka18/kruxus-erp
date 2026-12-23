import { rate as currencyRate } from "./currency.js";
import { round } from "./values.js";
import { fail } from "./db.js";
import { date, num, text, version } from "./values.js";
export const normalizeReference = (v) =>
  String(v ?? "")
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[\s\-/.]/g, "")
    .replace(/^0+(?=\d)/, "");
const supervisor = (s) =>
  s.authUser?.role === "ADMIN" ||
  s.authUser?.permissions?.some(
    (p) =>
      p.companyId === s.companyId &&
      p.moduleCode === "BANKING" &&
      p.canApprove &&
      p.bankRole !== "AUDITOR",
  );
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
export async function assertUnlocked(s, gl, when) {
  for (const r of [
    ...(await s.all("bankReconciliations")),
    ...(await s.all("bankReconSessions")),
  ])
    if (
      ["COMPLETED", "APPROVED"].includes(r.status) &&
      when <= (r.date || r.periodTo)
    ) {
      const bank = await s.get("bankAccounts", r.bankAccountId);
      if (bank.glAccountId === gl)
        fail(
          "This transaction is reconciled; reopen the reconciliation first",
          409,
        );
    }
}
export async function captureReference(s, body, meta) {
  body = { ...(s.bankReferenceInput || {}), ...body };
  const {
    sourceCollection,
    sourceId,
    glAccountId,
    amountMinor: baseAmountMinor,
    direction,
    partyId = null,
    kind,
    date: when,
  } = meta;
  date(when);
  num(baseAmountMinor, "Bank amount", 1);
  const bank = (await s.all("bankAccounts", { glAccountId }))[0];
  const company = await s.collection("companies").findOne({ id: s.companyId });
  const currencyCode = bank?.currencyCode || company.baseCurrency;
  const fx = await currencyRate(s, currencyCode, when);
  const amountMinor =
    meta.nativeAmountMinor ??
    (currencyCode === company.baseCurrency
      ? baseAmountMinor
      : round(BigInt(baseAmountMinor) * 100000000n, fx.rate8));
  const existing = (
    await s.all("bankReferences", { sourceCollection, sourceId, glAccountId })
  )[0];
  if (existing) {
    await assertUnlocked(s, glAccountId, when);
    if (
      (existing.baseAmountMinor ?? existing.amountMinor) !== baseAmountMinor ||
      existing.date !== when
    )
      fail(
        "Saved bank reference amount/date changed; correct the draft before posting",
        409,
      );
    return existing;
  }
  let method = String(
    body.paymentMethod || body.payment_method || (bank ? "TRANSFER" : "CASH"),
  ).toUpperCase();
  // A company payment method (Cash management › Payment methods) maps to its means.
  if (s.all) {
    const pm = (await s.all("paymentMethods", { code: method }))[0];
    if (pm) {
      if (pm.isActive === false) fail(`Payment method ${pm.code} is inactive`);
      if (direction === "OUT" && pm.useInAP === false) fail(`Payment method ${pm.code} is not used for payments`);
      if (direction === "IN" && pm.useInAR === false) fail(`Payment method ${pm.code} is not used for receipts`);
      method = pm.means === "CASH" ? "CASH" : pm.means;
    }
  }
  if (
    !["TRANSFER", "CHEQUE", "CARD", "CASH_DEPOSIT", "DIRECT_DEBIT", "CASH"].includes(
      method,
    )
  )
    fail("Choose a valid payment method");
  // Cash on hand (a cash GL that is not a registered bank account) needs no bank
  // reference: the document number becomes the reference.
  if (!bank && !String(body.bankRef ?? body.bank_ref ?? body.reference ?? "").trim() && ["CASH", "TRANSFER", "CARD", "CASH_DEPOSIT"].includes(method)) {
    body = { ...body, bankRef: meta.documentNumber || `${direction === "OUT" ? "PAY" : "RCPT"}-${String(sourceId).padStart(6, "0")}` };
    if (method === "CASH") method = "CASH_DEPOSIT";
  }
  if (method === "CASH") method = "CASH_DEPOSIT";
  const number =
    meta.documentNumber ||
    `${direction === "OUT" ? "PAY" : "RCPT"}-${when.slice(0, 4)}-${String(sourceId).padStart(6, "0")}`;
  let raw = String(body.bankRef ?? body.bank_ref ?? body.reference ?? "")
      .trim()
      .toUpperCase(),
    original = raw,
    chequeNumber = null,
    draweeBankCode = null;
  let generated = false;
  if (
    method === "TRANSFER" &&
    direction === "OUT" &&
    (kind === "AP_PAYMENT" || meta.autoGenerate)
  ) {
    raw = number.startsWith("PAY-") ? number : `PAY-${number}`;
    generated = true;
    if (
      (body.bankRef || body.bank_ref) &&
      String(body.bankRef || body.bank_ref)
        .trim()
        .toUpperCase() !== raw
    )
      fail(
        "Outgoing transfer Bank Reference is system-generated and read-only",
      );
  } else if (method === "CHEQUE") {
    if (!bank) fail("Cheque payments require a registered bank account");
    if (direction === "OUT") {
      const start = String(bank.nextChequeNumber || ""),
        end = String(bank.lastChequeNumber || "");
      if (
        !/^\d{6}$/.test(start) ||
        !/^\d{6}$/.test(end) ||
        Number(start) > Number(end)
      )
        fail(
          "Configure an unused six-digit cheque-book range on the bank account",
        );
      chequeNumber = start;
      raw = start;
      generated = true;
      if (
        (body.bankRef || body.bank_ref) &&
        String(body.bankRef || body.bank_ref).trim() !== raw
      )
        fail("Issued cheque number is assigned from the cheque book");
      await s.set("bankAccounts", bank.id, {
        nextChequeNumber: String(Number(start) + 1).padStart(6, "0"),
      });
    } else {
      chequeNumber = String(body.chequeNumber || raw).trim();
      if (!/^\d{6}$/.test(chequeNumber))
        fail("Received cheque number must contain exactly six digits");
      draweeBankCode = text(
        body.draweeBankCode,
        "Drawee bank code",
        12,
      ).toUpperCase();
      if (!/^[A-Z0-9]+$/.test(draweeBankCode)) fail("Invalid drawee bank code");
      raw = `${draweeBankCode}-${chequeNumber}`;
    }
  } else if (method === "DIRECT_DEBIT") {
    if (!partyId) fail("Direct debit requires a customer or supplier mandate");
    const party = await s.get(
      direction === "IN" ? "customers" : "suppliers",
      partyId,
    );
    raw = text(
      party.mandateNumber,
      "Customer/supplier mandate number",
      35,
    ).toUpperCase();
    generated = true;
    if (
      (body.bankRef || body.bank_ref) &&
      String(body.bankRef || body.bank_ref)
        .trim()
        .toUpperCase() !== raw
    )
      fail("Mandate reference is read from the party master");
  }
  raw = text(raw, "Bank Reference", 35);
  if (!normalizeReference(raw))
    fail("Bank Reference must contain letters or digits");
  if (method === "TRANSFER" && !/^[A-Z0-9\-/ ]{4,35}$/.test(raw))
    fail(
      "Transfer reference must have 4-35 characters: letters, digits, spaces, hyphen or slash",
    );
  if (!/^[A-Z0-9 .\-/]+$/.test(raw))
    fail("Bank Reference contains unsupported characters");
  const norm = normalizeReference(raw);
  if (method === "CHEQUE") {
    const used = (
      await s.all("bankReferences", { paymentMethod: "CHEQUE" })
    ).find((r) =>
      direction === "OUT"
        ? r.glAccountId === glAccountId &&
          r.chequeNumber === chequeNumber &&
          r.direction === "OUT"
        : r.partyId === partyId &&
          r.draweeBankCode === draweeBankCode &&
          r.chequeNumber === chequeNumber &&
          r.direction === "IN",
    );
    if (used)
      fail("Cheque number has already been used; it cannot be reused", 409);
  }
  const duplicates = (
    await s.all("bankReferences", {
      glAccountId,
      bank_ref_norm: norm,
      amountMinor,
    })
  ).filter((r) => r.status !== "REVERSED" && days(r.date, when) <= 90);
  // Pre-upgrade payments remain visible and participate in duplicate checks without rewriting them.
  for (const r of await s.all("settlements", { cashAccountId: glAccountId }))
    if (
      r.journalId !== meta.repairJournalId &&
      !(
        await s.all("bankReferences", {
          sourceCollection: "settlements",
          sourceId: r.id,
        })
      ).length &&
      normalizeReference(r.bank_ref || r.reference) === norm &&
      (r.cashMinor ?? r.totalMinor - (r.withholdingMinor || 0)) ===
        amountMinor &&
      days(r.date, when) <= 90
    )
      duplicates.push({ sourceCollection: "settlements", sourceId: r.id });
  const reason = String(body.duplicateOverrideReason || "").trim();
  if (duplicates.length) {
    if (!reason)
      fail(
        "Duplicate Bank Reference, bank account and amount within 90 days. A supervisor must override with a reason.",
        409,
      );
    if (!supervisor(s))
      fail(
        "Banking supervisor approval permission required for duplicate override",
        403,
      );
    if (reason.length < 10 || reason.length > 1000)
      fail("Provide a duplicate override reason of 10-1000 characters");
  }
  const row = await s.add("bankReferences", {
    sourceCollection,
    sourceId,
    glAccountId,
    bankAccountId: bank?.id || null,
    partyId,
    kind,
    date: when,
    direction,
    amountMinor,
    baseAmountMinor,
    currencyCode,
    rate8: fx.rate8,
    bank_ref: raw,
    bank_ref_original: original || raw,
    bank_ref_norm: norm,
    bankRef: raw,
    paymentMethod: method,
    payerPayeeReference: String(body.payerPayeeReference || "")
      .trim()
      .slice(0, 200),
    documentNumber: number,
    chequeNumber,
    draweeBankCode,
    generated,
    recon_status: "UNRECONCILED",
    recon_id: null,
    status: meta.status || "POSTED",
    duplicateOverrideReason: duplicates.length ? reason : null,
    duplicateIds: duplicates.map((r) => r.id || r.sourceId),
  });
  await s.audit("BANK_REFERENCE_CAPTURED", row.id, {
    before: null,
    after: row,
    reason: duplicates.length ? reason : null,
  });
  return row;
}
export const referenceFields = (r) => ({
  bank_ref: r.bank_ref,
  bank_ref_norm: r.bank_ref_norm,
  bankRef: r.bank_ref,
  paymentMethod: r.paymentMethod,
  payerPayeeReference: r.payerPayeeReference,
  recon_status: "UNRECONCILED",
  recon_id: null,
  bankReferenceId: r.id,
});
export async function journalReferences(s, when, lines, sourceType, sourceId) {
  const banks = await s.all("bankAccounts"),
    refs = [];
  const sourceCollection = ["AR_RECEIPT", "AP_PAYMENT"].includes(sourceType)
    ? "settlements"
    : ["MANUAL_JOURNAL", "BANK_TRANSACTION"].includes(sourceType)
      ? "expenses"
      : "journals";
  const source =
    sourceCollection === "journals"
      ? null
      : await s.get(sourceCollection, sourceId);
  for (const bank of banks) {
    const amount = lines
      .filter((l) => Number(l.accountId) === bank.glAccountId)
      .reduce(
        (n, l) => n + Number(l.debitMinor || 0) - Number(l.creditMinor || 0),
        0,
      );
    if (!amount) continue;
    if (
      sourceType === "MANUAL_JOURNAL" &&
      s.authUser?.role !== "ADMIN" &&
      !s.authUser?.permissions?.some(
        (p) =>
          p.companyId === s.companyId &&
          p.moduleCode === "BANKING" &&
          p.canWrite,
      )
    )
      fail(
        "Banking write permission is required for a manual journal to a bank account",
        403,
      );
    const isReversal = /REVERS|BOUNCE|CANCEL/.test(sourceType);
    const transferReference =
      source?.mode === "TRANSFER"
        ? `PAY-TRF-${when.slice(0, 4)}-${sourceId}`
        : null;
    const input = {
      ...(s.bankReferenceInput || {}),
      ...(transferReference
        ? { bankRef: transferReference, paymentMethod: "TRANSFER" }
        : {}),
      ...(source?.bank_ref
        ? { bankRef: source.bank_ref, paymentMethod: source.paymentMethod }
        : {}),
      ...(isReversal
        ? {
            bankRef: `REV-${sourceType.replace(/_/g, "-").slice(0, 10)}-${sourceId}`,
            paymentMethod: "TRANSFER",
          }
        : {}),
    };
    const ref = await captureReference(s, input, {
      sourceCollection,
      sourceId,
      glAccountId: bank.glAccountId,
      date: when,
      amountMinor: Math.abs(amount),
      direction: amount > 0 ? "IN" : "OUT",
      partyId: source?.partyId,
      nativeAmountMinor:
        source?.bankAmounts?.[bank.id] ??
        (source?.currencyCode && source.currencyCode === bank.currencyCode
          ? source.totalCurrencyMinor
          : undefined),
      kind: sourceType,
      autoGenerate: !!transferReference,
      documentNumber:
        transferReference || (isReversal ? `REV-${sourceId}` : undefined),
    });
    refs.push(ref);
  }
  return refs;
}
export async function missingReferences(s) {
  const rows = [];
  const journals = await s.all("journals"),
    banks = await s.all("bankAccounts"),
    refs = await s.all("bankReferences");
  for (const j of journals)
    for (const bank of banks) {
      const value = j.lines
        .filter((l) => l.accountId === bank.glAccountId)
        .reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
      if (
        !value ||
        refs.some(
          (r) => r.journalId === j.id && r.glAccountId === bank.glAccountId,
        )
      )
        continue;
      const locked = (await s.all("bankReconciliations")).some(
        (r) =>
          ["COMPLETED", "APPROVED"].includes(r.status) &&
          r.bankAccountId === bank.id &&
          j.entryDate <= (r.date || r.periodTo),
      );
      if (locked) continue;
      rows.push({
        id: `${j.id}-${bank.id}`,
        journalId: j.id,
        version: j.version,
        bankAccountId: bank.id,
        date: j.entryDate,
        amountMinor: Math.abs(value),
        direction: value > 0 ? "IN" : "OUT",
        sourceType: j.sourceType,
        sourceId: j.sourceId,
        memo: j.memo,
      });
    }
  for (const draft of await s.all("expenses", { status: "DRAFT" }))
    for (const bank of banks) {
      const amount = draft.lines
        ?.filter((l) => l.accountId === bank.glAccountId)
        .reduce((n, l) => n + (l.debitMinor || 0) - (l.creditMinor || 0), 0);
      if (
        amount &&
        !refs.some(
          (r) =>
            r.sourceCollection === "expenses" &&
            r.sourceId === draft.id &&
            r.glAccountId === bank.glAccountId,
        )
      )
        rows.push({
          id: `draft-${draft.id}-${bank.id}`,
          sourceCollection: "expenses",
          sourceId: draft.id,
          version: draft.version,
          bankAccountId: bank.id,
          date: draft.date,
          amountMinor: Math.abs(amount),
          memo: draft.memo,
        });
    }
  return rows;
}
export async function repairReference(s, b) {
  if (b.sourceCollection === "expenses") {
    const draft = await s.get("expenses", b.sourceId);
    version(draft, b);
    if (draft.status !== "DRAFT")
      fail("Only an unposted draft can use this correction");
    await journalReferences(
      s,
      draft.date,
      draft.lines,
      draft.entityType === "BANK" ? "BANK_TRANSACTION" : "MANUAL_JOURNAL",
      draft.id,
    );
    await s.audit("DRAFT_BANK_REFERENCE_ADDED", draft.id, {
      reason: text(b.reason, "Correction reason", 1000),
    });
    return { corrected: true };
  }
  const j = await s.get("journals", b.journalId),
    bank = await s.get("bankAccounts", b.bankAccountId);
  version(j, b);
  await assertUnlocked(s, bank.glAccountId, j.entryDate);
  const amount = j.lines
    .filter((l) => l.accountId === bank.glAccountId)
    .reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
  if (!amount) fail("Journal does not touch this bank");
  if (
    (
      await s.all("bankReferences", {
        journalId: j.id,
        glAccountId: bank.glAccountId,
      })
    ).length
  )
    fail("This bank transaction already has a reference", 409);
  const r = await captureReference(s, b, {
    sourceCollection: "journals",
    sourceId: j.id,
    repairJournalId: j.id,
    glAccountId: bank.glAccountId,
    date: j.entryDate,
    amountMinor: Math.abs(amount),
    direction: amount > 0 ? "IN" : "OUT",
    kind: j.sourceType,
    documentNumber: j.number || `JRN-${j.id}`,
  });
  await s.set("bankReferences", r.id, { journalId: j.id, legacyRepair: true });
  await s.audit("LEGACY_BANK_REFERENCE_ADDED", j.id, {
    before: { bank_ref: null },
    after: referenceFields(r),
    reason: text(b.reason, "Correction reason", 1000),
  });
  return r;
}

export async function assertJournalMutable(s, journalId) {
  const refs = await s.all("bankReferences", { journalId });
  if (refs.some((r) => r.recon_id))
    fail(
      "Reopen approved reconciliation before changing this transaction",
      409,
    );
  if (
    (await s.all("bankMatches")).some(
      (m) =>
        m.status === "ACTIVE" &&
        m.erpItems.some((i) => i.journalId === journalId),
    )
  )
    fail("Unmatch bank transactions before reversing", 409);
}
