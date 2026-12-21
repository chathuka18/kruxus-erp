import React, { useMemo, useState } from "react";
import { Row } from "../client";
import {
  GridControls,
  GridColumnHeader,
  useGrid,
  Column,
  inferColumns,
} from "../Grid";
import { ReportDef, runReport, prepareReportRows } from "./engine";
import { exportExcel, exportPdf } from "../exporters";
export function ReportGridResults({
  def,
  data,
  company,
  summary,
  period,
  busy,
}: {
  def: ReportDef;
  data: Row[];
  company: Row;
  summary: Row;
  period: string;
  busy: boolean;
}) {
  const [detail, setDetail] = useState(false),
    [error, setError] = useState(""),
    [exporting, setExporting] = useState(false);
  const prepared = useMemo(() => prepareReportRows(def, data), [def, data]);
  const columns = useMemo(() => {
    const inferred = inferColumns(prepared, "report-catalog"),
      byKey = new Map(inferred.map((c) => [c.key, c]));
    for (const c of def.columns || [])
      byKey.set(c.field, {
        key: c.field,
        label: c.label,
        type:
          c.format === "money"
            ? "money"
            : c.format === "date"
              ? "date"
              : ["number", "number2", "percent", "int"].includes(c.format)
                ? "number"
                : byKey.get(c.field)?.type || "text",
        scale: 1,
      });
    return [...byKey.values()] as Column[];
  }, [prepared, def]);
  const defaults = useMemo(
    () => ({
      columns: (def.columns || []).filter((c) => !c.hidden).map((c) => c.field),
      sort: (def.sort || []).map((s) => ({ field: s.field, direction: s.dir })),
    }),
    [def],
  );
  const grid = useGrid(
    prepared,
    columns,
    company,
    "catalog:" + def.id,
    "report-catalog",
    defaults,
  );
  const result = useMemo(
    () =>
      runReport(
        {
          ...def,
          sort: grid.state.sort.map((s) => ({
            field: s.field,
            dir: s.direction,
          })),
        },
        grid.rows,
        { filters: {}, search: "", showDetail: detail },
      ),
    [def, grid.rows, grid.state.sort, detail],
  );
  const displayRows =
      result.grouped && detail
        ? result.groups.flatMap((g) => [g.summary, ...g.rows])
        : result.rows,
    shown = result.columns.filter(
      (c) => grid.state.columns.includes(c.field) || c.field.startsWith("pv_"),
    );
  const visible = shown.length ? shown : result.columns;
  const fmt = (v: any, f?: string) =>
    v == null
      ? "—"
      : typeof v === "number"
        ? v.toLocaleString(undefined, {
            minimumFractionDigits: f === "money" ? 2 : 0,
            maximumFractionDigits: f === "int" ? 0 : 2,
          })
        : String(v);
  const exportRow = (row: Row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        visible.some((c) => c.field === key && c.format === "money") &&
        typeof value === "number"
          ? Math.round(value * 100)
          : value,
      ]),
    );
  async function download(isPdf = false) {
    setExporting(true);
    setError("");
    try {
      await (isPdf ? exportPdf : exportExcel)(
        [
          {
            name: "Report",
            title: def.title,
            subtitle: `${period} · ${company.baseCurrency}`,
            columns: visible.map((c) => ({
              key: c.field,
              label: c.label,
              format: c.format,
            })),
            rows: displayRows.map(exportRow),
            totals: exportRow(result.totals),
          },
        ],
        { companyName: company.name },
        def.id,
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="card">
      <GridControls
        grid={grid}
        name={def.title}
        onExcel={() => download()}
        onPdf={() => download(true)}
        busy={busy || exporting}
      />
      <div className="record-toolbar">
        <label>
          <input
            type="checkbox"
            checked={detail}
            onChange={(e) => setDetail(e.target.checked)}
          />{" "}
          Show detail
        </label>
        <span>{period}</span>
      </div>
      {busy && <p role="status">Refreshing report…</p>}
      {error && <p role="alert">{error}</p>}
      {Object.keys(summary).length > 0 && (
        <>
          <p className="muted">
            Statement summary below covers the generated period. The grid
            filters apply to table rows and table totals.
          </p>
          <div className="metric-grid">
            {Object.entries(summary).map(([k, v]) => (
              <div className="metric" key={k}>
                <strong>{k.replace(/([A-Z])/g, " $1")}</strong>
                <span>
                  {fmt(
                    k.endsWith("Minor") && typeof v === "number" ? v / 100 : v,
                  )}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
      {def.chart && result.rows.length > 0 && (
        <div className="report-chart">
          <h3>{def.chart.title || def.title}</h3>
          <svg
            viewBox="0 0 720 240"
            role="img"
            aria-label={def.chart.title || def.title}
          >
            {result.rows
              .slice(0, Math.min(12, def.chart.limit || 12))
              .map((r, i) => {
                const key = def.chart!.y[0],
                  value = Number(r[key] || 0),
                  max = Math.max(
                    1,
                    ...result.rows.map((x) => Math.abs(Number(x[key] || 0))),
                  ),
                  width = (Math.abs(value) / max) * 450;
                return (
                  <g key={i}>
                    <text x="0" y={22 + i * 18} fontSize="10">
                      {String(r[def.chart!.x] || "").slice(0, 24)}
                    </text>
                    <rect
                      x="175"
                      y={10 + i * 18}
                      width={width}
                      height="12"
                      fill={value < 0 ? "#d94848" : "#4267db"}
                    />
                    <text x={180 + width} y={20 + i * 18} fontSize="9">
                      {fmt(value)}
                    </text>
                  </g>
                );
              })}
          </svg>
        </div>
      )}
      <p>
        {result.sourceCount} source rows · {displayRows.length} displayed rows ·{" "}
        {company.baseCurrency}
      </p>
      <div className="table-scroll">
        <table className="data-table" aria-label={def.title}>
          <thead>
            <tr>
              {visible.map((c) => (
                <GridColumnHeader
                  key={c.field}
                  column={
                    columns.find((x) => x.key === c.field) || {
                      key: c.field,
                      label: c.label,
                      type: "number",
                      scale: 1,
                    }
                  }
                  grid={grid}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {displayRows.map((r, i) => (
              <tr key={i}>
                {visible.map((c) => (
                  <td
                    key={c.field}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.shiftKey && e.key.toLowerCase() === "f") {
                        e.preventDefault();
                        grid.setState({
                          ...grid.state,
                          quick: [
                            ...grid.state.quick.filter(
                              (x) => x.field !== c.field,
                            ),
                            {
                              type: "rule",
                              field: c.field,
                              op: r[c.field] == null ? "isNull" : "equals",
                              value: r[c.field] ?? "",
                            },
                          ],
                        });
                      }
                    }}
                  >
                    {fmt(r[c.field], c.format)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              {visible.map((c) => (
                <th key={c.field}>{fmt(result.totals[c.field], c.format)}</th>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
