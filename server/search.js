// Company and row permissions remain authoritative. Search never evaluates user code or regex.
import { TYPES } from "./domain.js";
import { fail } from "./db.js";
const excluded = new Set(["audit", "approvals", "approvalPolicies"]);
const textFields = [
  "id",
  "code",
  "name",
  "number",
  "externalRef",
  "bankRef",
  "bank_ref",
  "payerPayeeReference",
  "paymentMethod",
  "reference",
  "description",
  "memo",
  "notes",
  "status",
  "kind",
  "date",
  "dueDate",
  "email",
  "phone",
  "address",
  "taxNumber",
  "barcode",
  "unitOfMeasure",
  "payee",
  "registerName",
  "tag",
  "serialNumber",
  "reason",
  "currencyCode",
];
const words = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .trim();
export async function universalSearch(
  s,
  user,
  query,
  permitted,
  resourceModule,
) {
  const q = words(query.q),
    type = String(query.type || ""),
    offset = Number(query.offset || 0);
  if (q.length > 100) fail("Search is too long");
  if (!Number.isSafeInteger(offset) || offset < 0)
    fail("Offset must be a nonnegative integer");
  if (type && (!TYPES[type] || excluded.has(type)))
    fail("Unknown search record type");
  if (!q) return { rows: [], total: 0, hasMore: false };
  const kinds = Object.keys(TYPES).filter(
    (kind) =>
      !excluded.has(kind) &&
      (TYPES[kind].module === "TRADE" || kind === "expenses"
        ? ["SALES", "PURCHASES", "BANKING", "ACCOUNTING"].some((m) =>
            permitted(user, s.companyId, m, "READ"),
          )
        : permitted(user, s.companyId, TYPES[kind].module, "READ")),
  );
  // Concurrent collection reads avoid the previous sequential round trip per collection.
  const collections = await Promise.all(
    kinds.map(async (kind) => [
      kind,
      (await s.all(kind)).filter(
        (row) =>
          !row.deleted &&
          permitted(user, s.companyId, resourceModule(kind, row), "READ"),
      ),
    ]),
  );
  const byKind = new Map(collections),
    related = (kind, id) => byKind.get(kind)?.find((r) => r.id === id);
  const tokens = q.split(/\s+/),
    results = [];
  for (const [kind, rows] of collections) {
    if (type && kind !== type) continue;
    for (const row of rows) {
      const parties = [
        related("customers", row.partyId),
        related("suppliers", row.partyId),
        related("customers", row.customerId),
        related("suppliers", row.supplierId),
      ].filter(Boolean);
      const relatedNames = [
        ...parties.map((x) => [x.code, x.name].filter(Boolean).join(" ")),
        ...[row.itemId, ...(row.lines || []).map((x) => x.itemId)]
          .map((id) => related("items", id))
          .filter(Boolean)
          .map((x) => [x.code, x.name, x.barcode].filter(Boolean).join(" ")),
      ];
      const description = textFields
        .flatMap((k) => (row[k] == null ? [] : [String(row[k])]))
        .join(" · ");
      const lineText = (row.lines || [])
        .flatMap((line) =>
          textFields.flatMap((k) => (line[k] == null ? [] : [String(line[k])])),
        )
        .join(" ");
      const haystack = words(
        [kind, description, lineText, ...relatedNames].join(" "),
      );
      if (!tokens.every((token) => haystack.includes(token))) continue;
      const score = [row.code, row.number, row.externalRef, row.name].some(
        (x) => words(x) === q,
      )
        ? 0
        : [row.code, row.number, row.name].some((x) => words(x).startsWith(q))
          ? 1
          : 2;
      results.push({
        kind,
        id: row.id,
        description,
        status: row.status || "",
        reference: row.number || row.code || row.externalRef || String(row.id),
        related: relatedNames.join(" · "),
        date: row.date || "",
        record: row,
        _score: score,
      });
    }
  }
  results.sort(
    (a, b) =>
      a._score - b._score || a.kind.localeCompare(b.kind) || b.id - a.id,
  );
  return {
    rows: results.slice(offset, offset + 100).map(({ _score, ...r }) => r),
    total: results.length,
    hasMore: offset + 100 < results.length,
  };
}
