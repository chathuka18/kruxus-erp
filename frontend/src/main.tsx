import {BankReconciliation} from './BankReconciliation';
import {UiIcon,BusinessClock} from './UiIcon';
import React, { useEffect, useMemo, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { api, Row, money, label, day, minor, excel, pdf } from "./client";
import { schemas, modules, title, Field, actionSchemas } from "./config";
import "./styles.css";
import {WorkspaceNav,screenLinks} from './WorkspaceNav';
import {DataGrid} from "./Grid";
import { DocumentPrint,PaymentPrint } from "./DocumentPrint";
import { ReportCenter } from "./reports/ReportCenter";
import { views } from "./config";
import { SettlementForm, ApplyForm, BillFromGrnForm, BatchForm, BatchComplete, DispatchForm, DeliveryNote, ControlSettings, MonthEnd } from "./ErpForms";
import { Statements } from "./Statements";
import { ManagementDashboard, StockDashboard } from "./Dashboards";
import { ErpReports } from "./ErpReports";
import { SegmentHub } from "./SegmentHub";
import { GlRegister } from "./Ledger";
import { SearchBox } from "./SearchBox";
import { workspaces } from "./WorkspaceNav";
import { printCheque } from "./Cheque";
import { BinStock } from "./Bins";
import { AccountMapping, CompanyBranding, applyBrand } from "./Setup";
import { AutoRec } from "./AutoRec";
import { readable } from "./names";
import { LinkContext, Lots, MultiPick, Sel } from "./Lookup";
import { ask, AskHost, confirmAsk } from "./ask";
import { FiscalCalendar, PeriodMonth, PeriodRange } from "./Fiscal";
import { setFiscalCompany } from "./fiscal";
import { AuditFile, AuditTrail } from "./Audit";
import { VatReturns, PartyStatement, ChequeRegister } from "./Statutory";
import { UsersAndRoles, CompanyPeople } from "./Users";
import { TenantConsole, Features, ApprovalMaps, MyApprovals, ApprovalPanel, approvalEntity, NotificationBell, Automation, Checklist, Cockpit } from "./Platform";
import { DataImport, DepreciationRun, ConvertPurchases, FaReports, WriteOff, Ageing, BalanceByGl, RunRecognition } from "./Structure";
import { JobForm, BudgetForm, IouForm, TimesheetForm, IssueForm, AllocationForm, JobScreen, IouScreen, ProjectRecord, ProjectDashboard, ProjectReports } from "./Projects";
import { columnsFor, enrich } from "./viewColumns";
import { RecordView, AvailabilityLink, isPosted } from "./RecordView";
import { SoInvoiceForm, BomForm, Sequences, BankRec } from "./ErpForms";
const code = (data: Row, key: string) =>
  data.accounts?.find((a: Row) => a.code === key)?.id || "";
const asText = (value: any) =>
  value == null
    ? ""
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
// Forms where an account must come from a class, entry type or reason code, never a guessed default.
const NO_GL_DEFAULTS = new Set(["cashTransactions", "fundTransfers", "assets", "assetCategories", "entryTypes", "reasonCodes", "itemClasses", "customerClasses", "vendorClasses", "deferralCodes", "deferrals", "action:assets/dispose"]);
const CAPTIONS: Record<string, string> = { "assets/capitalize": "Place in service", "assets/depreciate": "Depreciate", "assets/dispose": "Dispose", "assets/transfer": "Transfer", "assets/split": "Split", "cashTransactions/release": "Release", "cashTransactions/void": "Void" };
function Table(props:Parameters<typeof DataGrid>[0]){return <DataGrid key={`${props.company.id}:${location.hash}:${props.name}`} {...props}/>;}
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
const optionText = (v: string) =>
  !v ? "—" : !v.includes("_") && v.length <= 4 ? v : v.split("_").map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join(" ");
// 2.3: record types whose new-record form takes attachments straight away.
const ATTACHABLE = new Set(["documents", "orders", "credits", "settlements", "advances", "expenses", "cashTransactions", "requisitions", "fulfillments", "journals", "assets", "jobs", "customers", "suppliers", "items", "stockAdjustments"]);
// masters that can be added from the field that needs them
const QUICK = new Set(["customers", "suppliers", "items", "accounts", "warehouses", "bins", "taxRates", "branches", "costCenters", "customerClasses", "vendorClasses", "itemClasses", "paymentMethods", "entryTypes", "reasonCodes", "assetCategories", "deferralCodes", "unitsOfMeasure", "currencies", "bankAccounts", "resources", "jobCostCategories"]);
function Form({
  kind,
  data,
  initial,
  onSave,
  onCancel,
  currency,
  defaults: viewDefaults,
  manualNumber,
  companies,
}: {
  companies?: Row[];
  kind: string;
  data: Row;
  initial?: Row;
  onSave: (b: Row) => Promise<void>;
  onCancel: () => void;
  currency: string;
  defaults?: Row;
  manualNumber?: boolean;
}) {
  const fields = (schemas[kind] || []).filter((f) => !(kind === "companies" && initial && ["fiscalYearStart", "setupMode"].includes(f.key)) && !f.feature || !!data.controlSettings?.[0]?.[f.feature]);
  const [values, setValues] = useState<Row>(() => {
    const v: Row = {
      date: day(),
      dueDate: day(),
      isActive: true,
      itemType: "STOCK",
      costingMethod: "WAC",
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
      fiscalYearStart: "4",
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
      currencyCode: currency,
      unitOfMeasure: "KG",
      purchaseUom: "",
      packWeightUom: "G",
      effectiveFrom: day(),
      paymentMethod: "",
      ...viewDefaults,
      ...initial,
    };
    const defaults: Row = {
      controlAccountId: code(data, kind === "suppliers" ? "2000" : "1100"),
      inventoryAccountId: kind === "items" ? "" : code(data, "1200"),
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
      else if (f.type === "percent") v[f.key] = v[f.key] == null || v[f.key] === "" ? "" : String(Number(v[f.key]) / 100);
      else if (f.type === "multi") v[f.key] = initial?.[f.key] || [];
      else if (v[f.key] == null) v[f.key] = (NO_GL_DEFAULTS.has(kind) || (["customers", "suppliers"].includes(kind) && f.key === "controlAccountId") ? "" : defaults[f.key]) || "";
    }
    if (initial?.tags)
      v.tags = initial.tags
        .map((t: Row) => [t.tag, t.quantity, t.expiryDate || ""].join(","))
        .join("\n");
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
    [people, setPeople] = useState<Row[]>([]),
    [files, setFiles] = useState<File[]>([]),
    [permissions, setPermissions] = useState<Row[]>(
      () => initial?.permissions || [],
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [sourceQuantities, setSourceQuantities] = useState<Row>({});
  const [sourceAmounts, setSourceAmounts] = useState<Row>({});
  const [tenders, setTenders] = useState<Row[]>([
    { cashAccountId: code(data, "1000"), amount: "" },
  ]);
  const isTrade = [
      "posSales",
      "stockCounts",
      "requisitions",
      "documents",
      "orders",
      "pos",
      "rfqs",
      "supplierQuotes",
      "ar-invoices",
      "ap-bills",
      "ar-cash-sales",
      "purchase-orders",
      "sales-orders",
    ].includes(kind),
    ar =
      !["rfqs", "supplierQuotes"].includes(kind) &&
      !String(values.kind).startsWith("AP") &&
      values.kind !== "PURCHASE";
  const chequeOut=values.paymentMethod==='CHEQUE'&&(String(values.kind).startsWith('AP')||values.direction==='DISBURSEMENT'||values.mode==='WITHDRAWAL');
  const [sourceTags, setSourceTags] = useState<Row>({});
  function lookup(f: Field) {
    return f.key === "partyId" ? (ar ? "customers" : "suppliers") : f.lookup;
  }
  const settings = data.controlSettings?.[0] || {};
  function optionList(f: Field) {
    return f.options || (f.optionsFrom ? ["", ...(settings[f.optionsFrom] || [])] : undefined);
  }
  function partyDefaults(partyId: any) {
    const p = (data[ar ? "customers" : "suppliers"] || []).find((x: Row) => x.id === Number(partyId));
    if (!p) return {};
    const out: Row = {};
    if (values.date && schemas[kind]?.some((x) => x.key === "dueDate"))
      out.dueDate = new Date(Date.parse(values.date) + (p.termsDays || 0) * 86400000).toISOString().slice(0, 10);
    if (p.currencyCode) out.currencyCode = p.currencyCode;
    return out;
  }
  function linePrice(item: Row) {
    if (!item) return "";
    if (!ar) return String((item.purchasePriceMinor || 0) / 100);
    const party = data.customers?.find((x: Row) => x.id === Number(values.partyId));
    const when = values.date || day();
    const price = (data.priceLists || [])
      .filter((p: Row) => p.status === "APPROVED" && p.itemId === item.id && p.priceCategory === party?.priceCategory && p.effectiveFrom <= when)
      .sort((a: Row, b: Row) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
    return String(((price?.unitPriceMinor ?? item.salesPriceMinor) || 0) / 100);
  }
  function choices(f: Field) {
    let records = data[lookup(f) || ""] || [];
    if (f.key === "originalDocumentId")
      records = records.filter((r: Row) => r.status === "POSTED" && r.partyId === Number(values.partyId) && r.kind === values.kind);
    if (f.key === "parentId") records = records.filter((r: Row) => r.id !== initial?.id && (!values.accountType || r.accountType === values.accountType));
    if (f.key === "documentId" && ["ar-credits", "ap-debits"].includes(kind))
      records = records.filter((r: Row) => r.status === "POSTED" && r.kind === (kind === "ar-credits" ? "AR_INVOICE" : "AP_BILL"));
    if (f.key === "orderId" && kind === "ap-bills") records = records.filter((r: Row) => r.kind === "PURCHASE" && r.partyId === Number(values.partyId) && ["CONFIRMED", "PARTIAL", "FULFILLED"].includes(r.status));
    if (f.key === "orderId" && kind === "grn") records = records.filter((r: Row) => r.kind === "PURCHASE" && ["CONFIRMED", "PARTIAL"].includes(r.status));
    if (f.lookup && records.length && "isActive" in records[0] && !initial) records = records.filter((r: Row) => r.isActive !== false);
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
        ...(viewDefaults || {}),
        ...(manualNumber && values.number ? { number: String(values.number).trim() } : {}),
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
        else if (f.valueKey) v = v === "" ? null : String(v);
        else if (f.type === "multi") { if (f.required && !v.length) throw Error(`${f.title || label(f.key)}: choose at least one`); }
        else if (f.lookup || f.key === "partyId")
          v = v === "" ? null : Number(v);
        else if (f.type === "number") v = v === "" ? 0 : Number(v);
        else if (f.type === "percent") v = v === "" ? 0 : Math.round(Number(v) * 100);
        b[f.key] = v;
      }
      if (
        [
          "adjustment",
          "transfer",
          "bin-move",
          "stockAdjustments",
          "repairReservations",
          "action:repairs/return-part",
          "action:repairs/parts",
        ].includes(kind)
      )
        b.tags = allocationTags(values.tags);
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
        }));
      if (["journal", "recurring"].includes(kind))
        b.lines = lines.map((l) => ({
          accountId: Number(l.accountId),
          description: l.description,
          debitMinor: minor(l.debit),
          creditMinor: minor(l.credit),
          costCenterId: l.costCenterId ? Number(l.costCenterId) : null,
          branchId: l.branchId ? Number(l.branchId) : null,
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
      if (["credits", "fulfillments", "posReturns", "ar-credits", "ap-debits", "grn"].includes(kind))
        b.lines = Object.entries(sourceQuantities)
          .filter(([index, q]) => Number(q) > 0 || Number(sourceAmounts[index]) > 0)
          .map(([index, q]) => ({
            lineIndex: Number(index),
            quantity: String(Number(q) || 0),
            ...(Number(sourceAmounts[index]) > 0 && !Number(q) ? { amountMinor: minor(sourceAmounts[index]) } : {}),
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
      if (kind === "companies" && !initial) b.people = people;
      if (files.length) {
        if (files.some((f) => f.size > 8 * 1024 * 1024)) throw Error("Each attachment must be 8 MB or smaller");
        b.__files = files;
      }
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
        d.outstandingMinor > 0,
    ) || [];
  return (
    <form className="card editor" onSubmit={submit}>
      <div className="page-header form-header">
        <h2>
          {kind.startsWith("action:")
            ? `${label(kind.split("/")[1])} · ${title(kind.slice(7).split("/")[0])}`
            : `${initial ? "Edit" : "New"} ${title(kind).replace(/s \((AR|AP)\)$/, " ($1)").replace(/ies$/, "y").replace(/ches$/, "ch").replace(/ies$/, "y").replace(/s$/, "")}`}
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
      <fieldset disabled={busy}>
        <div className="editor-grid">
          {fields.some((f) => f.key === "from") && fields.some((f) => f.key === "to") && <PeriodRange company={data.__company} from={values.from || ""} to={values.to || ""} onChange={(from, to) => setValues({ ...values, from, to })} />}
          {manualNumber && (
            <label><span>Document number</span><input aria-label="Document number" required value={values.number || ""} onChange={(e) => setValues({ ...values, number: e.target.value })} /></label>
          )}
          {fields.filter(f=>!(f.key==='bankRef'&&chequeOut)).map((f) => (
            React.createElement(f.type === "multi" || f.key === "tags" ? "div" : "label", { key: f.key, className: f.type === "multi" || f.key === "tags" ? "field-block" : undefined }, <>
              <span>{f.title || label(f.key)}</span>
              {f.type === "multi" ? (
                <MultiPick kind={lookup(f)} label={f.title || label(f.key)} value={values[f.key] || []} options={choices(f).map((r: Row) => ({ value: r.id, label: `${r.code || ""} ${r.name || ""}`.trim() }))} onChange={(v) => setValues({ ...values, [f.key]: v })} />
              ) : f.type === "period" ? (
                <PeriodMonth bare required={f.required} company={data.__company} label={f.title || label(f.key)} value={values[f.key] || ""} onChange={(v) => setValues({ ...values, [f.key]: v, ...(v && fields.some((x) => x.key === "date") ? { date: new Date(Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)), 0)).toISOString().slice(0, 10) } : {}) })} />
              ) : f.type === "textarea" && f.key === "tags" ? (
                <Lots label={f.title || "Lots and serials"} value={values.tags || ""} known={(data.stockTags || []).filter((t: Row) => t.itemId === Number(values.itemId) && t.quantity4 > 0 && (!(values.fromWarehouseId || values.warehouseId) || t.warehouseId === Number(values.fromWarehouseId || values.warehouseId)))} onChange={(v) => setValues({ ...values, tags: v })} />
              ) : f.type === "select" ? (
                <Sel
                  kind={optionList(f) ? undefined : lookup(f)}
                  aria-label={f.title || label(f.key)}
                  required={f.required && !(f.key === "warehouseId" && isTrade && !lines.some((l) => data.items?.find((x: Row) => x.id === Number(l.itemId))?.itemType === "STOCK"))}
                  value={values[f.key] ?? ""}
                  disabled={
                    !!initial &&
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
                      ...(f.key === "partyId" ? partyDefaults(e.target.value) : {}),
                    });
                    if (f.key === "kind") setAllocations({});
                    if (["documentId", "orderId"].includes(f.key)) {
                      setSourceQuantities({});
                      setSourceTags({});
                    }
                  }}
                >
                  {!optionList(f)?.includes("") && <option value="">Choose…</option>}
                  {optionList(f)?.map((v) => (
                    <option key={v} value={v}>{f.labels?.[v] || optionText(v)}</option>
                  ))}
                  {!optionList(f) && choices(f).map((r: Row) => (
                    <option key={r.id} value={f.valueKey ? r[f.valueKey] : r.id}>
                      {r.code || r.number || r.batchNumber || r.date || ""} — {r.name || r.fullName || r.description || r.memo || r.number || r.date}
                    </option>
                  ))}
                </Sel>
              ) : f.type === "textarea" ? (
                <textarea
                  aria-label={f.title||label(f.key)}
                  value={values[f.key] || ""}
                  onChange={(e) =>
                    setValues({ ...values, [f.key]: e.target.value })
                  }
                />
              ) : (
                <input
                  aria-label={f.title||label(f.key)}
                  type={["money", "percent"].includes(f.type || "") ? "number" : f.type || "text"}
                  step={f.type === "money" ? "0.01" : "any"}
                  required={f.required && !(initial && f.key === "password")}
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
            </>)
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
                    {isTrade && <th>Lot / serial allocations</th>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i}>
                      {isTrade && (
                        <td>
                          <Sel kind="items"
                            aria-label={`Item line ${i + 1}`}
                            value={l.itemId || ""}
                            onChange={(e) => {
                              const item = data.items?.find(
                                (r: Row) => r.id === Number(e.target.value),
                              );
                              updateLine(i, {
                                itemId: e.target.value,
                                description: item?.name || "",
                                price: linePrice(item),
                                accountId: item
                                  ? ar
                                    ? item.salesAccountId
                                    : item.itemType === "STOCK"
                                      ? item.inventoryAccountId
                                      : item.expenseAccountId
                                  : "",
                                taxRateId: item?.taxRateId || "",
                              });
                            }}
                          >
                            <option value="">Service GL line</option>
                            {data.items
                              ?.filter((r: Row) => r.isActive)
                              .map((r: Row) => (
                                <option key={r.id} value={r.id}>
                                  {r.code} — {r.name}
                                </option>
                              ))}
                          </Sel>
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
                          {k === "quantity" && l.itemId && <small className="uom-tag">{data.items?.find((x: Row) => x.id === Number(l.itemId))?.unitOfMeasure}</small>}
                          {k === "quantity" && l.itemId && (ar || kind === "purchase-orders") && <AvailabilityLink data={data} itemId={l.itemId} needed={Number(l.quantity) || 0} />}
                        </td>
                      ))}
                      {isTrade && (
                        <td>
                          <Sel kind="taxRates"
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
                          </Sel>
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
                        <Sel kind="accounts"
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
                        </Sel>
                      </td>
                      {["costCenterId", "branchId"].map((field) => (
                        <td key={field}>
                          <Sel kind={field === "costCenterId" ? "costCenters" : "branches"}
                            aria-label={`${field === "costCenterId" ? "Cost center" : "Branch"} line ${i + 1}`}
                            value={l[field] || ""}
                            onChange={(e) =>
                              updateLine(i, { [field]: e.target.value })
                            }
                          >
                            <option value="">None</option>
                            {data[
                              field === "costCenterId"
                                ? "costCenters"
                                : "branches"
                            ]
                              ?.filter((r: Row) => r.isActive)
                              .map((r: Row) => (
                                <option key={r.id} value={r.id}>
                                  {r.code} — {r.name}
                                </option>
                              ))}
                          </Sel>
                        </td>
                      ))}
                      {isTrade && (
                        <td>
                          {l.itemId && data.items?.find((x: Row) => x.id === Number(l.itemId))?.itemType === "STOCK" && <Lots
                            label={`Lots and serials line ${i + 1}`}
                            value={l.tagInput || ""}
                            known={ar ? (data.stockTags || []).filter((t: Row) => t.itemId === Number(l.itemId) && t.quantity4 > 0 && (!values.warehouseId || t.warehouseId === Number(values.warehouseId))) : []}
                            onChange={(v) => updateLine(i, { tagInput: v })}
                          />}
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
        {["credits", "fulfillments", "posReturns", "ar-credits", "ap-debits", "grn"].includes(kind) && (
          <>
            <h3>{["fulfillments", "grn"].includes(kind) ? "Quantities received now" : "Lines to credit: enter a quantity (return / quantity credit) or only an amount (price allowance)"}</h3>
            {(
              data[!["fulfillments", "grn"].includes(kind) ? "documents" : "orders"]?.find(
                (r: Row) =>
                  r.id ===
                  Number(
                    values[!["fulfillments", "grn"].includes(kind) ? "documentId" : "orderId"],
                  ),
              )?.lines || []
            ).map((l: Row, i: number) => (
              <label className="allocation" key={i}>
                <span>
                  {l.description} · quantity {l.quantity} {data.items?.find((x: Row) => x.id === l.itemId)?.unitOfMeasure || ""} · net {money(l.netMinor, currency)}
                  {l.stockDeferred ? ` · dispatched ${(l.dispatchedQuantity4 || 0) / 10000}` : ""}
                </span>
                {["ar-credits", "ap-debits", "credits"].includes(kind) && (
                  <input aria-label={`Credit amount ${i + 1}`} type="number" min="0" step="0.01" placeholder="Amount only" value={sourceAmounts[i] || ""} onChange={(e) => setSourceAmounts({ ...sourceAmounts, [i]: e.target.value })} />
                )}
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
                <Lots label={`Lots and serials ${i + 1}`} value={sourceTags[i] || ""} onChange={(v) => setSourceTags({ ...sourceTags, [i]: v })} />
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
                <Sel kind="accounts"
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
                </Sel>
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
            {lineRows.map((d: Row) => (
              <label className="allocation" key={d.id}>
                <span>
                  {d.number} · outstanding{" "}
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
        {kind === "companies" && !initial && <CompanyPeople companyId={data.__companyId} value={people} onChange={setPeople} />}
      </fieldset>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      
      {!initial && views[kind]?.resource && ATTACHABLE.has(views[kind].resource) && (
        <div className="attach-drop">
          <label className="attach-label">
            <span>Attachments</span>
            <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.docx,.doc,.txt" onChange={(e) => setFiles([...files, ...Array.from(e.target.files || [])])} />
          </label>
          {files.length > 0 && (
            <ul className="attach-list">
              {files.map((f, i) => (
                <li key={i}><span>{f.name}</span><small>{Math.ceil(f.size / 1024)} KB</small><button type="button" className="link" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Remove</button></li>
              ))}
            </ul>
          )}
        </div>
      )}
      <button className="btn" disabled={busy}>
        {busy
          ? "Saving…"
          : kind === "pos"
            ? "Complete cash sale"
            : initial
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
    [route, setRoute] = useState(location.hash.slice(1) || "dashboard"),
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
  const view = route.split("?")[0], routeQuery = new URLSearchParams(route.split("?")[1] || "");
  const searchRequest = useRef(0);
  const [quick, setQuick] = useState<{ kind: string; done: (r: Row | null) => void }[]>([]);
  const [refreshing, setRefreshing] = useState(false), [loadedAt, setLoadedAt] = useState(0);
  const pendingPanel = useRef<any>(null);
  const [seqModes, setSeqModes] = useState<Row>({});
  const [submittedSearch,setSubmittedSearch]=useState(""),[searchType,setSearchType]=useState(""),[searchError,setSearchError]=useState(""),[searchBusy,setSearchBusy]=useState(false);
  const company = companies.find((c) => c.id === companyId) || companies[0];
  useEffect(() => { if (view !== "company-branding") applyBrand(company?.branding); }, [company?.id, JSON.stringify(company?.branding || {}), view]);
  const can = (module: string, action = "canRead") =>
    module === "__ANY__" ||
    user?.role === "ADMIN" ||
    !!user?.permissions?.some(
      (p: Row) =>
        p.companyId === company?.id && p.moduleCode === module && p[action],
    );
  const autoRun = useRef(new Set<number>());
  async function load(background = false) {
    if (!company) return;
    background ? setRefreshing(true) : setBusy(true);
    try {
      const [r, users] = await Promise.all([
        api("/workspace?companyId=" + company.id),
        user?.role === "ADMIN" || can("CONTROLS") ? api("/users?companyId=" + company.id).catch(() => []) : Promise.resolve(undefined),
      ]);
      if (users) r.users = users.length ? users : r.users;
      setData(r);
      api("/erp/sequence-mode?companyId=" + company.id).then(setSeqModes).catch(() => {});
      setLoadedAt(Date.now());
      // schedules that fell due run as soon as anyone opens the company
      if (!background && !autoRun.current.has(company.id)) {
        autoRun.current.add(company.id);
        api("/automation/run-due", { companyId: company.id }).then((done: Row[]) => { if (done.length) { setNotice(done.map((d) => `${d.name}: ${d.message}`).join(" · ")); load(true); } }).catch(() => {});
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      background ? setRefreshing(false) : setBusy(false);
    }
  }
  useEffect(() => {
    document.documentElement.dataset.theme = "light";
    const handle = () => {
      setRoute(location.hash.slice(1) || "dashboard");
      setPanel(pendingPanel.current);
      pendingPanel.current = null;
      setDetail(null);
      setError("");
      setNotice("");
      setMenu(false);
    };
    window.addEventListener("hashchange", handle);
    const logout = () => {
      setUser(null);
      setData({});
      setNotice("");
    };
    window.addEventListener("kruxus-logout", logout);
    api("/auth/me")
      .then(async (u) => {
        setUser(u);
        const cs = await api("/companies");
        setCompanies(cs);
        if (!cs.some((c: Row) => c.id === companyId && (c.myRoleCount ?? 1) > 0)) setCompanyId((cs.find((c: Row) => (c.myRoleCount ?? 1) > 0) || cs[0])?.id);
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
    searchRequest.current++;setSearch("");setSearchType("");setSearchRows([]);setSearchTotal(0);setSubmittedSearch("");setSearchError("");setSearchBusy(false);
    if (user && company) {
      localStorage.setItem("kruxus_mern_company", String(company.id));
      (async () => {
        if (user.role === "ADMIN" && (company.schemaVersion || 15) < 25) {
          try {
            await api("/erp/upgrade", { companyId: company.id });
            setCompanies(await api("/companies"));
            setNotice("Company settings updated to the current release.");
          } catch (e: any) { setError("Upgrade: " + e.message); }
        }
        load();
      })();
    }
  }, [user?.id, company?.id]);
  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const tenant = String(f.get("tenant") || "").trim().toLowerCase();
      localStorage.setItem("kruxus_tenant", tenant);
      const r = await api("/auth/login", {
        email: f.get("email"),
        password: f.get("password"),
        tenant: tenant || undefined,
      });
      localStorage.setItem("kruxus_mern_token", r.accessToken);
      // 2.2.1: open a company where this person has roles, on the dashboard
      // (not the previous user's company and screen).
      const cs = await api("/companies");
      const last = Number(localStorage.getItem("kruxus_mern_company") || 0);
      const withRoles = cs.filter((c: Row) => (c.myRoleCount ?? 1) > 0);
      const pick = withRoles.find((c: Row) => c.id === last) || withRoles[0] || cs[0];
      if (location.hash && location.hash !== "#dashboard") history.replaceState(null, "", "#dashboard");
      setRoute("dashboard");
      setCompanies(cs);
      setCompanyId(pick?.id);
      setUser(r.user);
      if (!cs.length) setError("No company has been assigned to your user yet. Ask your administrator to open Administration › Users and add a company.");
      else if (!withRoles.length) setNotice("Your user has no role here yet, so most screens are hidden. Ask your administrator to add one under Administration › Users.");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const navigate = (v: string) => {
    location.hash = v;
    if (view === v) {
      setPanel(null);
      setDetail(null);
    }
  };
  async function perform(path: string, b: Row, method?: string) {
    setBusy(true);
    setError("");
    try {
      const r = await api(path, { ...b, companyId: company!.id }, method);
      setNotice(r?.number ? `Saved ${r.number}${r.receiptNumber ? " and receipt " + r.receiptNumber : ""}.${r.creditWarning ? " " + r.creditWarning + "." : ""}` : r?.deleted ? "Record deleted." : "Saved successfully.");
      setBusy(false);
      load(true);
      return r;
    } catch (e: any) {
      // the same reference and amount twice: a supervisor can keep both by saying why
      if (/^Duplicate Bank Reference/.test(e.message) && !b.duplicateOverrideReason && can("BANKING", "canApprove")) {
        const why = await ask({ title: "Already recorded", text: "The same reference and amount are already recorded in this account.", fields: [{ key: "reason", label: "Reason for keeping both", required: true }], ok: "Keep both" });
        if (why) return perform(path, { ...b, duplicateOverrideReason: why.reason }, method);
      }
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
      return;
    }
    const vdef = views[kind];
    if (vdef?.workflow) {
      await perform("/workflows/" + vdef.workflow, { ...(vdef.defaults || {}), ...b });
      setPanel(null);
      return;
    }
    if (vdef) {
      const real = vdef.resource;
      const files: File[] = b.__files || [];
      delete b.__files;
      const saved = await perform("/data/" + real + (panel?.record?.id ? "/" + b.id : ""), { ...(vdef.defaults || {}), ...b }, panel?.record?.id ? "PATCH" : "POST");
      for (const f of files) {
        const dataBase64 = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => bad(r.error); r.readAsDataURL(f); });
        await api("/attachments", { companyId: company!.id, entityKind: real, entityId: saved.id, fileName: f.name, mimeType: f.type || "application/octet-stream", note: "", dataBase64 });
      }
      setPanel(null);
      if (saved?.id) setDetail({ ...saved, __kind: real });
      return;
    }
    const workflow = [
      "adjustment",
      "transfer",
      "bin-move",
      "sscl-accrual",
      "journal",
      "bank",
      "pos",
      "bank-import", "bank-recon",
      "bank-auto-match",
      "value-adjustment",
      "master-import",
      "foreign-settlement",
    ].includes(kind);
    const path = ["users", "companies"].includes(kind)
      ? "/" + kind + (panel?.record ? "/" + b.id : "")
      : workflow
        ? "/workflows/" + kind
        : "/data/" + kind + (panel?.record ? "/" + b.id : "");
    const result = await perform(path, b, panel?.record ? "PATCH" : "POST");
    if (kind === "companies") {
      setCompanies(await api("/companies"));
      if (!panel?.record) setCompanyId(result.id);
    }
    if (result.preview) {
      setDetail(result);
      setNotice("Preview validated. No records were saved.");
    }
    setPanel(null);
    if (result?.id && !["companies", "users"].includes(kind) && !workflow) setDetail({ ...result, __kind: kind });
    else setDetail(null);
  }
  async function action(kind: string, r: Row, name: string) {
    if (name === "delete") {
      if (!(await confirmAsk(`Delete ${r.number || r.code || r.name || "this record"}?`, "This cannot be undone.", "Delete", true))) return;
      try { await perform(`/data/${kind}/${r.id}`, { reason: "Deleted by user" }, "DELETE"); setDetail(null); } catch {}
      return;
    }
    if (kind === "orders" && name === "invoice") { setPanel({ kind: "custom:so-invoice", record: { ...r, __manual: seqModes.AR_INVOICE === "MANUAL" } }); return; }
    if (name === "print-cheque" || name === "test-print") {
      try {
        if (name === "test-print") { printCheque(await api(`/cheques/test/${r.id}?companyId=${company!.id}`)); return; }
        const c = await api(`/cheques/data?companyId=${company!.id}&sourceType=${kind}&id=${r.id}`);
        const again = c.prints.length > 0;
        const v = await ask({ title: `${again ? "Reprint" : "Print"} cheque ${c.chequeNumber}`, text: `${c.payee}, ${c.amountFigures}${again ? `. Printed ${c.prints.length} time(s) already.` : ""}`, ok: "Print", fields: [{ key: "date", label: "Cheque date", type: "date", value: c.date, required: true }, { key: "crossed", label: "Cross A/C payee", type: "check", value: true }, ...(again ? [{ key: "reason", label: "Reason for the reprint", required: true }] : [])] });
        if (!v) return;
        const done = await perform("/cheques/print", { sourceType: kind, sourceId: r.id, chequeDate: v.date, crossed: !!v.crossed, reason: v.reason || undefined });
        printCheque(done);
      } catch (e: any) { setError(e.message); }
      return;
    }
    if (kind === "requisitions" && name === "order") {
      const v = await ask({ title: `Order from ${r.number}`, ok: "Create order", fields: [{ key: "supplierId", label: "Supplier", type: "select", kind: "suppliers", required: true, options: (data.suppliers || []).filter((x: Row) => x.isActive !== false).map((x: Row) => ({ value: x.id, label: `${x.code} — ${x.name}` })) }, { key: "date", label: "Order date", type: "date", value: day(), required: true }] });
      if (!v) return;
      try { const po = await perform(`/actions/requisitions/${r.id}/order`, { date: v.date, supplierId: Number(v.supplierId) }); if (po?.id) setDetail({ ...po, __kind: "orders" }); } catch {}
      return;
    }
    if (kind === "productionBatches" && name === "complete") { setPanel({ kind: "custom:batch-complete", record: r }); return; }
    if (kind === "productionBatches" && name === "issue") {
      const v = await ask({ title: `Issue materials for ${r.number}`, ok: "Issue", fields: [{ key: "date", label: "Issue date", type: "date", value: r.date || day(), required: true }] });
      if (v) try { await perform(`/actions/productionBatches/${r.id}/issue`, { date: v.date }); } catch {}
      return;
    }
    if (kind === "documents" && name === "post") {
      try { await perform(`/actions/documents/${r.id}/post`, {}); }
      catch (e: any) {
        if (/credit limit/i.test(e.message) && can("SALES", "canApprove") && (await confirmAsk("Over the credit limit", e.message, "Post anyway"))) {
          try { await perform(`/actions/documents/${r.id}/post`, { overrideCreditLimit: true }); setError(""); } catch {}
        }
      }
      return;
    }
    if (actionSchemas[`${kind}/${name}`]) {
      setPanel({ kind: `action:${kind}/${name}`, record: { id: r.id } });
      return;
    }
    let b: Row = {};
    const what = `${label(name)} ${r.number || r.batchNumber || r.code || r.name || ""}`.trim(), when = (l: string, v = day()) => ({ key: "date", label: l, type: "date" as const, value: v, required: true });
    const stores = (data.warehouses || []).filter((w: Row) => w.isActive !== false).map((w: Row) => ({ value: w.id, label: `${w.code} — ${w.name}` }));
    if (["reverse", "reopen"].includes(name)) {
      const v = await ask({ title: what, ok: label(name), fields: [{ key: "reason", label: "Reason", required: true }, when("Date")] });
      if (!v) return;
      b = v;
    }
    if (name === "void" || name === "short-close") {
      const v = await ask({ title: what, ok: label(name), danger: name === "void", fields: [{ key: "reason", label: "Reason", required: true }] });
      if (!v) return;
      b = v;
    }
    if (["depreciate", "run", "recognize"].includes(name)) {
      const v = await ask({ title: what, ok: label(name), fields: [when(name === "depreciate" ? "Depreciate to" : "Run date")] });
      if (!v) return;
      b.date = v.date;
    }
    if (name === "convert") {
      const v = await ask({ title: what, ok: "Convert", fields: [when("Document date"), { ...when("Due date"), key: "dueDate" }, ...(stores.length ? [{ key: "warehouseId", label: "Warehouse", type: "select" as const, kind: "warehouses", options: stores, value: String(r.warehouseId || stores[0].value) }] : [])] });
      if (!v) return;
      b = { date: v.date, dueDate: v.dueDate, warehouseId: Number(v.warehouseId) || undefined };
    }
    if (name === "decide") {
      const v = await ask({ title: "Approval", ok: "Approve", fields: [{ key: "reason", label: "Comment", required: r.mode !== "MAP" }], also: [{ label: "Reject", value: "REJECT", danger: true, needs: ["reason"] }] });
      if (!v) return;
      b = { decision: v.choice || "APPROVE", reason: v.reason };
    }
    if (kind === "rfqs" && name === "select") {
      const quotes = (data.supplierQuotes || []).filter((x: Row) => x.rfqId === r.id && x.isActive !== false && x.status === "ACTIVE");
      if (!quotes.length) return setError("No supplier has quoted for this request yet.");
      const v = await ask({ title: what, ok: "Select", fields: [{ key: "quotationId", label: "Quotation", type: "select", required: true, options: quotes.map((x: Row) => ({ value: x.id, label: `${(data.suppliers || []).find((p: Row) => p.id === x.supplierId)?.name || ""} · ${x.reference} · ${money(x.totalMinor || 0, company!.baseCurrency)}` })) }, { key: "reason", label: "Reason for the choice", required: true }] });
      if (!v) return;
      b = { quotationId: Number(v.quotationId), reason: v.reason, date: day() };
    }
    if (kind === "repairs") {
      b.date = day();
      if (["diagnose", "accept", "quality-check", "handover"].includes(name)) {
        const v = await ask({ title: what, ok: "Save", fields: [{ key: "reason", label: ({ diagnose: "Findings", accept: "Customer's acceptance", "quality-check": "Test results", handover: "Received by" } as Row)[name], type: "textarea", required: true }] });
        if (!v) return;
        b.reason = v.reason;
      }
      if (["quote", "labor"].includes(name)) {
        const v = await ask({ title: what, ok: "Save", fields: [{ key: "amount", label: `Amount (${company!.baseCurrency})`, type: "money", min: 0, required: true }] });
        if (!v) return;
        try { b.amountMinor = minor(v.amount); } catch (e: any) { setError(e.message); return; }
      }
      if (name === "parts") {
        const v = await ask({ title: what, ok: "Issue", fields: [{ key: "itemId", label: "Item", type: "select", kind: "items", required: true, options: (data.items || []).filter((x: Row) => x.itemType === "STOCK" && x.isActive !== false).map((x: Row) => ({ value: x.id, label: `${x.code} — ${x.name}` })) }, { key: "warehouseId", label: "Warehouse", type: "select", kind: "warehouses", required: true, options: stores, value: String(stores[0]?.value || "") }, { key: "quantity", label: "Quantity", type: "number", min: 0, value: "1", required: true }] });
        if (!v) return;
        Object.assign(b, { itemId: Number(v.itemId), warehouseId: Number(v.warehouseId), quantity: String(v.quantity) });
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
      kind === "documents"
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
    if (user && company && view === "dashboard" && can("REPORTS") && (can("ACCOUNTING") || can("FINANCE") || can("BANKING")))
      api(`/reports/trial-balance?companyId=${company.id}&asOf=${day()}`)
        .then(setReport)
        .catch(() => {});
  }, [view, company?.id, data.journals?.length]);
  async function runSearch(e?: React.FormEvent, more = false, allTypes = false, given?: string) {
    e?.preventDefault();
    const q=(more?submittedSearch:given ?? search).trim(), request=++searchRequest.current;
    if(!q){setSearchBusy(false);setSearchError('Enter a record number, name, reference, email or item code.');setSearchRows([]);setSearchTotal(0);setSubmittedSearch('');navigate('search');return;}
    setSearchError('');setSearchBusy(true);if(allTypes)setSearchType('');navigate('search');
    if(!more){setSearchRows([]);setSearchTotal(0);setSubmittedSearch(q);}
    try {
      const r=await api(`/search?companyId=${company!.id}&q=${encodeURIComponent(q)}&type=${encodeURIComponent(allTypes?"":searchType)}&offset=${more?searchRows.length:0}`);
      if(request!==searchRequest.current)return;
      setSearchRows(prev=>more?[...prev,...r.rows]:r.rows);setSearchTotal(r.total);
    }catch(e:any){if(request===searchRequest.current)setSearchError(e.message);}
    finally{if(request===searchRequest.current)setSearchBusy(false);}
  }
  const vdef = views[view];
  const resource = vdef ? vdef.resource :
    view === "journal"
      ? "expenses"
      : view === "bank"
        ? "expenses"
        : view === "adjustment"
          ? "counts"
          : view;
  let rows = resource === "companies" ? companies : data[resource] || [];
  if (view === "journal" || view === "bank")
    rows = rows.filter(
      (r: Row) => r.entityType === (view === "bank" ? "BANK" : "JOURNAL"),
    );
  if (vdef?.filter) rows = rows.filter(vdef.filter);
  setFiscalCompany(company || null);
  rows = enrich(resource, rows, data);
  const columns = company ? columnsFor(view, resource, company) : undefined;
  if (!columns) rows = readable(rows, data, resource);
  const moduleFor = (kind: string, r?: Row): string => {
    if (views[kind] && views[kind].resource !== kind) return moduleFor(views[kind].resource, r || { kind: views[kind].defaults?.kind });
    if (kind.startsWith("ws-")) return "__ANY__";
    const extra: Record<string, string> = { "account-mapping": "ACCOUNTING", "company-branding": "CONTROLS", chequeLayouts: "BANKING", chequePrints: "BANKING", tenants: "CONTROLS", "users-access": "CONTROLS", roles: "CONTROLS", features: "CONTROLS", approvalMaps: "CONTROLS", automationSchedules: "CONTROLS", implementation: "CONTROLS", customerClasses: "SALES", vendorClasses: "PURCHASES", paymentMethods: "BANKING", entryTypes: "BANKING", reasonCodes: "INVENTORY", itemClasses: "INVENTORY", deferralCodes: "FINANCE", cashTransactions: "BANKING", fundTransfers: "BANKING", arWriteOffs: "SALES", faTransactions: "ASSETS", faDepreciationRuns: "ASSETS", "fa-depreciation": "ASSETS", "fa-convert": "ASSETS", "fa-reports": "ASSETS", "ar-write-off": "SALES", "vat-returns": "FINANCE", "cheque-register": "BANKING", vatReturns: "FINANCE", "ar-statement": "SALES", "ap-statement": "PURCHASES", "ar-ageing": "SALES", "ap-ageing": "PURCHASES", "ar-balance-gl": "SALES", "ap-balance-gl": "PURCHASES", "run-recognition": "FINANCE", "data-import": "CONTROLS", productionBatches: "INVENTORY", unitsOfMeasure: "INVENTORY", "stock-dashboard": "INVENTORY", dispatches: "INVENTORY", priceLists: "SALES", currencies: "FINANCE", statements: "REPORTS", "audit-file": "REPORTS", "erp-reports": "REPORTS", "month-end": "REPORTS", "control-settings": "CONTROLS", sequences: "CONTROLS", "bank-rec": "BANKING", "bank-tick": "BANKING", mailOutbox: "CONTROLS", boms: "INVENTORY", "project-dashboard": "PROJECTS", "project-reports": "PROJECTS", jobs: "PROJECTS", jobBudgets: "PROJECTS", ious: "PROJECTS", timesheets: "PROJECTS", jobIssues: "PROJECTS", jobAllocations: "PROJECTS", resources: "PROJECTS", jobCostCategories: "PROJECTS", applications: String(r?.kind || "").startsWith("AP") ? "PURCHASES" : "SALES" };
    if (extra[kind]) return extra[kind];
    return legacyModule(kind, r);
  };
  const legacyModule = (kind: string, r?: Row) =>
    [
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
                        "warehouses",
                        "stocks",
                        "stockMoves",
                        "adjustment",
                        "transfer",
                        "bins", "bin-move", "bin-stock", "binMoves", "stockAdjustments",
                      ].includes(kind)
                    ? "INVENTORY"
                    : ["accounts", "periods", "yearCloses", "journals", "journal"].includes(
                          kind,
                        )
                      ? "ACCOUNTING"
                      : [
                            "cheques",
                            "bank-import", "bank-recon",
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
                                : "FINANCE";
  function rowActions(kind: string, r: Row) {
    const write = can(moduleFor(kind, r), "canWrite"),
      b = (name: string, caption?: string) => (
        <button
          key={name}
          className="btn secondary"
          disabled={busy}
          onClick={() => action(kind, r, name)}
        >
          {caption || CAPTIONS[`${kind}/${name}`] || label(name)}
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
        {write && kind === "productionBatches" && ["DRAFT", "IN_PROGRESS"].includes(r.status) && b(r.status === "DRAFT" ? "issue" : "complete")}
        {write && kind === "productionBatches" && (r.status === "DRAFT" || (r.status === "IN_PROGRESS" && can("INVENTORY", "canApprove"))) && b("cancel")}
        {write && kind === "productionBatches" && r.status === "COMPLETED" && can("INVENTORY", "canApprove") && b("reopen")}
        {write && kind === "priceLists" && r.status === "DRAFT" && can("SALES", "canApprove") && b("approve")}
        {write && kind === "priceLists" && r.status === "DRAFT" && b("cancel")}
        {write && kind === "orders" && r.kind === "PURCHASE" && ["CONFIRMED", "PARTIAL"].includes(r.status) && b("short-close")}
        {write && kind === "documents" && r.kind === "AR_INVOICE" && ["PENDING", "PARTIAL"].includes(r.dispatchStatus) && can("SALES", "canWrite") && (
          <button className="btn secondary" onClick={() => setPanel({ kind: "custom:dispatch", record: { documentId: r.id } })}>Create GIN</button>
        )}
        {write && kind === "fulfillments" && r.kind === "AP_RECEIPT" && r.billingStatus === "UNBILLED" && (
          <button className="btn secondary" onClick={() => setPanel({ kind: "custom:bill-from-grn", record: { fulfillmentId: r.id } })}>Create bill</button>
        )}
        {kind === "documents" && r.status === "POSTED" && r.outstandingMinor > 0 && can(moduleFor(kind, r), "canWrite") && (
          <a className="btn secondary" href={r.kind === "AR_INVOICE" ? "#ar-receipts" : "#ap-payments"} onClick={() => { pendingPanel.current = { kind: r.kind === "AR_INVOICE" ? "ar-receipts" : "ap-payments", record: { partyId: r.partyId }, preset: true }; }}>{r.kind === "AR_INVOICE" ? "Receive" : "Pay"}</a>
        )}
        <button className="btn secondary" onClick={() => setDetail(r)}>
          View
        </button>

        {write &&
          schemas[kind] &&
          [
            "companies",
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
            "documents",
            "orders",
            "users",
            "unitsOfMeasure",
            "currencies",
            "priceLists",
            "customerClasses",
            "vendorClasses",
            "paymentMethods",
            "entryTypes",
            "reasonCodes",
            "itemClasses",
            "deferralCodes",
            "assets",
            "cashTransactions",
            "chequeLayouts",
          ].includes(kind) &&
          (!r.status || r.status === "DRAFT") &&
          kind !== "periods" && (
            <button
              className="btn secondary"
              onClick={() => setPanel({ kind: views[view]?.resource === kind && schemas[view] ? view : kind, record: r })}
            >
              Edit
            </button>
          )}
        {write && kind === "documents" && r.status === "DRAFT" && (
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
        {write && kind === "orders" && r.kind === "SALES" && ["DRAFT", "CONFIRMED", "PARTIALLY_INVOICED", "PARTIAL", "FULFILLED"].includes(r.status) && (r.lines || []).some((l: Row) => l.quantity4 > (l.invoicedQuantity4 || 0)) && (
          <button className="btn secondary" onClick={() => action(kind, r, "invoice")}>Create invoice</button>
        )}
        {write && kind === "orders" && r.kind !== "SALES" && r.status === "CONFIRMED" && (
          <button className="btn secondary" onClick={() => action(kind, r, "convert")}>{r.kind === "QUOTE" ? "Convert to sales order" : "Convert to bill"}</button>
        )}
        {write && kind === "boms" && <button className="btn secondary" onClick={() => setPanel({ kind: "custom:bom", record: r })}>Edit</button>}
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
        {write && kind === "assets" && r.status === "DRAFT" && b("capitalize")}
        {write && kind === "assets" && r.status === "ACTIVE" && b("depreciate")}
        {write && kind === "assets" && ["ACTIVE", "FULLY_DEPRECIATED"].includes(r.status) && <>{b("dispose")}{b("transfer")}{Number(r.quantity || 1) > 1 && b("split")}</>}
        {can("BANKING", "canWrite") && ((kind === "settlements" && r.kind === "AP_PAYMENT" && r.status === "POSTED") || (kind === "cashTransactions" && r.status === "RELEASED" && r.direction === "DISBURSEMENT")) && r.paymentMethod === "CHEQUE" && b("print-cheque", r.chequePrintCount ? "Reprint cheque" : "Print cheque")}
        {write && kind === "chequeLayouts" && b("test-print", "Test print")}
        {write && kind === "stockAdjustments" && r.status === "DRAFT" && <>{b("post")}{b("cancel")}</>}
        {write && ["credits", "advances", "applications"].includes(kind) && r.status !== "REVERSED" && r.status !== "DRAFT" && !r.settlementId && b("reverse")}
        {write && kind === "faDepreciationRuns" && r.status === "POSTED" && can("ASSETS", "canApprove") && b("reverse")}
        {write && kind === "cashTransactions" && r.status === "DRAFT" && b("release")}
        {write && kind === "cashTransactions" && r.status === "RELEASED" && b("void")}
        {write && kind === "bankLines" && r.status === "UNMATCHED" && (
          <>
            <button className="btn secondary" onClick={() => navigate("bank-rec")}>Bank reconciliation</button>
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
  function sequenceFor(k: string, v: Row) {
    const map: Row = { "ar-invoices": v.docType === "DEBIT_MEMO" ? "AR_DEBIT_MEMO" : "AR_INVOICE", "ar-cash-sales": "AR_CASH_SALE", "ap-bills": v.docType === "CREDIT_ADJ" ? "AP_CREDIT_ADJ" : "AP_BILL", "ar-credits": "AR_CREDIT_MEMO", "ap-debits": "AP_DEBIT_MEMO", "ar-prepayments": "AR_PREPAYMENT", "ap-prepayments": "AP_PREPAYMENT", "purchase-orders": "PURCHASE_ORDER", "sales-orders": v.kind === "QUOTE" ? "SALES_QUOTE" : "SALES_ORDER", grn: "GOODS_RECEIPT", requisitions: "PURCHASE_REQUISITION", documents: v.kind === "AP_BILL" ? "AP_BILL" : "AR_INVOICE", orders: v.kind === "PURCHASE" ? "PURCHASE_ORDER" : v.kind === "QUOTE" ? "SALES_QUOTE" : "SALES_ORDER" };
    return map[k] || "";
  }
  function inferKind(r: Row) {
    if (r.__kind) return r.__kind;
    const k = String(r.kind || "");
    if (["AR_INVOICE", "AP_BILL"].includes(k)) return "documents";
    if (["AR_RECEIPT", "AP_PAYMENT"].includes(k)) return "settlements";
    if (["AR_CREDIT", "AP_CREDIT"].includes(k)) return "credits";
    if (["AR_ADVANCE", "AP_ADVANCE"].includes(k)) return "advances";
    if (["QUOTE", "SALES", "PURCHASE"].includes(k)) return "orders";
    if (["AP_RECEIPT", "AR_DELIVERY"].includes(k)) return "fulfillments";
    if (k === "AR_DISPATCH") return "dispatches";
    if (k.endsWith("_APPLICATION")) return "applications";
    return resource;
  }
  function renderRecord() {
    const kind = inferKind(detail!);
    const live = (kind === "companies" ? companies : data[kind] || []).find((x: Row) => x.id === detail!.id) || detail!;
    const pOpen = (k: string, r?: Row) => { setDetail(null); setPanel({ kind: k, record: r }); };
    const pNav = (k: string, r: Row) => setDetail({ ...r, __kind: k });
    const pCan = { canApprove: can("PROJECTS", "canApprove"), canWrite: can("PROJECTS", "canWrite") };
    if (kind === "jobs") return <JobScreen job={live} data={data} company={company!} perform={perform} onBack={() => setDetail(null)} {...pCan} openPanel={pOpen} onOpen={pNav} refresh={loadedAt} />;
    if (kind === "ious") return <IouScreen iou={live} data={data} company={company!} perform={perform} onBack={() => setDetail(null)} {...pCan} onOpenJob={(id) => pNav("jobs", (data.jobs || []).find((j: Row) => j.id === id) || { id })} />;
    if (["jobBudgets", "timesheets", "jobIssues", "jobAllocations"].includes(kind)) return <ProjectRecord kind={kind} record={live} data={data} company={company!} perform={perform} onBack={() => setDetail(null)} {...pCan} openPanel={pOpen} onOpen={pNav} />;
    return (
      <RecordView kind={kind} record={live} data={data} company={company!} actions={rowActions(kind, live)}
        onBack={() => setDetail(null)} onOpen={(k, r) => setDetail({ ...r, __kind: k })}
        canDelete={user!.role === "ADMIN" || can(moduleFor(kind, live), "canDelete")}
        canAttach={user!.role === "ADMIN" || can(moduleFor(kind, live), "canWrite")}
        approval={approvalEntity(kind, live) ? <ApprovalPanel kind={kind} record={live} company={company!} data={data} perform={perform} user={user!} /> : null}
        onDelete={() => action(kind, live, "delete")} />
    );
  }
  // a record named on another screen: from what is loaded, or fetched when it is not
  async function openRecord(kind: string, id: number) {
    let r = (data[kind] || []).find((x: Row) => x.id === id);
    if (!r) try { r = ((await api(`/data/${kind}?companyId=${company!.id}`)) as Row[]).find((x) => x.id === id); } catch (e: any) { setError(e.message); return; }
    if (r) setDetail({ ...r, __kind: kind }); else setError("This record no longer exists.");
  }
  function renderPanel() {
    if (!panel) return null;
    const k = panel.kind, vd = views[k];
    const common = { data, company: company!, perform, onCancel: () => setPanel(null), onDone: (r?: any) => { setPanel(null); if (r?.kind === "AR_DISPATCH") setDetail(r); } };
    const custom = k.startsWith("custom:") ? k.slice(7) : vd?.custom;
    if (custom === "settlement") return <SettlementForm key={k + JSON.stringify(panel.record || {})} {...common} kind={vd!.defaults!.kind} preset={{ ...vd!.defaults, ...(panel.record || {}), __manual: seqModes[vd!.defaults!.kind === "AR_RECEIPT" ? "AR_RECEIPT" : "AP_PAYMENT"] === "MANUAL" }} />;
    if (custom === "apply") return <ApplyForm {...common} preset={{ ...vd!.defaults, ...(panel.record || {}) }} />;
    if (custom === "batch") return <BatchForm {...common} />;
    if (custom === "batch-complete") return <BatchComplete {...common} preset={panel.record} />;
    if (custom === "dispatch") return <DispatchForm {...common} preset={panel.record} />;
    if (custom === "bill-from-grn") return <BillFromGrnForm {...common} preset={panel.record} />;
    if (custom === "so-invoice") return <SoInvoiceForm {...common} onDone={(r?: any) => { setPanel(null); if (r?.id) setDetail({ ...r, __kind: "documents" }); }} preset={panel.record} />;
    if (custom === "bom") return <BomForm {...common} preset={panel.record} />;
    if (custom?.startsWith("project-")) {
      const pk = custom.slice(8);
      const pc = { ...common, preset: panel.record, onDone: (r?: any) => { setPanel(null); if (r?.id && pk !== "timesheets") setDetail({ ...r, __kind: pk }); } };
      if (pk === "jobs") return <JobForm {...pc} />;
      if (pk === "jobBudgets") return <BudgetForm {...pc} />;
      if (pk === "ious") return <IouForm {...pc} />;
      if (pk === "timesheets") return <TimesheetForm {...pc} />;
      if (pk === "jobIssues") return <IssueForm {...pc} />;
      if (pk === "jobAllocations") return <AllocationForm {...pc} />;
    }
    return (
      <Form
        key={`${k}-${panel.record?.id || "new"}-${company?.id}`}
        kind={k}
        data={{ ...data, __companyId: company?.id, __company: company }}
        initial={panel.record?.id ? panel.record : undefined}
        defaults={{ ...(vd?.defaults || {}), ...(panel.record && !panel.record.id ? panel.record : {}) }}
        manualNumber={!panel.record?.id && seqModes[sequenceFor(k, { ...(vd?.defaults || {}), ...(panel.record || {}) })] === "MANUAL"}
        onSave={save}
        onCancel={() => setPanel(null)}
        currency={company?.baseCurrency || "LKR"}
        companies={companies.filter((c) => user.role === "ADMIN" || (c.myRoleCount ?? 0) > 0)}
      />
    );
  }
  // 2.2.2: data.features = what the server allows for this company (setting AND licence).
  const flags = { ...(data.controlSettings?.[0] || {}), ...(data.features || {}) };
  const featureOff = (id: string) => {
    const off = (f: string) => flags[f] === false;
    if (["productionBatches", "boms", "ws-production"].includes(id)) return flags.enableManufacturing !== true;
    if (["pos", "posSessions", "posSales", "posReturns", "ws-pos"].includes(id)) return flags.enablePos !== true;
    if (["repairs", "repairReservations", "warrantyClaims", "ws-repairs"].includes(id)) return flags.enableService !== true;
    if (id === "dispatches") return off("enableDispatch") && flags.invoiceStockMode !== "ON_GIN";
    if (["ws-projects", "project-dashboard", "project-reports", "jobs", "jobBudgets", "ious", "timesheets", "jobIssues", "jobAllocations", "resources", "jobCostCategories"].includes(id)) return flags.enableProjects !== true;
    if (id === "tenants") return user?.role !== "ADMIN" || (user?.tenant || "main") !== "main";
    if (["ws-fixed-assets", "assets", "assetCategories", "fa-depreciation", "fa-convert", "fa-reports", "faTransactions", "faDepreciationRuns"].includes(id)) return off("enableFixedAssets");
    if (["rfqs", "supplierQuotes", "procurementAwards"].includes(id)) return off("enableBidding");
    if (["deferrals", "deferralCodes", "run-recognition"].includes(id)) return off("enableDeferrals");
    if (["revaluations", "exchangeRates", "foreign-settlement"].includes(id)) return flags.enableMultiCurrency === false;
    if (["approvalMaps"].includes(id)) return off("enableApprovalMaps");
    if (["automationSchedules"].includes(id)) return off("enableAutomation");
    if (["ws-inventory", "stocks", "stockMoves", "stockTags", "stockCounts", "adjustment", "transfer", "value-adjustment", "stock-dashboard", "bins", "bin-move", "bin-stock", "binMoves", "stockAdjustments"].includes(id)) return off("enableInventory");
    // 2.3: core areas switch off by the module behind the screen.
    if (["ws-sales", "ws-receivables"].includes(id)) return off("enableSales");
    if (["ws-purchasing", "ws-payables"].includes(id)) return off("enablePurchasing");
    if (id === "ws-banking") return off("enableBanking");
    const m = id.startsWith("ws-") || id.includes("?") ? "" : moduleFor(id);
    if (m === "SALES") return off("enableSales");
    if (m === "PURCHASES") return off("enablePurchasing");
    if (m === "BANKING") return off("enableBanking");
    if (m === "INVENTORY") return off("enableInventory");
    return false;
  };
  // 2.2.2: reports need read rights on their own area, as on the server.
  const REPORT_AREA: Record<string, string> = { stockByStore: "INVENTORY", stockLedger: "INVENTORY", inventoryValuation: "INVENTORY", batchReport: "INVENTORY", fgAgeing: "INVENTORY", wastageSummary: "INVENTORY", highValueControl: "INVENTORY", salesByCategory: "SALES", salesByItem: "SALES", salesByRep: "SALES", topCustomers: "SALES", customerAgeing: "SALES", invoicedNotDispatched: "SALES", grossMargin: "SALES", openPurchaseOrders: "PURCHASES", topSuppliers: "PURCHASES", rmPriceTrend: "PURCHASES", grni: "PURCHASES" };
  const financeReader = () => can("ACCOUNTING") || can("FINANCE") || can("BANKING");
  const reportOk = (d: string) => can("REPORTS") && (REPORT_AREA[d] ? can(REPORT_AREA[d]) : financeReader());
  const allowed = (id: string) => {
    if (id.startsWith("erp-reports?d=")) return reportOk(id.slice("erp-reports?d=".length));
    if (id === "audit-file") return (can("FINANCE") || can("CONTROLS")) && can("REPORTS");
    if (id.startsWith("gl-register")) return financeReader() && can("REPORTS");
    if (["fin-statements", "erp-statements", "ledger", "month-end", "reports"].includes(id) && !financeReader()) return false;
    return !featureOff(id) && allowedBase(id);
  };
  const allowedBase = (id: string) => ['dashboard','search','my-approvals'].includes(id) || (id === 'tenants' ? user?.role === 'ADMIN' && (user?.tenant || 'main') === 'main' : false) || can(moduleFor(id)) || (['documents','orders','settlements','credits','advances','foreign-settlement'].includes(id) && can('PURCHASES')) || (id === 'fulfillments' && can('SALES')) || (['purchase-orders','grn'].includes(id) && can('INVENTORY', 'canWrite'));
  if (booting) return <p className="loading">Restoring session…</p>;
  if (!user)
    return (
      <div className="login-shell">
        <form className="card login-card" onSubmit={login}>
          <div className="brand-mark">K</div>
          <h1>KRUXUS</h1>
          <p>Sign in to your business workspace</p>
          <label>
            Tenant code <small className="muted">(blank for the main tenant)</small>
            <input name="tenant" defaultValue={localStorage.getItem("kruxus_tenant") || ""} autoComplete="organization" placeholder="Tenant code" />
          </label>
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
  if (!company) return <p className="loading">Loading company…</p>;
  const link = {
    data, currency: company.baseCurrency,
    canCreate: (k: string) => QUICK.has(k) && !!schemas[k] && allowed(k) && can(moduleFor(k), "canWrite"),
    create: (k: string) => new Promise<Row | null>((done) => setQuick((q) => [...q, { kind: k, done }])),
  };
  return (
    <LinkContext.Provider value={link}>
    <AskHost />
    {quick.map((q, i) => (
      <div className="grid-modal-backdrop quick" key={i} onKeyDown={(e) => e.key === "Escape" && !(e.target as HTMLElement).closest(".finder") && (setQuick(quick.slice(0, i)), q.done(null))}>
        <div className="grid-modal quick-form" role="dialog" aria-modal="true" aria-label={`New ${title(q.kind)}`}>
          <Form kind={q.kind} data={{ ...data, __companyId: company.id, __company: company }} currency={company.baseCurrency} onCancel={() => { setQuick(quick.slice(0, i)); q.done(null); }}
            onSave={async (b) => { delete b.__files; const r = await api("/data/" + q.kind, { ...b, companyId: company.id }); await load(true); setQuick(quick.slice(0, i)); setTimeout(() => q.done(r), 0); }} />
        </div>
      </div>
    ))}
    <div className="app-shell">
      <aside className={"sidebar " + (menu ? "open" : "")}>
        <div className="brand">
          {company?.branding?.logo ? <img className="brand-logo" src={company.branding.logo} alt="" /> : <span className="brand-mark">{(company?.name || "K").split(/\s+/).map((x: string) => x[0]).join("").slice(0, 2).toUpperCase()}</span>}
          <div>
            {company?.name || "KRUXUS"}<small>KRUXUS ERP</small>
          </div>
        </div>
        <WorkspaceNav view={view} scope={`kruxus:${user.id}:${company?.id}`} allowed={allowed}/>
        <div className="sidebar-foot">KRUXUS 2.7{refreshing ? " · refreshing…" : ""}</div>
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
          {company && <SearchBox company={company} value={search} onChange={setSearch} allowed={allowed} onSubmit={(q) => runSearch(undefined, false, true, q)} onOpen={(r) => { setPanel(null); setDetail(r); }} />}
          <BusinessClock/>
          
          <NotificationBell company={company!} onGo={(v) => navigate(v)} />
          <div className="header-user"><UiIcon name="user"/><span>{user.fullName}<small>{user.role==='ADMIN'?'System administrator':'Business user'}{user.tenant && user.tenant !== 'main' ? ` · ${user.tenant}` : ''}</small></span></div>
          <button
            className="btn secondary"
            onClick={() => {
              localStorage.removeItem("kruxus_mern_token");
              setUser(null);
              setData({});
            }}
          >
            Log out
          </button>
        </header>
        <div className="content">
          <div className={"page-header" + (!detail && (view.startsWith("ws-") || view === "gl-register") ? " own-head" : "")}>
            <div>
              <p className="eyebrow">{company?.name}</p>
              <h1>{view.startsWith("ws-") ? workspaces.find((w) => w.id === view.slice(3))?.name || "Workspace" : title(view)}</h1>
            </div>
            <div className="record-actions">
              <button className="btn secondary screen-tool" title="Refresh" aria-label="Refresh" disabled={busy} onClick={() => load()}><UiIcon name="refresh"/><span>Refresh</span></button>
              {!detail && view !== "users" && (schemas[view] || vdef?.custom) && view !== "bill-from-grn" &&
                (can(moduleFor(view), "canWrite") ||
                  (["documents", "orders", "settlements"].includes(view) &&
                    can("PURCHASES", "canWrite"))) && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      setDetail(null);
                      setPanel({ kind: view });
                    }}
                  >
                    <UiIcon name="plus"/><span>New {title(view).replace(/s \((AR|AP)\)$/, " ($1)").replace(/ches$/, "ch").replace(/ies$/, "y").replace(/s$/, "")}</span>
                  </button>
                )}
            </div>
          </div>
          {view === "timesheets" && !detail && !panel && can("PROJECTS", "canApprove") && (data.timesheets || []).some((x: Row) => x.status === "APPROVED") && <button className="btn" onClick={() => perform("/projects/post-timesheets", { date: day() }).catch(() => {})}>Post {(data.timesheets || []).filter((x: Row) => x.status === "APPROVED").length} approved timesheet(s) to jobs</button>}
          {view === "bill-from-grn" && can("PURCHASES", "canWrite") && <button className="btn" onClick={() => setPanel({ kind: "custom:bill-from-grn", record: {} })}><UiIcon name="plus"/><span>New bill from GRN</span></button>}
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
          {view==='bank-recon'? <BankReconciliation key={company?.id} company={company!} data={data} canWrite={can('BANKING','canWrite')} canSupervise={can('BANKING','canApprove')} canApprove={user.role==='ADMIN'||!!user.permissions?.some((p:Row)=>p.companyId===company?.id&&p.moduleCode==='BANKING'&&p.canApprove&&p.bankRole==='FINANCE_MANAGER')}/> : panel ? (
            renderPanel()
          ) : detail && detail.id && !detail.preview && !detail.rows ? (
            renderRecord()
          ) : detail ? (
            <div className="card">
              <button className="btn secondary" onClick={() => setDetail(null)}>
                Back to list
              </button>
              {detail.lines &&
                ["AR_INVOICE", "AP_BILL"].includes(detail.kind) && (
                  <DocumentPrint
                    record={detail}
                    company={company!}
                    data={data}
                  />
                )}
              {['AR_RECEIPT','AP_PAYMENT'].includes(detail.kind)&&<PaymentPrint record={detail} company={company!} data={data}/>}
              {detail.kind === "AR_DISPATCH" && <DeliveryNote record={detail} company={company!} data={data} />}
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
              {company && data.features && !["dashboard", "search", "my-approvals"].includes(view) && !view.startsWith("ws-") && !allowed(route.startsWith("erp-reports") ? route : view) ? (
                <div className="card">
                  <h2>Not available</h2>
                  <p>{featureOff(view) ? `This area is switched off for ${company.name}. An administrator can switch it on under Administration › Features, if your licence includes it.` : `Your roles in ${company.name} do not include this screen. Ask your administrator to add a role under Administration › Users.`}</p>
                  <button className="btn secondary" onClick={() => navigate("dashboard")}>Back to dashboard</button>
                </div>
              ) : view.startsWith("ws-") ? (
                <SegmentHub id={view.slice(3)} company={company!} allowed={allowed} onOpen={(k, r) => setDetail({ ...((data[k] || []).find((x: Row) => x.id === r.id) || r), __kind: k })} />
              ) : view === "tenants" ? (
                <TenantConsole />
              ) : view === "bin-stock" ? (
                <BinStock company={company!} data={data} onMove={can("INVENTORY", "canWrite") ? () => navigate("bin-move") : undefined} />
              ) : view === "periods" ? (
                <FiscalCalendar key={company!.id} company={company!} data={data} perform={perform} canManage={can("ACCOUNTING", "canApprove")} isAdmin={user.role === "ADMIN"} onCompany={async () => setCompanies(await api("/companies"))} onJournal={(id) => openRecord("journals", id)} />
              ) : view === "audit-file" ? (
                <AuditFile key={company!.id} company={company!} onOpen={openRecord} />
              ) : view === "audit" ? (
                <AuditTrail key={company!.id} company={company!} onOpen={openRecord} />
              ) : view === "users" || view === "users-access" || view === "roles" ? (
                <UsersAndRoles company={company!} me={user} systemAdmin={user.role === "ADMIN"} initialTab={view === "roles" ? "roles" : "users"} onChanged={() => load(true)} />
              ) : view === "gl-register" ? (
                <GlRegister key={route} company={company!} data={data} query={routeQuery} onOpen={(k, r) => setDetail({ ...((data[k] || []).find((x: Row) => x.id === r.id) || r), __kind: k })} />
              ) : view === "account-mapping" ? (
                <AccountMapping company={company!} data={data} perform={perform} canEdit={can("ACCOUNTING", "canApprove")} />
              ) : view === "company-branding" ? (
                <CompanyBranding company={company!} perform={perform} canEdit={user.role === "ADMIN" || can("CONTROLS", "canApprove")} onSaved={async () => setCompanies(await api("/companies"))} />
              ) : view === "features" ? (
                <Features company={company!} perform={perform} isAdmin={user.role === "ADMIN"} />
              ) : view === "approvalMaps" ? (
                <ApprovalMaps company={company!} data={data} perform={perform} />
              ) : view === "my-approvals" ? (
                <MyApprovals company={company!} data={data} perform={perform} user={user} onOpen={(table, id) => { const r = (data[table] || []).find((x: Row) => x.id === id); if (r) setDetail({ ...r, __kind: table }); }} />
              ) : view === "automationSchedules" ? (
                <Automation company={company!} data={data} perform={perform} />
              ) : view === "data-import" ? (
                <DataImport company={company!} onDone={() => load(true)} />
              ) : view === "fa-depreciation" ? (
                <DepreciationRun company={company!} data={data} perform={perform} />
              ) : view === "fa-convert" ? (
                <ConvertPurchases company={company!} data={data} perform={perform} />
              ) : view === "fa-reports" ? (
                <FaReports key={route} company={company!} initial={routeQuery.get("k") || undefined} />
              ) : view === "ar-write-off" ? (
                <WriteOff company={company!} data={data} perform={perform} />
              ) : view === "vat-returns" ? (
                <VatReturns company={company!} perform={perform} canFile={can("FINANCE", "canApprove")} onJournal={(id) => setDetail({ ...((data.journals || []).find((x: Row) => x.id === id) || { id }), __kind: "journals" })} />
              ) : view === "cheque-register" ? (
                <ChequeRegister company={company!} canPrint={can("BANKING", "canWrite")} onOpen={(k, id) => setDetail({ ...((data[k] || []).find((x: Row) => x.id === id) || { id }), __kind: k })} onPrint={(k, id) => action(k, (data[k] || []).find((x: Row) => x.id === id) || { id }, "print-cheque")} />
              ) : view === "ar-statement" || view === "ap-statement" ? (
                <PartyStatement key={view} company={company!} data={data} side={view === "ar-statement" ? "AR" : "AP"} />
              ) : view === "ar-ageing" || view === "ap-ageing" ? (
                <Ageing key={view} company={company!} side={view === "ap-ageing" ? "AP" : "AR"} />
              ) : view === "ar-balance-gl" || view === "ap-balance-gl" ? (
                <BalanceByGl key={view} company={company!} side={view === "ap-balance-gl" ? "AP" : "AR"} />
              ) : view === "run-recognition" ? (
                <RunRecognition company={company!} data={data} perform={perform} />
              ) : view === "statements" ? (
                <Statements key={route} company={company!} initial={routeQuery.get("k") || undefined} />
              ) : view === "erp-reports" ? (
                <ErpReports company={company!} selected={routeQuery.get("d") || undefined} />
              ) : view === "stock-dashboard" ? (
                <StockDashboard company={company!} refresh={loadedAt} />
              ) : view === "month-end" ? (
                <MonthEnd data={data} company={company!} perform={perform} />
              ) : view === "sequences" ? (
                <Sequences company={company!} perform={perform} />
              ) : view === "bank-rec" ? (
                <AutoRec key={company?.id} company={company!} data={data} canWrite={can("BANKING", "canWrite")} canManage={can("BANKING", "canApprove")} onChanged={() => load(true)} onOpen={(k, id) => setDetail({ ...((data[k] || []).find((x: Row) => x.id === id) || { id }), __kind: k })} />
              ) : view === "bank-tick" ? (
                <BankRec data={data} company={company!} perform={perform} />
              ) : view === "project-dashboard" ? (
                <ProjectDashboard company={company!} refresh={loadedAt} isFinance={can("PROJECTS", "canApprove")} onOpenJob={(id) => setDetail({ ...((data.jobs || []).find((j: Row) => j.id === id) || { id }), __kind: "jobs" })} />
              ) : view === "project-reports" ? (
                <ProjectReports company={company!} selected={routeQuery.get("r") || undefined} />
              ) : view === "control-settings" ? (
                <ControlSettings data={data} company={company!} perform={perform} isAdmin={user.role === "ADMIN"} />
              ) : view === "dashboard" ? (
                <>
                  {can("REPORTS") && (can("ACCOUNTING") || can("FINANCE") || can("BANKING")) ? (
                    <>
                      <ManagementDashboard company={company!} refresh={loadedAt} canReport head={(kpis, asOf) => <Cockpit company={company!} data={data} allowed={allowed} kpis={kpis} asOf={asOf} />} />
                    </>
                  ) : (
                    <div className="card">
                      <h2>Welcome, {user.fullName}</h2>
                      <div className="quick-links">
                        {[["pos", "Point of sale"], ["bin-stock", "Where is it?"], ["grn", "Goods receipts"], ["purchase-orders", "Purchase orders"], ["stocks", "Stock on hand"], ["ar-invoices", "Customer invoices"], ["project-dashboard", "Projects"], ["my-approvals", "My approvals"]]
                          .filter(([id]) => allowed(id))
                          .map(([id, label]) => <button key={id} className="btn secondary" onClick={() => navigate(id)}>{label}</button>)}
                      </div>
                    </div>
                  )}
                </>
              ) : view === "dashboard-legacy" ? (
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
              ) : view === "report-catalog" ? (
                <ReportCenter company={company!} />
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
                      ].map((k) => (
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
                          .filter(([k]) => k !== "rows")
                          .map(([k, v]) => (
                            <span key={k}>
                              <strong>{label(k)}: </strong>
                              {k.endsWith("Minor")
                                ? money(v, company?.baseCurrency)
                                : asText(v)}
                            </span>
                          ))}
                      </div>
                      <Table
                        rows={report.rows}
                        name={reportKind}
                        company={company!}
                      />
                    </>
                  )}
                </>
              ) : view === "search" ? (
                <>

                  {searchError&&<p className="error" role="alert">{searchError}</p>}
                  {searchBusy&&<p role="status">Searching authorized records…</p>}
                  {submittedSearch && <p className="search-summary">Results for “{submittedSearch}”. Refine the words in the search box at the top.</p>}
                  {!submittedSearch && <p className="search-summary">Type in the search box at the top of the screen and press Enter.</p>}
                  {!searchBusy&&submittedSearch&&!searchTotal&&!searchError&&<p className="search-empty">No records match “{submittedSearch}” in this company. Try a shorter name or check the selected record type.</p>}
                  {searchTotal > 0 && <p className="muted">{searchRows.length} of {searchTotal} results loaded.</p>}
                  <Table
                    rows={searchRows}
                    name="Search results"
                    columns={[{key:'kind',label:'Record type',type:'text'},{key:'reference',label:'Reference',type:'text'},{key:'description',label:'Description',type:'text'},{key:'related',label:'Related records',type:'text'},{key:'status',label:'Status',type:'text'},{key:'date',label:'Date',type:'date'}]}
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
                  {!["pos", "transfer", "bin-move", "sscl-accrual"].includes(view) && (
                    <Table
                      key={`${view}-${company?.id}`}
                      rows={rows}
                      name={title(view)}
                      company={company!}
                      columns={columns}
                      onOpen={(r) => setDetail({ ...r, __kind: resource })}
                    />
                  )}
                </>
              )}
            </>
          )}

        </div>
      </main>
    </div>
    </LinkContext.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
