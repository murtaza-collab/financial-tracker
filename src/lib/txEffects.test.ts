import { rebalance } from './txEffects';

const bank = { id: 'bank', type: 'bank_savings', balance: 10000 };
const cash = { id: 'cash', type: 'cash', balance: 2000 };
const card = { id: 'card', type: 'credit_card', balance: 5000 };
const usd = { id: 'usd', type: 'bank_savings', balance: 100 };

describe('rebalance', () => {
  it('changes an expense amount on the same account', () => {
    const before = { type: 'expense', amount: 1000, account_id: 'cash' };
    expect(rebalance([cash], before, { ...before, amount: 2700 })).toEqual([{ id: 'cash', balance: 300 }]);
  });
  it('moves an expense to another account', () => {
    const before = { type: 'expense', amount: 500, account_id: 'cash' };
    expect(rebalance([cash, bank], before, { ...before, account_id: 'bank' }))
      .toEqual([{ id: 'cash', balance: 2500 }, { id: 'bank', balance: 9500 }]);
  });
  it('treats a card as debt', () => {
    const before = { type: 'expense', amount: 500, account_id: 'card' };
    expect(rebalance([card], before, { ...before, amount: 800 })).toEqual([{ id: 'card', balance: 5300 }]);
  });
  it('flips expense to income', () => {
    const before = { type: 'expense', amount: 500, account_id: 'bank' };
    expect(rebalance([bank], before, { ...before, type: 'income' })).toEqual([{ id: 'bank', balance: 11000 }]);
  });
  it('re-does a cross-currency transfer', () => {
    const before = { type: 'transfer', amount: 28000, account_id: 'bank', to_account_id: 'usd', to_amount: 100 };
    expect(rebalance([bank, usd], before, { ...before, amount: 28500, to_amount: 101 }))
      .toEqual([{ id: 'bank', balance: 9500 }, { id: 'usd', balance: 101 }]);
  });
  it('leaves balances alone when only text changes', () => {
    const before = { type: 'expense', amount: 500, account_id: 'bank' };
    expect(rebalance([bank], before, { ...before })).toEqual([]);
  });
  it('undoes a goal contribution on both accounts', () => {
    const savings = { id: 'savings', type: 'bank_savings', balance: 50000 };
    expect(rebalance([bank, savings], { type: 'goal_contribution', amount: 5000, account_id: 'bank', to_account_id: 'savings' }, null))
      .toEqual([{ id: 'bank', balance: 15000 }, { id: 'savings', balance: 45000 }]);
  });
  it('undoes an old goal contribution with no savings account', () => {
    expect(rebalance([bank], { type: 'goal_contribution', amount: 5000, account_id: 'bank' }, null)).toEqual([{ id: 'bank', balance: 15000 }]);
  });
  it('undoes a transaction (delete)', () => {
    expect(rebalance([cash], { type: 'expense', amount: 500, account_id: 'cash' }, null)).toEqual([{ id: 'cash', balance: 2500 }]);
  });
});
