// One event in a person's splits ledger, in a single currency.
// delta > 0: they owe you more; delta < 0: they owe you less.
export interface LedgerEntry {
  delta: number;
  date: string;
  created_at?: string | null;
  isSettlement: boolean;
}

/**
 * Entries that came after the last settlement that brought the balance to zero.
 * Such a settlement pays the *net*, so everything before it — on both sides —
 * is closed. If no settlement ever did that, every entry is returned.
 *
 * Order is the order entries were saved, since that is what the balance was
 * when it was settled; if that finds nothing (or times are missing), by date
 * with a settlement last on its day. `isZero` decides what counts as settled,
 * because uneven shares leave fractions.
 */
export const sinceLastSettled = <T extends LedgerEntry>(
  entries: T[], opening: number, isZero: (v: number) => boolean,
): T[] => {
  const after = (ordered: T[]): T[] | null => {
    let balance = opening;
    let cut = -1;
    ordered.forEach((e, i) => {
      balance += e.delta;
      if (e.isSettlement && isZero(balance)) cut = i;
    });
    return cut < 0 ? null : ordered.slice(cut + 1);
  };

  const day = (e: T) => e.date.slice(0, 10);
  const bySaved = entries.every(e => e.created_at)
    ? after([...entries].sort((a, b) => new Date(a.created_at!).getTime() - new Date(b.created_at!).getTime()))
    : null;
  return bySaved
    ?? after([...entries].sort((a, b) => day(a).localeCompare(day(b)) || Number(a.isSettlement) - Number(b.isSettlement)))
    ?? entries;
};
