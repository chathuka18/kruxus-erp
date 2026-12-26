// A select that is linked to its records: the glass opens a search over them, with the
// details that tell two records apart, and a new record can be added without leaving the form.
import React, { createContext, useContext, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { money, Row } from "./client";
import { title } from "./config";
type Link = { data: Row; currency: string; canCreate: (kind: string) => boolean; create: (kind: string) => Promise<Row | null> };
export const LinkContext = createContext<Link>({ data: {}, currency: "LKR", canCreate: () => false, create: async () => null });
const words = (v: any) => { const t = String(v ?? "").replace(/_/g, " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const ONE: Record<string, string> = { accounts: "account", bankAccounts: "cash account", unitsOfMeasure: "unit", assetCategories: "asset class", taxRates: "tax code", documents: "document", settlements: "payment", orders: "order", entryTypes: "entry type", users: "user", roles: "role", jobs: "job", resources: "resource", jobCostCategories: "cost category", journals: "journal", boms: "bill of materials", fulfillments: "receipt", bins: "bin" };
const one = (kind: string) => ONE[kind] || title(kind).replace(/ \(.*\)$/, "").replace(/ies$/, "y").replace(/sses$/, "ss").replace(/ches$/, "ch").replace(/([^s])s$/, "$1").toLowerCase();
// extra columns that help to choose the right record
const EXTRA: Record<string, [string, (r: Row, data: Row, cur: string) => any][]> = {
  customers: [["Phone", (r) => r.phone], ["Email", (r) => r.email], ["Terms", (r) => (r.termsDays ? `${r.termsDays} days` : "")]],
  suppliers: [["Phone", (r) => r.phone], ["Email", (r) => r.email], ["Terms", (r) => (r.termsDays ? `${r.termsDays} days` : "")]],
  items: [["Type", (r) => words(r.itemType)], ["Unit", (r) => r.unitOfMeasure], ["On hand", (r, d) => (r.itemType === "STOCK" ? (d.stocks || []).filter((s: Row) => s.itemId === r.id).reduce((n: number, s: Row) => n + s.quantity4 / 10000, 0) : "")], ["Price", (r, d, c) => (r.salesPriceMinor ? money(r.salesPriceMinor, c) : "")]],
  accounts: [["Type", (r) => words(r.accountType)], ["Normal side", (r) => words(r.normalBalance)]],
  documents: [["Date", (r) => r.date], ["Name", (r, d) => (d[r.kind === "AP_BILL" ? "suppliers" : "customers"] || []).find((p: Row) => p.id === r.partyId)?.name], ["Open", (r, d, c) => money(r.outstandingMinor || 0, c)]],
  orders: [["Date", (r) => r.date], ["Name", (r, d) => (d[r.kind === "PURCHASE" ? "suppliers" : "customers"] || []).find((p: Row) => p.id === r.partyId)?.name], ["Status", (r) => words(r.status)]],
  settlements: [["Date", (r) => r.date], ["Amount", (r, d, c) => money(r.totalMinor || 0, c)], ["Reference", (r) => r.bankRef]],
  taxRates: [["Rate", (r) => `${(r.rateBasisPoints || 0) / 100}%`]],
  users: [["Email", (r) => r.email]],
  jobs: [["Status", (r) => words(r.status)]],
  bankAccounts: [["Currency", (r) => r.currencyCode]],
  warehouses: [["Type", (r) => words(r.storeType)]],
  bins: [["Warehouse", (r, d) => (d.warehouses || []).find((w: Row) => w.id === r.warehouseId)?.code], ["Type", (r) => words(r.binType)]],
  assets: [["Class", (r, d) => (d.assetCategories || []).find((c: Row) => c.id === r.categoryId)?.name], ["Status", (r) => words(r.status)]],
};
const byCode = new Set(["currencies", "unitsOfMeasure", "paymentMethods", "jobCostCategories"]);
type Props = React.SelectHTMLAttributes<HTMLSelectElement> & { kind?: string };
export function Sel({ kind, children, onChange, className, ...p }: Props) {
  const link = useContext(LinkContext), ref = useRef<HTMLSelectElement>(null), cb = useRef(onChange);
  cb.current = onChange;
  const [open, setOpen] = useState(false), [note, setNote] = useState("");
  const many = React.Children.toArray(children).length > 8, name = kind ? one(kind) : "value";
  const pick = (value: string) => { setOpen(false); cb.current?.({ target: { value } } as any); ref.current?.focus(); };
  async function add() {
    setOpen(false);
    const r = await link.create(kind!); if (!r) return;
    const value = String(byCode.has(kind!) && !Array.from(ref.current?.options || []).some((o) => o.value === String(r.id)) ? r.code : r.id);
    if (Array.from(ref.current?.options || []).some((o) => o.value === value)) pick(value);
    else setNote(`${r.code || r.name} is saved, but it does not fit this field.`);
  }
  if (!kind && !many) return <select ref={ref} className={className} onChange={onChange} {...p}>{children}</select>;
  return (
    <span className="linked">
      <select ref={ref} className={className} onChange={onChange} {...p}>{children}</select>
      <button type="button" className="linked-find" disabled={p.disabled} aria-label={`Find ${name}`} title={`Find ${name}`} onClick={(e) => { e.preventDefault(); setNote(""); setOpen(true); }}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l5 5" /></svg></button>
      {note && <small className="error">{note}</small>}
      {open && <Finder kind={kind} name={name} options={Array.from(ref.current?.options || []).filter((o) => o.value !== "").map((o) => ({ value: o.value, text: o.text }))} now={String(p.value ?? "")} onPick={pick} onClose={() => { setOpen(false); ref.current?.focus(); }} onNew={kind && link.canCreate(kind) ? add : undefined} />}
    </span>
  );
}
function Finder({ kind, name, options, now, onPick, onClose, onNew }: { kind?: string; name: string; options: { value: string; text: string }[]; now: string; onPick: (v: string) => void; onClose: () => void; onNew?: () => void }) {
  const { data, currency } = useContext(LinkContext), [q, setQ] = useState(""), [at, setAt] = useState(0), extra = (kind && EXTRA[kind]) || [];
  const rows = useMemo(() => {
    const list = ((kind && data[kind]) || []) as Row[], byId = new Map(list.map((r) => [String(r.id), r])), codes = new Map(list.map((r) => [String(r.code), r]));
    return options.map((o) => { const r = byId.get(o.value) || codes.get(o.value), parts = o.text.split(/ [—–·] | - /); const code = r?.code || r?.number || (parts.length > 1 ? parts[0] : ""), label = r?.name || r?.fullName || (code && parts.length > 1 ? parts.slice(1).join(" · ") : o.text); const more = extra.map(([, f]) => (r ? f(r, data, currency) ?? "" : "")); return { value: o.value, code, label, more, text: `${o.text} ${code} ${label} ${more.join(" ")} ${r?.barcode || ""}`.toLowerCase() }; });
  }, [options.length, data, kind]);
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean), hits = rows.filter((r) => terms.every((t) => r.text.includes(t))), shown = hits.slice(0, 200), hasCode = rows.some((r) => r.code);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))); }
    else if (e.key === "Enter") { e.preventDefault(); if (shown[at]) onPick(shown[at].value); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
  };
  return createPortal(
    <div className="grid-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={key}>
      <div className="grid-modal finder" role="dialog" aria-modal="true" aria-label={`Find ${name}`}>
        <div className="finder-head"><h2>Find {name}</h2><span className="muted">{hits.length === rows.length ? rows.length : `${hits.length} of ${rows.length}`}</span><span style={{ flex: 1 }} />{onNew && <button type="button" className="btn secondary" onClick={onNew}>New {name}</button>}<button type="button" className="btn secondary" onClick={onClose}>Close</button></div>
        <input type="search" autoFocus aria-label="Search" placeholder="Code, name or details" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} />
        <div className="table-scroll"><table className="data-table compact"><thead><tr>{hasCode && <th>Code</th>}<th>Name</th>{extra.map(([l]) => <th key={l}>{l}</th>)}</tr></thead>
          <tbody>{shown.map((r, i) => <tr key={r.value} className={(i === at ? "at " : "") + (r.value === now ? "now" : "")} onMouseEnter={() => setAt(i)} onClick={() => onPick(r.value)}>{hasCode && <td><strong>{r.code}</strong></td>}<td>{r.label}</td>{r.more.map((m, k) => <td key={k}>{m}</td>)}</tr>)}
            {!shown.length && <tr><td colSpan={2 + extra.length} className="muted">Nothing matches.</td></tr>}</tbody></table></div>
        {hits.length > shown.length && <p className="muted">Showing the first {shown.length}. Type more to narrow the list.</p>}
      </div>
    </div>, document.body);
}
// several records of one kind, as chips
export function MultiPick({ kind, label, options, value, onChange }: { kind?: string; label: string; options: { value: number; label: string }[]; value: number[]; onChange: (v: number[]) => void }) {
  return (
    <div className="multi" role="group" aria-label={label}>
      {value.map((id) => <button type="button" key={id} className="chip active" title="Remove" onClick={() => onChange(value.filter((x) => x !== id))}>{options.find((o) => o.value === id)?.label || "Not available"} ×</button>)}
      <Sel kind={kind} aria-label={label} value="" onChange={(e) => e.target.value && onChange([...new Set([...value, Number(e.target.value)])])}><option value="">Add…</option>{options.filter((o) => !value.includes(o.value)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Sel>
    </div>
  );
}
// lot or serial numbers with quantity and expiry; the value stays one line per lot
export function Lots({ value, onChange, label, known = [] }: { value: string; onChange: (v: string) => void; label: string; known?: Row[] }) {
  const parse = () => String(value || "").split("\n").filter((x) => x.trim()).map((l) => { const [tag = "", quantity = "", expiry = ""] = l.split(","); return { tag: tag.trim(), quantity: quantity.trim(), expiry: expiry.trim() }; });
  const [rows, setRows] = useState<Row[]>(parse), id = useMemo(() => "lots-" + Math.random().toString(36).slice(2), []);
  const put = (r: Row[]) => { setRows(r); onChange(r.filter((x) => x.tag).map((x) => [x.tag, x.quantity || "1", x.expiry].join(",").replace(/,$/, "")).join("\n")); };
  const set = (i: number, p: Row) => put(rows.map((x, n) => (n === i ? { ...x, ...p } : x)));
  return (
    <div className="lots" role="group" aria-label={label}>
      <datalist id={id}>{known.map((k) => <option key={k.id} value={k.tag}>{`${k.quantity4 / 10000}${k.expiryDate ? " · " + k.expiryDate : ""}`}</option>)}</datalist>
      {rows.map((r, i) => <div key={i} className="lot-row"><input list={id} aria-label={`${label}: lot or serial ${i + 1}`} placeholder="Lot or serial" value={r.tag} onChange={(e) => { const k = known.find((x) => x.tag === e.target.value); set(i, { tag: e.target.value.replace(/,/g, ""), ...(k?.expiryDate ? { expiry: k.expiryDate } : {}) }); }} /><input aria-label={`${label}: quantity ${i + 1}`} type="number" min="0" step="0.0001" placeholder="Qty" value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} /><input aria-label={`${label}: expiry ${i + 1}`} type="date" value={r.expiry} onChange={(e) => set(i, { expiry: e.target.value })} /><button type="button" className="btn link" aria-label="Remove lot" onClick={() => put(rows.filter((_, n) => n !== i))}>×</button></div>)}
      <button type="button" className="btn link" onClick={() => put([...rows, { tag: "", quantity: "", expiry: "" }])}>+ Lot or serial</button>
    </div>
  );
}
