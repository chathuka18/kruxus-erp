import { test } from "node:test";
import assert from "node:assert/strict";
import {
  queryRows,
  relativeRange,
  validateState,
  decimal,
} from "../shared/grid-query.js";
const columns = [
  { key: "code", label: "Code", type: "text" },
  { key: "name", label: "Name", type: "text" },
  { key: "amountMinor", label: "Amount", type: "money", scale: 100 },
  { key: "quantity", label: "Quantity", type: "number" },
  { key: "date", label: "Date", type: "date" },
  { key: "active", label: "Active", type: "boolean" },
];
const rows = [
  {
    code: "C10",
    name: "Hotel Alpha",
    amountMinor: 150000,
    quantity: 2.5,
    date: "2026-11-25",
    active: true,
  },
  {
    code: "C2",
    name: "Retail Beta",
    amountMinor: 250000,
    quantity: 10,
    date: "2026-11-01",
    active: false,
  },
  {
    code: "C1",
    name: "",
    amountMinor: 0,
    quantity: 0,
    date: "2026-10-31",
    active: true,
  },
  {
    code: "C3",
    name: null,
    amountMinor: null,
    quantity: null,
    date: null,
    active: null,
  },
];
const r = (field, op, value = "", value2 = "") => ({
  type: "rule",
  field,
  op,
  value,
  value2,
});
const run = (patch = {}) =>
  queryRows(
    rows,
    {
      search: "",
      quick: [],
      advanced: null,
      sort: [],
      columns: columns.map((c) => c.key),
      pageSize: 25,
      ...patch,
    },
    columns,
    "2026-11-25",
  );
test("natural text sorting and numeric sorting use typed values", () => {
  assert.deepEqual(
    run({ sort: [{ field: "code", direction: "asc" }] }).map((x) => x.code),
    ["C1", "C2", "C3", "C10"],
  );
  assert.deepEqual(
    run({ sort: [{ field: "quantity", direction: "desc" }] }).map(
      (x) => x.code,
    ),
    ["C2", "C10", "C1", "C3"],
  );
});
test("money predicates accept currency units, not stored minor units", () => {
  assert.deepEqual(
    run({ quick: [r("amountMinor", "between", "1000", "2000")] }).map(
      (x) => x.code,
    ),
    ["C10"],
  );
  assert.equal(
    run({ quick: [r("amountMinor", "equals", "1,500.00")] }).length,
    1,
  );
  assert.equal(
    run({ quick: [r("amountMinor", "equals", "150000")] }).length,
    0,
  );
});
test("money decimal conversion is exact and rejects invalid grouping or excess decimals", () => {
  assert.equal(decimal("0.29", 100), 29);
  assert.equal(decimal("-1,250.25", 100), -125025);
  assert.equal(decimal("1,2", 100), null);
  assert.equal(decimal("1.001", 100), null);
});
test("numeric zero is a value and inclusive ranges keep both bounds", () => {
  assert.equal(run({ quick: [r("quantity", "equals", "0")] }).length, 1);
  assert.equal(
    run({ quick: [r("quantity", "between", "0", "2.5")] }).length,
    2,
  );
});
test("date filtering is inclusive and ISO timestamp values use their date", () => {
  assert.equal(
    run({ quick: [r("date", "between", "2026-11-01", "2026-11-25")] }).length,
    2,
  );
  assert.equal(
    queryRows(
      [{ date: "2026-11-25T09:00:00Z" }],
      { quick: [r("date", "equals", "2026-11-25")] },
      columns,
      "2026-11-25",
    ).length,
    1,
  );
});
test("relative weeks and months cross boundaries predictably", () => {
  assert.deepEqual(relativeRange("thisWeek", "2026-11-25"), [
    "2026-11-23",
    "2026-11-29",
  ]);
  assert.deepEqual(relativeRange("nextMonth", "2026-12-25"), [
    "2027-01-01",
    "2027-01-31",
  ]);
  assert.deepEqual(relativeRange("lastMonth", "2024-03-12"), [
    "2024-02-01",
    "2024-02-29",
  ]);
  assert.equal(run({ quick: [r("date", "today")] }).length, 1);
});
test("null and empty string remain different", () => {
  assert.deepEqual(
    run({ quick: [r("name", "isNull")] }).map((x) => x.code),
    ["C3"],
  );
  assert.deepEqual(
    run({ quick: [r("name", "isEmpty")] }).map((x) => x.code),
    ["C1"],
  );
  assert.equal(run({ quick: [r("name", "isNotEmpty")] }).length, 2);
});
test("booleans do not confuse false with empty", () => {
  assert.deepEqual(
    run({ quick: [r("active", "equals", "false")] }).map((x) => x.code),
    ["C2"],
  );
});
test("text matching is case insensitive and literal, not a user regular expression", () => {
  assert.equal(run({ quick: [r("name", "contains", "HOTEL")] }).length, 1);
  assert.equal(run({ quick: [r("name", "contains", ".*")] }).length, 0);
  assert.equal(run({ quick: [r("name", "startsWith", "ret")] }).length, 1);
});
test("multiple quick filters use AND and grouped advanced filters use nested OR", () => {
  const advanced = {
    type: "group",
    join: "AND",
    children: [
      {
        type: "group",
        join: "OR",
        children: [r("code", "equals", "C10"), r("code", "equals", "C2")],
      },
      r("active", "equals", "true"),
    ],
  };
  assert.deepEqual(
    run({ advanced }).map((x) => x.code),
    ["C10"],
  );
  assert.equal(
    run({ quick: [r("name", "contains", "hotel"), r("quantity", "gt", "3")] })
      .length,
    0,
  );
});
test("set membership uses explicit semicolon-delimited values", () => {
  assert.deepEqual(
    run({ quick: [r("code", "in", "C2;C10")] }).map((x) => x.code),
    ["C10", "C2"],
  );
  assert.equal(run({ quick: [r("code", "notIn", "C2;C10")] }).length, 2);
});
test("multi-column sorting has ordered priority and stable ties", () => {
  const data = [
    { code: "C10", quantity: 1 },
    { code: "C2", quantity: 1 },
    { code: "C1", quantity: 2 },
  ];
  assert.deepEqual(
    queryRows(
      data,
      {
        sort: [
          { field: "quantity", direction: "asc" },
          { field: "code", direction: "asc" },
        ],
      },
      columns,
      "2026-11-25",
    ).map((x) => x.code),
    ["C2", "C10", "C1"],
  );
});
test("filters can reference a hidden column without changing export columns", () => {
  const state = { columns: ["name"], quick: [r("code", "equals", "C2")] };
  assert.equal(run(state)[0].code, "C2");
  assert.deepEqual(validateState(state).columns, ["name"]);
});
test("unknown fields, invalid operators, reversed ranges and invalid dates fail even with no rows", () => {
  for (const quick of [
    [r("missing", "equals", "x")],
    [r("amountMinor", "contains", "1")],
    [r("quantity", "between", "10", "1")],
    [r("date", "equals", "2026-02-30")],
  ])
    assert.throws(() => queryRows([], { quick }, columns, "2026-11-25"));
});
test("unsafe fields, arbitrary predicates and excessively nested filters are rejected", () => {
  assert.throws(() => validateState({ quick: [r("$where", "equals", "x")] }));
  assert.throws(() =>
    validateState({ quick: [r("code", "eval", "process.exit()")] }),
  );
  assert.throws(() =>
    validateState({ sort: [{ field: "code", direction: "up" }] }),
  );
  let advanced = r("code", "equals", "C1");
  for (let i = 0; i < 8; i++)
    advanced = { type: "group", join: "AND", children: [advanced] };
  assert.throws(() => validateState({ advanced }));
});
test("state round trips without functions or unexpected settings", () => {
  const state = validateState({
    search: "Hotel",
    quick: [r("code", "contains", "C")],
    sort: [{ field: "code", direction: "asc" }],
    pageSize: 50,
    extra: "ignored",
  });
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(state))), state);
  assert.equal(state.extra, undefined);
});
