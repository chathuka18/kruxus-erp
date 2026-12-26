// 2.2: "Where is it?" — stock by bin and serial, with search by serial / lot.
import { Sel } from "./Lookup";
import React, { useEffect, useState } from "react";
import { api, Row } from "./client";

export function BinStock({ company, data, onMove }: { company: Row; data: Record<string, Row[]>; onMove?: () => void }) {
  const [tag, setTag] = useState(""), [wh, setWh] = useState(""), [item, setItem] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null), [err, setErr] = useState("");
  const load = () => {
    const q = new URLSearchParams({ companyId: String(company.id) });
    if (tag.trim()) q.set("tag", tag.trim());
    if (wh) q.set("warehouseId", wh);
    if (item) q.set("itemId", item);
    setErr("");
    api(`/bins/stock?${q}`).then(setRows).catch((e) => setErr(e.message));
  };
  useEffect(load, [company.id, wh, item]);
  const total = (rows || []).reduce((n, r) => n + Number(r.quantity || 0), 0);
  const noBins = !(data.bins || []).length;
  return (
    <div>
      <div className="card">
        {noBins && <p className="muted">No bins set up</p>}
        <form className="editor-grid" onSubmit={(e) => { e.preventDefault(); load(); }}>
          <label>Serial / lot contains<input value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Serial or lot" /></label>
          <label>Warehouse<Sel kind="warehouses" value={wh} onChange={(e) => setWh(e.target.value)}><option value="">All</option>{(data.warehouses || []).map((w) => <option key={w.id} value={w.id}>{w.code} – {w.name}</option>)}</Sel></label>
          <label>Item<Sel kind="items" value={item} onChange={(e) => setItem(e.target.value)}><option value="">All</option>{(data.items || []).filter((i) => i.itemType === "STOCK").map((i) => <option key={i.id} value={i.id}>{i.code} – {i.name}</option>)}</Sel></label>
          <div><button className="btn">Find</button></div>
        </form>
      </div>
      {err && <p className="error">{err}</p>}
      {rows && (
        <div className="table-wrap"><table className="grid">
          <thead><tr><th>Warehouse</th><th>Bin</th><th>Bin type</th><th>Item</th><th>Name</th><th>Serial / lot</th><th className="num">Quantity</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.id}><td>{r.warehouseCode}</td><td><strong>{r.binCode}</strong></td><td>{r.binType}</td><td>{r.itemCode}</td><td>{r.itemName}</td><td>{r.serialOrLot || "—"}</td><td className="num">{r.quantity}</td></tr>)}
            {!rows.length && <tr><td colSpan={7} className="muted">Nothing found{tag ? ` for "${tag}" — it may be sold, written off or in a warehouse without bins (see Lot and serial stock)` : ""}.</td></tr>}
          </tbody>
          {rows.length > 0 && <tfoot><tr><td colSpan={6}>{rows.length} rows</td><td className="num">{total}</td></tr></tfoot>}
        </table></div>
      )}
      {onMove && <p><button className="btn secondary" onClick={onMove}>Bin move…</button></p>}
    </div>
  );
}
