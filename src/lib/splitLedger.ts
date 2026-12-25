type Side = 'owed' | 'youOwe';

// One line of a person's splits ledger, in a single currency
export interface LedgerItem { side: Side; label: string; text: string; amount: number; date: string; created_at?: string | null; }
export interface LedgerSettlement { side: Side; amount: number; date: string; created_at?: string | null; }
export interface OpenItem extends LedgerItem { left: number; }

/**
 * What is still open on each side. `owed`: they owe you; `youOwe`: you owe them.
 *
 * Entries are replayed in the order they were saved. A settlement pays off the
 * oldest items on its side, then whatever is open on both sides is cancelled
 * against each other: people pay the *net*, so without that the offset amount
 * would stay listed on both sides forever. The settlement does not have to
 * bring the balance to exactly zero.
 *
 * `paid` / `offset` count from the last time everything was settled.
 * Paid ahead of what is owed is kept as credit for later items.
 * `isZero` absorbs the fractions uneven shares leave.
 */
export const openSplits = (items: LedgerItem[], settlements: LedgerSettlement[], isZero: (v: number) => boolean) => {
  const open: Record<Side, OpenItem[]> = { owed: [], youOwe: [] };
  const credit: Record<Side, number> = { owed: 0, youOwe: 0 };
  let paid: Record<Side, number> = { owed: 0, youOwe: 0 };
  let offset = 0;

  const total = (side: Side) => open[side].reduce((s, i) => s + i.left, 0);
  // Oldest first; returns what could not be used
  const clear = (side: Side, amount: number) => {
    let rest = amount;
    open[side].forEach(i => {
      const used = Math.min(i.left, rest);
      i.left -= used;
      rest -= used;
    });
    open[side] = open[side].filter(i => !isZero(i.left));
    return isZero(rest) ? 0 : rest;
  };

  const day = (e: { date: string }) => e.date.slice(0, 10);
  const events = [
    ...items.map(item => ({ item, settlement: null, at: item })),
    ...settlements.map(settlement => ({ item: null, settlement, at: settlement })),
  ];
  const timed = events.every(e => e.at.created_at);
  // Same moment or no times: a settlement comes last
  events.sort((a, b) =>
    (timed
      ? new Date(a.at.created_at!).getTime() - new Date(b.at.created_at!).getTime()
      : day(a.at).localeCompare(day(b.at))) || Number(!!a.settlement) - Number(!!b.settlement));

  events.forEach(({ item, settlement }) => {
    if (item) {
      open[item.side].push({ ...item, left: item.amount });
      open[item.side].sort((a, b) => day(a).localeCompare(day(b)));
      if (credit[item.side] > 0) credit[item.side] = clear(item.side, credit[item.side]);
    } else if (settlement) {
      paid[settlement.side] += settlement.amount;
      credit[settlement.side] += clear(settlement.side, settlement.amount);
      const both = Math.min(total('owed'), total('youOwe'));
      if (both > 0) {
        clear('owed', both);
        clear('youOwe', both);
        offset += both;
      }
      if (!open.owed.length && !open.youOwe.length && !credit.owed && !credit.youOwe) {
        paid = { owed: 0, youOwe: 0 };
        offset = 0;
      }
    }
  });

  return { owed: open.owed, youOwe: open.youOwe, paid, credit, offset };
};
