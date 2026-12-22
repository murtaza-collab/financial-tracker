import React, { useEffect, useState } from 'react';
import { Modal, ModalHeader, ModalBody, ModalFooter, Button, Input, Label, FormGroup, Alert, Spinner, Row, Col } from 'reactstrap';
import { supabase } from '../../lib/supabase';
import AmountInput from '../../Components/Common/AmountInput';
import { evalAmount } from '../../lib/amountExpr';
import { curOf, formatCurrency } from '../../lib/currency';
import { isCard } from '../../lib/balances';
import { IN_TYPES, MOVE_TYPES } from '../../lib/txEffects';

interface Account { id: string; name: string; type: string; balance: number; credit_limit?: number; currency?: string; }
interface RecentTx { id: string; date: string; amount: number; type: string; category: string | null; note: string | null; account_id: string; to_account_id: string | null; to_amount: number | null; }

// Money that went somewhere you can't remember shows up under its own category
const UNACCOUNTED = 'Unaccounted';

interface Props {
  account: Account | null;
  onClose: () => void;
  categories: string[];
  userId?: string;
  onSaved: () => void;
}

const today = () => new Date().toLocaleDateString('en-CA');

const ReconcileModal = ({ account, onClose, categories, userId, onSaved }: Props) => {
  const [actual, setActual] = useState('');
  const [record, setRecord] = useState(true);
  const [category, setCategory] = useState(UNACCOUNTED);
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [recent, setRecent] = useState<RecentTx[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!account) return;
    setActual(''); setRecord(true); setCategory(UNACCOUNTED); setDate(today()); setNote(''); setError('');
    // Recent activity, to help spot what was missed
    supabase.from('transactions')
      .select('id, date, amount, type, category, note, account_id, to_account_id, to_amount')
      .eq('user_id', userId)
      .or(`account_id.eq.${account.id},to_account_id.eq.${account.id}`)
      .order('date', { ascending: false }).order('created_at', { ascending: false })
      .limit(8)
      .then(({ data }) => setRecent((data as RecentTx[]) || []));
  }, [account]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!account) return null;

  const cur = curOf(account);
  const card = isCard(account.type);
  const hasLimit = card && account.credit_limit != null;
  // Cards: you see "available" in your banking app; the app stores what you owe
  const appShown = hasLimit ? Number(account.credit_limit) - Number(account.balance) : Number(account.balance);
  const actualNum = evalAmount(actual);
  const entered = actual.trim() !== '' && !isNaN(actualNum);
  const targetBalance = hasLimit ? Number(account.credit_limit) - actualNum : actualNum;
  // + : you have more money than the portal thinks (a card with no limit shows what you owe, so flip it)
  const gap = entered ? (card && !hasLimit ? appShown - actualNum : actualNum - appShown) : 0;
  const matches = entered && Math.abs(gap) < 0.005;
  // Less money than the app thinks = spending that wasn't entered
  const txType = gap < 0 ? 'expense' : 'income';
  const label = hasLimit ? 'available limit' : card ? 'outstanding' : 'balance';

  const save = async () => {
    setError('');
    if (!entered) { setError(`Enter the actual ${label} from your bank app`); return; }
    if (matches) { onClose(); return; }
    setSaving(true);
    try {
      // Work from the stored balance as it is now, not as the page loaded it
      const { data: fresh, error: accErr } = await supabase.from('accounts').select('id, type, balance').eq('id', account.id).single();
      if (accErr || !fresh) throw new Error(accErr?.message || 'Could not load the account');

      if (record) {
        // The transaction that takes the stored balance to the real one. A card's
        // balance is what you owe, so there a higher number means less money.
        const diff = targetBalance - Number(fresh.balance);
        const lessMoney = card ? diff > 0 : diff < 0;
        const type = lessMoney ? 'expense' : 'income';
        const amount = Math.round(Math.abs(diff) * 1000) / 1000;
        if (amount > 0) {
          const { error: txErr } = await supabase.from('transactions').insert({
            user_id: userId,
            date: new Date(date).toISOString(),
            amount,
            currency: cur,
            type,
            account_id: account.id,
            category: category || null,
            note: note.trim() || `Reconciled to actual ${label} ${formatCurrency(actualNum, cur)}`,
          });
          if (txErr) throw txErr;
        }
      }

      const { error: balErr } = await supabase.from('accounts').update({ balance: targetBalance }).eq('id', account.id);
      if (balErr) throw new Error(`Balance not updated: ${balErr.message}`);
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to reconcile');
    } finally {
      setSaving(false);
    }
  };

  const recentSign = (t: RecentTx) => {
    if (MOVE_TYPES.includes(t.type)) return t.to_account_id === account.id ? '+' : '-';
    return IN_TYPES.includes(t.type) ? '+' : '-';
  };

  return (
    <Modal isOpen={!!account} toggle={saving ? undefined : onClose} size="md" centered>
      <ModalHeader toggle={saving ? undefined : onClose}>Reconcile — {account.name}</ModalHeader>
      <ModalBody>
        {error && <Alert color="danger">{error}</Alert>}

        <Row className="g-2 mb-3">
          <Col xs={6}>
            <div className="border rounded p-2 h-100">
              <small className="text-muted d-block">Portal says ({label})</small>
              <span className="fw-semibold">{formatCurrency(appShown, cur)}</span>
            </div>
          </Col>
          <Col xs={6}>
            <Label className="fs-12 mb-1">Actual {label} in your bank app</Label>
            <AmountInput value={actual} onChange={setActual} currency={cur} placeholder="e.g. 21500" autoFocus />
          </Col>
        </Row>

        {entered && (matches ? (
          <Alert color="success" className="fs-13"><i className="ri-check-line me-1"></i>Already matches — nothing to fix.</Alert>
        ) : (
          <>
            <Alert color={gap < 0 ? 'warning' : 'info'} className="fs-13 mb-3">
              {gap < 0
                ? <>You have <b>{formatCurrency(-gap, cur)}</b> less than the portal shows — likely spending you didn't enter.</>
                : <>You have <b>{formatCurrency(gap, cur)}</b> more than the portal shows — maybe money in you didn't enter, or something entered twice.</>}
            </Alert>

            <div className="mb-3">
              <div className="form-check mb-1">
                <input className="form-check-input" type="radio" id="recRecord" checked={record} onChange={() => setRecord(true)} />
                <label className="form-check-label" htmlFor="recRecord">
                  Record the difference as {txType === 'expense' ? 'an expense' : 'income'}
                  <small className="text-muted d-block">Counts in your spending, so totals and budgets stay true.</small>
                </label>
              </div>
              <div className="form-check">
                <input className="form-check-input" type="radio" id="recFix" checked={!record} onChange={() => setRecord(false)} />
                <label className="form-check-label" htmlFor="recFix">
                  Only correct the balance
                  <small className="text-muted d-block">For a wrong opening balance — no transaction is added.</small>
                </label>
              </div>
            </div>

            {record && (
              <Row className="g-2">
                <Col md={6}>
                  <FormGroup className="mb-2">
                    <Label className="fs-12 mb-1">Category</Label>
                    <Input type="select" bsSize="sm" value={category} onChange={e => setCategory(e.target.value)}>
                      <option value={UNACCOUNTED}>{UNACCOUNTED}</option>
                      {categories.filter(c => c !== UNACCOUNTED).map(c => <option key={c} value={c}>{c}</option>)}
                    </Input>
                  </FormGroup>
                </Col>
                <Col md={6}>
                  <FormGroup className="mb-2">
                    <Label className="fs-12 mb-1">Date</Label>
                    <Input type="date" bsSize="sm" value={date} onChange={e => setDate(e.target.value)} />
                  </FormGroup>
                </Col>
                <Col xs={12}>
                  <Input type="text" bsSize="sm" placeholder="Note (optional)" value={note} onChange={e => setNote(e.target.value)} />
                </Col>
              </Row>
            )}
          </>
        ))}

        {recent.length > 0 && (
          <div className="mt-3">
            <small className="text-muted d-block mb-1">Last entries on this account — anything missing since? Add it first with Add Transaction or Bulk Add, then reconcile what's left.</small>
            <div className="border rounded">
              {recent.map(t => (
                <div key={t.id} className="d-flex justify-content-between px-2 py-1 border-bottom fs-12">
                  <span className="text-truncate me-2">
                    <span className="text-muted me-2">{new Date(t.date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short' })}</span>
                    {t.note || t.category || t.type}
                  </span>
                  <span className={recentSign(t) === '+' ? 'text-success' : 'text-danger'}>
                    {recentSign(t)}{formatCurrency(t.to_account_id === account.id && t.to_amount != null ? Number(t.to_amount) : Number(t.amount), cur)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        <Button color="light" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button color="primary" onClick={save} disabled={saving || !entered}>
          {saving && <Spinner size="sm" className="me-2" />}
          {matches ? 'Close' : record ? 'Reconcile & record' : 'Correct balance'}
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default ReconcileModal;
