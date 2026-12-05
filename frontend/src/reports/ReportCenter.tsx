import { FinancialStatement } from "../FinancialStatement";
import React, { useState } from "react";
import { ReportGridResults } from "./ReportGridResults";
import catalog from "./catalog.json";
import { ReportDef } from "./engine";
import { api, day, Row } from "../client";
const definitions = catalog.reports as unknown as ReportDef[];
export function ReportCenter({
  company,
  side,
  reportGroup,
}: {
  company: Row;
  side?: string;
  reportGroup?: string;
}) {
  const available = reportGroup
    ? definitions.filter((d) =>
        reportGroup === "Banking"
          ? d.id.startsWith("bank-")
          : d.module === reportGroup,
      )
    : side
      ? definitions.filter((d) =>
          side === "AR"
            ? /receiv|customer|sales/i.test(d.module)
            : /payab|supplier|purchas/i.test(d.module),
        )
      : definitions;
  const [selected, setSelected] = useState((available[0] || definitions[0]).id),
    [from, setFrom] = useState(day().slice(0, 4) + "-01-01"),
    [to, setTo] = useState(day()),
    [data, setData] = useState<Row[]>([]),
    [summary, setSummary] = useState<Row>({}),
    [nativeReport, setNativeReport] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false),
    [appliedPeriod, setAppliedPeriod] = useState(""),
    [compare, setCompare] = useState("");
  const def = definitions.find((d) => d.id === selected)!;
  const generated: ReportDef =
    def.kind === "table"
      ? def
      : {
          ...def,
          kind: "table",
          columns: data.length
            ? Object.keys(data[0])
                .filter(
                  (k) =>
                    ![
                      "lines",
                      "allocations",
                      "companyId",
                      "createdBy",
                      "version",
                    ].includes(k),
                )
                .map((k) => ({
                  field: k,
                  label: k.replace(/([A-Z])/g, " $1"),
                  format:
                    typeof data[0][k] === "number" &&
                    !["id", "version"].includes(k)
                      ? "money"
                      : "text",
                  agg:
                    typeof data[0][k] === "number" &&
                    !["id", "version"].includes(k)
                      ? "sum"
                      : "first",
                }))
            : [],
        };
  async function load() {
    setError("");
    setBusy(true);
    try {
      const query = `companyId=${company.id}&from=${from}&to=${to}&asOf=${to}`;
      if (def.dataset) {
        setData(await api(`/reports/datasets/${def.dataset}?${query}`));
        setSummary({});
      } else {
        const kind =
          def.statement ||
          (def.kind === "customer-statement" ? "ar-statement" : "tax");
        const report = await api(`/reports/${kind}?${query}`);
        setNativeReport(report);
        const normalize = (rows: Row[]) =>
          rows.map((r: Row) =>
            Object.fromEntries(
              Object.entries(r).map(([k, v]) => [
                k,
                k.endsWith("Minor") && typeof v === "number" ? v / 100 : v,
              ]),
            ),
          );
        let rows = normalize(report.rows);
        const mode = compare || def.compare;
        if (mode && mode !== "none" && def.kind === "statement") {
          const requests: { name: string; from: string; to: string }[] = [];
          if (mode === "monthly") {
            let cursor = new Date(from + "T00:00:00Z");
            cursor.setUTCDate(1);
            while (
              cursor.toISOString().slice(0, 10) <= to &&
              requests.length < 24
            ) {
              const month = cursor.toISOString().slice(0, 7),
                end = new Date(
                  Date.UTC(
                    cursor.getUTCFullYear(),
                    cursor.getUTCMonth() + 1,
                    0,
                  ),
                )
                  .toISOString()
                  .slice(0, 10);
              requests.push({
                name: month,
                from: month + "-01" < from ? from : month + "-01",
                to: end > to ? to : end,
              });
              cursor.setUTCMonth(cursor.getUTCMonth() + 1);
            }
          } else {
            const previous = (day: string) => {
              const dt = new Date(day + "T00:00:00Z");
              dt.setUTCFullYear(dt.getUTCFullYear() - 1);
              return dt.toISOString().slice(0, 10);
            };
            const duration = Date.parse(to) - Date.parse(from) + 86400000;
            requests.push({
              name: "Prior period",
              from:
                mode === "prior-year"
                  ? previous(from)
                  : new Date(Date.parse(from) - duration)
                      .toISOString()
                      .slice(0, 10),
              to:
                mode === "prior-year"
                  ? previous(to)
                  : new Date(Date.parse(from) - 86400000)
                      .toISOString()
                      .slice(0, 10),
            });
          }
          for (const period of requests) {
            const previous = await api(
              `/reports/${kind}?companyId=${company.id}&from=${period.from}&to=${period.to}&asOf=${period.to}`,
            );
            const prior = normalize(previous.rows);
            rows = rows.map((r) => ({
              ...r,
              [period.name]:
                prior.find(
                  (p) =>
                    (p.code || p.accountId || p.name) ===
                    (r.code || r.accountId || r.name),
                )?.balanceMinor ?? 0,
            }));
          }
        }
        setData(rows);
        setSummary(
          Object.fromEntries(
            Object.entries(report).filter(
              ([k]) => !["rows", "statementRows"].includes(k),
            ),
          ),
        );
      }
      setAppliedPeriod(`${from} to ${to}`);
      setLoaded(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="card">
        <h2>Business report catalog</h2>
        <p>
          {available.length} report definitions from your original KRUXUS
          project. Select a report, set dates, then run.
        </p>
        <div className="record-toolbar">
          <select
            aria-label="Catalog report"
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              setData([]);
              setSummary({});
              setLoaded(false);
              setCompare("");
            }}
          >
            {[...new Set(available.map((d) => d.module))].map((module) => (
              <optgroup label={module} key={module}>
                {available
                  .filter((d) => d.module === module)
                  .map((d) => (
                    <option value={d.id} key={d.id}>
                      {d.title}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <label>
            From
            <input
              aria-label="Catalog from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            To / as at
            <input
              aria-label="Catalog to"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          {def.kind === "statement" && (
            <label>
              Comparison
              <select
                aria-label="Report comparison"
                value={compare || def.compare || ""}
                onChange={(e) => setCompare(e.target.value)}
              >
                <option value="none">None</option>
                <option value="prior-period">Prior period</option>
                <option value="prior-year">Prior year</option>
                <option value="monthly">Monthly (up to 24 months)</option>
              </select>
            </label>
          )}
          <button className="btn" disabled={busy} onClick={load}>
            {busy ? "Loading…" : "Run report"}
          </button>
        </div>
        <h3>{def.title}</h3>
        <p>{def.description}</p>
        {def.kind === "vat-return" && (
          <p>
            Operational tax workpaper. Review classification and adjustments
            before using it for a statutory return.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      {loaded &&
        (def.statement === "profit-loss" &&
        nativeReport &&
        !(compare && compare !== "none") &&
        !def.compare ? (
          <FinancialStatement
            report={nativeReport}
            company={company}
            period={appliedPeriod}
          />
        ) : (
          <ReportGridResults
            key={`${company.id}:${def.id}`}
            def={generated}
            data={data}
            company={company}
            summary={summary}
            period={appliedPeriod}
            busy={busy}
          />
        ))}
    </>
  );
}
