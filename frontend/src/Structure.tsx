// KRUXUS 1.9 screens: attachments, Excel/CSV master import, fixed-asset
// processes and reports, AR write-off, ageing and subledger-to-GL checks.
import React, { useEffect, useMemo, useRef, useState } from "react";
import ExcelJS from "exceljs";
import { api, day, money, Row } from "./client";
import { DataGrid } from "./Grid";

type Perform = (path: string, b: Row, method?: string) => Promise<any>;
const q = (company: Row, extra: Row = {}) => "companyId=" + company.id + Object.entries(extra).filter(([, v]) => v !== "" && v != null).map(([k, v]) => `&${k}=${encodeURIComponent(String(v))}`).join("");
const toMinor = (v: string) => Math.round(Number(String(v || "0").replace(/,/g, "")) * 100);
const monthNow = () => day().slice(0, 7);
function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const b64ToBlob = (b64: string, type: string) => {
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
};
const readBase64 = (file: File) => new Promise<string>((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] || "");
  r.onerror = () => bad(Error("Could not read " + file.name));
  r.readAsDataURL(file);
});
const kb = (n: number) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

// ---------------------------------------------------------------- attachments
export function Attachments({ kind, id, company, canWrite }: { kind: string; id: number; company: Row; canWrite: boolean }) {
  const [rows, setRows] = useState<Row[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [note, setNote] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const load = () => api(`/attachments?${q(company, { kind, id })}`).then(setRows).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [kind, id]);
  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true); setErr("");
    try {
      for (const file of Array.from(files)) {
        if (file.size > 8 * 1024 * 1024) throw Error(`${file.name} is larger than 8 MB`);
        await api("/attachments", { companyId: company.id, entityKind: kind, entityId: id, fileName: file.name, mimeType: file.type || "application/octet-stream", note, dataBase64: await readBase64(file) });
      }
      setNote("");
      await load();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  const [preview, setPreview] = useState<{ url: string; type: string; name: string } | null>(null);
  async function open(r: Row, download = false) {
    try {
      const f = await api(`/attachments/${r.id}/file?${q(company)}`);
      const blob = b64ToBlob(f.dataBase64, f.mimeType);
      if (!download && /^(image\/|application\/pdf)/.test(f.mimeType)) { if (preview) URL.revokeObjectURL(preview.url); setPreview({ url: URL.createObjectURL(blob), type: f.mimeType, name: f.fileName }); }
      else saveBlob(blob, f.fileName);
    } catch (e: any) { setErr(e.message); }
  }
  async function remove(r: Row) {
    if (!window.confirm(`Remove ${r.fileName}? The removal is kept in the audit history.`)) return;
    try { await api(`/attachments/${r.id}/remove`, { companyId: company.id }); await load(); } catch (e: any) { setErr(e.message); }
  }
  return (
    <div className="attachments">
      {err && <p className="error" role="alert">{err}</p>}
      {canWrite && (
        <div className="attach-drop" onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add("over"); }} onDragLeave={(e) => e.currentTarget.classList.remove("over")} onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); upload(e.dataTransfer.files); }}>
          <span className="attach-icon" aria-hidden>📎</span>
          <strong>Drag files here</strong>
          <span className="muted">or</span>
          <label className="btn secondary">Choose files<input ref={input} type="file" multiple hidden aria-label="Choose files to attach" onChange={(e) => upload(e.target.files)} disabled={busy} /></label>
          <input type="text" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Attachment note" />
          <small className="muted">PDF, images, Excel, Word, up to 8 MB each. PDFs and images open in a preview.</small>
        </div>
      )}
      {busy && <p role="status">Uploading…</p>}
      {!rows.length ? <p className="muted">No files attached yet.</p> : (
        <table className="data-table record-lines">
          <thead><tr><th>File</th><th>Note</th><th>Size</th><th>Added</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><button className="link-btn" onClick={() => open(r)}>{r.fileName}</button></td>
              <td>{r.note || ""}</td><td>{kb(r.size)}</td><td>{new Date(r.createdAt).toLocaleString()}</td>
              <td><button className="btn secondary" onClick={() => open(r, true)}>Download</button> {canWrite && <button className="btn secondary" onClick={() => remove(r)}>Remove</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {preview && (
        <div className="attach-preview">
          <div className="attach-preview-head"><strong>{preview.name}</strong><button className="btn secondary" onClick={() => { URL.revokeObjectURL(preview.url); setPreview(null); }}>Close preview</button></div>
          {preview.type.startsWith("image/") ? <img src={preview.url} alt={preview.name} /> : <iframe src={preview.url} title={preview.name} />}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- data import
type Spec = { title: string; module: string; columns: { key: string; label: string; required?: boolean; options?: string[]; lookup?: string; type?: string; example?: string; hint?: string }[] };
const IMPORT_GROUPS: [string, string[]][] = [
  ["General ledger", ["accounts", "taxRates", "deferralCodes"]],
  ["Receivables & payables", ["customerClasses", "customers", "vendorClasses", "suppliers"]],
  ["Opening balances (go-live)", ["glOpening", "arOpening", "apOpening", "stockOpening"]],
  ["Transactions", ["journals", "arInvoices"]],
  ["Inventory", ["unitsOfMeasure", "warehouses", "itemClasses", "items", "reasonCodes"]],
  ["Cash management", ["bankAccounts", "paymentMethods", "entryTypes"]],
  ["Fixed assets", ["assetCategories", "assets"]],
];
function cellValue(v: any): any {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v) return cellValue(v.result);
    if ("richText" in v) return v.richText.map((x: Row) => x.text).join("");
    if ("text" in v) return String(v.text);
    if ("hyperlink" in v) return String(v.text || v.hyperlink);
  }
  return v;
}
function parseCsvText(input: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  const text = input.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; continue; }
    if (ch === '"') quoted = true;
    else if (ch === "," || ch === ";" || ch === "\t") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim()));
}
export function DataImport({ company, onDone }: { company: Row; onDone: () => void }) {
  const [specs, setSpecs] = useState<Record<string, Spec>>({}), [kind, setKind] = useState("customers");
  const [file, setFile] = useState(""), [records, setRecords] = useState<Row[]>([]), [result, setResult] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  useEffect(() => { api("/import/specs").then(setSpecs).catch((e) => setErr(e.message)); }, []);
  const spec = specs[kind];
  useEffect(() => { setRecords([]); setResult(null); setFile(""); }, [kind]);
  async function template() {
    if (!spec) return;
    setBusy(true);
    try {
      const lookups = await api(`/import/lookups/${kind}?${q(company)}`);
      const wb = new ExcelJS.Workbook();
      wb.creator = "KRUXUS";
      const ws = wb.addWorksheet("Template", { views: [{ state: "frozen", ySplit: 1 }] });
      ws.columns = spec.columns.map((c) => ({ header: c.label + (c.required ? " *" : ""), key: c.key, width: Math.max(14, Math.min(40, c.label.length + 4)) }));
      ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      ws.getRow(1).eachCell((cell, i) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: spec.columns[i - 1].required ? "FFB42318" : "FF344054" } }; cell.note = [spec.columns[i - 1].hint, spec.columns[i - 1].options ? "Allowed: " + spec.columns[i - 1].options!.join(", ") : "", spec.columns[i - 1].lookup ? "Enter a code from the Codes sheet" : ""].filter(Boolean).join("\n") || spec.columns[i - 1].label; });
      spec.columns.forEach((c, i) => {
        if (c.options) for (let r = 2; r <= 501; r++) ws.getCell(r, i + 1).dataValidation = { type: "list", allowBlank: true, formulae: ['"' + c.options.join(",") + '"'], showErrorMessage: true, errorTitle: c.label, error: "Choose a value from the list" };
        if (c.type === "boolean") for (let r = 2; r <= 501; r++) ws.getCell(r, i + 1).dataValidation = { type: "list", allowBlank: true, formulae: ['"Yes,No"'] };
        if (c.type === "money") ws.getColumn(i + 1).numFmt = "#,##0.00";
        if (c.type === "date") ws.getColumn(i + 1).numFmt = "yyyy-mm-dd";
      });
      const help = wb.addWorksheet("Instructions");
      help.columns = [{ header: "Column", key: "label", width: 34 }, { header: "Required", key: "req", width: 10 }, { header: "What to enter", key: "what", width: 70 }, { header: "Example", key: "ex", width: 22 }];
      help.getRow(1).font = { bold: true };
      help.addRow({ label: `${spec.title}: fill the Template sheet, one row per record, then upload the file in Administration › Data import.` });
      help.addRow({ label: "Amounts are normal values (1,500.00). Dates are YYYY-MM-DD. Codes must already exist (see the Codes sheet) or be earlier rows of this file. Existing codes are never overwritten." });
      for (const c of spec.columns) help.addRow({ label: c.label, req: c.required ? "Yes" : "", what: [c.hint, c.options ? "One of: " + c.options.join(", ") : "", c.lookup ? `Code of an existing ${c.lookup.replace(/([A-Z])/g, " $1").toLowerCase()}` : "", c.type === "money" ? "Amount" : c.type === "boolean" ? "Yes or No" : c.type === "date" ? "Date YYYY-MM-DD" : c.type === "percent" ? "Percentage, e.g. 18" : ""].filter(Boolean).join(". "), ex: c.example || "" });
      const codes = wb.addWorksheet("Codes");
      let col = 1;
      for (const [name, list] of Object.entries(lookups as Record<string, Row[]>)) {
        codes.getCell(1, col).value = name; codes.getCell(1, col).font = { bold: true };
        codes.getCell(2, col).value = "Code"; codes.getCell(2, col + 1).value = "Name";
        list.forEach((r, i) => { codes.getCell(i + 3, col).value = r.code; codes.getCell(i + 3, col + 1).value = r.name + (r.type ? ` (${r.type})` : ""); });
        codes.getColumn(col).width = 14; codes.getColumn(col + 1).width = 36;
        col += 3;
      }
      const buf = await wb.xlsx.writeBuffer();
      saveBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `KRUXUS import - ${spec.title}.xlsx`);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function read(f: File | undefined) {
    if (!f || !spec) return;
    setErr(""); setResult(null); setRecords([]); setFile(f.name);
    try {
      let grid: any[][] = [];
      if (/\.csv$|\.txt$/i.test(f.name)) grid = parseCsvText(await f.text());
      else if (/\.xlsx$/i.test(f.name)) {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await f.arrayBuffer());
        const ws = wb.getWorksheet("Template") || wb.worksheets[0];
        ws.eachRow({ includeEmpty: false }, (row, n) => { const vals: any[] = []; for (let i = 1; i <= Math.max(row.cellCount, spec.columns.length); i++) vals.push(cellValue(row.getCell(i).value)); grid.push([n, ...vals]); });
        grid = grid.map((r) => r);
      } else throw Error("Upload an Excel workbook (.xlsx) or a CSV file. Old .xls files: open in Excel and save as .xlsx first.");
      const rowsWithNo = /\.xlsx$/i.test(f.name) ? grid : grid.map((r, i) => [i + 1, ...r]);
      if (rowsWithNo.length < 2) throw Error("The file has a header row but no data rows");
      const norm = (s: any) => String(s ?? "").replace(/\*/g, "").trim().toLowerCase();
      const header = rowsWithNo[0].slice(1).map(norm);
      const map = header.map((h: string) => spec.columns.find((c) => norm(c.label) === h || c.key.toLowerCase() === h)?.key || "");
      const missing = spec.columns.filter((c) => c.required && !map.includes(c.key)).map((c) => c.label);
      if (missing.length) throw Error("Missing required column(s): " + missing.join(", ") + ". Download the template to see the expected headings.");
      const recs = rowsWithNo.slice(1).map((r) => { const o: Row = { __row: r[0] }; map.forEach((k: string, i: number) => { if (k) o[k] = r[i + 1]; }); return o; }).filter((o) => Object.entries(o).some(([k, v]) => k !== "__row" && String(v ?? "").trim()));
      if (!recs.length) throw Error("No data rows found under the heading row");
      setRecords(recs);
      await validate(recs, true);
    } catch (e: any) { setErr(e.message); }
  }
  async function validate(recs: Row[], preview: boolean) {
    setBusy(true); setErr("");
    try {
      const r = await api("/import/masters", { companyId: company.id, kind, records: recs, preview, fileName: file });
      setResult(r);
      if (r.committed) onDone();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="import-wizard">
      <div className="card">
        <h3>1. Choose what to import</h3>
        <div className="import-kinds">
          {IMPORT_GROUPS.map(([g, kinds]) => (
            <fieldset key={g}><legend>{g}</legend>
              {kinds.filter((k) => specs[k]).map((k) => <label key={k} className={kind === k ? "chip active" : "chip"}><input type="radio" name="import-kind" checked={kind === k} onChange={() => setKind(k)} />{specs[k].title}</label>)}
            </fieldset>
          ))}
        </div>
        <ol className="import-order">
          <li><strong>Set-up:</strong> chart of accounts → tax codes → deferral codes</li>
          <li><strong>Classes:</strong> customer classes → vendor classes → item classes → reason codes</li>
          <li><strong>Masters:</strong> customers → suppliers → units → stores → items → cash accounts, payment methods, entry types</li>
          <li><strong>Fixed assets:</strong> asset classes → opening asset register</li>
          <li><strong>Transactions:</strong> journal transactions post as GL batches (GL-000001…) and open from the GL register; AR invoices come in as drafts</li>
          <li><strong>Opening balances</strong> on the go-live date: GL trial balance (without AR, AP and stock accounts) → open customer invoices → open supplier bills → opening stock. Account 3900 must end at zero.</li>
        </ol>
      </div>
      <div className="card">
        <h3>2. Download the template and fill it in</h3>
        <p>The workbook has the <strong>Template</strong> sheet (red headings are required), <strong>Instructions</strong> for each column, and a <strong>Codes</strong> sheet listing the accounts, classes and other codes you can use.</p>
        <button className="btn secondary" disabled={busy || !spec} onClick={template}>Download {spec?.title || ""} template (.xlsx)</button>
      </div>
      <div className="card">
        <h3>3. Upload the file and check it</h3>
        <input type="file" accept=".xlsx,.csv,.txt" aria-label="Upload import file" onChange={(e) => read(e.target.files?.[0])} />
        <p className="muted">Excel (.xlsx) or CSV. Every row is validated first; nothing is saved until you confirm.</p>
        {err && <p className="error" role="alert">{err}</p>}
        {busy && <p role="status">Checking…</p>}
        {result && (
          <>
            <p className={result.errors ? "error" : "notice"} role="status">
              {result.committed ? (result.journals != null ? `Created ${result.journals} journal(s) from ${file}${result.batches?.length ? ` · posted as ${result.batches.join(", ")}` : ""}.` : result.invoices != null ? `Created ${result.invoices} draft invoice(s) from ${file}. Review and post them under Receivables › Invoices.` : `Imported ${result.valid} ${result.title.toLowerCase()} from ${file}.`) : result.errors ? `${result.errors} of ${result.total} rows have problems. Fix them in the file and upload it again.` : `All ${result.total} rows are valid.`}
            </p>
            {!result.committed && !result.errors && <button className="btn" disabled={busy} onClick={() => validate(records, false)}>Import {result.total} rows</button>}
            <div className="table-scroll"><table className="data-table record-lines">
              <thead><tr><th>Row</th><th>Code</th><th>Name</th><th>Result</th></tr></thead>
              <tbody>{(result.results || []).map((r: Row) => <tr key={r.rowNumber} className={r.status === "ERROR" ? "row-error" : ""}><td>{r.rowNumber}</td><td>{r.code}</td><td>{r.name}</td><td>{r.status === "OK" ? (r.message && r.message !== "Ready" ? r.message : result.committed ? "Imported" : "OK") : r.message}</td></tr>)}</tbody>
            </table></div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- fixed assets
export function DepreciationRun({ company, data, perform }: { company: Row; data: Row; perform: Perform }) {
  const [period, setPeriod] = useState(monthNow()), [classId, setClassId] = useState(""), [prev, setPrev] = useState<Row | null>(null), [err, setErr] = useState("");
  const load = () => api(`/fa/depreciation-preview?${q(company, { period, classId })}`).then(setPrev).catch((e) => { setErr(e.message); setPrev(null); });
  useEffect(() => { setErr(""); load(); }, [period, classId]);
  const runs = (data.faDepreciationRuns || []) as Row[];
  return (
    <div>
      <div className="card form-grid">
        <label>Period (month)<input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
        <label>Asset class<select value={classId} onChange={(e) => setClassId(e.target.value)}><option value="">All classes</option>{(data.assetCategories || []).map((c: Row) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></label>
        <p className="muted">Straight-line (or reducing balance) per asset; the first month is prorated by days from the in-service date. Missed months are caught up. One journal is posted for the run.</p>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {prev && (
        <div className="card">
          <h3>Depreciation due through {prev.through}: {money(prev.totalMinor, company.baseCurrency)}</h3>
          {prev.rows.length ? (
            <>
              <table className="data-table record-lines"><thead><tr><th>Asset</th><th>Description</th><th>Class</th><th className="num">Cost</th><th className="num">Accumulated</th><th className="num">This run</th><th className="num">Book value after</th></tr></thead>
                <tbody>{prev.rows.map((r: Row) => <tr key={r.assetId}><td>{r.code}</td><td>{r.name}</td><td>{r.className}</td><td className="num">{money(r.costMinor, company.baseCurrency)}</td><td className="num">{money(r.accumulatedMinor, company.baseCurrency)}</td><td className="num">{money(r.amountMinor, company.baseCurrency)}</td><td className="num">{money(r.nbvAfterMinor, company.baseCurrency)}</td></tr>)}</tbody></table>
              <button className="btn" onClick={() => perform("/fa/depreciation-run", { period, classId: classId || undefined }).then(load).catch(() => {})}>Post depreciation for {period}</button>
            </>
          ) : <p className="muted">Nothing is due: every active asset is depreciated through this period.</p>}
        </div>
      )}
      {runs.length > 0 && <div className="card"><h3>Posted runs</h3><DataGrid rows={runs.map((r) => ({ number: r.number, period: r.period, date: r.date, assets: r.lines?.length, totalMinor: r.totalMinor, journalId: r.journalId }))} name="Depreciation runs" company={company} /></div>}
    </div>
  );
}
export function ConvertPurchases({ company, data, perform }: { company: Row; data: Row; perform: Perform }) {
  const [rows, setRows] = useState<Row[]>([]), [edit, setEdit] = useState<Record<string, Row>>({}), [err, setErr] = useState("");
  const load = () => api(`/fa/purchase-candidates?${q(company)}`).then(setRows).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [data.journals?.length]);
  const classes = (data.assetCategories || []) as Row[];
  const key = (r: Row) => `${r.journalId}:${r.lineIndex}`;
  const set = (r: Row, patch: Row) => setEdit({ ...edit, [key(r)]: { ...(edit[key(r)] || {}), ...patch } });
  async function convert(r: Row) {
    const e = edit[key(r)] || {};
    const cls = e.categoryId || r.classIds?.[0];
    if (!cls) return setErr("Choose an asset class");
    try {
      await perform("/fa/convert", { journalId: r.journalId, lineIndex: r.lineIndex, categoryId: Number(cls), name: e.name || r.description || r.memo, date: e.date || r.date, costMinor: e.cost ? toMinor(e.cost) : undefined, location: e.location, custodian: e.custodian, serialNumber: e.serialNumber });
      load();
    } catch {}
  }
  return (
    <div className="card">
      <p>Purchases of fixed assets are billed (or received) to the <strong>fixed asset clearing (FA accrual)</strong> account using a non-stock item such as <em>FA-PURCHASE</em>. Each line below is not yet an asset. Converting it creates the asset, places it in service and posts Dr asset cost / Cr FA accrual.</p>
      {err && <p className="error" role="alert">{err}</p>}
      {!rows.length ? <p className="muted">No unconverted fixed-asset purchases.</p> : (
        <div className="table-scroll"><table className="data-table record-lines">
          <thead><tr><th>Date</th><th>Source</th><th className="num">Unconverted</th><th>Asset class</th><th>Description</th><th>Cost (part)</th><th>Location</th><th>Custodian</th><th></th></tr></thead>
          <tbody>{rows.map((r) => { const e = edit[key(r)] || {}; return (
            <tr key={key(r)}>
              <td>{r.date}</td><td>{r.memo}<br /><small className="muted">{r.description}</small></td><td className="num">{money(r.remainingMinor, company.baseCurrency)}</td>
              <td><select value={e.categoryId || r.classIds?.[0] || ""} onChange={(x) => set(r, { categoryId: x.target.value })}>{classes.filter((c) => !r.classIds?.length || r.classIds.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></td>
              <td><input value={e.name ?? (r.description || "")} onChange={(x) => set(r, { name: x.target.value })} aria-label="Asset description" /></td>
              <td><input inputMode="decimal" placeholder={(r.remainingMinor / 100).toFixed(2)} value={e.cost || ""} onChange={(x) => set(r, { cost: x.target.value })} aria-label="Cost" /></td>
              <td><input value={e.location || ""} onChange={(x) => set(r, { location: x.target.value })} aria-label="Location" /></td>
              <td><input value={e.custodian || ""} onChange={(x) => set(r, { custodian: x.target.value })} aria-label="Custodian" /></td>
              <td><button className="btn" onClick={() => convert(r)}>Convert</button></td>
            </tr>); })}</tbody>
        </table></div>
      )}
    </div>
  );
}
const FA_REPORTS: [string, string][] = [["register", "Fixed asset register"], ["by-gl", "FA balance by GL account"], ["schedule", "Depreciation forecast (12 months)"], ["tax", "Tax book vs accounting book"], ["transactions", "Fixed asset transactions"]];
export function FaReports({ company, initial }: { company: Row; initial?: string }) {
  const [kind, setKind] = useState(initial || "register"), [asOf, setAsOf] = useState(day()), [rows, setRows] = useState<Row[]>([]), [err, setErr] = useState("");
  useEffect(() => { setErr(""); api(`/fa/report?${q(company, { kind, asOf })}`).then(setRows).catch((e) => setErr(e.message)); }, [kind, asOf]);
  return (
    <div>
      <div className="card form-grid">
        <label>Report<select value={kind} onChange={(e) => setKind(e.target.value)}>{FA_REPORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>As of<input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></label>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {kind === "by-gl" && rows.some((r) => r.differenceMinor) && <p className="error">The fixed asset subledger and the GL differ. Look for manual journals to the asset accounts.</p>}
      <DataGrid key={kind + asOf} rows={rows} name={FA_REPORTS.find((x) => x[0] === kind)![1]} company={company} />
    </div>
  );
}

// ---------------------------------------------------------------- receivables / payables
export function WriteOff({ company, data, perform }: { company: Row; data: Row; perform: Perform }) {
  const [limit, setLimit] = useState("1000"), [when, setWhen] = useState(day()), [accountId, setAccountId] = useState(""), [reason, setReason] = useState(""), [rows, setRows] = useState<Row[]>([]), [pick, setPick] = useState<number[]>([]), [err, setErr] = useState("");
  useEffect(() => { const a = (data.accounts || []).find((x: Row) => x.code === "6250"); if (a && !accountId) setAccountId(String(a.id)); }, [data.accounts]);
  const load = () => api(`/ar/write-off-candidates?${q(company, { limitMinor: toMinor(limit) })}`).then((r) => { setRows(r); setPick([]); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [limit, data.documents?.length]);
  const total = rows.filter((r) => pick.includes(r.documentId)).reduce((n, r) => n + r.outstandingMinor, 0);
  return (
    <div>
      <div className="card form-grid">
        <label>Write off balances up to<input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
        <label>Date<input type="date" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <label>Write-off / provision account<select value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Choose…</option>{(data.accounts || []).filter((a: Row) => ["EXPENSE", "ASSET"].includes(a.accountType)).map((a: Row) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></label>
        <label>Board approval / reason<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Board minute or reason" /></label>
        <p className="muted">Only customers with <em>Allow write-off</em> ticked on their profile are listed. Posts Dr write-off account / Cr receivables and closes the invoice balance.</p>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="card">
        {!rows.length ? <p className="muted">No open invoices at or below this limit for customers enabled for write-off.</p> : (
          <table className="data-table record-lines"><thead><tr><th><input type="checkbox" aria-label="Select all" checked={pick.length === rows.length} onChange={(e) => setPick(e.target.checked ? rows.map((r) => r.documentId) : [])} /></th><th>Invoice</th><th>Customer</th><th>Date</th><th>Due</th><th className="num">Balance</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.documentId}><td><input type="checkbox" aria-label={"Select " + r.number} checked={pick.includes(r.documentId)} onChange={(e) => setPick(e.target.checked ? [...pick, r.documentId] : pick.filter((x) => x !== r.documentId))} /></td><td>{r.number}</td><td>{r.customer}</td><td>{r.date}</td><td>{r.dueDate}</td><td className="num">{money(r.outstandingMinor, company.baseCurrency)}</td></tr>)}</tbody></table>
        )}
        <button className="btn" disabled={!pick.length || !accountId || !reason} onClick={() => perform("/ar/write-off", { date: when, accountId: Number(accountId), documentIds: pick, reason }).then(load).catch(() => {})}>Write off {pick.length} invoice(s) · {money(total, company.baseCurrency)}</button>
      </div>
    </div>
  );
}
export function Ageing({ company, side }: { company: Row; side: "AR" | "AP" }) {
  const [asOf, setAsOf] = useState(day()), [brackets, setBrackets] = useState("30,60,90,180,365"), [res, setRes] = useState<Row | null>(null), [err, setErr] = useState("");
  useEffect(() => { setErr(""); api(`/subledger/ageing?${q(company, { side, asOf, brackets })}`).then(setRes).catch((e) => setErr(e.message)); }, [asOf, brackets, side]);
  const rows = useMemo(() => (res?.rows || []).map((r: Row) => { const o: Row = { code: r.code, name: r.name }; for (const l of res!.labels) o[l.replace(/[^A-Za-z0-9]+/g, "_") + "Minor"] = r[l]; o.totalMinor = r.totalMinor; o.unappliedMinor = r.unappliedMinor; o.netMinor = r.netMinor; return o; }), [res]);
  return (
    <div>
      <div className="card form-grid">
        <label>Age as of<input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></label>
        <label>Bracket limits (days overdue)<input value={brackets} onChange={(e) => setBrackets(e.target.value)} /></label>
        <p className="muted">By due date. Default gives seven brackets: Current, 1–30, 31–60, 61–90, 91–180, 181–365 and over 365. Unapplied credits and prepayments are shown separately.</p>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <DataGrid key={asOf + brackets} rows={rows} name={side === "AR" ? "AR ageing" : "AP ageing"} company={company}
        columns={[{ key: "code", label: side === "AR" ? "Customer" : "Supplier", type: "text" }, { key: "name", label: "Name", type: "text" }, ...(res?.labels || []).map((l: string) => ({ key: l.replace(/[^A-Za-z0-9]+/g, "_") + "Minor", label: l === "Current" ? "Current" : l.startsWith("Over") ? l + " days" : l + " days", type: "money" as const })), { key: "totalMinor", label: "Total open", type: "money" }, { key: "unappliedMinor", label: "Unapplied credits", type: "money" }, { key: "netMinor", label: "Net balance", type: "money" }]} />
    </div>
  );
}
export function BalanceByGl({ company, side }: { company: Row; side: "AR" | "AP" }) {
  const [asOf, setAsOf] = useState(day()), [rows, setRows] = useState<Row[]>([]), [err, setErr] = useState("");
  useEffect(() => { setErr(""); api(`/subledger/balance-by-gl?${q(company, { side, asOf })}`).then(setRows).catch((e) => setErr(e.message)); }, [asOf, side]);
  return (
    <div>
      <div className="card form-grid"><label>As of<input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></label>
        <p className="muted">Use before closing the {side} period: the subledger (open documents less unapplied credits) must equal the control account in the GL.</p></div>
      {err && <p className="error" role="alert">{err}</p>}
      <DataGrid key={asOf} rows={rows} name={`${side} balance by GL account`} company={company} />
    </div>
  );
}
export function RunRecognition({ company, data, perform }: { company: Row; data: Row; perform: Perform }) {
  const [period, setPeriod] = useState(monthNow()), [code, setCode] = useState("");
  const due = (data.deferrals || []).filter((r: Row) => r.status === "ACTIVE" && !r.runs?.includes(period) && r.date <= period + "-31" && (!code || r.deferralCodeId === Number(code)));
  return (
    <div className="card">
      <div className="form-grid">
        <label>Period<input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
        <label>Deferral code<select value={code} onChange={(e) => setCode(e.target.value)}><option value="">All</option>{(data.deferralCodes || []).map((c: Row) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></label>
      </div>
      <p>{due.length} schedule(s) to recognise for {period}: {due.map((r: Row) => r.name).join(", ") || "none"}.</p>
      <button className="btn" disabled={!due.length} onClick={() => perform("/finance/run-recognition", { period, deferralCodeId: code || undefined }).catch(() => {})}>Run recognition</button>
    </div>
  );
}
