// Account mapping (2.3). KRUXUS never assumes an account code. Each posting
// role below (receivables control, output VAT, inventory, …) is mapped to an
// account of the company's own chart under General ledger › Account mapping.
// A company created from the standard template has its roles found by the
// template code; a clean company maps them after building its chart.
import { fail } from "./db.js";

// key = the template code used inside KRUXUS; label = what it is for; area = feature that needs it.
export const ACCOUNT_ROLES = [
  ["1100", "Receivables control (customers)", "Sales & receivables", true],
  ["2000", "Payables control (suppliers)", "Purchasing & payables", true],
  ["2300", "Customer advances / deposits", "Sales & receivables"],
  ["1500", "Supplier advances / prepayments", "Purchasing & payables"],
  ["4000", "Default sales revenue", "Sales & receivables", true],
  ["6000", "Default expense (bill lines without an account)", "Purchasing & payables", true],
  ["2100", "Output VAT (default for new tax codes)", "Tax"],
  ["1300", "Input VAT (default for new tax codes)", "Tax"],
  ["2110", "VAT payable (returns filed)", "Tax"],
  ["2350", "Withholding tax payable", "Tax"],
  ["2360", "SSCL payable", "Tax"],
  ["6720", "SSCL levy expense", "Tax"],
  ["1200", "Inventory (default for stock items)", "Inventory"],
  ["1210", "Inventory – raw material (optional, else inventory)", "Inventory"],
  ["1220", "Inventory – packing (optional, else inventory)", "Inventory"],
  ["1230", "Inventory – finished goods (optional, else inventory)", "Inventory"],
  ["5000", "Cost of sales (default for stock items)", "Inventory"],
  ["2200", "Goods received not invoiced (GRNI)", "Purchasing & payables"],
  ["6100", "Stock adjustments and count differences", "Inventory"],
  ["3000", "Owner's capital / equity (opening stock offset)", "General ledger"],
  ["3100", "Retained earnings (year-end close)", "General ledger", true],
  ["3900", "Opening balance clearing", "General ledger"],
  ["1450", "Work in progress (repairs)", "Service & production"],
  ["1240", "Work in progress (production orders)", "Service & production"],
  ["6300", "Production labour and overheads absorbed", "Service & production"],
  ["2400", "Labour accrual (repairs)", "Service & production"],
  ["4200", "Project revenue", "Projects"],
  ["1460", "Employee advances (projects)", "Projects"],
  ["5100", "Project cost (default)", "Projects"],
  ["6310", "Overhead absorbed (projects)", "Projects"],
  ["6320", "Labour payroll clearing (projects)", "Projects"],
];
const LABEL = new Map(ACCOUNT_ROLES.map(([k, l]) => [k, l]));
const FALLBACK = { 1210: "1200", 1220: "1200", 1230: "1200", 1250: "1200", 1240: "1450" };

// The account for a role, or null. Mapping first, then the template code.
export async function find(s, key) {
  const m = (await s.all("accountMappings", { key: String(key) }))[0];
  if (m?.accountId) {
    const a = await s.get("accounts", m.accountId);
    if (a && a.isActive !== false) return a;
  }
  const byCode = (await s.all("accounts", { code: String(key) }))[0];
  if (byCode && byCode.isActive !== false) return byCode;
  if (FALLBACK[key]) return find(s, FALLBACK[key]);
  return null;
}

export async function id(s, key) {
  const a = await find(s, key);
  if (!a) fail(`Map the account for "${LABEL.get(String(key)) || key}" under General ledger › Account mapping`);
  return a.id;
}

export async function list(s) {
  const [maps, accounts] = await Promise.all([s.all("accountMappings"), s.all("accounts")]);
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const out = [];
  for (const [key, label, area, core] of ACCOUNT_ROLES) {
    const m = maps.find((x) => x.key === key);
    const a = m?.accountId ? acc.get(m.accountId) : null;
    const byCode = !a ? accounts.find((x) => x.code === key && x.isActive !== false) : null;
    const use = a || byCode;
    out.push({ key, label, area, core: !!core, accountId: use?.id || null, accountCode: use?.code || "", accountName: use?.name || "", source: a ? "MAPPED" : byCode ? "TEMPLATE_CODE" : "MISSING", mappingId: m?.id || null });
  }
  return out;
}

export async function save(s, b) {
  const rows = Array.isArray(b.mappings) ? b.mappings : [b];
  const known = new Set(ACCOUNT_ROLES.map(([k]) => k));
  for (const r of rows) {
    const key = String(r.key || "");
    if (!known.has(key)) fail(`Unknown account role ${key}`);
    const existing = (await s.all("accountMappings", { key }))[0];
    if (!r.accountId) {
      if (existing) await s.set("accountMappings", existing.id, { accountId: null });
      continue;
    }
    const a = await s.get("accounts", Number(r.accountId));
    if (!a || a.isActive === false) fail(`Choose an active account for "${LABEL.get(key)}"`);
    if (existing) await s.set("accountMappings", existing.id, { accountId: a.id });
    else await s.add("accountMappings", { key, accountId: a.id });
  }
  await s.audit("ACCOUNT_MAPPING_SAVED", s.companyId, { keys: rows.map((r) => r.key) });
  return list(s);
}
