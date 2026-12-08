import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { modules, title } from "./config";
type Workspace = {
  id: string;
  name: string;
  icon: string;
  description: string;
  sections: Record<string, string[]>;
};
const R = (id: string) => "erp-reports?d=" + id;
export const workspaces: Workspace[] = [
  { id: "receivables", name: "Receivables (AR)", icon: "plus", description: "Customer invoices, cash sales, receipts, memos and prepayments",
    sections: { Transactions: ["ar-invoices", "ar-cash-sales", "ar-receipts", "ar-credits", "ar-prepayments", "ar-apply"], Profiles: ["customers", "priceLists", "activities"], Reports: [R("customerAgeing"), R("invoicedNotDispatched"), R("topCustomers"), "report-catalog"] } },
  { id: "payables", name: "Payables (AP)", icon: "minus", description: "Supplier bills, payments, debit memos and prepayments",
    sections: { Transactions: ["ap-bills", "bill-from-grn", "ap-payments", "ap-debits", "ap-prepayments", "ap-apply", "paymentPlans"], Profiles: ["suppliers", "supplierPrices"], Reports: [R("grni"), R("topSuppliers"), R("openPurchaseOrders"), "report-catalog"] } },
  { id: "sales", name: "Sales", icon: "tag", description: "Quotes, orders, invoices and dispatch",
    sections: { Transactions: ["sales-orders", "ar-invoices", "dispatches", "ar-cash-sales", "fulfillments"], Profiles: ["customers", "priceLists", "items"], Reports: [R("salesByItem"), R("salesByCategory"), R("salesByRep"), R("grossMargin"), R("invoicedNotDispatched")] } },
  { id: "purchasing", name: "Purchasing", icon: "cart", description: "Requisition → PO → GRN → bill",
    sections: { Transactions: ["requisitions", "purchase-orders", "grn", "bill-from-grn", "rfqs", "supplierQuotes", "procurementAwards"], Profiles: ["suppliers", "supplierPrices", "items"], Reports: [R("openPurchaseOrders"), R("grni"), R("rmPriceTrend"), R("topSuppliers")] } },
  { id: "inventory", name: "Inventory", icon: "box", description: "Items, stores, counts and stock controls",
    sections: { Transactions: ["adjustment", "transfer", "stockCounts", "dispatches", "value-adjustment"], Profiles: ["items", "warehouses", "unitsOfMeasure"], Inquiries: ["stock-dashboard", "stocks", "stockMoves", "stockTags"], Reports: [R("stockByStore"), R("inventoryValuation"), R("fgAgeing"), R("stockLedger"), R("highValueControl")] } },
  { id: "production", name: "Manufacturing", icon: "tool", description: "",
    sections: { Transactions: ["productionBatches"], Profiles: ["boms", "items", "warehouses"], Reports: [R("batchReport"), R("wastageSummary"), R("fgAgeing")] } },
  { id: "finance", name: "Finance", icon: "chart", description: "General ledger, statements, assets and period close",
    sections: { Transactions: ["journal", "month-end", "recurring", "deferrals", "revaluations", "yearCloses"], Profiles: ["accounts", "periods", "currencies", "exchangeRates", "budgets", "assets", "assetCategories"], Inquiries: ["journals"], Reports: ["statements?k=profit-loss", "statements?k=balance-sheet", "statements?k=trial-balance", "report-catalog"] } },
  { id: "banking", name: "Banking", icon: "bank", description: "Cash movements, statements and reconciliation",
    sections: { Transactions: ["bank-rec", "bank", "cheques"], Profiles: ["bankAccounts"], Inquiries: ["bank-recon", "bankLines"], Reports: ["report-catalog"] } },
  { id: "tax", name: "Tax", icon: "percent", description: "Tax configuration and withholding records",
    sections: { Profiles: ["taxRates", "sequences"], Inquiries: ["taxWithholdings"], Reports: [R("vatSummary"), R("vatOutput"), R("vatInput"), "report-catalog"] } },
  { id: "pos", name: "Point of sale", icon: "grid", description: "Registers, sales and returns",
    sections: { Transactions: ["pos", "posSessions", "posSales", "posReturns"], Profiles: ["items", "customers"] } },
  { id: "repairs", name: "Service & repairs", icon: "tool", description: "Service jobs, parts and warranty",
    sections: { Transactions: ["repairs", "repairReservations", "warrantyClaims"] } },
  { id: "projects", name: "Projects", icon: "star", description: "Jobs, budgets, IOUs, job costing and profitability",
    sections: { Dashboards: ["project-dashboard"], Transactions: ["jobs", "jobBudgets", "ious", "timesheets", "jobIssues", "jobAllocations"], Profiles: ["resources", "jobCostCategories", "customers"], Reports: ["project-reports?r=jobProfitability", "project-reports?r=budgetVsActual", "project-reports?r=iouOutstanding", "project-reports?r=jobCostingLedger", "project-reports"] } },
  { id: "reports", name: "Reports & dashboards", icon: "file", description: "Dashboards, statements and business reports",
    sections: { Dashboards: ["dashboard", "stock-dashboard"], Statements: ["statements?k=profit-loss", "statements?k=balance-sheet", "statements?k=trial-balance"], Reports: ["erp-reports", "report-catalog", "reports"] } },
  { id: "admin", name: "Administration", icon: "settings", description: "Company, controls, users and data",
    sections: { Profiles: ["companies", "control-settings", "access-guide", "sequences", "branches", "costCenters", "users", "approvalPolicies"], Processes: ["approvals", "master-import"], Inquiries: ["audit", "imports"] } },
];
const REPORT_TITLES: Record<string, string> = { customerAgeing: "Customer ageing", invoicedNotDispatched: "Invoiced not dispatched", topCustomers: "Top customers", grni: "Received not billed (GRNI)", topSuppliers: "Top suppliers", openPurchaseOrders: "Open purchase orders", salesByItem: "Sales by item", salesByCategory: "Sales by category", salesByRep: "Sales by rep", grossMargin: "Gross margin by SKU & customer", rmPriceTrend: "RM price trend", stockByStore: "Stock balance by store", inventoryValuation: "Inventory valuation vs GL", fgAgeing: "FG inventory ageing", stockLedger: "Stock movement ledger", highValueControl: "High-value variance & audit log", batchReport: "Production order report", wastageSummary: "Scrap & yield summary", vatSummary: "VAT return summary", vatOutput: "VAT output schedule", vatInput: "VAT input schedule" };
export const linkTitle = (id: string) => {
  const [base, q = ""] = id.split("?");
  const p = new URLSearchParams(q);
  if (base === "erp-reports" && p.get("d")) return REPORT_TITLES[p.get("d")!] || p.get("d")!;
  if (base === "project-reports" && p.get("r")) return ({ jobProfitability: "Job profitability", budgetVsActual: "Budget vs actual", iouOutstanding: "IOU outstanding", jobCostingLedger: "Job costing ledger" } as Record<string, string>)[p.get("r")!] || "Project report";
  if (base === "statements" && p.get("k")) return ({ "profit-loss": "Profit & loss", "balance-sheet": "Balance sheet", "trial-balance": "Trial balance" } as Record<string, string>)[p.get("k")!] || "Statements";
  if (id === "ar-statement-report") return "Customer statements";
  return title(base);
};
const baseId = (id: string) => (id === "ar-statement-report" ? "report-catalog" : id.split("?")[0]);
export const screenLinks = () =>
  modules
    .flatMap((g) => g.items)
    .filter(([id], i, a) => a.findIndex((x) => x[0] === id) === i);
export function WorkspaceIcon({ type }: { type: string }) {
  const paths: Record<string, string> = {
    plus: "M12 8v8M8 12h8M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
    minus: "M8 12h8M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
    tag: "m3 3 9 0 9 9-9 9-9-9V3M7 7h.01",
    cart: "M3 3h2l3 13h11l2-9H6M9 20h.01M18 20h.01",
    box: "m3 7 9-4 9 4v10l-9 4-9-4V7m0 0 9 5 9-5M12 12v9",
    chart: "M4 3v18h17M8 16v-5M13 16V7M18 16V4",
    bank: "m3 8 9-5 9 5H3M5 10v8m7-8v8m7-8v8M3 21h18",
    percent: "m5 19 14-14M6 5h2v2H6V5m10 12h2v2h-2v-2",
    grid: "M3 3h7v7H3V3m11 0h7v7h-7V3M3 14h7v7H3v-7m11 0h7v7h-7v-7",
    file: "M5 3h10l4 4v14H5V3m4 8h6m-6 4h6",
    tool: "m3 21 10-10M14 3a6 6 0 0 0 7 7l-4-4 1-3",
    settings: "M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6",
    star: "m12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1 3-6",
    clock: "M12 7v5l4 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[type] || paths.grid} />
    </svg>
  );
}
export function WorkspaceNav({
  view,
  allowed,
  scope,
}: {
  view: string;
  allowed: (id: string) => boolean;
  scope: string;
}) {
  const [activeWorkspace, setActiveWorkspace] = useState(""),
    [open, setOpen] = useState<string | null>(null),
    [query, setQuery] = useState(""),
    [favorites, setFavorites] = useState<string[]>([]),
    [recent, setRecent] = useState<string[]>([]);
  const trigger = useRef<HTMLElement | null>(null),
    dialog = useRef<HTMLDivElement>(null);
  const read = (key: string) => {
    try {
      return JSON.parse(localStorage.getItem(key) || "[]").filter(
        (x: any) => typeof x === "string",
      );
    } catch {
      return [];
    }
  };
  useEffect(() => {
    setFavorites(read(scope + ":favorites"));
    setRecent(read(scope + ":recent"));
    setActiveWorkspace("");
    setOpen(null);
  }, [scope]);
  useEffect(() => {
    setActiveWorkspace((previous) => {
      if (view.startsWith("ws-")) return view.slice(3);
      const current = workspaces.find((w) => w.id === previous);
      return current && Object.values(current.sections).flat().includes(view)
        ? previous
        : workspaces.find((w) =>
            Object.values(w.sections).flat().includes(view),
          )?.id || "";
    });
    if (!allowed(view) || view.startsWith("ws-")) return;
    const next = [
      view,
      ...read(scope + ":recent").filter((x: string) => x !== view),
    ].slice(0, 12);
    setRecent(next);
    localStorage.setItem(scope + ":recent", JSON.stringify(next));
    setOpen(null);
  }, [view, scope]);
  useEffect(() => {
    if (!open) return;
    trigger.current = document.activeElement as HTMLElement;
    const prior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => {
      document.body.style.overflow = prior;
      trigger.current?.focus();
    };
  }, [open]);
  const available = screenLinks().filter(([id]) => allowed(id)),
    valid = new Set(available.map(([id]) => id)),
    visible = workspaces.filter((w) => allowed("ws-" + w.id) &&
      Object.values(w.sections)
        .flat()
        .some((id) => valid.has(baseId(id))),
    ),
    selected = visible.find((w) => w.id === open);
  const show = (id: string) => {
    setQuery("");
    setOpen(id);
    if (workspaces.some((w) => w.id === id)) setActiveWorkspace(id);
  };
  const toggle = (id: string) => {
    const next = favorites.includes(id)
      ? favorites.filter((x) => x !== id)
      : [...favorites, id];
    setFavorites(next);
    localStorage.setItem(scope + ":favorites", JSON.stringify(next));
  };
  const section = (name: string, ids: string[]) => {
    const links = ids.filter(
      (id) =>
        valid.has(baseId(id)) &&
        `${linkTitle(id)} ${id}`.toLowerCase().includes(query.toLowerCase()),
    );
    return links.length ? (
      <section className="workspace-section" key={name}>
        <h3>{name}</h3>
        {links.map((id) => (
          <div className="workspace-link-row" key={id}>
            <a
              href={"#" + id}
              onClick={() => setOpen(null)}
              aria-current={view === id ? "page" : undefined}
            >
              {linkTitle(id)}
            </a>
            <button
              type="button"
              aria-label={`${favorites.includes(id) ? "Unpin" : "Pin"} ${linkTitle(id)}`}
              aria-pressed={favorites.includes(id)}
              onClick={() => toggle(id)}
            >
              {favorites.includes(id) ? "★" : "☆"}
            </button>
          </div>
        ))}
      </section>
    ) : null;
  };
  return (
    <>
      <nav aria-label="Workspaces" className="workspace-rail">
        <a href="#dashboard" className={view === "dashboard" ? "active" : ""}>
          <WorkspaceIcon type="grid" />
          Dashboard
        </a>
        <button onClick={() => show("favorites")}>
          <WorkspaceIcon type="star" />
          Favorites
        </button>
        <button onClick={() => show("recent")}>
          <WorkspaceIcon type="clock" />
          Recent screens
        </button>
        <div className="rail-divider" />
        {visible.map((w) => (
          <a
            key={w.id}
            href={"#ws-" + w.id}
            className={activeWorkspace === w.id ? "workspace-current" : ""}
            onClick={() => setOpen(null)}
          >
            <WorkspaceIcon type={w.icon} />
            {w.name}
          </a>
        ))}
        <div className="rail-divider" />
        <button onClick={() => show("all")}>
          <WorkspaceIcon type="grid" />
          All screens
        </button>
      </nav>
      {open &&
        createPortal(
          <div
            className="workspace-overlay"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setOpen(null);
            }}
          >
            <div
              className="workspace-panel"
              role="dialog"
              aria-modal="true"
              aria-label={
                selected?.name ||
                {
                  all: "All screens",
                  favorites: "Favorites",
                  recent: "Recent screens",
                }[open]
              }
              ref={dialog}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setOpen(null);
                  return;
                }
                if (e.key === "Tab") {
                  const els =
                    dialog.current?.querySelectorAll<HTMLElement>(
                      "button,a,input",
                    );
                  if (!els?.length) return;
                  const first = els[0],
                    last = els[els.length - 1];
                  if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last.focus();
                  } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                  }
                }
              }}
            >
              <div className="workspace-panel-heading">
                <div>
                  <p className="eyebrow">WORKSPACE</p>
                  <h2>
                    {selected?.name ||
                      {
                        all: "All screens",
                        favorites: "Favorites",
                        recent: "Recent screens",
                      }[open]}
                  </h2>
                  <p>
                    {selected?.description ||
                      "Your authorized screens, grouped for easy access."}
                  </p>
                </div>
                <button
                  className="btn secondary"
                  onClick={() => setOpen(null)}
                  aria-label="Close workspace"
                >
                  ✕
                </button>
              </div>
              <input
                className="workspace-find"
                type="search"
                placeholder="Find a screen in this workspace…"
                aria-label="Find workspace screen"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {selected && (
                <div className="workspace-tiles">
                  {Object.values(selected.sections)[0]
                    .filter(
                      (id) =>
                        valid.has(baseId(id)) &&
                        `${linkTitle(id)} ${id}`
                          .toLowerCase()
                          .includes(query.toLowerCase()),
                    )
                    .slice(0, 4)
                    .map((id) => (
                      <a href={"#" + id} key={id} onClick={() => setOpen(null)}>
                        <WorkspaceIcon type={selected.icon} />
                        <span>{linkTitle(id)}</span>
                        <span aria-hidden="true">›</span>
                      </a>
                    ))}
                </div>
              )}
              <div className="workspace-sections">
                {selected
                  ? Object.entries(selected.sections).map(([name, ids]) =>
                      section(name, ids),
                    )
                  : open === "favorites" || open === "recent"
                    ? section(
                        "Screens",
                        open === "favorites" ? favorites : recent,
                      )
                    : modules.map((g) =>
                        section(
                          g.group,
                          g.items.map(([id]) => id),
                        ),
                      )}
              </div>
              {open === "favorites" &&
                !favorites.some((id) => valid.has(baseId(id))) && (
                  <p className="workspace-empty">
                    Open a workspace and select the star next to a screen to pin
                    it here.
                  </p>
                )}
              {query &&
                !available.some(
                  ([id]) =>
                    (selected
                      ? Object.values(selected.sections).flat().includes(id)
                      : open === "favorites"
                        ? favorites.includes(id)
                        : open === "recent"
                          ? recent.includes(id)
                          : true) &&
                    `${title(id)} ${id}`
                      .toLowerCase()
                      .includes(query.toLowerCase()),
                ) && (
                  <p className="workspace-empty">
                    No matching screens in this workspace.
                  </p>
                )}
              <p className="workspace-note">
                Select a star to keep a screen in your Favorites.
              </p>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
