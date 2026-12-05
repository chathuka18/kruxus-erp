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
export const workspaces: Workspace[] = [
  {
    id: "receivables",
    name: "Receivables",
    icon: "plus",
    description: "Customers, invoices and collections",
    sections: {
      Transactions: [
        "ar-documents",
        "ar-payments",
        "ar-cash-sale",
        "ar-credit-memos",
        "ar-debit-memos",
        "ar-credits",
        "ar-advances",
        "ar-foreign-payments",
      ],
      Profiles: ["customers", "activities"],
      Reports: ["ar-reports"],
    },
  },
  {
    id: "payables",
    name: "Payables",
    icon: "minus",
    description: "Supplier bills, payments and balances",
    sections: {
      Transactions: [
        "ap-documents",
        "ap-payments",
        "paymentPlans",
        "ap-credit-memos",
        "ap-debit-memos",
        "ap-credits",
        "ap-advances",
        "ap-foreign-payments",
      ],
      Profiles: ["suppliers", "supplierPrices"],
      Reports: ["ap-reports"],
    },
  },
  {
    id: "sales",
    name: "Sales",
    icon: "tag",
    description: "Orders, deliveries and customer relationships",
    sections: {
      Transactions: ["orders", "fulfillments", "ar-documents", "ar-payments"],
      Profiles: ["customers", "activities"],
      Reports: ["sales-reports"],
    },
  },
  {
    id: "purchasing",
    name: "Purchasing",
    icon: "cart",
    description: "Requisitions, quotations and goods receipts",
    sections: {
      Transactions: [
        "requisitions",
        "rfqs",
        "supplierQuotes",
        "procurementAwards",
        "orders",
        "fulfillments",
      ],
      Profiles: ["suppliers", "supplierPrices"],
      Reports: ["purchasing-reports"],
    },
  },
  {
    id: "inventory",
    name: "Inventory",
    icon: "box",
    description: "Items, warehouses and stock controls",
    sections: {
      Transactions: [
        "adjustment",
        "transfer",
        "stockCounts",
        "value-adjustment",
      ],
      Profiles: ["items", "warehouses", "units"],
      Inquiries: ["stocks", "stockMoves", "stockTags"],
      Reports: ["inventory-reports"],
    },
  },
  {
    id: "finance",
    name: "Finance",
    icon: "chart",
    description: "Ledger, assets, tax and period controls",
    sections: {
      Transactions: ["journal", "recurring", "deferrals", "revaluations"],
      Profiles: [
        "accounts",
        "subaccounts",
        "periods",
        "assets",
        "assetCategories",
        "budgets",
        "exchangeRates",
      ],
      Inquiries: ["journals", "yearCloses"],
      Reports: ["finance-reports"],
    },
  },
  {
    id: "banking",
    name: "Banking",
    icon: "bank",
    description: "Cash movements, statements and reconciliation",
    sections: {
      Transactions: [
        "bank-recon",
        "bank",
        "bank-import",
        "bank-auto-match",
        "bankReconciliations",
        "cheques",
      ],
      Profiles: ["bankAccounts"],
      Inquiries: ["bankLines"],
      Reports: ["banking-reports"],
    },
  },
  {
    id: "tax",
    name: "Tax",
    icon: "percent",
    description: "Tax configuration and withholding records",
    sections: {
      Profiles: ["taxRates"],
      Inquiries: ["taxWithholdings"],
      Reports: ["tax-reports"],
    },
  },
  {
    id: "pos",
    name: "Point of sale",
    icon: "grid",
    description: "Registers, sales and returns",
    sections: {
      Transactions: ["pos", "posSessions", "posSales", "posReturns"],
      Profiles: ["items", "customers"],
      Reports: ["pos-reports"],
    },
  },
  {
    id: "repairs",
    name: "Service & repairs",
    icon: "tool",
    description: "Service jobs, parts and warranty",
    sections: {
      Transactions: ["repairs", "repairReservations", "warrantyClaims"],
      Reports: ["reports", "report-catalog"],
    },
  },
  {
    id: "reports",
    name: "Reports & inquiries",
    icon: "file",
    description: "Operational and financial reporting",
    sections: {
      Reports: ["reports", "report-catalog"],
      Inquiries: ["journals", "stocks", "stockMoves"],
    },
  },
  {
    id: "admin",
    name: "Administration",
    icon: "settings",
    description: "Company, users, approvals and data",
    sections: {
      Profiles: [
        "companies",
        "branches",
        "costCenters",
        "users",
        "approvalPolicies",
      ],
      Processes: ["approvals", "master-import"],
      Inquiries: ["audit", "imports"],
    },
  },
];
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
      if(["reports","report-catalog"].includes(view))return "reports";
      const current = workspaces.find((w) => w.id === previous);
      return current && Object.values(current.sections).flat().includes(view)
        ? previous
        : workspaces.find((w) =>
            Object.values(w.sections).flat().includes(view),
          )?.id || "";
    });
    if (!allowed(view)) return;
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
    visible = workspaces.filter((w) =>
      Object.values(w.sections)
        .flat()
        .some((id) => valid.has(id)),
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
        valid.has(id) &&
        `${title(id)} ${id}`.toLowerCase().includes(query.toLowerCase()),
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
              {title(id)}
            </a>
            <button
              type="button"
              aria-label={`${favorites.includes(id) ? "Unpin" : "Pin"} ${title(id)}`}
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
          Overview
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
          <button
            key={w.id}
            aria-expanded={open === w.id}
            className={activeWorkspace === w.id ? "workspace-current" : ""}
            onClick={() => show(w.id)}
          >
            <WorkspaceIcon type={w.icon} />
            {w.name}
          </button>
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
                        valid.has(id) &&
                        `${title(id)} ${id}`
                          .toLowerCase()
                          .includes(query.toLowerCase()),
                    )
                    .slice(0, 4)
                    .map((id) => (
                      <a href={"#" + id} key={id} onClick={() => setOpen(null)}>
                        <WorkspaceIcon type={selected.icon} />
                        <span>{title(id)}</span>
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
                !favorites.some((id) => valid.has(id)) && (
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
