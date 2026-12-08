// Printable documents. VAT sales documents follow the IRD tax invoice specimen
// (Gazette 2481/22): title, supplier block top-left, purchaser block top-right,
// serial YYMMM_QQQQ_XXXXX, invoice and supply dates as MM/DD/YYYY, value excl. VAT,
// VAT at rate, total incl. VAT and amount in words.
import React from "react";
import { Row, money } from "./client";

const us = (d?: string) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : "");
const amt = (n: number) => (Number(n || 0) / 100).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  if (n < 1000) return ONES[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " and " + words(n % 100) : "");
  for (const [v, w] of [[1e9, "Billion"], [1e6, "Million"], [1e3, "Thousand"]] as [number, string][])
    if (n >= v) return words(Math.floor(n / v)) + " " + w + (n % v ? (n % v < 100 ? " and " : " ") + words(n % v) : "");
  return "";
}
export function inWords(minor: number, currency = "LKR") {
  const m = Math.abs(Math.round(minor)), r = Math.floor(m / 100), c = m % 100;
  return `${currency === "LKR" ? "Rupees" : currency} ${r ? words(r) : "Zero"}${c ? ` and Cents ${words(c)}` : ""} Only`;
}
const rateOf = (data: Row, l: Row) => { const t = (data.taxRates || []).find((x: Row) => x.id === l.taxRateId); return t ? t.rateBasisPoints / 100 : null; };

function Parties({ company, party, ar }: { company: Row; party: Row; ar: boolean }) {
  const seller = ar ? { tin: company.taxNumber, name: company.name, address: company.address, phone: company.phone } : { tin: party?.taxNumber, name: party?.name, address: party?.address, phone: party?.phone };
  const buyer = ar ? { tin: party?.taxNumber, name: party?.name, address: party?.address, phone: party?.phone } : { tin: company.taxNumber, name: company.name, address: company.address, phone: company.phone };
  const block = (title: string, p: Row) => (
    <div className="party-block">
      <small>{title}</small>
      <p><strong>{p.name}</strong><br />{p.address}</p>
      <p>TIN: <strong>{p.tin || "—"}</strong>{p.phone ? <><br />Tel: {p.phone}</> : null}</p>
    </div>
  );
  return <div className="ird-parties">{block("Supplier", seller)}{block("Purchaser", buyer)}</div>;
}

export function DocumentPrint({ record: r, company, data }: { record: Row; company: Row; data: Row }) {
  const ar = String(r.kind).startsWith("AR"),
    party = data[ar ? "customers" : "suppliers"]?.find((p: Row) => p.id === r.partyId),
    currency = r.currencyCode || company.baseCurrency,
    vat = r.taxMinor > 0,
    settings = data.controlSettings?.[0] || {};
  const title = ar
    ? vat ? (r.docType === "DEBIT_MEMO" ? "TAX DEBIT NOTE" : "TAX INVOICE") : ({ INVOICE: "INVOICE", DEBIT_MEMO: "DEBIT NOTE", CASH_SALE: "CASH SALE" } as Row)[r.docType || "INVOICE"]
    : ({ BILL: "SUPPLIER INVOICE", CREDIT_ADJ: "SUPPLIER CREDIT ADJUSTMENT" } as Row)[r.docType || "BILL"];
  const rates = [...new Set(r.lines.map((l: Row) => rateOf(data, l)).filter((x: any) => x != null))];
  return (
    <section id="document-print" className="invoice-print ird">
      <h1 className="ird-title">{title}</h1>
      <Parties company={company} party={party} ar={ar} />
      <div className="ird-meta">
        {ar && vat && <div><small>Tax Invoice No.</small><strong>{r.taxInvoiceNumber || "Assigned on posting"}</strong></div>}
        <div><small>{ar ? "Invoice No." : "Our reference"}</small><strong>{r.number}</strong></div>
        <div><small>Date of invoice</small><strong>{us(r.date)}</strong></div>
        {ar && <div><small>Date of supply</small><strong>{us(r.supplyDate || r.date)}</strong></div>}
        {!ar && r.externalRef && <div><small>Supplier invoice No.</small><strong>{r.externalRef}</strong></div>}
        <div><small>Due date</small><strong>{us(r.dueDate)}</strong></div>
        {(r.placeOfSupply || settings.placeOfSupply) && <div><small>Place of supply</small><strong>{r.placeOfSupply || settings.placeOfSupply}</strong></div>}
        {r.externalRef && ar && <div><small>Customer reference</small><strong>{r.externalRef}</strong></div>}
      </div>
      <table className="data-table ird-lines">
        <thead><tr><th>Reference</th><th>Description of goods or services</th><th className="num">Quantity</th><th className="num">Unit price</th><th className="num">Amount excluding VAT</th></tr></thead>
        <tbody>
          {r.lines.map((l: Row, i: number) => {
            const it = data.items?.find((x: Row) => x.id === l.itemId);
            return <tr key={i}><td>{it?.code || ""}</td><td>{l.description}</td><td className="num">{l.quantity} {it?.unitOfMeasure || ""}</td><td className="num">{amt(l.unitPriceMinor)}</td><td className="num">{amt(l.netMinor)}</td></tr>;
          })}
        </tbody>
      </table>
      <div className="ird-totals">
        <div><span>Total value of supply (excluding VAT)</span><strong>{currency} {amt(r.netMinor)}</strong></div>
        <div><span>VAT{rates.length ? ` @ ${rates.join("% / ")}%` : ""}</span><strong>{currency} {amt(r.taxMinor)}</strong></div>
        <div className="grand"><span>Total amount including VAT</span><strong>{currency} {amt(r.totalMinor)}</strong></div>
        {r.status === "POSTED" && r.outstandingMinor != null && r.outstandingMinor !== r.totalMinor && <div><span>Balance due</span><strong>{currency} {amt(r.outstandingMinor)}</strong></div>}
      </div>
      <p className="ird-words">Total in words: {inWords(r.totalMinor, currency)}</p>
      {(r.paymentMode || r.docType === "CASH_SALE") && <p>Mode of payment: {r.paymentMode || "Cash"}</p>}
      {r.notes && <p>{r.notes}</p>}
      {settings.invoiceFooter && <p className="ird-footer">{settings.invoiceFooter}</p>}
      <div className="signatures"><span>Prepared by</span><span>Authorised signature</span><span>Received by</span></div>
    </section>
  );
}

export function CreditPrint({ record: c, company, data }: { record: Row; company: Row; data: Row }) {
  const ar = c.kind === "AR_CREDIT";
  const party = data[ar ? "customers" : "suppliers"]?.find((p: Row) => p.id === c.partyId);
  const original = data.documents?.find((d: Row) => d.id === c.documentId);
  const net = c.lines.reduce((n: number, l: Row) => n + (l.netMinor || 0), 0), tax = c.lines.reduce((n: number, l: Row) => n + (l.taxMinor || 0), 0);
  return (
    <section id="document-print" className="invoice-print ird">
      <h1 className="ird-title">{ar ? (tax ? "TAX CREDIT NOTE" : "CREDIT NOTE") : "DEBIT NOTE TO SUPPLIER"}</h1>
      <Parties company={company} party={party} ar={ar} />
      <div className="ird-meta">
        {c.taxCreditNoteNumber && <div><small>Credit note serial No.</small><strong>{c.taxCreditNoteNumber}</strong></div>}
        <div><small>Document No.</small><strong>{c.number}</strong></div>
        <div><small>Date</small><strong>{us(c.date)}</strong></div>
        <div><small>Original {ar ? "tax invoice" : "bill"}</small><strong>{c.originalTaxInvoiceNumber || original?.taxInvoiceNumber || original?.number}</strong></div>
        <div><small>Original date</small><strong>{us(original?.date)}</strong></div>
      </div>
      <p>Reason: {c.reason}</p>
      <table className="data-table ird-lines">
        <thead><tr><th>Description</th><th className="num">Quantity</th><th className="num">Value excluding VAT</th><th className="num">VAT</th></tr></thead>
        <tbody>{c.lines.map((l: Row, i: number) => <tr key={i}><td>{original?.lines?.[l.lineIndex]?.description || l.description}</td><td className="num">{l.quantity4 ? l.quantity4 / 10000 : "—"}</td><td className="num">{amt(l.netMinor)}</td><td className="num">{amt(l.taxMinor)}</td></tr>)}</tbody>
      </table>
      <div className="ird-totals">
        <div><span>Value excluding VAT</span><strong>{amt(net)}</strong></div>
        <div><span>VAT</span><strong>{amt(tax)}</strong></div>
        <div className="grand"><span>Total credit</span><strong>{company.baseCurrency} {amt(net + tax)}</strong></div>
      </div>
      <p className="ird-words">Total in words: {inWords(net + tax, company.baseCurrency)}</p>
      <div className="signatures"><span>Prepared by</span><span>Authorised signature</span><span>Acknowledged by</span></div>
    </section>
  );
}

export function PaymentPrint({ record: r, company, data }: { record: Row; company: Row; data: Row }) {
  const ar = String(r.kind).startsWith("AR");
  const party = (ar ? data.customers : data.suppliers)?.find((p: Row) => p.id === r.partyId);
  const paid = r.cashMinor ?? r.totalMinor - (r.withholdingMinor || 0);
  return (
    <section id="document-print" className="invoice-print ird">
      <h1 className="ird-title">{ar ? "OFFICIAL RECEIPT" : "PAYMENT VOUCHER"}</h1>
      <Parties company={company} party={party} ar={ar} />
      <div className="ird-meta">
        <div><small>{ar ? "Receipt No." : "Voucher No."}</small><strong>{r.number || r.id}</strong></div>
        <div><small>Date</small><strong>{us(r.date)}</strong></div>
        <div><small>Mode of payment</small><strong>{r.paymentMethod || "—"}</strong></div>
        {(r.bank_ref || r.bankRef) && <div><small>Bank reference</small><strong>{r.bank_ref || r.bankRef}</strong></div>}
        {r.cheque_number && <div><small>Cheque No.</small><strong>{r.cheque_number}</strong></div>}
      </div>
      <p className="receipt-amount">{ar ? "Received with thanks" : "Paid"} <strong>{company.baseCurrency} {amt(paid)}</strong><br /><span className="ird-words">{inWords(paid, company.baseCurrency)}</span></p>
      <table className="data-table ird-lines">
        <thead><tr><th>{ar ? "Invoice No." : "Bill No."}</th>{ar && <th>Tax Invoice No.</th>}<th>Date</th><th className="num">Invoice total</th><th className="num">Amount settled</th></tr></thead>
        <tbody>
          {(r.allocations || []).map((a: Row) => { const d = data.documents?.find((x: Row) => x.id === a.documentId); return <tr key={a.documentId}><td>{d?.number || a.number || a.documentId}</td>{ar && <td>{d?.taxInvoiceNumber || "—"}</td>}<td>{us(d?.date)}</td><td className="num">{amt(d?.totalMinor)}</td><td className="num">{amt(a.amountMinor)}</td></tr>; })}
          {r.unappliedMinor > 0 && <tr><td colSpan={ar ? 4 : 3}>Advance / prepayment held on account</td><td className="num">{amt(r.unappliedMinor)}</td></tr>}
          {r.withholdingMinor > 0 && <tr><td colSpan={ar ? 4 : 3}>Withholding tax deducted</td><td className="num">{amt(r.withholdingMinor)}</td></tr>}
        </tbody>
      </table>
      {r.memo && <p>{r.memo}</p>}
      <div className="signatures"><span>{ar ? "Received by" : "Prepared by"}</span><span>Authorised signature</span><span>{ar ? "Customer" : "Payee"}</span></div>
    </section>
  );
}
