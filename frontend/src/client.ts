import { exportExcel, exportPdf } from "./exporters";
export type Row = Record<string, any>;
export const money = (n: any, currency = "LKR") =>
  new Intl.NumberFormat("en-LK", { style: "currency", currency }).format(
    Number(n || 0) / 100,
  );
export const label = (s: string) =>
  s
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (x) => x.toUpperCase())
    .replace(/Minor$/, "")
    .replace(/ Ids?$/, "")
    .replace(/ Basis Points$/, " %")
    .replace(/^Is (Active)$/, "$1")
    .replace(/^Tags$/, "Lots and serials")
    .replace(/\b(Gl|Cogs|Fx|Vat|Uom|Pos)\b/g, (x) => x.toUpperCase())
    .trim();
export const day = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export function id() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
const pending = new Map<string, string>();
export async function api(
  path: string,
  body?: any,
  method = body ? "POST" : "GET",
) {
  const signature = JSON.stringify([method, path, body]);
  if (body && !pending.has(signature)) pending.set(signature, id());
  const result = await fetch("/api/v1" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization:
        "Bearer " + (localStorage.getItem("kruxus_mern_token") || ""),
      ...(body ? { "Idempotency-Key": pending.get(signature)! } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await result.json();
  if (!result.ok) {
    if (result.status === 401 && !path.startsWith("/auth/login")) {
      localStorage.removeItem("kruxus_mern_token");
      window.dispatchEvent(new Event("kruxus-logout"));
    }
    throw new Error(data.error?.message || "Request failed");
  }
  pending.delete(signature);
  return data;
}
export function minor(v: any, signed = false) {
  const original = String(v || "0");
  const negative = original.startsWith("-");
  if (negative && !signed)
    throw new Error("Negative money is not allowed here");
  const value = negative ? original.slice(1) : original;
  if (!/^\d+(\.\d{1,2})?$/.test(value))
    throw new Error(
      "Money values must be positive with at most two decimal places.",
    );
  const [a, b = ""] = value.split(".");
  const n = Number(a) * 100 + Number(b.padEnd(2, "0"));
  if (!Number.isSafeInteger(n)) throw new Error("Amount too large");
  return negative ? -n : n;
}
export async function excel(
  rows: Row[],
  keys: string[],
  title: string,
  company: string,
) {
  await exportExcel(
    [
      {
        name: "Records",
        title,
        columns: keys.map((key) => ({
          key,
          label: label(key),
          format: key.endsWith("Minor")
            ? "money"
            : typeof rows[0]?.[key] === "number"
              ? "number"
              : undefined,
        })),
        rows,
      },
    ],
    { companyName: company },
    "KRUXUS-" + title.replace(/[^a-z0-9]/gi, "-"),
  );
}

export async function pdf(
  rows: Row[],
  keys: string[],
  title: string,
  company: string,
) {
  await exportPdf(
    [
      {
        name: "Records",
        title,
        columns: keys.map((key) => ({
          key,
          label: label(key),
          format: key.endsWith("Minor")
            ? "money"
            : typeof rows[0]?.[key] === "number"
              ? "number"
              : undefined,
        })),
        rows,
      },
    ],
    { companyName: company },
    "KRUXUS-" + title.replace(/[^a-z0-9]/gi, "-"),
  );
}
