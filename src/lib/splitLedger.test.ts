import { sinceLastSettled } from './splitLedger';

const isZero = (v: number) => Math.round(v) === 0;
const e = (id: string, delta: number, date: string, isSettlement = false, created_at?: string) =>
  ({ id, delta, date, isSettlement, created_at });
const ids = (rows: { id: string }[]) => rows.map(r => r.id);

describe('sinceLastSettled', () => {
  it('closes both sides when the net was paid', () => {
    // Owed 20,043.70 (3,300 of it opening), you owed 3,900, paid 16,144
    const left = sinceLastSettled([
      e('meals', 16743.7, '2026-10-20'),
      e('old transport', -3900, '2026-10-21'),
      e('settled', -16144, '2026-10-30', true),
      e('railways', 62573, '2026-11-20'),
      e('new transport', -1343, '2026-11-21'),
      e('part payment', -20000, '2026-12-01', true),
    ], 3300, isZero);
    expect(ids(left)).toEqual(['railways', 'new transport', 'part payment']);
    expect(left.reduce((s, r) => s + r.delta, 0)).toBe(41230);
  });
  it('keeps everything when only part was paid', () => {
    expect(ids(sinceLastSettled([e('a', 1000, '2026-10-01'), e('p', -400, '2026-10-02', true)], 0, isZero)))
      .toEqual(['a', 'p']);
  });
  it('leaves nothing when all is settled', () => {
    expect(sinceLastSettled([e('a', 1000, '2026-10-01'), e('p', -1000, '2026-10-01', true)], 0, isZero)).toEqual([]);
  });
  it('keeps a backdated entry that was saved after the settlement', () => {
    expect(ids(sinceLastSettled([
      e('late', 500, '2026-10-01', false, '2026-11-05T10:00:00Z'),
      e('a', 1000, '2026-10-02', false, '2026-10-02T10:00:00Z'),
      e('p', -1000, '2026-10-30', true, '2026-10-30T10:00:00Z'),
    ], 0, isZero))).toEqual(['late']);
  });
});
