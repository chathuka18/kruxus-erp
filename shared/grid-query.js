// Pure, typed grid operations. No eval, generated code, regex from users, or Mongo operators.
export const OPERATORS = {
  text: [
    "contains",
    "notContains",
    "equals",
    "notEquals",
    "startsWith",
    "endsWith",
    "in",
    "notIn",
    "isNull",
    "isNotNull",
    "isEmpty",
    "isNotEmpty",
  ],
  number: [
    "equals",
    "notEquals",
    "gt",
    "gte",
    "lt",
    "lte",
    "between",
    "in",
    "notIn",
    "isNull",
    "isNotNull",
  ],
  money: [
    "equals",
    "notEquals",
    "gt",
    "gte",
    "lt",
    "lte",
    "between",
    "in",
    "notIn",
    "isNull",
    "isNotNull",
  ],
  date: [
    "equals",
    "notEquals",
    "gt",
    "gte",
    "lt",
    "lte",
    "between",
    "today",
    "yesterday",
    "tomorrow",
    "thisWeek",
    "lastWeek",
    "nextWeek",
    "thisMonth",
    "lastMonth",
    "nextMonth",
    "isNull",
    "isNotNull",
  ],
  boolean: ["equals", "notEquals", "isNull", "isNotNull"],
};
export const OP_LABEL = {
  contains: "Contains",
  notContains: "Does Not Contain",
  equals: "Equals",
  notEquals: "Does Not Equal",
  startsWith: "Starts With",
  endsWith: "Ends With",
  gt: "Greater Than",
  gte: "Greater Than or Equal",
  lt: "Less Than",
  lte: "Less Than or Equal",
  between: "Is Between",
  in: "Is One Of",
  notIn: "Is Not One Of",
  isNull: "Is Null",
  isNotNull: "Is Not Null",
  isEmpty: "Is Empty",
  isNotEmpty: "Is Not Empty",
  today: "Today",
  yesterday: "Yesterday",
  tomorrow: "Tomorrow",
  thisWeek: "This Week",
  lastWeek: "Last Week",
  nextWeek: "Next Week",
  thisMonth: "This Month",
  lastMonth: "Last Month",
  nextMonth: "Next Month",
};
export const NO_VALUE = new Set([
  "isNull",
  "isNotNull",
  "isEmpty",
  "isNotEmpty",
  "today",
  "yesterday",
  "tomorrow",
  "thisWeek",
  "lastWeek",
  "nextWeek",
  "thisMonth",
  "lastMonth",
  "nextMonth",
]);
const fieldName = (k) =>
  typeof k === "string" &&
  k.length > 0 &&
  k.length <= 100 &&
  !k.startsWith("$") &&
  ![
    "__proto__",
    "constructor",
    "prototype",
    "passwordHash",
    "tokenVersion",
  ].includes(k) &&
  !k.includes(".");
const fail = (message) => {
  throw new Error(message);
};
export function validateState(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Invalid grid settings");
  let count = 0;
  const rule = (r, depth) => {
    if (depth > 5 || ++count > 80) fail("Filter is too complex");
    if (!r || typeof r !== "object") fail("Invalid filter clause");
    if (r.type === "group") {
      if (
        !["AND", "OR"].includes(r.join) ||
        !Array.isArray(r.children) ||
        r.children.length > 50
      )
        fail("Invalid filter group");
      return {
        type: "group",
        join: r.join,
        children: r.children.map((c) => rule(c, depth + 1)),
      };
    }
    if (
      r.type !== "rule" ||
      !fieldName(r.field) ||
      !Object.values(OPERATORS).some((x) => x.includes(r.op))
    )
      fail("Invalid filter condition");
    for (const v of [r.value, r.value2])
      if (
        v != null &&
        (!["string", "number", "boolean"].includes(typeof v) ||
          String(v).length > 1000)
      )
        fail("Invalid filter value");
    return {
      type: "rule",
      field: r.field,
      op: r.op,
      value: r.value ?? "",
      value2: r.value2 ?? "",
    };
  };
  if (
    typeof (input.search ?? "") !== "string" ||
    String(input.search || "").length > 300
  )
    fail("Search is too long");
  if (!Array.isArray(input.quick || []) || (input.quick || []).length > 50)
    fail("Too many quick filters");
  const sorts = input.sort || [];
  if (
    !Array.isArray(sorts) ||
    sorts.length > 5 ||
    sorts.some(
      (s) => !fieldName(s.field) || !["asc", "desc"].includes(s.direction),
    ) ||
    new Set(sorts.map((s) => s.field)).size !== sorts.length
  )
    fail("Invalid sort order");
  const columns = input.columns || [];
  if (
    !Array.isArray(columns) ||
    columns.length > 100 ||
    columns.some((k) => !fieldName(k)) ||
    new Set(columns).size !== columns.length
  )
    fail("Invalid column selection");
  const advanced = input.advanced ? rule(input.advanced, 0) : null;
  if (advanced && advanced.type !== "group")
    fail("Advanced filter must be a group");
  return {
    search: input.search || "",
    quick: (input.quick || []).map((r) => {
      const x = rule(r, 0);
      if (x.type !== "rule") fail("Quick filters must be simple conditions");
      return x;
    }),
    advanced,
    sort: sorts.map((s) => ({ field: s.field, direction: s.direction })),
    columns: [...columns],
    pageSize: [10, 25, 50, 100].includes(input.pageSize) ? input.pageSize : 25,
  };
}
export function decimal(value, scale = 1) {
  const input = String(value ?? "").trim();
  if (input.includes(",") && !/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(input))
    return null;
  const raw = input.replaceAll(",", "");
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return null;
  const negative = raw[0] === "-",
    parts = raw.replace("-", "").split("."),
    places = String(scale).length - 1;
  if (scale !== 1 && parts[1]?.length > places) return null;
  if (scale === 1) {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(
    BigInt(parts[0]) * BigInt(scale) +
      BigInt((parts[1] || "").padEnd(places, "0")),
  );
  return Number.isSafeInteger(n) ? n * (negative ? -1 : 1) : null;
}
export function relativeRange(op, businessDate) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
    !Number.isFinite(Date.parse(businessDate))
  )
    fail("Invalid business date");
  let a = new Date(businessDate + "T00:00:00Z"),
    b = new Date(a);
  const iso = (x) => x.toISOString().slice(0, 10);
  if (["today", "yesterday", "tomorrow"].includes(op)) {
    a.setUTCDate(
      a.getUTCDate() + (op === "yesterday" ? -1 : op === "tomorrow" ? 1 : 0),
    );
    b = new Date(a);
  } else if (op.endsWith("Week")) {
    a.setUTCDate(
      a.getUTCDate() -
        ((a.getUTCDay() + 6) % 7) +
        (op === "lastWeek" ? -7 : op === "nextWeek" ? 7 : 0),
    );
    b = new Date(a);
    b.setUTCDate(b.getUTCDate() + 6);
  } else if (op.endsWith("Month")) {
    a.setUTCDate(1);
    a.setUTCMonth(
      a.getUTCMonth() + (op === "lastMonth" ? -1 : op === "nextMonth" ? 1 : 0),
    );
    b = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 0));
  }
  return [iso(a), iso(b)];
}
const fold = (x) =>
  String(x ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase();
function typed(value, col, operand = false) {
  if (value == null) return null;
  if (col.type === "money")
    return operand
      ? decimal(value, col.scale || 100)
      : Number.isFinite(Number(value))
        ? Number(value)
        : null;
  if (col.type === "number") return decimal(value);
  if (col.type === "date") {
    const s = String(value).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s
      ? s
      : null;
  }
  if (col.type === "boolean") {
    if (value === true || value === "true" || value === "Yes") return true;
    if (value === false || value === "false" || value === "No") return false;
    return null;
  }
  return fold(value);
}
export function matches(row, node, columns, businessDate) {
  if (!node) return true;
  if (node.type === "group")
    return (
      !node.children.length ||
      (node.join === "OR"
        ? node.children.some((c) => matches(row, c, columns, businessDate))
        : node.children.every((c) => matches(row, c, columns, businessDate)))
    );
  const col = columns.find((c) => c.key === node.field);
  if (!col) fail("A filtered column is unavailable: " + node.field);
  if (!OPERATORS[col.type]?.includes(node.op))
    fail("Condition is unavailable for " + col.label);
  const raw = row[node.field],
    op = node.op;
  if (op === "isNull") return raw == null;
  if (op === "isNotNull") return raw != null;
  if (op === "isEmpty") return raw === "";
  if (op === "isNotEmpty") return raw != null && raw !== "";
  if (raw == null) return false;
  const v = typed(raw, col);
  if (v == null) return false;
  if (NO_VALUE.has(op)) {
    const [from, to] = relativeRange(op, businessDate);
    return v >= from && v <= to;
  }
  if (["in", "notIn"].includes(op)) {
    const parts = String(node.value)
      .split(";")
      .map((x) => typed(x.trim(), col, true));
    if (parts.some((x) => x == null))
      fail("Invalid list value for " + col.label);
    const present = parts.includes(v);
    return op === "in" ? present : !present;
  }
  const value = typed(node.value, col, true);
  if (
    value == null ||
    (col.type !== "text" && String(node.value).trim() === "")
  )
    fail("Enter a valid value for " + col.label);
  if (op === "contains") return v.includes(value);
  if (op === "notContains") return !v.includes(value);
  if (op === "startsWith") return v.startsWith(value);
  if (op === "endsWith") return v.endsWith(value);
  if (op === "equals") return v === value;
  if (op === "notEquals") return v !== value;
  if (op === "gt") return v > value;
  if (op === "gte") return v >= value;
  if (op === "lt") return v < value;
  if (op === "lte") return v <= value;
  if (op === "between") {
    const end = typed(node.value2, col, true);
    if (end == null || value > end)
      fail("Enter a valid lower and upper range for " + col.label);
    return v >= value && v <= end;
  }
  fail("Unknown filter operator");
}
export function queryRows(
  rows,
  stateInput,
  columns,
  businessDate,
  display = (r, k) => String(r[k] ?? ""),
) {
  const state = validateState(stateInput);
  for (const s of state.sort)
    if (!columns.some((c) => c.key === s.field))
      fail("A sorted column is unavailable: " + s.field);
  const check = (node) => {
    if (!node) return;
    if (node.type === "group") {
      node.children.forEach(check);
      return;
    }
    const col = columns.find((c) => c.key === node.field);
    if (!col) fail("A filtered column is unavailable: " + node.field);
    if (!OPERATORS[col.type]?.includes(node.op))
      fail("Condition is unavailable for " + col.label);
    if (NO_VALUE.has(node.op)) return;
    const vals = ["in", "notIn"].includes(node.op)
      ? String(node.value)
          .split(";")
          .map((v) => v.trim())
      : node.op === "between"
        ? [node.value, node.value2]
        : [node.value];
    const parsed = vals.map((v) => typed(v, col, true));
    if (
      parsed.some(
        (v, i) =>
          v == null || (col.type !== "text" && String(vals[i]).trim() === ""),
      )
    )
      fail("Enter a valid value for " + col.label);
    if (node.op === "between" && parsed[0] > parsed[1])
      fail("Enter a valid lower and upper range for " + col.label);
  };
  state.quick.forEach(check);
  check(state.advanced);
  const terms = fold(state.search).trim().split(/\s+/).filter(Boolean),
    selected = rows.filter(
      (r) =>
        terms.every((t) =>
          columns.some((c) => fold(display(r, c.key)).includes(t)),
        ) &&
        state.quick.every((c) => matches(r, c, columns, businessDate)) &&
        matches(r, state.advanced, columns, businessDate),
    );
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  return selected
    .map((r, index) => ({ r, index }))
    .sort((a, b) => {
      for (const s of state.sort) {
        const c = columns.find((c) => c.key === s.field),
          x = typed(a.r[s.field], c),
          y = typed(b.r[s.field], c);
        const order =
          x == null
            ? y == null
              ? 0
              : -1
            : y == null
              ? 1
              : c.type === "text"
                ? collator.compare(x, y)
                : x < y
                  ? -1
                  : x > y
                    ? 1
                    : 0;
        if (order) return order * (s.direction === "asc" ? 1 : -1);
      }
      return a.index - b.index;
    })
    .map((x) => x.r);
}
