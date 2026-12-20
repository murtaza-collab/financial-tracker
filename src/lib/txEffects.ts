import { balanceAfter, Flow, isCard } from './balances';

// Which accounts a transaction moves money in or out of, and by how much.
// Same rules as saving a transaction on the Transactions page.
export const OUT_TYPES = ['expense', 'loan_given', 'emi_payment', 'goal_contribution'];
export const IN_TYPES = ['income', 'reimbursement_received', 'loan_received'];
export const MOVE_TYPES = ['transfer', 'atm_withdrawal'];

export interface TxMoney {
  type: string; amount: number; account_id: string;
  to_account_id?: string | null; to_amount?: number | null;
}
export interface Effect { account_id: string; flow: Flow; amount: number; }

export const txEffects = (tx: TxMoney, accountType: (id: string) => string | undefined): Effect[] => {
  const amount = Number(tx.amount);
  // Card installment plans are already blocked in the card's outstanding, so paying one never moves it
  const cardEmi = tx.type === 'emi_payment' && isCard(accountType(tx.account_id));
  // A goal contribution moves money into the goal's savings account (Goals page)
  if (tx.type === 'goal_contribution' && tx.to_account_id) {
    return [{ account_id: tx.account_id, flow: 'out', amount }, { account_id: tx.to_account_id, flow: 'in', amount }];
  }
  if (OUT_TYPES.includes(tx.type)) return cardEmi ? [] : [{ account_id: tx.account_id, flow: 'out', amount }];
  if (IN_TYPES.includes(tx.type)) return [{ account_id: tx.account_id, flow: 'in', amount }];
  if (MOVE_TYPES.includes(tx.type)) {
    const out: Effect[] = [{ account_id: tx.account_id, flow: 'out', amount }];
    // Between currencies the destination received to_amount, in its own currency
    if (tx.to_account_id) out.push({ account_id: tx.to_account_id, flow: 'in', amount: tx.to_amount != null ? Number(tx.to_amount) : amount });
    return out;
  }
  return [];
};

/**
 * New balances after undoing `before` and applying `after` (either may be null).
 * Only accounts whose balance changes are returned.
 */
export const rebalance = (
  accounts: { id: string; type: string; balance: number }[],
  before: TxMoney | null,
  after: TxMoney | null,
  // Deleting may skip an account that no longer exists; editing must not
  skipMissing = false,
): { id: string; balance: number }[] => {
  const bal: Record<string, number> = {};
  const typeOf = (id: string) => accounts.find(a => a.id === id)?.type;
  accounts.forEach(a => { bal[a.id] = Number(a.balance); });
  const move = (e: Effect, undo: boolean) => {
    if (!(e.account_id in bal)) {
      if (skipMissing) return;
      throw new Error('Account not found — please try again');
    }
    const flow: Flow = undo ? (e.flow === 'out' ? 'in' : 'out') : e.flow;
    bal[e.account_id] = balanceAfter(bal[e.account_id], typeOf(e.account_id), flow, e.amount);
  };
  if (before) txEffects(before, typeOf).forEach(e => move(e, true));
  if (after) txEffects(after, typeOf).forEach(e => move(e, false));
  return accounts
    .filter(a => Math.abs(bal[a.id] - Number(a.balance)) > 1e-9)
    .map(a => ({ id: a.id, balance: Math.round(bal[a.id] * 1000) / 1000 }));
};
