import { Decimal } from 'decimal.js';

/**
 * Money.
 *
 * Every monetary value in this system is a `Decimal` with two places, stored in Postgres
 * as `numeric(12,2)`. Never a float: binary floating point cannot represent 0.10, so a
 * float invoice total drifts and will not reconcile with the accounting system.
 *
 * Rounding is half-up at two places, which is what UK VAT practice and every accounts
 * package expects, and is applied once per line — not to a running total.
 */

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export type Money = Decimal;

export const ZERO: Money = new Decimal(0);

export function money(value: Decimal.Value): Money {
  return new Decimal(value);
}

/** Round to two places, half-up. Apply at the point a figure becomes a stored amount. */
export function round2(value: Decimal.Value): Money {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function sum(values: readonly Decimal.Value[]): Money {
  return values.reduce<Money>((total, v) => total.plus(v), ZERO);
}

export interface LineTotals {
  net: Money;
  vat: Money;
  gross: Money;
}

/**
 * Totals for one line. Net is rounded before VAT is taken, so the stored net, VAT and
 * gross are mutually consistent — `net + vat === gross` exactly, which is the property
 * an accounts package will check.
 */
export function lineTotals(
  quantity: Decimal.Value,
  unitPrice: Decimal.Value,
  vatRatePercent: Decimal.Value,
): LineTotals {
  const net = round2(new Decimal(quantity).times(unitPrice));
  const vat = round2(net.times(new Decimal(vatRatePercent).dividedBy(100)));
  return { net, vat, gross: net.plus(vat) };
}

/** Totals for a document. Sums already-rounded line amounts; it does not re-round them. */
export function documentTotals(lines: readonly LineTotals[]): LineTotals {
  const net = sum(lines.map((l) => l.net));
  const vat = sum(lines.map((l) => l.vat));
  return { net, vat, gross: net.plus(vat) };
}

/**
 * Labour charge for a duration at an hourly rate, honouring a minimum chargeable period.
 * Callouts are billed at the minimum even where the work took ten minutes.
 */
export function labourAmount(
  minutes: number,
  ratePerHour: Decimal.Value,
  minimumMinutes = 0,
): Money {
  const chargeable = Math.max(minutes, minimumMinutes);
  return round2(new Decimal(chargeable).dividedBy(60).times(ratePerHour));
}

export interface Margin {
  cost: Money;
  revenue: Money;
  profit: Money;
  /** Percentage of revenue, to two places. Null where there is no revenue to divide by. */
  marginPercent: Money | null;
}

export function margin(cost: Decimal.Value, revenue: Decimal.Value): Margin {
  const c = round2(cost);
  const r = round2(revenue);
  const profit = r.minus(c);
  return {
    cost: c,
    revenue: r,
    profit,
    marginPercent: r.isZero() ? null : round2(profit.dividedBy(r).times(100)),
  };
}

/** Format for display. Not for storage or comparison. */
export function formatMoney(value: Decimal.Value, currency = 'GBP', locale = 'en-GB'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(
    round2(value).toNumber(),
  );
}
