import { Sel } from "./Lookup";
import React, { useEffect, useState } from "react";
import { api, Row, money, day, minor, excel } from "./client";
import { DataGrid } from "./Grid";
export function BankReconciliation({
  company,
  data,
  canWrite,
  canApprove,
  canSupervise,
}: {
  company: Row;
  data: Row;
  canWrite: boolean;
  canApprove: boolean;
  canSupervise: boolean;
}) {
  const [bankId, setBankId] = useState<number>(data.bankAccounts?.[0]?.id || 0),
    [from, setFrom] = useState(day().slice(0, 7) + "-01"),
    [to, setTo] = useState(day()),
    [w, setW] = useState<Row | null>(null),
    [tab, setTab] = useState("Suggested"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [bankSelection, setBankSelection] = useState<number[]>([]),
    [erpSelection, setErpSelection] = useState<string[]>([]),
    [bankSearch, setBankSearch] = useState(""),
    [erpSearch, setErpSearch] = useState(""),
    [direction, setDirection] = useState(""),
    [minAmount, setMinAmount] = useState(""),
    [maxAmount, setMaxAmount] = useState(""),
    [score, setScore] = useState("90"),
    [importPreview, setImportPreview] = useState<Row | null>(null),
    [file, setFile] = useState<File | null>(null),
    [format, setFormat] = useState("CSV"),
    [mapping, setMapping] = useState(
      '{"date":"date","description":"description","reference":"reference","debit":"debit","credit":"credit","dateFormat":"YYYY-MM-DD"}',
    ),
    [opening, setOpening] = useState(""),
    [closing, setClosing] = useState(""),
    [confirmWarning, setConfirmWarning] = useState(false),
    [acceptErrors, setAcceptErrors] = useState(false),
    [settings, setSettings] = useState<Row>({}),
    [rule, setRule] = useState<Row>({
      ruleType: "NARRATIVE_KEYWORD",
      entryType: "CHARGE",
      priority: 100,
      isActive: true,
    }),
    [entry, setEntry] = useState<Row | null>(null),
    [partyId, setPartyId] = useState(""),
    [allocations, setAllocations] = useState<Row>({}),
    [entryGL, setEntryGL] = useState(""),
    [otherBank, setOtherBank] = useState(""),
    [reason, setReason] = useState(""),
    [reportKind, setReportKind] = useState("outstanding-ageing"),
    [report, setReport] = useState<Row | null>(null),
    [repair, setRepair] = useState<Row>({});
  useEffect(() => {
    setW(null);
    setBankSelection([]);
    setErpSelection([]);
    setError("");
    if (bankId) load();
  }, [bankId, from, to, company.id]);
  async function load() {
    try {
      const result = await api(
        `/bank/workspace?companyId=${company.id}&bankAccountId=${bankId}&from=${from}&to=${to}`,
      );
      setW(result);
      setSettings({
        ...result.bank,
        amountTolerance: String((result.bank.amountToleranceMinor || 0) / 100),
        openingBalance: String(
          (result.bank.openingReconciledBalanceMinor || 0) / 100,
        ),
        patterns: JSON.stringify(result.bank.referencePatterns || []),
      });
      if (result.bank.columnMapping)
        setMapping(JSON.stringify(result.bank.columnMapping));
    } catch (e: any) {
      setError(e.message);
    }
  }
  async function act(action: string, b: Row = {}) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await api("/bank/" + action, {
        ...b,
        bankAccountId: bankId,
        companyId: company.id,
      });
      setNotice("Action completed. Review the updated balances and status.");
      await load();
      setBankSelection([]);
      setErpSelection([]);
      return r;
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const toggle = (id: any, values: any[], set: (v: any[]) => void) =>
    set(values.includes(id) ? values.filter((x) => x !== id) : [...values, id]);
  const bankAmount = (l: Row) => l.amountMinor ?? l.creditMinor - l.debitMinor;
  const searchMatch = (row: Row, q: string) =>
    [
      row.reference,
      row.bank_ref_norm,
      row.number,
      row.description,
      row.amountMinor / 100,
      Math.abs(row.amountMinor / 100),
      row.date,
    ]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase().replace(/,/g, ""));
  const filterAmount = (amount: number) =>
    !direction || direction === (amount > 0 ? "IN" : "OUT");
  const lines = (w?.lines || []).filter(
    (l: Row) =>
      searchMatch({ ...l, amountMinor: bankAmount(l) }, bankSearch) &&
      filterAmount(bankAmount(l)) &&
      (!minAmount ||
        Math.abs(bankAmount(l)) >= Math.round(Number(minAmount) * 100)) &&
      (!maxAmount ||
        Math.abs(bankAmount(l)) <= Math.round(Number(maxAmount) * 100)) &&
      (tab === "Matched"
        ? ["MATCHED", "RECONCILED"].includes(l.status)
        : tab === "Suggested"
          ? l.status === "SUGGESTED"
          : ["UNMATCHED", "SUGGESTED"].includes(l.status)),
  );
  const focusedLine =
    bankSelection.length === 1
      ? w?.lines?.find((l: Row) => l.id === bankSelection[0])
      : null;
  const items = (w?.erpItems || [])
    .filter(
      (i: Row) =>
        searchMatch(i, erpSearch) &&
        filterAmount(i.amountMinor) &&
        (!focusedLine ||
          (Math.sign(i.amountMinor) === Math.sign(bankAmount(focusedLine)) &&
            (Math.abs(bankAmount(focusedLine) - i.amountMinor) <=
              (w?.bank.amountToleranceMinor || 0) ||
              focusedLine.suggestions?.some((c: Row) =>
                c.erpItems.some((x: Row) => x.key === i.key),
              )))),
    )
    .sort((a: Row, b: Row) => {
      const score = (item: Row) =>
        Math.max(
          0,
          ...(focusedLine?.suggestions || [])
            .filter((c: Row) => c.erpItems.some((x: Row) => x.key === item.key))
            .map((c: Row) => c.score),
        );
      return score(b) - score(a);
    });
  const bankTotal = (w?.lines || [])
      .filter((l: Row) => bankSelection.includes(l.id))
      .reduce((n: number, l: Row) => n + bankAmount(l), 0),
    erpTotal = (w?.erpItems || [])
      .filter((i: Row) => erpSelection.includes(i.key))
      .reduce((n: number, i: Row) => n + i.amountMinor, 0),
    difference = bankTotal - erpTotal;
  async function importFile() {
    if (!file) {
      setError("Choose a statement file");
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 3 * 1024 * 1024) {
      setError("Maximum file size is 3 MiB");
      return;
    }
    let encoded = "";
    for (let i = 0; i < bytes.length; i += 16384)
      encoded += String.fromCharCode(...bytes.subarray(i, i + 16384));
    try {
      const r = await act("preview", {
        fileName: file.name,
        fileBase64: btoa(encoded),
        format,
        mapping: JSON.parse(mapping),
        ...(opening ? { openingBalanceMinor: minor(opening, true) } : {}),
        ...(closing ? { closingBalanceMinor: minor(closing, true) } : {}),
      });
      if (r) setImportPreview(r);
    } catch (e: any) {
      setError(e.message);
    }
  }
  const download = (r: Row) => {
    const bytes = Uint8Array.from(atob(r.fileBase64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: r.mimeType }));
    const a = document.createElement("a");
    a.href = url;
    a.download = r.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  async function getReport(format?: string, id?: number) {
    setError("");
    try {
      const r = await api(
        `/bank/report?companyId=${company.id}&bankAccountId=${bankId}&kind=${id ? "statement" : reportKind}&to=${to}${id ? "&reconciliationId=" + id : ""}${format ? "&format=" + format : ""}`,
      );
      if (format) download(r);
      else setReport(r);
    } catch (e: any) {
      setError(e.message);
    }
  }
  const chooseLine = (l: Row) => {
    setBankSelection([l.id]);
    const best = l.suggestions?.[0];
    if (best) setErpSearch("");
  };
  async function submitEntry() {
    if (!entry) return;
    const invoiceAllocations = Object.entries(allocations)
      .filter(([, v]) => Number(v) > 0)
      .map(([id, value]) => ({
        documentId: Number(id),
        amountMinor: minor(String(value)),
      }));
    const r = await act("create-entry", {
      lineId: entry.id,
      type: entry.type,
      settlementId: entry.settlementId,
      partyId: Number(partyId),
      allocations: invoiceAllocations,
      glAccountId: Number(entryGL) || undefined,
      toBankAccountId: Number(otherBank) || undefined,
      reason,
    });
    if (r) {
      setEntry(null);
      setAllocations({});
    }
  }
  function rowKeys(e: React.KeyboardEvent, row: Row, index: number) {
    if ((e.target as HTMLElement).closest("input,button,select,textarea"))
      return;
    if (e.key === " ") {
      e.preventDefault();
      toggle(row.id, bankSelection, setBankSelection);
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const nodes =
        e.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
          "tr[tabindex]",
        );
      nodes?.[
        Math.max(
          0,
          Math.min(
            (nodes?.length || 1) - 1,
            index + (e.key === "ArrowDown" ? 1 : -1),
          ),
        )
      ]?.focus();
    }
    if (!canWrite || busy) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (bankSelection.length && erpSelection.length)
        act("match", {
          bankLineIds: bankSelection,
          erpItems: erpSelection.map((key) => ({ key })),
          differenceAccountId: Number(entryGL) || undefined,
        });
    }
    if (e.key.toLowerCase() === "a" && row.status === "SUGGESTED")
      act("suggestion", { lineId: row.id, action: "accept" });
    if (e.key.toLowerCase() === "r" && row.status === "SUGGESTED")
      act("suggestion", {
        lineId: row.id,
        action: "reject",
        reason: reason || "Rejected in reconciliation workspace",
      });
    if (e.key.toLowerCase() === "c")
      setEntry({ ...row, type: bankAmount(row) > 0 ? "AR_RECEIPT" : "CHARGE" });
    if (e.key.toLowerCase() === "u" && row.matchId)
      act("unmatch", {
        matchId: row.matchId,
        reason: reason || "Unmatched in reconciliation workspace",
      });
  }
  const selectGL = (
    value: string,
    onChange: (x: string) => void,
    label = "Adjustment GL",
  ) => (
    <label>
      {label}
      <Sel kind="accounts"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Select account</option>
        {data.accounts?.map((a: Row) => (
          <option key={a.id} value={a.id}>
            {a.code} - {a.name}
          </option>
        ))}
      </Sel>
    </label>
  );
  return (
    <section className="bank-recon">
      <div className="bank-recon-header">
        <label>
          Bank account
          <Sel kind="bankAccounts"
            aria-label="Reconciliation bank"
            value={bankId}
            onChange={(e) => setBankId(Number(e.target.value))}
          >
            <option value="0">Select bank</option>
            {data.bankAccounts?.map((b: Row) => (
              <option value={b.id} key={b.id}>
                {b.code} - {b.name}
              </option>
            ))}
          </Sel>
        </label>
        <label>
          Period from
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          Period to
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <button
          className="btn secondary"
          disabled={busy || !bankId}
          onClick={load}
        >
          Refresh workspace
        </button>
        <span>{w?.session?.status || "No reconciliation started"}</span>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {!bankId && (
        <p>Create a bank account under Bank accounts, then select it here.</p>
      )}
      {w && (
        <>
          <div className="bank-balance-bar">
            {[
              ["Statement closing", "statementClosingBalanceMinor"],
              ["Book balance", "bookBalanceMinor"],
              ["Deposits in transit", "depositsInTransitMinor"],
              ["Unpresented payments", "unpresentedPaymentsMinor"],
              ["Bank errors", "bankErrorAdjustmentMinor"],
              ["Unrecorded bank items", "unrecordedBankItemsMinor"],
              ["Difference", "differenceMinor"],
            ].map(([label, key]) => (
              <div
                key={key}
                className={
                  key === "differenceMinor"
                    ? w.balance[key] === 0
                      ? "balanced"
                      : "unbalanced"
                    : ""
                }
              >
                <small>{label}</small>
                <strong>
                  {w.balance[key] == null
                    ? "Not set"
                    : money(
                        w.balance[key],
                        w.bank.currencyCode || company.baseCurrency,
                      )}
                </strong>
              </div>
            ))}
          </div>
          <div className="bank-tabs" role="tablist">
            {[
              "Suggested",
              "Unmatched",
              "Matched",
              "History",
              "Import",
              "Settings",
              "Rules",
              "Reports",
              "Missing references",
              "Unidentified", "Audit",
            ].map((t) => (
              <button
                role="tab"
                aria-selected={tab === t}
                key={t}
                onClick={() => {
                  setTab(t);
                  setReport(null);
                }}
              >
                {t}
              </button>
            ))}
          </div>
          {["Suggested", "Unmatched", "Matched"].includes(tab) && (
            <>
              <div className="bank-toolbar">
                <button
                  className="btn"
                  disabled={!canWrite || busy}
                  onClick={() => act("auto-match")}
                >
                  Run auto-match
                </button>
                <label>
                  Minimum score
                  <input
                    type="number"
                    min="60"
                    max="100"
                    value={score}
                    onChange={(e) => setScore(e.target.value)}
                  />
                </label>
                <button
                  className="btn secondary"
                  disabled={!canWrite || busy}
                  onClick={() =>
                    act("bulk-accept", { minScore: Number(score) })
                  }
                >
                  Accept all above score
                </button>
                <label>
                  Direction
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value)}
                  >
                    <option value="">In and out</option>
                    <option value="IN">Money in</option>
                    <option value="OUT">Money out</option>
                  </select>
                </label>
                <label>
                  Minimum amount
                  <input
                    type="number"
                    value={minAmount}
                    onChange={(e) => setMinAmount(e.target.value)}
                  />
                </label>
                <label>
                  Maximum amount
                  <input
                    type="number"
                    value={maxAmount}
                    onChange={(e) => setMaxAmount(e.target.value)}
                  />
                </label>
                <button
                  className="btn secondary"
                  onClick={() =>
                    excel(
                      lines,
                      [
                        "date",
                        "reference",
                        "description",
                        "amountMinor",
                        "status",
                      ],
                      "Bank " + tab,
                      w.bank.name,
                    )
                  }
                >
                  Export tab to Excel
                </button>
              </div>
              <div className="bank-two-panel">
                <div>
                  <h2>Bank statement</h2>
                  <input
                    type="search"
                    aria-label="Search statement lines"
                    placeholder="Reference, amount or narrative"
                    value={bankSearch}
                    onChange={(e) => setBankSearch(e.target.value)}
                  />
                  <div className="table-scroll">
                    <table
                      className="data-table"
                      aria-label="Bank statement lines"
                    >
                      <thead>
                        <tr>
                          <th>Select</th>
                          <th>Date / reference</th>
                          <th>Narrative</th>
                          <th>Amount</th>
                          <th>Status / score</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l: Row, index: number) => (
                          <tr
                            key={l.id}
                            tabIndex={0}
                            onKeyDown={(e) => rowKeys(e, l, index)}
                            onClick={() => chooseLine(l)}
                            className={"bank-status-" + l.status.toLowerCase()+(l.matchMethod==="AUTO"?" bank-auto":"")}
                            aria-selected={bankSelection.includes(l.id)}
                          >
                            <td>
                              <input
                                aria-label={"Select bank line " + l.id}
                                type="checkbox"
                                checked={bankSelection.includes(l.id)}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() =>
                                  toggle(l.id, bankSelection, setBankSelection)
                                }
                              />
                            </td>
                            <td>
                              {l.date}
                              <br />
                              {l.reference || "No reference"}
                            </td>
                            <td>{l.description}</td>
                            <td>
                              {money(
                                bankAmount(l),
                                w.bank.currencyCode || company.baseCurrency,
                              )}
                            </td>
                            <td>
                              <span className="bank-tag">
                                {l.matchMethod === "AUTO" ? "AUTO" : l.status}
                              </span>
                              {l.suggestions?.[0] && (
                                <>
                                  <br />
                                  {l.suggestions[0].score} -{" "}
                                  {l.suggestions[0].reason}
                                </>
                              )}
                            </td>
                            <td>
                              <div className="record-actions">
                                {l.status === "SUGGESTED" && (
                                  <>
                                    <button
                                      className="btn secondary"
                                      disabled={!canWrite || busy}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        act("suggestion", {
                                          lineId: l.id,
                                          action: "accept",
                                        });
                                      }}
                                    >
                                      Accept
                                    </button>
                                    <button
                                      className="btn secondary"
                                      disabled={!canWrite || busy}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        act("suggestion", {
                                          lineId: l.id,
                                          action: "reject",
                                          reason:
                                            reason || "Rejected after review",
                                        });
                                      }}
                                    >
                                      Reject
                                    </button>
                                  </>
                                )}
                                {["UNMATCHED", "SUGGESTED"].includes(
                                  l.status,
                                ) && (
                                  <>
                                    <button
                                      className="btn secondary"
                                      disabled={!canWrite || busy}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setEntry({
                                          ...l,
                                          type:
                                            bankAmount(l) > 0
                                              ? "AR_RECEIPT"
                                              : "CHARGE",
                                        });
                                      }}
                                    >
                                      Create entry
                                    </button>
                                    <button
                                      className="btn secondary"
                                      disabled={!canWrite || busy}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        act("exception", {
                                          lineId: l.id,
                                          type: "BANK_ERROR",
                                          reason:
                                            reason ||
                                            "Bank error pending correction",
                                        });
                                      }}
                                    >
                                      Bank error
                                    </button>
                                  </>
                                )}
                                {l.matchId && l.matchMethod !== "AUTO" && (
                                  <button
                                    className="btn secondary"
                                    disabled={!canSupervise}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setRule({
                                        name: "Learned payer",
                                        ruleType: "NARRATIVE_KEYWORD",
                                        matchId: l.matchId,
                                        keyword: l.description,
                                        priority: 100,
                                        isActive: true,
                                      });
                                      setTab("Rules");
                                    }}
                                  >
                                    Create rule from match
                                  </button>
                                )}
                                {l.matchId && (
                                  <button
                                    className="btn secondary"
                                    disabled={
                                      !canWrite ||
                                      busy ||
                                      l.status === "RECONCILED"
                                    }
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      act("unmatch", {
                                        matchId: l.matchId,
                                        reason:
                                          reason || "Manual review unmatch",
                                      });
                                    }}
                                  >
                                    Unmatch
                                  </button>
                                )}
                              </div>
                              {l.suggestions?.length > 1 && (
                                <details>
                                  <summary>
                                    Other candidates ({l.suggestions.length})
                                  </summary>
                                  {l.suggestions.map((c: Row, i: number) => (
                                    <div key={i}>
                                      {c.score}:{" "}
                                      {c.erpItems
                                        .map((x: Row) => x.number)
                                        .join(", ")}
                                      <button
                                        disabled={!canWrite || busy}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          act("suggestion", {
                                            lineId: l.id,
                                            action: "accept",
                                            index: i,
                                          });
                                        }}
                                      >
                                        Choose
                                      </button>
                                    </div>
                                  ))}
                                </details>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div>
                  <h2>Unreconciled ERP transactions</h2>
                  <input
                    type="search"
                    aria-label="Search ERP transactions"
                    placeholder="Reference, amount or document"
                    value={erpSearch}
                    onChange={(e) => setErpSearch(e.target.value)}
                  />
                  <div className="table-scroll">
                    <table
                      className="data-table"
                      aria-label="ERP bank transactions"
                    >
                      <thead>
                        <tr>
                          <th>Select</th>
                          <th>Date / document</th>
                          <th>Reference / description</th>
                          <th>Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((i: Row) => (
                          <tr key={i.key}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={"Select ERP item " + i.key}
                                checked={erpSelection.includes(i.key)}
                                onChange={() =>
                                  toggle(i.key, erpSelection, setErpSelection)
                                }
                              />
                            </td>
                            <td>
                              {i.date}
                              <br />
                              {i.number}
                            </td>
                            <td>
                              {i.reference || "Missing reference"}
                              <br />
                              {i.description}
                            </td>
                            <td>
                              {money(
                                i.amountMinor,
                                w.bank.currencyCode || company.baseCurrency,
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
              <div className="bank-selection">
                <span>
                  Selected bank: {money(bankTotal, w.bank.currencyCode||company.baseCurrency)}
                </span>
                <span>
                  Selected ERP: {money(erpTotal, w.bank.currencyCode||company.baseCurrency)}
                </span>
                <strong>
                  Difference: {money(difference, w.bank.currencyCode||company.baseCurrency)}
                </strong>
                {selectGL(entryGL, setEntryGL)}
                <button
                  className="btn"
                  disabled={
                    !canWrite ||
                    busy ||
                    !bankSelection.length ||
                    !erpSelection.length ||
                    Math.abs(difference) > (w.bank.amountToleranceMinor || 0)
                  }
                  onClick={() =>
                    act("match", {
                      bankLineIds: bankSelection,
                      erpItems: erpSelection.map((key) => ({ key })),
                      differenceAccountId: Number(entryGL) || undefined,
                      reason,
                    })
                  }
                >
                  Match selected
                </button><button className="btn secondary" disabled={!canWrite||busy||bankSelection.length!==2} onClick={()=>{const original=w.lines.find((l:Row)=>bankSelection.includes(l.id)&&l.exceptionType==='BANK_ERROR');if(!original){setError('Select the original bank-error line and its opposite correcting line');return;}act('exception',{lineId:original.id,type:'CLEAR_ERROR',correctingLineId:bankSelection.find(id=>id!==original.id),reason:reason||'Bank correction received and reviewed'});}}>Clear bank error pair</button>
              </div>
            </>
          )}
          {tab === "Import" && (
            <div className="card">
              <h2>Import bank statement</h2>
              <div className="form-grid">
                <label>
                  Format
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value)}
                  >
                    {["CSV", "XLSX", "MT940", "MT942", "CAMT.053"].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Statement file
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xml,.sta,.mt940,.mt942,.txt"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                  />
                </label>
                <label>
                  Opening balance
                  <input
                    type="number"
                    value={opening}
                    onChange={(e) => setOpening(e.target.value)}
                  />
                </label>
                <label>
                  Closing balance
                  <input
                    type="number"
                    value={closing}
                    onChange={(e) => setClosing(e.target.value)}
                  />
                </label>
              </div>
              <h3>Column mapping</h3>
              <div className="form-grid">
                {[
                  "date",
                  "valueDate",
                  "description",
                  "reference",
                  "debit",
                  "credit",
                  "amount",
                  "runningBalance",
                  "chequeNumber",
                ].map((key) => (
                  <label key={key}>
                    {key}
                    <input
                      value={JSON.parse(mapping)[key] || ""}
                      placeholder={"File heading for " + key}
                      onChange={(e) =>
                        setMapping(
                          JSON.stringify({
                            ...JSON.parse(mapping),
                            [key]: e.target.value,
                          }),
                        )
                      }
                    />
                  </label>
                ))}
                <label>
                  Date format
                  <select
                    value={JSON.parse(mapping).dateFormat || "YYYY-MM-DD"}
                    onChange={(e) =>
                      setMapping(
                        JSON.stringify({
                          ...JSON.parse(mapping),
                          dateFormat: e.target.value,
                        }),
                      )
                    }
                  >
                    <option>YYYY-MM-DD</option>
                    <option>DD/MM/YYYY</option>
                    <option>MM/DD/YYYY</option>
                  </select>
                </label>
              </div>
              <p>
                Map date, valueDate, description, reference, debit, credit or
                signed amount, runningBalance and chequeNumber to your file
                headings. Date format: YYYY-MM-DD, DD/MM/YYYY or MM/DD/YYYY.
                Maximum 3 MiB / 5,000 lines.
              </p>
              <button
                className="btn"
                disabled={!canWrite || busy}
                onClick={importFile}
              >
                Preview first 20 rows
              </button>
              {importPreview && (
                <>
                  <h3>
                    Preview: {importPreview.totalLines} valid rows,{" "}
                    {importPreview.errors.length} errors,{" "}
                    {importPreview.duplicates} duplicates
                  </h3>
                  {importPreview.warning && (
                    <p role="alert">{importPreview.warning}</p>
                  )}
                  <DataGrid
                    rows={importPreview.lines}
                    name="Statement import preview"
                    company={company}
                    gridKey="bank-import-preview"
                  />
                  {importPreview.errors.map((e: Row) => (
                    <p role="alert" key={e.row}>
                      Row {e.row}: {e.message}
                    </p>
                  ))}
                  <label>
                    <input
                      type="checkbox"
                      checked={confirmWarning}
                      onChange={(e) => setConfirmWarning(e.target.checked)}
                    />{" "}
                    Confirm opening-balance warning
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={acceptErrors}
                      onChange={(e) => setAcceptErrors(e.target.checked)}
                    />{" "}
                    Import valid rows after reviewing errors
                  </label>
                  <button
                    className="btn"
                    disabled={!canWrite || busy}
                    onClick={async () => {
                      const result = await act("confirm", {
                        importId: importPreview.id,
                        confirmOpeningDifference: confirmWarning,
                        acceptValidRows: acceptErrors,
                      });
                      if (result) {
                        setImportPreview(null);
                        setNotice(
                          `Imported ${result.imported}; skipped ${result.duplicates} duplicates; auto-matched ${result.matched}; suggested ${result.suggested}; unmatched ${result.unmatched}.`,
                        );
                      }
                    }}
                  >
                    Confirm import and match
                  </button>
                </>
              )}
              <h3>Import batches</h3>
              {w.imports.map((r: Row) => (
                <div className="bank-import-row" key={r.id}>
                  <span>
                    #{r.id} {r.fileName} - {r.status} - {r.totalLines} rows
                  </span>
                  <button
                    className="btn secondary"
                    onClick={async () =>
                      download(
                        await api(
                          `/bank/imports/${r.id}/file?companyId=${company.id}`,
                        ),
                      )
                    }
                  >
                    Original file
                  </button>
                  <button
                    className="btn secondary"
                    disabled={!canWrite || busy || r.status !== "ACTIVE"}
                    onClick={() =>
                      act("undo-import", {
                        importId: r.id,
                        reason: reason || "Undo unused import",
                      })
                    }
                  >
                    Undo unused import
                  </button>
                </div>
              ))}
            </div>
          )}
          {tab === "Settings" && (
            <div className="card">
              <h2>Bank reconciliation settings</h2>
              <p>
                Account number: {w.bank.accountNumber}. Approval permission is
                required to change settings.
              </p>
              <div className="form-grid">
                {[
                  ["currencyCode", "Bank currency"],
                  ["amountTolerance", "Amount tolerance (currency units)"],
                  ["dateWindowDays", "Transfer window days"],
                  ["chequeWindowDays", "Cheque window days"],
                  ["autoConfirmScore", "Auto-confirm score"],
                  ["suggestScore", "Suggestion score"],
                  ["maxGroupItems", "Maximum group items"],
                  ["nextChequeNumber", "Next six-digit cheque"],
                  ["lastChequeNumber", "Last cheque in book"],
                  ["openingReconciledDate", "Opening reconciled date"],
                  ["openingBalance", "Opening reconciled balance"],
                ].map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      type={
                        key.endsWith("Date")
                          ? "date"
                          : key.includes("ChequeNumber") ||
                              key === "currencyCode"
                            ? "text"
                            : "number"
                      }
                      value={settings[key] ?? ""}
                      onChange={(e) =>
                        setSettings({ ...settings, [key]: e.target.value })
                      }
                    />
                  </label>
                ))}
                {[
                  "chargesAccountId",
                  "interestAccountId",
                  "suspenseAccountId",
                  "fxAccountId",
                  "clearingAccountId",
                ].map((key) => (
                  <React.Fragment key={key}>
                    {selectGL(
                      String(settings[key] || ""),
                      (v) => setSettings({ ...settings, [key]: v }),
                      key,
                    )}
                  </React.Fragment>
                ))}
              </div>
              <label>
                Reference extraction regex patterns (JSON array)
                <textarea
                  value={settings.patterns || "[]"}
                  onChange={(e) =>
                    setSettings({ ...settings, patterns: e.target.value })
                  }
                />
              </label>
              <button
                className="btn"
                disabled={!canApprove || busy}
                onClick={() => {
                  try {
                    act("settings", {
                      ...settings,
                      amountToleranceMinor: minor(
                        settings.amountTolerance || "0",
                      ),
                      openingReconciledBalanceMinor: minor(
                        settings.openingBalance || "0",
                        true,
                      ),
                      referencePatterns: JSON.parse(settings.patterns || "[]"),
                      reason: reason || "Reviewed bank reconciliation settings",
                    });
                  } catch (e: any) {
                    setError(e.message);
                  }
                }}
              >
                Save bank settings
              </button>
            </div>
          )}
          {tab === "Rules" && (
            <div className="card">
              <h2>Matching and quick-post rules</h2>
              <div className="form-grid">
                <label>
                  Rule name
                  <input
                    value={rule.name || ""}
                    onChange={(e) => setRule({ ...rule, name: e.target.value })}
                  />
                </label>
                <label>
                  Rule type
                  <select
                    value={rule.ruleType}
                    onChange={(e) =>
                      setRule({ ...rule, ruleType: e.target.value })
                    }
                  >
                    {["NARRATIVE_KEYWORD", "AUTO_POST", "REF_REGEX"].map(
                      (t) => (
                        <option key={t}>{t}</option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  Keyword
                  <input
                    value={rule.keyword || ""}
                    onChange={(e) =>
                      setRule({ ...rule, keyword: e.target.value })
                    }
                  />
                </label>
                <label>
                  Regex pattern
                  <input
                    value={rule.pattern || ""}
                    onChange={(e) =>
                      setRule({ ...rule, pattern: e.target.value })
                    }
                  />
                </label>
                <label>
                  Counterparty type
                  <select
                    value={rule.counterpartyType || "customers"}
                    onChange={(e) =>
                      setRule({ ...rule, counterpartyType: e.target.value })
                    }
                  >
                    <option value="customers">Customer</option>
                    <option value="suppliers">Supplier</option>
                  </select>
                </label>
                <label>
                  Counterparty
                  <select
                    value={rule.counterpartyId || ""}
                    onChange={(e) =>
                      setRule({
                        ...rule,
                        counterpartyId: Number(e.target.value),
                      })
                    }
                  >
                    <option value="">Select</option>
                    {data[rule.counterpartyType || "customers"]?.map(
                      (p: Row) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                {selectGL(
                  String(rule.glAccountId || ""),
                  (v) => setRule({ ...rule, glAccountId: Number(v) }),
                  "Rule GL",
                )}
                <label>
                  Tax code
                  <Sel kind="taxRates"
                    value={rule.taxCode || ""}
                    onChange={(e) =>
                      setRule({
                        ...rule,
                        taxCode: Number(e.target.value) || null,
                      })
                    }
                  >
                    <option value="">No tax</option>
                    {data.taxRates?.map((t: Row) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Sel>
                </label>
                <label>
                  Quick entry type
                  <select
                    value={rule.entryType}
                    onChange={(e) =>
                      setRule({ ...rule, entryType: e.target.value })
                    }
                  >
                    <option>CHARGE</option>
                    <option>INTEREST</option>
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!rule.autoConfirm}
                    onChange={(e) =>
                      setRule({ ...rule, autoConfirm: e.target.checked })
                    }
                  />{" "}
                  Automatically post matching keyword
                </label>
              </div>
              <button
                className="btn"
                disabled={!canSupervise || busy}
                onClick={() =>
                  act(rule.matchId ? "learn-rule" : "rule", { ...rule, reason })
                }
              >
                Save rule / learn payer alias
              </button>
              <DataGrid
                rows={w.rules}
                name="Bank matching rules"
                company={company}
                gridKey="bank-rules"
                actions={(r) => (
                  <button className="btn secondary" onClick={() => setRule(r)}>
                    Edit rule
                  </button>
                )}
              />
            </div>
          )}
          {tab === "History" && (
            <div className="card">
              <h2>Reconciliation workflow</h2>
              {!w.session ? (
                <>
                  <label>
                    Statement closing balance
                    <input
                      type="number"
                      value={closing}
                      onChange={(e) => setClosing(e.target.value)}
                    />
                  </label>
                  <button
                    className="btn"
                    disabled={!canWrite || busy || !closing}
                    onClick={() =>
                      act("start", {
                        periodFrom: from,
                        periodTo: to,
                        statementClosingBalanceMinor: minor(closing, true),
                      })
                    }
                  >
                    Start reconciliation
                  </button>
                </>
              ) : (
                <>
                  <p>
                    #{w.session.id} {w.session.status}
                  </p>
                  <label>
                    Statement closing balance
                    <input
                      type="number"
                      value={closing}
                      placeholder={String(
                        w.session.statementClosingBalanceMinor / 100,
                      )}
                      onChange={(e) => setClosing(e.target.value)}
                    />
                  </label>
                  <div className="record-actions">
                    <button
                      className="btn secondary"
                      disabled={
                        !canWrite ||
                        busy ||
                        !closing ||
                        w.session.status === "SUBMITTED"
                      }
                      onClick={() =>
                        act("session", {
                          sessionId: w.session.id,
                          version: w.session.version,
                          action: "update",
                          statementClosingBalanceMinor: minor(closing, true),
                        })
                      }
                    >
                      Update closing balance
                    </button>
                    <button
                      className="btn"
                      disabled={
                        !canWrite ||
                        busy ||
                        w.balance.differenceMinor !== 0 ||
                        w.session.status === "SUBMITTED"
                      }
                      onClick={() =>
                        act("session", {
                          sessionId: w.session.id,
                          version: w.session.version,
                          action: "submit",
                        })
                      }
                    >
                      Submit reconciliation
                    </button>
                    <button
                      className="btn"
                      disabled={
                        !canApprove || busy || w.session.status !== "SUBMITTED"
                      }
                      onClick={() =>
                        act("session", {
                          sessionId: w.session.id,
                          version: w.session.version,
                          action: "approve",
                        })
                      }
                    >
                      Approve and close
                    </button>
                    <button
                      className="btn secondary"
                      disabled={
                        !canApprove || busy || w.session.status !== "SUBMITTED"
                      }
                      onClick={() =>
                        act("session", {
                          sessionId: w.session.id,
                          version: w.session.version,
                          action: "reject",
                          reason,
                        })
                      }
                    >
                      Reject with reason
                    </button>
                  </div>
                </>
              )}
              {w.history.map((r: Row) => (
                <div className="bank-import-row" key={r.id}>
                  <strong>
                    #{r.id} {r.periodFrom} - {r.periodTo}: {r.status}
                  </strong>
                  <button
                    className="btn secondary"
                    onClick={() => getReport("pdf", r.id)}
                  >
                    Statement PDF
                  </button>
                  <button
                    className="btn secondary"
                    onClick={() => getReport("xlsx", r.id)}
                  >
                    Statement Excel
                  </button>
                  <button
                    className="btn secondary"
                    disabled={!canApprove || busy || r.status !== "APPROVED"}
                    onClick={() =>
                      act("session", {
                        sessionId: r.id,
                        version: r.version,
                        action: "reopen",
                        reason,
                      })
                    }
                  >
                    Reopen latest
                  </button>
                </div>
              ))}
            </div>
          )}
          {tab === "Reports" && (
            <div className="card">
              <h2>Bank exception reports</h2>
              <select
                value={reportKind}
                onChange={(e) => setReportKind(e.target.value)}
              >
                {[
                  "outstanding-ageing",
                  "unidentified",
                  "stale-cheques",
                  "auto-match-rate",
                  "missing-references",
                ].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <div className="record-actions">
                <button className="btn" onClick={() => getReport()}>
                  Run bank report
                </button>
                <button
                  className="btn secondary"
                  onClick={() => getReport("pdf")}
                >
                  Export report PDF
                </button>
                <button
                  className="btn secondary"
                  onClick={() => getReport("xlsx")}
                >
                  Export report Excel
                </button>
              </div>
              {report && (
                <DataGrid
                  rows={report.rows || []}
                  name="Bank exception report"
                  company={company}
                  gridKey={"bank-report-" + reportKind}
                />
              )}
            </div>
          )}
          {tab === "Missing references" && (
            <div className="card">
              <h2>Legacy transactions missing a Bank Reference</h2>
              <p>
                Adding reference metadata does not rewrite the posted ledger.
                Reconciled transactions remain locked.
              </p>
              {w.legacyMissing
                .filter((r: Row) => r.bankAccountId === bankId)
                .map((r: Row) => (
                  <button
                    className="btn secondary"
                    key={r.id}
                    onClick={() => setRepair({ ...r, bankRef: "" })}
                  >
                    {r.date} journal #{r.journalId}{" "}
                    {money(r.amountMinor, company.baseCurrency)}
                  </button>
                ))}
              {(repair.journalId || repair.sourceId) && (
                <>
                  <label>
                    Bank Reference
                    <input
                      value={repair.bankRef || ""}
                      onChange={(e) =>
                        setRepair({ ...repair, bankRef: e.target.value })
                      }
                    />
                  </label>
                  <button
                    className="btn"
                    disabled={!canWrite || busy || !repair.bankRef || !reason}
                    onClick={async () => {
                      const j = data.journals?.find(
                        (j: Row) => j.id === repair.journalId,
                      );
                      setBusy(true);
                      try {
                        await api("/bank/repair-reference", {
                          ...repair,
                          companyId: company.id,
                          version: j?.version ?? repair.version,
                          reason,
                        });
                        await load();
                        setRepair({});
                      } catch (e: any) {
                        setError(e.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Add missing reference
                  </button>
                </>
              )}
            </div>
          )}
          {tab === "Unidentified" && (
            <div className="card">
              <h2>Unidentified receipts</h2>
              {w.unidentified.map((l: Row) => (
                <div key={l.id}>
                  {l.date} {l.description}{" "}
                  {money(
                    bankAmount(l),
                    w.bank.currencyCode || company.baseCurrency,
                  )}
                  <button
                    className="btn secondary"
                    disabled={!canWrite}
                    onClick={() => setEntry({ ...l, type: "RESOLVE_SUSPENSE" })}
                  >
                    Allocate to customer
                  </button>
                </div>
              ))}
            </div>
          )}
            {tab==='Audit'&&<div className="card"><h2>Reconciliation audit trail</h2><DataGrid rows={w.audit||[]} name="Bank audit trail" company={company} gridKey="bank-audit" actions={a=><details><summary>Before / after</summary><pre>{JSON.stringify({before:a.before,after:a.after,reason:a.reason},null,2)}</pre></details>}/></div>}
      <label className="bank-reason">
            Reason / review note
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Required for overrides, unmatch, rejection and reopening"
            />
          </label>
          {entry && (
            <div className="grid-modal-backdrop">
              <div
                className="grid-modal"
                role="dialog"
                aria-modal="true"
                aria-label="Create bank entry"
              >
                <h2>
                  {entry.type === "RESOLVE_SUSPENSE"
                    ? "Resolve unidentified receipt"
                    : "Create from statement line"}
                </h2>
                <p>
                  {entry.date} / {entry.reference} /{" "}
                  {money(bankAmount(entry), company.baseCurrency)}
                </p>
                <label>
                  Entry type
                  <select
                    value={entry.type}
                    onChange={(e) =>
                      setEntry({ ...entry, type: e.target.value })
                    }
                  >
                    {[
                      "AR_RECEIPT",
                      "AP_PAYMENT",
                      "CHARGE",
                      "INTEREST",
                      "TRANSFER",
                      "SUSPENSE",
                      "OTHER",
                      "RETURNED",
                      "RESOLVE_SUSPENSE",
                    ].map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </label>
                {["AR_RECEIPT", "AP_PAYMENT", "RESOLVE_SUSPENSE"].includes(
                  entry.type,
                ) && (
                  <>
                    <label>
                      Customer / supplier
                      <select
                        aria-label="Entry counterparty"
                        value={partyId}
                        onChange={(e) => {
                          setPartyId(e.target.value);
                          setAllocations({});
                        }}
                      >
                        <option value="">Select party</option>
                        {data[
                          entry.type === "AP_PAYMENT"
                            ? "suppliers"
                            : "customers"
                        ]?.map((p: Row) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {data.documents
                      ?.filter(
                        (d: Row) =>
                          d.partyId === Number(partyId) &&
                          d.status === "POSTED" &&
                          d.outstandingMinor > 0,
                      )
                      .map((d: Row) => (
                        <label key={d.id}>
                          {d.number} - due{" "}
                          {money(d.outstandingMinor, company.baseCurrency)}
                          <input
                            type="number"
                            aria-label={"Bank allocate " + d.number}
                            value={allocations[d.id] || ""}
                            onChange={(e) =>
                              setAllocations({
                                ...allocations,
                                [d.id]: e.target.value,
                              })
                            }
                          />
                        </label>
                      ))}
                    <p>
                      Any unallocated excess on a new receipt/payment becomes an
                      advance.
                    </p>
                  </>
                )}
                {["CHARGE", "INTEREST", "OTHER", "SUSPENSE"].includes(
                  entry.type,
                ) && selectGL(entryGL, setEntryGL, "Entry GL")}
                {entry.type === "TRANSFER" && (
                  <label>
                    Other bank
                    <Sel kind="bankAccounts"
                      value={otherBank}
                      onChange={(e) => setOtherBank(e.target.value)}
                    >
                      <option value="">Select bank</option>
                      {data.bankAccounts
                        ?.filter((b: Row) => b.id !== bankId)
                        .map((b: Row) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                    </Sel>
                  </label>
                )}
                {entry.type === "RETURNED" && (
                  <label>
                    Original receipt ID
                    <input
                      type="number"
                      onChange={(e) =>
                        setEntry({
                          ...entry,
                          settlementId: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                )}
                <button
                  className="btn"
                  disabled={!canWrite || busy}
                  onClick={() =>
                    entry.type === "RESOLVE_SUSPENSE"
                      ? act("resolve-suspense", {
                          lineId: entry.id,
                          partyId: Number(partyId),
                          date: to,
                          allocations: Object.entries(allocations)
                            .filter(([, v]) => Number(v) > 0)
                            .map(([id, v]) => ({
                              documentId: Number(id),
                              amountMinor: minor(String(v)),
                            })),
                          reason,
                        }).then((r) => {
                          if (r) setEntry(null);
                        })
                      : submitEntry()
                  }
                >
                  Post and match
                </button>
                <button
                  className="btn secondary"
                  onClick={() => setEntry(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
