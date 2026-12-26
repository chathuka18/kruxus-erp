// Dialogs in place of the browser's own prompt and confirm boxes. ask() opens one and
// resolves with the values, or null when it is cancelled.
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Row } from "./client";
import { Sel } from "./Lookup";
export type AskField = { key: string; label: string; type?: "text" | "textarea" | "date" | "number" | "money" | "check" | "select"; value?: any; required?: boolean; kind?: string; options?: { value: any; label: string }[]; min?: number; placeholder?: string };
export type Ask = { title: string; text?: string; fields?: AskField[]; ok?: string; danger?: boolean; also?: { label: string; value: string; danger?: boolean; needs?: string[] }[] };
let open: ((a: Ask) => Promise<Row | null>) | null = null;
export const ask = (a: Ask): Promise<Row | null> => (open ? open(a) : Promise.resolve(null));
export const confirmAsk = async (title: string, text = "", ok = "Continue", danger = false) => !!(await ask({ title, text, ok, danger }));

export function AskHost() {
  const [a, setA] = useState<Ask | null>(null), [v, setV] = useState<Row>({}), [err, setErr] = useState("");
  const done = useRef<(r: Row | null) => void>(() => {}), box = useRef<HTMLFormElement>(null);
  useEffect(() => { open = (x) => new Promise((res) => { done.current(null); done.current = res; setErr(""); setV(Object.fromEntries((x.fields || []).map((f) => [f.key, f.value ?? (f.type === "check" ? false : "")]))); setA(x); }); return () => { open = null; }; }, []);
  useEffect(() => { if (a) (box.current?.querySelector("input:not([type=checkbox]),select,textarea,button.btn") as HTMLElement | null)?.focus(); }, [a]);
  if (!a) return null;
  const close = (r: Row | null) => { setA(null); const f = done.current; done.current = () => {}; f(r); };
  const submit = (extra: Row = {}, needs?: string[]) => {
    for (const f of a.fields || []) if ((needs ? needs.includes(f.key) : f.required) && (v[f.key] === "" || v[f.key] == null)) return setErr(`${f.label} is required.`);
    close({ ...v, ...extra });
  };
  const put = (k: string) => (e: { target: any }) => setV({ ...v, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return createPortal(
    <div className="grid-modal-backdrop ask-back" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(null); } }}>
      <form ref={box} noValidate className="grid-modal ask" role="dialog" aria-modal="true" aria-label={a.title} onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h2>{a.title}</h2>
        {a.text && <p className="ask-text">{a.text}</p>}
        {(a.fields || []).map((f) => f.type === "check" ? <label key={f.key} className="check"><input type="checkbox" checked={!!v[f.key]} onChange={put(f.key)} /><span>{f.label}</span></label> : (
          <label key={f.key}><span>{f.label}</span>
            {f.type === "select" ? <Sel kind={f.kind} aria-label={f.label} value={v[f.key]} onChange={put(f.key)}><option value="">Choose…</option>{(f.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Sel>
              : f.type === "textarea" ? <textarea aria-label={f.label} value={v[f.key]} placeholder={f.placeholder} onChange={put(f.key)} />
              : <input aria-label={f.label} type={f.type === "money" ? "number" : f.type || "text"} step={f.type === "money" ? "0.01" : "any"} min={f.min} placeholder={f.placeholder} value={v[f.key]} onChange={put(f.key)} />}
          </label>))}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="ask-foot"><button type="button" className="btn secondary" onClick={() => close(null)}>Cancel</button>
          {a.also?.map((x) => <button key={x.value} type="button" className={"btn secondary" + (x.danger ? " danger" : "")} onClick={() => submit({ choice: x.value }, x.needs)}>{x.label}</button>)}
          <button className={"btn" + (a.danger ? " danger" : "")}>{a.ok || "Continue"}</button></div>
      </form>
    </div>, document.body);
}
