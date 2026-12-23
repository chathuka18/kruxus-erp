// The document screen: header with status, the actions that belong to the record
// (primary buttons + "⋯" menu), summary, lines, related documents, GL journal,
// and print. Every list opens records here.
import { Attachments } from "./Structure";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, label, money, Row } from "./client";
import { DocumentPrint, PaymentPrint, CreditPrint } from "./DocumentPrint";
import { DeliveryNote } from "./ErpForms";

const PRIMARY = ["Release", "Place in service", "Depreciate", "Post", "Confirm", "Create invoice", "Edit", "Create GIN", "Create bill", "Receive", "Pay", "Issue", "Complete", "Approve", "Apply", "Order", "Capitalize", "Close", "Print cheque", "Reprint cheque", "Test print"];
const textOf = (n: any): string => (n == null || typeof n === "boolean" ? "" : typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : n.props ? textOf(n.props.children) : "");
function flatten(node: any): React.ReactElement[] {
  const out: React.ReactElement[] = [];
  React.Children.forEach(node, (c: any) => {
    if (!c) return;
    if (c.type === React.Fragment) out.push(...flatten(c.props.children));
    else if (React.isValidElement(c)) out.push(c);
  });
  return out;
}
const POSTED = new Set(["POSTED", "REVERSED", "CAPITALIZED", "DISPOSED", "COMPLETED", "CLEARED", "BOUNCED", "CLOSED"]);
export const isPosted = (r: Row) => Boolean(r.journalId || r.reversalJournalId || r.completionJournalId || (r.issues || []).some((x: Row) => x.journalId) || POSTED.has(r.status));

// ---------- stock availability ----------
export function availability(data: Row, itemId: number) {
  const stores = new Map<number, Row>();
  const row = (w: number) => { if (!stores.has(w)) stores.set(w, { warehouseId: w, onHand: 0, committed: 0, onOrder: 0 }); return stores.get(w)!; };
  for (const s of data.stocks || []) if (s.itemId === itemId) row(s.warehouseId).onHand += s.quantity4 / 10000;
  for (const o of data.orders || []) {
    if (["CANCELLED", "INVOICED", "CONVERTED", "FULFILLED", "SHORT_CLOSED"].includes(o.status)) continue;
    o.lines?.forEach((l: Row, i: number) => {
      if (l.itemId !== itemId) return;
      const w = o.warehouseId || data.warehouses?.[0]?.id;
      if (o.kind === "SALES") row(w).committed += Math.max(0, l.quantity4 - (l.invoicedQuantity4 || 0)) / 10000;
      if (o.kind === "PURCHASE") {
        const got = (data.fulfillments || []).filter((f: Row) => f.orderId === o.id).flatMap((f: Row) => f.lines).filter((x: Row) => x.orderLineIndex === i).reduce((n: number, x: Row) => n + x.quantity4, 0);
        row(w).onOrder += Math.max(0, l.quantity4 - got) / 10000;
      }
    });
  }
  for (const d of data.documents || []) if (d.kind === "AR_INVOICE" && d.status === "POSTED") for (const l of d.lines || []) if (l.itemId === itemId && l.stockDeferred) row(d.warehouseId).committed += Math.max(0, l.quantity4 - (l.dispatchedQuantity4 || 0) - (l.creditedQuantity4 || 0)) / 10000;
  const rows: Row[] = [...stores.values()].map((r: Row) => ({ ...r, store: data.warehouses?.find((w: Row) => w.id === r.warehouseId), available: r.onHand - r.committed }));
  const total = rows.reduce((t, r) => ({ onHand: t.onHand + r.onHand, committed: t.committed + r.committed, onOrder: t.onOrder + r.onOrder, available: t.available + r.available }), { onHand: 0, committed: 0, onOrder: 0, available: 0 });
  return { rows, total };
}
const q = (n: number) => Math.round(n * 10000) / 10000;
export function AvailabilityLink({ data, itemId, needed }: { data: Row; itemId: any; needed?: number }) {
  const [open, setOpen] = useState(false);
  const item = data.items?.find((x: Row) => x.id === Number(itemId));
  if (!item || item.itemType !== "STOCK") return null;
  const a = availability(data, item.id);
  const short = needed != null && a.total.available < needed;
  return (
    <>
      <button type="button" className={"avail-link" + (short ? " short" : "")} onClick={() => setOpen(true)} title="Stock availability">
        On hand {q(a.total.onHand)} · Avail. {q(a.total.available)}
      </button>
      {open && <AvailabilityDialog data={data} item={item} onClose={() => setOpen(false)} />}
    </>
  );
}
export function AvailabilityDialog({ data, item, onClose }: { data: Row; item: Row; onClose: () => void }) {
  const a = availability(data, item.id);
  const moves = (data.stockMoves || []).filter((m: Row) => m.itemId === item.id).slice(-8).reverse();
  return (
    <div className="grid-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="grid-modal avail-modal" role="dialog" aria-modal="true" aria-label="Stock availability">
        <div className="page-header form-header"><h2>{item.code} · {item.name}</h2><button className="btn secondary" onClick={onClose}>Close</button></div>
        <div className="avail-tiles">
          <div><small>On hand</small><strong>{q(a.total.onHand)} {item.unitOfMeasure}</strong></div>
          <div><small>Committed to orders</small><strong>{q(a.total.committed)}</strong></div>
          <div className={a.total.available < 0 ? "bad" : ""}><small>Available</small><strong>{q(a.total.available)}</strong></div>
          <div><small>On purchase order</small><strong>{q(a.total.onOrder)}</strong></div>
          <div><small>Reorder level</small><strong>{item.reorderLevel || 0}</strong></div>
        </div>
        <table className="data-table compact"><thead><tr><th>Store</th><th className="num">On hand</th><th className="num">Committed</th><th className="num">Available</th><th className="num">On order</th></tr></thead>
          <tbody>{a.rows.map((r) => <tr key={r.warehouseId}><td>{r.store?.code} {r.store?.name}</td><td className="num">{q(r.onHand)}</td><td className="num">{q(r.committed)}</td><td className="num">{q(r.available)}</td><td className="num">{q(r.onOrder)}</td></tr>)}
            {!a.rows.length && <tr><td colSpan={5} className="muted">No stock or open orders.</td></tr>}</tbody></table>
        {moves.length > 0 && <><h3>Recent movements</h3><table className="data-table compact"><thead><tr><th>Date</th><th>Reference</th><th className="num">Quantity</th></tr></thead><tbody>{moves.map((m: Row) => <tr key={m.id}><td>{m.date}</td><td>{m.reference || m.memo || m.sourceType}</td><td className="num">{q(m.quantity4 / 10000)}</td></tr>)}</tbody></table></>}
      </div>
    </div>
  );
}

// ---------- record view ----------
const SKIP = new Set(["quantity4", "depreciationMonths", "dataBase64", "sourceLineIndex", "sourceJournalId", "lastDepreciationJournalId", "disposalJournalId", "voidJournalId", "depreciable", "id", "companyId", "version", "_id", "lines", "allocations", "issues", "editors", "tags", "clearedKeys", "permissions", "procurementSource", "rmLines", "packingLines", "components", "fulfillmentIds", "invoiceIds", "memberIds", "passwordHash", "updatedBy", "updatedAt", "lastUsedAt", "kind", "status", "number", "deleted", "rate8", "journalId", "totalCurrencyMinor", "outstandingCurrencyMinor", "netCurrencyMinor", "taxCurrencyMinor", "reversalJournalId", "completionJournalId", "advanceId", "convertedId", "creditWarning", "supplierInvoiceKey"]);
const FIRST = ["docType", "partyId", "date", "dueDate", "supplyDate", "taxInvoiceNumber", "taxCreditNoteNumber", "externalRef", "orderNumber", "invoiceNumber", "documentNumber", "currencyCode", "warehouseId", "paymentMethod", "cashAccountId", "dispatchStatus", "billingStatus"];
const MONEY_LAST = ["netMinor", "taxMinor", "totalMinor", "outstandingMinor", "allocatedMinor", "unappliedMinor", "availableMinor"];

export function RecordView({ kind, record: r, data, company, actions, onBack, onOpen, onDelete, canDelete, canAttach = false, approval = null }: { kind: string; record: Row; data: Row; company: Row; actions: React.ReactNode; onBack: () => void; onOpen: (kind: string, r: Row) => void; onDelete: () => void; canDelete: boolean; canAttach?: boolean; approval?: React.ReactNode }) {
  const [menu, setMenu] = useState(false), [tab, setTab] = useState("details"), [printing, setPrinting] = useState(false);
  const [avail, setAvail] = useState<Row | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => { const c = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); }; document.addEventListener("mousedown", c); return () => document.removeEventListener("mousedown", c); }, []);
  useEffect(() => { setTab("details"); setPrinting(false); }, [r.id, kind]);
  const [fileCount, setFileCount] = useState(0);
  useEffect(() => { api(`/attachments?companyId=${company.id}&kind=${kind}&id=${r.id}`).then((x: Row[]) => setFileCount(x.length)).catch(() => setFileCount(0)); }, [r.id, kind, tab]);
  const cur = r.currencyCode || company.baseCurrency;
  const ap = String(r.kind || "").startsWith("AP") || r.kind === "PURCHASE";
  const party = r.partyId ? (data[ap ? "suppliers" : "customers"] || []).find((p: Row) => p.id === r.partyId) : null;
  const all = flatten(actions).filter((el) => textOf(el) !== "View" && textOf(el) !== "Delete");
  const primary = all.filter((el) => PRIMARY.includes(textOf(el))).slice(0, 3);
  const more = all.filter((el) => !primary.includes(el));
  const printable = ["documents", "settlements", "credits", "dispatches"].includes(kind);
  const typeName = kind === "documents" ? ({ INVOICE: "Invoice", DEBIT_MEMO: "Debit memo", CASH_SALE: "Cash sale", BILL: "Supplier invoice", CREDIT_ADJ: "Credit adjustment" } as Row)[r.docType || (ap ? "BILL" : "INVOICE")]
    : kind === "orders" ? ({ QUOTE: "Sales quote", SALES: "Sales order", PURCHASE: "Purchase order" } as Row)[r.kind] || "Order"
    : kind === "settlements" ? (ap ? "Payment" : "Receipt") : kind === "credits" ? (ap ? "Debit memo" : "Credit memo")
    : kind === "fulfillments" ? (ap ? "Goods receipt" : "Delivery") : kind === "dispatches" ? "Goods issue note" : kind === "productionBatches" ? "Production order" : label(kind).replace(/s$/, "");
  const name = (coll: string, id: any) => { const x = (data[coll] || []).find((y: Row) => y.id === Number(id)); return x ? `${x.code || x.number || ""} ${x.name || ""}`.trim() : id; };
  const show = (k: string, v: any): React.ReactNode => {
    if (v == null || v === "") return "—";
    if (k === "partyId") return party ? `${party.code} — ${party.name}` : v;
    if (/Minor$/.test(k)) return money(v, cur);
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (k === "binId" || k === "fromBinId" || k === "toBinId") return name("bins", v);
    if (k === "warehouseId" || k === "outputWarehouseId" || k === "defaultWarehouseId") return name("warehouses", v);
    if (k === "itemId" || k === "fgItemId") return name("items", v);
    const REF: Row = { categoryId: "assetCategories", entryTypeId: "entryTypes", bankAccountId: "bankAccounts", fromBankAccountId: "bankAccounts", toBankAccountId: "bankAccounts", itemClassId: "itemClasses", reasonCodeId: "reasonCodes", deferralCodeId: "deferralCodes", branchId: "branches", costCenterId: "costCenters", preferredSupplierId: "suppliers", splitFromId: "assets", assetId: "assets", classId: kind === "suppliers" ? "vendorClasses" : "customerClasses" };
    if (REF[k]) return name(REF[k], v);
    if (/AccountId$/.test(k) || k === "accountId" || k === "parentId" && kind === "accounts") return name("accounts", v);
    if (k === "taxRateId") return name("taxRates", v);
    if (k === "documentId" || k === "originalDocumentId") { const d = data.documents?.find((x: Row) => x.id === v); return d ? <button className="link-btn" onClick={() => onOpen("documents", d)}>{d.number}</button> : v; }
    if (k === "jobId") { const j = (data.jobs || []).find((x: Row) => x.id === v) || (data.jobRefs || []).find((x: Row) => x.id === v); return j ? (data.jobs ? <button className="link-btn" onClick={() => onOpen("jobs", j)}>{j.number} {j.name}</button> : `${j.number} ${j.name}`) : `Job ${v}`; }
    if (k === "costCategory") return (data.jobCostCategories || []).find((x: Row) => x.code === v)?.name || String(v).replace(/_/g, " ");
    if (k === "orderId") { const o = data.orders?.find((x: Row) => x.id === v); return o ? <button className="link-btn" onClick={() => onOpen("orders", o)}>{o.number || o.id}</button> : v; }
    if (["createdBy", "postedBy", "confirmedBy", "approvedBy", "completedBy"].includes(k)) return data.users?.find((u: Row) => u.id === v)?.fullName || `User ${v}`;
    if (/At$/.test(k)) return new Date(v).toLocaleString();
    if (typeof v === "object") return Array.isArray(v) ? v.join(", ") : "";
    return /^[A-Z_]+$/.test(String(v)) ? String(v).replace(/_/g, " ") : String(v);
  };
  const LABELS: Row = { categoryId: kind === "assets" ? "Asset class" : "Category", code: kind === "assets" ? "Asset number" : "Code", date: kind === "assets" ? "Acquisition date" : "Date", depreciationStartDate: "Placed in service", salvageMinor: "Residual value", accumulatedMinor: "Accumulated depreciation", offsetAccountId: "Offset account", lastDepreciatedThrough: "Depreciated through", entryTypeId: "Entry type", bankAccountId: "Cash account", docType: "Type", partyId: ap ? "Supplier" : "Customer", warehouseId: "Store", taxInvoiceNumber: "Tax invoice No.", taxCreditNoteNumber: "Tax credit note No.", externalRef: ap ? "Supplier invoice No." : "Customer reference", currencyCode: "Currency", outstandingMinor: "Balance due", netMinor: "Net amount", taxMinor: "Tax", totalMinor: "Total", supplyDate: "Date of supply", jobId: "Project / job", costCategory: "Job cost category", cashAccountId: "Cash / bank account", unappliedMinor: "Prepayment", allocatedMinor: "Applied" };
  const keys = useMemo(() => {
    const ks = Object.keys(r).filter((k) => !SKIP.has(k) && !k.startsWith("__") && !(typeof r[k] === "object" && r[k] !== null && !Array.isArray(r[k])) && !(Array.isArray(r[k]) && typeof r[k][0] === "object") && !(r[k] === null || r[k] === "") && !/_id$|^bank_ref_norm|Key$|Hash$/.test(k));
    const rank = (k: string) => (FIRST.includes(k) ? FIRST.indexOf(k) : MONEY_LAST.includes(k) ? 500 + MONEY_LAST.indexOf(k) : /At$|By$/.test(k) ? 900 : 100);
    return ks.sort((a, b) => rank(a) - rank(b));
  }, [r]);

  // related documents
  const related: { kind: string; label: string; rec: Row; info: string }[] = [];
  const add = (k: string, lbl: string, rec: Row, info = "") => rec && related.push({ kind: k, label: lbl, rec, info });
  if (kind === "documents") {
    for (const sx of data.settlements || []) for (const a of sx.allocations || []) if (a.documentId === r.id) add("settlements", ap ? "Payment" : "Receipt", sx, money(a.amountMinor, cur));
    for (const c of data.credits || []) if (c.documentId === r.id) add("credits", ap ? "Debit memo" : "Credit memo", c, money(c.totalMinor, cur));
    for (const x of data.applications || []) for (const l of x.lines || []) if (l.documentId === r.id) add("applications", "Application", x, `${l.sourceNumber} → ${money(l.amountMinor, cur)}`);
    for (const g of data.dispatches || []) if (g.documentId === r.id) add("dispatches", "Goods issue", g, g.date);
    for (const f of data.fulfillments || []) if ((r.fulfillmentIds || [r.fulfillmentId]).includes(f.id)) add("fulfillments", "Goods receipt", f, f.date);
    if (r.orderId) add("orders", "Sales order", data.orders?.find((o: Row) => o.id === r.orderId));
    for (const x of data.documents || []) if (x.originalDocumentId === r.id) add("documents", x.docType === "DEBIT_MEMO" ? "Debit memo" : "Adjustment", x, money(x.totalMinor, cur));
  }
  if (kind === "orders") {
    for (const x of data.documents || []) if (x.orderId === r.id || (r.convertedId === x.id && r.kind !== "QUOTE")) add("documents", "Invoice", x, `${x.status} · ${money(x.totalMinor, cur)}`);
    for (const f of data.fulfillments || []) if (f.orderId === r.id) add("fulfillments", ap ? "Goods receipt" : "Delivery", f, f.date);
    if (r.requisitionId) add("requisitions", "Requisition", data.requisitions?.find((x: Row) => x.id === r.requisitionId));
  }
  if (kind === "settlements") { for (const a of r.allocations || []) add("documents", "Applied to", data.documents?.find((x: Row) => x.id === a.documentId), money(a.amountMinor, cur)); if (r.advanceId) add("advances", "Prepayment", data.advances?.find((x: Row) => x.id === r.advanceId)); }
  if (kind === "credits" || kind === "dispatches") add("documents", "Original document", data.documents?.find((x: Row) => x.id === r.documentId));
  if (kind === "fulfillments") { add("orders", "Order", data.orders?.find((o: Row) => o.id === r.orderId)); if (r.documentId) add("documents", "Bill", data.documents?.find((x: Row) => x.id === r.documentId)); }

  const journalIds = [r.journalId, r.reversalJournalId, r.completionJournalId, r.voidJournalId, r.disposalJournalId, r.lastDepreciationJournalId, ...(r.issues || []).map((x: Row) => x.journalId), ...(kind === "documents" ? (data.dispatches || []).filter((g: Row) => g.documentId === r.id).map((g: Row) => g.journalId) : [])].filter(Boolean);
  const journals = (data.journals || []).filter((j: Row) => journalIds.includes(j.id));
  const lines: Row[] = r.lines || r.rmLines || r.components || [];
  const orderish = kind === "orders";
  const print = () => { setPrinting(true); setTimeout(() => window.print(), 300); };

  return (
    <div className="record-view">
      <div className="record-head">
        <button className="btn secondary back" onClick={onBack} aria-label="Back to list">‹</button>
        <div className="record-title">
          <small>{typeName}</small>
          <h2>{r.number || r.code || r.name || `#${r.id}`}{r.status && <span className={"status-badge s-" + String(r.status).toLowerCase()}>{String(r.status).replace(/_/g, " ")}</span>}</h2>
          {party && <span className="record-party">{party.name}</span>}
        </div>
        <div className="record-toolbar-actions">
          {primary.map((el, i) => React.cloneElement(el, { key: "p" + i, className: (i === 0 ? "btn" : "btn secondary") }))}
          {printable && <button className="btn secondary" onClick={print}>Print</button>}
          {(more.length > 0 || canDelete) && (
            <div className="more-menu" ref={menuRef}>
              <button className="btn secondary" aria-haspopup="menu" aria-expanded={menu} aria-label="More actions" onClick={() => setMenu(!menu)}>⋯</button>
              {menu && (
                <div className="more-list" role="menu" onClick={() => setMenu(false)}>
                  {more.map((el, i) => React.cloneElement(el, { key: "m" + i, className: "menu-item", role: "menuitem" }))}
                  {canDelete && !isPosted(r) && <button className="menu-item danger" role="menuitem" onClick={onDelete}>Delete</button>}
                  {canDelete && isPosted(r) && <span className="menu-note">Posted to GL – reverse instead of deleting</span>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {!printing && <>
        <div className="record-summary">
          {keys.map((k) => <div key={k}><small>{LABELS[k] || label(k.replace(/Minor$/, "").replace(/Id$/, ""))}</small><span>{show(k, r[k])}</span></div>)}
        </div>
        <div className="record-tabs" role="tablist">
          {[["details", lines.length || r.allocations?.length ? "Details" : ""], ["related", related.length ? `Related (${related.length})` : ""], ["gl", journals.length ? "GL entries" : ""], ["approval", approval ? "Approval" : ""], ["files", `Attachments${fileCount ? ` (${fileCount})` : ""}`]].filter(([, l]) => l).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {tab === "details" && lines.length > 0 && (
          <div className="table-scroll"><table className="data-table record-lines">
            <thead><tr><th>#</th><th>Item</th><th>Description</th><th className="num">Quantity</th>{orderish && <th className="num">{r.kind === "PURCHASE" ? "Received" : "Invoiced"}</th>}{orderish && <th className="num">Remaining</th>}{lines[0]?.stockDeferred !== undefined && <th className="num">Dispatched</th>}<th className="num">Unit price</th><th className="num">Discount</th><th className="num">Net</th><th className="num">Tax</th><th className="num">Total</th></tr></thead>
            <tbody>{lines.map((l: Row, i: number) => {
              const it = data.items?.find((x: Row) => x.id === l.itemId);
              const qty = l.quantity ?? (l.quantity4 != null ? l.quantity4 / 10000 : "");
              const done = r.kind === "PURCHASE" ? (data.fulfillments || []).filter((f: Row) => f.orderId === r.id).flatMap((f: Row) => f.lines).filter((x: Row) => x.orderLineIndex === i).reduce((n: number, x: Row) => n + x.quantity4, 0) / 10000 : (l.invoicedQuantity4 || 0) / 10000;
              return (
                <tr key={i}>
                  <td>{i + 1}</td><td>{it?.code || l.itemCode || ""}</td><td>{l.description || it?.name}</td>
                  <td className="num">{it?.itemType === "STOCK" ? <button className="link-btn" title="Stock availability" onClick={() => setAvail(it)}>{qty} {it.unitOfMeasure}</button> : `${qty} ${it?.unitOfMeasure || ""}`}</td>
                  {orderish && <td className="num">{q(done)}</td>}{orderish && <td className="num">{q(Number(qty) - done)}</td>}
                  {lines[0]?.stockDeferred !== undefined && <td className="num">{(l.dispatchedQuantity4 || 0) / 10000}</td>}
                  <td className="num">{l.unitPriceMinor != null ? money(l.unitPriceMinor, cur) : ""}</td><td className="num">{l.discountBasisPoints ? l.discountBasisPoints / 100 + "%" : ""}</td>
                  <td className="num">{l.netMinor != null ? money(l.netMinor, cur) : ""}</td><td className="num">{l.taxMinor != null ? money(l.taxMinor, cur) : ""}</td><td className="num">{l.totalMinor != null ? money(l.totalMinor, cur) : l.costMinor != null ? money(l.costMinor, cur) : ""}</td>
                </tr>
              );
            })}</tbody>
            {r.totalMinor != null && <tfoot><tr><td colSpan={6 + (orderish ? 2 : 0) + (lines[0]?.stockDeferred !== undefined ? 1 : 0)}>Total</td><td className="num">{money(r.netMinor ?? r.totalMinor, cur)}</td><td className="num">{money(r.taxMinor || 0, cur)}</td><td className="num">{money(r.totalMinor, cur)}</td></tr></tfoot>}
          </table></div>
        )}
        {tab === "details" && !lines.length && r.allocations?.length > 0 && (
          <table className="data-table record-lines"><thead><tr><th>Document</th><th>Tax invoice</th><th className="num">Applied</th></tr></thead>
            <tbody>{r.allocations.map((a: Row) => { const d = data.documents?.find((x: Row) => x.id === a.documentId); return <tr key={a.documentId}><td>{d ? <button className="link-btn" onClick={() => onOpen("documents", d)}>{d.number}</button> : a.documentId}</td><td>{d?.taxInvoiceNumber || "—"}</td><td className="num">{money(a.amountMinor, cur)}</td></tr>; })}</tbody></table>
        )}
        {tab === "approval" && approval}
        {tab === "files" && <Attachments kind={kind} id={r.id} company={company} canWrite={canAttach} />}
        {tab === "related" && (
          <table className="data-table record-lines"><thead><tr><th>Type</th><th>Number</th><th>Date</th><th>Status</th><th>Detail</th></tr></thead>
            <tbody>{related.map((x, i) => <tr key={i}><td>{x.label}</td><td><button className="link-btn" onClick={() => onOpen(x.kind, x.rec)}>{x.rec.number || x.rec.id}</button></td><td>{x.rec.date}</td><td>{x.rec.status}</td><td>{x.info}</td></tr>)}</tbody></table>
        )}
        {tab === "gl" && journals.map((j: Row) => (
          <div key={j.id} className="journal-block">
            <h4>Journal #{j.id} · {j.entryDate} · {j.memo}</h4>
            <table className="data-table compact"><thead><tr><th>Account</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
              <tbody>{j.lines.map((l: Row, i: number) => <tr key={i}><td>{name("accounts", l.accountId)}</td><td>{l.description || ""}</td><td className="num">{l.debitMinor ? money(l.debitMinor, company.baseCurrency) : ""}</td><td className="num">{l.creditMinor ? money(l.creditMinor, company.baseCurrency) : ""}</td></tr>)}</tbody></table>
          </div>
        ))}
      </>}
      {printing && (
        <div className="print-wrap">
          <div className="no-print print-bar"><button className="btn" onClick={() => window.print()}>Print / save PDF</button><button className="btn secondary" onClick={() => setPrinting(false)}>Close preview</button></div>
          {kind === "documents" && <DocumentPrint record={r} company={company} data={data} />}
          {kind === "settlements" && <PaymentPrint record={r} company={company} data={data} />}
          {kind === "credits" && <CreditPrint record={r} company={company} data={data} />}
          {kind === "dispatches" && <DeliveryNote record={r} company={company} data={data} />}
        </div>
      )}
      {avail && <AvailabilityDialog data={data} item={avail} onClose={() => setAvail(null)} />}
    </div>
  );
}
