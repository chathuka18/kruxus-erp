// 2.5: VAT returns (schedule, ledger and filing on one screen) and party statements.
import { ask } from "./ask";
import { yearStart } from "./fiscal";
import { PeriodMonth, PeriodRange } from "./Fiscal";
import { Sel } from "./Lookup";
import React, { useEffect, useState } from "react";
import { api, day, money, Row } from "./client";
import { DataGrid } from "./Grid";

type Perform = (path: string, body: Row, method?: string) => Promise<any>;
const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);

export function VatReturns({ company, perform, canFile, onJournal }: { company: Row; perform: Perform; canFile: boolean; onJournal: (id: number) => void }) {
  const [first, setFirst] = useState(day().slice(0, 7)), [last, setLast] = useState(day().slice(0, 7)), [p, setP] = useState<Row | null>(null), [returns, setReturns] = useState<Row[]>([]);
  const [err, setErr] = useState(""), [reason, setReason] = useState(""), [reference, setReference] = useState(""), [again, setAgain] = useState(0);
  const cur = company.baseCurrency, m = (v: number) => money(v, cur), from = first + "-01", to = monthEnd(last >= first ? last : first);
  useEffect(() => { setErr(""); api(`/vat/preview?companyId=${company.id}&from=${from}&to=${to}`).then(setP).catch((e) => { setP(null); setErr(e.message); }); }, [company.id, from, to, again]);
  useEffect(() => { api(`/data/vatReturns?companyId=${company.id}`).then((r) => setReturns(r.items || r.rows || r)).catch(() => setReturns([])); }, [company.id, again]);
  const act = async (path: string, body: Row) => { setErr(""); try { await perform(path, body); setReason(""); setReference(""); setAgain(again + 1); } catch (e: any) { setErr(e.message); } };
  const filed = returns.find((r) => r.status === "FILED" && r.from <= to && r.to >= from);
  return (
    <div className="vat-returns">
      <div className="card record-toolbar">
        <PeriodMonth label="From period" company={company} value={first} onChange={(v) => { if (!v) return; setFirst(v); if (v > last) setLast(v); }} />
        <PeriodMonth label="To period" company={company} value={last} onChange={(v) => v && setLast(v < first ? first : v)} />
        <span style={{ flex: 1 }} />
        <a className="btn secondary" href="#erp-reports?d=vatOutput">Output schedule</a><a className="btn secondary" href="#erp-reports?d=vatInput">Input schedule</a>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {p && (
        <div className="vat-cols">
          <section className="card">
            <h3>Return {first === last ? first : `${first} to ${last}`} {filed && <span className="status-pill ok">Filed</span>}</h3>
            <table className="data-table record-lines"><tbody>
              <tr><td>Standard-rated sales</td><td className="num">{m(p.taxableSalesMinor)}</td></tr>
              <tr><td>Zero-rated sales</td><td className="num">{m(p.zeroRatedMinor)}</td></tr>
              <tr><td>Exempt sales</td><td className="num">{m(p.exemptMinor)}</td></tr>
              <tr><td><strong>Output VAT</strong></td><td className="num"><strong>{m(p.outputVatMinor)}</strong></td></tr>
              <tr><td>Taxable purchases</td><td className="num">{m(p.taxablePurchasesMinor)}</td></tr>
              <tr><td><strong>Input VAT</strong></td><td className="num"><strong>{m(p.inputVatMinor)}</strong></td></tr>
              <tr className="total"><td><strong>{p.payableMinor >= 0 ? "VAT payable" : "VAT refundable"}</strong></td><td className="num"><strong>{m(Math.abs(p.payableMinor))}</strong></td></tr>
            </tbody></table>
            {canFile && !filed && (
              <div className="toolbar-row" style={{ marginTop: 12 }}>
                <input placeholder="Filing reference" aria-label="Filing reference" value={reference} onChange={(e) => setReference(e.target.value)} />
                {!p.reconciles && <input placeholder="Reason for the difference" aria-label="Reason for the difference" value={reason} onChange={(e) => setReason(e.target.value)} />}
                <button className="btn" disabled={(!p.reconciles && !reason.trim()) || (!p.outputVatMinor && !p.inputVatMinor)} onClick={() => act("/vat/returns", { from, to, reason, reference })}>File return</button>
              </div>
            )}
          </section>
          <section className="card">
            <h3>Schedule and ledger <span className={"status-pill " + (p.reconciles ? "ok" : "bad")}>{p.reconciles ? "Agree" : `Differ by ${m(p.differenceMinor)}`}</span></h3>
            <table className="data-table record-lines"><thead><tr><th>VAT</th><th>Line</th><th>Reference</th><th>Date</th><th>Amount</th></tr></thead>
              <tbody>{p.reconciliation.map((r: Row, i: number) => <tr key={i}><td>{r.side}</td><td>{r.line}</td><td>{r.recordId ? <button className="link" onClick={() => onJournal(r.recordId)}>{r.reference}</button> : r.reference}</td><td>{r.date}</td><td className="num">{m(r.amountMinor)}</td></tr>)}</tbody></table>
          </section>
        </div>
      )}
      <section className="card">
        <h3>Returns filed</h3>
        {!returns.length ? <p className="muted">No returns yet.</p> : (
          <table className="data-table record-lines"><thead><tr><th>Return</th><th>Period</th><th>Output</th><th>Input</th><th>Payable</th><th>Reference</th><th>Status</th><th></th></tr></thead>
            <tbody>{returns.map((r) => (
              <tr key={r.id}><td><strong>{r.number}</strong></td><td>{r.from} – {r.to}</td><td className="num">{m(r.outputVatMinor)}</td><td className="num">{m(r.inputVatMinor)}</td><td className="num">{m(r.payableMinor)}</td><td>{r.reference || "—"}</td><td><span className={"status-pill " + (r.status === "FILED" ? "ok" : "")}>{r.status === "FILED" ? "Filed" : "Reopened"}</span></td>
                <td>{r.journalId && <button className="btn link" onClick={() => onJournal(r.journalId)}>Journal</button>}{canFile && r.status === "FILED" && <button className="btn link" onClick={async () => { const v = await ask({ title: `Reopen ${r.number}`, ok: "Reopen", fields: [{ key: "reason", label: "Reason", required: true }] }); if (v) act(`/vat/returns/${r.id}/reopen`, { reason: v.reason }); }}>Reopen</button>}</td></tr>
            ))}</tbody></table>
        )}
      </section>
    </div>
  );
}

export function PartyStatement({ company, data, side }: { company: Row; data: Row; side: "AR" | "AP" }) {
  const parties = ((data[side === "AR" ? "customers" : "suppliers"] || []) as Row[]).slice().sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const [partyId, setParty] = useState<number>(parties[0]?.id || 0), [from, setFrom] = useState(yearStart(company)), [to, setTo] = useState(day()), [rows, setRows] = useState<Row[]>([]), [err, setErr] = useState("");
  useEffect(() => { setErr(""); if (partyId) api(`/subledger/statement?companyId=${company.id}&side=${side}&partyId=${partyId}&from=${from}&to=${to}`).then(setRows).catch((e) => setErr(e.message)); }, [partyId, from, to, side, company.id]);
  const p = parties.find((x) => x.id === partyId), last = rows.at(-1)?.balanceMinor || 0;
  const pretty = (t: string) => t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, " ");
  return (
    <div>
      <div className="card record-toolbar">
        <label>{side === "AR" ? "Customer" : "Supplier"}<Sel kind={side === "AR" ? "customers" : "suppliers"} value={partyId} onChange={(e) => setParty(Number(e.target.value))}>{parties.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Sel></label>
        <PeriodRange company={company} from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }} />
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <span style={{ flex: 1 }} /><div className="statement-balance"><small>Balance at {to}</small><strong>{money(last, company.baseCurrency)}</strong></div>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <DataGrid key={`${partyId}${from}${to}`} name={`Statement ${p?.code || ""}`} company={company} rows={rows.map((r, i) => ({ id: i + 1, date: r.date, type: pretty(r.type), number: r.number, detail: r.detail, debitMinor: r.debitMinor, creditMinor: r.creditMinor, balanceMinor: r.balanceMinor }))}
        columns={[{ key: "date", label: "Date", type: "date" }, { key: "type", label: "Type", type: "text" }, { key: "number", label: "Number", type: "text" }, { key: "detail", label: "Details", type: "text" }, { key: "debitMinor", label: "Debit", type: "money" }, { key: "creditMinor", label: "Credit", type: "money" }, { key: "balanceMinor", label: "Balance", type: "money" }] as any} />
    </div>
  );
}

export function ChequeRegister({ company, onOpen, onPrint, canPrint }: { company: Row; onOpen: (kind: string, id: number) => void; onPrint: (kind: string, id: number) => Promise<any>; canPrint: boolean }) {
  const [dir, setDir] = useState<"OUT" | "IN">("OUT"), [from, setFrom] = useState(yearStart(company)), [to, setTo] = useState(""), [rows, setRows] = useState<Row[]>([]), [err, setErr] = useState(""), [again, setAgain] = useState(0);
  useEffect(() => { setErr(""); api(`/cheques/register?companyId=${company.id}&direction=${dir}&from=${from}${to ? "&to=" + to : ""}`).then(setRows).catch((e) => setErr(e.message)); }, [company.id, dir, from, to, again]);
  const statuses = dir === "OUT" ? ["TO_PRINT", "PRINTED", "CLEARED", "CANCELLED", "RETURNED"] : ["DEPOSITED", "CLEARED", "RETURNED", "CANCELLED"];
  const sum = (s: string) => rows.filter((r) => r.status === s);
  const c = (key: string, label: string, type = "text", more: Row = {}) => ({ key, label, type, ...more });
  return (
    <div>
      <div className="tabs" role="tablist">{([["OUT", "Issued"], ["IN", "Received"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={dir === k} className={"tab " + (dir === k ? "active" : "")} onClick={() => setDir(k)}>{l}</button>)}</div>
      <div className="card record-toolbar">
        <PeriodRange company={company} from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }} />
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <span style={{ flex: 1 }} />
        {statuses.map((s) => sum(s).length > 0 && <div key={s} className="statement-balance"><small>{s.charAt(0) + s.slice(1).toLowerCase().replace("_", " ")} · {sum(s).length}</small><strong>{money(sum(s).reduce((n, r) => n + r.amountMinor, 0), company.baseCurrency)}</strong></div>)}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <DataGrid key={dir + from + to} name="Cheque register" company={company} rows={rows} onOpen={(r: Row) => r.sourceId && onOpen(r.sourceType, r.sourceId)}
        columns={[c("number", "Cheque"), c("date", "Date", "date"), ...(dir === "IN" ? [c("draweeBank", "Drawn on")] : []), c("bankCode", "Bank account"), c("party", dir === "OUT" ? "Payee" : "Received from"), c("amountMinor", "Amount", "money"), c("status", "Status", "text", { options: statuses }), c("clearedDate", "Cleared", "date"), ...(dir === "OUT" ? [c("prints", "Prints", "number")] : []), c("document", "Document")] as any}
        actions={(r: Row) => r.sourceId ? <><button className="btn secondary" onClick={() => onOpen(r.sourceType, r.sourceId)}>Open</button>{dir === "OUT" && canPrint && ["TO_PRINT", "PRINTED"].includes(r.status) && <button className="btn secondary" onClick={() => onPrint(r.sourceType, r.sourceId).then(() => setAgain(again + 1))}>{r.prints ? "Reprint" : "Print"}</button>}</> : null} />
    </div>
  );
}
