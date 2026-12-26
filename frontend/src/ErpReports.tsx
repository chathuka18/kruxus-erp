// Operational reports, each a filterable,
// exportable grid built from data the processes already capture.
import { yearStart } from "./fiscal";
import { PeriodRange } from "./Fiscal";
import React, { useEffect, useState } from "react";
import { api, day, Row } from "./client";
import { DataGrid } from "./Grid";

export const ERP_REPORTS: { id: string; title: string; area: string; answers: string; asOf?: boolean }[] = [
  { id: "stockByStore", title: "Stock balance by store", area: "Inventory", answers: "How much of each item, where, right now", asOf: true },
  { id: "inventoryValuation", title: "Inventory valuation vs GL", area: "Inventory", answers: "Value of RM, packing and FG agrees with the ledger", asOf: true },
  { id: "fgAgeing", title: "FG inventory ageing", area: "Inventory", answers: "Packs and value by batch age and days to expiry", asOf: true },
  { id: "stockLedger", title: "Stock movement ledger", area: "Inventory", answers: "Opening, in, out, closing per item and store" },
  { id: "batchReport", title: "Production order report", area: "Manufacturing", answers: "Material, output, scrap, yield and unit cost" },
  { id: "wastageSummary", title: "Scrap & yield summary", area: "Manufacturing", answers: "Scrap % and yield by product by month" },
  { id: "topSuppliers", title: "Top suppliers", area: "Procurement", answers: "Spend and kg received by supplier" },
  { id: "rmPriceTrend", title: "RM price trend", area: "Procurement", answers: "Price per kg by item by month" },
  { id: "openPurchaseOrders", title: "Open purchase orders", area: "Procurement", answers: "Ordered but not yet received" },
  { id: "grni", title: "Received not billed (GRNI)", area: "Procurement", answers: "GRNs waiting for the supplier bill", asOf: true },
  { id: "topCustomers", title: "Top customers", area: "Sales", answers: "Revenue, quantity and gross profit by customer" },
  { id: "salesByItem", title: "Sales by item", area: "Sales", answers: "What sells" },
  { id: "salesByCategory", title: "Sales by category", area: "Sales", answers: "Which product groups sell" },
  { id: "salesByRep", title: "Sales by rep", area: "Sales", answers: "Through whom it sells" },
  { id: "grossMargin", title: "Gross margin by SKU and customer", area: "Sales", answers: "Which business makes money" },
  { id: "invoicedNotDispatched", title: "Invoiced not dispatched", area: "Sales", answers: "Invoices with no GIN yet", asOf: true },
  { id: "customerAgeing", title: "Customer ageing", area: "Receivables", answers: "Who owes what and how overdue", asOf: true },
  { id: "vatSummary", title: "VAT return summary", area: "Tax", answers: "Output VAT, input VAT and VAT payable by month" },
  { id: "vatOutput", title: "VAT output schedule (sales)", area: "Tax", answers: "Tax invoices and credit notes issued, with purchaser TIN" },
  { id: "vatInput", title: "VAT input schedule (purchases)", area: "Tax", answers: "Supplier tax invoices, with supplier TIN" },
  { id: "vatReconciliation", title: "VAT schedule vs ledger", area: "Tax", answers: "Schedules agree with the VAT accounts, with every entry that explains a difference" },
  { id: "highValueControl", title: "High-value count variance & audit log", area: "Controls", answers: "Count variances and controlled changes" },
];

export function ErpReports({ company, selected }: { company: Row; selected?: string }) {
  const [id, setId] = useState(selected || "");
  const [from, setFrom] = useState(yearStart(company)), [to, setTo] = useState(day());
  const [rows, setRows] = useState<Row[] | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const def = ERP_REPORTS.find((r) => r.id === id);
  useEffect(() => setId(selected || ""), [selected]);
  useEffect(() => {
    if (!def) return;
    setBusy(true); setError(""); setRows(null);
    api(`/reports/datasets/${def.id}?companyId=${company.id}&from=${from}&to=${to}`).then(setRows).catch((e) => setError(e.message)).finally(() => setBusy(false));
  }, [id, from, to, company.id]);
  if (!def)
    return (
      <div className="report-index">
        {[...new Set(ERP_REPORTS.map((r) => r.area))].map((area) => (
          <section key={area} className="report-group">
            <h3>{area}</h3>
            <div className="report-cards">
              {ERP_REPORTS.filter((r) => r.area === area).map((r) => (
                <a key={r.id} className="report-card" href={`#erp-reports?d=${r.id}`}><strong>{r.title}</strong><span>{r.answers}</span></a>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  return (
    <div>
      <div className="card record-toolbar">
        <a className="btn secondary" href="#erp-reports">‹ All reports</a>
        <strong className="report-title">{def.title}</strong>
        <PeriodRange company={company} from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }} />
        {!def.asOf && <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>}
        <label>{def.asOf ? "As of" : "To"}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <p className="error">{error}</p>}
      {busy && <p role="status">Running report…</p>}
      {rows && <DataGrid key={def.id} rows={rows} name={def.title} company={company} gridKey={"erp-report:" + def.id} />}
    </div>
  );
}
