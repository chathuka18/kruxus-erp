// A workspace ("segment") landing page: key figures, then every transaction,
// master, inquiry and report of that area one click away.
import React from "react";
import { day, money, Row } from "./client";
import { workspaces, linkTitle, WorkspaceIcon } from "./WorkspaceNav";

const sum = (rows: Row[], k: string) => rows.reduce((n, r) => n + (r[k] || 0), 0);
function kpis(id: string, data: Row): [string, string, string?][] {
  const t = day(), month = t.slice(0, 7);
  const docs: Row[] = data.documents || [];
  const ar = docs.filter((d) => d.kind === "AR_INVOICE" && d.status === "POSTED"), ap = docs.filter((d) => d.kind === "AP_BILL" && d.status === "POSTED");
  const grni = (data.fulfillments || []).filter((g: Row) => g.kind === "AP_RECEIPT" && g.billingStatus === "UNBILLED");
  const c = (n: number) => money(n, data.__currency);
  switch (id) {
    case "receivables": return [["Receivables", c(sum(ar, "outstandingMinor")), "#erp-reports?d=customerAgeing"], ["Overdue", c(sum(ar.filter((d) => d.dueDate < t), "outstandingMinor")), "#erp-reports?d=customerAgeing"], ["Open invoices", String(ar.filter((d) => d.outstandingMinor > 0).length), "#ar-invoices"], ["Unapplied prepayments & credits", c(sum((data.advances || []).filter((a: Row) => a.kind === "AR_ADVANCE"), "availableMinor") + sum((data.credits || []).filter((a: Row) => a.kind === "AR_CREDIT"), "availableMinor")), "#ar-apply"]];
    case "payables": return [["Payables", c(sum(ap, "outstandingMinor")), "#ap-payments"], ["Due in 7 days", c(sum(ap.filter((d) => d.dueDate <= new Date(Date.parse(t) + 7 * 864e5).toISOString().slice(0, 10)), "outstandingMinor")), "#ap-payments"], ["Unbilled GRNs", String(grni.length), "#bill-from-grn"], ["Draft bills", String(docs.filter((d) => d.kind === "AP_BILL" && d.status === "DRAFT").length), "#ap-bills"]];
    case "sales": return [["Invoiced this month", c(sum(ar.filter((d) => d.date.startsWith(month)), "netMinor")), "#ar-invoices"], ["Waiting for GIN", String(ar.filter((d) => ["PENDING", "PARTIAL"].includes(d.dispatchStatus)).length), "#dispatches"], ["Cash sales today", c(sum(ar.filter((d) => d.docType === "CASH_SALE" && d.date === t), "totalMinor")), "#ar-cash-sales"], ["Customers", String((data.customers || []).filter((x: Row) => x.isActive !== false).length), "#customers"]];
    case "purchasing": return [["Requisitions to approve", String((data.requisitions || []).filter((r: Row) => r.status === "DRAFT").length), "#requisitions"], ["Open purchase orders", String((data.orders || []).filter((o: Row) => o.kind === "PURCHASE" && ["CONFIRMED", "PARTIAL"].includes(o.status)).length), "#purchase-orders"], ["Unbilled GRNs", String(grni.length), "#bill-from-grn"], ["GRNI value", c(sum(grni, "totalMinor")), "#erp-reports?d=grni"]];
    case "inventory": { const st = data.stocks || []; const onHand = new Map<number, number>(); st.forEach((s: Row) => onHand.set(s.itemId, (onHand.get(s.itemId) || 0) + s.quantity4 / 1e4)); const low = (data.items || []).filter((i: Row) => i.itemType === "STOCK" && i.reorderLevel > 0 && (onHand.get(i.id) || 0) < i.reorderLevel).length; return [["Stock value", c(sum(st, "valueMinor")), "#stock-dashboard"], ["Items in stock", String([...onHand.values()].filter((q) => q > 0).length), "#stocks"], ["Below reorder level", String(low), "#stock-dashboard"], ["Stock counts to approve", String((data.stockCounts || []).filter((x: Row) => x.status === "DRAFT").length), "#stockCounts"]]; }
    case "production": { const b = data.productionBatches || []; const done = b.filter((x: Row) => x.status === "COMPLETED" && String(x.completedDate).startsWith(month)); const issued = sum(done, "issuedKg"); return [["Open batches", String(b.filter((x: Row) => ["DRAFT", "IN_PROGRESS"].includes(x.status)).length), "#productionBatches"], ["Completed this month", String(done.length), "#erp-reports?d=batchReport"], ["Yield this month", issued ? ((sum(done, "outputKg") / issued) * 100).toFixed(1) + "%" : "–", "#erp-reports?d=wastageSummary"], ["Wastage this month", issued ? ((sum(done, "wastageKg") / issued) * 100).toFixed(1) + "%" : "–", "#erp-reports?d=wastageSummary"]]; }
    case "finance": return [["Draft journals", String((data.expenses || []).filter((x: Row) => x.status === "DRAFT").length), "#journal"], ["Open fiscal periods", String((data.periods || []).filter((p: Row) => p.status === "OPEN").length), "#periods"], ["Accounts", String((data.accounts || []).length), "#accounts"], ["Posted journals", String((data.journals || []).length), "#journals"]];
    case "projects": { const jobs = data.jobs || [], ious = data.ious || []; return [["Active jobs", String(jobs.filter((j: Row) => ["APPROVED", "IN_PROGRESS", "ON_HOLD"].includes(j.status)).length), "#jobs"], ["Waiting for approval", String(jobs.filter((j: Row) => j.status === "PENDING_APPROVAL").length + (data.jobBudgets || []).filter((b: Row) => b.status === "SUBMITTED").length + ious.filter((x: Row) => x.status === "PENDING_APPROVAL").length), "#project-dashboard"], ["IOUs outstanding", c(sum(ious, "balanceMinor")), "#project-reports?r=iouOutstanding"], ["Contract value (open jobs)", c(sum(jobs.filter((j: Row) => !["CLOSED", "CANCELLED"].includes(j.status) && !j.parentId), "contractValueMinor")), "#project-reports?r=jobProfitability"]]; }
    case "fixed-assets": { const a = (data.assets || []).filter((x: Row) => ["ACTIVE", "FULLY_DEPRECIATED"].includes(x.status)); return [["Assets in service", String(a.length), "#assets"], ["Cost", c(sum(a, "costMinor")), "#fa-reports?k=register"], ["Net book value", c(sum(a, "costMinor") - sum(a, "accumulatedMinor")), "#fa-reports?k=register"], ["Drafts to place in service", String((data.assets || []).filter((x: Row) => x.status === "DRAFT").length), "#assets"]]; }
    case "banking": { const t = data.cashTransactions || []; return [["Cash transactions to release", String(t.filter((x: Row) => x.status === "DRAFT").length), "#cashTransactions"], ["Cash accounts", String((data.bankAccounts || []).length), "#bankAccounts"]]; }
    default: return [];
  }
}
export function SegmentHub({ id, data, allowed, currency }: { id: string; data: Row; allowed: (id: string) => boolean; currency: string }) {
  const w = workspaces.find((x) => x.id === id);
  if (!w) return <p>Unknown workspace.</p>;
  // 2.2.2: report links are checked with their report name; the area's own
  // figures show only to people who can open the area's main screens.
  const ok = (link: string) => allowed(link === "ar-statement-report" ? "report-catalog" : link.startsWith("erp-reports?d=") ? link : link.split("?")[0]);
  const OWN: Record<string, string[]> = { sales: ["ar-invoices"], purchasing: ["purchase-orders"], pos: ["posSales", "pos"], inventory: ["stocks"], payables: ["ap-bills"], receivables: ["ar-invoices"], banking: ["cashTransactions"], finance: ["journals"], "fixed-assets": ["assets"], tax: ["taxRates"], projects: ["jobs"], production: ["productionBatches"], repairs: ["repairs"] };
  const showFigures = (OWN[id] || []).some((v) => allowed(v)) || !OWN[id];
  const figures = showFigures ? kpis(id, { ...data, __currency: currency }) : [];
  const [first, ...rest] = Object.entries(w.sections);
  return (
    <div className="segment-hub">
      {figures.length > 0 && <div className="kpi-grid">{figures.map(([l, v, href]) => <a key={l} className="kpi-tile" href={href}><small>{l}</small><strong>{v}</strong></a>)}</div>}
      {first && (
        <section>
          <h3 className="hub-title">{first[0]}</h3>
          <div className="workspace-tiles hub-tiles">
            {first[1].filter(ok).map((link) => <a key={link} href={"#" + link}><WorkspaceIcon type={w.icon} /><span>{linkTitle(link)}</span><span aria-hidden="true">›</span></a>)}
          </div>
        </section>
      )}
      <div className="hub-sections">
        {rest.map(([name, links]) => {
          const shown = links.filter(ok);
          if (!shown.length) return null;
          return (
            <section key={name} className="hub-section">
              <h3>{name}</h3>
              {shown.map((link) => <a key={link} href={"#" + link}>{linkTitle(link)}</a>)}
            </section>
          );
        })}
      </div>
    </div>
  );
}
