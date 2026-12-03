import React from 'react';
import { Totals, totalsEntries, formatCurrency } from '../../lib/currency';

// One line per currency: Rs. 300,000 / $ 500. Amounts in different currencies
// are never added together.
interface Props {
  totals: Totals;
  /** Classes for each line, e.g. 'text-success'. A function can colour by sign. */
  lineClassName?: string | ((amount: number, currency: string) => string);
  /** Show the first line big and the rest smaller (for stat cards). */
  primaryFirst?: boolean;
  /** Prefix such as '+' or '-'. */
  prefix?: string;
  /** Wrap lines inline ("Rs. 300 · $ 5") instead of stacking. */
  inline?: boolean;
  /** Show absolute values (sign is conveyed by prefix/colour). */
  abs?: boolean;
}

const CurrencyTotals: React.FC<Props> = ({ totals, lineClassName = '', primaryFirst = false, prefix = '', inline = false, abs = false }) => {
  const entries = totalsEntries(totals);
  const cls = (v: number, c: string) => (typeof lineClassName === 'function' ? lineClassName(v, c) : lineClassName);
  if (inline) {
    return (
      <>
        {entries.map(([c, v], i) => (
          <React.Fragment key={c}>
            {i > 0 && <span className="text-muted"> · </span>}
            <span className={cls(v, c)}>{prefix}{formatCurrency(abs ? Math.abs(v) : v, c)}</span>
          </React.Fragment>
        ))}
      </>
    );
  }
  return (
    <>
      {entries.map(([c, v], i) => (
        <span key={c} className={`d-block ${cls(v, c)} ${primaryFirst && i > 0 ? 'fs-14 mt-1' : ''}`}>
          {prefix}{formatCurrency(abs ? Math.abs(v) : v, c)}
        </span>
      ))}
    </>
  );
};

export default CurrencyTotals;
