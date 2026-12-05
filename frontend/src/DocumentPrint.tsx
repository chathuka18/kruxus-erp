import React from "react";
import { Row, money } from "./client";
export function DocumentPrint({
  record: r,
  company,
  data,
}: {
  record: Row;
  company: Row;
  data: Row;
}) {
  const ar = String(r.kind).startsWith("AR"),
    party = data[ar ? "customers" : "suppliers"]?.find(
      (p: Row) => p.id === r.partyId,
    ),
    currency = r.currencyCode || company.baseCurrency;
  return (
    <section id="document-print" className="invoice-print">
      <div className="invoice-heading">
        <div>
          <h1>{company.name}</h1>
          <p>
            {company.address}
            <br />
            {company.phone}
          </p>
          {company.taxNumber && <p>Tax registration: {company.taxNumber}</p>}
        </div>
        <div>
          <h2>
            {r.documentType?.includes("MEMO")
              ? r.documentType.replaceAll("_", " ")
              : r.kind?.includes("MEMO")
                ? r.kind.replaceAll("_", " ")
                : ar
                  ? "SALES INVOICE"
                  : "SUPPLIER BILL"}
          </h2>
          <strong>{r.number}</strong>
          <p>
            Date: {r.date}
            <br />
            Due: {r.dueDate}
            <br />
            Status: {r.status}
          </p>
        </div>
      </div>
      <p>
        <strong>{party?.name}</strong>
        <br />
        {party?.address}
        <br />
        {party?.taxNumber && `Tax registration: ${party.taxNumber}`}
      </p>
      <table className="data-table">
        <thead>
          <tr>
            <th>Description</th>
            <th>Quantity</th>
            <th>Unit price</th>
            <th>Net</th>
            <th>Tax</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {r.lines?.map((l: Row, i: number) => (
            <tr key={i}>
              <td>{l.description}</td>
              <td>{l.quantity4 / 10000}</td>
              <td>{money(l.unitPriceMinor, currency)}</td>
              <td>{money(l.netCurrencyMinor ?? l.netMinor, currency)}</td>
              <td>{money(l.taxCurrencyMinor ?? l.taxMinor, currency)}</td>
              <td>{money(l.totalCurrencyMinor ?? l.totalMinor, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {ar && !String(r.kind).includes("MEMO") && (
        <p>
          <strong>Pay with reference: {r.number}</strong>
        </p>
      )}
      <h3>Total: {money(r.totalCurrencyMinor ?? r.totalMinor, currency)}</h3>
      <p>
        Base currency total: {money(r.totalMinor, company.baseCurrency)} ·
        Outstanding: {money(r.outstandingMinor, company.baseCurrency)}
      </p>
      {r.externalRef && <p>Reference: {r.externalRef}</p>}
      <p>
        Generated from KRUXUS. Review tax registration and invoice requirements
        for your business before issuing statutory tax invoices.
      </p>
      <button className="btn no-print" onClick={() => window.print()}>
        Print / Save PDF
      </button>
    </section>
  );
}
export function PaymentPrint({
  record: r,
  company,
  data,
}: {
  record: Row;
  company: Row;
  data: Row;
}) {
  const party = (
    String(r.kind).startsWith("AR") ? data.customers : data.suppliers
  )?.find((p: Row) => p.id === r.partyId);
  return (
    <section id="document-print" className="invoice-print">
      <h1>{company.name}</h1>
      <h2>
        {r.kind === "AP_PAYMENT"
          ? "SUPPLIER REMITTANCE / PAYMENT VOUCHER"
          : "CUSTOMER RECEIPT"}
      </h2>
      <p>
        Document No.: <strong>{r.number || r.id}</strong>
        <br />
        Date: {r.date}
        <br />
        Payer / payee: {party?.name}
      </p>
      <p>
        <strong>
          Bank Reference:{" "}
          {r.bank_ref ||
            r.bankRef ||
            r.reference ||
            "MISSING - requires correction"}
        </strong>
        <br />
        Method: {r.paymentMethod || "Legacy"}
        <br />
        Payer/payee reference: {r.payerPayeeReference || "—"}
      </p>
      <h3>
        Amount:{" "}
        {money(
          r.cashMinor ?? r.totalMinor - (r.withholdingMinor || 0),
          company.baseCurrency,
        )}
      </h3>
      <p>
        Allocated:{" "}
        {money(
          r.allocatedMinor ??
            r.allocations?.reduce((n: number, a: Row) => n + a.amountMinor, 0),
          company.baseCurrency,
        )}{" "}
        · Initially unapplied:{" "}
        {money(r.unappliedMinor || 0, company.baseCurrency)}
        {r.advanceId &&
          ` · Available now: ${money(data.advances?.find((a: Row) => a.id === r.advanceId)?.availableMinor, company.baseCurrency)}`}
      </p>
      <table className="data-table">
        <thead>
          <tr>
            <th>Invoice / bill</th>
            <th>Allocated</th>
          </tr>
        </thead>
        <tbody>
          {r.allocations?.map((a: Row) => (
            <tr key={a.documentId}>
              <td>
                {data.documents?.find((d: Row) => d.id === a.documentId)
                  ?.number || a.documentId}
              </td>
              <td>{money(a.amountMinor, company.baseCurrency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn no-print" onClick={() => window.print()}>
        Print / Save PDF
      </button>
    </section>
  );
}
