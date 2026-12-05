import React, { useEffect, useRef, useState } from "react";
import { api, Row } from "./client";
export function PartyPicker({
  companyId,
  kind,
  value,
  initial,
  onChange,
  label,
}: {
  companyId: number;
  kind: string;
  value: any;
  initial: Row[];
  onChange: (id: string, row?: Row) => void;
  label: string;
}) {
  const [query, setQuery] = useState(""),
    [rows, setRows] = useState<Row[]>(initial.slice(0, 30)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const seq = useRef(0);
  useEffect(() => {
    let active = true;
    const current = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await api(
          `/masters/${kind}?companyId=${companyId}&q=${encodeURIComponent(query)}&limit=30`,
        );
        if (active && current === seq.current) {
          setRows(r.rows);
          setError("");
        }
      } catch (e: any) {
        if (active) setError(e.message);
      } finally {
        if (active) setBusy(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query, kind, companyId]);
  const selected = initial.find((r) => r.id === Number(value));
  const options =
    selected && !rows.some((r) => r.id === selected.id)
      ? [selected, ...rows]
      : rows;
  return (
    <span className="party-picker">
      <input
        type="search"
        aria-label={`Find ${label}`}
        placeholder={`Find by code, name, email or phone…`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <select
        aria-label={label}
        required
        value={value || ""}
        onChange={(e) =>
          onChange(
            e.target.value,
            options.find((r) => r.id === Number(e.target.value)),
          )
        }
      >
        <option value="">Choose…</option>
        {value && !options.some((r) => r.id === Number(value)) && (
          <option value={value}>Selected record #{value}</option>
        )}
        {options
          .filter((r) => r.isActive !== false)
          .map((r) => (
            <option key={r.id} value={r.id}>
              {r.code} — {r.name}
            </option>
          ))}
      </select>
      {busy && <small role="status">Finding records…</small>}
      {error && <small role="alert">{error}</small>}
    </span>
  );
}
