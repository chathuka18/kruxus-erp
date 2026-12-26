import { UiIcon } from "./UiIcon";
import { createPortal } from "react-dom";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, day, excel, pdf, label, money, Row } from "./client";
import { schemas } from "./config";
import {
  OPERATORS,
  OP_LABEL,
  NO_VALUE,
  validateState,
  queryRows,
} from "../../shared/grid-query.js";
export type Column = {
  key: string;
  label: string;
  type: "text" | "number" | "money" | "date" | "boolean";
  scale?: number;
  options?: string[];
  format?: (value: any, row: Row) => string;
};
export type Rule = {
  type: "rule";
  field: string;
  op: string;
  value: any;
  value2?: any;
};
export type Group = {
  type: "group";
  join: "AND" | "OR";
  children: (Rule | Group)[];
};
export type GridState = {
  search: string;
  quick: Rule[];
  advanced: Group | null;
  sort: { field: string; direction: "asc" | "desc" }[];
  columns: string[];
  pageSize: number;
};
const omit = new Set([
  "companyId",
  "quantity4",
  "layers",
  "lines",
  "allocations",
  "decisions",
  "editors",
  "permissions",
  "record",
  "passwordHash",
  "tokenVersion",
  "tags",
  "history",
  "tenders",
]);
const valueText = (v: any) =>
  v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
export function inferColumns(rows: Row[], screen: string): Column[] {
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter(
    (k) =>
      !omit.has(k) &&
      !/[a-z]Ids?$/.test(k) &&
      !k.startsWith("_") &&
      !rows.some((r) => r[k] != null && typeof r[k] === "object"),
  );
  const fields = schemas[screen] || [];
  if (!names.length)
    names.push(
      ...fields
        .filter((f) => !omit.has(f.key) && !["password", "textarea", "period"].includes(f.type || ""))
        .map((f) => f.key.replace(/^partyId$/, "name").replace(/([a-z])Ids?$/, "$1").replace(/BasisPoints$/, "Percent")),
    );
  // record keeping fields are not columns; the row number shows only when nothing else identifies the row
  const system = new Set(["version", "createdBy", "updatedAt", "updatedBy", "tenantId", "sourceId"]);
  const named = names.some((k) => ["number", "code", "batchNumber", "name"].includes(k));
  for (let i = names.length - 1; i >= 0; i--) if (system.has(names[i]) || (named && names[i] === "id") || (/^(journalId|reversalJournalId|createdAt)$/.test(names[i]) && names.length > 4)) names.splice(i, 1);
  const priority = [
    "id",
    "code",
    "number",
    "name",
    "kind",
    "date",
    "status",
    "bankRef",
    "paymentMethod",
    "totalMinor",
    "outstandingMinor",
    "quantity",
    "valueMinor",
  ];
  return [
    ...priority.filter((k) => names.includes(k)),
    ...names.filter((k) => !priority.includes(k)),
  ].map((key) => {
    const sample = rows.find((r) => r[key] != null)?.[key],
      f = fields.find((f) => f.key === key || f.key.replace(/Ids?$/, "").replace(/BasisPoints$/, "Percent") === key);
    const type = key.endsWith("Minor")
      ? "money"
      : f?.type === "date" ||
          /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(String(sample)) ||
          /Date$/.test(key)
        ? "date"
        : typeof sample === "boolean" || f?.type === "checkbox"
          ? "boolean"
          : typeof sample === "number" ||
              f?.type === "number" ||
              key === "id" ||
              key.endsWith("Id")
            ? "number"
            : "text";
    const options =
      f?.options ||
      ([
        "status",
        "kind",
        "accountType",
        "itemType",
        "costingMethod",
        "trackingMode",
      ].includes(key)
        ? [
            ...new Set(
              rows
                .map((r) => r[key])
                .filter((v) => v != null)
                .map(String),
            ),
          ].sort()
        : undefined);
    return {
      key,
      label: f?.title && f.title.length < 32 && !/\(/.test(f.title) ? f.title : label(key).replace(/^Gl /, "GL "),
      type,
      scale: type === "money" ? 100 : 1,
      options,
    };
  });
}
export const formatValue = (row: Row, col: Column, company: Row) => {
  if (col.format) return col.format(row[col.key], row);
  if (row[col.key] == null) return "";
  if (col.type === "money")
    return col.scale === 1
      ? Number(row[col.key]).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
      : money(
          row[col.key],
          col.key.includes("Currency") || col.key === "unitPriceMinor"
            ? row.currencyCode || company.baseCurrency
            : company.baseCurrency,
        );
  if (col.type === "boolean") return row[col.key] ? "Yes" : "No";
  return valueText(row[col.key]);
};
export function useGrid(
  rows: Row[],
  columns: Column[],
  company: Row,
  gridKey: string,
  screen: string,
  defaults?: Partial<GridState>,
) {
  const initial = (): GridState => ({
    search: "",
    quick: [],
    advanced: null,
    sort: columns.some((c) => c.key === "id")
      ? [{ field: "id", direction: "desc" }]
      : [],
    columns: columns.slice(0, 16).map((c) => c.key),
    pageSize: 25,
    ...defaults,
  });
  const [state, rawSet] = useState<GridState>(initial),
    [views, setViews] = useState<Row[]>([]),
    [selected, setSelected] = useState<number | null>(null),
    [server, setServer] = useState<Row>({}),
    [notice, setNotice] = useState(""),
    [viewError, setViewError] = useState("");
  const dirty = useRef(false),
    alive = useRef(true);
  const update = (next: GridState | ((s: GridState) => GridState)) => {
    dirty.current = true;
    rawSet(next);
  };
  const apply = (v: Row) => {
    try {
      rawSet(validateState(v.state) as GridState);
      setSelected(v.id);
      dirty.current = true;
      setViewError("");
    } catch (e: any) {
      setViewError(e.message);
    }
  };
  async function refresh(defaultView = false) {
    const result = await api(
      `/grid-views?companyId=${company.id}&screen=${encodeURIComponent(screen)}&gridKey=${encodeURIComponent(gridKey)}`,
    );
    if (!alive.current) return;
    setViews(result.views);
    setServer(result);
    if (defaultView && !dirty.current && result.defaultViewId) {
      const v = result.views.find((v: Row) => v.id === result.defaultViewId);
      if (v) {
        rawSet(validateState(v.state) as GridState);
        setSelected(v.id);
      }
    }
  }
  useEffect(() => {
    alive.current = true;
    refresh(true).catch(() => {
      if (alive.current)
        setViewError(
          "Saved filters could not be loaded. Local sorting and filtering are still available.",
        );
    });
    return () => {
      alive.current = false;
    };
  }, [company.id, screen, gridKey]);
  useEffect(() => {
    if (columns.length && !state.columns.length && !dirty.current)
      rawSet((s) => ({
        ...s,
        columns: columns.slice(0, 16).map((c) => c.key),
      }));
  }, [columns]);
  const result = useMemo(() => {
    try {
      return {
        rows: queryRows(rows, state, columns, day(), (r: Row, k: string) =>
          formatValue(r, columns.find((c) => c.key === k)!, company),
        ),
        error: "",
      };
    } catch (e: any) {
      return { rows: [], error: e.message };
    }
  }, [rows, columns, state, company.baseCurrency]);
  async function save(
    name: string,
    shared: boolean,
    makeDefault: boolean,
    overwrite: boolean,
  ) {
    setViewError("");
    const prior = overwrite ? views.find((v) => v.id === selected) : null;
    try {
      const v = await api("/grid-views", {
        companyId: company.id,
        screen,
        gridKey,
        name,
        shared,
        state,
        ...(prior ? { id: prior.id, version: prior.version } : {}),
      });
      if (makeDefault)
        await api(`/grid-views/${v.id}/default`, { companyId: company.id });
      setSelected(v.id);
      await refresh();
      setNotice("Filter saved" + (makeDefault ? " as your default." : "."));
      return true;
    } catch (e: any) {
      setViewError(e.message);
      return false;
    }
  }
  async function viewAction(action: string) {
    if (!selected) return;
    try {
      await api(`/grid-views/${selected}/${action}`, {
        companyId: company.id,
        ...(action === "default" && server.defaultViewId === selected
          ? { clear: true }
          : {}),
      });
      if (action === "delete") setSelected(null);
      await refresh();
      setNotice(
        action === "delete"
          ? "Saved filter deleted."
          : "Default filter preference updated.",
      );
    } catch (e: any) {
      setViewError(e.message);
    }
  }
  const reset = () => {
    update(initial());
    setSelected(null);
    setNotice("Filters and sorting reset.");
  };
  return {
    state,
    setState: update,
    rows: result.rows,
    error: result.error,
    columns,
    views,
    selected,
    setSelected,
    server,
    viewError,
    notice,
    setNotice,
    apply,
    save,
    viewAction,
    reset,
    initial,
  };
}
export type GridModel = ReturnType<typeof useGrid>;
const newRule = (c: Column): Rule => ({
  type: "rule",
  field: c.key,
  op: c.type === "text" ? "contains" : "equals",
  value: "",
  value2: "",
});
function RuleEditor({
  rule,
  columns,
  onChange,
  prefix,
}: {
  rule: Rule;
  columns: Column[];
  onChange: (r: Rule) => void;
  prefix: string;
}) {
  const col = columns.find((c) => c.key === rule.field) || columns[0];
  if (!col) return null;
  const noValue = NO_VALUE.has(rule.op),
    list = ["in", "notIn"].includes(rule.op);
  return (
    <div className="grid-rule">
      <label>
        Field
        <select
          aria-label={`${prefix} field`}
          value={rule.field}
          onChange={(e) =>
            onChange(newRule(columns.find((c) => c.key === e.target.value)!))
          }
        >
          {columns.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Condition
        <select
          aria-label={`${prefix} condition`}
          value={rule.op}
          onChange={(e) => onChange({ ...rule, op: e.target.value })}
        >
          {OPERATORS[col.type].map((op: string) => (
            <option key={op} value={op}>
              {OP_LABEL[op]}
            </option>
          ))}
        </select>
      </label>
      {!noValue && list && col.options && (
        <fieldset className="grid-enum-values">
          <legend>Selected values</legend>
          {col.options.map((v) => (
            <label key={v}>
              <input
                type="checkbox"
                checked={String(rule.value).split(";").includes(v)}
                onChange={(e) => {
                  const values = String(rule.value)
                    .split(";")
                    .filter(Boolean)
                    .filter((x) => x !== v);
                  if (e.target.checked) values.push(v);
                  onChange({ ...rule, value: values.join(";") });
                }}
              />
              {v}
            </label>
          ))}
        </fieldset>
      )}
      {!noValue &&
        !(list && col.options) &&
        (col.type === "boolean" ? (
          <label>
            Value
            <select
              aria-label={`${prefix} value`}
              value={String(rule.value)}
              onChange={(e) => onChange({ ...rule, value: e.target.value })}
            >
              <option value="">Choose…</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
          </label>
        ) : (
          <label>
            {list
              ? "Values (separate with ;)"
              : col.type === "money"
                ? "Value (currency units)"
                : "Value"}
            <input
              aria-label={`${prefix} value`}
              type={col.type === "date" ? "date" : "text"}
              inputMode={
                ["number", "money"].includes(col.type) ? "decimal" : undefined
              }
              value={rule.value ?? ""}
              onChange={(e) => onChange({ ...rule, value: e.target.value })}
            />
          </label>
        ))}
      {rule.op === "between" && (
        <label>
          To
          <input
            aria-label={`${prefix} second value`}
            type={col.type === "date" ? "date" : "text"}
            inputMode={
              ["number", "money"].includes(col.type) ? "decimal" : undefined
            }
            value={rule.value2 ?? ""}
            onChange={(e) => onChange({ ...rule, value2: e.target.value })}
          />
        </label>
      )}
    </div>
  );
}
function GroupEditor({
  group,
  columns,
  onChange,
  depth = 0,
  path = "Advanced",
}: {
  group: Group;
  columns: Column[];
  onChange: (g: Group) => void;
  depth?: number;
  path?: string;
}) {
  const change = (i: number, node: Rule | Group) =>
    onChange({
      ...group,
      children: group.children.map((x, n) => (n === i ? node : x)),
    });
  return (
    <fieldset className="grid-group">
      <legend>{depth ? "Grouped conditions" : "Advanced conditions"}</legend>
      <label>
        Match
        <select
          aria-label={`${path} join`}
          value={group.join}
          onChange={(e) =>
            onChange({ ...group, join: e.target.value as "AND" | "OR" })
          }
        >
          <option value="AND">All conditions (AND)</option>
          <option value="OR">Any condition (OR)</option>
        </select>
      </label>
      {group.children.map((node, i) => (
        <div className="grid-group-row" key={i}>
          {node.type === "group" ? (
            <GroupEditor
              group={node}
              columns={columns}
              depth={depth + 1}
              path={`${path} group ${i + 1}`}
              onChange={(g) => change(i, g)}
            />
          ) : (
            <RuleEditor
              rule={node}
              columns={columns}
              prefix={`${path} clause ${i + 1}`}
              onChange={(r) => change(i, r)}
            />
          )}
          <button
            type="button"
            className="btn secondary"
            aria-label={`Remove ${path} clause ${i + 1}`}
            onClick={() =>
              onChange({
                ...group,
                children: group.children.filter((_, n) => n !== i),
              })
            }
          >
            Remove
          </button>
        </div>
      ))}
      <div className="record-toolbar">
        <button
          type="button"
          className="btn secondary"
          onClick={() =>
            onChange({
              ...group,
              children: [...group.children, newRule(columns[0])],
            })
          }
        >
          Add condition
        </button>
        {depth < 4 && (
          <button
            type="button"
            className="btn secondary"
            onClick={() =>
              onChange({
                ...group,
                children: [
                  ...group.children,
                  {
                    type: "group",
                    join: "OR",
                    children: [newRule(columns[0])],
                  },
                ],
              })
            }
          >
            Add group
          </button>
        )}
      </div>
    </fieldset>
  );
}
function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    const focusable = () =>
      Array.from(
        ref.current?.querySelectorAll<HTMLElement>(
          'button,input,select,textarea,[tabindex="0"]',
        ) || [],
      ).filter((e) => !e.hasAttribute("disabled"));
    focusable()[0]?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
      if (e.key === "Tab") {
        const nodes = focusable(),
          first = nodes[0],
          last = nodes.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
      before?.focus();
    };
  }, []);
  return createPortal(
    <div
      className="grid-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className="grid-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="page-header">
          <h2>{title}</h2>
          <button
            type="button"
            className="btn secondary"
            onClick={onClose}
            aria-label={`Close ${title}`}
          >
            Close
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
export function GridControls({
  grid,
  name,
  onExcel,
  onAll,
  onPdf,
  busy = false,
}: {
  grid: GridModel;
  name: string;
  onExcel?: () => void;
  onAll?: () => void;
  onPdf?: () => void;
  busy?: boolean;
}) {
  const { state, setState, columns } = grid;
  const [mode, setMode] = useState(""),
    [quick, setQuick] = useState<Rule | null>(null),
    [advanced, setAdvanced] = useState<Group>({
      type: "group",
      join: "AND",
      children: [],
    }),
    [sort, setSort] = useState<GridState["sort"]>([]),
    [filterName, setFilterName] = useState(""),
    [shared, setShared] = useState(false),
    [defaultView, setDefaultView] = useState(false),
    [saving, setSaving] = useState(false),
    [localError, setLocalError] = useState("");
  const current = grid.views.find((v) => v.id === grid.selected);
  const [columnPicker, setColumnPicker] = useState(false);
  const close = () => {
    setMode("");
    setLocalError("");
  };
  const editQuick = (rule: Rule) => {
    setQuick(structuredClone(rule));
    setMode("quick");
  };
  const applyQuick = () => {
    if (!quick) return;
    const next = {
      ...state,
      quick: [...state.quick.filter((r) => r.field !== quick.field), quick],
    };
    try {
      queryRows([], next, columns, day());
      setState(next);
      close();
    } catch (e: any) {
      setLocalError(e.message);
    }
  };
  return (
    <>
      <div className="grid-filter-bar">
        <div className="record-toolbar">
          <label className="grid-saved-label">
            Filter list
            <select
              aria-label={`Saved filters ${name}`}
              value={grid.selected || ""}
              onChange={(e) => {
                const v = grid.views.find(
                  (v) => v.id === Number(e.target.value),
                );
                if (v) grid.apply(v);
                else grid.reset();
              }}
            >
              <option value="">All records</option>
              {grid.views.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.id === grid.server.defaultViewId ? "★ " : ""}
                  {v.name}
                  {v.shared ? " · Shared" : ""}
                </option>
              ))}
            </select>
          </label>
          <input
            type="search"
            aria-label={`Search ${name}`}
            placeholder="Search this list…"
            value={state.search}
            onChange={(e) => setState({ ...state, search: e.target.value })}
          />
          <div className="grid-action-strip">
            <button
              type="button"
              className="btn secondary grid-icon-tool"
              disabled={!columns.length}
              onClick={() => {
                setQuick(newRule(columns[0]));
                setMode("quick");
              }}
              title="Add quick filter"
              aria-label="Add quick filter"
            >
              <UiIcon name="filter" />
              <span className="visually-hidden">Add quick filter</span>
            </button>
            <button
              type="button"
              className="btn secondary grid-icon-tool"
              disabled={!columns.length}
              onClick={() => {
                setAdvanced(
                  structuredClone(
                    state.advanced || {
                      type: "group",
                      join: "AND",
                      children: [newRule(columns[0])],
                    },
                  ),
                );
                setMode("advanced");
              }}
              title="Advanced filter"
              aria-label="Advanced filter"
            >
              <UiIcon name="advanced" />
              <span className="visually-hidden">Advanced filter</span>
            </button>
            <button
              type="button"
              className="btn secondary grid-icon-tool"
              onClick={() => {
                setSort(structuredClone(state.sort));
                setMode("sort");
              }}
              title="Sort settings"
              aria-label="Sort settings"
            >
              <UiIcon name="sort" />
              <span className="visually-hidden">Sort settings</span>
            </button>
            <button
              type="button"
              className="btn secondary grid-icon-tool"
              onClick={() => setColumnPicker(!columnPicker)}
              title="Columns"
              aria-label="Columns"
            >
              <UiIcon name="columns" />
              <span className="visually-hidden">Columns</span>
            </button>
            <button
              type="button"
              className="btn secondary grid-icon-tool"
              onClick={() => {
                setFilterName(current?.name || "");
                setShared(!!current?.shared);
                setDefaultView(
                  grid.server.defaultViewId === grid.selected &&
                    !!grid.selected,
                );
                setMode("save");
              }}
              title="Save filter"
              aria-label="Save filter"
            >
              <UiIcon name="save" />
              <span className="visually-hidden">Save filter</span>
            </button>
            {grid.selected && (
              <>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => grid.viewAction("default")}
                >
                  {grid.server.defaultViewId === grid.selected
                    ? "Remove default"
                    : "Set default"}
                </button>
                {(current?.ownerId === grid.server.userId ||
                  grid.server.canShare) && (
                  <button
                    type="button"
                    className="btn secondary grid-icon-tool"
                    onClick={() => setMode("delete")}
                    title="Delete filter"
                    aria-label="Delete filter"
                  >
                    <UiIcon name="trash" />
                    <span className="visually-hidden">Delete filter</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              className="btn secondary grid-icon-tool"
              onClick={grid.reset}
              title="Reset"
              aria-label="Reset"
            >
              <UiIcon name="refresh" />
              <span className="visually-hidden">Reset</span>
            </button>
            {onExcel && (
              <button
                type="button"
                className="btn secondary grid-icon-tool"
                disabled={busy || !!grid.error}
                onClick={onExcel}
                title="Export Excel"
                aria-label="Export Excel"
              >
                <UiIcon name="excel" />
                <span className="visually-hidden">Export Excel</span>
              </button>
            )}
            {onAll && (
              <button
                type="button"
                className="btn secondary grid-icon-tool"
                disabled={busy}
                onClick={onAll}
                title="Export all"
                aria-label="Export all"
              >
                <UiIcon name="download" />
                <span className="visually-hidden">Export all</span>
              </button>
            )}
            {onPdf && (
              <button
                type="button"
                className="btn secondary grid-icon-tool"
                disabled={busy || !!grid.error}
                onClick={onPdf}
                title="Export PDF"
                aria-label="Export PDF"
              >
                <UiIcon name="pdf" />
                <span className="visually-hidden">Export PDF</span>
              </button>
            )}
          </div>
        </div>
        <div
          className={
            "grid-chip-area " +
            (!state.quick.length && !state.advanced ? "is-empty" : "")
          }
          aria-label="Active filters"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const key = e.dataTransfer.getData("text/kruxus-column"),
              c = columns.find((c) => c.key === key);
            if (c)
              editQuick(state.quick.find((r) => r.field === key) || newRule(c));
          }}
        >
          {!state.quick.length && !state.advanced && (
            <span className="muted">
              Drag a column here to filter, or use a column menu. Amount filters
              use currency units.
            </span>
          )}
          {state.quick.map((r) => (
            <span className="grid-chip" key={r.field}>
              <button type="button" onClick={() => editQuick(r)}>
                {columns.find((c) => c.key === r.field)?.label}:{" "}
                {OP_LABEL[r.op]}{" "}
                {!NO_VALUE.has(r.op) &&
                  `${r.value}${r.op === "between" ? " – " + r.value2 : ""}`}
              </button>
              <button
                type="button"
                aria-label={`Remove filter ${r.field}`}
                onClick={() =>
                  setState({
                    ...state,
                    quick: state.quick.filter((x) => x.field !== r.field),
                  })
                }
              >
                ×
              </button>
            </span>
          ))}
          {state.advanced && (
            <span className="grid-chip">
              <button
                type="button"
                onClick={() => {
                  setAdvanced(structuredClone(state.advanced!));
                  setMode("advanced");
                }}
              >
                Advanced ({state.advanced.join})
              </button>
              <button
                type="button"
                aria-label="Remove advanced filter"
                onClick={() => setState({ ...state, advanced: null })}
              >
                ×
              </button>
            </span>
          )}
        </div>
        {columnPicker && (
          <fieldset className="grid-columns">
            <legend>Visible columns</legend>
            {columns.map((c) => (
              <label key={c.key}>
                <input
                  type="checkbox"
                  aria-label={`Show column ${c.label}`}
                  checked={state.columns.includes(c.key)}
                  onChange={(e) => {
                    const selected = e.target.checked
                      ? [...state.columns, c.key]
                      : state.columns.filter((k) => k !== c.key);
                    if (selected.length)
                      setState({ ...state, columns: selected });
                  }}
                />
                {c.label}
              </label>
            ))}
          </fieldset>
        )}
        {grid.error && (
          <p role="alert" className="error">
            {grid.error}
          </p>
        )}
        {grid.viewError && (
          <p role="status" className="muted">
            {grid.viewError}
          </p>
        )}
        {grid.notice && <p role="status">{grid.notice}</p>}
      </div>
      {mode === "quick" && quick && (
        <Modal title="Quick filter" onClose={close}>
          <RuleEditor
            rule={quick}
            columns={columns}
            prefix="Quick filter"
            onChange={setQuick}
          />
          {localError && <p role="alert">{localError}</p>}
          <button type="button" className="btn" onClick={applyQuick}>
            Apply
          </button>
          <button type="button" className="btn secondary" onClick={close}>
            Cancel
          </button>
        </Modal>
      )}
      {mode === "advanced" && (
        <Modal title="Advanced filter" onClose={close}>
          <p>
            Groups define parentheses. Conditions in a group use its AND or OR
            operator. Weeks start Monday; relative dates use the Colombo
            business date.
          </p>
          <GroupEditor
            group={advanced}
            columns={columns}
            onChange={setAdvanced}
          />
          {localError && <p role="alert">{localError}</p>}
          <button
            type="button"
            className="btn"
            onClick={() => {
              const next = { ...state, advanced };
              try {
                queryRows([], next, columns, day());
                setState(next);
                close();
              } catch (e: any) {
                setLocalError(e.message);
              }
            }}
          >
            Apply advanced filter
          </button>
          <button type="button" className="btn secondary" onClick={close}>
            Cancel
          </button>
        </Modal>
      )}
      {mode === "sort" && (
        <Modal title="Sort settings" onClose={close}>
          <p>
            Rows are sorted by the first field, then the next when values tie.
          </p>
          {sort.map((s, i) => (
            <div className="record-toolbar" key={i}>
              <label>
                Priority {i + 1}
                <select
                  aria-label={`Sort field ${i + 1}`}
                  value={s.field}
                  onChange={(e) =>
                    setSort(
                      sort.map((x, n) =>
                        n === i ? { ...x, field: e.target.value } : x,
                      ),
                    )
                  }
                >
                  {columns.map((c) => (
                    <option value={c.key} key={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <select
                aria-label={`Sort direction ${i + 1}`}
                value={s.direction}
                onChange={(e) =>
                  setSort(
                    sort.map((x, n) =>
                      n === i
                        ? { ...x, direction: e.target.value as "asc" | "desc" }
                        : x,
                    ),
                  )
                }
              >
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>
              <button
                type="button"
                onClick={() => setSort(sort.filter((_, n) => n !== i))}
              >
                Remove
              </button>
              {i > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const next = [...sort];
                    [next[i - 1], next[i]] = [next[i], next[i - 1]];
                    setSort(next);
                  }}
                >
                  Move up
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="btn secondary"
            disabled={sort.length >= 5 || sort.length >= columns.length}
            onClick={() =>
              setSort([
                ...sort,
                {
                  field: columns.find(
                    (c) => !sort.some((s) => s.field === c.key),
                  )!.key,
                  direction: "asc",
                },
              ])
            }
          >
            Add sort field
          </button>
          {localError && <p role="alert">{localError}</p>}
          <button
            type="button"
            className="btn"
            onClick={() => {
              try {
                queryRows([], { ...state, sort }, columns, day());
                setState({ ...state, sort });
                close();
              } catch (e: any) {
                setLocalError(e.message);
              }
            }}
          >
            Apply sorting
          </button>
        </Modal>
      )}
      {mode === "save" && (
        <Modal title="Save filter" onClose={close}>
          <label>
            Filter name
            <input
              aria-label="Filter name"
              value={filterName}
              maxLength={80}
              onChange={(e) => setFilterName(e.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              aria-label="Default filter"
              checked={defaultView}
              onChange={(e) => setDefaultView(e.target.checked)}
            />{" "}
            My default on this grid
          </label>
          <label>
            <input
              type="checkbox"
              aria-label="Shared filter"
              checked={shared}
              disabled={!grid.server.canShare}
              onChange={(e) => setShared(e.target.checked)}
            />{" "}
            Share with permitted company users (administrator only)
          </label>
          <div className="record-toolbar">
            <button
              type="button"
              className="btn"
              disabled={saving || !filterName.trim()}
              onClick={async () => {
                setSaving(true);
                if (await grid.save(filterName, shared, defaultView, false))
                  close();
                setSaving(false);
              }}
            >
              Save as new
            </button>
            {current &&
              (current.ownerId === grid.server.userId ||
                grid.server.canShare) && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={saving || !filterName.trim()}
                  onClick={async () => {
                    setSaving(true);
                    if (await grid.save(filterName, shared, defaultView, true))
                      close();
                    setSaving(false);
                  }}
                >
                  Update saved filter
                </button>
              )}
          </div>
          {grid.viewError && <p role="alert">{grid.viewError}</p>}
        </Modal>
      )}
      {mode === "delete" && (
        <Modal title="Delete saved filter" onClose={close}>
          <p>
            Delete “{current?.name}”? This removes the saved filter only.
            Business records are not deleted.
          </p>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              await grid.viewAction("delete");
              close();
            }}
          >
            Delete saved filter
          </button>
          <button type="button" className="btn secondary" onClick={close}>
            Cancel
          </button>
        </Modal>
      )}
    </>
  );
}
export function DataGrid({
  rows,
  name,
  company,
  actions,
  columns: given,
  gridKey: givenKey,
  onOpen,
}: {
  rows: Row[];
  name: string;
  company: Row;
  onOpen?: (r: Row) => void;
  actions?: (r: Row) => React.ReactNode;
  columns?: Column[];
  gridKey?: string;
}) {
  const screen = (location.hash.slice(1) || "dashboard").split("?")[0],
    gridKey = (givenKey || `${screen}:${name}`).slice(0, 160),
    normalized = useMemo(
      () =>
        rows.map((r) =>
          r.quantity4 != null && r.quantity == null
            ? { ...r, quantity: r.quantity4 / 10000 }
            : r,
        ),
      [rows],
    ),
    columns = useMemo(
      () => given || inferColumns(normalized, screen),
      [given, normalized, screen],
    ),
    grid = useGrid(normalized, columns, company, gridKey, screen);
  const [inline, setInline] = useState(false),
    [page, setPage] = useState(1),
    [selectedRow, setSelectedRow] = useState<string | null>(null),
    [downloadError, setDownloadError] = useState(""),
    [busy, setBusy] = useState(false),
    [cell, setCell] = useState<{ row: Row; column: Column } | null>(null);
  const visible = grid.state.columns
      .map((k) => columns.find((c) => c.key === k))
      .filter(Boolean) as Column[],
    keys = visible.length ? visible : columns.slice(0, 16),
    pages = Math.max(1, Math.ceil(grid.rows.length / grid.state.pageSize)),
    currentPage = Math.min(page, pages);
  useEffect(() => setPage(1), [grid.state]);
  const pageRows = grid.rows.slice(
    (currentPage - 1) * grid.state.pageSize,
    currentPage * grid.state.pageSize,
  );
  const filterCell = (r: Row, c: Column) => {
    let value = r[c.key];
    if (c.type === "money" && value != null)
      value = String(Number(value) / (c.scale || 100));
    grid.setState({
      ...grid.state,
      quick: [
        ...grid.state.quick.filter((x) => x.field !== c.key),
        {
          type: "rule",
          field: c.key,
          op: value == null ? "isNull" : "equals",
          value: value ?? "",
        },
      ],
    });
    setCell(null);
  };
  async function download(all: boolean, format = "excel") {
    setBusy(true);
    setDownloadError("");
    try {
      const source = all
        ? queryRows(
            normalized,
            { ...grid.state, search: "", quick: [], advanced: null },
            columns,
            day(),
          )
        : grid.rows;
      await (format === "pdf" ? pdf : excel)(
        source,
        keys.map((c) => c.key),
        name,
        company.name,
      );
    } catch (e: any) {
      setDownloadError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card grid-card">
      <GridControls
        grid={grid}
        name={name}
        onExcel={() => download(false)}
        onAll={() => download(true)}
        onPdf={() => download(false, "pdf")}
        busy={busy}
      />
      <div className="record-toolbar">
        <button
          type="button"
          className="btn secondary"
          onClick={() => setInline(!inline)}
          aria-expanded={inline}
        >
          Column filters
        </button>

        <label>
          Rows per page
          <select
            aria-label={`Rows per page ${name}`}
            value={grid.state.pageSize}
            onChange={(e) =>
              grid.setState({ ...grid.state, pageSize: Number(e.target.value) })
            }
          >
            {[10, 25, 50, 100].map((n) => (
              <option value={n} key={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      {downloadError && <p role="alert">{downloadError}</p>}
      <div className="table-scroll">
        <table className="data-table" aria-label={name}>
          <thead>
            <tr>
              {keys.map((c) => (
                <GridColumnHeader key={c.key} column={c} grid={grid} rows={normalized} company={company} />
              ))}
              {actions && <th>Actions</th>}
            </tr>
            {inline && (
              <tr>
                {keys.map((c) => (
                  <th key={c.key}>
                    <input
                      aria-label={"Filter " + c.label}
                      placeholder={c.type === "text" ? "Contains…" : "Equals…"}
                      value={
                        grid.state.quick.find((r) => r.field === c.key)
                          ?.value ?? ""
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        grid.setState({
                          ...grid.state,
                          quick: [
                            ...grid.state.quick.filter(
                              (r) => r.field !== c.key,
                            ),
                            ...(val
                              ? [
                                  {
                                    type: "rule" as const,
                                    field: c.key,
                                    op:
                                      c.type === "text" ? "contains" : "equals",
                                    value: val,
                                  },
                                ]
                              : []),
                          ],
                        });
                      }}
                    />
                  </th>
                ))}
                {actions && <th />}
              </tr>
            )}
          </thead>
          <tbody>
            {pageRows.map((r, i) => (
              <tr
                key={`${r.id ?? "row"}:${i}`}
                aria-selected={selectedRow === `${r.id ?? "row"}:${i}`}
                onClick={() => setSelectedRow(`${r.id ?? "row"}:${i}`)}
                onDoubleClick={() => onOpen?.(r)}
                className={onOpen ? "openable" : undefined}
              >
                {keys.map((c, ci) => (
                  <td
                    key={c.key}
                    tabIndex={0}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setCell({ row: r, column: c });
                    }}
                    onKeyDown={(e) => {
                      if (e.shiftKey && e.key.toLowerCase() === "f") {
                        e.preventDefault();
                        filterCell(r, c);
                      }
                    }}
                    title="Right-click or press Shift+F to filter by this value"
                    className={c.type === "money" || c.type === "number" ? "num" : undefined}
                  >
                    {onOpen && ci === 0 ? (
                      <button type="button" className="cell-link" onClick={(e) => { e.stopPropagation(); onOpen(r); }}>{formatValue(r, c, company) || "Open"}</button>
                    ) : formatValue(r, c, company)}
                  </td>
                ))}
                {actions && (
                  <td>
                    <div className="record-actions">{actions(r)}</div>
                  </td>
                )}
              </tr>
            ))}
            {!pageRows.length && (
              <tr>
                <td colSpan={keys.length + (actions ? 1 : 0)}>
                  {grid.error
                    ? "Correct the filter conditions above."
                    : "No records match this view."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="grid-pagination">
        <span className="grid-range" role="status">
          {grid.rows.length} of {normalized.length} records
        </span>
        <button
          type="button"
          className="btn secondary"
          disabled={currentPage <= 1}
          onClick={() => setPage(1)}
        >
          First
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={currentPage <= 1}
          onClick={() => setPage(currentPage - 1)}
        >
          Previous
        </button>
        <span>
          Page {currentPage} of {pages}
        </span>
        <button
          type="button"
          className="btn secondary"
          disabled={currentPage >= pages}
          onClick={() => setPage(currentPage + 1)}
        >
          Next
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={currentPage >= pages}
          onClick={() => setPage(pages)}
        >
          Last
        </button>
      </div>
      {cell && (
        <Modal title="Filter by cell" onClose={() => setCell(null)}>
          <p>
            {cell.column.label}: {formatValue(cell.row, cell.column, company)}
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => filterCell(cell.row, cell.column)}
          >
            Filter by This Cell Value
          </button>
        </Modal>
      )}
    </div>
  );
}

export function GridColumnHeader({
  column: c,
  grid,
  rows = [],
  company,
}: {
  column: Column;
  grid: GridModel;
  rows?: Row[];
  company?: Row;
}) {
  // Acumatica-style column menu: opens under the header, filters live as you type
  // or tick values, no Apply step. Escape or a click outside closes it.
  const [open, setOpen] = useState(false),
    [find, setFind] = useState(""),
    [pos, setPos] = useState({ top: 0, left: 0 });
  const ref = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const index = grid.state.sort.findIndex((s) => s.field === c.key),
    sort = grid.state.sort[index],
    rule = grid.state.quick.find((r) => r.field === c.key),
    active = !!rule;
  const setRule = (next: Rule | null) =>
    grid.setState({
      ...grid.state,
      quick: [...grid.state.quick.filter((r) => r.field !== c.key), ...(next ? [next] : [])],
    });
  const applySort = (direction: "asc" | "desc" | null) => {
    grid.setState({ ...grid.state, sort: direction ? [{ field: c.key, direction }] : grid.state.sort.filter((s) => s.field !== c.key) });
  };
  const listable = c.type === "text" || c.type === "boolean";
  const values = useMemo(() => {
    if (!open || !listable) return [] as string[];
    const set = new Set<string>();
    for (const r of rows) { const v = r[c.key]; if (v != null && v !== "") set.add(c.type === "boolean" ? (v ? "Yes" : "No") : String(v)); if (set.size > 400) break; }
    return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [open, rows, c.key]);
  const selected: string[] | null = rule?.op === "in" ? String(rule.value).split(";").map((x) => x.trim()).filter(Boolean) : null;
  const toggleValue = (v: string, on: boolean) => {
    const base = selected ?? values;
    const next = on ? [...new Set([...base, v])] : base.filter((x) => x !== v);
    if (next.length === values.length) setRule(null);
    else if (!next.length) setRule({ type: "rule", field: c.key, op: "in", value: "\u2205" });
    else setRule({ type: "rule", field: c.key, op: "in", value: next.join(";") });
  };
  const textValue = rule && rule.op !== "in" ? String(rule.value ?? "") : "";
  const ops = c.type === "text" ? ["contains", "startsWith", "equals", "notContains"] : c.type === "date" ? ["equals", "gte", "lte", "thisMonth", "lastMonth", "today"] : c.type === "boolean" ? ["equals"] : ["equals", "gt", "gte", "lt", "lte"];
  const [op, setOp] = useState(ops[0]);
  useEffect(() => { if (rule && rule.op !== "in") setOp(rule.op); }, [open]);
  const live = (value: string, operator = op) => {
    if (NO_VALUE.has(operator)) { setRule({ type: "rule", field: c.key, op: operator, value: "" }); return; }
    if (!String(value).trim()) { setRule(null); return; }
    const next: Rule = { type: "rule", field: c.key, op: operator, value };
    try { queryRows([], { ...grid.state, quick: [...grid.state.quick.filter((r) => r.field !== c.key), next] }, grid.columns, day()); setRule(next); } catch { /* keep typing */ }
  };
  useEffect(() => {
    if (!open) return;
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, left: Math.min(r.left, window.innerWidth - 300) });
    const close = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); ref.current?.focus(); } };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    setTimeout(() => pop.current?.querySelector<HTMLInputElement>("input")?.focus(), 0);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <th
      aria-sort={index === 0 ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
      className={(active ? "grid-filtered-column " : "") + (c.type === "money" || c.type === "number" ? "num" : "")}
      draggable
      onDragStart={(e) => e.dataTransfer.setData("text/kruxus-column", c.key)}
    >
      <button ref={ref} type="button" className="sort-button" aria-haspopup="dialog" aria-expanded={open} aria-label={`${c.label} column menu`} onClick={() => setOpen(!open)}>
        {c.label}
        <span className="col-indicators">{sort ? (sort.direction === "asc" ? " ▲" : " ▼") : ""}{active ? " ⧩" : ""}</span>
      </button>
      {open && createPortal(
        <div ref={pop} className="col-menu" role="dialog" aria-label={`Sort and filter ${c.label}`} style={{ top: pos.top, left: pos.left }}>
          <button type="button" className={sort?.direction === "asc" ? "on" : ""} onClick={() => applySort("asc")}>▲ Sort ascending</button>
          <button type="button" className={sort?.direction === "desc" ? "on" : ""} onClick={() => applySort("desc")}>▼ Sort descending</button>
          {sort && <button type="button" onClick={() => applySort(null)}>Clear sort</button>}
          <div className="col-menu-sep" />
          <div className="col-menu-filter">
            <select aria-label={`${c.label} condition`} value={op} onChange={(e) => { setOp(e.target.value); live(textValue, e.target.value); }}>
              {ops.map((o) => <option key={o} value={o}>{OP_LABEL[o as keyof typeof OP_LABEL]}</option>)}
            </select>
            {!NO_VALUE.has(op) && (c.type === "boolean"
              ? <select aria-label={`Filter ${c.label}`} value={textValue} onChange={(e) => live(e.target.value)}><option value="">Any</option><option value="true">Yes</option><option value="false">No</option></select>
              : <input aria-label={`Filter ${c.label}`} type={c.type === "date" ? "date" : "text"} inputMode={c.type === "money" || c.type === "number" ? "decimal" : undefined} placeholder={c.type === "text" ? "Type to filter…" : "Value"} value={textValue} onChange={(e) => live(e.target.value)} />)}
          </div>
          {listable && values.length > 0 && c.type === "text" && (
            <div className="col-menu-values">
              {values.length > 8 && <input aria-label={`Find ${c.label} values`} placeholder="Find values…" value={find} onChange={(e) => setFind(e.target.value)} />}
              <label><input type="checkbox" checked={!selected} onChange={(e) => setRule(e.target.checked ? null : { type: "rule", field: c.key, op: "in", value: "\u2205" })} /> (Select all)</label>
              <div className="col-menu-list">
                {values.filter((v) => v.toLowerCase().includes(find.toLowerCase())).slice(0, 200).map((v) => (
                  <label key={v}><input type="checkbox" checked={!selected || selected.includes(v)} onChange={(e) => toggleValue(v, e.target.checked)} /> {v}</label>
                ))}
              </div>
            </div>
          )}
          <div className="col-menu-foot">
            <button type="button" disabled={!active} onClick={() => setRule(null)}>Clear filter</button>
            <button type="button" onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>,
        document.body,
      )}
    </th>
  );
}
