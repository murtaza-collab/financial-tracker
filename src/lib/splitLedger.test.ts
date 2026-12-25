import { openSplits, LedgerItem, LedgerSettlement } from './splitLedger';

const isZero = (v: number) => Math.round(v) === 0;
const item = (side: 'owed' | 'youOwe', label: string, amount: number, date: string, created_at?: string): LedgerItem =>
  ({ side, label, text: label, amount, date, created_at });
const pay = (amount: number, date: string, created_at?: string, side: 'owed' | 'youOwe' = 'owed'): LedgerSettlement =>
  ({ side, amount, date, created_at });
const show = (rows: { label: string; left: number }[]) => rows.map(r => [r.label, Math.round(r.left)]);

describe('openSplits', () => {
  it('closes both sides when the net was paid', () => {
    const r = openSplits([
      item('owed', 'meals', 20043.7, '2026-10-20'), item('youOwe', 'transport', 3900, '2026-10-21'),
    ], [pay(16144, '2026-10-30')], isZero);
    expect(r).toMatchObject({ owed: [], youOwe: [], paid: { owed: 0, youOwe: 0 }, offset: 0 });
  });
  it('closes the old items when an entry saved just before the settlement was not in the payment', () => {
    const r = openSplits([
      item('owed', 'meals', 20043.74, '2026-10-01', '2026-10-30T11:50:00Z'),
      item('youOwe', 'old transport', 3900, '2026-10-01', '2026-10-13T14:17:00Z'),
      item('youOwe', 'new transport', 1343, '2026-10-13', '2026-10-30T12:14:00Z'),
      item('owed', 'transport share', 447.67, '2026-10-13', '2026-10-30T12:14:00Z'),
      item('owed', 'lunches', 6410.86, '2026-12-10', '2026-12-11T10:00:00Z'),
      item('owed', 'railways', 55715, '2026-12-22', '2026-12-24T07:31:00Z'),
      item('owed', 'al adeeb', 1062.5, '2026-12-24', '2026-12-24T14:38:00Z'),
    ], [pay(16144, '2026-10-30', '2026-10-30T12:14:30Z'), pay(20000, '2026-12-24', '2026-12-24T07:32:00Z')], isZero);
    expect(show(r.owed)).toEqual([['railways', 41230], ['al adeeb', 1063]]);
    expect(r.youOwe).toEqual([]);
    expect(r.paid.owed).toBe(36144);
    expect(Math.round(r.offset)).toBe(5243);
  });
  it('lists both sides in full until something is settled', () => {
    const r = openSplits([item('owed', 'a', 1000, '2026-10-01'), item('youOwe', 'b', 300, '2026-10-02')], [], isZero);
    expect([show(r.owed), show(r.youOwe)]).toEqual([[['a', 1000]], [['b', 300]]]);
  });
  it('keeps a backdated entry that was saved after the settlement', () => {
    const r = openSplits([
      item('owed', 'late', 500, '2026-10-01', '2026-11-05T10:00:00Z'),
      item('owed', 'a', 1000, '2026-10-02', '2026-10-02T10:00:00Z'),
    ], [pay(1000, '2026-10-30', '2026-10-30T10:00:00Z')], isZero);
    expect(show(r.owed)).toEqual([['late', 500]]);
  });
  it('uses an overpayment on later items', () => {
    const r = openSplits([item('owed', 'a', 1000, '2026-10-01'), item('owed', 'b', 700, '2026-10-05')],
      [pay(1200, '2026-10-02')], isZero);
    expect(show(r.owed)).toEqual([['b', 500]]);
  });
  it('works the same when you pay them', () => {
    const r = openSplits([item('owed', 'a', 200, '2026-10-01'), item('youOwe', 'b', 1000, '2026-10-01')],
      [pay(800, '2026-10-02', undefined, 'youOwe')], isZero);
    expect([r.owed, r.youOwe]).toEqual([[], []]);
  });
});
