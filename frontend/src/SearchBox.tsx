// One search box for the whole system: screens, reports and records as you type.
import React, { useEffect, useRef, useState } from "react";
import { api, Row } from "./client";
import { UiIcon } from "./UiIcon";
import { screenLinks } from "./WorkspaceNav";
import { ERP_REPORTS } from "./ErpReports";

export function SearchBox({ company, value, onChange, onSubmit, onOpen, allowed }: { company: Row; value: string; onChange: (v: string) => void; onSubmit: (q: string) => void; onOpen: (r: Row) => void; allowed: (id: string) => boolean }) {
  const [open, setOpen] = useState(false), [rows, setRows] = useState<Row[]>([]), [busy, setBusy] = useState(false), [active, setActive] = useState(-1);
  const req = useRef(0), box = useRef<HTMLFormElement>(null);
  const q = value.trim().toLowerCase();
  const screens = q.length < 2 ? [] : [
    ...screenLinks().filter(([id, name]) => allowed(id) && `${name} ${id}`.toLowerCase().includes(q)).map(([id, name]) => ({ type: "screen", href: "#" + id, label: name })),
    ...ERP_REPORTS.filter((r) => `${r.title} ${r.area}`.toLowerCase().includes(q)).map((r) => ({ type: "report", href: "#erp-reports?d=" + r.id, label: r.title })),
  ].slice(0, 6);
  useEffect(() => {
    if (q.length < 2) { setRows([]); return; }
    const n = ++req.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try { const r = await api(`/search?companyId=${company.id}&q=${encodeURIComponent(value.trim())}`); if (n === req.current) setRows(r.rows.slice(0, 8)); }
      catch { if (n === req.current) setRows([]); }
      finally { if (n === req.current) setBusy(false); }
    }, 220);
    return () => clearTimeout(t);
  }, [q, company.id]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const items: Row[] = [...screens, ...rows.map((r) => ({ type: "record", record: r, label: r.reference || r.description, sub: `${r.kind} · ${r.description || ""}${r.status ? " · " + r.status : ""}` }))];
  const choose = (it: Row) => { setOpen(false); if (it.type === "record") onOpen(it.record.record || it.record); else location.hash = it.href.slice(1); };
  return (
    <form ref={box} className="global-search" role="search" onSubmit={(e) => { e.preventDefault(); if (active >= 0 && items[active]) choose(items[active]); else { setOpen(false); onSubmit(value); } }}>
      <input type="search" aria-label="Search everything" aria-expanded={open && !!items.length} aria-autocomplete="list" maxLength={100} placeholder="Search anything: invoice, customer, item, screen, report…" value={value}
        onFocus={() => setOpen(true)} onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setActive(Math.min(items.length - 1, active + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(-1, active - 1)); } else if (e.key === "Escape") setOpen(false); }} />
      <button className="btn secondary top-search-button" title="Search" aria-label="Search"><UiIcon name="search" /></button>
      {open && q.length >= 2 && (
        <div className="search-drop" role="listbox">
          {items.map((it, i) => (
            <button type="button" role="option" aria-selected={i === active} key={i} className={i === active ? "active" : ""} onMouseEnter={() => setActive(i)} onClick={() => choose(it)}>
              <span className={"search-kind " + it.type}>{it.type === "record" ? "Record" : it.type === "report" ? "Report" : "Screen"}</span>
              <span className="search-main"><strong>{it.label}</strong>{it.sub && <small>{it.sub}</small>}</span>
            </button>
          ))}
          {busy && <p className="search-hint">Searching…</p>}
          {!busy && !items.length && <p className="search-hint">No matches. Press Enter for a full search.</p>}
          <button type="button" className="search-all" onClick={() => { setOpen(false); onSubmit(value); }}>See all results for “{value.trim()}”</button>
        </div>
      )}
    </form>
  );
}
