import { MasterDirectory } from "./MasterDirectory";
import { PartyPicker } from "./PartyPicker";
import { FinancialStatement } from "./FinancialStatement";
import { businessRoutes } from "./businessRoutes";
import { BankReconciliation } from "./BankReconciliation";
import { UiIcon, BusinessClock } from "./UiIcon";
import React, { useEffect, useMemo, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { api, Row, money, label, day, minor, excel, pdf } from "./client";
import { schemas, modules, title, Field, actionSchemas } from "./config";
import "./styles.css";
import { WorkspaceNav, screenLinks } from "./WorkspaceNav";
import { DataGrid } from "./Grid";
import { DocumentPrint, PaymentPrint } from "./DocumentPrint";
import { ReportCenter } from "./reports/ReportCenter";
const code = (data: Row, key: string) =>
  data.accounts?.find((a: Row) => a.code === key)?.id || "";
const asText = (value: any) =>
  value == null
    ? ""
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
function Table(props: Parameters<typeof DataGrid>[0]) {
  return (
    <DataGrid
      key={`${props.company.id}:${location.hash}:${props.name}`}
      {...props}
    />
  );
}
function allocationTags(value: any): Row[] {
  return String(value || "")
    .split(/\r?\n/)
    .filter((x) => x.trim())
    .map((x) => {
      const [tag, quantity, expiryDate] = x.split(",").map((s) => s.trim());
      if (!tag || !quantity)
        throw Error("Each allocation requires lot/serial and quantity");
      return { tag, quantity, ...(expiryDate ? { expiryDate } : {}) };
    });
}
function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '"') {
      if (quoted && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) throw Error("CSV has an unclosed quote");
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
function Form({
  kind,
  data,
  initial,
  onSave,
  onCancel,
  currency,
  displayTitle,
}: {
  kind: string;
  data: Row;
  initial?: Row;
  onSave: (b: Row) => Promise<void>;
  onCancel: () => void;
  currency: string;
  displayTitle?: string;
}) {
  const fields = schemas[kind] || [];
  const [values, setValues] = useState<Row>(() => {
    const v: Row = {
      date: day(),
      dueDate: day(),
      isActive: true,
      itemType: "STOCK",
      costingMethod: "WAC",
      unitOfMeasure: "UNIT",
      dimension: "QUANTITY",
      currencyCode: currency,
      pricingMode: "EXCLUSIVE",
      mode: "DEPOSIT",
      kind:
        kind === "deferrals"
          ? "EXPENSE"
          : ["settlements", "foreign-settlement"].includes(kind)
            ? "AR_RECEIPT"
            : kind === "orders"
              ? "SALES"
              : "AR_INVOICE",
      accountType: "EXPENSE",
      normalBalance: "DEBIT",
      baseCurrency: currency,
      preview: true,
      taxCategory: "VAT",
      warrantyMonths: 3,
      depreciationMethod: "STRAIGHT_LINE",
      trackingMode: "NONE",
      role: "STAFF",
      ...(kind === "advances"
        ? { kind: "AR_ADVANCE" }
        : kind === "cheques"
          ? { kind: "INCOMING" }
          : {}),
      warehouseId: data.warehouses?.[0]?.id || "",
      ...initial,
    };
    const defaults: Row = {
      controlAccountId: code(data, kind === "suppliers" ? "2000" : "1100"),
      inventoryAccountId: code(data, "1200"),
      cogsAccountId: code(data, "5000"),
      salesAccountId: code(data, "4000"),
      expenseAccountId: code(data, "6000"),
      inputAccountId: code(data, "1300"),
      outputAccountId: code(data, "2100"),
      offsetAccountId: code(
        data,
        ["stockCounts", "value-adjustment"].includes(kind) ? "6100" : "3000",
      ),
      glAccountId: code(data, "1000"),
      cashAccountId: code(data, "1000"),
    };
    for (const f of fields) {
      if (f.type === "money")
        v[f.key] =
          initial?.[f.key] == null ? "" : String(Number(initial[f.key]) / 100);
      else if (v[f.key] == null) v[f.key] = defaults[f.key] || "";
    }
    if (initial?.tags)
      v.tags = initial.tags
        .map((t: Row) => [t.tag, t.quantity, t.expiryDate || ""].join(","))
        .join("\n");
    if (initial?.approverIds) v.approverIds = initial.approverIds.join(",");
    return v;
  });
  const [lines, setLines] = useState<Row[]>(
    () =>
      initial?.lines?.map((l: Row) => ({
        ...l,
        discountPercent: String((l.discountBasisPoints || 0) / 100),
        tagInput: (l.tags || [])
          .map((t: Row) => [t.tag, t.quantity, t.expiryDate || ""].join(","))
          .join("\n"),
        price: String(l.unitPriceMinor / 100),
        debit: String((l.debitMinor || 0) / 100),
        credit: String((l.creditMinor || 0) / 100),
      })) || [
        {
          itemId: "",
          description: "",
          quantity: "1",
          price: "",
          accountId: "",
          taxRateId: "",
        },
      ],
  );
  const [allocations, setAllocations] = useState<Row>({}),
    [permissions, setPermissions] = useState<Row[]>(
      () => initial?.permissions || [],
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [sourceQuantities, setSourceQuantities] = useState<Row>(() =>
    Object.fromEntries(
      (initial?.lines || [])
        .filter((l: Row) => l.lineIndex != null)
        .map((l: Row) => [
          l.lineIndex,
          String(l.quantity || l.quantity4 / 10000),
        ]),
    ),
  );
  const [tenders, setTenders] = useState<Row[]>([
    { cashAccountId: code(data, "1000"), amount: "" },
  ]);
  const isTrade = [
      "posSales",
      "stockCounts",
      ...(kind === "memos" &&
      ["AR_DEBIT_MEMO", "AP_CREDIT_MEMO"].includes(values.kind)
        ? ["memos"]
        : []),
      "requisitions",
      "documents",
      "orders",
      "pos",
      "rfqs",
      "supplierQuotes",
    ].includes(kind),
    ar =
      !["rfqs", "supplierQuotes"].includes(kind) &&
      !String(values.kind).startsWith("AP") &&
      values.kind !== "PURCHASE";
  const needsBankReference =
    [
      "settlements",
      "foreign-settlement",
      "bank",
      "journal",
      "advances",
      "pos",
      "posSales",
      "paymentPlans",
    ].includes(kind) || kind.startsWith("action:");
  const bankReferenceGenerated =
    (String(values.kind).startsWith("AP") &&
      (!values.paymentMethod || values.paymentMethod === "TRANSFER")) ||
    (values.paymentMethod === "CHEQUE" &&
      String(values.kind).startsWith("AP")) ||
    values.paymentMethod === "DIRECT_DEBIT" ||
    (kind === "bank" &&
      values.mode === "TRANSFER" &&
      (!values.paymentMethod || values.paymentMethod === "TRANSFER")) ||
    (kind === "action:paymentPlans/pay" &&
      (!values.paymentMethod || values.paymentMethod === "TRANSFER"));
  const hasBankLines =
    kind === "journal" &&
    lines.some((l) =>
      data.bankAccounts?.some(
        (b: Row) => b.glAccountId === Number(l.accountId),
      ),
    );
  const missingReference =
    (needsBankReference &&
      !bankReferenceGenerated &&
      ["settlements", "foreign-settlement", "bank"].includes(kind) &&
      !String(values.bankRef || "").trim()) ||
    (hasBankLines && !String(values.bankRef || "").trim());
  const [sourceTags, setSourceTags] = useState<Row>({});
  const fieldLabel = (f: Field) =>
    f.key === "partyId"
      ? ar
        ? "Customer"
        : "Supplier"
      : f.title || label(f.key);
  function lookup(f: Field) {
    return f.key === "partyId" ? (ar ? "customers" : "suppliers") : f.lookup;
  }
  function choices(f: Field) {
    let records = (data[lookup(f) || ""] || []).filter((r: Row) => !r.deleted);
    if (
      f.key === "documentId" &&
      (["memos", "credits"].includes(kind) ||
        kind.startsWith("action:advances/") ||
        kind.startsWith("action:credits/"))
    )
      records = records.filter(
        (r: Row) =>
          r.kind === (ar ? "AR_INVOICE" : "AP_BILL") &&
          r.status === "POSTED" &&
          (!values.partyId || r.partyId === Number(values.partyId)),
      );
    if (
      f.key === "documentId" &&
      (kind.startsWith("action:advances/") ||
        kind.startsWith("action:credits/"))
    )
      records = records.filter((r: Row) => !r.rate8 || r.rate8 === 100000000);
    if (f.key === "settlementId")
      records = records.filter(
        (r: Row) => r.kind === "AP_PAYMENT" && r.status === "POSTED",
      );
    if (f.key === "cashAccountId" || f.key === "glAccountId")
      records = records.filter((a: Row) => a.isCashAccount);
    return records;
  }
  function updateLine(index: number, patch: Row) {
    setLines(lines.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const b: Row = {
        ...(initial ? { id: initial.id, version: initial.version } : {}),
      };
      for (const f of fields) {
        let v = values[f.key];
        if (f.type === "money")
          v =
            v === ""
              ? f.key === "creditLimitMinor"
                ? null
                : 0
              : minor(
                  v,
                  f.key === "closingBalanceMinor" ||
                    kind === "value-adjustment",
                );
        else if (f.lookup || f.key === "partyId")
          v = v === "" ? null : Number(v);
        else if (f.type === "number") v = v === "" ? 0 : Number(v);
        if (
          kind === "settlements" &&
          f.key === "amountMinor" &&
          !values.amountMinor
        )
          continue;
        b[f.key] = v;
      }
      if (
        [
          "adjustment",
          "transfer",
          "repairReservations",
          "action:repairs/return-part",
          "action:repairs/parts",
        ].includes(kind)
      )
        b.tags = allocationTags(values.tags);
      if (kind === "rfqs")
        b.supplierIds = String(values.supplierIds)
          .split(",")
          .map((v) => Number(v.trim()))
          .filter(Boolean);
      if (kind === "approvalPolicies")
        b.approverIds = String(values.approverIds)
          .split(",")
          .map((v) => Number(v.trim()))
          .filter(Boolean);
      if (isTrade)
        b.lines = lines.map((l) => ({
          itemId: l.itemId ? Number(l.itemId) : null,
          description: l.description,
          quantity: String(l.quantity),
          unitPriceMinor: minor(l.price),
          discountBasisPoints: minor(l.discountPercent || "0"),
          accountId: l.accountId ? Number(l.accountId) : null,
          taxRateId: l.taxRateId ? Number(l.taxRateId) : null,
          tags: allocationTags(l.tagInput),
          costCenterId: l.costCenterId ? Number(l.costCenterId) : null,
          branchId: l.branchId ? Number(l.branchId) : null,
          subaccountId: l.subaccountId ? Number(l.subaccountId) : null,
        }));
      if (["journal", "recurring"].includes(kind))
        b.lines = lines.map((l) => ({
          accountId: Number(l.accountId),
          description: l.description,
          debitMinor: minor(l.debit),
          creditMinor: minor(l.credit),
          costCenterId: l.costCenterId ? Number(l.costCenterId) : null,
          branchId: l.branchId ? Number(l.branchId) : null,
          subaccountId: l.subaccountId ? Number(l.subaccountId) : null,
        }));
      if (["settlements", "foreign-settlement", "paymentPlans"].includes(kind))
        b.allocations = Object.entries(allocations)
          .filter(([, v]) => Number(v) > 0)
          .map(([id, value]) => ({
            documentId: Number(id),
            [kind === "foreign-settlement"
              ? "currencyAmountMinor"
              : "amountMinor"]: minor(value),
          }));
      if (
        [
          "credits",
          "fulfillments",
          "posReturns",
          ...(kind === "memos" && !isTrade ? ["memos"] : []),
        ].includes(kind)
      )
        b.lines = Object.entries(sourceQuantities)
          .filter(([, q]) => Number(q) > 0)
          .map(([index, q]) => ({
            lineIndex: Number(index),
            quantity: String(q),
            tags: allocationTags(sourceTags[index]),
          }));
      if (kind === "posSales")
        b.tenders = tenders
          .filter((t) => Number(t.amount) > 0)
          .map((t) => ({
            cashAccountId: Number(t.cashAccountId),
            amountMinor: minor(t.amount),
          }));
      if (kind === "master-import") {
        const rows = parseCsv(String(values.csv));
        if (rows.length < 2)
          throw Error("CSV must include a header and records");
        const headers = rows[0].map((h) => h.trim());
        b.records = rows
          .slice(1)
          .filter((r) => r.some((x) => x.trim()))
          .map((r) =>
            Object.fromEntries(
              headers.map((key, i) => [
                key,
                r[i] === "true"
                  ? true
                  : r[i] === "false"
                    ? false
                    : key.endsWith("Id") ||
                        key.endsWith("Minor") ||
                        ["termsDays", "rateBasisPoints"].includes(key)
                      ? Number(r[i])
                      : r[i],
              ]),
            ),
          );
        delete b.csv;
      }
      if (kind === "bank-import") {
        const csv = parseCsv(String(values.csv));
        if (csv.length < 2)
          throw Error("Enter a CSV header and statement rows");
        const headers = csv[0].map((x) => x.trim().toLowerCase());
        for (const key of ["date", "description", "debit", "credit"])
          if (!headers.includes(key)) throw Error("Missing CSV column " + key);
        b.lines = csv
          .slice(1)
          .filter((r) => r.some((x) => x.trim()))
          .map((r) => {
            const cell = (key: string) => r[headers.indexOf(key)] || "";
            return {
              date: cell("date"),
              description: cell("description"),
              reference: cell("reference"),
              debitMinor: minor(cell("debit") || "0"),
              creditMinor: minor(cell("credit") || "0"),
            };
          });
        delete b.csv;
      }
      if (kind === "users") b.permissions = permissions;
      await onSave(b);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const lineRows =
    data.documents?.filter(
      (d: Row) =>
        d.status === "POSTED" &&
        d.partyId ===
          Number(
            kind === "paymentPlans" ? values.supplierId : values.partyId,
          ) &&
        d.kind === (ar && kind !== "paymentPlans" ? "AR_INVOICE" : "AP_BILL") &&
        d.outstandingMinor > 0 &&
        (kind !== "settlements" || !d.rate8 || d.rate8 === 100000000) &&
        (kind !== "foreign-settlement" ||
          d.currencyCode === values.currencyCode),
    ) || [];
  return (
    <form className="card editor" onSubmit={submit}>
      <div className="page-header">
        <h2>
          {kind.startsWith("action:")
            ? `${label(kind.split("/")[1])} · ${title(kind.slice(7).split("/")[0])}`
            : `${initial?.id ? "Edit" : "Create"} ${displayTitle || title(kind)}`}
        </h2>
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
      <p className="muted">
        Amounts are in {isTrade ? values.currencyCode || currency : currency}.
        Enter 1500.00 for {isTrade ? values.currencyCode || currency : currency}{" "}
        1,500.00.{" "}
        {["documents", "orders", "rfqs", "supplierQuotes"].includes(kind) &&
          "Saving creates a draft; posting is a separate action."}
        {["pos", "posSales", "posReturns"].includes(kind) &&
          "Saving posts the complete transaction atomically."}
      </p>
      <fieldset disabled={busy}>
        <div className="editor-grid">
          {fields
            .filter(
              (f) =>
                !(f.key === "bankRef" && bankReferenceGenerated) &&
                !(f.key === "kind" && initial?.kind),
            )
            .map((f) => (
              <label key={f.key}>
                <span>{fieldLabel(f)}</span>
                {f.key === "partyId" ? (
                  <PartyPicker
                    companyId={data._companyId}
                    kind={ar ? "customers" : "suppliers"}
                    value={values.partyId}
                    initial={data[ar ? "customers" : "suppliers"] || []}
                    label={fieldLabel(f)}
                    onChange={(id) => {
                      setValues({ ...values, partyId: id, documentId: "" });
                      setAllocations({});
                      setSourceQuantities({});
                    }}
                  />
                ) : f.type === "select" ? (
                  <select
                    aria-label={fieldLabel(f)}
                    required={f.required}
                    value={values[f.key] ?? ""}
                    disabled={
                      !!initial?.id &&
                      [
                        "kind",
                        "itemType",
                        "costingMethod",
                        "accountType",
                        "normalBalance",
                        "glAccountId",
                      ].includes(f.key)
                    }
                    onChange={(e) => {
                      setValues({
                        ...values,
                        [f.key]: e.target.value,
                        ...(f.key === "kind" ? { partyId: "" } : {}),
                        ...(f.key === "documentId" &&
                        ["memos", "credits"].includes(kind)
                          ? {
                              currencyCode:
                                data.documents?.find(
                                  (d: Row) => d.id === Number(e.target.value),
                                )?.currencyCode || currency,
                            }
                          : {}),
                      });
                      if (f.key === "kind") setAllocations({});
                      if (["documentId", "orderId"].includes(f.key)) {
                        setSourceQuantities({});
                        setSourceTags({});
                      }
                    }}
                  >
                    <option value="">Choose…</option>
                    {(f.key === "currencyCode" || f.key === "baseCurrency"
                      ? [
                          ...new Set([
                            currency,
                            ...(f.options || []),
                            ...(data.exchangeRates || []).map(
                              (r: Row) => r.currencyCode,
                            ),
                          ]),
                        ]
                      : f.key === "unitOfMeasure"
                        ? [
                            ...new Set([
                              ...(f.options || []),
                              ...(data.units || [])
                                .filter((r: Row) => r.isActive)
                                .map((r: Row) => r.code),
                            ]),
                          ]
                        : f.options
                    )?.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                    {choices(f).map((r: Row) => (
                      <option key={r.id} value={r.id}>
                        {r.code || r.id} — {r.name || r.number}
                      </option>
                    ))}
                  </select>
                ) : f.type === "textarea" ? (
                  <textarea
                    aria-label={fieldLabel(f)}
                    value={values[f.key] || ""}
                    onChange={(e) =>
                      setValues({ ...values, [f.key]: e.target.value })
                    }
                  />
                ) : (
                  <input
                    aria-label={fieldLabel(f)}
                    type={f.type === "money" ? "number" : f.type || "text"}
                    step={f.type === "money" ? "0.01" : "any"}
                    required={
                      f.required && !(initial?.id && f.key === "password")
                    }
                    disabled={!!initial?.id && f.key === "code"}
                    checked={
                      f.type === "checkbox" ? Boolean(values[f.key]) : undefined
                    }
                    value={
                      f.type === "checkbox" ? undefined : (values[f.key] ?? "")
                    }
                    onChange={(e) =>
                      setValues({
                        ...values,
                        [f.key]:
                          f.type === "checkbox"
                            ? e.target.checked
                            : e.target.value,
                      })
                    }
                  />
                )}
                <small>{f.hint}</small>
              </label>
            ))}
        </div>
        {(isTrade || ["journal", "recurring"].includes(kind)) && (
          <>
            <h3>Lines</h3>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    {isTrade && <th>Item</th>}
                    <th>Description</th>
                    {isTrade ? (
                      <>
                        <th>Quantity</th>
                        <th>Unit price</th>
                        <th>Tax</th>
                      </>
                    ) : (
                      <>
                        <th>Debit</th>
                        <th>Credit</th>
                      </>
                    )}
                    {isTrade && <th>Discount %</th>}
                    <th>GL account</th>
                    <th>Cost center</th>
                    <th>Branch</th>
                    <th>Subaccount</th>
                    {isTrade && <th>Lot / serial allocations</th>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i}>
                      {isTrade && (
                        <td>
                          <select
                            aria-label={`Item line ${i + 1}`}
                            value={l.itemId || ""}
                            onChange={(e) => {
                              const item = data.items?.find(
                                (r: Row) => r.id === Number(e.target.value),
                              );
                              updateLine(i, {
                                itemId: e.target.value,
                                description: item?.name || "",
                                price: String(
                                  (item?.salesPriceMinor || 0) / 100,
                                ),
                                accountId: item
                                  ? ar
                                    ? item.salesAccountId
                                    : item.itemType === "STOCK"
                                      ? item.inventoryAccountId
                                      : item.expenseAccountId
                                  : "",
                                taxRateId: item?.taxRateId || "",
                                subaccountId: item?.subaccountId || "",
                              });
                            }}
                          >
                            <option value="">Service GL line</option>
                            {data.items
                              ?.filter(
                                (r: Row) => r.isActive && kind !== "memos",
                              )
                              .map((r: Row) => (
                                <option key={r.id} value={r.id}>
                                  {r.code} — {r.name}{" "}
                                  {r.unitOfMeasure
                                    ? `(${r.unitOfMeasure})`
                                    : ""}
                                </option>
                              ))}
                          </select>
                        </td>
                      )}
                      <td>
                        <input
                          aria-label={`Description line ${i + 1}`}
                          value={l.description}
                          required
                          onChange={(e) =>
                            updateLine(i, { description: e.target.value })
                          }
                        />
                      </td>
                      {(isTrade
                        ? ["quantity", "price"]
                        : ["debit", "credit"]
                      ).map((k) => (
                        <td key={k}>
                          <input
                            aria-label={`${label(k)} line ${i + 1}`}
                            type="number"
                            step={k === "quantity" ? "0.0001" : "0.01"}
                            min="0"
                            value={l[k] || ""}
                            required={isTrade}
                            onChange={(e) =>
                              updateLine(i, { [k]: e.target.value })
                            }
                          />
                          {k === "quantity" && (
                            <small className="line-uom">
                              {data.items?.find(
                                (r: Row) => r.id === Number(l.itemId),
                              )?.unitOfMeasure || "UNIT"}
                            </small>
                          )}
                        </td>
                      ))}
                      {isTrade && (
                        <td>
                          <select
                            aria-label={`Tax line ${i + 1}`}
                            value={l.taxRateId || ""}
                            onChange={(e) =>
                              updateLine(i, { taxRateId: e.target.value })
                            }
                          >
                            <option value="">No tax</option>
                            {data.taxRates
                              ?.filter((r: Row) => r.isActive)
                              .map((r: Row) => (
                                <option key={r.id} value={r.id}>
                                  {r.code}
                                </option>
                              ))}
                          </select>
                        </td>
                      )}
                      {isTrade && (
                        <td>
                          <input
                            aria-label={`Discount percent line ${i + 1}`}
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            value={l.discountPercent || "0"}
                            onChange={(e) =>
                              updateLine(i, { discountPercent: e.target.value })
                            }
                          />
                        </td>
                      )}
                      <td>
                        <select
                          aria-label={`Account line ${i + 1}`}
                          required
                          value={l.accountId || ""}
                          onChange={(e) =>
                            updateLine(i, { accountId: e.target.value })
                          }
                        >
                          <option value="">Choose…</option>
                          {data.accounts
                            ?.filter((a: Row) => a.isActive)
                            .map((a: Row) => (
                              <option key={a.id} value={a.id}>
                                {a.code} — {a.name}
                              </option>
                            ))}
                        </select>
                      </td>
                      {["costCenterId", "branchId", "subaccountId"].map(
                        (field) => (
                          <td key={field}>
                            <select
                              aria-label={`${field === "costCenterId" ? "Cost center" : field === "subaccountId" ? "Subaccount" : "Branch"} line ${i + 1}`}
                              value={l[field] || ""}
                              onChange={(e) =>
                                updateLine(i, { [field]: e.target.value })
                              }
                            >
                              <option value="">None</option>
                              {data[
                                field === "costCenterId"
                                  ? "costCenters"
                                  : field === "subaccountId"
                                    ? "subaccounts"
                                    : "branches"
                              ]
                                ?.filter((r: Row) => r.isActive)
                                .map((r: Row) => (
                                  <option key={r.id} value={r.id}>
                                    {r.code} — {r.name}
                                  </option>
                                ))}
                            </select>
                          </td>
                        ),
                      )}
                      {isTrade && (
                        <td>
                          <textarea
                            aria-label={`Lot serial allocations line ${i + 1}`}
                            placeholder="Lot/serial,quantity,expiry per line"
                            value={l.tagInput || ""}
                            onChange={(e) =>
                              updateLine(i, { tagInput: e.target.value })
                            }
                          />
                        </td>
                      )}
                      <td>
                        <button
                          type="button"
                          className="btn secondary"
                          onClick={() =>
                            setLines(lines.filter((_, n) => n !== i))
                          }
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              className="btn secondary"
              onClick={() =>
                setLines([
                  ...lines,
                  {
                    description: "",
                    quantity: "1",
                    price: "",
                    accountId: "",
                    itemId: "",
                    taxRateId: "",
                    debit: "",
                    credit: "",
                  },
                ])
              }
            >
              Add line
            </button>
          </>
        )}
        {[
          "credits",
          "fulfillments",
          "posReturns",
          ...(kind === "memos" && !isTrade ? ["memos"] : []),
        ].includes(kind) && (
          <>
            <h3>Select source lines and quantities</h3>
            {(
              data[kind !== "fulfillments" ? "documents" : "orders"]?.find(
                (r: Row) =>
                  r.id ===
                  Number(
                    values[kind !== "fulfillments" ? "documentId" : "orderId"],
                  ),
              )?.lines || []
            ).map((l: Row, i: number) => (
              <label className="allocation" key={i}>
                <span>
                  {l.description} · original quantity {l.quantity}
                </span>
                <input
                  aria-label={`Source quantity ${i + 1}`}
                  type="number"
                  min="0"
                  step="0.0001"
                  value={sourceQuantities[i] || ""}
                  onChange={(e) =>
                    setSourceQuantities({
                      ...sourceQuantities,
                      [i]: e.target.value,
                    })
                  }
                />
                <textarea
                  aria-label={`Source tags ${i + 1}`}
                  placeholder="Lot/serial,quantity,expiry per line"
                  value={sourceTags[i] || ""}
                  onChange={(e) =>
                    setSourceTags({ ...sourceTags, [i]: e.target.value })
                  }
                />
              </label>
            ))}
            <p>
              The server checks the remaining quantity after earlier returns or
              fulfillments.
            </p>
          </>
        )}
        {kind === "posSales" && (
          <>
            <h3>Payment tenders</h3>
            {tenders.map((t, i) => (
              <div className="record-toolbar" key={i}>
                <select
                  aria-label={`Tender account ${i + 1}`}
                  value={t.cashAccountId}
                  onChange={(e) =>
                    setTenders(
                      tenders.map((x, n) =>
                        n === i ? { ...x, cashAccountId: e.target.value } : x,
                      ),
                    )
                  }
                >
                  {data.accounts
                    ?.filter((a: Row) => a.isCashAccount)
                    .map((a: Row) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                </select>
                <input
                  aria-label={`Tender amount ${i + 1}`}
                  type="number"
                  step="0.01"
                  min="0"
                  value={t.amount}
                  onChange={(e) =>
                    setTenders(
                      tenders.map((x, n) =>
                        n === i ? { ...x, amount: e.target.value } : x,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  onClick={() => setTenders(tenders.filter((_, n) => n !== i))}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              className="btn secondary"
              type="button"
              onClick={() =>
                setTenders([
                  ...tenders,
                  { cashAccountId: code(data, "1000"), amount: "" },
                ])
              }
            >
              Add tender
            </button>
          </>
        )}
        {["settlements", "foreign-settlement", "paymentPlans"].includes(
          kind,
        ) && (
          <>
            <h3>Allocate to open documents</h3>
            <div className="allocation-summary">
              <strong>
                Allocated:{" "}
                {money(
                  Math.round(
                    Object.values(allocations).reduce(
                      (n: number, v: any) => n + Number(v || 0),
                      0,
                    ) * 100,
                  ),
                  currency,
                )}
              </strong>
              {kind === "settlements" && values.amountMinor && (
                <strong>
                  Unapplied:{" "}
                  {money(
                    Math.round(
                      (Number(values.amountMinor) -
                        Object.values(allocations).reduce(
                          (n: number, v: any) => n + Number(v || 0),
                          0,
                        )) *
                        100,
                    ),
                    currency,
                  )}
                </strong>
              )}
              <button
                type="button"
                className="btn secondary"
                onClick={() =>
                  setAllocations(
                    Object.fromEntries(
                      lineRows.map((d: Row) => [
                        d.id,
                        String(
                          (kind === "foreign-settlement"
                            ? d.outstandingCurrencyMinor
                            : d.outstandingMinor) / 100,
                        ),
                      ]),
                    ),
                  )
                }
              >
                Allocate outstanding balances
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setAllocations({})}
              >
                Clear allocations
              </button>
            </div>
            {lineRows.map((d: Row) => (
              <label className="allocation" key={d.id}>
                <span>
                  {d.number} · total {money(d.totalMinor, currency)} ·
                  outstanding{" "}
                  {money(
                    kind === "foreign-settlement"
                      ? d.outstandingCurrencyMinor
                      : d.outstandingMinor,
                    kind === "foreign-settlement" ? d.currencyCode : currency,
                  )}
                </span>
                <input
                  type="number"
                  aria-label={`Allocate ${d.number}`}
                  min="0"
                  step="0.01"
                  max={
                    (kind === "foreign-settlement"
                      ? d.outstandingCurrencyMinor
                      : d.outstandingMinor) / 100
                  }
                  value={allocations[d.id] || ""}
                  onChange={(e) =>
                    setAllocations({ ...allocations, [d.id]: e.target.value })
                  }
                />
              </label>
            ))}
            {!lineRows.length && (
              <p>Select a party with posted unpaid invoices or bills.</p>
            )}
          </>
        )}
        {kind === "users" && (
          <>
            <h3>Company permissions for staff</h3>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Module</th>
                  <th>Read</th>
                  <th>Write</th>
                  <th>Approve</th>
                  <th>Delete unused parties</th>
                  <th>Bank role</th>
                </tr>
              </thead>
              <tbody>
                {[
                  "SALES",
                  "PURCHASES",
                  "INVENTORY",
                  "ACCOUNTING",
                  "BANKING",
                  "FINANCE",
                  "ASSETS",
                  "CONTROLS",
                  "REPAIRS",
                  "REPORTS",
                  "POS",
                ].map((moduleCode) => (
                  <tr key={moduleCode}>
                    <td>{moduleCode}</td>
                    {["canRead", "canWrite", "canApprove", "canDelete"].map(
                      (key) => (
                        <td key={key}>
                          <input
                            aria-label={`${moduleCode} ${key}`}
                            type="checkbox"
                            disabled={
                              key === "canDelete" &&
                              !["SALES", "PURCHASES"].includes(moduleCode)
                            }
                            checked={
                              !!permissions.find(
                                (p) => p.moduleCode === moduleCode,
                              )?.[key]
                            }
                            onChange={(e) =>
                              setPermissions([
                                ...permissions.filter(
                                  (p) => p.moduleCode !== moduleCode,
                                ),
                                {
                                  ...(permissions.find(
                                    (p) => p.moduleCode === moduleCode,
                                  ) || {}),
                                  moduleCode,
                                  [key]: e.target.checked,
                                },
                              ])
                            }
                          />
                        </td>
                      ),
                    )}
                    <td>
                      {moduleCode === "BANKING" && (
                        <select
                          aria-label="Bank reconciliation role"
                          value={
                            permissions.find(
                              (p: Row) => p.moduleCode === moduleCode,
                            )?.bankRole || "CLERK"
                          }
                          onChange={(e) =>
                            setPermissions([
                              ...permissions.filter(
                                (p: Row) => p.moduleCode !== moduleCode,
                              ),
                              {
                                ...(permissions.find(
                                  (p: Row) => p.moduleCode === moduleCode,
                                ) || {}),
                                moduleCode,
                                bankRole: e.target.value,
                              },
                            ])
                          }
                        >
                          {[
                            "CLERK",
                            "SUPERVISOR",
                            "FINANCE_MANAGER",
                            "AUDITOR",
                          ].map((r) => (
                            <option key={r}>{r}</option>
                          ))}
                        </select>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {bankReferenceGenerated && (
        <p>
          Bank Reference is assigned by the system on save. Copy it from the
          posted payment to your bank portal.
        </p>
      )}
      <button className="btn" disabled={busy || missingReference}>
        {busy
          ? "Saving…"
          : kind === "pos"
            ? "Complete cash sale"
            : initial?.id
              ? "Save changes"
              : "Save"}
      </button>
    </form>
  );
}
function App() {
  const [user, setUser] = useState<Row | null>(null),
    [companies, setCompanies] = useState<Row[]>([]),
    [companyId, setCompanyId] = useState(
      Number(localStorage.getItem("kruxus_mern_company") || 1),
    ),
    [data, setData] = useState<Row>({}),
    [route, setView] = useState(location.hash.slice(1) || "dashboard"),
    [busy, setBusy] = useState(false),
    [booting, setBooting] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [panel, setPanel] = useState<{ kind: string; record?: Row } | null>(null),
    [detail, setDetail] = useState<Row | null>(null),
    [search, setSearch] = useState(""),
    [searchRows, setSearchRows] = useState<Row[]>([]),
    [searchTotal, setSearchTotal] = useState(0),
    [fromDate, setFromDate] = useState(""),
    [asOf, setAsOf] = useState(day()),
    [reportKind, setReportKind] = useState("trial-balance"),
    [report, setReport] = useState<Row | null>(null),
    [menu, setMenu] = useState(false);
  const routeMeta = businessRoutes[route],
    view = routeMeta?.view || route;
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (routeMeta?.reportKind) {
      setReportKind(routeMeta.reportKind);
      setReport(null);
    }
  }, [route]);
  const searchRequest = useRef(0);
  const [submittedSearch, setSubmittedSearch] = useState(""),
    [searchType, setSearchType] = useState(""),
    [searchError, setSearchError] = useState(""),
    [searchBusy, setSearchBusy] = useState(false);
  const company = companies.find((c) => c.id === companyId) || companies[0];
  const can = (module: string, action = "canRead") =>
    user?.role === "ADMIN" ||
    !!user?.permissions?.some(
      (p: Row) =>
        p.companyId === company?.id && p.moduleCode === module && p[action],
    );
  async function load() {
    if (!company) return;
    setBusy(true);
    try {
      const r = await api("/workspace?compact=1&companyId=" + company.id);
      if (user?.role === "ADMIN" || can("CONTROLS"))
        r.users = await api("/users?companyId=" + company.id);
      setData(r);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    document.documentElement.dataset.theme = "light";
    const handle = () => {
      setView(location.hash.slice(1) || "dashboard");
      setPanel(null);
      setDetail(null);
      setError("");
      setNotice("");
      setMenu(false);
    };
    window.addEventListener("hashchange", handle);
    const logout = () => {
      setUser(null);
      setData({});
    };
    window.addEventListener("kruxus-logout", logout);
    localStorage.removeItem("kruxus_mern_token");
    api("/auth/me")
      .then(async (u) => {
        setUser(u);
        const cs = await api("/companies");
        setCompanies(cs);
        if (!cs.some((c: Row) => c.id === companyId)) setCompanyId(cs[0]?.id);
      })
      .catch(() => {})
      .finally(() => setBooting(false));
    return () => {
      window.removeEventListener("hashchange", handle);
      window.removeEventListener("kruxus-logout", logout);
    };
  }, []);
  useEffect(() => {
    setPanel(null);
    setDetail(null);
    setData({});
    setReport(null);
    searchRequest.current++;
    setSearch("");
    setSearchType("");
    setSearchRows([]);
    setSearchTotal(0);
    setSubmittedSearch("");
    setSearchError("");
    setSearchBusy(false);
    if (user && company) {
      localStorage.setItem("kruxus_mern_company", String(company.id));
      load();
    }
  }, [user?.id, company?.id]);
  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const r = await api("/auth/login", {
        sessionOnly: true,
        email: f.get("email"),
        password: f.get("password"),
      });
      localStorage.removeItem("kruxus_mern_token");
      setUser(r.user);
      const cs = await api("/companies");
      setCompanies(cs);
      setCompanyId(cs[0]?.id);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const navigate = (v: string) => {
    location.hash = v;
    if (route === v) {
      setPanel(null);
      setDetail(null);
    }
  };
  async function perform(path: string, b: Row, method?: string) {
    setBusy(true);
    setError("");
    try {
      const r = await api(path, { ...b, companyId: company!.id }, method);
      setNotice("Saved successfully. Review the record status and balances.");
      await load();
      setRevision((x) => x + 1);
      return r;
    } catch (e: any) {
      setError(e.message);
      throw e;
    } finally {
      setBusy(false);
    }
  }
  async function save(b: Row) {
    const kind = panel!.kind;
    if (kind.startsWith("action:")) {
      const [resource, action] = kind.slice(7).split("/");
      await perform(`/actions/${resource}/${panel!.record!.id}/${action}`, b);
      setPanel(null);
      setDetail(null);
      return;
    }
    const workflow = [
      "adjustment",
      "transfer",
      "journal",
      "bank",
      "pos",
      "bank-import",
      "bank-recon",
      "bank-auto-match",
      "value-adjustment",
      "master-import",
      "foreign-settlement",
    ].includes(kind);
    const path = ["users", "companies"].includes(kind)
      ? "/" + kind + (panel?.record?.id ? "/" + b.id : "")
      : workflow
        ? "/workflows/" + kind
        : "/data/" + kind + (panel?.record?.id ? "/" + b.id : "");
    const result = await perform(path, b, panel?.record?.id ? "PATCH" : "POST");
    if (kind === "companies") {
      setCompanies(await api("/companies"));
      if (!panel?.record) setCompanyId(result.id);
    }
    if (result.preview) {
      setDetail(result);
      setNotice("Preview validated. No records were saved.");
    }
    setPanel(null);
    setDetail(null);
  }
  async function action(kind: string, r: Row, name: string) {
    if (kind === "memos" && ["post", "void"].includes(name)) {
      const reason = name === "void" ? window.prompt("Void reason") : undefined;
      if (name === "void" && !reason) return;
      try {
        await perform(`/actions/memos/${r.id}/${name}`, {
          version: r.version,
          reason,
        });
      } catch {}
      return;
    }
    if (actionSchemas[`${kind}/${name}`]) {
      setPanel({ kind: `action:${kind}/${name}`, record: { ...r } });
      return;
    }
    let b: Row = {};
    if (["reverse", "reopen"].includes(name)) {
      const reason = window.prompt("Reason for this correction");
      if (!reason) return;
      const when = window.prompt("Correction date (YYYY-MM-DD)", day());
      if (!when) return;
      b = { reason, date: when };
    }
    if (name === "depreciate") {
      const when = window.prompt("Depreciation date (YYYY-MM-DD)", day());
      if (!when) return;
      b.date = when;
    }
    if (name === "convert") {
      const date = window.prompt("Document date", day()),
        dueDate = window.prompt("Due date", day()),
        warehouseId = company && data.warehouses?.[0]?.id;
      if (!date || !dueDate) return;
      b = { date, dueDate, warehouseId };
    }
    if (name === "decide") {
      const decision = window.prompt("Type APPROVE or REJECT", "APPROVE"),
        reason = window.prompt("Decision reason");
      if (!decision || !reason) return;
      b = { decision, reason };
    }
    if (["run", "recognize"].includes(name)) {
      const when = window.prompt("Run date (YYYY-MM-DD)", day());
      if (!when) return;
      b.date = when;
    }
    if (kind === "rfqs" && name === "select") {
      const quotationId = window.prompt("Active supplier quotation ID"),
        reason = window.prompt("Selection justification");
      if (!quotationId || !reason) return;
      b = { quotationId: Number(quotationId), reason, date: day() };
    }
    if (kind === "repairs") {
      b.date = day();
      if (["diagnose", "accept", "quality-check", "handover"].includes(name)) {
        const reason = window.prompt("Record findings or customer evidence");
        if (!reason) return;
        b.reason = reason;
      }
      if (["quote", "labor"].includes(name)) {
        const value = window.prompt("Amount in " + company!.baseCurrency);
        if (!value) return;
        try {
          b.amountMinor = minor(value);
        } catch (e: any) {
          setError(e.message);
          return;
        }
      }
      if (name === "parts") {
        const itemId = window.prompt("Stock item ID"),
          warehouseId = window.prompt(
            "Warehouse ID",
            String(data.warehouses?.[0]?.id || ""),
          ),
          quantity = window.prompt("Quantity", "1");
        if (!itemId || !warehouseId || !quantity) return;
        Object.assign(b, {
          itemId: Number(itemId),
          warehouseId: Number(warehouseId),
          quantity,
        });
      }
      if (name === "invoice") b.warehouseId = data.warehouses?.[0]?.id;
    }
    try {
      const response = await perform(`/actions/${kind}/${r.id}/${name}`, b);
      if (name === "candidates") setDetail(response);
    } catch {}
  }
  async function requestApproval(kind: string, r: Row) {
    const entityType =
      kind === "memos"
        ? "MEMO"
        : kind === "documents"
          ? "DOCUMENT"
          : kind === "orders"
            ? "ORDER"
            : kind === "bankReconciliations"
              ? "RECONCILIATION"
              : r.entityType;
    try {
      await perform("/workflows/approval", { entityType, entityId: r.id });
    } catch {}
  }
  async function runReport() {
    setError("");
    setBusy(true);
    try {
      setReport(
        await api(
          `/reports/${reportKind}?companyId=${company!.id}&asOf=${asOf}${fromDate ? "&from=" + fromDate : ""}`,
        ),
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (user && company && view === "dashboard" && can("REPORTS"))
      api(`/reports/trial-balance?companyId=${company.id}&asOf=${day()}`)
        .then(setReport)
        .catch(() => {});
  }, [view, company?.id, data.journals?.length]);
  async function runSearch(
    e?: React.FormEvent,
    more = false,
    allTypes = false,
  ) {
    e?.preventDefault();
    const q = (more ? submittedSearch : search).trim(),
      request = ++searchRequest.current;
    if (!q) {
      setSearchBusy(false);
      setSearchError(
        "Enter a record number, name, reference, email or item code.",
      );
      setSearchRows([]);
      setSearchTotal(0);
      setSubmittedSearch("");
      navigate("search");
      return;
    }
    setSearchError("");
    setSearchBusy(true);
    if (allTypes) setSearchType("");
    navigate("search");
    if (!more) {
      setSearchRows([]);
      setSearchTotal(0);
      setSubmittedSearch(q);
    }
    try {
      const r = await api(
        `/search?companyId=${company!.id}&q=${encodeURIComponent(q)}&type=${encodeURIComponent(allTypes ? "" : searchType)}&offset=${more ? searchRows.length : 0}`,
      );
      if (request !== searchRequest.current) return;
      setSearchRows((prev) => (more ? [...prev, ...r.rows] : r.rows));
      setSearchTotal(r.total);
    } catch (e: any) {
      if (request === searchRequest.current) setSearchError(e.message);
    } finally {
      if (request === searchRequest.current) setSearchBusy(false);
    }
  }
  useEffect(() => {
    if (!user || !company || search.trim().length < 2) return;
    const handle = setTimeout(() => {
      void runSearch(undefined, false, true);
    }, 350);
    return () => clearTimeout(handle);
  }, [search, company?.id]);
  const resource =
    view === "journal"
      ? "expenses"
      : view === "bank"
        ? "expenses"
        : view === "adjustment"
          ? "counts"
          : view;
  let rows =
    resource === "companies"
      ? companies
      : view === "pos"
        ? (data.documents || []).filter((r: Row) =>
            (data.posSales || []).some((p: Row) => p.documentId === r.id),
          )
        : data[resource] || [];
  if (routeMeta?.side)
    rows = rows.filter((r: Row) =>
      String(r.kind || "AR").startsWith(routeMeta.side!),
    );
  if (view === "memos" && routeMeta?.defaults?.kind)
    rows = rows.filter((r: Row) => r.kind === routeMeta.defaults!.kind);
  if (view === "documents")
    rows = rows.map((r: Row) => ({
      ...r,
      paidAppliedMinor:
        r.status === "POSTED" ? r.totalMinor - r.outstandingMinor : 0,
    }));
  if (view === "journal" || view === "bank")
    rows = rows.filter(
      (r: Row) => r.entityType === (view === "bank" ? "BANK" : "JOURNAL"),
    );
  const moduleFor = (kind: string, r?: Row) =>
    businessRoutes[kind]?.module ||
    ([
      "requisitions",
      "supplierPrices",
      "paymentPlans",
      "procurementAwards",
    ].includes(kind)
      ? "PURCHASES"
      : kind === "activities"
        ? "SALES"
        : kind === "repairs"
          ? "REPAIRS"
          : ["rfqs", "supplierQuotes"].includes(kind)
            ? "PURCHASES"
            : ["customers"].includes(kind)
              ? "SALES"
              : kind === "suppliers"
                ? "PURCHASES"
                : [
                      "documents",
                      "memos",
                      "orders",
                      "settlements",
                      "credits",
                      "advances",
                      "fulfillments",
                      "foreign-settlement",
                    ].includes(kind)
                  ? String(r?.kind || "").startsWith("AP") ||
                    r?.kind === "PURCHASE"
                    ? "PURCHASES"
                    : "SALES"
                  : [
                        "value-adjustment",
                        "stockTags",
                        "stockCounts",
                        "items",
                        "units",
                        "warehouses",
                        "stocks",
                        "stockMoves",
                        "adjustment",
                        "transfer",
                      ].includes(kind)
                    ? "INVENTORY"
                    : [
                          "accounts",
                          "subaccounts",
                          "periods",
                          "journals",
                          "journal",
                        ].includes(kind)
                      ? "ACCOUNTING"
                      : [
                            "cheques",
                            "bank-import",
                            "bank-recon",
                            "bank-auto-match",
                            "bankAccounts",
                            "bank",
                            "bankLines",
                            "bankReconciliations",
                          ].includes(kind)
                        ? "BANKING"
                        : ["assets", "assetCategories"].includes(kind)
                          ? "ASSETS"
                          : [
                                "companies",
                                "master-import",
                                "imports",
                                "branches",
                                "costCenters",
                                "users",
                                "approvals",
                                "approvalPolicies",
                                "audit",
                              ].includes(kind)
                            ? "CONTROLS"
                            : [
                                  "pos",
                                  "posSessions",
                                  "posSales",
                                  "posReturns",
                                ].includes(kind)
                              ? "POS"
                              : ["reports", "report-catalog"].includes(kind)
                                ? "REPORTS"
                                : "FINANCE");
  function rowActions(kind: string, r: Row) {
    const write = can(moduleFor(kind, r), "canWrite"),
      b = (name: string) => (
        <button
          key={name}
          className="btn secondary"
          disabled={busy}
          onClick={() => action(kind, r, name)}
        >
          {label(name)}
        </button>
      );
    return (
      <>
        {write &&
          ["credits", "advances"].includes(kind) &&
          r.availableMinor > 0 && (
            <>
              {b("apply")}
              {b("refund")}
            </>
          )}
        {write && kind === "repairReservations" && r.status === "ACTIVE" && (
          <>
            {b("issue")}
            {b("release")}
          </>
        )}
        {write &&
          kind === "procurementAwards" &&
          r.status === "PENDING" &&
          can("PURCHASES", "canApprove") &&
          b("approve")}
        {write &&
          kind === "repairs" &&
          ["APPROVED", "IN_PROGRESS"].includes(r.status) &&
          b("return-part")}
        {write && kind === "warrantyClaims" && r.status === "OPEN" && (
          <>
            {b("accept")}
            {b("reject")}
          </>
        )}
        {write &&
          kind === "warrantyClaims" &&
          ["OPEN", "ACCEPTED"].includes(r.status) &&
          b("resolve")}
        {write &&
          kind === "paymentPlans" &&
          r.status === "DRAFT" &&
          can("PURCHASES", "canApprove") &&
          b("approve")}
        {write &&
          kind === "paymentPlans" &&
          r.status === "APPROVED" &&
          b("pay")}
        {write &&
          kind === "stockCounts" &&
          r.status === "DRAFT" &&
          can("INVENTORY", "canApprove") &&
          b("post")}
        {write &&
          kind === "requisitions" &&
          r.status === "DRAFT" &&
          can("PURCHASES", "canApprove") &&
          b("approve")}
        {write &&
          kind === "requisitions" &&
          r.status === "APPROVED" &&
          b("order")}
        {write && kind === "posSessions" && r.status === "OPEN" && b("close")}
        {write && kind === "assets" && r.status === "ACTIVE" && (
          <>
            {b("dispose")}
            {b("transfer")}
          </>
        )}
        {write && kind === "cheques" && r.status === "ISSUED" && (
          <>
            {b("clear")}
            {b("cancel")}
          </>
        )}
        {write && kind === "cheques" && r.status === "CLEARED" && b("bounce")}
        {write &&
          kind === "expenses" &&
          r.entityType === "BANK" &&
          r.status === "POSTED" &&
          b("reverse")}
        {write &&
          kind === "journals" &&
          r.sourceType === "MANUAL_JOURNAL" &&
          !r.reversalJournalId &&
          b("reverse")}
        {write &&
          kind === "bankLines" &&
          r.status === "MATCHED" &&
          b("unmatch")}
        {write && kind === "rfqs" && r.status === "DRAFT" && b("issue")}
        {write && kind === "rfqs" && r.status === "ISSUED" && b("select")}
        {write && kind === "recurring" && r.status === "ACTIVE" && b("run")}
        {write &&
          kind === "deferrals" &&
          r.status === "ACTIVE" &&
          b("recognize")}
        {write &&
          ["repairs", "repairReservations", "warrantyClaims"].includes(kind) &&
          (
            {
              RECEIVED: ["diagnose"],
              DIAGNOSED: ["quote"],
              QUOTED: ["quote", "accept"],
              APPROVED: ["parts", "labor", "quality-check"],
              IN_PROGRESS: ["parts", "labor", "quality-check"],
              QUALITY_PASSED: ["invoice"],
              INVOICED: ["handover"],
            }[r.status] || []
          ).map(b)}
        {kind === "settlements" &&
          r.advanceId &&
          data.advances?.find(
            (a: Row) =>
              a.id === r.advanceId &&
              a.status === "POSTED" &&
              a.availableMinor > 0,
          ) && (
            <button
              className="btn secondary"
              onClick={() =>
                setPanel({
                  kind: "action:advances/apply",
                  record: data.advances.find((a: Row) => a.id === r.advanceId),
                })
              }
            >
              Apply unapplied balance
            </button>
          )}
        {(user.role === "ADMIN" ||
          user.permissions?.some(
            (p: Row) =>
              p.companyId === company?.id &&
              p.moduleCode === (kind === "customers" ? "SALES" : "PURCHASES") &&
              p.canWrite &&
              p.canDelete,
          )) &&
          ["customers", "suppliers"].includes(kind) && (
            <button
              className="btn danger"
              onClick={async () => {
                const reason = window.prompt(
                  "Delete unused record only. Enter the deletion reason:",
                );
                if (reason)
                  try {
                    await perform(`/actions/${kind}/${r.id}/delete`, {
                      version: r.version,
                      reason,
                    });
                  } catch {}
              }}
            >
              Delete
            </button>
          )}
        <button
          className="btn secondary"
          onClick={async () => {
            if (r.partyId) {
              const partyKind = String(r.kind).startsWith("AP")
                ? "suppliers"
                : "customers";
              if (!data[partyKind]?.some((p: Row) => p.id === r.partyId)) {
                try {
                  const party = await api(
                    `/data/${partyKind}/${r.partyId}?companyId=${company!.id}`,
                  );
                  setData((prev) => ({
                    ...prev,
                    [partyKind]: [...(prev[partyKind] || []), party],
                  }));
                } catch (e: any) {
                  setError(e.message);
                  return;
                }
              }
            }
            setDetail(r);
          }}
        >
          View
        </button>
        {write &&
          schemas[kind] &&
          [
            "companies",
            "units",
            "subaccounts",
            "memos",
            "branches",
            "costCenters",
            "budgets",
            "activities",
            "supplierPrices",
            "accounts",
            "customers",
            "suppliers",
            "items",
            "warehouses",
            "taxRates",
            "bankAccounts",
            "assetCategories",
            "approvalPolicies",
            "documents",
            "orders",
            "users",
          ].includes(kind) &&
          (!r.status || r.status === "DRAFT") &&
          kind !== "periods" && (
            <button
              className="btn secondary"
              onClick={() => setPanel({ kind, record: r })}
            >
              Edit
            </button>
          )}
        {write &&
          ["documents", "memos"].includes(kind) &&
          r.status === "DRAFT" && (
            <>
              {b("post")}
              {b("void")}
              <button
                className="btn secondary"
                onClick={() => requestApproval(kind, r)}
              >
                Request approval
              </button>
            </>
          )}
        {write &&
          ["documents", "settlements"].includes(kind) &&
          r.status === "POSTED" &&
          b("reverse")}
        {write && kind === "orders" && r.status === "DRAFT" && (
          <>
            {b("confirm")}
            <button
              className="btn secondary"
              onClick={() => requestApproval(kind, r)}
            >
              Request approval
            </button>
          </>
        )}
        {write && kind === "orders" && r.status === "CONFIRMED" && b("convert")}
        {write && kind === "expenses" && r.status === "DRAFT" && (
          <>
            {b("post")}
            {b("void")}
            <button
              className="btn secondary"
              onClick={() => requestApproval(kind, r)}
            >
              Request approval
            </button>
          </>
        )}
        {can("CONTROLS", "canApprove") &&
          kind === "approvals" &&
          r.status === "PENDING" &&
          b("decide")}
        {write &&
          kind === "periods" &&
          b(r.status === "OPEN" ? "close" : "reopen")}
        {write &&
          kind === "assets" &&
          r.status !== "DISPOSED" &&
          b(r.status === "DRAFT" ? "capitalize" : "depreciate")}
        {write && kind === "bankLines" && r.status === "UNMATCHED" && (
          <>
            {b("candidates")}
            {b("match")}
          </>
        )}
        {write &&
          kind === "bankReconciliations" &&
          r.status === "COMPLETED" &&
          user.role === "ADMIN" &&
          b("reopen")}
        {write && kind === "bankReconciliations" && r.status === "DRAFT" && (
          <>
            {b("complete")}
            <button
              className="btn secondary"
              onClick={() => requestApproval(kind, r)}
            >
              Request approval
            </button>
          </>
        )}
      </>
    );
  }
  if (booting) return <p className="loading">Restoring session…</p>;
  if (!user)
    return (
      <div className="login-shell">
        <form className="card login-card" onSubmit={login}>
          <div className="brand-mark">K</div>
          <h1>KRUXUS</h1>
          <p>Sign in to your business workspace</p>
          <label>
            Email
            <input name="email" type="email" required autoComplete="username" />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="btn" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <small>Business workspace</small>
        </form>
      </div>
    );
  return (
    <div className="app-shell">
      <aside className={"sidebar " + (menu ? "open" : "")}>
        <div className="brand">
          <span className="brand-mark">K</span>
          <div>
            KRUXUS<small>BUSINESS WORKSPACE</small>
          </div>
        </div>
        <WorkspaceNav
          view={route}
          scope={`kruxus:${user.id}:${company?.id}`}
          allowed={(id) =>
            ["dashboard", "search"].includes(id) ||
            can(businessRoutes[id]?.module || moduleFor(id)) ||
            ([
              "documents",
              "orders",
              "settlements",
              "credits",
              "advances",
              "fulfillments",
              "foreign-settlement",
            ].includes(id) &&
              can("PURCHASES"))
          }
        />
        <div className="sidebar-foot">KRUXUS 1.6.0</div>
      </aside>
      <main>
        <header className="topbar">
          <button
            className="btn secondary mobile-toggle"
            onClick={() => setMenu(!menu)}
          >
            ☰
          </button>
          <select
            aria-label="Company"
            value={company?.id || ""}
            onChange={(e) => {
              setCompanyId(Number(e.target.value));
              setSearchRows([]);
              setSearchTotal(0);
            }}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.baseCurrency})
              </option>
            ))}
          </select>
          <form
            className="global-search"
            role="search"
            onSubmit={(e) => runSearch(e, false, true)}
          >
            <input
              type="search"
              aria-label="Search all records"
              maxLength={100}
              placeholder="Search all records…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              className="btn secondary top-search-button"
              title="Search all records"
              aria-label={searchBusy ? "Searching…" : "Search"}
              disabled={searchBusy}
            >
              <UiIcon name="search" />
            </button>
          </form>
          <BusinessClock />
          <details className="header-help">
            <summary aria-label="Help" title="Help">
              <UiIcon name="help" />
            </summary>
            <div>
              <strong>KRUXUS workspace help</strong>
              <p>
                Select a workspace on the left to open its screens. Star screens
                for Favorites. Search the header for records across your
                company.
              </p>
              <p>Use the search box above; results open in the main area.</p>
            </div>
          </details>
          <div className="header-user">
            <UiIcon name="user" />
            <span>
              {user.fullName}
              <small>
                {user.role === "ADMIN" ? "Administrator" : "Business user"}
              </small>
            </span>
          </div>
          <button
            className="btn secondary"
            onClick={async () => {
              try {
                await api("/auth/logout", {});
              } catch {}
              localStorage.removeItem("kruxus_mern_token");
              setUser(null);
              setData({});
            }}
          >
            Log out
          </button>
        </header>
        <div className="content">
          <div className="page-header">
            <div>
              <p className="eyebrow">{company?.name}</p>
              <h1>{routeMeta?.title || title(view)}</h1>
            </div>
            <div className="record-actions">
              <button
                className="btn secondary screen-tool"
                title="Refresh"
                aria-label="Refresh"
                disabled={busy}
                onClick={load}
              >
                <UiIcon name="refresh" />
                <span>Refresh</span>
              </button>
              {schemas[view] &&
                (can(routeMeta?.module || moduleFor(view), "canWrite") ||
                  (view === "users" && user.role === "ADMIN") ||
                  (["documents", "orders", "settlements"].includes(view) &&
                    can("PURCHASES", "canWrite"))) && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      setDetail(null);
                      setPanel({
                        kind: view,
                        record: routeMeta?.defaults
                          ? { ...routeMeta.defaults }
                          : undefined,
                      });
                    }}
                  >
                    <UiIcon name="plus" />
                    <span>+ Create {routeMeta?.title || title(view)}</span>
                  </button>
                )}
            </div>
          </div>
          {busy && <p role="status">Processing…</p>}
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
          {view === "bank-recon" ? (
            <BankReconciliation
              key={company?.id}
              company={company!}
              data={data}
              canWrite={can("BANKING", "canWrite")}
              canSupervise={can("BANKING", "canApprove")}
              canApprove={
                user.role === "ADMIN" ||
                !!user.permissions?.some(
                  (p: Row) =>
                    p.companyId === company?.id &&
                    p.moduleCode === "BANKING" &&
                    p.canApprove &&
                    p.bankRole === "FINANCE_MANAGER",
                )
              }
            />
          ) : panel ? (
            <Form
              key={`${panel.kind}-${panel.record?.id || "new"}-${company?.id}`}
              kind={panel.kind}
              data={{ ...data, _companyId: company!.id }}
              initial={panel.record}
              onSave={save}
              onCancel={() => setPanel(null)}
              currency={company?.baseCurrency || "LKR"}
              displayTitle={routeMeta?.title}
            />
          ) : detail ? (
            <div className="card">
              <button className="btn secondary" onClick={() => setDetail(null)}>
                Back to list
              </button>
              {detail.lines &&
                [
                  "AR_INVOICE",
                  "AP_BILL",
                  "AR_CREDIT_MEMO",
                  "AR_DEBIT_MEMO",
                  "AP_CREDIT_MEMO",
                  "AP_DEBIT_MEMO",
                ].includes(detail.kind) && (
                  <DocumentPrint
                    record={detail}
                    company={company!}
                    data={data}
                  />
                )}
              {["AR_RECEIPT", "AP_PAYMENT"].includes(detail.kind) && (
                <PaymentPrint record={detail} company={company!} data={data} />
              )}
              <h2>Record #{detail.id}</h2>
              <dl className="detail-grid">
                {Object.entries(detail)
                  .filter(
                    ([k]) =>
                      ![
                        "lines",
                        "allocations",
                        "layers",
                        "permissions",
                      ].includes(k),
                  )
                  .map(([k, v]) => (
                    <React.Fragment key={k}>
                      <dt>{label(k)}</dt>
                      <dd>
                        {k.endsWith("Minor")
                          ? money(v, company?.baseCurrency)
                          : asText(v)}
                      </dd>
                    </React.Fragment>
                  ))}
              </dl>
              {detail.rows && (
                <Table
                  rows={detail.rows}
                  name="Preview records"
                  company={company!}
                />
              )}
              {detail.lines && (
                <Table
                  rows={detail.lines}
                  name="Document lines"
                  company={company!}
                />
              )}{" "}
              {detail.allocations && (
                <Table
                  rows={detail.allocations}
                  name="Allocations"
                  company={company!}
                />
              )}
            </div>
          ) : (
            <>
              {view === "dashboard" ? (
                <>
                  <div className="stats-grid">
                    {[
                      [
                        "AR outstanding",
                        (data.documents || [])
                          .filter(
                            (d: Row) =>
                              d.kind === "AR_INVOICE" && d.status === "POSTED",
                          )
                          .reduce(
                            (n: number, d: Row) => n + d.outstandingMinor,
                            0,
                          ),
                      ],
                      [
                        "AP outstanding",
                        (data.documents || [])
                          .filter(
                            (d: Row) =>
                              d.kind === "AP_BILL" && d.status === "POSTED",
                          )
                          .reduce(
                            (n: number, d: Row) => n + d.outstandingMinor,
                            0,
                          ),
                      ],
                      [
                        "Stock value",
                        (data.stocks || []).reduce(
                          (n: number, s: Row) => n + s.valueMinor,
                          0,
                        ),
                      ],
                    ].map(([name, value]) => (
                      <div className="card stat" key={name as string}>
                        <small>{name}</small>
                        <strong>{money(value, company?.baseCurrency)}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="card">
                    <h2>Start with your company setup</h2>
                    <p>
                      Create fiscal periods → review accounts → add tax rates,
                      customers, suppliers and items → enter opening stock/cash
                      → practise a purchase, sale and settlement.
                    </p>
                    <p>
                      Posting is separate from saving. Use independent users for
                      approval policies. Review the trial balance and AR/AP
                      reconciliation after posting.
                    </p>
                    <div className="record-actions">
                      <button
                        className="btn"
                        onClick={() => navigate("periods")}
                      >
                        Set up periods
                      </button>
                      <button
                        className="btn secondary"
                        onClick={() => navigate("reports")}
                      >
                        Review reports
                      </button>
                    </div>
                  </div>
                </>
              ) : ["customers", "suppliers"].includes(view) ? (
                <MasterDirectory
                  key={`${company!.id}:${view}`}
                  kind={view}
                  company={company!}
                  revision={revision}
                  actions={(r) => rowActions(view, r)}
                />
              ) : view === "report-catalog" ? (
                <ReportCenter
                  key={route}
                  company={company!}
                  side={routeMeta?.side}
                  reportGroup={routeMeta?.reportGroup}
                />
              ) : view === "reports" ? (
                <>
                  <div className="card record-toolbar">
                    <label>
                      From (optional)
                      <input
                        aria-label="Report from date"
                        type="date"
                        value={fromDate}
                        onChange={(e) => setFromDate(e.target.value)}
                      />
                    </label>
                    <select
                      aria-label="Report"
                      value={reportKind}
                      onChange={(e) => {
                        setReportKind(e.target.value);
                        setReport(null);
                      }}
                    >
                      {[
                        "budget-actual",
                        "asset-register",
                        "depreciation",
                        "supplier-performance",
                        "pos-daily",
                        "inventory-reconciliation",
                        "changes-in-equity",
                        "payment-schedule",
                        "reorder",
                        "withholding",
                        "trial-balance",
                        "profit-loss",
                        "balance-sheet",
                        "general-ledger",
                        "cash-flow",
                        "ar-aging",
                        "ap-aging",
                        "ar-statement",
                        "ap-statement",
                        "stock-valuation",
                        "tax",
                        "reconciliation",
                      ]
                        .filter(
                          (k) =>
                            !routeMeta?.reportKind ||
                            k === routeMeta.reportKind,
                        )
                        .map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                    </select>
                    <label>
                      As of
                      <input
                        type="date"
                        aria-label="As of"
                        value={asOf}
                        onChange={(e) => {
                          setAsOf(e.target.value);
                          setReport(null);
                        }}
                      />
                    </label>
                    <button className="btn" disabled={busy} onClick={runReport}>
                      Generate report
                    </button>
                  </div>
                  {report && (
                    <>
                      <div className="card report-totals">
                        {Object.entries(report)
                          .filter(
                            ([k]) => !["rows", "statementRows"].includes(k),
                          )
                          .map(([k, v]) => (
                            <span key={k}>
                              <strong>{label(k)}: </strong>
                              {k.endsWith("Minor")
                                ? money(v, company?.baseCurrency)
                                : asText(v)}
                            </span>
                          ))}
                      </div>
                      {reportKind === "profit-loss" ? (
                        <FinancialStatement
                          report={report}
                          company={company!}
                          period={`${fromDate || "Start"} to ${asOf}`}
                        />
                      ) : (
                        <Table
                          rows={report.rows}
                          name={reportKind}
                          company={company!}
                        />
                      )}
                    </>
                  )}
                </>
              ) : view === "search" ? (
                <>
                  <div className="search-intro">
                    <p>
                      Find records by number, name, reference, email, phone,
                      barcode or related customer, supplier and item.
                    </p>
                  </div>
                  {searchError && (
                    <p className="error" role="alert">
                      {searchError}
                    </p>
                  )}
                  {searchBusy && (
                    <p role="status">Searching authorized records…</p>
                  )}

                  <div className="search-screen-links">
                    {screenLinks()
                      .filter(
                        ([id, name]) =>
                          search.trim() &&
                          `${name} ${id}`
                            .toLowerCase()
                            .includes(search.trim().toLowerCase()) &&
                          (["dashboard", "search"].includes(id) ||
                            can(moduleFor(id)) ||
                            (["documents", "orders", "settlements"].includes(
                              id,
                            ) &&
                              can("PURCHASES"))),
                      )
                      .slice(0, 8)
                      .map(([id, name]) => (
                        <a className="btn secondary" href={"#" + id} key={id}>
                          Open {name}
                        </a>
                      ))}
                  </div>
                  {!searchBusy &&
                    submittedSearch &&
                    !searchTotal &&
                    !searchError && (
                      <p className="search-empty">
                        No records match “{submittedSearch}” in this company.
                        Try a shorter name or check the selected record type.
                      </p>
                    )}
                  <p>
                    {searchRows.length} loaded of {searchTotal} results. Load
                    additional results before exporting all.
                  </p>
                  <Table
                    rows={searchRows}
                    name="Search results"
                    columns={[
                      { key: "kind", label: "Record type", type: "text" },
                      { key: "reference", label: "Reference", type: "text" },
                      {
                        key: "description",
                        label: "Description",
                        type: "text",
                      },
                      {
                        key: "related",
                        label: "Related records",
                        type: "text",
                      },
                      { key: "status", label: "Status", type: "text" },
                      { key: "date", label: "Date", type: "date" },
                    ]}
                    company={company!}
                    actions={(r) => (
                      <button
                        className="btn secondary"
                        onClick={() => {
                          setDetail(r.record);
                        }}
                      >
                        Open record
                      </button>
                    )}
                  />
                  {searchRows.length < searchTotal && (
                    <button
                      className="btn"
                      disabled={searchBusy}
                      onClick={() => runSearch(undefined, true)}
                    >
                      Load more
                    </button>
                  )}
                </>
              ) : (
                <>
                  {["adjustment", "transfer", "pos"].includes(view) && (
                    <div className="card">
                      <p>
                        {view === "pos"
                          ? "Cash checkout creates and posts an invoice and its allocated receipt together. Choose the cash or card-clearing GL account."
                          : view === "transfer"
                            ? "Transfers preserve total stock value and do not create a profit or loss."
                            : "Enter opening stock once. Issues use stored FIFO/WAC costs; receipts require their actual total cost."}
                      </p>
                    </div>
                  )}
                  {view !== "transfer" && (
                    <Table
                      key={`${view}-${company?.id}`}
                      rows={rows}
                      name={routeMeta?.title || title(view)}
                      company={company!}
                      actions={(r) =>
                        rowActions(view === "pos" ? "documents" : resource, r)
                      }
                    />
                  )}
                </>
              )}
            </>
          )}
          <footer className="app-footer">
            KRUXUS · Posted financial records use controlled corrections.
          </footer>
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
