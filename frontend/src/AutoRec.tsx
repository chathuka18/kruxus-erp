// 2.6: bank reconciliation on one screen. Load the statement, answer what is left, finish.
import { ask, confirmAsk } from "./ask";
import { Sel } from "./Lookup";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, day, id as newId, money, Row } from "./client";
import { DataGrid } from "./Grid";

const HOW: Record<string, string> = { AUTO: "Matched automatically", AUTO_POSTED: "Posted automatically", CORRECTION: "Cleared against its reversal", BANK_ERROR: "Bank error", SUGGESTED_ACCEPTED: "Confirmed", CREATED_FROM_LINE: "Entered here", MANUAL: "Matched by hand" };
const nice = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const toBase64 = async (f: File) => { const b = new Uint8Array(await f.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 16384) s += String.fromCharCode(...b.subarray(i, i + 16384)); return btoa(s); };

export function AutoRec({ company, data, canWrite, canManage, onOpen, onChanged }: { company: Row; data: Row; canWrite: boolean; canManage: boolean; onOpen: (kind: string, id: number) => void; onChanged: () => void }) {
  const banks = ((data.bankAccounts || []) as Row[]).filter((b) => b.isActive !== false).sort((a, b) => Number(/card|clearing|petty|cash in hand/i.test(`${a.code} ${a.name}`)) - Number(/card|clearing|petty|cash in hand/i.test(`${b.code} ${b.name}`)) || a.id - b.id);
  const [bankId, setBankId] = useState<number>(() => { let n = 0; try { n = Number(localStorage.getItem("kruxus_rec_bank_" + company.id)); } catch {} return banks.some((b) => b.id === n) ? n : banks[0]?.id || 0; });
  const [v, setV] = useState<Row | null>(null), [tab, setTab] = useState("todo"), [busy, setBusy] = useState(""), [err, setErr] = useState(""), [note, setNote] = useState(""), [open, setOpen] = useState(0), [cols, setCols] = useState<Row | null>(null), [over, setOver] = useState(false), [closing, setClosing] = useState("");
  const input = useRef<HTMLInputElement>(null), cur = v?.bank?.currencyCode || company.baseCurrency, m = (n: number) => money(n, cur);
  const load = (b = bankId) => (b ? api(`/bank/board?companyId=${company.id}&bankAccountId=${b}`).then((r) => { setV(r); return r; }).catch((e) => { setErr(e.message); return null; }) : Promise.resolve(null));
  useEffect(() => {
    setV(null); setErr(""); setOpen(0); setClosing("");
    try { localStorage.setItem("kruxus_rec_bank_" + company.id, String(bankId)); } catch {}
    // entries made since the last visit are matched as the screen opens
    load().then((r) => { if (canWrite && r?.todo?.length && !["SUBMITTED"].includes(r.session?.status) && (!r.bank.runAt || Date.now() - Date.parse(r.bank.runAt) > 60000)) api("/bank/auto-run", { companyId: company.id, bankAccountId: bankId, _: newId() }).then((x) => { if (x.matched || x.posted) { setNote(`${x.matched + x.posted} more line(s) settled automatically`); load(); onChanged(); } }).catch(() => {}); });
  }, [bankId, company.id]);
  async function act(action: string, b: Row = {}, say?: (r: Row) => string) {
    setBusy(action + (b.lineId || "")); setErr(""); setNote("");
    try { const r = await api("/bank/" + action, { bankAccountId: bankId, ...b, companyId: company.id }); if (say) setNote(say(r)); setOpen(0); await load(); onChanged(); return r; }
    catch (e: any) { setErr(e.message); return null; } finally { setBusy(""); }
  }
  async function take(f?: File | null, extra: Row = {}) {
    if (!f) return;
    setBusy("import"); setErr(""); setNote("");
    try {
      const r = await api("/bank/auto-import", { companyId: company.id, ...extra, fileName: f.name, fileBase64: await toBase64(f) });
      if (r.needsColumns) { setCols({ ...r, file: f, headerRow: 0, map: {} }); return; }
      setCols(null); setTab("todo");
      setNote(`${r.imported} new line(s) in ${r.bank}: ${r.matched} matched, ${r.posted} posted, ${r.toConfirm} to confirm${r.duplicates ? ` · ${r.duplicates} already loaded` : ""}${r.early ? ` · ${r.early} before the last reconciliation left out` : ""}${r.skipped?.length ? ` · ${r.skipped.length} row(s) not read` : ""}${r.warning ? " · opening balance differs from the last statement" : ""}`);
      if (r.bankAccountId !== bankId) setBankId(r.bankAccountId); else await load();
      onChanged();
    } catch (e: any) { setErr(e.message); } finally { setBusy(""); if (input.current) input.current.value = ""; }
  }
  if (!banks.length) return <div className="empty-state"><strong>No bank account yet</strong><a className="btn" href="#bankAccounts">Add a cash account</a></div>;
  const total = v ? v.todo.length + v.done.length : 0, sure = v ? v.todo.filter((l: Row) => l.proposal.ready && !l.proposal.module && !l.proposal.last).length : 0, waiting = v?.session?.status === "SUBMITTED", diff = v?.balance.statementClosingBalanceMinor == null ? null : v.balance.differenceMinor;
  const tabs: [string, string, number | null][] = v ? [["todo", "To confirm", v.todo.length], ["done", "Done", v.done.length], ["open", "Not yet at the bank", v.outstanding.length], ["rules", "Rules", v.rules.length], ["history", "History", null], ...(canManage ? [["settings", "Settings", null] as [string, string, null]] : [])] : [];
  return (
    <div className={"autorec" + (over ? " over" : "")} onDragOver={(e) => { if (canWrite) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); if (canWrite) take(e.dataTransfer.files[0]); }}>
      <section className="card rec-head">
        <label className="rec-bank"><span>Bank account</span><select aria-label="Bank account" value={bankId} onChange={(e) => setBankId(Number(e.target.value))}>{banks.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</select></label>
        {v && <div className="rec-meta"><small>Reconciled to</small><strong>{v.bank.lastReconciledDate ? nice(v.bank.lastReconciledDate) : "—"}</strong></div>}
        {v && total > 0 && <div className="rec-meta"><small>Statement to</small><strong>{nice(v.to)}</strong></div>}
        <span className="grow" />
        {canWrite && <><input ref={input} type="file" hidden aria-label="Statement file" accept=".csv,.txt,.xlsx,.xml,.sta,.mt940,.940,.942" onChange={(e) => take(e.target.files?.[0])} />
          <button className="btn" disabled={!!busy} onClick={() => input.current?.click()}>{busy === "import" ? "Reading…" : "Load statement"}</button></>}
      </section>
      {err && <p className="error" role="alert">{err}</p>}{note && <p className="notice" role="status">{note}</p>}
      {cols && <Columns cols={cols} setCols={setCols} onUse={(map, headerRow) => take(cols.file, { bankAccountId: bankId, map, headerRow })} />}
      {!v && !err && <p className="muted">Loading…</p>}
      {v && (
        <>
          <section className="rec-strip">
            <div className="rec-progress card">
              <div className="rec-ring" style={{ "--p": total ? Math.round((v.done.length / total) * 100) : 0 } as React.CSSProperties}><strong>{total ? Math.round((v.done.length / total) * 100) : 0}%</strong></div>
              <div><strong>{total ? `${v.done.length} of ${total} lines settled` : "No statement loaded"}</strong><small>{v.auto} automatically · {v.done.length - v.auto} by you</small></div>
            </div>
            <div className="card"><small>Statement balance{v.balance.worked ? " (worked out)" : ""}</small><strong>{v.balance.statementClosingBalanceMinor == null ? "—" : m(v.balance.statementClosingBalanceMinor)}</strong></div>
            <div className="card"><small>Not yet at the bank</small><strong>{m(v.balance.depositsInTransitMinor - v.balance.unpresentedPaymentsMinor)}</strong></div>
            <div className="card"><small>Ledger balance</small><strong>{m(v.balance.bookBalanceMinor)}</strong></div>
            <div className={"card " + (diff == null ? "" : diff === 0 ? "good" : "bad")}><small>Difference</small><strong>{diff == null ? "—" : m(diff)}</strong></div>
            <div className="card rec-finish">
              {waiting ? (canManage ? <><button className="btn" disabled={!!busy} onClick={() => act("session", { sessionId: v.session.id, version: v.session.version, action: "approve" }, () => "Reconciliation approved")}>Approve</button><button className="btn secondary" disabled={!!busy} onClick={async () => { const reason = (await ask({ title: "Send back", ok: "Send back", fields: [{ key: "reason", label: "Reason", required: true }] }))?.reason; if (reason) act("session", { sessionId: v.session.id, version: v.session.version, action: "reject", reason }, () => "Sent back"); }}>Send back</button></> : <span className="status-pill warn">Waiting for approval</span>)
                : canWrite && <>{v.balance.statementClosingBalanceMinor == null && total > 0 && <input inputMode="decimal" placeholder="Closing balance" aria-label="Closing balance" value={closing} onChange={(e) => setClosing(e.target.value)} />}
                  <button className="btn" disabled={!!busy || !total || v.todo.length > 0 || (diff !== 0 && !closing)} onClick={() => act("auto-finish", closing ? { closingBalanceMinor: Math.round(Number(closing.replace(/,/g, "")) * 100) } : {}, (r) => (r.status === "APPROVED" ? "Reconciliation finished" : "Sent for approval"))}>Finish</button></>}
            </div>
          </section>
          {v.session?.rejectionReason && !waiting && <p className="notice">Sent back: {v.session.rejectionReason}</p>}
          <div className="tabs" role="tablist">{tabs.map(([k, l, n]) => <button key={k} role="tab" aria-selected={tab === k} className={"tab " + (tab === k ? "active" : "")} onClick={() => setTab(k)}>{l}{n != null && <span className="tab-count">{n}</span>}</button>)}
            {tab === "todo" && canWrite && !waiting && sure > 1 && <button className="btn secondary rec-all" disabled={!!busy} onClick={() => act("auto-confirm-all", {}, (r) => `${r.done} confirmed${r.left ? `, ${r.left} left` : ""}`)}>Confirm {sure} ready</button>}</div>
          {tab === "todo" && (v.todo.length ? <div className="rec-list">{v.todo.map((l: Row) => <Line key={l.id} l={l} v={v} data={data} m={m} busy={busy} canWrite={canWrite && !waiting} open={open === l.id} onToggle={() => setOpen(open === l.id ? 0 : l.id)} onDo={(p) => act("auto-apply", { lineId: l.id, ...p })} />)}</div>
            : <div className={"empty-state drop" + (total ? " fine" : "")}><strong>{total ? "Every statement line is settled" : "Drop the bank statement here"}</strong><span>{total ? "" : "Excel, CSV, MT940 or CAMT.053"}</span></div>)}
          {tab === "done" && <DataGrid key={"done" + bankId} name="Settled lines" company={company} rows={v.done.map((l: Row) => ({ ...l, how: HOW[l.how] || l.how, entry: l.items.map((i: Row) => i.number).join(", ") }))} gridKey="rec-done"
            columns={[{ key: "date", label: "Date", type: "date" }, { key: "description", label: "Bank text", type: "text" }, { key: "amountMinor", label: "Amount", type: "money" }, { key: "how", label: "How", type: "text", options: Object.values(HOW) }, { key: "why", label: "Why", type: "text" }, { key: "entry", label: "Entry", type: "text" }] as any}
            actions={(l: Row) => <>{l.items[0] && <button className="btn secondary" onClick={() => onOpen("journals", l.items[0].journalId)}>Open</button>}{canWrite && !waiting && l.status !== "RECONCILED" && <button className="btn link" disabled={!!busy} onClick={() => act("auto-undo", { lineId: l.id }, () => "Taken back")}>Undo</button>}</>} />}
          {tab === "open" && <DataGrid key={"open" + bankId} name="Not yet at the bank" company={company} rows={v.outstanding.map((i: Row, n: number) => ({ ...i, id: n + 1 }))} gridKey="rec-open"
            columns={[{ key: "date", label: "Date", type: "date" }, { key: "number", label: "Document", type: "text" }, { key: "reference", label: "Reference", type: "text" }, { key: "description", label: "Details", type: "text" }, { key: "amountMinor", label: "Amount", type: "money" }, { key: "days", label: "Days", type: "number" }] as any} />}
          {tab === "rules" && <Rules v={v} busy={busy} can={canWrite} act={act} />}
          {tab === "history" && <History v={v} m={m} canManage={canManage} canWrite={canWrite} act={act} />}
          {tab === "settings" && canManage && <Settings key={bankId + ":" + v.bank.version} v={v} data={data} company={company} banks={banks} bankId={bankId} act={act} />}
        </>
      )}
    </div>
  );
}

function Line({ l, v, data, m, busy, canWrite, open, onToggle, onDo }: { l: Row; v: Row; data: Row; m: (n: number) => string; busy: string; canWrite: boolean; open: boolean; onToggle: () => void; onDo: (p: Row) => void }) {
  const p = l.proposal, mine = busy === "auto-apply" + l.id;
  return (
    <article className={"rec-line card" + (open ? " open" : "")}>
      <div className="rec-row">
        <time>{nice(l.date)}</time>
        <div className="rec-text"><strong>{l.description}</strong>{l.reference && l.reference !== l.description && <small>{l.reference}</small>}</div>
        <div className={"rec-amount " + (l.amountMinor < 0 ? "out" : "in")}>{m(l.amountMinor)}</div>
        <div className="rec-idea"><strong>{p.label}</strong><small>{p.why}</small></div>
        <div className="rec-actions">{canWrite && <>{p.ready && p.allowed && <button className="btn" disabled={!!busy} onClick={() => onDo(p)}>{mine ? "…" : "Confirm"}</button>}<button className="btn secondary" aria-expanded={open} onClick={onToggle}>{open ? "Close" : p.ready && p.allowed ? "Other" : "Choose"}</button></>}</div>
      </div>
      {open && <Choose l={l} v={v} data={data} m={m} busy={!!busy} onDo={onDo} />}
    </article>
  );
}

function Choose({ l, v, data, m, busy, onDo }: { l: Row; v: Row; data: Row; m: (n: number) => string; busy: boolean; onDo: (p: Row) => void }) {
  const inward = l.amountMinor > 0, size = Math.abs(l.amountMinor), p = l.proposal;
  const kinds: [string, string][] = [["MATCH", "Match an entry"], ["OTHER", "Post to an account"], ["TRANSFER", "Transfer"], ["PARTY", inward ? "Customer receipt" : "Supplier payment"], ...(inward ? [["SUSPENSE", "Hold"] as [string, string]] : [["RETURNED", "Returned receipt"] as [string, string]])];
  const first = ["CHARGE", "INTEREST", "OTHER", "ASK"].includes(p.type) ? "OTHER" : ["AR_RECEIPT", "AP_PAYMENT"].includes(p.type) ? "PARTY" : ["TRANSFER", "SUSPENSE", "RETURNED"].includes(p.type) ? p.type : l.choices.length ? "MATCH" : "OTHER";
  const [kind, setKind] = useState(first), [keys, setKeys] = useState<string[]>(p.type === "MATCH" ? l.choices[p.index ?? 0]?.items.map((i: Row) => i.key) || [] : []), [gl, setGl] = useState(String(p.glAccountId || "")), [tax, setTax] = useState(String(p.taxCode || "")), [to, setTo] = useState(String(p.toBankAccountId || "")), [party, setParty] = useState(String(p.partyId || "")), [settlement, setSettlement] = useState(String(p.settlementId || "")), [remember, setRemember] = useState(true), [find, setFind] = useState("");
  const items = useMemo(() => (v.outstanding as Row[]).filter((i) => Math.sign(i.amountMinor) === Math.sign(l.amountMinor)).filter((i) => !find || `${i.number} ${i.reference} ${i.description} ${i.amountMinor / 100}`.toLowerCase().includes(find.toLowerCase())).sort((a, b) => Number(keys.includes(b.key)) - Number(keys.includes(a.key)) || Math.abs(Math.abs(a.amountMinor) - size) - Math.abs(Math.abs(b.amountMinor) - size)).slice(0, 40), [v.outstanding, find, l.id]);
  const picked = (v.outstanding as Row[]).filter((i) => keys.includes(i.key)).reduce((n, i) => n + i.amountMinor, 0), gap = l.amountMinor - picked, within = gap === 0 || Math.abs(gap) <= v.bank.amountToleranceMinor;
  const accounts = ((data.accounts || []) as Row[]).filter((a) => a.isActive !== false && !a.isCashAccount).sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const parties = ((data[inward ? "customers" : "suppliers"] || []) as Row[]).filter((x) => x.isActive !== false);
  const docs = ((data.documents || []) as Row[]).filter((d) => d.kind === (inward ? "AR_INVOICE" : "AP_BILL") && d.status === "POSTED" && d.outstandingMinor > 0 && d.partyId === Number(party)).sort((a, b) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date));
  const [alloc, setAlloc] = useState<Record<number, number>>(() => Object.fromEntries((p.allocations || []).map((x: Row) => [x.documentId, x.amountMinor])));
  const used = Object.values(alloc).reduce((n, x) => n + x, 0);
  const flip = (d: Row) => setAlloc((a) => { const n = { ...a }; if (n[d.id]) delete n[d.id]; else { const left = size - Object.values(n).reduce((t, x) => t + x, 0); if (left > 0) n[d.id] = Math.min(left, d.outstandingMinor); } return n; });
  const receipts = ((data.settlements || []) as Row[]).filter((r) => r.kind === "AR_RECEIPT" && r.status === "POSTED" && (r.cashMinor ?? r.totalMinor) === size && r.date <= l.date);
  const keep = <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>Remember for this text</span></label>;
  const go = (text: string, ok: boolean, body: Row) => <button className="btn" disabled={busy || !ok} onClick={() => onDo({ remember, ...body })}>{text}</button>;
  return (
    <div className="rec-choose">
      <div className="seg" role="group" aria-label="What is it">{kinds.map(([k, t]) => <button key={k} aria-pressed={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{t}</button>)}</div>
      {kind === "MATCH" && <>
        <input className="search-input" placeholder="Number, reference or amount" aria-label="Find an entry" value={find} onChange={(e) => setFind(e.target.value)} />
        <div className="rec-pick">{items.map((i) => <label key={i.key} className="check"><input type="checkbox" checked={keys.includes(i.key)} onChange={(e) => setKeys(e.target.checked ? [...keys, i.key] : keys.filter((k) => k !== i.key))} /><span>{nice(i.date)}</span><span><strong>{i.number}</strong> {i.reference !== i.number ? i.reference : ""}</span><span className="muted">{i.description}</span><strong>{m(i.amountMinor)}</strong></label>)}{!items.length && <p className="muted">No open entries.</p>}</div>
        <div className="toolbar-row">{go("Match", keys.length > 0 && within, { type: "MATCH", keys, glAccountId: gap ? v.bank.chargesAccountId : undefined })}<span className={gap ? "bad-text" : "muted"}>{keys.length ? `Selected ${m(picked)}${gap ? ` · difference ${m(gap)}` : ""}` : ""}</span></div></>}
      {kind === "OTHER" && <div className="toolbar-row">
        <Sel kind="accounts" aria-label="Account" value={gl} onChange={(e) => setGl(e.target.value)}><option value="">Account…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Sel>
        <Sel kind="taxRates" aria-label="Tax" value={tax} onChange={(e) => setTax(e.target.value)}><option value="">No tax</option>{((data.taxRates || []) as Row[]).filter((t) => t.isActive !== false && t.rateBasisPoints > 0).map((t) => <option key={t.id} value={t.id}>{t.code} included</option>)}</Sel>
        {keep}{go("Post", !!gl, { type: p.type === "CHARGE" && accounts.find((a) => a.id === Number(gl))?.accountType === "EXPENSE" ? "CHARGE" : p.type === "INTEREST" && accounts.find((a) => a.id === Number(gl))?.accountType === "INCOME" ? "INTEREST" : "OTHER", glAccountId: Number(gl), taxCode: tax || null })}</div>}
      {kind === "TRANSFER" && <div className="toolbar-row"><Sel kind="bankAccounts" aria-label="Other account" value={to} onChange={(e) => setTo(e.target.value)}><option value="">{inward ? "From…" : "To…"}</option>{((data.bankAccounts || []) as Row[]).filter((b) => b.id !== v.bank.id && b.isActive !== false).map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</Sel>{keep}{go("Transfer", !!to, { type: "TRANSFER", toBankAccountId: Number(to), otherLineId: p.type === "TRANSFER" && Number(to) === p.toBankAccountId ? p.otherLineId : undefined })}</div>}
      {kind === "PARTY" && <>
        <div className="toolbar-row"><Sel kind={inward ? "customers" : "suppliers"} aria-label={inward ? "Customer" : "Supplier"} value={party} onChange={(e) => { setParty(e.target.value); setAlloc({}); }}><option value="">{inward ? "Customer…" : "Supplier…"}</option>{parties.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Sel>{keep}</div>
        {!!party && <div className="rec-pick">{docs.map((d) => <label key={d.id} className="check"><input type="checkbox" checked={!!alloc[d.id]} onChange={() => flip(d)} /><span>{nice(d.date)}</span><strong>{d.number}</strong><span className="muted">{m(d.outstandingMinor)}</span><strong>{alloc[d.id] ? m(alloc[d.id]) : ""}</strong></label>)}{!docs.length && <p className="muted">No open {inward ? "invoices" : "bills"}.</p>}</div>}
        <div className="toolbar-row">{go(inward ? "Create receipt" : "Create payment", !!party && used <= size, { type: inward ? "AR_RECEIPT" : "AP_PAYMENT", partyId: Number(party), allocations: Object.entries(alloc).map(([d, a]) => ({ documentId: Number(d), amountMinor: a })) })}{!!party && used < size && <span className="muted">Prepayment {m(size - used)}</span>}</div></>}
      {kind === "RETURNED" && <div className="toolbar-row"><Sel kind="settlements" aria-label="Receipt" value={settlement} onChange={(e) => setSettlement(e.target.value)}><option value="">Receipt…</option>{receipts.map((r) => <option key={r.id} value={r.id}>{r.number} · {r.date} · {r.bank_ref || r.bankRef || ""}</option>)}</Sel>{go("Return receipt", !!settlement, { type: "RETURNED", settlementId: Number(settlement) })}</div>}
      {kind === "SUSPENSE" && <div className="toolbar-row">{v.bank.suspenseAccountId ? go("Hold until identified", true, { type: "SUSPENSE" }) : <span className="muted">Choose the account for unidentified deposits under Settings.</span>}</div>}
    </div>
  );
}

function Columns({ cols, setCols, onUse }: { cols: Row; setCols: (c: Row | null) => void; onUse: (map: Row, headerRow: number) => void }) {
  const wide = Math.max(...cols.sample.map((r: string[]) => r.length)), map = cols.map as Record<string, number>, kinds: [string, string][] = [["", "—"], ["date", "Date"], ["description", "Text"], ["reference", "Reference"], ["chequeNumber", "Cheque no."], ["debit", "Paid out"], ["credit", "Paid in"], ["amount", "Amount"], ["sign", "DR / CR"], ["balance", "Balance"]];
  const of = (i: number) => Object.keys(map).find((k) => map[k] === i) || "", set = (i: number, k: string) => { const n = { ...map }; for (const x of Object.keys(n)) if (n[x] === i || x === k) delete n[x]; if (k) n[k] = i; setCols({ ...cols, map: n }); };
  const ok = map.date !== undefined && map.description !== undefined && ((map.debit !== undefined && map.credit !== undefined) || map.amount !== undefined);
  return (
    <section className="card">
      <div className="access-head"><h3>Columns of {cols.fileName}</h3><span className="grow" /><button className="btn secondary" onClick={() => setCols(null)}>Cancel</button><button className="btn" disabled={!ok} onClick={() => onUse(map, cols.headerRow)}>Use these columns</button></div>
      <div className="table-scroll"><table className="data-table compact"><thead><tr><th>Heading</th>{Array.from({ length: wide }, (_, i) => <th key={i}><select aria-label={`Column ${i + 1}`} value={of(i)} onChange={(e) => set(i, e.target.value)}>{kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></th>)}</tr></thead>
        <tbody>{cols.sample.map((r: string[], n: number) => <tr key={n}><td><input type="radio" name="heading" aria-label={`Row ${n + 1} is the heading`} checked={cols.headerRow === n} onChange={() => setCols({ ...cols, headerRow: n })} /></td>{Array.from({ length: wide }, (_, i) => <td key={i}>{r[i]}</td>)}</tr>)}</tbody></table></div>
    </section>
  );
}

function Rules({ v, busy, can, act }: { v: Row; busy: string; can: boolean; act: (a: string, b?: Row, say?: (r: Row) => string) => Promise<any> }) {
  if (!v.rules.length) return <div className="empty-state"><strong>No rules yet</strong><span>Your answers under To confirm become rules.</span></div>;
  return (
    <div className="card"><table className="data-table record-lines"><thead><tr><th>When the bank writes</th><th>Then</th><th>Answered</th><th>Used</th><th>Runs alone</th><th>On</th><th></th></tr></thead>
      <tbody>{v.rules.map((r: Row) => <tr key={r.id}><td><strong>{r.keyword || r.name}</strong></td><td>{r.does}</td><td>{r.ruleType === "LEARNED" ? `${r.seen}×` : "Set up"}</td><td>{r.used ? `${r.used}×` : "—"}</td>
        <td>{r.posts ? <label className="switch"><input type="checkbox" aria-label={`Run ${r.name} alone`} disabled={!can || !!busy} checked={r.autoConfirm} onChange={(e) => act("auto-rule", { ruleId: r.id, action: "auto", value: e.target.checked })} /><i /></label> : "—"}</td>
        <td><label className="switch"><input type="checkbox" aria-label={`Rule ${r.name} on`} disabled={!can || !!busy} checked={r.isActive} onChange={(e) => act("auto-rule", { ruleId: r.id, action: "active", value: e.target.checked })} /><i /></label></td>
        <td>{can && <button className="btn link" disabled={!!busy} onClick={() => act("auto-rule", { ruleId: r.id, action: "delete" }, () => "Rule removed")}>Remove</button>}</td></tr>)}</tbody></table></div>
  );
}

function History({ v, m, canManage, canWrite, act }: { v: Row; m: (n: number) => string; canManage: boolean; canWrite: boolean; act: (a: string, b?: Row, say?: (r: Row) => string) => Promise<any> }) {
  return (
    <>
      <div className="card"><h3>Reconciliations</h3>{!v.history.length ? <p className="muted">None approved yet.</p> : <table className="data-table record-lines"><thead><tr><th>Period</th><th>Closing balance</th><th>Approved</th><th></th></tr></thead><tbody>{v.history.map((r: Row, i: number) => <tr key={r.id}><td>{nice(r.periodFrom)} – {nice(r.periodTo)}</td><td>{m(r.statementClosingBalanceMinor)}</td><td>{r.approvedAt ? new Date(r.approvedAt).toLocaleString() : ""}</td><td>{i === 0 && canManage && <button className="btn link" onClick={async () => { const reason = (await ask({ title: "Reopen reconciliation", ok: "Reopen", fields: [{ key: "reason", label: "Reason", required: true }] }))?.reason; if (reason) act("session", { sessionId: r.id, version: r.version, action: "reopen", reason }, () => "Reopened"); }}>Reopen</button>}</td></tr>)}</tbody></table>}</div>
      <div className="card"><h3>Statements loaded</h3>{!v.imports.length ? <p className="muted">None yet.</p> : <table className="data-table record-lines"><thead><tr><th>File</th><th>Loaded</th><th>New lines</th><th>Already loaded</th><th>Closing balance</th><th></th></tr></thead><tbody>{v.imports.map((r: Row) => <tr key={r.id}><td>{r.fileName}</td><td>{r.confirmedAt ? new Date(r.confirmedAt).toLocaleString() : ""}</td><td>{r.imported}</td><td>{r.duplicates}</td><td>{r.closingBalanceMinor == null ? "—" : m(r.closingBalanceMinor)}</td><td>{canWrite && <button className="btn link" onClick={async () => { const reason = (await ask({ title: `Remove ${r.fileName}`, ok: "Remove", danger: true, fields: [{ key: "reason", label: "Reason", required: true }] }))?.reason; if (reason) act("undo-import", { importId: r.id, reason }, () => "Statement removed"); }}>Remove</button>}</td></tr>)}</tbody></table>}</div>
    </>
  );
}

function Settings({ v, data, company, banks, bankId, act }: { v: Row; data: Row; company: Row; banks: Row[]; bankId: number; act: (a: string, b?: Row, say?: (r: Row) => string) => Promise<any> }) {
  const s = v.settings, [f, setF] = useState<Row>({ level: s.level, postCharges: s.postCharges, limit: String(s.limitMinor / 100), learnAfter: String(s.learnAfter), matchTransfers: s.matchTransfers, cardClearingId: s.cardClearingId || "", cardFeePct: String(s.cardFeePct), cardFeeAccountId: s.cardFeeAccountId || "", holdAfterDays: String(s.holdAfterDays), autoSubmit: s.autoSubmit, approval: s.approval, chargesAccountId: v.bank.chargesAccountId || "", interestAccountId: v.bank.interestAccountId || "", suspenseAccountId: v.bank.suspenseAccountId || "", tolerance: String(v.bank.amountToleranceMinor / 100), dateWindowDays: String(v.bank.dateWindowDays) }), [feed, setFeed] = useState<Row | null>(null);
  const of = (t: string) => ((data.accounts || []) as Row[]).filter((a) => a.accountType === t && a.isActive !== false).sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const acct = (k: string, label: string, t: string) => <label>{label}<Sel kind="accounts" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">—</option>{of(t).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</Sel></label>;
  const flag = (k: string, label: string) => <label className="rec-flag"><span className="switch"><input type="checkbox" aria-label={label} checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /><i /></span><span>{label}</span></label>;
  const n = (k: string, label: string) => <label>{label}<input inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  const save = () => act("auto-settings", { level: f.level, postCharges: f.postCharges, limitMinor: Math.round(Number(f.limit.replace(/,/g, "")) * 100), learnAfter: Number(f.learnAfter), matchTransfers: f.matchTransfers, cardClearingId: Number(f.cardClearingId) || null, cardFeePct: Number(f.cardFeePct), cardFeeAccountId: Number(f.cardFeeAccountId) || null, holdAfterDays: Number(f.holdAfterDays), autoSubmit: f.autoSubmit, approval: f.approval, chargesAccountId: Number(f.chargesAccountId) || null, interestAccountId: Number(f.interestAccountId) || null, suspenseAccountId: Number(f.suspenseAccountId) || null, amountToleranceMinor: Math.round(Number(f.tolerance) * 100), dateWindowDays: Number(f.dateWindowDays) }, () => "Settings saved");
  return (
    <div className="rec-settings">
      <section className="card"><h3>Matching</h3><div className="editor-grid">
        <label>Match without asking<select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })}><option value="CAREFUL">Reference or cheque number</option><option value="STANDARD">Also amount with a known name</option><option value="FULL">Also an amount that fits one entry only</option></select></label>
        {n("dateWindowDays", "Days between ledger and bank")}{n("tolerance", "Accepted difference")}</div></section>
      <section className="card"><h3>Posting</h3><div className="editor-grid">{acct("chargesAccountId", "Bank charges", "EXPENSE")}{acct("interestAccountId", "Interest received", "INCOME")}{acct("suspenseAccountId", "Unidentified deposits", "LIABILITY")}{n("limit", "Largest amount posted without asking")}{n("learnAfter", "Same answers before a rule runs alone")}{n("holdAfterDays", "Hold unknown deposits after days (0 = never)")}</div>
        <div className="rec-flags">{flag("postCharges", "Post recognised charges and interest")}{flag("matchTransfers", "Post transfers seen on both statements")}</div></section>
      <section className="card"><h3>Card takings</h3><div className="editor-grid"><label>Card clearing account<Sel kind="bankAccounts" value={f.cardClearingId} onChange={(e) => setF({ ...f, cardClearingId: e.target.value })}><option value="">Find by name</option>{banks.filter((b) => b.id !== bankId).map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</Sel></label>{acct("cardFeeAccountId", "Commission", "EXPENSE")}{n("cardFeePct", "Highest commission %")}</div></section>
      <section className="card"><h3>Finishing</h3><div className="editor-grid"><label>Approval<select value={f.approval} onChange={(e) => setF({ ...f, approval: e.target.value })}><option value="TWO_PERSON">By a second person</option><option value="ONE_PERSON">By the finance manager who finishes it</option></select></label></div><div className="rec-flags">{flag("autoSubmit", "Send for approval when everything agrees")}</div></section>
      <div className="toolbar-row"><button className="btn" onClick={save}>Save</button><a className="btn secondary" href="#bank-recon">Detailed matching</a><a className="btn secondary" href="#bank-tick">Tick off by hand</a></div>
      <section className="card"><h3>Statement feed</h3>
        {feed ? <div className="rec-feed"><label>Address<input readOnly value={location.origin + feed.path} onFocus={(e) => e.target.select()} /></label><label>Key (header x-feed-key), shown once<input readOnly value={feed.key} onFocus={(e) => e.target.select()} /></label></div>
          : v.feed ? <p>On since {new Date(v.feed.createdAt).toLocaleDateString()}{v.feed.lastAt ? ` · last ${new Date(v.feed.lastAt).toLocaleString()} · ${v.feed.lastResult}` : " · nothing received yet"}</p> : <p className="muted">Off</p>}
        <div className="toolbar-row"><button className="btn secondary" onClick={async () => { if (v.feed && !(await confirmAsk("Create a new key?", "The present key stops working.", "Create"))) return; const r = await api("/bank/feed-create", { companyId: company.id, bankAccountId: bankId, _: newId() }).catch((e) => { window.alert(e.message); return null; }); if (r) setFeed(r); }}>{v.feed ? "New key" : "Create address"}</button>{v.feed && <button className="btn link" onClick={() => { setFeed(null); act("feed-stop", {}, () => "Statement feed stopped"); }}>Stop</button>}</div></section>
    </div>
  );
}
