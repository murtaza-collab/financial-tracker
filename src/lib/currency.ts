// Multi-currency support.
//
// Every account has a currency, and every money row (transaction, loan, EMI,
// outing, settlement, bill, goal, recurring rule) carries the currency of the
// account it belongs to — the database stamps it on insert
// (scripts/add-multi-currency.sql). Amounts are always in that row's currency.
//
// Totals are never converted: amounts in different currencies are kept apart
// and shown one line per currency (Rs. 300,000 · $ 500).

export interface CurrencyInfo { code: string; symbol: string; name: string; decimals: number; }

export const DEFAULT_CURRENCY = 'PKR';

export const CURRENCIES: CurrencyInfo[] = [
  { code: 'PKR', symbol: 'Rs.', name: 'Pakistani Rupee', decimals: 0 },
  { code: 'USD', symbol: '$', name: 'US Dollar', decimals: 2 },
  { code: 'AED', symbol: 'AED', name: 'UAE Dirham', decimals: 2 },
  { code: 'SAR', symbol: 'SAR', name: 'Saudi Riyal', decimals: 2 },
  { code: 'GBP', symbol: '£', name: 'British Pound', decimals: 2 },
  { code: 'EUR', symbol: '€', name: 'Euro', decimals: 2 },
  { code: 'CAD', symbol: 'C$', name: 'Canadian Dollar', decimals: 2 },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar', decimals: 2 },
  { code: 'QAR', symbol: 'QAR', name: 'Qatari Riyal', decimals: 2 },
  { code: 'OMR', symbol: 'OMR', name: 'Omani Rial', decimals: 3 },
  { code: 'KWD', symbol: 'KWD', name: 'Kuwaiti Dinar', decimals: 3 },
  { code: 'BHD', symbol: 'BHD', name: 'Bahraini Dinar', decimals: 3 },
  { code: 'TRY', symbol: '₺', name: 'Turkish Lira', decimals: 2 },
  { code: 'MYR', symbol: 'RM', name: 'Malaysian Ringgit', decimals: 2 },
  { code: 'THB', symbol: '฿', name: 'Thai Baht', decimals: 2 },
  { code: 'CNY', symbol: '¥', name: 'Chinese Yuan', decimals: 2 },
];

/** Kept for older imports: the default currency's details. */
export const CURRENCY = { symbol: 'Rs.', code: DEFAULT_CURRENCY, locale: 'en-PK' };

export const currencyInfo = (code?: string | null): CurrencyInfo => {
  const c = (code || DEFAULT_CURRENCY).toUpperCase();
  return CURRENCIES.find(x => x.code === c) || { code: c, symbol: c, name: c, decimals: 2 };
};

/**
 * A currency code the app supports, else the default. Profiles created before
 * multi-currency were seeded with 'INR', which is not offered — treat any
 * unsupported code as PKR so it can't leak into new accounts or Splits.
 */
export const supportedCurrency = (code?: string | null): string => {
  const c = (code || '').toUpperCase();
  return CURRENCIES.some(x => x.code === c) ? c : DEFAULT_CURRENCY;
};

/** Currency of any row that may carry one; rows saved before multi-currency are PKR. */
export const curOf = (row?: { currency?: string | null } | null): string =>
  (row?.currency || DEFAULT_CURRENCY).toUpperCase();

export const currencySymbol = (code?: string | null) => currencyInfo(code).symbol;

export const formatCurrency = (amount: number, currency?: string | null): string => {
  const info = currencyInfo(currency);
  const n = Number(amount) || 0;
  return `${info.symbol} ${n.toLocaleString('en-PK', {
    minimumFractionDigits: 0,
    maximumFractionDigits: info.decimals,
  })}`;
};

// ---- Per-currency totals -------------------------------------------------

/** { PKR: 300000, USD: 500 } */
export type Totals = Record<string, number>;

export const addTo = (totals: Totals, currency: string | null | undefined, amount: number): Totals => {
  const c = (currency || DEFAULT_CURRENCY).toUpperCase();
  totals[c] = (totals[c] || 0) + (Number(amount) || 0);
  return totals;
};

export const sumByCurrency = <T,>(
  items: T[],
  amount: (item: T) => number,
  currency: (item: T) => string | null | undefined = (item: any) => item?.currency,
): Totals => items.reduce<Totals>((t, item) => addTo(t, currency(item), amount(item)), {});

/** Combine totals: a + b (or a − b with sign = -1). */
export const mergeTotals = (a: Totals, b: Totals, sign = 1): Totals => {
  const out: Totals = { ...a };
  Object.entries(b).forEach(([c, v]) => { out[c] = (out[c] || 0) + sign * v; });
  return out;
};

const ORDER = CURRENCIES.map(c => c.code);
const byOrder = (a: string, b: string) => {
  const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
  return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
};

/**
 * Sorted [currency, amount] pairs, PKR first. Zero lines are dropped, but an
 * all-zero total still gives one line so a card never shows nothing.
 */
export const totalsEntries = (totals: Totals, fallback = DEFAULT_CURRENCY): [string, number][] => {
  const entries = Object.entries(totals)
    .filter(([, v]) => Math.abs(v) > 0.000001)
    .sort(([a], [b]) => byOrder(a, b));
  return entries.length ? entries : [[fallback, 0]];
};

/** "Rs. 300,000 + $ 500" */
export const formatTotals = (totals: Totals, separator = ' + '): string =>
  totalsEntries(totals).map(([c, v]) => formatCurrency(v, c)).join(separator);

export const totalsIsZero = (totals: Totals) =>
  Object.values(totals).every(v => Math.abs(v) < 0.000001);

/** Currencies that appear across a list of rows (accounts etc.), PKR first. */
export const currenciesIn = (rows: { currency?: string | null }[]): string[] =>
  Array.from(new Set(rows.map(curOf))).sort(byOrder);
