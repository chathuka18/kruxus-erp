import { createHash } from "node:crypto";
import { fail } from "./db.js";
// The business day and hour in the company's time zone, not the server's (Vercel runs in UTC).
export const TIME_ZONE = process.env.KRUXUS_TIME_ZONE || "Asia/Colombo";
export const localDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
// milliseconds to add to UTC to read the local clock
export const zoneOffset = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(d).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(d.getTime() / 1000) * 1000;
};
export const num = (v, name = "Amount", min = 0) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min || Math.abs(n) > 9000000000000)
    fail(`${name} must be an integer in minor units within range`);
  return n;
};
export const positive = (v, name = "ID") => num(v, name, 1);
export const text = (v, name, max = 200) => {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    fail(`${name} is required (maximum ${max} characters)`);
  return v.trim();
};
export function date(v) {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString().slice(0, 10) !== v
  )
    fail("A valid YYYY-MM-DD date is required");
  return v;
}
export function scaled(v, places = 4) {
  const s = String(v);
  if (!/^-?\d+(\.\d+)?$/.test(s)) fail("Invalid decimal value");
  const [a, b = ""] = s.split(".");
  if (b.length > places) fail(`Use at most ${places} decimal places`);
  const sign = a.startsWith("-") ? -1 : 1;
  const n =
    sign *
    (Number(a.replace("-", "")) * 10 ** places + Number(b.padEnd(places, "0")));
  if (!Number.isSafeInteger(n) || Math.abs(n) > 9000000000000)
    fail("Decimal exceeds supported range");
  return n;
}
export const round = (a, b) => {
  const x = BigInt(a),
    y = BigInt(b);
  if (y <= 0n) fail("Invalid divisor");
  const sign = x < 0n ? -1n : 1n;
  return Number(sign * ((sign * x + y / 2n) / y));
};
export const amount = (price, quantity4) =>
  num(round(BigInt(price) * BigInt(quantity4), 10000), "Line total");
export const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
export const today = () => localDay();
export function version(record, body) {
  if (Number(body.version) !== record.version)
    fail("This record changed. Reload before saving.", 409);
}
