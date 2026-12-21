// KRUXUS 1.6 transaction screens: receipts/payments with allocation and prepayments,
// credit/prepayment applications, bill from GRN, production batches, GIN dispatch,
// control settings and the month-end close checklist.
import React, { useEffect, useMemo, useState } from "react";
import { api, day, minor, money, Row } from "./client";

type Perform = (path: string, body: Row, method?: string) => Promise<any>;
type Props = { data: Row; company: Row; perform: Perform; onDone: (r?: any) => void; onCancel: () => void; preset?: Row };
const cur = (company: Row) => company?.baseCurrency || "LKR";
const fmt = (n: any, company: Row) => money(n, cur(company));
const num4 = (q4: number) => Math.round(q4) / 10000;
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

function Header({ title, onCancel, hint }: { title: string; onCancel: () => void; hint?: string }) {
  return (
    <>
      <div className="page-header form-header">
        <h2>{title}</h2>
        <button type="button" className="btn secondary" onClick={onCancel}>Cancel</button>
      </div>
    </>
  );
}
function useSubmit(onDone: (r?: any) => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (work: () => Promise<any>) => {
    setBusy(true); setError("");
    try { onDone(await work()); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return { busy, error, run };
}
const Field = ({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) => (
  <label><span>{label}</span>{children}</label>
);

// ---------------- Receipts (AR) and payments (AP) ----------------
export function SettlementForm({ data, company, perform, onDone, onCancel, preset }: Props & { kind: "AR_RECEIPT" | "AP_PAYMENT" }) {
  const kind = (preset?.kind || "AR_RECEIPT") as string, ar = kind === "AR_RECEIPT";
  const parties: Row[] = (data[ar ? "customers" : "suppliers"] || []).filter((p: Row) => p.isActive !== false);
  const cashAccounts: Row[] = (data.accounts || []).filter((a: Row) => a.isCashAccount && a.isActive !== false).sort((a: Row, b: Row) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
  const [v, setV] = useState<Row>({ partyId: preset?.partyId || "", date: day(), cashAccountId: cashAccounts[0]?.id || "", paymentMethod: ar ? "CASH" : "TRANSFER", amount: "", bankRef: "", chequeNumber: "", draweeBankCode: "", reference: "", memo: "", withholding: "", withholdingAccountId: "" });
  const [alloc, setAlloc] = useState<Row>({});
  const [moreOpts, setMoreOpts] = useState(false);
  const { busy, error, run } = useSubmit(onDone);
  const open: Row[] = useMemo(() => (data.documents || []).filter((d: Row) => d.status === "POSTED" && d.kind === (ar ? "AR_INVOICE" : "AP_BILL") && d.partyId === Number(v.partyId) && d.outstandingMinor > 0 && (!d.currencyCode || d.currencyCode === cur(company))).sort((a: Row, b: Row) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date)), [data.documents, v.partyId]);
  const credits = (data.credits || []).filter((c: Row) => c.kind === (ar ? "AR_CREDIT" : "AP_CREDIT") && c.partyId === Number(v.partyId) && c.availableMinor > 0);
  const advances = (data.advances || []).filter((c: Row) => c.kind === (ar ? "AR_ADVANCE" : "AP_ADVANCE") && c.partyId === Number(v.partyId) && c.availableMinor > 0 && c.status !== "REVERSED");
  const bank = (data.bankAccounts || []).find((b: Row) => b.glAccountId === Number(v.cashAccountId));
  const generated = !ar && (["TRANSFER", "CHEQUE", "DIRECT_DEBIT"].includes(v.paymentMethod)) || v.paymentMethod === "DIRECT_DEBIT";
  const needsRef = !!bank && !generated && !(ar && v.paymentMethod === "CHEQUE");
  const allocated = Object.values(alloc).reduce((n: number, x: any) => n + (Number(x) > 0 ? Math.round(Number(x) * 100) : 0), 0);
  const received = v.amount === "" ? allocated : Math.round(Number(v.amount) * 100);
  const unapplied = received - allocated;
  const autoAllocate = () => {
    let left = v.amount === "" ? open.reduce((n, d) => n + d.outstandingMinor, 0) : Math.round(Number(v.amount) * 100);
    const next: Row = {};
    for (const d of open) { if (left <= 0) break; const take = Math.min(left, d.outstandingMinor); next[d.id] = (take / 100).toFixed(2); left -= take; }
    setAlloc(next);
    if (v.amount === "") setV({ ...v, amount: (open.reduce((n, d) => n + Number(next[d.id] || 0) * 100, 0) / 100).toFixed(2) });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (!v.partyId) throw Error(`Choose the ${ar ? "customer" : "supplier"}`);
      if (unapplied < 0) throw Error("Allocated amounts are more than the amount " + (ar ? "received" : "paid"));
      if (received <= 0) throw Error("Enter the amount " + (ar ? "received" : "paid"));
      const body: Row = {
        kind, partyId: Number(v.partyId), date: v.date, cashAccountId: Number(v.cashAccountId), paymentMethod: bank ? v.paymentMethod : v.paymentMethod === "CASH" ? "CASH" : v.paymentMethod,
        amountMinor: received, reference: v.reference, memo: v.memo, ...(v.number ? { number: v.number } : {}),
        allocations: Object.entries(alloc).filter(([, x]) => Number(x) > 0).map(([id, x]) => ({ documentId: Number(id), amountMinor: minor(x) })),
      };
      if (needsRef || (ar && v.paymentMethod === "CHEQUE")) body.bankRef = v.bankRef;
      if (ar && v.paymentMethod === "CHEQUE") { body.chequeNumber = v.chequeNumber; body.draweeBankCode = v.draweeBankCode; }
      if (Number(v.withholding) > 0) { body.withholdingMinor = minor(v.withholding); body.withholdingAccountId = Number(v.withholdingAccountId); }
      return perform("/data/settlements", body);
    });
  };
  return (
    <form className="card editor" onSubmit={submit}>
      <Header title={ar ? "New receipt (AR)" : "New payment (AP)"} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label={ar ? "Customer" : "Supplier"}>
            <select aria-label="Party" required value={v.partyId} onChange={(e) => { setV({ ...v, partyId: e.target.value }); setAlloc({}); }}>
              <option value="">Choose…</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
            </select>
          </Field>
          <Field label="Date"><input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          <Field label={ar ? "Deposit to (cash / bank)" : "Pay from (cash / bank)"}>
            <select aria-label="Cash account" required value={v.cashAccountId} onChange={(e) => setV({ ...v, cashAccountId: e.target.value })}>
              {cashAccounts.map((a) => { const b = (data.bankAccounts || []).find((x: Row) => x.glAccountId === a.id); return <option key={a.id} value={a.id}>{a.code} — {b ? `${b.name} (bank)` : a.name}</option>; })}
            </select>
          </Field>
          <Field label="Payment method">
            <select aria-label="Payment method" value={v.paymentMethod} onChange={(e) => setV({ ...v, paymentMethod: e.target.value })}>
              {(bank ? ["TRANSFER", "CHEQUE", "CARD", "CASH_DEPOSIT", "DIRECT_DEBIT"] : ["CASH", "CARD", "TRANSFER"]).map((m) => <option key={m}>{m}</option>)}
            </select>
          </Field>
          <Field label={ar ? "Amount received" : "Amount paid"}>
            <input aria-label="Amount" type="number" min="0" step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
          </Field>
          {needsRef && <Field label="Bank reference"><input aria-label="Bank reference" required value={v.bankRef} onChange={(e) => setV({ ...v, bankRef: e.target.value })} /></Field>}
          {ar && v.paymentMethod === "CHEQUE" && <>
            <Field label="Cheque number (6 digits)"><input aria-label="Cheque number" required pattern="\d{6}" value={v.chequeNumber} onChange={(e) => setV({ ...v, chequeNumber: e.target.value })} /></Field>
            <Field label="Drawee bank code"><input aria-label="Drawee bank code" required value={v.draweeBankCode} onChange={(e) => setV({ ...v, draweeBankCode: e.target.value.toUpperCase() })} /></Field>
          </>}
          {preset?.__manual && <Field label="Document number"><input aria-label="Document number" required value={v.number || ""} onChange={(e) => setV({ ...v, number: e.target.value })} /></Field>}
          {!moreOpts && <button type="button" className="link-btn more-toggle" onClick={() => setMoreOpts(true)}>+ Reference, memo, withholding tax</button>}
          {moreOpts && <>
          <Field label="Reference"><input aria-label="Reference" value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} /></Field>
          <Field label="Memo"><input aria-label="Memo" value={v.memo} onChange={(e) => setV({ ...v, memo: e.target.value })} /></Field>
          <Field label="Withholding tax"><input aria-label="Withholding" type="number" min="0" step="0.01" value={v.withholding} onChange={(e) => setV({ ...v, withholding: e.target.value })} /></Field>
          {Number(v.withholding) > 0 && <Field label="Withholding account"><select aria-label="Withholding account" required value={v.withholdingAccountId} onChange={(e) => setV({ ...v, withholdingAccountId: e.target.value })}><option value="">Choose…</option>{(data.accounts || []).filter((a: Row) => a.accountType === (ar ? "ASSET" : "LIABILITY")).map((a: Row) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}</select></Field>}
          </>}
        </div>
        <div className="alloc-head">
          <h3>Open {ar ? "invoices and debit memos" : "bills"}</h3>
          <div className="record-actions">
            <button type="button" className="btn secondary" disabled={!open.length} onClick={autoAllocate}>Auto-allocate oldest first</button>
            <button type="button" className="btn secondary" onClick={() => setAlloc({})}>Clear</button>
          </div>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Number</th><th>Type</th><th>Date</th><th>Due</th><th className="num">Total</th><th className="num">Balance</th><th className="num">Allocate</th></tr></thead>
            <tbody>
              {open.map((d) => (
                <tr key={d.id} className={d.dueDate < v.date ? "overdue-row" : ""}>
                  <td>{d.number}</td><td>{(d.docType || (ar ? "INVOICE" : "BILL")).replace("_", " ")}</td><td>{d.date}</td><td>{d.dueDate}</td>
                  <td className="num">{fmt(d.totalMinor, company)}</td><td className="num">{fmt(d.outstandingMinor, company)}</td>
                  <td className="num"><input aria-label={`Allocate ${d.number}`} type="number" min="0" step="0.01" max={d.outstandingMinor / 100} value={alloc[d.id] || ""} onChange={(e) => setAlloc({ ...alloc, [d.id]: e.target.value })} />
                    <button type="button" className="link-btn" onClick={() => setAlloc({ ...alloc, [d.id]: (d.outstandingMinor / 100).toFixed(2) })}>Full</button></td>
                </tr>
              ))}
              {!open.length && <tr><td colSpan={7}>{v.partyId ? "No open documents. The full amount will be saved as a prepayment." : `Choose a ${ar ? "customer" : "supplier"} to see open documents.`}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="alloc-summary">
          <div><small>{ar ? "Received" : "Paid"}</small><strong>{fmt(received, company)}</strong></div>
          <div><small>Allocated</small><strong>{fmt(allocated, company)}</strong></div>
          <div className={unapplied < 0 ? "bad" : unapplied > 0 ? "warn" : ""}><small>{unapplied < 0 ? "Over-allocated" : "Unapplied → prepayment"}</small><strong>{fmt(Math.abs(unapplied), company)}</strong></div>
        </div>
        {(credits.length > 0 || advances.length > 0) && (
          <p className="notice">Unapplied credits and prepayments: {fmt([...credits, ...advances].reduce((n: number, x: Row) => n + x.availableMinor, 0), company)} · <a href={ar ? "#ar-apply" : "#ap-apply"}>Apply</a></p>
        )}
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy || unapplied < 0}>{busy ? "Saving…" : `Post ${ar ? "receipt" : "payment"}`}</button>
    </form>
  );
}

// ---------------- Apply credit memos / prepayments to open documents ----------------
export function ApplyForm({ data, company, perform, onDone, onCancel, preset }: Props) {
  const ar = preset?.kind !== "AP";
  const parties: Row[] = data[ar ? "customers" : "suppliers"] || [];
  const [partyId, setPartyId] = useState(preset?.partyId || ""), [date, setDate] = useState(day());
  const [lines, setLines] = useState<Row[]>([]);
  const { busy, error, run } = useSubmit(onDone);
  const sources: Row[] = [
    ...(data.credits || []).filter((c: Row) => c.kind === (ar ? "AR_CREDIT" : "AP_CREDIT") && c.partyId === Number(partyId) && c.availableMinor > 0).map((c: Row) => ({ key: "credit:" + c.id, type: "credit", id: c.id, number: c.number, label: `${c.number} ${ar ? "credit memo" : "debit memo"}`, availableMinor: c.availableMinor, date: c.date })),
    ...(data.advances || []).filter((c: Row) => c.kind === (ar ? "AR_ADVANCE" : "AP_ADVANCE") && c.partyId === Number(partyId) && c.availableMinor > 0 && c.status !== "REVERSED").map((c: Row) => ({ key: "advance:" + c.id, type: "advance", id: c.id, number: c.number, label: `${c.number} prepayment`, availableMinor: c.availableMinor, date: c.date })),
  ];
  const docs: Row[] = (data.documents || []).filter((d: Row) => d.status === "POSTED" && d.kind === (ar ? "AR_INVOICE" : "AP_BILL") && d.partyId === Number(partyId) && d.outstandingMinor > 0).sort((a: Row, b: Row) => a.date.localeCompare(b.date));
  const auto = () => {
    const out: Row[] = [];
    const bal = new Map(docs.map((d) => [d.id, d.outstandingMinor]));
    for (const s of sources) {
      let left = s.availableMinor;
      for (const d of docs) {
        const b = bal.get(d.id) || 0; if (!left) break; if (!b) continue;
        const take = Math.min(left, b);
        out.push({ source: s.key, documentId: String(d.id), amount: (take / 100).toFixed(2) });
        bal.set(d.id, b - take); left -= take;
      }
    }
    setLines(out);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => perform("/workflows/apply", {
      kind: ar ? "AR" : "AP", partyId: Number(partyId), date,
      applications: lines.filter((l) => Number(l.amount) > 0).map((l) => { const [sourceType, sourceId] = l.source.split(":"); return { sourceType, sourceId: Number(sourceId), documentId: Number(l.documentId), amountMinor: minor(l.amount) }; }),
    }));
  };
  return (
    <form className="card editor" onSubmit={submit}>
      <Header title={ar ? "Apply credit memos and prepayments (AR)" : "Apply debit memos and prepayments (AP)"} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label={ar ? "Customer" : "Supplier"}><select aria-label="Party" required value={partyId} onChange={(e) => { setPartyId(e.target.value); setLines([]); }}><option value="">Choose…</option>{parties.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}</select></Field>
          <Field label="Application date"><input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <div className="two-col">
          <div><h3>Available</h3><ul className="plain-list">{sources.map((s) => <li key={s.key}>{s.label} · {s.date} · <strong>{fmt(s.availableMinor, company)}</strong></li>)}{!sources.length && <li className="muted">Nothing available to apply.</li>}</ul></div>
          <div><h3>Open documents</h3><ul className="plain-list">{docs.map((d) => <li key={d.id}>{d.number} · due {d.dueDate} · <strong>{fmt(d.outstandingMinor, company)}</strong></li>)}{!docs.length && <li className="muted">No open documents.</li>}</ul></div>
        </div>
        <div className="alloc-head"><h3>Applications</h3><div className="record-actions"><button type="button" className="btn secondary" disabled={!sources.length || !docs.length} onClick={auto}>Auto-apply oldest first</button><button type="button" className="btn secondary" onClick={() => setLines([...lines, { source: sources[0]?.key || "", documentId: String(docs[0]?.id || ""), amount: "" }])}>Add line</button></div></div>
        <table className="data-table"><thead><tr><th>From</th><th>To document</th><th className="num">Amount</th><th /></tr></thead><tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><select aria-label={`Source ${i + 1}`} value={l.source} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, source: e.target.value } : x)))}>{sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></td>
              <td><select aria-label={`Document ${i + 1}`} value={l.documentId} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, documentId: e.target.value } : x)))}>{docs.map((d) => <option key={d.id} value={d.id}>{d.number}</option>)}</select></td>
              <td className="num"><input aria-label={`Amount ${i + 1}`} type="number" min="0" step="0.01" value={l.amount} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, amount: e.target.value } : x)))} /></td>
              <td><button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</button></td>
            </tr>
          ))}
          {!lines.length && <tr><td colSpan={4} className="muted">Use auto-apply or add a line.</td></tr>}
        </tbody></table>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy || !lines.length}>{busy ? "Applying…" : "Apply"}</button>
    </form>
  );
}

// ---------------- Supplier bill from GRN ----------------
export function BillFromGrnForm({ data, company, perform, onDone, onCancel, preset }: Props) {
  const grns: Row[] = (data.fulfillments || []).filter((g: Row) => g.kind === "AP_RECEIPT" && g.billingStatus === "UNBILLED");
  const first = grns.find((g) => g.id === Number(preset?.fulfillmentId));
  const [partyId, setPartyId] = useState(first ? String(first.partyId) : "");
  const [picked, setPicked] = useState<number[]>(first ? [first.id] : []);
  const supplier = (data.suppliers || []).find((s: Row) => s.id === Number(partyId));
  const [v, setV] = useState<Row>({ externalRef: "", supplierInvoiceDate: day(), date: day(), dueDate: "", post: true });
  const { busy, error, run } = useSubmit(onDone);
  const list = grns.filter((g) => g.partyId === Number(partyId));
  const total = list.filter((g) => picked.includes(g.id)).reduce((n, g) => n + g.lines.reduce((m: number, l: Row) => m + l.totalMinor, 0), 0);
  const due = v.dueDate || addDays(v.date, supplier?.termsDays || 0);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/workflows/bill-from-grn", { fulfillmentIds: picked, externalRef: v.externalRef, supplierInvoiceDate: v.supplierInvoiceDate, date: v.date, dueDate: due, post: v.post })); }}>
      <Header title="Supplier bill from GRN" onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Supplier"><select aria-label="Supplier" required value={partyId} onChange={(e) => { setPartyId(e.target.value); setPicked([]); }}><option value="">Choose…</option>{[...new Set(grns.map((g) => g.partyId))].map((id) => { const s = (data.suppliers || []).find((x: Row) => x.id === id); return <option key={id} value={id}>{s?.code} — {s?.name}</option>; })}</select></Field>
          <Field label="Supplier invoice number"><input aria-label="Supplier invoice number" required value={v.externalRef} onChange={(e) => setV({ ...v, externalRef: e.target.value })} /></Field>
          <Field label="Supplier invoice date"><input type="date" required value={v.supplierInvoiceDate} onChange={(e) => setV({ ...v, supplierInvoiceDate: e.target.value })} /></Field>
          <Field label="Posting date"><input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          <Field label="Due date"><input type="date" value={due} onChange={(e) => setV({ ...v, dueDate: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={v.post} onChange={(e) => setV({ ...v, post: e.target.checked })} /><span>Post the bill now</span></label>
        </div>
        <h3>Unbilled GRNs</h3>
        <table className="data-table"><thead><tr><th /><th>GRN</th><th>Date</th><th>PO</th><th>Lines</th><th className="num">Value incl. tax</th></tr></thead><tbody>
          {list.map((g) => (
            <tr key={g.id}><td><input type="checkbox" aria-label={`Select ${g.number}`} checked={picked.includes(g.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, g.id] : picked.filter((x) => x !== g.id))} /></td>
              <td>{g.number || g.id}</td><td>{g.date}</td><td>{g.orderNumber || ""}</td><td>{g.lines.map((l: Row) => `${l.description} ${l.quantity}`).join("; ")}</td><td className="num">{fmt(g.lines.reduce((m: number, l: Row) => m + l.totalMinor, 0), company)}</td></tr>
          ))}
          {!list.length && <tr><td colSpan={6} className="muted">{partyId ? "No unbilled GRNs for this supplier." : "Choose a supplier."}</td></tr>}
        </tbody></table>
        <p className="total-line">Bill total: <strong>{fmt(total, company)}</strong></p>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy || !picked.length}>{busy ? "Saving…" : v.post ? "Create and post bill" : "Create draft bill"}</button>
    </form>
  );
}

// ---------------- Production batch (create) ----------------
const onHand = (data: Row, itemId: any, warehouseId: any) => (data.stocks || []).filter((s: Row) => s.itemId === Number(itemId) && (!warehouseId || s.warehouseId === Number(warehouseId))).reduce((n: number, s: Row) => n + s.quantity4, 0) / 10000;
export function BatchForm({ data, company, perform, onDone, onCancel }: Props) {
  const fgs = (data.items || []).filter((i: Row) => i.itemType === "STOCK" && i.isActive !== false && i.itemClass !== "RAW_MATERIAL");
  const rms = (data.items || []).filter((i: Row) => i.itemType === "STOCK" && i.isActive !== false);
  const boms = (data.boms || []).filter((b: Row) => b.isActive !== false);
  const rmStore = (data.warehouses || []).find((w: Row) => w.storeType === "RAW_MATERIAL") || data.warehouses?.[0];
  const [v, setV] = useState<Row>({ date: day(), fgItemId: "", plannedPacks: "", notes: "" });
  const [lines, setLines] = useState<Row[]>([{ itemId: "", warehouseId: rmStore?.id || "", quantity: "" }]);
  const { busy, error, run } = useSubmit(onDone);
  const loadBom = (id: string, planned = v.plannedPacks) => {
    const b = boms.find((x: Row) => x.id === Number(id));
    if (!b) return;
    const factor = Number(planned || b.outputQuantity) / (b.outputQuantity || 1);
    setV((x) => ({ ...x, bomId: id, fgItemId: String(b.itemId), plannedPacks: String(planned || b.outputQuantity) }));
    setLines(b.components.filter((c: Row) => c.stage !== "COMPLETION").map((c: Row) => ({ itemId: String(c.itemId), warehouseId: rmStore?.id || "", quantity: String(Math.round(c.quantity * factor * 10000) / 10000) })));
  };
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/data/productionBatches", { ...v, bomId: v.bomId ? Number(v.bomId) : null, plannedPacks: Number(v.plannedPacks || 0), fgItemId: Number(v.fgItemId), rmLines: lines.filter((l) => l.itemId).map((l) => ({ itemId: Number(l.itemId), warehouseId: Number(l.warehouseId), quantity: String(l.quantity) })) })); }}>
      <Header title="New production order" onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Date"><input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          {boms.length > 0 && <Field label="Bill of materials"><select aria-label="Bill of materials" value={v.bomId || ""} onChange={(e) => loadBom(e.target.value)}><option value="">None</option>{boms.map((b: Row) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}</select></Field>}
          <Field label="Item to produce"><select aria-label="Finished good" required value={v.fgItemId} onChange={(e) => setV({ ...v, fgItemId: e.target.value })}><option value="">Choose…</option>{fgs.map((i: Row) => <option key={i.id} value={i.id}>{i.code} — {i.name}</option>)}</select></Field>
          <Field label="Planned quantity"><input type="number" min="0" value={v.plannedPacks} onChange={(e) => { setV({ ...v, plannedPacks: e.target.value }); if (v.bomId) loadBom(v.bomId, e.target.value); }} /></Field>
          <Field label="Notes"><input value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
        </div>
        <h3>Materials</h3>
        <table className="data-table"><thead><tr><th>Item</th><th>From store</th><th className="num">Quantity</th><th>UOM</th><th className="num">On hand</th><th /></tr></thead><tbody>
          {lines.map((l, i) => { const it = rms.find((x: Row) => x.id === Number(l.itemId)); return (
            <tr key={i}>
              <td><select aria-label={`Raw material ${i + 1}`} value={l.itemId} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, itemId: e.target.value } : x)))}><option value="">Choose…</option>{rms.map((x: Row) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></td>
              <td><select aria-label={`Store ${i + 1}`} value={l.warehouseId} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, warehouseId: e.target.value } : x)))}>{(data.warehouses || []).map((w: Row) => <option key={w.id} value={w.id}>{w.code}</option>)}</select></td>
              <td className="num"><input aria-label={`Quantity ${i + 1}`} type="number" min="0" step="0.0001" value={l.quantity} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, quantity: e.target.value } : x)))} /></td>
              <td>{it?.unitOfMeasure}</td><td className="num">{l.itemId ? onHand(data, l.itemId, l.warehouseId) : ""}</td>
              <td><button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</button></td>
            </tr>); })}
        </tbody></table>
        <button type="button" className="btn secondary" onClick={() => setLines([...lines, { itemId: "", warehouseId: rmStore?.id || "", quantity: "" }])}>Add material</button>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Saving…" : "Save production order"}</button>
    </form>
  );
}

// ---------------- Production batch (complete) ----------------
export function BatchComplete({ data, company, perform, onDone, onCancel, preset }: Props) {
  const pb: Row = preset || {};
  const fg = (data.items || []).find((i: Row) => i.id === pb.fgItemId) || {};
  const fgStore = (data.warehouses || []).find((w: Row) => w.storeType === "FINISHED_GOODS") || data.warehouses?.[0];
  const packStore = (data.warehouses || []).find((w: Row) => w.storeType === "RAW_MATERIAL") || data.warehouses?.[0];
  const packing = (data.items || []).filter((i: Row) => i.itemType === "STOCK" && i.isActive !== false && i.id !== pb.fgItemId);
  const bom = (data.boms || []).find((b: Row) => b.id === pb.bomId);
  const [v, setV] = useState<Row>({ date: day(), packsProduced: pb.plannedPacks ? String(pb.plannedPacks) : "", wastageKg: "", conversion: "", outputWarehouseId: fgStore?.id || "", expiryDate: "", varianceReason: "" });
  const [lines, setLines] = useState<Row[]>(bom ? bom.components.filter((c: Row) => c.stage === "COMPLETION").map((c: Row) => ({ itemId: c.itemId, warehouseId: packStore?.id, quantity: String(Math.round(c.quantity * (Number(pb.plannedPacks || bom.outputQuantity) / bom.outputQuantity) * 10000) / 10000) })) : []);
  const { busy, error, run } = useSubmit(onDone);
  const uom = (data.unitsOfMeasure || []).find((u: Row) => u.code === fg.unitOfMeasure);
  const packKg = uom?.uomType === "WEIGHT" ? uom.factor || 1 : (fg.packWeight || 0) * (fg.packWeightUom === "KG" ? 1 : 0.001);
  const outKg = Number(v.packsProduced || 0) * packKg, waste = Number(v.wastageKg || 0), issued = pb.issuedKg || 0;
  const weighed = v.wastageKg !== "" && outKg > 0 && issued > 0;
  const unaccounted = weighed ? Math.round((issued - outKg - waste) * 1000) / 1000 : 0;
  const pct = (x: number) => (issued ? ((x / issued) * 100).toFixed(1) + "%" : "–");
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform(`/actions/productionBatches/${pb.id}/complete`, { ...v, quantityProduced: v.packsProduced, wastageKg: v.wastageKg === "" ? undefined : Number(v.wastageKg), conversionCostMinor: v.conversion ? minor(v.conversion) : 0, outputWarehouseId: Number(v.outputWarehouseId), packingLines: lines.filter((l) => l.itemId && Number(l.quantity) > 0).map((l) => ({ itemId: Number(l.itemId), warehouseId: Number(l.warehouseId), quantity: String(l.quantity) })) })); }}>
      <Header title={`Complete ${pb.number} · ${fg.code || ""}`} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Completion date"><input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          <Field label={`Quantity produced (${fg.unitOfMeasure || ""})`}><input aria-label="Packs produced" type="number" min="0" step="0.0001" required value={v.packsProduced} onChange={(e) => setV({ ...v, packsProduced: e.target.value })} /></Field>
          <Field label="Scrap / wastage (kg, optional)"><input aria-label="Wastage kg" type="number" min="0" step="0.001" value={v.wastageKg} onChange={(e) => setV({ ...v, wastageKg: e.target.value })} /></Field>
          <Field label={`Labour & overhead (${cur(company)}, optional)`}><input aria-label="Labour and overhead" type="number" min="0" step="0.01" value={v.conversion} onChange={(e) => setV({ ...v, conversion: e.target.value })} /></Field>
          <Field label="Finished goods store"><select aria-label="Output store" value={v.outputWarehouseId} onChange={(e) => setV({ ...v, outputWarehouseId: e.target.value })}>{(data.warehouses || []).map((w: Row) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}</select></Field>
          <Field label="Expiry date" hint={fg.shelfLifeDays ? `Blank = completion date + ${fg.shelfLifeDays} days` : "Optional"}><input type="date" value={v.expiryDate} onChange={(e) => setV({ ...v, expiryDate: e.target.value })} /></Field>
        </div>
        <div className="batch-check">
          <div><small>Material cost</small><strong>{fmt(pb.rmCostMinor, company)}</strong></div>
          {issued > 0 && <div><small>Material issued</small><strong>{issued.toFixed(3)} kg</strong></div>}
          {outKg > 0 && <div><small>Output</small><strong>{outKg.toFixed(3)} kg</strong></div>}
          {weighed && <div className={Math.abs(unaccounted) >= 0.001 ? "bad" : "good"}><small>Unaccounted</small><strong>{unaccounted.toFixed(3)} kg</strong></div>}
          {weighed && <div><small>Yield</small><strong>{pct(outKg)}</strong></div>}
          {weighed && <div><small>Scrap %</small><strong>{pct(waste)}</strong></div>}
        </div>
        {weighed && Math.abs(unaccounted) >= 0.001 && <Field label="Variance reason"><textarea aria-label="Variance reason" value={v.varianceReason} onChange={(e) => setV({ ...v, varianceReason: e.target.value })} /></Field>}
        <h3>Components used at completion</h3>
        <table className="data-table"><thead><tr><th>Item</th><th>Store</th><th className="num">Quantity</th><th /></tr></thead><tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><select aria-label={`Packing item ${i + 1}`} value={l.itemId} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, itemId: e.target.value } : x)))}><option value="">Choose…</option>{packing.map((x: Row) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></td>
              <td><select aria-label={`Packing store ${i + 1}`} value={l.warehouseId} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, warehouseId: e.target.value } : x)))}>{(data.warehouses || []).map((w: Row) => <option key={w.id} value={w.id}>{w.code}</option>)}</select></td>
              <td className="num"><input aria-label={`Packing quantity ${i + 1}`} type="number" min="0" value={l.quantity} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, quantity: e.target.value } : x)))} /></td>
              <td><button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</button></td>
            </tr>
          ))}
        </tbody></table>
        <button type="button" className="btn secondary" onClick={() => setLines([...lines, { itemId: "", warehouseId: packStore?.id, quantity: v.packsProduced }])}>Add component</button>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Posting…" : "Complete and post"}</button>
    </form>
  );
}

// ---------------- GIN against a sales invoice ----------------
export function DispatchForm({ data, company, perform, onDone, onCancel, preset }: Props) {
  const invoices: Row[] = (data.documents || []).filter((d: Row) => d.kind === "AR_INVOICE" && d.status === "POSTED" && ["PENDING", "PARTIAL"].includes(d.dispatchStatus));
  const [documentId, setDocumentId] = useState(String(preset?.documentId || invoices[0]?.id || ""));
  const inv = invoices.find((d) => d.id === Number(documentId));
  const [v, setV] = useState<Row>({ date: day(), warehouseId: "", vehicle: "", notes: "" });
  const rem = (l: Row) => Math.max(0, l.quantity4 - (l.dispatchedQuantity4 || 0) - (l.creditedQuantity4 || 0));
  const [qty, setQty] = useState<Row>({});
  useEffect(() => { if (inv) { setQty(Object.fromEntries(inv.lines.map((l: Row, i: number) => [i, l.stockDeferred ? String(rem(l) / 10000) : "0"]))); setV((x) => ({ ...x, warehouseId: String(inv.warehouseId) })); } }, [documentId]);
  const { busy, error, run } = useSubmit(onDone);
  const customer = inv && (data.customers || []).find((c: Row) => c.id === inv.partyId);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/data/dispatches", { documentId: Number(documentId), date: v.date, warehouseId: Number(v.warehouseId), vehicle: v.vehicle, notes: v.notes, lines: Object.entries(qty).filter(([, q]) => Number(q) > 0).map(([i, q]) => ({ lineIndex: Number(i), quantity: String(q) })) })); }}>
      <Header title="Goods issue note (GIN)" onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Sales invoice"><select aria-label="Sales invoice" required value={documentId} onChange={(e) => setDocumentId(e.target.value)}><option value="">Choose…</option>{invoices.map((d) => <option key={d.id} value={d.id}>{d.number} — {(data.customers || []).find((c: Row) => c.id === d.partyId)?.name} ({d.dispatchStatus})</option>)}</select></Field>
          <Field label="GIN date"><input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          <Field label="Issue from store"><select aria-label="Store" value={v.warehouseId} onChange={(e) => setV({ ...v, warehouseId: e.target.value })}>{(data.warehouses || []).map((w: Row) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}</select></Field>
          <Field label="Vehicle / driver"><input value={v.vehicle} onChange={(e) => setV({ ...v, vehicle: e.target.value })} /></Field>
          <Field label="Notes"><input value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
        </div>
        {inv && <p className="muted">Customer: <strong>{customer?.name}</strong> · {customer?.address}</p>}
        <table className="data-table"><thead><tr><th>Item</th><th className="num">Invoiced</th><th className="num">Dispatched</th><th className="num">To dispatch</th><th className="num">On hand</th><th className="num">Dispatch now</th></tr></thead><tbody>
          {inv?.lines.map((l: Row, i: number) => l.stockDeferred && (
            <tr key={i}><td>{l.description}</td><td className="num">{l.quantity}</td><td className="num">{num4(l.dispatchedQuantity4 || 0)}</td><td className="num">{num4(rem(l))}</td><td className="num">{onHand(data, l.itemId, v.warehouseId)}</td>
              <td className="num"><input aria-label={`Dispatch quantity ${i + 1}`} type="number" min="0" max={rem(l) / 10000} step="0.0001" value={qty[i] || ""} onChange={(e) => setQty({ ...qty, [i]: e.target.value })} /></td></tr>
          ))}
          {!inv && <tr><td colSpan={6} className="muted">{invoices.length ? "Choose an invoice." : "Every posted invoice has been dispatched."}</td></tr>}
        </tbody></table>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy || !inv}>{busy ? "Posting…" : "Post GIN"}</button>
    </form>
  );
}
export function DeliveryNote({ record: r, company, data }: { record: Row; company: Row; data: Row }) {
  const c = (data.customers || []).find((x: Row) => x.id === r.partyId);
  return (
    <section id="document-print" className="invoice-print">
      <div className="invoice-heading"><div><h1>{company.name}</h1><p>{company.address}<br />{company.phone}</p></div><div><h2>DELIVERY NOTE / GIN</h2><strong>{r.number}</strong><p>Date: {r.date}<br />Invoice: {r.invoiceNumber}<br />Vehicle: {r.vehicle || "—"}</p></div></div>
      <p><strong>{c?.name}</strong><br />{c?.address}</p>
      <table className="data-table"><thead><tr><th>Item</th><th>Description</th><th className="num">Quantity</th><th>UOM</th><th>Batch</th></tr></thead><tbody>
        {r.lines.map((l: Row, i: number) => <tr key={i}><td>{l.itemCode}</td><td>{l.description}</td><td className="num">{l.quantity}</td><td>{l.unitOfMeasure}</td><td>{l.batches}</td></tr>)}
      </tbody></table>
      <div className="signatures"><span>Issued by</span><span>Driver</span><span>Received by (customer)</span></div>
      <button className="btn no-print" onClick={() => window.print()}>Print delivery note</button>
    </section>
  );
}

// ---------------- Control settings ----------------
const PROFILES: Record<string, string> = { GENERAL: "General trading", RETAIL: "Retail / shop", DISTRIBUTION: "Wholesale & distribution", MANUFACTURING: "Manufacturing", SERVICES: "Services" };
const FLAG_LABELS: [string, string][] = [["enableInventory", "Inventory & stores"], ["enableManufacturing", "Manufacturing (BOM, production orders)"], ["enableDispatch", "Goods issue notes (GIN) for dispatch"], ["enablePos", "Point of sale"], ["enableService", "Service jobs & repairs"], ["enableBatches", "Batch / lot tracking"]];
export function ControlSettings({ data, company, perform, isAdmin }: { data: Row; company: Row; perform: Perform; isAdmin?: boolean }) {
  const current = data.controlSettings?.[0] || {};
  const init = () => ({ businessType: current.businessType || "GENERAL", ...Object.fromEntries(FLAG_LABELS.map(([k]) => [k, current[k] ?? k !== "enableManufacturing"])), invoiceStockMode: current.invoiceStockMode || "ON_INVOICE", billFromGrn: current.billFromGrn !== false, creditLimitMode: current.creditLimitMode || "BLOCK", poLimit: current.poApprovalLimitMinor == null ? "" : String(current.poApprovalLimitMinor / 100), defaultCurrency: current.defaultCurrency || cur(company), defaultTaxRateId: current.defaultTaxRateId || "", placeOfSupply: current.placeOfSupply || "", invoiceFooter: current.invoiceFooter || "", priceCategories: (current.priceCategories || []).join(", "), customerCategories: (current.customerCategories || []).join(", "), jobCategories: (current.jobCategories || []).join(", "), projectBudgetControl: current.projectBudgetControl || "WARN", iouSettleDays: current.iouSettleDays ?? 14 });
  const [v, setV] = useState<Row>(init);
  const [msg, setMsg] = useState(""), [error, setError] = useState("");
  useEffect(() => setV(init()), [current.id, current.version]);
  const PRESET: Record<string, Row> = { GENERAL: { enableInventory: true, enableManufacturing: false, enablePos: false, enableService: false, enableDispatch: false, enableBatches: true }, RETAIL: { enableInventory: true, enableManufacturing: false, enablePos: true, enableService: false, enableDispatch: false, enableBatches: false }, DISTRIBUTION: { enableInventory: true, enableManufacturing: false, enablePos: false, enableService: false, enableDispatch: true, enableBatches: true }, MANUFACTURING: { enableInventory: true, enableManufacturing: true, enablePos: false, enableService: false, enableDispatch: true, enableBatches: true }, SERVICES: { enableInventory: false, enableManufacturing: false, enablePos: false, enableService: true, enableDispatch: false, enableBatches: false } };
  return (
    <form className="settings-form" onSubmit={async (e) => { e.preventDefault(); setMsg(""); setError(""); try { await perform("/erp/settings", { ...(current.id ? { version: current.version } : {}), ...v, invoiceStockMode: v.enableDispatch ? v.invoiceStockMode : "ON_INVOICE", poApprovalLimitMinor: v.poLimit === "" ? null : minor(v.poLimit) }); setMsg("Settings saved."); } catch (x: any) { setError(x.message); } }}>
      <section className="card editor">
        <h3>Business profile</h3>
        <div className="profile-picker">
          {Object.entries(PROFILES).map(([k, l]) => <button type="button" key={k} className={"profile " + (v.businessType === k ? "on" : "")} onClick={() => setV({ ...v, businessType: k, ...PRESET[k], invoiceStockMode: PRESET[k].enableDispatch ? "ON_GIN" : "ON_INVOICE" })}>{l}</button>)}
        </div>
        <div className="flag-grid">{FLAG_LABELS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={!!v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} /><span>{l}</span></label>)}
          <label className="check" title={isAdmin ? "Switches the Projects module on or off immediately" : "Only an administrator can change this"}><input type="checkbox" aria-label="Projects & job costing" checked={!!current.enableProjects} disabled={!isAdmin} onChange={async (e) => { setError(""); setMsg(""); try { await perform("/projects/activate", { enabled: e.target.checked }); setMsg(e.target.checked ? "Projects module activated. Give teams access in Administration › Team access guide." : "Projects module deactivated."); } catch (x: any) { setError(x.message); } }} /><span>Projects & job costing{isAdmin ? "" : " (administrator only)"}</span></label>
        </div>
      </section>
      <section className="card editor">
        <h3>Sales & purchasing</h3>
        <div className="editor-grid">
          {v.enableDispatch && <Field label="Stock leaves on"><select value={v.invoiceStockMode} onChange={(e) => setV({ ...v, invoiceStockMode: e.target.value })}><option value="ON_INVOICE">Invoice posting</option><option value="ON_GIN">Goods issue note (GIN)</option></select></Field>}
          <Field label="Supplier bills"><select value={v.billFromGrn ? "1" : "0"} onChange={(e) => setV({ ...v, billFromGrn: e.target.value === "1" })}><option value="1">Created from goods receipts</option><option value="0">Draft bill with every receipt</option></select></Field>
          <Field label="Credit limit"><select value={v.creditLimitMode} onChange={(e) => setV({ ...v, creditLimitMode: e.target.value })}><option value="BLOCK">Block (approver can override)</option><option value="WARN">Warn only</option></select></Field>
          <Field label={`PO / requisition approval limit (${cur(company)})`}><input type="number" min="0" step="0.01" placeholder="No limit" value={v.poLimit} onChange={(e) => setV({ ...v, poLimit: e.target.value })} /></Field>
          <Field label="Price categories"><input value={v.priceCategories} onChange={(e) => setV({ ...v, priceCategories: e.target.value })} /></Field>
          <Field label="Customer categories"><input value={v.customerCategories} onChange={(e) => setV({ ...v, customerCategories: e.target.value })} /></Field>
        </div>
      </section>
      <section className="card editor">
        <h3>Currency, tax & documents</h3>
        <div className="editor-grid">
          <Field label="Default currency"><select value={v.defaultCurrency} onChange={(e) => setV({ ...v, defaultCurrency: e.target.value })}>{(data.currencies || []).map((c: Row) => <option key={c.id} value={c.code}>{c.code} — {c.name}</option>)}</select></Field>
          <Field label="Default tax"><select value={v.defaultTaxRateId} onChange={(e) => setV({ ...v, defaultTaxRateId: e.target.value })}><option value="">None</option>{(data.taxRates || []).map((t: Row) => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}</select></Field>
          <Field label="Place of supply (printed)"><input value={v.placeOfSupply} onChange={(e) => setV({ ...v, placeOfSupply: e.target.value })} /></Field>
          <Field label="Invoice footer"><input value={v.invoiceFooter} onChange={(e) => setV({ ...v, invoiceFooter: e.target.value })} /></Field>
        </div>
        <p><a href="#sequences">Sequence numbering</a> · <a href="#companies">Company details & TIN</a></p>
      </section>
      <section className="card editor">
        <h3>Projects & job costing</h3>
        <p>{current.enableProjects ? "Active for users with Projects access." : "Not active."} {isAdmin ? "" : "Only an administrator can activate or deactivate this module."}</p>
        {isAdmin && <button type="button" className="btn secondary" onClick={async () => { setError(""); try { await perform("/projects/activate", { enabled: !current.enableProjects }); setMsg(current.enableProjects ? "Projects deactivated." : "Projects activated. Give teams access in the Team access guide."); } catch (x: any) { setError(x.message); } }}>{current.enableProjects ? "Deactivate Projects" : "Activate Projects module"}</button>}
        {current.enableProjects && <div className="editor-grid">
          <Field label="Budget control on job costs"><select value={v.projectBudgetControl} onChange={(e) => setV({ ...v, projectBudgetControl: e.target.value })}><option value="NONE">No check</option><option value="WARN">Warn and log</option><option value="BLOCK">Block (approver can override)</option></select></Field>
          <Field label="IOU settlement days"><input type="number" min="0" value={v.iouSettleDays} onChange={(e) => setV({ ...v, iouSettleDays: e.target.value })} /></Field>
          <Field label="Job categories"><input value={v.jobCategories} onChange={(e) => setV({ ...v, jobCategories: e.target.value })} /></Field>
        </div>}
        {isAdmin && <p><a href="#access-guide">Team access guide</a></p>}
      </section>
      {error && <p role="alert" className="error">{error}</p>}
      {msg && <p role="status" className="notice">{msg}</p>}
      <button className="btn">Save settings</button>
    </form>
  );
}

// ---------------- Sequence numbering ----------------
export function Sequences({ company, perform }: { company: Row; perform: Perform }) {
  const [rows, setRows] = useState<Row[]>([]), [edit, setEdit] = useState<Row | null>(null), [error, setError] = useState("");
  const load = () => api(`/erp/sequences?companyId=${company.id}`).then(setRows).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [company.id]);
  const M = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const preview = (x: Row) => { const pad = String(x.nextNumber || 1).padStart(Number(x.padding) || 1, "0"); if (x.format === "IRD") { const d = new Date(); return `${String(d.getFullYear()).slice(2)}${M[d.getMonth()]}_${x.classCode}_${pad}`; } return `${x.prefix || ""}${pad}${x.suffix || ""}`; };
  const groups = [...new Set(rows.map((r) => r.group))];
  return (
    <div className="sequences">
      {error && <p className="error">{error}</p>}
      {groups.map((g) => (
        <section key={g} className="card">
          <h3>{g}</h3>
          <table className="data-table seq-table">
            <thead><tr><th>Document</th><th>Numbering</th><th>Prefix</th><th>Digits</th><th className="num">Next number</th><th>Restart</th><th>Next document will be</th><th>Last issued</th><th /></tr></thead>
            <tbody>{rows.filter((r) => r.group === g).map((r) => edit?.code === r.code ? (
              <tr key={r.code} className="editing">
                <td>{r.name}</td>
                <td>{r.format === "IRD" ? "Auto (IRD)" : <select aria-label="Numbering mode" value={edit.mode} onChange={(e) => setEdit({ ...edit, mode: e.target.value })}><option value="AUTO">Auto</option><option value="MANUAL">Manual</option></select>}</td>
                <td>{r.format === "IRD" ? <input aria-label="Classification code" value={edit.classCode} onChange={(e) => setEdit({ ...edit, classCode: e.target.value.toUpperCase() })} /> : <input aria-label="Prefix" value={edit.prefix} onChange={(e) => setEdit({ ...edit, prefix: e.target.value })} />}</td>
                <td><input aria-label="Digits" type="number" min="1" max="10" value={edit.padding} onChange={(e) => setEdit({ ...edit, padding: e.target.value })} /></td>
                <td className="num"><input aria-label="Next number" type="number" min="1" value={edit.nextNumber} onChange={(e) => setEdit({ ...edit, nextNumber: e.target.value })} /></td>
                <td><select aria-label="Restart" value={edit.reset} onChange={(e) => setEdit({ ...edit, reset: e.target.value })}><option value="NEVER">Never</option><option value="MONTHLY">Monthly</option><option value="YEARLY">Yearly</option></select></td>
                <td><code>{edit.mode === "MANUAL" ? "Entered by user" : preview(edit)}</code></td><td>{r.lastNumber || "—"}</td>
                <td className="seq-actions"><button className="btn" onClick={async () => { setError(""); try { await perform("/erp/sequences", { ...edit, padding: Number(edit.padding), nextNumber: Number(edit.nextNumber) }); setEdit(null); load(); } catch (e: any) { setError(e.message); } }}>Save</button><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button></td>
              </tr>
            ) : (
              <tr key={r.code}>
                <td>{r.name}</td><td>{r.format === "IRD" ? "Auto (IRD format)" : r.mode === "MANUAL" ? "Manual" : "Auto"}</td><td>{r.format === "IRD" ? `YYMMM_${r.classCode}_` : r.prefix}</td><td>{r.padding}</td><td className="num">{r.nextNumber}</td><td>{r.reset === "NEVER" ? "Never" : r.reset === "MONTHLY" ? "Monthly" : "Yearly"}</td>
                <td><code>{r.mode === "MANUAL" ? "Entered by user" : r.preview}</code></td><td>{r.lastNumber || "—"}</td>
                <td><button className="btn secondary" onClick={() => setEdit({ ...r })}>Change</button></td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

// ---------------- Bank reconciliation (one screen) ----------------
export function BankRec({ data, company, perform }: { data: Row; company: Row; perform: Perform }) {
  const accounts: Row[] = (data.accounts || []).filter((a: Row) => a.isCashAccount && a.isActive !== false).sort((a: Row, b: Row) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
  const bankName = (a: Row) => (data.bankAccounts || []).find((b: Row) => b.glAccountId === a.id)?.name;
  const [accountId, setAccountId] = useState(String((accounts.find((a) => bankName(a)) || accounts[0])?.id || ""));
  const [to, setTo] = useState(day()), [balance, setBalance] = useState("");
  const [view, setView] = useState<Row | null>(null), [ticked, setTicked] = useState<Set<string>>(new Set()), [error, setError] = useState(""), [msg, setMsg] = useState(""), [find, setFind] = useState("");
  const load = async () => {
    if (!accountId) return;
    setError("");
    try {
      const r = await api(`/erp/bank-rec?companyId=${company.id}&accountId=${accountId}&to=${to}`);
      setView(r);
      setTicked(new Set(r.lines.filter((l: Row) => l.ticked).map((l: Row) => l.key)));
      if (r.draft && balance === "") setBalance(String(r.draft.statementBalanceMinor / 100));
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { load(); }, [accountId, to, company.id]);
  const lines: Row[] = (view?.lines || []).filter((l: Row) => !find || `${l.reference} ${l.description} ${l.amountMinor / 100}`.toLowerCase().includes(find.toLowerCase()));
  const cleared = (view?.lines || []).filter((l: Row) => ticked.has(l.key)).reduce((n: number, l: Row) => n + l.amountMinor, 0);
  const statement = balance === "" ? null : Math.round(Number(balance) * 100);
  const diff = statement == null ? null : statement - ((view?.openingMinor || 0) + cleared);
  const save = async (finish: boolean) => {
    setError(""); setMsg("");
    try {
      await perform("/erp/bank-rec", { accountId: Number(accountId), statementDate: to, statementBalanceMinor: statement, clearedKeys: [...ticked], finish });
      setMsg(finish ? "Reconciliation completed." : "Progress saved.");
      if (finish) setBalance("");
      load();
    } catch (e: any) { setError(e.message); }
  };
  const toggle = (k: string) => { const n = new Set(ticked); n.has(k) ? n.delete(k) : n.add(k); setTicked(n); };
  return (
    <div className="bankrec">
      <div className="card bankrec-head">
        <label>Bank / cash account<select aria-label="Bank account" value={accountId} onChange={(e) => { setAccountId(e.target.value); setBalance(""); }}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {bankName(a) || a.name}</option>)}</select></label>
        <label>Statement date<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label>Statement closing balance<input aria-label="Statement balance" type="number" step="0.01" value={balance} onChange={(e) => setBalance(e.target.value)} /></label>
        <label>Find<input aria-label="Find transactions" value={find} onChange={(e) => setFind(e.target.value)} /></label>
      </div>
      {view && (
        <div className="bankrec-summary">
          <div><small>Last reconciled balance{view.lastStatementDate ? ` (${view.lastStatementDate})` : ""}</small><strong>{fmt(view.openingMinor, company)}</strong></div>
          <div><small>Cleared this statement</small><strong>{fmt(cleared, company)}</strong></div>
          <div><small>Statement balance</small><strong>{statement == null ? "—" : fmt(statement, company)}</strong></div>
          <div className={diff === 0 ? "good" : diff == null ? "" : "bad"}><small>Difference</small><strong>{diff == null ? "—" : fmt(diff, company)}</strong></div>
          <div><small>Book balance</small><strong>{fmt(view.bookBalanceMinor, company)}</strong></div>
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      {msg && <p role="status" className="notice">{msg}</p>}
      {view && (
        <div className="card">
          <div className="alloc-head"><h3>Uncleared transactions ({view.lines.length})</h3><div className="record-actions"><button className="btn secondary" onClick={() => setTicked(new Set(view.lines.map((l: Row) => l.key)))}>Tick all</button><button className="btn secondary" onClick={() => setTicked(new Set())}>Clear ticks</button></div></div>
          <div className="table-scroll"><table className="data-table bankrec-table">
            <thead><tr><th>✓</th><th>Date</th><th>Reference</th><th>Description</th><th className="num">Deposit</th><th className="num">Withdrawal</th></tr></thead>
            <tbody>{lines.map((l) => (
              <tr key={l.key} className={ticked.has(l.key) ? "ticked" : ""} onClick={() => toggle(l.key)}>
                <td><input type="checkbox" aria-label={`Clear ${l.reference}`} checked={ticked.has(l.key)} onChange={() => toggle(l.key)} onClick={(e) => e.stopPropagation()} /></td>
                <td>{l.date}</td><td>{l.reference}</td><td>{l.description !== l.reference ? l.description : ""}</td>
                <td className="num">{l.depositMinor ? fmt(l.depositMinor, company) : ""}</td><td className="num">{l.withdrawalMinor ? fmt(l.withdrawalMinor, company) : ""}</td>
              </tr>
            ))}{!lines.length && <tr><td colSpan={6} className="muted">Nothing to reconcile up to this date.</td></tr>}</tbody>
          </table></div>
          <div className="record-actions bankrec-actions">
            <button className="btn secondary" disabled={statement == null} onClick={() => save(false)}>Save progress</button>
            <button className="btn" disabled={diff !== 0} onClick={() => save(true)}>Finish reconciliation</button>
            <a className="btn secondary" href="#bank">Record bank charge / interest</a>
          </div>
        </div>
      )}
      {view?.history?.length > 0 && (
        <div className="card"><h3>History</h3><table className="data-table compact"><thead><tr><th>Statement date</th><th className="num">Closing balance</th><th>Status</th><th /></tr></thead>
          <tbody>{view.history.map((h: Row) => <tr key={h.id}><td>{h.statementDate}</td><td className="num">{fmt(h.statementBalanceMinor, company)}</td><td>{h.status}</td><td>{h.status === "COMPLETED" && <button className="link-btn" onClick={async () => { try { await perform(`/erp/bank-rec/${h.id}/reopen`, {}); load(); } catch (e: any) { setError(e.message); } }}>Reopen</button>}</td></tr>)}</tbody></table></div>
      )}
    </div>
  );
}

// ---------------- Month-end close ----------------
export function MonthEnd({ data, company, perform }: { data: Row; company: Row; perform: Perform }) {
  const [month, setMonth] = useState(day().slice(0, 7)), [r, setR] = useState<Row | null>(null), [error, setError] = useState("");
  const range = () => { const from = month + "-01"; const d = new Date(from + "T00:00:00Z"); const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10); return { from, to }; };
  const load = async () => { setError(""); try { const { from, to } = range(); setR(await api(`/erp/month-end?companyId=${company.id}&from=${from}&to=${to}`)); } catch (e: any) { setError(e.message); } };
  useEffect(() => { load(); }, [month, company.id, data.journals?.length]);
  const period = r?.period && (data.periods || []).find((p: Row) => p.id === r.period.id);
  return (
    <div>
      <div className="card record-toolbar"><label>Month<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label><button className="btn secondary" onClick={load}>Re-run checks</button></div>
      {error && <p className="error">{error}</p>}
      {r && <>
        <div className="checklist">
          {r.checks.map((c: Row, i: number) => (
            <div key={c.key} className={"check-row " + (c.status === "OK" ? "ok" : "attention")}>
              <span className="check-num">{i + 1}</span>
              <div><strong>{c.title}</strong><p>{c.detail}{c.valueMinor ? ` · ${fmt(c.valueMinor, company)}` : ""}</p></div>
              <span className="status-chip">{c.status === "OK" ? "✓ OK" : "! Review"}</span>
              <a className="btn secondary" href={"#" + c.screen}>Open</a>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>Lock the period</h3>
          <p>{period ? `Fiscal period ${period.code} is ${period.status}.` : "No fiscal period covers this month. Create it under Fiscal periods."} {r.ready ? "All checks passed." : "Resolve the items above before closing; once closed, back-dated postings are blocked."}</p>
          {period?.status === "OPEN" && <button className="btn" onClick={async () => { if (!r.ready && !window.confirm("Some checks still need review. Close the period anyway?")) return; try { await perform(`/actions/periods/${period.id}/close`, {}); load(); } catch (e: any) { setError(e.message); } }}>Close period {period.code}</button>}
        </div>
      </>}
    </div>
  );
}

// ---------------- Sales order → invoice ----------------
export function SoInvoiceForm({ data, company, perform, onDone, onCancel, preset }: Props) {
  const o: Row = preset || {};
  const party = (data.customers || []).find((c: Row) => c.id === o.partyId);
  const left = (l: Row) => Math.max(0, l.quantity4 - (l.invoicedQuantity4 || 0)) / 10000;
  const [qty, setQty] = useState<Row>(Object.fromEntries((o.lines || []).map((l: Row, i: number) => [i, String(left(l))])));
  const [v, setV] = useState<Row>({ date: day(), warehouseId: o.warehouseId || data.warehouses?.find((w: Row) => w.isActive !== false)?.id || "", post: false, number: "" });
  const { busy, error, run } = useSubmit(onDone);
  const total = (o.lines || []).reduce((n: number, l: Row, i: number) => n + Math.round((l.totalMinor * Number(qty[i] || 0)) / (l.quantity4 / 10000 || 1)), 0);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform(`/actions/orders/${o.id}/invoice`, { date: v.date, warehouseId: Number(v.warehouseId), post: v.post, number: v.number || undefined, lines: Object.entries(qty).filter(([, x]) => Number(x) > 0).map(([i, x]) => ({ lineIndex: Number(i), quantity: String(x) })) })); }}>
      <Header title={`Create invoice from ${o.number}`} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Customer"><input readOnly value={party ? `${party.code} — ${party.name}` : ""} /></Field>
          <Field label="Invoice date"><input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          <Field label="Store"><select value={v.warehouseId} onChange={(e) => setV({ ...v, warehouseId: e.target.value })}>{(data.warehouses || []).map((w: Row) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}</select></Field>
          {preset?.__manual && <Field label="Invoice number"><input required value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} /></Field>}
          <label className="check"><input type="checkbox" checked={v.post} onChange={(e) => setV({ ...v, post: e.target.checked })} /><span>Post the invoice now</span></label>
        </div>
        <table className="data-table"><thead><tr><th>Item</th><th className="num">Ordered</th><th className="num">Invoiced</th><th className="num">To invoice now</th><th className="num">Line total</th></tr></thead><tbody>
          {(o.lines || []).map((l: Row, i: number) => (
            <tr key={i}><td>{l.description}</td><td className="num">{l.quantity4 / 10000}</td><td className="num">{(l.invoicedQuantity4 || 0) / 10000}</td>
              <td className="num"><input aria-label={`Invoice quantity ${i + 1}`} type="number" min="0" max={left(l)} step="0.0001" value={qty[i]} onChange={(e) => setQty({ ...qty, [i]: e.target.value })} /></td>
              <td className="num">{fmt(Math.round((l.totalMinor * Number(qty[i] || 0)) / (l.quantity4 / 10000 || 1)), company)}</td></tr>
          ))}
        </tbody></table>
        <p className="total-line">Invoice total <strong>{fmt(total, company)}</strong></p>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy || total <= 0}>{busy ? "Creating…" : v.post ? "Create and post invoice" : "Create invoice"}</button>
    </form>
  );
}

// ---------------- Bill of materials ----------------
export function BomForm({ data, company, perform, onDone, onCancel, preset }: Props) {
  const old: Row | undefined = preset?.id ? preset : undefined;
  const items = (data.items || []).filter((i: Row) => i.itemType === "STOCK" && i.isActive !== false);
  const [v, setV] = useState<Row>({ code: old?.code || "", name: old?.name || "", itemId: old?.itemId || "", outputQuantity: old?.outputQuantity || 1, notes: old?.notes || "" });
  const [lines, setLines] = useState<Row[]>(old?.components?.map((c: Row) => ({ ...c })) || [{ itemId: "", quantity: "", stage: "ISSUE" }]);
  const { busy, error, run } = useSubmit(onDone);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/data/boms" + (old ? "/" + old.id : ""), { ...(old ? { version: old.version } : {}), ...v, itemId: Number(v.itemId), outputQuantity: Number(v.outputQuantity), components: lines.filter((l) => l.itemId).map((l) => ({ itemId: Number(l.itemId), quantity: Number(l.quantity), stage: l.stage })) }, old ? "PATCH" : "POST")); }}>
      <Header title={old ? `Edit BOM ${old.code}` : "New bill of materials"} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Item produced"><select required value={v.itemId} onChange={(e) => setV({ ...v, itemId: e.target.value })}><option value="">Choose…</option>{items.map((i: Row) => <option key={i.id} value={i.id}>{i.code} — {i.name}</option>)}</select></Field>
          <Field label="BOM code"><input value={v.code} placeholder="Defaults to item code" onChange={(e) => setV({ ...v, code: e.target.value })} /></Field>
          <Field label="Name"><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label="Output quantity per batch"><input type="number" min="0" step="0.0001" required value={v.outputQuantity} onChange={(e) => setV({ ...v, outputQuantity: e.target.value })} /></Field>
        </div>
        <table className="data-table"><thead><tr><th>Component</th><th className="num">Quantity</th><th>UOM</th><th>Used at</th><th /></tr></thead><tbody>
          {lines.map((l, i) => { const it = items.find((x: Row) => x.id === Number(l.itemId)); return (
            <tr key={i}>
              <td><select aria-label={`Component ${i + 1}`} value={l.itemId} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, itemId: e.target.value } : x)))}><option value="">Choose…</option>{items.map((x: Row) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></td>
              <td className="num"><input aria-label={`Component quantity ${i + 1}`} type="number" min="0" step="0.0001" value={l.quantity} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, quantity: e.target.value } : x)))} /></td>
              <td>{it?.unitOfMeasure}</td>
              <td><select value={l.stage} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, stage: e.target.value } : x)))}><option value="ISSUE">Material issue</option><option value="COMPLETION">Completion (packaging)</option></select></td>
              <td><button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</button></td>
            </tr>); })}
        </tbody></table>
        <button type="button" className="btn secondary" onClick={() => setLines([...lines, { itemId: "", quantity: "", stage: "ISSUE" }])}>Add component</button>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Saving…" : "Save BOM"}</button>
    </form>
  );
}
