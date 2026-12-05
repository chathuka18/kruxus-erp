import React from "react";
import { Row, money, excel, pdf } from "./client";
export function FinancialStatement({
  report,
  company,
  period,
}: {
  report: Row;
  company: Row;
  period: string;
}) {
  const rows: Row[] = report.statementRows || [];
  return (
    <section
      className="card financial-statement"
      aria-label="Profit and loss statement"
    >
      <div className="record-actions">
        <button
          className="btn secondary"
          onClick={() =>
            excel(
              rows,
              ["description", "amountMinor"],
              "Profit and loss " + period,
              company.name,
            )
          }
        >
          Export Excel
        </button>
        <button
          className="btn secondary"
          onClick={() =>
            pdf(
              rows,
              ["description", "amountMinor"],
              "Profit and loss " + period,
              company.name,
            )
          }
        >
          Export PDF
        </button>
      </div>
      <h2>{company.name}</h2>
      <h3>Statement of profit or loss</h3>
      <p>
        {period} · {company.baseCurrency || "LKR"}
      </p>
      <table>
        <thead>
          <tr>
            <th>Description</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={r.rowType || ""}>
              <td>{r.description}</td>
              <td>
                {r.rowType === "heading"
                  ? ""
                  : money(r.amountMinor, company.baseCurrency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Expenses are shown as positive amounts and deducted from income.
        Classification follows each GL account's financial category.
      </p>
    </section>
  );
}
