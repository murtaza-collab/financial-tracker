import React, { useEffect, useState } from 'react';
import { Modal, ModalHeader, ModalBody, ModalFooter, Button, Input, Label, Row, Col, FormGroup, Alert, Spinner } from 'reactstrap';
import { supabase } from '../../lib/supabase';
import AmountInput from '../../Components/Common/AmountInput';
import { evalAmount } from '../../lib/amountExpr';
import { curOf, formatCurrency } from '../../lib/currency';
import { accountOptionLabel } from '../../lib/balances';
import { rebalance, MOVE_TYPES, TxMoney } from '../../lib/txEffects';

interface Account { id: string; name: string; type: string; balance: number; credit_limit?: number; currency?: string; }
export interface EditableTx {
  id: string; date: string; amount: number; type: string;
  account_id: string; to_account_id?: string | null; category: string; note: string;
  trip?: string | null; currency?: string; to_amount?: number | null;
}

// Types that can be swapped for one another: each moves one account one way
const SWAPPABLE = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'reimbursement_received', label: 'Reimbursement Received' },
];

// Where money-linked transactions are managed — their amount is tied to a record there
const LOCKED_BY_TYPE: Record<string, string> = {
  credit_card_payment: 'This is a card bill payment — change the amount on the Credit Cards page.',
  loan_given: 'This created a loan — change the amount on the Loans page.',
  loan_received: 'This created a loan — change the amount on the Loans page.',
  emi_payment: 'This is an EMI instalment — its amount comes from the EMI.',
  goal_contribution: 'This is a goal contribution — change it on the Goals page.',
};

interface Props {
  tx: EditableTx | null;
  onClose: () => void;
  accounts: Account[];
  categories: string[];
  trips: string[];
  onSaved: () => void;
}

const dateOnly = (iso: string) => new Date(iso).toLocaleDateString('en-CA');

const EditTransactionModal = ({ tx, onClose, accounts, categories, trips, onSaved }: Props) => {
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState('');
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [toAmount, setToAmount] = useState('');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [trip, setTrip] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // What else hangs off this transaction
  const [checking, setChecking] = useState(false);
  const [lockReason, setLockReason] = useState('');
  const [outingIds, setOutingIds] = useState<string[]>([]);

  useEffect(() => {
    if (!tx) return;
    setDate(dateOnly(tx.date));
    setAmount(String(tx.amount));
    setType(tx.type);
    setAccountId(tx.account_id);
    setToAccountId(tx.to_account_id || '');
    setToAmount(tx.to_amount != null ? String(tx.to_amount) : '');
    setCategory(tx.category || '');
    setNote(tx.note || '');
    setTrip(tx.trip || '');
    setError('');
    setLockReason(LOCKED_BY_TYPE[tx.type] || '');
    setOutingIds([]);

    setChecking(true);
    Promise.all([
      supabase.from('loan_repayments').select('id').eq('transaction_id', tx.id),
      supabase.from('outings').select('id').eq('transaction_id', tx.id),
    ]).then(([rep, out]) => {
      if (rep.data && rep.data.length > 0 && !LOCKED_BY_TYPE[tx.type]) {
        setLockReason('This payment repaid a loan — change it on the Loans or Splits page.');
      }
      setOutingIds((out.data || []).map((o: any) => o.id));
      setChecking(false);
    });
  }, [tx]);

  if (!tx) return null;

  const moneyLocked = !!lockReason;
  const isMove = MOVE_TYPES.includes(tx.type);
  const hasSplit = outingIds.length > 0;
  // A split belongs to an expense; other plain types can switch between themselves
  const canSwapType = !moneyLocked && !hasSplit && SWAPPABLE.some(t => t.value === tx.type);
  const txCurrency = curOf(tx);
  const acc = (id: string) => accounts.find(a => a.id === id);

  // The amount is in the transaction's currency, so it can only move to an account in that currency
  const sourceOptions = accounts.filter(a => curOf(a) === txCurrency &&
    (tx.type === 'atm_withdrawal' ? ['bank_savings', 'bank_current'].includes(a.type) : true));
  const destOptions = tx.type === 'atm_withdrawal'
    ? accounts.filter(a => ['cash', 'custom_wallet'].includes(a.type))
    : accounts.filter(a => a.id !== accountId);
  const dest = acc(toAccountId);
  const crossCurrency = isMove && !!dest && curOf(dest) !== txCurrency;

  const save = async () => {
    setError('');
    const newAmount = moneyLocked ? Number(tx.amount) : evalAmount(amount);
    if (!(newAmount > 0)) { setError('Enter an amount, or a sum like 1550+50+200'); return; }
    if (!date) { setError('Pick a date'); return; }
    if (!moneyLocked && !accountId) { setError('Pick an account'); return; }
    if (!moneyLocked && isMove && !toAccountId) { setError('Pick where the money went'); return; }
    if (!moneyLocked && isMove && toAccountId === accountId) { setError('From and to must be different accounts'); return; }
    const received = crossCurrency ? evalAmount(toAmount) : null;
    if (!moneyLocked && crossCurrency && !(received! > 0)) { setError(`Enter the amount received in ${curOf(dest)}`); return; }

    const before: TxMoney = {
      type: tx.type, amount: Number(tx.amount), account_id: tx.account_id,
      to_account_id: tx.to_account_id, to_amount: tx.to_amount,
    };
    const after: TxMoney = moneyLocked ? before : {
      type, amount: newAmount, account_id: accountId,
      to_account_id: isMove ? toAccountId : null,
      to_amount: crossCurrency ? received : null,
    };

    setSaving(true);
    try {
      // Fresh balances for every account involved, before and after
      const ids = Array.from(new Set([before.account_id, before.to_account_id, after.account_id, after.to_account_id].filter(Boolean))) as string[];
      const { data: fresh, error: accErr } = await supabase.from('accounts').select('id, type, balance').in('id', ids);
      if (accErr || !fresh) throw new Error(accErr?.message || 'Could not load accounts');
      const changes = rebalance(fresh, before, after);

      const { error: txErr } = await supabase.from('transactions').update({
        // Keep the stored time when the day hasn't changed
        date: date === dateOnly(tx.date) ? tx.date : new Date(date).toISOString(),
        amount: after.amount,
        type: after.type,
        account_id: after.account_id,
        to_account_id: after.to_account_id || null,
        to_amount: after.to_amount ?? null,
        category: category || null,
        note: note || null,
        trip: trip.trim() || null,
      }).eq('id', tx.id);
      if (txErr) throw txErr;

      for (const c of changes) {
        const { error: e } = await supabase.from('accounts').update({ balance: c.balance }).eq('id', c.id);
        if (e) throw new Error(`Transaction saved, but a balance failed to update: ${e.message}`);
      }

      // Keep the split in step: same date, shares scaled to the new amount
      if (hasSplit) {
        const ratio = after.amount / Number(tx.amount);
        for (const outingId of outingIds) {
          const { data: o } = await supabase.from('outings')
            .select('total_amount, your_share, outing_participants(person_id, share_amount)').eq('id', outingId).single();
          if (!o) continue;
          await supabase.from('outings').update({
            date,
            total_amount: Number(o.total_amount) * ratio,
            your_share: Number(o.your_share) * ratio,
          }).eq('id', outingId);
          if (ratio !== 1) {
            for (const p of (o.outing_participants || []) as any[]) {
              await supabase.from('outing_participants')
                .update({ share_amount: Number(p.share_amount) * ratio })
                .eq('outing_id', outingId).eq('person_id', p.person_id);
            }
          }
        }
      }

      onSaved();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  const newAmt = evalAmount(amount);

  return (
    <Modal isOpen={!!tx} toggle={saving ? undefined : onClose} size="md" centered>
      <ModalHeader toggle={saving ? undefined : onClose}>Edit Transaction</ModalHeader>
      <ModalBody>
        {error && <Alert color="danger">{error}</Alert>}
        {checking ? (
          <div className="text-center py-4"><Spinner color="primary" /></div>
        ) : (
          <>
            {moneyLocked && (
              <Alert color="info" className="fs-13">
                <i className="ri-lock-line me-1"></i>{lockReason} Here you can change the date, category, note and trip.
              </Alert>
            )}
            <Row>
              <Col md={6}>
                <FormGroup>
                  <Label>Date</Label>
                  <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
                </FormGroup>
              </Col>
              <Col md={6}>
                <FormGroup>
                  <Label>Amount ({txCurrency})</Label>
                  {moneyLocked
                    ? <Input value={formatCurrency(Number(tx.amount), txCurrency)} disabled />
                    : <AmountInput value={amount} onChange={setAmount} currency={txCurrency} />}
                </FormGroup>
              </Col>
            </Row>

            {canSwapType && (
              <FormGroup>
                <Label>Type</Label>
                <Input type="select" value={type} onChange={e => setType(e.target.value)}>
                  {SWAPPABLE.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </Input>
              </FormGroup>
            )}

            {!moneyLocked && (
              <FormGroup>
                <Label>{isMove ? 'From account' : 'Account'}</Label>
                <Input type="select" value={accountId} onChange={e => setAccountId(e.target.value)}>
                  {!acc(accountId) && <option value={accountId}>(archived account)</option>}
                  {sourceOptions.map(a => <option key={a.id} value={a.id}>{accountOptionLabel(a)}</option>)}
                </Input>
                {sourceOptions.length < accounts.length && !isMove && (
                  <small className="text-muted">Only {txCurrency} accounts — the amount is in {txCurrency}.</small>
                )}
              </FormGroup>
            )}

            {!moneyLocked && isMove && (
              <FormGroup>
                <Label>{tx.type === 'atm_withdrawal' ? 'Credit to cash wallet' : 'Transfer to'}</Label>
                <Input type="select" value={toAccountId} onChange={e => setToAccountId(e.target.value)}>
                  <option value="">Select account...</option>
                  {destOptions.map(a => <option key={a.id} value={a.id}>{accountOptionLabel(a)}</option>)}
                </Input>
              </FormGroup>
            )}

            {!moneyLocked && crossCurrency && (
              <FormGroup className="border rounded p-3 bg-light">
                <Label>Amount received ({curOf(dest)})</Label>
                <AmountInput value={toAmount} onChange={setToAmount} currency={curOf(dest)} placeholder="0.00" />
              </FormGroup>
            )}

            <FormGroup>
              <Label>Category</Label>
              <Input type="select" value={category} onChange={e => setCategory(e.target.value)}>
                <option value="">Select category...</option>
                {category && !categories.includes(category) && <option value={category}>{category}</option>}
                {categories.map(c => <option key={c} value={c}>{c}</option>)}
              </Input>
            </FormGroup>

            <FormGroup>
              <Label>Note / Description</Label>
              <Input type="textarea" rows={2} value={note} onChange={e => setNote(e.target.value)} />
            </FormGroup>

            <FormGroup className="mb-2">
              <Label><i className="ri-flight-takeoff-line me-1"></i>Trip (optional)</Label>
              <Input type="text" list="trip-options-edit" placeholder="Empty = no trip" value={trip} onChange={e => setTrip(e.target.value)} />
              <datalist id="trip-options-edit">{trips.map(t => <option key={t} value={t} />)}</datalist>
            </FormGroup>

            {hasSplit && !moneyLocked && newAmt > 0 && newAmt !== Number(tx.amount) && (
              <small className="text-muted d-block">
                <i className="ri-group-line me-1"></i>This was split — everyone's share is adjusted to the new amount in Splits.
              </small>
            )}
            {!moneyLocked && (
              <small className="text-muted d-block">Account balances are corrected automatically.</small>
            )}
          </>
        )}
      </ModalBody>
      <ModalFooter>
        <Button color="light" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button color="primary" onClick={save} disabled={saving || checking}>
          {saving && <Spinner size="sm" className="me-2" />}Save Changes
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default EditTransactionModal;
