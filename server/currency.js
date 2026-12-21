import { fail } from "./db.js";
import { num, scaled, date, round, text } from "./values.js";
export async function rate(s, currency, when) {
  const c = await s.db
    .collection("companies")
    .findOne({ id: s.companyId }, { session: s.session });
  if (!currency || currency === c.baseCurrency)
    return { currencyCode: c.baseCurrency, rate8: 100000000 };
  if (!/^[A-Z]{3}$/.test(currency))
    fail("Currency must be a three-letter code");
  const rows = (await s.all("exchangeRates", { currencyCode: currency }))
    .filter((r) => r.date <= when)
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!rows.length) fail("Configure a dated exchange rate for " + currency);
  return { currencyCode: currency, rate8: rows[0].rate8 };
}
export const convert = (minor, rate8) =>
  num(round(BigInt(minor) * BigInt(rate8), 100000000), "Base amount");
export async function saveRate(s, b) {
  const currencyCode = text(b.currencyCode, "Currency", 3);
  if (!/^[A-Z]{3}$/.test(currencyCode))
    fail("Use an uppercase three-letter currency");
  date(b.date);
  const rate8 = scaled(b.rate, 8);
  if (rate8 <= 0) fail("Exchange rate must be positive");
  if ((await s.all("exchangeRates", { currencyCode, date: b.date })).length)
    fail(
      "A dated rate already exists; add a new date instead of rewriting history",
    );
  return s.add("exchangeRates", {
    currencyCode,
    date: b.date,
    rate8,
    rate: rate8 / 100000000,
  });
}
