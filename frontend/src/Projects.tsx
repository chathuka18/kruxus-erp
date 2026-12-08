// Projects & job financial management: job workspace (P&L, budget vs actual,
// commitments, ETC/EAC, billing, IOUs, cash, closure), the IOU lifecycle,
// budgets, timesheets, material issues, cost allocations, the three role
// dashboards, the 15 project reports and the administrator's team access guide.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, day, label, minor, money as fmtMoney, Row } from "./client";
import { DataGrid } from "./Grid";
import { BarList, Tile } from "./Dashboards";

type Perform = (path: string, body: Row, method?: string) => Promise<any>;
type Common = { data: Row; company: Row; perform: Perform; onDone: (r?: any) => void; onCancel: () => void; preset?: Row };
const cur = (c: Row) => c?.baseCurrency || "LKR";
const m = (n: any, c: Row) => fmtMoney(n, cur(c));
const toMinor = (v: any) => (v === "" || v == null ? 0 : minor(String(v)));
const fromMinor = (v: any) => (v == null || v === "" ? "" : String(Number(v) / 100));
const pretty = (s: string) => String(s || "").replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase());
export const COST_CATEGORIES = ["LABOUR", "MATERIALS", "TRANSPORT", "SUBCONTRACT", "ACCOMMODATION", "EQUIPMENT", "ADMIN", "OVERHEADS", "OTHER"];
const catName = (data: Row, code: string) => (data.jobCostCategories || []).find((c: Row) => c.code === code)?.name || pretty(code);

const Field = ({ label: l, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) => (
  <label className={wide ? "wide" : undefined}><span>{l}</span>{children}</label>
);
function useRun(onDone: (r?: any) => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (work: () => Promise<any>) => {
    setBusy(true); setError("");
    try { onDone(await work()); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return { busy, error, run };
}
function FormHead({ title, onCancel }: { title: string; onCancel: () => void }) {
  return <div className="page-header form-header"><h2>{title}</h2><button type="button" className="btn secondary" onClick={onCancel}>Cancel</button></div>;
}
const Status = ({ s }: { s?: string }) => (s ? <span className={"status-badge s-" + s.toLowerCase()}>{s.replace(/_/g, " ")}</span> : null);
const jobLabel = (data: Row, id: any) => { const j = (data.jobs || data.jobRefs || []).find((x: Row) => x.id === Number(id)) || (data.jobRefs || []).find((x: Row) => x.id === Number(id)); return j ? `${j.number} ${j.name}` : ""; };
const openJobs = (data: Row) => (data.jobs || []).filter((j: Row) => ["APPROVED", "IN_PROGRESS", "ON_HOLD"].includes(j.status));
const cashAccounts = (data: Row) => (data.accounts || []).filter((a: Row) => a.isCashAccount && a.isActive !== false);

// A small modal used by every workflow action that needs input.
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog card editor">
        <div className="page-header form-header"><h2>{title}</h2><button type="button" className="btn secondary" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}
function ActionForm({ title, fields, onSubmit, onClose, submit = "Confirm", children }: { title: string; fields: [string, string, string?, any?][]; onSubmit: (v: Row) => Promise<any>; onClose: () => void; submit?: string; children?: React.ReactNode }) {
  const [v, setV] = useState<Row>(() => Object.fromEntries(fields.map(([k, , , d]) => [k, d ?? ""])));
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); try { await onSubmit(v); onClose(); } catch (x: any) { setError(x.message); } finally { setBusy(false); } }}>
        <fieldset disabled={busy}><div className="editor-grid">
          {fields.map(([k, l, type = "text", , ]) => (
            <Field key={k} label={l} wide={type === "textarea"}>
              {type === "textarea" ? <textarea aria-label={l} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
                : type.startsWith("select:") ? <select aria-label={l} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })}>{type.slice(7).split("|").map((o) => { const [val, txt] = o.split("="); return <option key={val} value={val}>{txt || val}</option>; })}</select>
                : <input aria-label={l} type={type === "money" ? "number" : type} step={type === "money" ? "0.01" : undefined} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}
            </Field>
          ))}
        </div>{children}</fieldset>
        {error && <p role="alert" className="error">{error}</p>}
        <button className="btn" disabled={busy}>{busy ? "Working…" : submit}</button>
      </form>
    </Dialog>
  );
}
function More({ items }: { items: [string, () => void][] }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); }; document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, []);
  if (!items.length) return null;
  return (
    <div className="more-menu" ref={ref}>
      <button className="btn secondary" aria-haspopup="menu" aria-expanded={open} aria-label="More actions" onClick={() => setOpen(!open)}>⋯</button>
      {open && <div className="more-list" role="menu" onClick={() => setOpen(false)}>{items.map(([l, f]) => <button key={l} className="menu-item" role="menuitem" onClick={f}>{l}</button>)}</div>}
    </div>
  );
}

// ---------------- Job create / edit ----------------
export function JobForm({ data, company, perform, onDone, onCancel, preset }: Common) {
  const old = preset?.id ? preset : undefined;
  const settings = data.controlSettings?.[0] || {};
  const [v, setV] = useState<Row>({
    number: "", name: old?.name || "", description: old?.description || "", category: old?.category || "", customerId: old?.customerId || preset?.customerId || "",
    managerUserId: old?.managerUserId || "", parentId: old?.parentId || preset?.parentId || "", startDate: old?.startDate || day(), endDate: old?.endDate || "", currencyCode: old?.currencyCode || cur(company),
    contract: fromMinor(old?.contractValueMinor), estimate: fromMinor(old?.estimatedCostMinor), businessUnit: old?.businessUnit || "", branchId: old?.branchId || "", costCenterId: old?.costCenterId || "", attachments: (old?.attachments || []).join("\n"),
  });
  const [ms, setMs] = useState<Row[]>((old?.milestones || []).map((x: Row) => ({ ...x, amount: fromMinor(x.amountMinor) })));
  const { busy, error, run } = useRun(onDone);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const parents = (data.jobs || []).filter((j: Row) => !j.parentId && j.id !== old?.id && !["CLOSED", "CANCELLED"].includes(j.status));
  const contract = Number(v.contract || 0), estimate = Number(v.estimate || 0);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/data/jobs" + (old ? "/" + old.id : ""), {
      ...(old ? { version: old.version } : {}), ...(v.number ? { number: v.number } : {}), name: v.name, description: v.description, category: v.category, customerId: v.customerId ? Number(v.customerId) : null,
      managerUserId: v.managerUserId ? Number(v.managerUserId) : null, parentId: v.parentId ? Number(v.parentId) : null, startDate: v.startDate, endDate: v.endDate || null, currencyCode: v.currencyCode,
      contractValueMinor: toMinor(v.contract), estimatedCostMinor: toMinor(v.estimate), businessUnit: v.businessUnit, branchId: v.branchId ? Number(v.branchId) : null, costCenterId: v.costCenterId ? Number(v.costCenterId) : null,
      attachments: v.attachments, milestones: ms.filter((x) => x.name).map((x) => ({ name: x.name, dueDate: x.dueDate || null, amountMinor: toMinor(x.amount) })),
    }, old ? "PATCH" : "POST")); }}>
      <FormHead title={old ? `Edit ${old.number}` : "New job / project"} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          {!old && <Field label="Job ID (blank = next number)"><input value={v.number} onChange={set("number")} placeholder="Auto" /></Field>}
          <Field label="Job name"><input required value={v.name} onChange={set("name")} /></Field>
          <Field label="Category"><select value={v.category} onChange={set("category")}><option value="">—</option>{(settings.jobCategories || []).map((c: string) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Customer (blank = internal job)"><select value={v.customerId} onChange={set("customerId")}><option value="">Internal</option>{(data.customers || []).filter((c: Row) => c.isActive !== false).map((c: Row) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}</select></Field>
          <Field label="Project manager"><select value={v.managerUserId} onChange={set("managerUserId")}><option value="">—</option>{(data.users || data.people || []).map((u: Row) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</select></Field>
          <Field label="Parent job (sub-job of)"><select value={v.parentId} onChange={set("parentId")}><option value="">None</option>{parents.map((j: Row) => <option key={j.id} value={j.id}>{j.number} — {j.name}</option>)}</select></Field>
          <Field label="Start date"><input type="date" required value={v.startDate} onChange={set("startDate")} /></Field>
          <Field label="Expected end date"><input type="date" value={v.endDate} onChange={set("endDate")} /></Field>
          <Field label="Currency"><select value={v.currencyCode} onChange={set("currencyCode")}>{(data.currencies || [{ code: cur(company) }]).map((c: Row) => <option key={c.code}>{c.code}</option>)}</select></Field>
          <Field label="Contract value"><input type="number" step="0.01" min="0" value={v.contract} onChange={set("contract")} /></Field>
          <Field label="Estimated total cost"><input type="number" step="0.01" min="0" value={v.estimate} onChange={set("estimate")} /></Field>
          <Field label="Budgeted profit"><input readOnly value={(contract - estimate).toFixed(2)} /></Field>
          <Field label="Business unit / SBU"><input value={v.businessUnit} onChange={set("businessUnit")} /></Field>
          <Field label="Branch"><select value={v.branchId} onChange={set("branchId")}><option value="">—</option>{(data.branches || []).map((b: Row) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}</select></Field>
          <Field label="Cost centre"><select value={v.costCenterId} onChange={set("costCenterId")}><option value="">—</option>{(data.costCenters || []).map((b: Row) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}</select></Field>
          <Field label="Description / scope" wide><textarea value={v.description} onChange={set("description")} /></Field>
          <Field label="Attachments (contract, PO, quotation – one link per line)" wide><textarea value={v.attachments} onChange={set("attachments")} /></Field>
        </div>
        <h3>Billing milestones</h3>
        <table className="data-table"><thead><tr><th>Milestone</th><th>Due</th><th className="num">Amount</th><th>Status</th><th /></tr></thead><tbody>
          {ms.map((x, i) => (
            <tr key={i}>
              <td><input aria-label={`Milestone ${i + 1}`} disabled={x.status === "BILLED"} value={x.name || ""} onChange={(e) => setMs(ms.map((y, n) => (n === i ? { ...y, name: e.target.value } : y)))} /></td>
              <td><input type="date" disabled={x.status === "BILLED"} value={x.dueDate || ""} onChange={(e) => setMs(ms.map((y, n) => (n === i ? { ...y, dueDate: e.target.value } : y)))} /></td>
              <td className="num"><input aria-label={`Milestone amount ${i + 1}`} type="number" step="0.01" disabled={x.status === "BILLED"} value={x.amount || ""} onChange={(e) => setMs(ms.map((y, n) => (n === i ? { ...y, amount: e.target.value } : y)))} /></td>
              <td>{x.status === "BILLED" ? <>Billed {x.invoiceNumber}</> : "Planned"}</td>
              <td>{x.status !== "BILLED" && <button type="button" className="link-btn" onClick={() => setMs(ms.filter((_, n) => n !== i))}>Remove</button>}</td>
            </tr>
          ))}
          {ms.length > 0 && <tr><td colSpan={2}><strong>Total milestones</strong></td><td className="num"><strong>{m(ms.reduce((n, x) => n + toMinor(x.amount || 0), 0), company)}</strong></td><td colSpan={2} className="muted">{contract && Math.abs(ms.reduce((n, x) => n + Number(x.amount || 0), 0) - contract) > 0.001 ? "Differs from the contract value" : ""}</td></tr>}
        </tbody></table>
        <button type="button" className="btn secondary" onClick={() => setMs([...ms, { name: "", dueDate: "", amount: "" }])}>Add milestone</button>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Saving…" : old ? "Save job" : "Create job"}</button>
    </form>
  );
}

// ---------------- Budget ----------------
export function BudgetForm({ data, company, perform, onDone, onCancel, preset }: Common) {
  const old = preset?.id ? preset : undefined;
  const base = old || (preset?.jobId ? (data.jobBudgets || []).filter((b: Row) => b.jobId === Number(preset.jobId) && b.status === "APPROVED")[0] : undefined);
  const [jobId, setJobId] = useState<string>(String(old?.jobId || preset?.jobId || ""));
  const [reason, setReason] = useState(old?.reason || "");
  const [revenue, setRevenue] = useState(fromMinor(old?.revenueBudgetMinor ?? base?.revenueBudgetMinor ?? ""));
  const [lines, setLines] = useState<Row[]>((base?.lines || COST_CATEGORIES.filter((c) => c !== "OTHER").map((category) => ({ category, amountMinor: 0, period: "" }))).map((l: Row) => ({ ...l, amount: fromMinor(l.amountMinor) })));
  const { busy, error, run } = useRun(onDone);
  const job = (data.jobs || []).find((j: Row) => j.id === Number(jobId));
  const revision = !old && (data.jobBudgets || []).some((b: Row) => b.jobId === Number(jobId));
  const total = lines.reduce((n, l) => n + Number(l.amount || 0), 0);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/data/jobBudgets" + (old ? "/" + old.id : ""), { ...(old ? { version: old.version } : {}), jobId: Number(jobId), reason, revenueBudgetMinor: toMinor(revenue || 0), lines: lines.filter((l) => Number(l.amount)).map((l) => ({ category: l.category, period: l.period || "", amountMinor: toMinor(l.amount), note: l.note || "" })) }, old ? "PATCH" : "POST")); }}>
      <FormHead title={old ? `Edit budget v${old.versionNo}` : revision ? "Budget revision" : "New job budget"} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Job"><select required disabled={!!old} value={jobId} onChange={(e) => setJobId(e.target.value)}><option value="">Choose…</option>{(data.jobs || []).filter((j: Row) => !["CLOSED", "CANCELLED"].includes(j.status)).map((j: Row) => <option key={j.id} value={j.id}>{j.number} — {j.name}</option>)}</select></Field>
          <Field label="Revenue budget"><input type="number" step="0.01" value={revenue} placeholder={job ? String((job.contractValueMinor || 0) / 100) : ""} onChange={(e) => setRevenue(e.target.value)} /></Field>
          <Field label={revision ? "Reason for revision (required)" : "Notes"} wide><textarea required={revision} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        <table className="data-table"><thead><tr><th>Cost category</th><th>Period (YYYY-MM, optional)</th><th className="num">Budget</th><th>Note</th><th /></tr></thead><tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><select aria-label={`Budget category ${i + 1}`} value={l.category} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, category: e.target.value } : x)))}>{(data.jobCostCategories?.length ? data.jobCostCategories.map((c: Row) => c.code) : COST_CATEGORIES).map((c: string) => <option key={c} value={c}>{catName(data, c)}</option>)}</select></td>
              <td><input type="month" value={l.period || ""} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, period: e.target.value } : x)))} /></td>
              <td className="num"><input aria-label={`Budget amount ${i + 1}`} type="number" step="0.01" min="0" value={l.amount} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, amount: e.target.value } : x)))} /></td>
              <td><input value={l.note || ""} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, note: e.target.value } : x)))} /></td>
              <td><button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</button></td>
            </tr>
          ))}
          <tr><td colSpan={2}><strong>Total cost budget</strong></td><td className="num"><strong>{m(Math.round(total * 100), company)}</strong></td><td colSpan={2} className="muted">{revenue ? `Budgeted margin ${m(Math.round((Number(revenue) - total) * 100), company)}` : ""}</td></tr>
        </tbody></table>
        <button type="button" className="btn secondary" onClick={() => setLines([...lines, { category: "OTHER", amount: "", period: "" }])}>Add line</button>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Saving…" : "Save draft budget"}</button>
    </form>
  );
}

// ---------------- IOU ----------------
export function IouForm({ data, perform, onDone, onCancel, preset }: Common) {
  const old = preset?.id ? preset : undefined;
  const [v, setV] = useState<Row>({ jobId: old?.jobId || preset?.jobId || "", resourceId: old?.resourceId || "", requestDate: old?.requestDate || day(), requiredDate: old?.requiredDate || "", purpose: old?.purpose || "", amount: fromMinor(old?.requestedMinor), paymentMethod: old?.paymentMethod || "CASH", attachments: old?.attachments || "" });
  const { busy, error, run } = useRun(onDone);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const emp = (data.resources || []).filter((r: Row) => r.resourceType === "EMPLOYEE" && r.isActive !== false);
  const outstanding = (data.ious || []).filter((x: Row) => x.resourceId === Number(v.resourceId) && (x.balanceMinor || 0) > 0);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/data/ious" + (old ? "/" + old.id : ""), { ...(old ? { version: old.version } : {}), ...v, jobId: Number(v.jobId), resourceId: Number(v.resourceId), requestedMinor: toMinor(v.amount), requiredDate: v.requiredDate || null }, old ? "PATCH" : "POST")); }}>
      <FormHead title={old ? `Edit ${old.number}` : "New IOU request"} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Job"><select required value={v.jobId} onChange={set("jobId")}><option value="">Choose…</option>{openJobs(data).map((j: Row) => <option key={j.id} value={j.id}>{j.number} — {j.name}</option>)}</select></Field>
          <Field label="Employee"><select required value={v.resourceId} onChange={set("resourceId")}><option value="">Choose…</option>{emp.map((r: Row) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}</select></Field>
          <Field label="Amount requested"><input required type="number" min="0.01" step="0.01" value={v.amount} onChange={set("amount")} /></Field>
          <Field label="Request date"><input type="date" required value={v.requestDate} onChange={set("requestDate")} /></Field>
          <Field label="Required by"><input type="date" value={v.requiredDate} onChange={set("requiredDate")} /></Field>
          <Field label="Payment method"><select value={v.paymentMethod} onChange={set("paymentMethod")}><option>CASH</option><option>BANK_TRANSFER</option><option>CHEQUE</option></select></Field>
          <Field label="Purpose" wide><textarea required value={v.purpose} onChange={set("purpose")} /></Field>
          <Field label="Supporting documents (links)" wide><input value={v.attachments} onChange={set("attachments")} /></Field>
        </div>
        {outstanding.length > 0 && <p className="notice">This employee already has {outstanding.length} open IOU(s): {outstanding.map((x: Row) => x.number).join(", ")}. Overdue IOUs need an approver exception.</p>}
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Saving…" : "Save IOU"}</button>
    </form>
  );
}
function SettleDialog({ data, company, iou, perform, onClose }: { data: Row; company: Row; iou: Row; perform: Perform; onClose: () => void }) {
  const [date, setDate] = useState(day());
  const [lines, setLines] = useState<Row[]>([{ category: "TRANSPORT", description: "", reference: "", amount: "", tax: "", exceptionReason: "" }]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const total = lines.reduce((n, l) => n + Number(l.amount || 0) + Number(l.tax || 0), 0);
  const upd = (i: number, k: string, val: string) => setLines(lines.map((x, n) => (n === i ? { ...x, [k]: val } : x)));
  return (
    <Dialog title={`Settle ${iou.number}`} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); try { await perform(`/actions/ious/${iou.id}/settle`, { date, lines: lines.map((l) => ({ ...l, amountMinor: toMinor(l.amount || 0), taxMinor: toMinor(l.tax || 0) })) }); onClose(); } catch (x: any) { setError(x.message); } finally { setBusy(false); } }}>
        <fieldset disabled={busy}>
          <div className="editor-grid"><Field label="Settlement date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field><Field label="Open balance"><input readOnly value={m(iou.balanceMinor, company)} /></Field></div>
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Category</th><th>Description</th><th>Receipt / bill no.</th><th className="num">Amount</th><th className="num">Recoverable tax</th><th>No receipt? Reason</th><th /></tr></thead><tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td><select aria-label={`Expense category ${i + 1}`} value={l.category} onChange={(e) => upd(i, "category", e.target.value)}>{(data.jobCostCategories || []).filter((c: Row) => c.kind !== "OVERHEAD").map((c: Row) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></td>
                <td><input aria-label={`Expense description ${i + 1}`} value={l.description} onChange={(e) => upd(i, "description", e.target.value)} /></td>
                <td><input aria-label={`Receipt number ${i + 1}`} value={l.reference} onChange={(e) => upd(i, "reference", e.target.value)} /></td>
                <td className="num"><input aria-label={`Expense amount ${i + 1}`} type="number" step="0.01" value={l.amount} onChange={(e) => upd(i, "amount", e.target.value)} /></td>
                <td className="num"><input type="number" step="0.01" value={l.tax} onChange={(e) => upd(i, "tax", e.target.value)} /></td>
                <td><input disabled={!!l.reference} value={l.exceptionReason} onChange={(e) => upd(i, "exceptionReason", e.target.value)} /></td>
                <td><button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</button></td>
              </tr>
            ))}
            <tr><td colSpan={3}><strong>Total settled</strong></td><td className="num"><strong>{m(Math.round(total * 100), company)}</strong></td><td colSpan={3} className="muted">Balance after: {m(iou.balanceMinor - Math.round(total * 100), company)}</td></tr>
          </tbody></table></div>
          <button type="button" className="btn secondary" onClick={() => setLines([...lines, { category: "OTHER", description: "", reference: "", amount: "", tax: "", exceptionReason: "" }])}>Add expense</button>
        </fieldset>
        {error && <p role="alert" className="error">{error}</p>}
        <button className="btn" disabled={busy}>{busy ? "Posting…" : "Post settlement"}</button>
      </form>
    </Dialog>
  );
}
export function IouScreen({ iou, data, company, perform, onBack, canApprove, canWrite, onOpenJob }: { iou: Row; data: Row; company: Row; perform: Perform; onBack: () => void; canApprove: boolean; canWrite: boolean; onOpenJob: (id: number) => void }) {
  const [dlg, setDlg] = useState("");
  const [tab, setTab] = useState("activity");
  const r = iou, cash = cashAccounts(data);
  const cashSel = "select:" + cash.map((a: Row) => `${a.id}=${a.code} ${a.name}`).join("|");
  const act = (a: string, b: Row = {}) => perform(`/actions/ious/${r.id}/${a}`, b);
  const primary: [string, () => void][] = [], more: [string, () => void][] = [];
  if (canWrite && r.status === "DRAFT") { primary.push(["Submit for approval", () => act("submit")]); more.push(["Cancel IOU", () => act("cancel")]); }
  if (canApprove && r.status === "PENDING_APPROVAL") { primary.push(["Approve", () => setDlg("approve")]); more.push(["Reject", () => setDlg("reject")]); }
  if (canWrite && r.status === "APPROVED") { primary.push(["Disburse", () => setDlg("disburse")]); more.push(["Cancel IOU", () => act("cancel")]); }
  if (canWrite && ["DISBURSED", "SETTLING"].includes(r.status)) {
    primary.push(["Settle expenses", () => setDlg("settle")]);
    if (r.balanceMinor > 0) primary.push(["Record refund", () => setDlg("refund")]);
    more.push(["Additional payment", () => setDlg("disburse")]);
    if (canApprove && r.balanceMinor > 0) more.push(["Write off balance", () => setDlg("write-off")]);
    (r.settlements || []).forEach((s: Row, i: number) => !s.reversed && more.push([`Reverse settlement ${i + 1}`, () => setDlg("reverse:" + i)]));
  }
  const rows = [
    ...(r.disbursements || []).map((x: Row) => ({ date: x.date, type: x.additional ? "Additional payment" : "Disbursement", reference: x.reference || "", debit: x.amountMinor, credit: 0 })),
    ...(r.settlements || []).map((x: Row, i: number) => ({ date: x.date, type: `Settlement ${i + 1}${x.reversed ? " (reversed)" : ""}`, reference: x.lines.map((l: Row) => l.reference || "exception").join(", "), debit: 0, credit: x.reversed ? 0 : x.totalMinor })),
    ...(r.refunds || []).map((x: Row) => ({ date: x.date, type: "Refund", reference: "", debit: 0, credit: x.amountMinor })),
    ...(r.writeOff ? [{ date: "", type: "Write-off", reference: r.writeOff.reason, debit: 0, credit: r.writtenOffMinor }] : []),
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let bal = 0;
  return (
    <div className="record-view">
      <div className="record-head">
        <button className="btn secondary back" onClick={onBack} aria-label="Back to list">‹</button>
        <div className="record-title"><small>Employee IOU</small><h2>{r.number}<Status s={r.status} /></h2><span className="record-party">{r.employeeName} · <a href="#" onClick={(e) => { e.preventDefault(); onOpenJob(r.jobId); }}>{jobLabel(data, r.jobId)}</a></span></div>
        <div className="record-toolbar-actions">{primary.map(([l, f], i) => <button key={l} className={i ? "btn secondary" : "btn"} onClick={f}>{l}</button>)}<More items={more} /></div>
      </div>
      {r.needsException && r.status === "PENDING_APPROVAL" && <p className="notice">Employee has overdue IOUs: {(r.overdueIous || []).join(", ")}. Approval needs an exception reason.</p>}
      <div className="record-summary">
        {[["Requested", m(r.requestedMinor, company)], ["Approved", r.approvedMinor ? m(r.approvedMinor, company) : "—"], ["Paid out", m(r.disbursedMinor, company)], ["Settled", m(r.settledMinor, company)], ["Refunded", m(r.refundedMinor, company)], ["Outstanding", m(r.balanceMinor ?? 0, company)], ["Request date", r.requestDate], ["Disbursed", r.disbursedDate || "—"], ["Purpose", r.purpose]].map(([k, val]) => <div key={k}><small>{k}</small><span>{val}</span></div>)}
      </div>
      <div className="record-tabs" role="tablist">{[["activity", "Activity"], ["lines", "Expense lines"], ["history", "Approval history"]].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "activity" && <table className="data-table"><thead><tr><th>Date</th><th>Activity</th><th>Reference</th><th className="num">Paid out</th><th className="num">Cleared</th><th className="num">Balance</th></tr></thead><tbody>
        {rows.map((x, i) => { bal += x.debit - x.credit; return <tr key={i}><td>{x.date}</td><td>{x.type}</td><td>{x.reference}</td><td className="num">{x.debit ? m(x.debit, company) : ""}</td><td className="num">{x.credit ? m(x.credit, company) : ""}</td><td className="num">{m(bal, company)}</td></tr>; })}
        {!rows.length && <tr><td colSpan={6} className="muted">Nothing paid yet.</td></tr>}
      </tbody></table>}
      {tab === "lines" && <table className="data-table"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Receipt</th><th className="num">Amount</th><th className="num">Tax</th><th>Exception</th></tr></thead><tbody>
        {(r.settlements || []).flatMap((s: Row) => s.lines.map((l: Row, i: number) => <tr key={s.journalId + "-" + i} className={s.reversed ? "muted" : ""}><td>{l.date}</td><td>{catName(data, l.category)}</td><td>{l.description}</td><td>{l.reference || "—"}</td><td className="num">{m(l.amountMinor, company)}</td><td className="num">{l.taxMinor ? m(l.taxMinor, company) : ""}</td><td>{l.exceptionReason}</td></tr>))}
      </tbody></table>}
      {tab === "history" && <table className="data-table"><thead><tr><th>When</th><th>Action</th><th>By</th><th>Comment</th></tr></thead><tbody>{(r.history || []).map((h: Row, i: number) => <tr key={i}><td>{String(h.at).slice(0, 16).replace("T", " ")}</td><td>{pretty(h.action)}</td><td>{(data.users || data.people || []).find((u: Row) => u.id === h.by)?.fullName || h.by}</td><td>{h.comment}</td></tr>)}</tbody></table>}
      {dlg === "approve" && <ActionForm title={`Approve ${r.number}`} onClose={() => setDlg("")} fields={[["amount", "Approved amount", "money", fromMinor(r.requestedMinor)], ...(r.needsException ? [["exceptionReason", "Exception reason (overdue IOUs)", "textarea"] as [string, string, string]] : [])]} onSubmit={(v) => act("approve", { approvedMinor: toMinor(v.amount), exceptionReason: v.exceptionReason })} submit="Approve" />}
      {dlg === "reject" && <ActionForm title={`Reject ${r.number}`} onClose={() => setDlg("")} fields={[["reason", "Reason", "textarea"]]} onSubmit={(v) => act("reject", v)} submit="Reject" />}
      {dlg === "disburse" && <ActionForm title={`Pay ${r.number}`} onClose={() => setDlg("")} fields={[["date", "Payment date", "date", day()], ["cashAccountId", "Paid from", cashSel, cash[0]?.id], ["amount", "Amount", "money", fromMinor(Math.max(0, (r.approvedMinor || r.requestedMinor) - (r.disbursedMinor || 0)))], ["reference", "Voucher / cheque no."]]} onSubmit={(v) => act("disburse", { ...v, cashAccountId: Number(v.cashAccountId), amountMinor: toMinor(v.amount) })} submit="Post payment" />}
      {dlg === "refund" && <ActionForm title={`Refund from ${r.employeeName}`} onClose={() => setDlg("")} fields={[["date", "Refund date", "date", day()], ["cashAccountId", "Received into", cashSel, cash[0]?.id], ["amount", "Amount", "money", fromMinor(r.balanceMinor)]]} onSubmit={(v) => act("refund", { ...v, cashAccountId: Number(v.cashAccountId), amountMinor: toMinor(v.amount) })} submit="Post refund" />}
      {dlg === "write-off" && <ActionForm title={`Write off ${r.number}`} onClose={() => setDlg("")} fields={[["date", "Date", "date", day()], ["reason", "Approval reason", "textarea"]]} onSubmit={(v) => act("write-off", v)} submit="Write off" />}
      {dlg.startsWith("reverse:") && <ActionForm title="Reverse settlement" onClose={() => setDlg("")} fields={[["date", "Date", "date", day()], ["reason", "Reason", "textarea"]]} onSubmit={(v) => act("reverse-settlement", { ...v, index: Number(dlg.slice(8)) })} submit="Reverse" />}
      {dlg === "settle" && <SettleDialog data={data} company={company} iou={r} perform={perform} onClose={() => setDlg("")} />}
    </div>
  );
}

// ---------------- Timesheets, material issues, allocations ----------------
export function TimesheetForm({ data, company, perform, onDone, onCancel, preset }: Common) {
  const blank = () => ({ jobId: preset?.jobId || "", resourceId: "", date: day(), hours: "", activity: "" });
  const [rows, setRows] = useState<Row[]>([blank(), blank(), blank()]);
  const { busy, error, run } = useRun(onDone);
  const res = (data.resources || []).filter((r: Row) => r.isActive !== false);
  const cost = (r: Row) => (res.find((x: Row) => x.id === Number(r.resourceId))?.costRateMinor || 0) * Number(r.hours || 0);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(async () => { let last; for (const r of rows.filter((x) => x.jobId && x.resourceId && Number(x.hours))) last = await perform("/data/timesheets", { ...r, jobId: Number(r.jobId), resourceId: Number(r.resourceId), hours: Number(r.hours) }); return last; }); }}>
      <FormHead title="Enter timesheets" onCancel={onCancel} />
      <fieldset disabled={busy}>
        <table className="data-table"><thead><tr><th>Job</th><th>Employee / equipment</th><th>Date</th><th className="num">Hours</th><th>Activity</th><th className="num">Cost</th></tr></thead><tbody>
          {rows.map((r, i) => {
            const upd = (k: string) => (e: any) => setRows(rows.map((x, n) => (n === i ? { ...x, [k]: e.target.value } : x)));
            return (
              <tr key={i}>
                <td><select aria-label={`Timesheet job ${i + 1}`} value={r.jobId} onChange={upd("jobId")}><option value="">—</option>{openJobs(data).map((j: Row) => <option key={j.id} value={j.id}>{j.number} — {j.name}</option>)}</select></td>
                <td><select aria-label={`Timesheet resource ${i + 1}`} value={r.resourceId} onChange={upd("resourceId")}><option value="">—</option>{res.map((x: Row) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></td>
                <td><input type="date" value={r.date} onChange={upd("date")} /></td>
                <td className="num"><input aria-label={`Hours ${i + 1}`} type="number" min="0" max="24" step="0.25" value={r.hours} onChange={upd("hours")} /></td>
                <td><input value={r.activity} onChange={upd("activity")} /></td>
                <td className="num">{m(cost(r), company)}</td>
              </tr>
            );
          })}
        </tbody></table>
        <button type="button" className="btn secondary" onClick={() => setRows([...rows, { ...blank(), jobId: rows[rows.length - 1]?.jobId || "", date: rows[rows.length - 1]?.date || day() }])}>Add row</button>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Saving…" : "Save timesheets"}</button>
    </form>
  );
}
export function IssueForm({ data, company, perform, onDone, onCancel, preset }: Common) {
  const ret = preset?.returnOf ? (data.jobIssues || []).find((x: Row) => x.id === Number(preset.returnOf)) : null;
  const [v, setV] = useState<Row>({ jobId: ret?.jobId || preset?.jobId || "", warehouseId: ret?.warehouseId || (data.warehouses || [])[0]?.id || "", date: day(), notes: "" });
  const [lines, setLines] = useState<Row[]>(ret ? ret.lines.map((l: Row) => ({ itemId: l.itemId, quantity: "", max: l.quantity })) : [{ itemId: "", quantity: "" }]);
  const { busy, error, run } = useRun(onDone);
  const items = (data.items || []).filter((i: Row) => i.itemType === "STOCK" && i.isActive !== false);
  const onHand = (itemId: any) => (data.stocks || []).filter((s: Row) => s.itemId === Number(itemId) && s.warehouseId === Number(v.warehouseId)).reduce((n: number, s: Row) => n + s.quantity4 / 10000, 0);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/data/jobIssues", { ...v, jobId: Number(v.jobId), warehouseId: Number(v.warehouseId), ...(ret ? { returnOf: ret.id } : {}), lines: lines.filter((l) => l.itemId && Number(l.quantity)).map((l) => ({ itemId: Number(l.itemId), quantity: String(l.quantity) })) })); }}>
      <FormHead title={ret ? `Return materials from ${ret.number}` : "Issue materials to a job"} onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Job"><select required disabled={!!ret} value={v.jobId} onChange={(e) => setV({ ...v, jobId: e.target.value })}><option value="">Choose…</option>{openJobs(data).map((j: Row) => <option key={j.id} value={j.id}>{j.number} — {j.name}</option>)}</select></Field>
          <Field label="Store"><select required disabled={!!ret} value={v.warehouseId} onChange={(e) => setV({ ...v, warehouseId: e.target.value })}>{(data.warehouses || []).map((w: Row) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}</select></Field>
          <Field label="Date"><input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          <Field label="Notes"><input value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
        </div>
        <table className="data-table"><thead><tr><th>Item</th><th className="num">{ret ? "Issued" : "On hand"}</th><th className="num">Quantity</th><th>UOM</th><th /></tr></thead><tbody>
          {lines.map((l, i) => { const it = items.find((x: Row) => x.id === Number(l.itemId)); return (
            <tr key={i}>
              <td><select aria-label={`Issue item ${i + 1}`} disabled={!!ret} value={l.itemId} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, itemId: e.target.value } : x)))}><option value="">Choose…</option>{items.map((x: Row) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></td>
              <td className="num">{l.itemId ? (ret ? l.max : onHand(l.itemId)) : ""}</td>
              <td className="num"><input aria-label={`Issue quantity ${i + 1}`} type="number" min="0" step="0.0001" value={l.quantity} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, quantity: e.target.value } : x)))} /></td>
              <td>{it?.unitOfMeasure}</td>
              <td>{!ret && <button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</button>}</td>
            </tr>); })}
        </tbody></table>
        {!ret && <button type="button" className="btn secondary" onClick={() => setLines([...lines, { itemId: "", quantity: "" }])}>Add item</button>}
        <p className="muted">Posts at stock cost: Dr Job materials (job-tagged) / Cr Inventory{ret ? " — reversed for a return" : ""}. Currency {cur(company)}.</p>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Posting…" : ret ? "Post return" : "Post issue"}</button>
    </form>
  );
}
export function AllocationForm({ data, company, perform, onDone, onCancel }: Common) {
  const [v, setV] = useState<Row>({ date: day(), memo: "", basis: "PERCENT", total: "", category: "OVERHEADS", creditAccountId: "", benefitingCompany: "", intercompanyRef: "" });
  const [lines, setLines] = useState<Row[]>(openJobs(data).filter((j: Row) => !j.parentId).map((j: Row) => ({ jobId: j.id, percent: "", amount: "" })));
  const { busy, error, run } = useRun(onDone);
  const pct = lines.reduce((n, l) => n + Number(l.percent || 0), 0), amt = lines.reduce((n, l) => n + Number(l.amount || 0), 0);
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); run(() => perform("/data/jobAllocations", { ...v, totalMinor: v.basis === "PERCENT" ? toMinor(v.total) : undefined, creditAccountId: v.creditAccountId ? Number(v.creditAccountId) : undefined, lines: lines.filter((l) => Number(l.percent) || Number(l.amount)).map((l) => ({ jobId: Number(l.jobId), percent: Number(l.percent || 0), amountMinor: toMinor(l.amount || 0) })) })); }}>
      <FormHead title="Allocate costs to jobs" onCancel={onCancel} />
      <fieldset disabled={busy}>
        <div className="editor-grid">
          <Field label="Date"><input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
          <Field label="Description"><input required value={v.memo} onChange={(e) => setV({ ...v, memo: e.target.value })} /></Field>
          <Field label="Cost category"><select value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })}>{(data.jobCostCategories || []).map((c: Row) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>
          <Field label="Basis"><select value={v.basis} onChange={(e) => setV({ ...v, basis: e.target.value })}><option value="PERCENT">Percentage of a total</option><option value="AMOUNT">Fixed amount per job</option></select></Field>
          {v.basis === "PERCENT" && <Field label="Amount to allocate"><input type="number" step="0.01" required value={v.total} onChange={(e) => setV({ ...v, total: e.target.value })} /></Field>}
          <Field label="Credit account (blank = 6320 Overheads absorbed)"><select value={v.creditAccountId} onChange={(e) => setV({ ...v, creditAccountId: e.target.value })}><option value="">Default</option>{(data.accounts || []).filter((a: Row) => a.isActive !== false).map((a: Row) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></Field>
          <Field label="Benefiting company (inter-company, optional)"><input value={v.benefitingCompany} onChange={(e) => setV({ ...v, benefitingCompany: e.target.value })} /></Field>
          <Field label="Inter-company reference"><input value={v.intercompanyRef} onChange={(e) => setV({ ...v, intercompanyRef: e.target.value })} /></Field>
        </div>
        <table className="data-table"><thead><tr><th>Job</th><th className="num">{v.basis === "PERCENT" ? "%" : "Amount"}</th><th className="num">Allocated</th><th /></tr></thead><tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><select aria-label={`Allocation job ${i + 1}`} value={l.jobId} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, jobId: e.target.value } : x)))}>{openJobs(data).map((j: Row) => <option key={j.id} value={j.id}>{j.number} — {j.name}</option>)}</select></td>
              <td className="num"><input aria-label={`Allocation share ${i + 1}`} type="number" step="0.01" value={v.basis === "PERCENT" ? l.percent : l.amount} onChange={(e) => setLines(lines.map((x, n) => (n === i ? { ...x, [v.basis === "PERCENT" ? "percent" : "amount"]: e.target.value } : x)))} /></td>
              <td className="num">{m(v.basis === "PERCENT" ? Math.round((toMinor(v.total || 0) * Number(l.percent || 0)) / 100) : toMinor(l.amount || 0), company)}</td>
              <td><button type="button" className="link-btn" onClick={() => setLines(lines.filter((_, n) => n !== i))}>Remove</button></td>
            </tr>
          ))}
          <tr><td><strong>Total</strong></td><td className="num"><strong>{v.basis === "PERCENT" ? `${pct.toFixed(2)} %` : m(Math.round(amt * 100), company)}</strong></td><td colSpan={2} className={v.basis === "PERCENT" && Math.abs(pct - 100) > 0.001 ? "error" : "muted"}>{v.basis === "PERCENT" && Math.abs(pct - 100) > 0.001 ? "Must total 100 %" : ""}</td></tr>
        </tbody></table>
        <button type="button" className="btn secondary" onClick={() => setLines([...lines, { jobId: openJobs(data)[0]?.id, percent: "", amount: "" }])}>Add job</button>
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? "Posting…" : "Post allocation"}</button>
    </form>
  );
}

// ---------------- Job workspace ----------------
const TRANS: Record<string, [string, string[], boolean?][]> = {
  DRAFT: [["submit", ["Submit for approval"]], ["cancel", ["Cancel job"]]],
  PENDING_APPROVAL: [["approve", ["Approve"], true], ["reject", ["Reject"], true]],
  APPROVED: [["start", ["Start work"]], ["hold", ["Put on hold"]], ["complete", ["Mark completed"]]],
  IN_PROGRESS: [["complete", ["Mark completed"]], ["hold", ["Put on hold"]]],
  ON_HOLD: [["resume", ["Resume"]]],
  COMPLETED: [["begin-closure", ["Start financial closure"]], ["reopen", ["Reopen"], true]],
  FINANCIAL_CLOSURE: [["close", ["Close job"], true], ["reopen", ["Reopen"], true]],
  CLOSED: [["reopen", ["Reopen"], true]],
};
export function JobScreen({ job, data, company, perform, onBack, canApprove, canWrite, openPanel, onOpen, refresh }: { job: Row; data: Row; company: Row; perform: Perform; onBack: () => void; canApprove: boolean; canWrite: boolean; openPanel: (kind: string, record?: Row) => void; onOpen: (kind: string, r: Row) => void; refresh: any }) {
  const [s, setS] = useState<Row | null>(null), [error, setError] = useState("");
  const [tab, setTab] = useState("overview"), [dlg, setDlg] = useState("");
  const [includeSub, setIncludeSub] = useState(true);
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const load = () => api(`/projects/jobs/${job.id}/summary?companyId=${company.id}&includeSub=${includeSub}${from ? "&from=" + from : ""}${to ? "&to=" + to : ""}`).then(setS).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [job.id, job.version, includeSub, from, to, refresh]);
  const act = async (a: string, b: Row = {}) => { await perform(`/actions/jobs/${job.id}/${a}`, b); };
  const c = company;
  const primary: [string, () => void][] = [], more: [string, () => void][] = [];
  for (const [a, [l], approver] of TRANS[job.status] || []) {
    if (approver ? !canApprove : !canWrite) continue;
    const go = ["reject", "hold", "reopen"].includes(a) ? () => setDlg("reason:" + a) : a === "close" ? () => setDlg("close") : () => act(a);
    (primary.length < 2 && !["cancel", "reject", "hold"].includes(a) ? primary : more).push([l, go]);
  }
  const live = ["APPROVED", "IN_PROGRESS", "ON_HOLD"].includes(job.status);
  if (canWrite && live) {
    more.unshift(["New IOU", () => openPanel("ious", { jobId: job.id })], ["Issue materials", () => openPanel("jobIssues", { jobId: job.id })], ["Enter timesheets", () => openPanel("timesheets", { jobId: job.id })], ["Update forecast (ETC)", () => setDlg("forecast")]);
    if (job.status !== "ON_HOLD") more.unshift(["New purchase order", () => openPanel("purchase-orders", { jobId: job.id, kind: "PURCHASE" })]);
    if (job.customerId) more.unshift(["New customer invoice", () => openPanel("ar-invoices", { jobId: job.id, partyId: job.customerId, kind: "AR_INVOICE", docType: "INVOICE" })]);
  }
  if (canWrite && !["CLOSED", "CANCELLED"].includes(job.status)) more.push(["Edit job", () => openPanel("jobs", job)], ["New budget / revision", () => openPanel("jobBudgets", { jobId: job.id })], ["Add sub-job", () => openPanel("jobs", { parentId: job.id, customerId: job.customerId })]);
  const cust = (data.customers || []).find((x: Row) => x.id === job.customerId);
  const pm = (data.users || data.people || []).find((u: Row) => u.id === job.managerUserId);
  const budgets = (data.jobBudgets || []).filter((b: Row) => b.jobId === job.id).sort((a: Row, b: Row) => b.versionNo - a.versionNo);
  const ious = (data.ious || []).filter((x: Row) => x.jobId === job.id);
  const docs = (data.documents || []).filter((d: Row) => d.jobId === job.id);
  const pos = (data.orders || []).filter((o: Row) => o.jobId === job.id);
  const ts = (data.timesheets || []).filter((t: Row) => t.jobId === job.id);
  const issues = (data.jobIssues || []).filter((t: Row) => t.jobId === job.id);
  const tone = (n: number): "bad" | undefined => (n < 0 ? "bad" : undefined);
  return (
    <div className="record-view job-view">
      <div className="record-head">
        <button className="btn secondary back" onClick={onBack} aria-label="Back to list">‹</button>
        <div className="record-title"><small>{job.parentId ? `Sub-job of ${jobLabel(data, job.parentId)}` : "Job / project"}</small><h2>{job.number} · {job.name}<Status s={job.status} /></h2><span className="record-party">{cust ? cust.name : "Internal job"}{pm ? ` · PM ${pm.fullName}` : ""}{job.category ? ` · ${job.category}` : ""}</span></div>
        <div className="record-toolbar-actions">{primary.map(([l, f], i) => <button key={l} className={i ? "btn secondary" : "btn"} onClick={f}>{l}</button>)}<More items={more} /></div>
      </div>
      {error && <p className="error">{error}</p>}
      {s && <>
        <div className="kpi-grid">
          <Tile label="Revenue (invoiced)" value={m(s.revenueMinor, c)} sub={`Contract ${m(job.contractValueMinor, c)}`} />
          <Tile label="Total cost" value={m(s.totalCostMinor, c)} sub={`Budget ${m(s.budgetMinor, c)}`} tone={s.budgetMinor && s.totalCostMinor > s.budgetMinor ? "bad" : undefined} />
          <Tile label="Net profit" value={m(s.netProfitMinor, c)} sub={s.netMarginPct == null ? "No revenue yet" : `${s.netMarginPct}% margin`} tone={tone(s.netProfitMinor)} />
          <Tile label="Committed (open POs)" value={m(s.committedMinor, c)} sub={`Available ${m(s.budgetMinor - s.totalCostMinor - s.committedMinor, c)}`} />
          <Tile label="Estimate at completion" value={m(s.eacMinor, c)} sub={`Forecast profit ${m(s.forecastProfitMinor, c)}`} tone={s.forecastOverrunMinor > 0 ? "warn" : undefined} />
          <Tile label="Receivable / payable" value={m(s.receivables.outstandingMinor, c)} sub={`AP ${m(s.payables.outstandingMinor, c)} · IOU ${m(s.ious.outstandingMinor, c)}`} />
        </div>
        <div className="dash-toolbar">
          <label className="check"><input type="checkbox" checked={includeSub} onChange={(e) => setIncludeSub(e.target.checked)} /><span>Include sub-jobs</span></label>
          <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <div className="record-tabs" role="tablist">
          {[["overview", "Job P&L"], ["budget", `Budget (${budgets.length})`], ["ledger", `Costing ledger (${s.lines.length})`], ["billing", "Billing & AR"], ["purchasing", `Purchasing & AP (${pos.length})`], ["ious", `IOUs (${ious.length})`], ["resources", `Time & materials (${ts.length + issues.length})`], ["cash", "Cash flow"], ["closure", "Closure"], ["history", "History"]].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {tab === "overview" && <div className="job-pl">
          <table className="data-table statement"><tbody>
            <tr className="st-head"><td colSpan={2}>Job profit and loss {s.job.includesSubJobs ? "(incl. sub-jobs)" : ""}</td></tr>
            <tr><td>Revenue</td><td className="num">{m(s.revenueMinor, c)}</td></tr>
            {s.categories.filter((r: Row) => r.kind !== "OVERHEAD" && r.actualMinor).map((r: Row) => <tr key={r.category} className="indent"><td>{r.name}</td><td className="num">({m(r.actualMinor, c)})</td></tr>)}
            <tr className="st-sub"><td>Direct costs</td><td className="num">({m(s.directCostMinor, c)})</td></tr>
            <tr className="st-total"><td>Gross profit{s.grossMarginPct != null ? ` · ${s.grossMarginPct}%` : ""}</td><td className="num">{m(s.grossProfitMinor, c)}</td></tr>
            <tr><td>Allocated overheads</td><td className="num">({m(s.overheadMinor, c)})</td></tr>
            <tr className="st-total"><td>Net profit{s.netMarginPct != null ? ` · ${s.netMarginPct}%` : ""}</td><td className="num">{m(s.netProfitMinor, c)}</td></tr>
          </tbody></table>
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Cost category</th><th className="num">Budget</th><th className="num">Committed</th><th className="num">Actual</th><th className="num">Available</th><th className="num" title="Actual minus budget; negative = under budget">Actual − budget</th><th className="num" title="Estimate to complete">ETC</th><th className="num">EAC</th></tr></thead><tbody>
            {s.categories.map((r: Row) => <tr key={r.category} className={r.budgetMinor && r.actualMinor + r.committedMinor > r.budgetMinor ? "over" : ""}><td><a href="#" onClick={(e) => { e.preventDefault(); setTab("ledger"); }}>{r.name}</a></td><td className="num">{m(r.budgetMinor, c)}</td><td className="num">{m(r.committedMinor, c)}</td><td className="num">{m(r.actualMinor, c)}</td><td className="num">{m(r.availableMinor, c)}</td><td className="num">{m(r.varianceMinor, c)}</td><td className="num">{m(r.etcMinor, c)}</td><td className="num">{m(r.eacMinor, c)}</td></tr>)}
            <tr className="st-total"><td>Total</td><td className="num">{m(s.budgetMinor, c)}</td><td className="num">{m(s.committedMinor, c)}</td><td className="num">{m(s.totalCostMinor, c)}</td><td className="num">{m(s.budgetMinor - s.totalCostMinor - s.committedMinor, c)}</td><td className="num">{m(s.totalCostMinor - s.budgetMinor, c)}</td><td className="num">{m(s.etcMinor, c)}</td><td className="num">{m(s.eacMinor, c)}</td></tr>
          </tbody></table></div>
          <p className="muted">{s.basis}. ETC {s.etcSource === "PM_FORECAST" ? "from the PM forecast" : "defaults to the unspent budget until a forecast is entered"}. Forecast revenue {m(s.forecastRevenueMinor, c)}; forecast profit {m(s.forecastProfitMinor, c)}{s.forecastOverrunMinor ? `; forecast overrun ${m(s.forecastOverrunMinor, c)}` : ""}.</p>
          {s.subJobs.length > 0 && <p>Sub-jobs: {s.subJobs.map((x: Row) => <a key={x.id} href="#" onClick={(e) => { e.preventDefault(); onOpen("jobs", (data.jobs || []).find((j: Row) => j.id === x.id) || x); }}>{x.number} {x.name} </a>)}</p>}
        </div>}
        {tab === "budget" && <table className="data-table"><thead><tr><th>Version</th><th>Status</th><th className="num">Revenue budget</th><th className="num">Cost budget</th><th>Reason</th><th /></tr></thead><tbody>
          {budgets.map((b: Row) => <tr key={b.id}><td>v{b.versionNo}</td><td><Status s={b.status} /></td><td className="num">{m(b.revenueBudgetMinor, c)}</td><td className="num">{m(b.totalMinor, c)}</td><td>{b.reason}</td><td><button className="link-btn" onClick={() => onOpen("jobBudgets", b)}>Open</button></td></tr>)}
          {!budgets.length && <tr><td colSpan={6} className="muted">No budget yet. Use ⋯ → New budget.</td></tr>}
        </tbody></table>}
        {tab === "ledger" && <DataGrid rows={s.lines.map((l: Row) => ({ date: l.date, source: pretty(l.sourceType), category: l.category ? catName(data, l.category) : "", account: `${l.accountCode} ${l.accountName}`, description: l.memo, debitMinor: l.debitMinor, creditMinor: l.creditMinor, journal: l.journalId }))} name={`${job.number} costing ledger`} company={c} gridKey="job-ledger" />}
        {tab === "billing" && <>
          <h3>Milestones</h3>
          <table className="data-table"><thead><tr><th>Milestone</th><th>Due</th><th className="num">Amount</th><th>Status</th><th /></tr></thead><tbody>
            {(job.milestones || []).map((x: Row, i: number) => <tr key={i}><td>{x.name}</td><td>{x.dueDate}</td><td className="num">{m(x.amountMinor, c)}</td><td>{x.status === "BILLED" ? `Billed · ${x.invoiceNumber}` : "Planned"}</td><td>{x.status !== "BILLED" && canWrite && live && job.customerId && <button className="link-btn" onClick={() => setDlg("bill:" + i)}>Create invoice</button>}</td></tr>)}
            {!(job.milestones || []).length && <tr><td colSpan={5} className="muted">No milestones. Invoice the job from Receivables with this job selected.</td></tr>}
          </tbody></table>
          <div className="kpi-grid"><Tile label="Invoiced" value={m(s.receivables.invoicedMinor, c)} /><Tile label="Collected" value={m(s.receivables.collectedMinor, c)} /><Tile label="Outstanding" value={m(s.receivables.outstandingMinor, c)} /><Tile label="Advances received" value={m(s.receivables.advancesMinor, c)} /></div>
          <DocList rows={docs.filter((d: Row) => d.kind === "AR_INVOICE")} company={c} data={data} onOpen={onOpen} />
        </>}
        {tab === "purchasing" && <>
          <h3>Purchase orders (commitments)</h3>
          <table className="data-table"><thead><tr><th>PO</th><th>Date</th><th>Supplier</th><th>Status</th><th className="num">Value</th></tr></thead><tbody>
            {pos.map((o: Row) => <tr key={o.id}><td><a href="#" onClick={(e) => { e.preventDefault(); onOpen("orders", o); }}>{o.number}</a></td><td>{o.date}</td><td>{(data.suppliers || []).find((x: Row) => x.id === o.partyId)?.name}</td><td><Status s={o.status} /></td><td className="num">{m((o.lines || []).reduce((n: number, l: Row) => n + l.netMinor, 0), c)}</td></tr>)}
            {!pos.length && <tr><td colSpan={5} className="muted">No purchase orders for this job.</td></tr>}
          </tbody></table>
          <h3>Supplier bills</h3>
          <DocList rows={docs.filter((d: Row) => d.kind === "AP_BILL")} company={c} data={data} onOpen={onOpen} />
        </>}
        {tab === "ious" && <table className="data-table"><thead><tr><th>IOU</th><th>Employee</th><th>Status</th><th className="num">Paid out</th><th className="num">Settled</th><th className="num">Outstanding</th></tr></thead><tbody>
          {ious.map((x: Row) => <tr key={x.id}><td><a href="#" onClick={(e) => { e.preventDefault(); onOpen("ious", x); }}>{x.number}</a></td><td>{x.employeeName}</td><td><Status s={x.status} /></td><td className="num">{m(x.disbursedMinor, c)}</td><td className="num">{m(x.settledMinor, c)}</td><td className="num">{m(x.balanceMinor || 0, c)}</td></tr>)}
          {!ious.length && <tr><td colSpan={6} className="muted">No IOUs for this job.</td></tr>}
        </tbody></table>}
        {tab === "resources" && <>
          <h3>Timesheets</h3>
          <table className="data-table"><thead><tr><th>No.</th><th>Date</th><th>Resource</th><th className="num">Hours</th><th className="num">Cost</th><th>Status</th></tr></thead><tbody>
            {ts.map((t: Row) => <tr key={t.id}><td><a href="#" onClick={(e) => { e.preventDefault(); onOpen("timesheets", t); }}>{t.number}</a></td><td>{t.date}</td><td>{t.resourceName}</td><td className="num">{t.hours}</td><td className="num">{m(t.costMinor, c)}</td><td><Status s={t.status} /></td></tr>)}
            {!ts.length && <tr><td colSpan={6} className="muted">No time recorded.</td></tr>}
          </tbody></table>
          <h3>Material issues & returns</h3>
          <table className="data-table"><thead><tr><th>No.</th><th>Date</th><th>Type</th><th>Items</th><th className="num">Cost</th><th /></tr></thead><tbody>
            {issues.map((t: Row) => <tr key={t.id}><td>{t.number}</td><td>{t.date}</td><td>{t.kind === "RETURN" ? "Return" : "Issue"}</td><td>{t.lines.map((l: Row) => `${l.itemCode} × ${l.quantity}`).join(", ")}</td><td className="num">{t.kind === "RETURN" ? "(" + m(t.totalMinor, c) + ")" : m(t.totalMinor, c)}</td><td>{t.kind === "ISSUE" && canWrite && live && <button className="link-btn" onClick={() => openPanel("jobIssues", { returnOf: t.id })}>Return</button>}</td></tr>)}
            {!issues.length && <tr><td colSpan={6} className="muted">No materials issued.</td></tr>}
          </tbody></table>
        </>}
        {tab === "cash" && <CashTable rows={s.cash} company={c} />}
        {tab === "closure" && <table className="data-table"><thead><tr><th>Checklist item</th><th>Status</th><th>Detail</th></tr></thead><tbody>
          {s.closure.items.map((i: Row) => <tr key={i.key}><td>{i.title}</td><td>{i.status === "OK" ? "✓ Done" : "Needs attention"}</td><td>{i.detail}{job.closure?.exceptions?.[i.key] ? ` · Exception: ${job.closure.exceptions[i.key]}` : ""}</td></tr>)}
          {job.closure && <tr className="st-total"><td>Closed {String(job.closure.at).slice(0, 10)}</td><td /><td>Final revenue {m(job.closure.finalRevenueMinor, c)} · cost {m(job.closure.finalCostMinor, c)} · profit {m(job.closure.finalProfitMinor, c)}</td></tr>}
        </tbody></table>}
        {tab === "history" && <table className="data-table"><thead><tr><th>When</th><th>Action</th><th>By</th><th>Comment</th></tr></thead><tbody>{(job.history || []).map((h: Row, i: number) => <tr key={i}><td>{String(h.at).slice(0, 16).replace("T", " ")}</td><td>{pretty(h.action)}</td><td>{(data.users || data.people || []).find((u: Row) => u.id === h.by)?.fullName || h.by}</td><td>{h.comment}</td></tr>)}</tbody></table>}
      </>}
      {dlg.startsWith("reason:") && <ActionForm title={pretty(dlg.slice(7)) + " " + job.number} onClose={() => setDlg("")} fields={[["reason", "Reason", "textarea"]]} onSubmit={(v) => act(dlg.slice(7), v)} />}
      {dlg === "forecast" && <ActionForm title="Estimate to complete (ETC)" onClose={() => setDlg("")} fields={[["forecastRevenue", "Forecast final revenue", "money", fromMinor(job.forecastRevenueMinor ?? job.contractValueMinor)], ...(data.jobCostCategories || []).map((cat: Row) => [cat.code, `${cat.name} – remaining cost`, "money", fromMinor(job.forecast?.[cat.code] || "")] as [string, string, string, any])]} onSubmit={(v) => act("forecast", { forecastRevenueMinor: toMinor(v.forecastRevenue || 0), etc: Object.fromEntries((data.jobCostCategories || []).map((cat: Row) => [cat.code, toMinor(v[cat.code] || 0)])) })} submit="Save forecast" />}
      {dlg.startsWith("bill:") && <ActionForm title={`Invoice milestone: ${job.milestones[Number(dlg.slice(5))].name}`} onClose={() => setDlg("")} fields={[["date", "Invoice date", "date", day()]]} onSubmit={async (v) => { const inv = await perform(`/actions/jobs/${job.id}/bill-milestone`, { ...v, index: Number(dlg.slice(5)) }); onOpen("documents", inv); }} submit="Create draft invoice" />}
      {dlg === "close" && s && <ActionForm title={`Close ${job.number}`} onClose={() => setDlg("")} fields={s.closure.items.filter((i: Row) => i.status !== "OK").map((i: Row) => [i.key, `Exception: ${i.title} (${i.detail})`, "textarea"] as [string, string, string])} onSubmit={(v) => act("close", { exceptions: v })} submit="Close job">
        {s.closure.items.every((i: Row) => i.status === "OK") && <p>All checklist items are complete. Closing locks the job against further postings.</p>}
      </ActionForm>}
    </div>
  );
}
function DocList({ rows, company, data, onOpen }: { rows: Row[]; company: Row; data: Row; onOpen: (k: string, r: Row) => void }) {
  return (
    <table className="data-table"><thead><tr><th>Number</th><th>Date</th><th>Party</th><th>Status</th><th className="num">Total</th><th className="num">Outstanding</th></tr></thead><tbody>
      {rows.map((d) => <tr key={d.id}><td><a href="#" onClick={(e) => { e.preventDefault(); onOpen("documents", d); }}>{d.number}</a>{d.taxInvoiceNumber ? <small> · {d.taxInvoiceNumber}</small> : null}</td><td>{d.date}</td><td>{(data[d.kind === "AR_INVOICE" ? "customers" : "suppliers"] || []).find((x: Row) => x.id === d.partyId)?.name}</td><td><Status s={d.status} /></td><td className="num">{m(d.totalMinor, company)}</td><td className="num">{m(d.outstandingMinor, company)}</td></tr>)}
      {!rows.length && <tr><td colSpan={6} className="muted">None.</td></tr>}
    </tbody></table>
  );
}
function CashTable({ rows, company }: { rows: Row[]; company: Row }) {
  let net = 0;
  return (
    <table className="data-table"><thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>Document / employee</th><th className="num">In</th><th className="num">Out</th><th className="num">Net cash</th></tr></thead><tbody>
      {rows.map((r, i) => { net += r.direction === "IN" ? r.amountMinor : -r.amountMinor; return <tr key={i}><td>{r.date}</td><td>{r.type}</td><td>{r.reference}</td><td>{r.document}</td><td className="num">{r.direction === "IN" ? m(r.amountMinor, company) : ""}</td><td className="num">{r.direction === "OUT" ? m(r.amountMinor, company) : ""}</td><td className="num">{m(net, company)}</td></tr>; })}
      {!rows.length && <tr><td colSpan={7} className="muted">No cash movements yet.</td></tr>}
    </tbody></table>
  );
}

// Budget, timesheet and allocation records open in a compact screen with their actions.
export function ProjectRecord({ kind, record: r, data, company, perform, onBack, canApprove, canWrite, openPanel, onOpen }: { kind: string; record: Row; data: Row; company: Row; perform: Perform; onBack: () => void; canApprove: boolean; canWrite: boolean; openPanel: (k: string, r?: Row) => void; onOpen: (k: string, r: Row) => void }) {
  const [dlg, setDlg] = useState("");
  const act = (a: string, b: Row = {}) => perform(`/actions/${kind}/${r.id}/${a}`, b);
  const primary: [string, () => void][] = [], more: [string, () => void][] = [];
  if (kind === "jobBudgets") {
    if (canWrite && r.status === "DRAFT") { primary.push(["Submit for approval", () => act("submit")]); more.push(["Edit", () => openPanel("jobBudgets", r)]); }
    if (canApprove && r.status === "SUBMITTED") { primary.push(["Approve", () => act("approve")]); more.push(["Reject", () => setDlg("reject")]); }
    if (canWrite && r.status === "APPROVED") { primary.push(["Revise", () => openPanel("jobBudgets", { jobId: r.jobId })]); more.push(["Transfer between categories", () => setDlg("transfer")]); }
  }
  if (kind === "timesheets" && r.status === "DRAFT" && canApprove) primary.push(["Approve", () => act("approve")]);
  if (kind === "timesheets" && r.status === "APPROVED" && canApprove) primary.push(["Post to job", () => act("post", { date: day() })]);
  if (kind === "jobAllocations" && r.status === "POSTED" && canApprove) more.push(["Reverse", () => act("reverse", { date: day() })]);
  if (kind === "jobIssues" && r.kind === "ISSUE" && canWrite) more.push(["Return materials", () => openPanel("jobIssues", { returnOf: r.id })]);
  const title = { jobBudgets: `Budget v${r.versionNo}`, timesheets: "Timesheet", jobAllocations: "Cost allocation", jobIssues: r.kind === "RETURN" ? "Material return" : "Material issue" }[kind] || kind;
  const lines: Row[] = r.lines || [];
  const cats = (data.jobCostCategories || []).map((x: Row) => x.code);
  return (
    <div className="record-view">
      <div className="record-head">
        <button className="btn secondary back" onClick={onBack} aria-label="Back to list">‹</button>
        <div className="record-title"><small>{title}</small><h2>{r.number || r.jobNumber || `#${r.id}`}<Status s={r.status} /></h2>{r.jobId && <span className="record-party"><a href="#" onClick={(e) => { e.preventDefault(); onOpen("jobs", (data.jobs || []).find((j: Row) => j.id === r.jobId) || { id: r.jobId }); }}>{jobLabel(data, r.jobId)}</a></span>}</div>
        <div className="record-toolbar-actions">{primary.map(([l, f], i) => <button key={l} className={i ? "btn secondary" : "btn"} onClick={f}>{l}</button>)}<More items={more} /></div>
      </div>
      <div className="record-summary">
        {Object.entries(r).filter(([k, v]) => !["lines", "history", "companyId", "id", "version", "createdBy", "updatedAt", "jobId", "journalId", "resourceId", "warehouseId", "returnOf", "creditAccountId", "supersededBy", "approvedBy"].includes(k) && v !== null && v !== "" && typeof v !== "object").map(([k, v]) => <div key={k}><small>{label(k)}</small><span>{k.endsWith("Minor") ? m(v, company) : String(v)}</span></div>)}
      </div>
      {lines.length > 0 && <table className="data-table"><thead><tr>{Object.keys(lines[0]).filter((k) => !["itemId", "costCenterId", "quantity4", "jobId"].includes(k)).map((k) => <th key={k} className={k.endsWith("Minor") || k === "quantity" || k === "percent" ? "num" : ""}>{label(k)}</th>)}</tr></thead><tbody>
        {lines.map((l, i) => <tr key={i}>{Object.entries(l).filter(([k]) => !["itemId", "costCenterId", "quantity4", "jobId"].includes(k)).map(([k, v]) => <td key={k} className={k.endsWith("Minor") || k === "quantity" || k === "percent" ? "num" : ""}>{k.endsWith("Minor") ? m(v, company) : k === "category" ? catName(data, String(v)) : String(v ?? "")}</td>)}</tr>)}
        {kind === "jobBudgets" && <tr className="st-total"><td>Total</td><td /><td className="num">{m(r.totalMinor, company)}</td><td /></tr>}
      </tbody></table>}
      {r.history?.length > 0 && <table className="data-table"><thead><tr><th>When</th><th>Action</th><th>By</th><th>Comment</th></tr></thead><tbody>{r.history.map((h: Row, i: number) => <tr key={i}><td>{String(h.at).slice(0, 16).replace("T", " ")}</td><td>{pretty(h.action)}</td><td>{(data.users || data.people || []).find((u: Row) => u.id === h.by)?.fullName || h.by}</td><td>{h.comment}</td></tr>)}</tbody></table>}
      {dlg === "reject" && <ActionForm title="Reject budget" onClose={() => setDlg("")} fields={[["reason", "Reason", "textarea"]]} onSubmit={(v) => act("reject", v)} submit="Reject" />}
      {dlg === "transfer" && <ActionForm title="Transfer budget between categories" onClose={() => setDlg("")} fields={[["from", "From category", "select:" + cats.join("|"), cats[0]], ["to", "To category", "select:" + cats.join("|"), cats[1]], ["amount", "Amount", "money"], ["reason", "Reason", "textarea"]]} onSubmit={async (v) => { const nb = await act("transfer", { ...v, amountMinor: toMinor(v.amount) }); onOpen("jobBudgets", nb); }} submit="Create revision" />}
    </div>
  );
}

// ---------------- Dashboards ----------------
export function ProjectDashboard({ company, refresh, isFinance, onOpenJob }: { company: Row; refresh: any; isFinance: boolean; onOpenJob: (id: number) => void }) {
  const [kind, setKind] = useState(isFinance ? "finance" : "pm");
  const [d, setD] = useState<Row | null>(null), [error, setError] = useState("");
  useEffect(() => { setError(""); api(`/projects/dashboard/${kind}?companyId=${company.id}`).then(setD).catch((e) => setError(e.message)); }, [kind, company.id, refresh]);
  const c = company;
  return (
    <div className="dashboard">
      <div className="dash-toolbar">
        <div className="segmented" role="tablist">{[["pm", "My jobs (PM)"], ["finance", "Finance"], ["management", "Management"]].map(([k, l]) => <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{l}</button>)}</div>
        <a className="btn secondary" href="#jobs">All jobs</a><a className="btn secondary" href="#project-reports">Project reports</a>
      </div>
      {error && <p className="error">{error}</p>}
      {d && <>
        <div className="kpi-grid">
          <Tile label="Active jobs" value={String(d.kpis.activeJobs)} sub={d.kpis.nearing ? `${d.kpis.nearing} due within 14 days` : undefined} href="#jobs" />
          <Tile label="Revenue" value={m(d.kpis.revenueMinor, c)} sub={`Cost ${m(d.kpis.costMinor, c)}`} />
          <Tile label="Profit" value={m(d.kpis.profitMinor, c)} tone={d.kpis.profitMinor < 0 ? "bad" : undefined} />
          <Tile label="Committed (open POs)" value={m(d.kpis.committedMinor, c)} />
          {kind !== "pm" && <Tile label="Unbilled / receivable" value={m(d.kpis.arMinor, c)} sub={`Payable ${m(d.kpis.apMinor, c)}`} />}
          <Tile label="IOUs outstanding" value={m(d.kpis.iouOutstandingMinor, c)} sub={d.kpis.overdueIous ? `${d.kpis.overdueIous} overdue` : "None overdue"} tone={d.kpis.overdueIous ? "warn" : undefined} href="#project-reports?r=iouOutstanding" />
          <Tile label="Budget overruns" value={String(d.kpis.overruns)} tone={d.kpis.overruns ? "bad" : undefined} href="#project-reports?r=budgetVsActual" />
          {kind === "finance" && <Tile label="Unallocated job costs" value={String(d.kpis.unallocated)} sub="Job-account postings without a job" href="#project-reports?r=unallocated" tone={d.kpis.unallocated ? "warn" : undefined} />}
          <Tile label="Waiting for approval" value={String(d.pending.jobs + d.pending.budgets + d.pending.ious + d.pending.timesheets)} sub={`${d.pending.jobs} jobs · ${d.pending.budgets} budgets · ${d.pending.ious} IOUs · ${d.pending.timesheets} timesheets`} />
        </div>
        <div className="dash-grid">
          <section className="card dash-card wide"><h3>{kind === "pm" ? "My jobs" : "Jobs"} · budget, actual and forecast</h3>
            <table className="data-table compact"><thead><tr><th>Job</th><th>Status</th><th className="num">Budget</th><th className="num">Actual</th><th className="num">Committed</th><th className="num">Remaining</th><th className="num">EAC</th><th className="num">Profit</th><th className="num">Margin</th></tr></thead><tbody>
              {d.jobs.map((r: Row) => <tr key={r.id} className={r.overrunMinor > 0 ? "over" : ""}><td><a href="#" onClick={(e) => { e.preventDefault(); onOpenJob(r.id); }}>{r.number} {r.name}</a></td><td><Status s={r.status} /></td><td className="num">{m(r.budgetMinor, c)}</td><td className="num">{m(r.costMinor, c)}</td><td className="num">{m(r.committedMinor, c)}</td><td className="num">{m(r.remainingMinor, c)}</td><td className="num">{m(r.eacMinor, c)}</td><td className="num">{m(r.profitMinor, c)}</td><td className="num">{r.marginPct == null ? "—" : r.marginPct + "%"}</td></tr>)}
              {!d.jobs.length && <tr><td colSpan={9} className="muted">No jobs yet.</td></tr>}
            </tbody></table>
          </section>
          {kind === "management" && <>
            <section className="card dash-card"><h3>Most profitable jobs</h3><BarList rows={d.best.map((r: Row) => ({ ...r, label: r.number + " " + r.name }))} labelKey="label" valueKey="profitMinor" currency={cur(c)} href="#project-reports?r=jobProfitability" /></section>
            <section className="card dash-card"><h3>Least profitable jobs</h3><BarList rows={d.worst.map((r: Row) => ({ ...r, label: r.number + " " + r.name }))} labelKey="label" valueKey="profitMinor" currency={cur(c)} /></section>
            <section className="card dash-card"><h3>Revenue by job category</h3><BarList rows={d.byCategory} labelKey="key" valueKey="revenueMinor" currency={cur(c)} /></section>
          </>}
          <section className="card dash-card"><h3>Overdue IOUs</h3>
            <table className="data-table compact"><thead><tr><th>IOU</th><th>Employee</th><th>Job</th><th className="num">Balance</th></tr></thead><tbody>
              {d.overdue.map((r: Row) => <tr key={r.number}><td>{r.number}</td><td>{r.employee}</td><td>{r.job}</td><td className="num">{m(r.balanceMinor, c)}</td></tr>)}
              {!d.overdue.length && <tr><td colSpan={4} className="muted">Nothing overdue.</td></tr>}
            </tbody></table>
          </section>
        </div>
      </>}
    </div>
  );
}

// ---------------- Reports ----------------
export const PROJECT_REPORTS: [string, string, string][] = [
  ["jobRegister", "Job register", "Every job with status, customer, contract and budget"],
  ["jobBudget", "Job budget report", "Budget lines by version, category and period"],
  ["budgetVsActual", "Budget vs actual", "Budget, committed, actual, variance, ETC and EAC by category"],
  ["jobIncome", "Job income", "Revenue postings by job"],
  ["jobExpense", "Job expense", "Cost postings by job and category"],
  ["iouOutstanding", "IOU outstanding", "Open IOUs with ageing"],
  ["iouSettlement", "IOU settlement", "Every settled expense line with receipt or exception"],
  ["supplierCost", "Supplier cost by job", "Bills and payables by job and supplier"],
  ["customerBilling", "Customer billing", "Invoices, tax invoice numbers and collections by job"],
  ["jobCashFlow", "Job cash flow", "Receipts, payments, IOUs and refunds by job"],
  ["jobProfitability", "Job P&L / profitability", "Revenue, direct cost, overheads, net profit and margin"],
  ["jobCostingLedger", "Job costing ledger", "Every GL line tagged with a job"],
  ["jobClosure", "Job closure", "Closure checklist status and final profit"],
  ["unallocated", "Unallocated transactions", "Job-cost and project-revenue postings with no job"],
];
export function ProjectReports({ company, selected }: { company: Row; selected?: string }) {
  const [id, setId] = useState(selected || "");
  const [from, setFrom] = useState(day().slice(0, 4) + "-01-01"), [to, setTo] = useState(day());
  const [rows, setRows] = useState<Row[] | null>(null), [error, setError] = useState("");
  useEffect(() => setId(selected || ""), [selected]);
  useEffect(() => { if (!id) return; setRows(null); setError(""); api(`/projects/report/${id}?companyId=${company.id}&from=${from}&to=${to}`).then(setRows).catch((e) => setError(e.message)); }, [id, from, to, company.id]);
  const def = PROJECT_REPORTS.find((r) => r[0] === id);
  if (!def) return (
    <div className="report-index"><section className="report-group"><h3>Projects</h3><div className="report-cards">
      {PROJECT_REPORTS.map(([k, t, a]) => <a key={k} className="report-card" href={`#project-reports?r=${k}`}><strong>{t}</strong><span>{a}</span></a>)}
      <a className="report-card" href="#statements?k=profit-loss"><strong>Company P&L</strong><span>Job costs sit in cost of sales; ties to the trial balance</span></a>
    </div></section></div>
  );
  return (
    <div>
      <div className="card record-toolbar"><a className="btn secondary" href="#project-reports">‹ All project reports</a><strong className="report-title">{def[1]}</strong><label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
      {error && <p className="error">{error}</p>}
      {!rows && !error && <p role="status">Running report…</p>}
      {rows && <DataGrid key={id} rows={rows} name={def[1]} company={company} gridKey={"project-report:" + id} />}
    </div>
  );
}

// ---------------- Administrator: activation and team access guide ----------------
type Perm = { moduleCode: string; canRead?: boolean; canWrite?: boolean; canApprove?: boolean; canDelete?: boolean; bankRole?: string };
const P = (moduleCode: string, level: "R" | "W" | "A", extra: Partial<Perm> = {}): Perm => ({ moduleCode, canRead: true, canWrite: level !== "R", canApprove: level === "A", ...extra });
export const TEAMS: { id: string; name: string; does: string[]; perms: Perm[]; projects?: boolean }[] = [
  { id: "receivables", name: "Receivables team", does: ["Customer invoices, cash sales, debit/credit memos", "Receipts, prepayments and applications", "Customer ageing and statements"], perms: [P("SALES", "W"), P("REPORTS", "R")] },
  { id: "payables", name: "Payables team", does: ["Supplier bills, bills from GRN, debit memos", "Supplier payments and prepayments", "GRNI and supplier reports"], perms: [P("PURCHASES", "W"), P("REPORTS", "R")] },
  { id: "sales", name: "Sales team", does: ["Quotes and sales orders, convert to invoice", "Price lists and customer profiles", "Stock availability on orders"], perms: [P("SALES", "W"), P("INVENTORY", "R"), P("REPORTS", "R")] },
  { id: "purchasing", name: "Purchasing team", does: ["Requisitions, purchase orders and GRNs", "Supplier prices and RFQs", "Open PO and spend reports"], perms: [P("PURCHASES", "W"), P("INVENTORY", "R"), P("REPORTS", "R")] },
  { id: "stores", name: "Stores / inventory", does: ["Stock adjustments, transfers and counts", "Goods issue notes, production issues", "Stock dashboard and ledger"], perms: [P("INVENTORY", "W"), P("REPORTS", "R")] },
  { id: "finance-user", name: "Finance user", does: ["Journals, bank movements, bank reconciliation", "Month-end checklist, statements", "Job costing review and allocations (with Projects)"], perms: [P("ACCOUNTING", "W"), P("BANKING", "W", { bankRole: "CLERK" }), P("FINANCE", "W"), P("REPORTS", "R"), P("SALES", "R"), P("PURCHASES", "R")] },
  { id: "finance-manager", name: "Finance manager", does: ["Everything a finance user does", "Approve postings, reconciliations, write-offs", "Close periods and jobs"], perms: [P("ACCOUNTING", "A"), P("BANKING", "A", { bankRole: "FINANCE_MANAGER" }), P("FINANCE", "A"), P("REPORTS", "R"), P("SALES", "A"), P("PURCHASES", "A"), P("CONTROLS", "R")] },
  { id: "pm", name: "Project managers", projects: true, does: ["Create jobs, budgets and forecasts (ETC)", "Raise IOUs, timesheets, material issues, POs for their jobs", "PM dashboard and job P&L"], perms: [P("PROJECTS", "W"), P("PURCHASES", "W"), P("INVENTORY", "R"), P("REPORTS", "R")] },
  { id: "dept-head", name: "Department heads", projects: true, does: ["Approve jobs, budgets, IOUs and timesheets", "Review budget vs actual", "Cannot approve their own requests"], perms: [P("PROJECTS", "A"), P("PURCHASES", "R"), P("REPORTS", "R")] },
  { id: "project-finance", name: "Project finance", projects: true, does: ["Disburse and settle IOUs, post timesheets", "Allocate overheads, bill milestones", "Run job closure checklist and close jobs"], perms: [P("PROJECTS", "A"), P("ACCOUNTING", "W"), P("SALES", "W"), P("PURCHASES", "W"), P("REPORTS", "R")] },
  { id: "management", name: "Management", does: ["Read-only access to every module", "Management, stock and project dashboards", "All statements and reports"], perms: ["SALES", "PURCHASES", "INVENTORY", "ACCOUNTING", "BANKING", "FINANCE", "ASSETS", "REPORTS", "PROJECTS"].map((x) => P(x, "R", x === "BANKING" ? { bankRole: "AUDITOR" } : {})) },
];
export function AccessGuide({ data, company, perform, isAdmin }: { data: Row; company: Row; perform: Perform; isAdmin: boolean }) {
  const on = !!data.controlSettings?.[0]?.enableProjects;
  const [team, setTeam] = useState(TEAMS[0].id), [user, setUser] = useState(""), [mode, setMode] = useState("MERGE"), [msg, setMsg] = useState(""), [error, setError] = useState("");
  const t = TEAMS.find((x) => x.id === team)!;
  const users = (data.users || []).filter((u: Row) => u.role !== "ADMIN" && u.isActive !== false);
  const has = (u: Row, code: string) => (u.permissions || []).find((p: Row) => p.companyId === company.id && p.moduleCode === code);
  if (!isAdmin) return <p className="muted">Only an administrator can manage access.</p>;
  return (
    <div className="access-guide">
      <section className="card editor">
        <h3>Projects module</h3>
        <p>{on ? "Active. Users with Projects access see the Projects workspace; job fields appear on invoices, bills, orders, journals and bank entries." : "Inactive. Activating creates job-cost accounts (5100–5190), the employee advance account (1460), project revenue (4200), cost categories and job numbering."}</p>
        <button className="btn" onClick={async () => { setError(""); try { await perform("/projects/activate", { enabled: !on }); setMsg(on ? "Projects module deactivated." : "Projects module activated."); } catch (e: any) { setError(e.message); } }}>{on ? "Deactivate Projects" : "Activate Projects module"}</button>
      </section>
      <section className="card editor">
        <h3>Team access templates</h3>
        <div className="team-grid">
          {TEAMS.filter((x) => on || !x.projects).map((x) => (
            <button type="button" key={x.id} className={"team-card " + (team === x.id ? "on" : "")} onClick={() => setTeam(x.id)}>
              <strong>{x.name}</strong>
              <ul>{x.does.map((d) => <li key={d}>{d}</li>)}</ul>
              <small>{x.perms.map((p) => `${pretty(p.moduleCode)} ${p.canApprove ? "approve" : p.canWrite ? "write" : "read"}`).join(" · ")}</small>
            </button>
          ))}
        </div>
        <div className="editor-grid">
          <label><span>User</span><select aria-label="User" value={user} onChange={(e) => setUser(e.target.value)}><option value="">Choose…</option>{users.map((u: Row) => <option key={u.id} value={u.id}>{u.fullName} ({u.email})</option>)}</select></label>
          <label><span>How</span><select value={mode} onChange={(e) => setMode(e.target.value)}><option value="MERGE">Add to the user's current access</option><option value="REPLACE">Replace the user's access in this company</option></select></label>
        </div>
        <button className="btn" disabled={!user} onClick={async () => { setMsg(""); setError(""); try { await perform("/projects/access/" + user, { template: t.name, mode, permissions: t.perms }); setMsg(`${t.name} access applied. The user sees it at next sign-in or refresh.`); } catch (e: any) { setError(e.message); } }}>Apply “{t.name}”</button>
        {error && <p role="alert" className="error">{error}</p>}
        {msg && <p role="status" className="notice">{msg}</p>}
      </section>
      <section className="card">
        <h3>Who can do what today</h3>
        <table className="data-table compact"><thead><tr><th>User</th><th>Template</th>{["SALES", "PURCHASES", "INVENTORY", "ACCOUNTING", "BANKING", "FINANCE", "REPORTS", ...(on ? ["PROJECTS"] : [])].map((x) => <th key={x}>{pretty(x)}</th>)}</tr></thead><tbody>
          {(data.users || []).map((u: Row) => <tr key={u.id}><td>{u.fullName}</td><td>{u.role === "ADMIN" ? "Administrator" : u.accessTemplate || "—"}</td>{["SALES", "PURCHASES", "INVENTORY", "ACCOUNTING", "BANKING", "FINANCE", "REPORTS", ...(on ? ["PROJECTS"] : [])].map((x) => { const p = has(u, x); return <td key={x}>{u.role === "ADMIN" ? "All" : !p ? "" : p.canApprove ? "Approve" : p.canWrite ? "Write" : p.canRead ? "Read" : ""}</td>; })}</tr>)}
        </tbody></table>
      </section>
    </div>
  );
}
export const useProjectsOn = (data: Row) => useMemo(() => !!data.controlSettings?.[0]?.enableProjects, [data.controlSettings]);
