import React, { useEffect, useState } from 'react';
import { Container, Row, Col, Card, CardBody, CardHeader, Button, Modal, ModalHeader, ModalBody, ModalFooter, Form, FormGroup, Label, Input, FormFeedback, Alert, Badge, Spinner, Table } from 'reactstrap';
import * as Yup from 'yup';
import { useFormik } from 'formik';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, curOf, sumByCurrency, Totals } from '../../lib/currency';
import CurrencyTotals from '../../Components/Common/CurrencyTotals';
import { balanceAfter, isCard, accountOptionLabel } from '../../lib/balances';
import BreadCrumb from '../../Components/Common/BreadCrumb';
import DeleteModal from '../../Components/Common/DeleteModal';
import { useCategories } from '../../hooks/useCategories';
import AmountInput from '../../Components/Common/AmountInput';
import { evalAmount } from '../../lib/amountExpr';
import BulkAddModal from './BulkAddModal';
import EditTransactionModal from './EditTransactionModal';

interface Account { id: string; name: string; type: string; balance: number; credit_limit?: number; currency?: string; }
interface Transaction {
  id: string; date: string; amount: number; type: string;
  account_id: string; to_account_id?: string; category: string;
  note: string; accounts?: { name: string }; is_personal?: boolean;
  trip?: string | null;
  currency?: string;
  to_amount?: number | null; // transfers between currencies: amount that arrived, in the destination's currency
}

// The trip you're on is remembered so every new transaction is pre-tagged until you clear it
const ACTIVE_TRIP_KEY = 'ft_active_trip';
const readActiveTrip = () => { try { return localStorage.getItem(ACTIVE_TRIP_KEY) || ''; } catch { return ''; } };
const writeActiveTrip = (trip: string) => {
  try { trip ? localStorage.setItem(ACTIVE_TRIP_KEY, trip) : localStorage.removeItem(ACTIVE_TRIP_KEY); } catch { /* storage unavailable */ }
};

// Everything needed to save one transaction — from the form or a Bulk Add row
export interface NewTx {
  date: string; amount: number; type: string; account_id: string; to_account_id?: string;
  category?: string; note?: string; toAmount?: number; trip?: string;
  splitPeople?: string[]; isFamily?: boolean; onBehalfPerson?: string;
  loanPersonName?: string; loanPersonId?: string;
  recurring?: { frequency: string; next_date: string };
}

interface TripSummary { total: Totals; count: number; from: string; to: string; byCategory: { category: string; total: Totals }[]; }

const TRANSACTION_TYPES = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'atm_withdrawal', label: 'ATM Withdrawal' },
  { value: 'reimbursement_received', label: 'Reimbursement Received' },
  { value: 'loan_given', label: 'Loan Given' },
  { value: 'loan_received', label: 'Loan Received' },
  { value: 'emi_payment', label: 'EMI Payment' },
  { value: 'goal_contribution', label: 'Goal Contribution' },
];

// A recurring transaction recorded today next falls due one cycle later —
// same intervals the Recurring page advances by (1 / 7 / 30 days)
const nextDueAfter = (date: string, frequency: string) => {
  const d = new Date(date + 'T00:00:00');
  d.setDate(d.getDate() + (frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : 30));
  return d.toLocaleDateString('en-CA');
};

const TYPE_COLORS: Record<string, string> = {
  expense: 'danger', income: 'success', transfer: 'info',
  atm_withdrawal: 'warning', credit_card_payment: 'primary',
  reimbursement_received: 'success', loan_given: 'warning',
  loan_received: 'info', emi_payment: 'danger', goal_contribution: 'success',
};

const Transactions = () => {
  const { user } = useAuth();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cashAccounts, setCashAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [editTx, setEditTx] = useState<Transaction | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [filterType, setFilterType] = useState('');
  const [filterAccount, setFilterAccount] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterTrip, setFilterTrip] = useState('');

  // Trip tagging
  const [trips, setTrips] = useState<string[]>([]);
  const [tripInput, setTripInput] = useState(readActiveTrip());
  const [tripSummary, setTripSummary] = useState<TripSummary | null>(null);
  const [tagTx, setTagTx] = useState<Transaction | null>(null);
  const [tagValue, setTagValue] = useState('');
  const [tagSaving, setTagSaving] = useState(false);
  const [deleteModal, setDeleteModal] = useState(false);
  const [txToDelete, setTxToDelete] = useState<Transaction | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const PAGE_SIZE = 25;

  // Split state
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [selectedPeople, setSelectedPeople] = useState<string[]>([]);
  const [peopleList, setPeopleList] = useState<any[]>([]);

  // Recurring state
const [recurringEnabled, setRecurringEnabled] = useState(false);
const [recurringFrequency, setRecurringFrequency] = useState('monthly');
const [recurringStartDate, setRecurringStartDate] = useState(nextDueAfter(new Date().toLocaleDateString('en-CA'), 'monthly'));
const [recurringDateTouched, setRecurringDateTouched] = useState(false);

  // On-behalf-of toggle (formerly "Not Mine / Family")
  const [isFamilyTx, setIsFamilyTx] = useState(false);
  const [onBehalfPerson, setOnBehalfPerson] = useState('');

  // Loan person name (shown when type is loan_given or loan_received)
  const [loanPersonName, setLoanPersonName] = useState('');
  // Splits contact for the loan; '__other__' = typed name, not linked
  const [loanPersonId, setLoanPersonId] = useState('');

  // Transfer between two currencies: what arrived in the destination account
  const [toAmount, setToAmount] = useState('');

  document.title = 'Transactions | Finance Portal';

  const categories = useCategories(user?.id);

  const fetchAccounts = async () => {
    const { data } = await supabase
      .from('accounts').select('id, name, type, balance, credit_limit, currency')
      .eq('user_id', user?.id).eq('is_archived', false).order('name', { ascending: true });
    if (data) {
      setAccounts(data);
      setCashAccounts(data.filter(a => a.type === 'cash' || a.type === 'custom_wallet'));
    }
  };

  const fetchPeople = async () => {
    const { data } = await supabase
      .from('split_people').select('*')
      .eq('user_id', user?.id).order('name');
    if (data) setPeopleList(data);
  };

  const fetchTrips = async () => {
    const { data, error } = await supabase
      .from('transactions').select('trip')
      .eq('user_id', user?.id).not('trip', 'is', null);
    if (error || !data) return; // column not added yet — trips stay hidden
    const names = Array.from(new Set(data.map((r: any) => (r.trip || '').trim()).filter(Boolean))) as string[];
    setTrips(names.sort((a, b) => a.localeCompare(b)));
  };

  // Totals across the whole trip, not just the current page
  const fetchTripSummary = async (trip: string) => {
    if (!trip) { setTripSummary(null); return; }
    const { data } = await supabase
      .from('transactions').select('amount, category, date, currency')
      .eq('user_id', user?.id).eq('trip', trip).eq('type', 'expense');
    const rows = data || [];
    // Per currency: a UK trip can be paid partly in GBP and partly in PKR
    const byCat: Record<string, any[]> = {};
    rows.forEach(r => { const c = r.category || 'Uncategorised'; (byCat[c] = byCat[c] || []).push(r); });
    const sum = (list: any[]) => sumByCurrency(list, (r: any) => Number(r.amount), (r: any) => curOf(r));
    const size = (t: Totals) => Object.values(t).reduce((a, v) => a + v, 0);
    const dates = rows.map(r => r.date).sort();
    setTripSummary({
      total: sum(rows),
      count: rows.length,
      from: dates[0] || '',
      to: dates[dates.length - 1] || '',
      byCategory: Object.entries(byCat).map(([category, list]) => ({ category, total: sum(list) })).sort((a, b) => size(b.total) - size(a.total)),
    });
  };

  const openTagModal = (tx: Transaction) => { setTagTx(tx); setTagValue(tx.trip || ''); };

  const saveTag = async () => {
    if (!tagTx) return;
    setTagSaving(true);
    const trip = tagValue.trim() || null;
    const { error } = await supabase.from('transactions').update({ trip }).eq('id', tagTx.id);
    setTagSaving(false);
    if (error) { alert(`Could not tag the transaction: ${error.message}`); return; }
    setTagTx(null);
    fetchTransactions();
    fetchTrips();
    fetchTripSummary(filterTrip);
  };

  const fetchTransactions = async () => {
    setLoading(true);
    const from = currentPage * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    let query = supabase
      .from('transactions')
      .select('*, accounts!transactions_account_id_fkey(name)', { count: 'exact' })
      .eq('user_id', user?.id)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (filterType) query = query.eq('type', filterType);
    if (filterAccount) query = query.eq('account_id', filterAccount);
    if (filterCategory) query = query.eq('category', filterCategory);
    if (filterTrip) query = query.eq('trip', filterTrip);
    const { data, count } = await query;
    if (data) setTransactions(data);
    if (count !== null) setTotalCount(count);
    setLoading(false);
  };

  useEffect(() => {
    fetchAccounts();
    fetchPeople();
    fetchTrips();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setCurrentPage(0); }, [filterType, filterAccount, filterCategory, filterTrip]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { fetchTransactions(); }, [filterType, filterAccount, filterCategory, filterTrip, currentPage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { fetchTripSummary(filterTrip); }, [filterTrip]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDeleteClick = (tx: Transaction) => {
    // A card payment is tied to a bill on the Credit Cards page; removing it there
    // reverses both balances and the bill's paid total together.
    if (tx.type === 'credit_card_payment') {
      alert('Card payments are removed from the Credit Cards page (open the bill and remove the payment), so the bill and both balances stay in sync.');
      return;
    }
    setTxToDelete(tx);
    setDeleteModal(true);
  };

  const handleDeleteConfirm = async () => {
    if (!txToDelete) return;
    setDeleting(true);
    try {
      const tx = txToDelete;
      const amount = Number(tx.amount);

      // Fetch fresh balances so reversals are accurate
      const accountIds = [tx.account_id, tx.to_account_id].filter(Boolean) as string[];
      const { data: freshAccounts } = await supabase
        .from('accounts').select('id, balance, type').in('id', accountIds);
      const bal = (id: string) => freshAccounts?.find(a => a.id === id)?.balance ?? 0;
      const accType = (id: string) => freshAccounts?.find(a => a.id === id)?.type ?? '';

      // Reverse account balance(s) — undo the flow, i.e. apply it the other way
      const undo = (id: string, flow: 'out' | 'in', amt = amount) =>
        supabase.from('accounts').update({ balance: balanceAfter(bal(id), accType(id), flow, amt) }).eq('id', id);
      // Card installment plans are already blocked in the card's outstanding, so paying one never moved it
      const cardEmi = tx.type === 'emi_payment' && isCard(accType(tx.account_id));
      if (['expense', 'loan_given', 'emi_payment', 'goal_contribution'].includes(tx.type) && !cardEmi) {
        await undo(tx.account_id, 'in');
      } else if (['income', 'reimbursement_received', 'loan_received'].includes(tx.type)) {
        await undo(tx.account_id, 'out');
      } else if (['transfer', 'atm_withdrawal'].includes(tx.type)) {
        await undo(tx.account_id, 'in');
        // Between currencies, the destination received to_amount in its own currency
        if (tx.to_account_id) await undo(tx.to_account_id, 'out', tx.to_amount != null ? Number(tx.to_amount) : amount);
      }

      // Reverse linked loan repayment (if this tx was logged as a repayment)
      const { data: repayments } = await supabase
        .from('loan_repayments').select('id, loan_id, amount').eq('transaction_id', tx.id);
      if (repayments && repayments.length > 0) {
        for (const rep of repayments) {
          const { data: loan } = await supabase.from('loans').select('outstanding').eq('id', rep.loan_id).single();
          if (loan) {
            await supabase.from('loans').update({ outstanding: loan.outstanding + rep.amount, status: 'active' }).eq('id', rep.loan_id);
          }
        }
        await supabase.from('loan_repayments').delete().eq('transaction_id', tx.id);
      }

      // Remove split outing linked to this transaction
      const { data: outings } = await supabase
        .from('outings').select('id').eq('transaction_id', tx.id);
      if (outings && outings.length > 0) {
        const outingIds = outings.map(o => o.id);
        await supabase.from('outing_participants').delete().in('outing_id', outingIds);
        await supabase.from('outings').delete().eq('transaction_id', tx.id);
      }

      // Delete the transaction
      await supabase.from('transactions').delete().eq('id', tx.id);

      setDeleteModal(false);
      setTxToDelete(null);
      fetchTransactions();
      fetchAccounts();
      fetchTrips();
      fetchTripSummary(filterTrip);
    } catch (err: any) {
      alert(err.message || 'Failed to delete transaction');
    } finally {
      setDeleting(false);
    }
  };

  const toggleModal = () => {
  setModal(!modal);
  setError('');
  setSplitEnabled(false);
  setSelectedPeople([]);
  setRecurringEnabled(false);
  setRecurringFrequency('monthly');
  setRecurringStartDate(nextDueAfter(new Date().toLocaleDateString('en-CA'), 'monthly'));
  setRecurringDateTouched(false);
  setIsFamilyTx(false);
  setOnBehalfPerson('');
  setLoanPersonName('');
  setLoanPersonId('');
  setTripInput(readActiveTrip());
  setToAmount('');
  validation.resetForm();
};

  // Saves one transaction with its balance updates and any loan, split,
  // on-behalf or recurring record. Used by Add Transaction and Bulk Add.
  const recordTransaction = async (values: NewTx) => {
    const amount = Number(values.amount);
    if (!(amount > 0)) throw new Error('Amount must be more than zero');
    const trip = (values.trip || '').trim();
    const loanPersonName = values.loanPersonName || '';
    const loanPersonId = values.loanPersonId || '';

    // Fetch fresh account data at submit time — avoids stale React state
    const accountIds = [values.account_id, values.to_account_id].filter(Boolean) as string[];
    const { data: freshAccs } = await supabase
      .from('accounts').select('id, type, balance, currency').in('id', accountIds);
    const sourceAccount = freshAccs?.find(a => a.id === values.account_id);
    if (!sourceAccount) throw new Error('Account not found — please try again');
    const destAccount = freshAccs?.find(a => a.id === values.to_account_id);
    const currency = curOf(sourceAccount);

    // PKR -> USD (or back): the destination is credited what actually arrived
    const isMoving = ['transfer', 'atm_withdrawal'].includes(values.type);
    const crossCurrency = isMoving && !!destAccount && curOf(destAccount) !== currency;
    const received = crossCurrency ? Number(values.toAmount) : amount;
    if (crossCurrency && !(received > 0)) {
      throw new Error(`Enter the amount received in ${curOf(destAccount)}`);
    }

    // Insert transaction
    const { data: tx, error: txError } = await supabase.from('transactions').insert({
      user_id: user?.id,
      date: new Date(values.date).toISOString(),
      amount,
      currency,
      ...(crossCurrency && { to_amount: received }),
      type: values.type,
      account_id: values.account_id,
      to_account_id: values.to_account_id || null,
      category: values.category || null,
      note: values.note || null,
      ...(values.isFamily && { is_personal: false }),
      ...(trip && { trip }),
    }).select().single();
    if (txError) throw txError;

    // Update account balances
    // Credit cards move the opposite way to bank/cash — see lib/balances
    const apply = (acc: { id: string; type: string; balance: number }, flow: 'out' | 'in', amt = amount) =>
      supabase.from('accounts').update({ balance: balanceAfter(acc.balance, acc.type, flow, amt) }).eq('id', acc.id);
    // Card installment plans are already blocked in the card's outstanding
    const cardEmi = values.type === 'emi_payment' && isCard(sourceAccount.type);
    if (['expense', 'loan_given', 'emi_payment', 'goal_contribution'].includes(values.type) && !cardEmi) {
      await apply(sourceAccount, 'out');
    } else if (['income', 'reimbursement_received', 'loan_received'].includes(values.type)) {
      await apply(sourceAccount, 'in');
    } else if (['transfer', 'atm_withdrawal'].includes(values.type)) {
      await apply(sourceAccount, 'out');
      if (destAccount) await apply(destAccount, 'in', received);
    }

    // Create loan record for loan_given / loan_received
    if (['loan_given', 'loan_received'].includes(values.type)) {
      await supabase.from('loans').insert({
        user_id: user?.id,
        direction: values.type === 'loan_given' ? 'given' : 'taken',
        person_name: loanPersonName.trim() || 'Unknown',
        // Linked contacts roll the loan into their Splits balance
        person_id: loanPersonId && loanPersonId !== '__other__' ? loanPersonId : null,
        principal: amount,
        currency,
        date: new Date(values.date).toLocaleDateString('en-CA'),
        due_date: null,
        account_id: values.account_id,
        outstanding: amount,
        status: 'active',
        notes: values.note || null,
      });
    }

    // Handle split
    const selectedPeople = values.splitPeople || [];
    if (selectedPeople.length > 0 && values.type === 'expense') {
      const totalPeople = selectedPeople.length + 1;
      const perPersonShare = amount / totalPeople;

      const { data: outing } = await supabase.from('outings').insert({
        user_id: user?.id,
        transaction_id: tx.id,
        place_name: values.note || values.category || 'Outing',
        date: new Date(values.date).toLocaleDateString('en-CA'),
        total_amount: amount,
        paid_by: 'me',
        total_people: totalPeople,
        your_share: perPersonShare,
        notes: values.note || null,
      }).select().single();

      if (outing) {
        const participants = selectedPeople.map(personId => ({
          outing_id: outing.id,
          user_id: user?.id,
          person_id: personId,
          share_amount: perPersonShare,
        }));
        await supabase.from('outing_participants').insert(participants);
      }
    }

    // On-behalf-of: create outing with your_share=0 so full amount tracked for settlement
    const onBehalfPerson = values.onBehalfPerson;
    if (values.isFamily && onBehalfPerson && values.type === 'expense') {
      const { data: outing } = await supabase.from('outings').insert({
        user_id: user?.id,
        transaction_id: tx.id,
        place_name: values.note || values.category || 'Card usage',
        date: new Date(values.date).toLocaleDateString('en-CA'),
        total_amount: amount,
        paid_by: 'me',
        total_people: 2,
        your_share: 0,
        notes: values.note || null,
      }).select().single();

      if (outing) {
        await supabase.from('outing_participants').insert({
          outing_id: outing.id,
          user_id: user?.id,
          person_id: onBehalfPerson,
          share_amount: amount,
        });
      }
    }

    // Recurring rule — shows up on the Recurring page for future months
    if (values.recurring && ['expense', 'income'].includes(values.type)) {
      const { error: rrErr } = await supabase.from('recurring_rules').insert({
        user_id: user?.id,
        name: values.note || values.category || 'Recurring Transaction',
        amount,
        currency,
        type: values.type,
        account_id: values.account_id,
        category: values.category || null,
        note: values.note || null,
        frequency: values.recurring.frequency,
        interval_days: values.recurring.frequency === 'daily' ? 1 : values.recurring.frequency === 'weekly' ? 7 : 30,
        next_date: values.recurring.next_date,
        is_active: true,
      });
      if (rrErr) throw new Error(`Transaction saved, but the recurring rule failed: ${rrErr.message}`);
    }
    return tx;
  };

  const validation = useFormik({
    initialValues: {
      date: new Date().toLocaleDateString('en-CA'),
      amount: '',
      type: 'expense',
      account_id: '',
      to_account_id: '',
      category: '',
      note: '',
    },
    validationSchema: Yup.object({
      // Accepts a sum like 1550+50+200+900 as well as a plain number
      amount: Yup.string().required('Please enter amount')
        .test('amount', 'Enter a number or a sum like 1550+50+200', v => evalAmount(v) > 0),
      type: Yup.string().required('Please select type'),
      account_id: Yup.string().required('Please select account'),
      to_account_id: Yup.string().when('type', {
        is: (val: string) => ['transfer'].includes(val),
        then: (s) => s.required('Please select destination account'),
        otherwise: (s) => s.nullable(),
      }),
    }),
    onSubmit: async (values) => {
      if (['loan_given', 'loan_received'].includes(values.type) && !loanPersonName.trim()) {
        setError('Please pick or enter a person for the loan');
        return;
      }
      setSaving(true);
      setError('');
      try {
        await recordTransaction({
          date: values.date,
          amount: evalAmount(values.amount),
          type: values.type,
          account_id: values.account_id,
          to_account_id: values.to_account_id,
          category: values.category,
          note: values.note,
          toAmount: evalAmount(toAmount),
          trip: tripInput,
          splitPeople: splitEnabled ? selectedPeople : [],
          onBehalfPerson: isFamilyTx ? onBehalfPerson : undefined,
          isFamily: isFamilyTx,
          loanPersonName, loanPersonId,
          recurring: recurringEnabled ? { frequency: recurringFrequency, next_date: recurringStartDate } : undefined,
        });

        writeActiveTrip(tripInput.trim());
        toggleModal();
        fetchTransactions();
        fetchAccounts();
        if (tripInput.trim()) { fetchTrips(); fetchTripSummary(filterTrip); }
      } catch (err: any) {
        setError(err.message || 'Failed to save transaction');
      } finally {
        setSaving(false);
      }
    }
  });

  const txType = validation.values.type;

  // Keep the next due date one cycle after this transaction unless the user picked one
  useEffect(() => {
    if (!recurringDateTouched && validation.values.date) {
      setRecurringStartDate(nextDueAfter(validation.values.date, recurringFrequency));
    }
  }, [validation.values.date, recurringFrequency, recurringDateTouched]); // eslint-disable-line react-hooks/exhaustive-deps
  const needsToAccount = ['transfer', 'atm_withdrawal'].includes(txType);
  const toAccountLabel: Record<string, string> = {
    transfer: 'Transfer To',
    atm_withdrawal: 'Credit To Cash Wallet',
  };
  const toAccountOptions = txType === 'atm_withdrawal'
    ? cashAccounts
    : accounts.filter(a => a.id !== validation.values.account_id);

  const selectedAccount = accounts.find(a => a.id === validation.values.account_id);
  const selectedToAccount = accounts.find(a => a.id === validation.values.to_account_id);
  const formCurrency = selectedAccount ? curOf(selectedAccount) : '';
  const formAmount = evalAmount(validation.values.amount) || 0;
  const crossCurrency = needsToAccount && !!selectedAccount && !!selectedToAccount && curOf(selectedAccount) !== curOf(selectedToAccount);
  const rateHint = crossCurrency && formAmount > 0 && evalAmount(toAmount) > 0
    ? (() => {
        const a = formAmount, b = evalAmount(toAmount);
        // Show the rate as 1 of the stronger currency = n of the other
        return a >= b
          ? `1 ${curOf(selectedToAccount)} = ${(a / b).toLocaleString('en-PK', { maximumFractionDigits: 4 })} ${curOf(selectedAccount)}`
          : `1 ${curOf(selectedAccount)} = ${(b / a).toLocaleString('en-PK', { maximumFractionDigits: 4 })} ${curOf(selectedToAccount)}`;
      })()
    : '';
  const accountCurrency = (id?: string) => curOf(accounts.find(a => a.id === id));

  // Per currency — this view can mix PKR and USD accounts
  const totalIn = sumByCurrency(transactions.filter(t => ['income', 'reimbursement_received', 'loan_received'].includes(t.type)), t => Number(t.amount), curOf);
  const totalOut = sumByCurrency(transactions.filter(t => ['expense', 'loan_given', 'emi_payment', 'goal_contribution'].includes(t.type)), t => Number(t.amount), curOf);

  return (
    <React.Fragment>
      <div className="page-content">
        <Container fluid>
          <BreadCrumb title="Transactions" pageTitle="Finance Portal" />

          <Row className="mb-4">
            <Col md={4}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Money In (This View)</p>
                      <h4 className="text-success"><CurrencyTotals totals={totalIn} primaryFirst /></h4>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-success-subtle rounded-circle fs-3"><i className="ri-arrow-down-circle-line text-success"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={4}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Money Out (This View)</p>
                      <h4 className="text-danger"><CurrencyTotals totals={totalOut} primaryFirst /></h4>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-danger-subtle rounded-circle fs-3"><i className="ri-arrow-up-circle-line text-danger"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={4}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Total Transactions</p>
                      <h4>{totalCount || transactions.length}</h4>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-info-subtle rounded-circle fs-3"><i className="ri-exchange-line text-info"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
          </Row>

          {filterTrip && tripSummary && (
            <Card className="border border-primary-subtle">
              <CardBody>
                <div className="d-flex justify-content-between align-items-start flex-wrap gap-3">
                  <div>
                    <p className="text-muted mb-1"><i className="ri-flight-takeoff-line me-1"></i>Trip spend — {filterTrip}</p>
                    <h3 className="text-primary mb-1"><CurrencyTotals totals={tripSummary.total} primaryFirst /></h3>
                    <small className="text-muted">
                      {tripSummary.count} expense{tripSummary.count === 1 ? '' : 's'}
                      {tripSummary.from && ` · ${new Date(tripSummary.from).toLocaleDateString('en-PK', { day: '2-digit', month: 'short' })} – ${new Date(tripSummary.to).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' })}`}
                    </small>
                  </div>
                  {tripSummary.byCategory.length > 0 && (
                    <div className="d-flex flex-wrap gap-2">
                      {tripSummary.byCategory.map(c => (
                        <div key={c.category} className="border rounded px-3 py-2">
                          <small className="text-muted d-block">{c.category}</small>
                          <span className="fw-semibold"><CurrencyTotals totals={c.total} inline /></span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader className="d-flex align-items-center justify-content-between flex-wrap gap-2">
              <h5 className="mb-0">Transaction History</h5>
              <div className="d-flex gap-2 flex-wrap">
                <Input type="select" style={{ width: 160 }} value={filterType} onChange={e => setFilterType(e.target.value)}>
                  <option value="">All Types</option>
                  {TRANSACTION_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </Input>
                <Input type="select" style={{ width: 160 }} value={filterAccount} onChange={e => setFilterAccount(e.target.value)}>
                  <option value="">All Accounts</option>
                  {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Input>
                <Input type="select" style={{ width: 160 }} value={filterCategory} onChange={e => setFilterCategory(e.target.value)}>
                  <option value="">All Categories</option>
                  {categories.map((c: string) => <option key={c} value={c}>{c}</option>)}
                </Input>
                {trips.length > 0 && (
                  <Input type="select" style={{ width: 160 }} value={filterTrip} onChange={e => setFilterTrip(e.target.value)}>
                    <option value="">All Trips</option>
                    {trips.map(t => <option key={t} value={t}>{t}</option>)}
                  </Input>
                )}
                <Button color="soft-success" onClick={() => setBulkOpen(true)} title="Add several transactions at once">
                  <i className="ri-stack-line me-1"></i> Bulk Add
                </Button>
                <Button color="success" onClick={toggleModal}>
                  <i className="ri-add-line me-1"></i> Add Transaction
                </Button>
              </div>
            </CardHeader>
            <CardBody>
              {loading ? (
                <div className="text-center py-5"><Spinner color="primary" /></div>
              ) : transactions.length === 0 ? (
                <div className="text-center py-5">
                  <i className="ri-exchange-line fs-1 text-muted"></i>
                  <p className="text-muted mt-2">No transactions yet.</p>
                  <Button color="success" onClick={toggleModal}>Add Transaction</Button>
                </div>
              ) : (
                <>
                <div className="table-responsive">
                  <Table className="table-hover table-nowrap mb-0">
                    <thead className="table-light">
                      <tr>
                        <th>Date</th>
                        <th>Type</th>
                        <th>Account</th>
                        <th>Category</th>
                        <th>Note</th>
                        <th className="text-end">Amount</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {transactions.map(tx => {
                        const isIn = ['income', 'reimbursement_received', 'loan_received'].includes(tx.type);
                        return (
                          <tr key={tx.id}>
                            <td>{new Date(tx.date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                            <td>
                              <Badge color={TYPE_COLORS[tx.type]} pill>{TRANSACTION_TYPES.find(t => t.value === tx.type)?.label || tx.type}</Badge>
                              {tx.is_personal === false && <Badge color="secondary" pill className="ms-1">Family</Badge>}
                              {tx.trip && (
                                <Badge color="primary" pill className="ms-1 bg-primary-subtle text-primary" style={{ cursor: 'pointer' }} onClick={() => setFilterTrip(tx.trip || '')} title="Show this trip">
                                  <i className="ri-flight-takeoff-line me-1"></i>{tx.trip}
                                </Badge>
                              )}
                            </td>
                            <td>{tx.accounts?.name || '—'}</td>
                            <td>{tx.category || '—'}</td>
                            <td className="text-muted">{tx.note || '—'}</td>
                            <td className={`text-end fw-semibold ${isIn ? 'text-success' : 'text-danger'}`}>
                              {isIn ? '+' : '-'}{formatCurrency(tx.amount, curOf(tx))}
                              {tx.to_amount != null && tx.to_account_id && (
                                <small className="d-block text-muted fw-normal">
                                  → {formatCurrency(tx.to_amount, accountCurrency(tx.to_account_id))} received
                                </small>
                              )}
                            </td>
                            <td className="text-end">
                              <button
                                className="btn btn-sm btn-ghost-secondary p-1 me-1"
                                title="Edit"
                                onClick={() => setEditTx(tx)}
                              >
                                <i className="ri-pencil-line fs-15"></i>
                              </button>
                              <button
                                className="btn btn-sm btn-ghost-primary p-1 me-1"
                                title={tx.trip ? 'Change trip' : 'Tag to a trip'}
                                onClick={() => openTagModal(tx)}
                              >
                                <i className="ri-flight-takeoff-line fs-15"></i>
                              </button>
                              <button
                                className="btn btn-sm btn-ghost-danger p-1"
                                title="Delete & reverse"
                                onClick={() => handleDeleteClick(tx)}
                              >
                                <i className="ri-delete-bin-line fs-15"></i>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                </div>
                {totalCount > PAGE_SIZE && (
                  <div className="d-flex justify-content-between align-items-center pt-3 px-1">
                    <small className="text-muted">
                      Showing {currentPage * PAGE_SIZE + 1}–{Math.min((currentPage + 1) * PAGE_SIZE, totalCount)} of {totalCount}
                    </small>
                    <div className="d-flex gap-2">
                      <Button size="sm" color="light" disabled={currentPage === 0} onClick={() => setCurrentPage(p => p - 1)}>
                        <i className="ri-arrow-left-s-line"></i> Prev
                      </Button>
                      <Button size="sm" color="light" disabled={(currentPage + 1) * PAGE_SIZE >= totalCount} onClick={() => setCurrentPage(p => p + 1)}>
                        Next <i className="ri-arrow-right-s-line"></i>
                      </Button>
                    </div>
                  </div>
                )}
                </>
              )}
            </CardBody>
          </Card>
        </Container>
      </div>

      <DeleteModal
        show={deleteModal}
        onDeleteClick={handleDeleteConfirm}
        onCloseClick={() => { setDeleteModal(false); setTxToDelete(null); }}
      />

      <BulkAddModal
        isOpen={bulkOpen}
        onClose={() => setBulkOpen(false)}
        accounts={accounts}
        categories={categories}
        people={peopleList}
        trips={trips}
        activeTrip={readActiveTrip()}
        recordTransaction={recordTransaction}
        onSaved={trip => {
          writeActiveTrip(trip);
          fetchTransactions();
          fetchAccounts();
          if (trip) { fetchTrips(); fetchTripSummary(filterTrip); }
        }}
      />

      <EditTransactionModal
        tx={editTx}
        onClose={() => setEditTx(null)}
        accounts={accounts}
        categories={categories}
        trips={trips}
        onSaved={() => {
          fetchTransactions();
          fetchAccounts();
          fetchTrips();
          fetchTripSummary(filterTrip);
        }}
      />

      {/* Tag-to-trip Modal */}
      <Modal isOpen={!!tagTx} toggle={() => setTagTx(null)} size="sm" centered>
        <ModalHeader toggle={() => setTagTx(null)}>Trip</ModalHeader>
        <ModalBody>
          {tagTx && (
            <p className="text-muted fs-13 mb-2">
              {formatCurrency(tagTx.amount, curOf(tagTx))} · {tagTx.category || tagTx.note || 'Transaction'}
            </p>
          )}
          <Input
            type="text" list="trip-options-tag" autoFocus
            placeholder="Trip name (empty = no trip)"
            value={tagValue}
            onChange={e => setTagValue(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') saveTag(); }}
          />
          <datalist id="trip-options-tag">
            {trips.map(t => <option key={t} value={t} />)}
          </datalist>
          <small className="text-muted">Only the tag changes — balances stay as they are.</small>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setTagTx(null)}>Cancel</Button>
          <Button color="primary" onClick={saveTag} disabled={tagSaving}>
            {tagSaving && <Spinner size="sm" className="me-2" />}Save
          </Button>
        </ModalFooter>
      </Modal>

      {/* Add Transaction Modal */}
      <Modal isOpen={modal} toggle={toggleModal} size="md" centered>
        <ModalHeader toggle={toggleModal}>Add Transaction</ModalHeader>
        <ModalBody>
          {error && <Alert color="danger">{error}</Alert>}
          <Form>
            <Row>
              <Col md={6}>
                <FormGroup>
                  <Label>Date <span className="text-danger">*</span></Label>
                  <Input type="date" name="date" value={validation.values.date} onChange={validation.handleChange} />
                </FormGroup>
              </Col>
              <Col md={6}>
                <FormGroup>
                  <Label>Amount{formCurrency && ` (${formCurrency})`} <span className="text-danger">*</span></Label>
                  <AmountInput
                    name="amount" currency={formCurrency}
                    value={validation.values.amount}
                    onChange={v => validation.setFieldValue('amount', v)} onBlur={validation.handleBlur}
                    invalid={validation.touched.amount && !!validation.errors.amount}
                  />
                  {validation.touched.amount && validation.errors.amount && <FormFeedback>{validation.errors.amount}</FormFeedback>}
                </FormGroup>
              </Col>
            </Row>

            <FormGroup>
              <Label>Transaction Type <span className="text-danger">*</span></Label>
              <Input type="select" name="type" value={validation.values.type} onChange={validation.handleChange}>
                {TRANSACTION_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Input>
            </FormGroup>

            {['loan_given', 'loan_received'].includes(txType) && (
              <FormGroup>
                <Label>{txType === 'loan_given' ? 'Lent To' : 'Borrowed From'} <span className="text-danger">*</span></Label>
                <Input
                  type="select"
                  value={loanPersonId}
                  onChange={e => {
                    const id = e.target.value;
                    setLoanPersonId(id);
                    setLoanPersonName(id && id !== '__other__' ? peopleList.find(p => p.id === id)?.name || '' : '');
                  }}
                >
                  <option value="">Select person...</option>
                  {peopleList.length > 0 && (
                    <optgroup label="Splits contacts">
                      {peopleList.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </optgroup>
                  )}
                  <option value="__other__">Someone else — type a name…</option>
                </Input>
                {loanPersonId === '__other__' && (
                  <Input
                    className="mt-2"
                    type="text"
                    placeholder={txType === 'loan_given' ? 'Who did you lend to?' : 'Who did you borrow from?'}
                    value={loanPersonName}
                    onChange={e => setLoanPersonName(e.target.value)}
                  />
                )}
                <small className="text-muted">
                  {loanPersonId && loanPersonId !== '__other__'
                    ? 'Saved in Transactions and Loans, and added to their Splits balance.'
                    : 'Pick a Splits contact to also show this loan in their Splits balance.'}
                </small>
              </FormGroup>
            )}

            <FormGroup>
              <Label>Account <span className="text-danger">*</span></Label>
              <Input
                type="select" name="account_id"
                value={validation.values.account_id}
                onChange={validation.handleChange} onBlur={validation.handleBlur}
                invalid={validation.touched.account_id && !!validation.errors.account_id}
              >
                <option value="">Select account...</option>
                {accounts
                  .filter(a => txType === 'atm_withdrawal' ? ['bank_savings', 'bank_current'].includes(a.type) : true)
                  .map(a => <option key={a.id} value={a.id}>{accountOptionLabel(a)}</option>)
                }
              </Input>
              {validation.touched.account_id && validation.errors.account_id && <FormFeedback>{validation.errors.account_id}</FormFeedback>}
            </FormGroup>

            {needsToAccount && (
              <FormGroup>
                <Label>{toAccountLabel[txType]} <span className="text-danger">*</span></Label>
                <Input
                  type="select" name="to_account_id"
                  value={validation.values.to_account_id}
                  onChange={validation.handleChange} onBlur={validation.handleBlur}
                  invalid={validation.touched.to_account_id && !!validation.errors.to_account_id}
                >
                  <option value="">Select account...</option>
                  {toAccountOptions.map(a => <option key={a.id} value={a.id}>{accountOptionLabel(a)}</option>)}
                </Input>
                {validation.touched.to_account_id && validation.errors.to_account_id && <FormFeedback>{validation.errors.to_account_id}</FormFeedback>}
              </FormGroup>
            )}

            {crossCurrency && (
              <FormGroup className="border rounded p-3 bg-light">
                <Label>Amount received ({curOf(selectedToAccount)}) <span className="text-danger">*</span></Label>
                <AmountInput
                  currency={curOf(selectedToAccount)} placeholder="0.00"
                  value={toAmount}
                  onChange={setToAmount}
                />
                <small className="text-muted d-block mt-1">
                  {formAmount > 0 && evalAmount(toAmount) > 0
                    ? <>You send <b>{formatCurrency(formAmount, curOf(selectedAccount))}</b> → you get <b>{formatCurrency(evalAmount(toAmount), curOf(selectedToAccount))}</b> · {rateHint}</>
                    : `${selectedAccount?.name} is in ${curOf(selectedAccount)} and ${selectedToAccount?.name} is in ${curOf(selectedToAccount)}. Enter what actually arrived — this records the rate you got.`}
                </small>
              </FormGroup>
            )}

            <FormGroup>
  <Label>Category</Label>
  <Input type="select" name="category" value={validation.values.category} onChange={validation.handleChange}>
    <option value="">Select category...</option>
    {categories.map((c: string) => <option key={c} value={c}>{c}</option>)}
  </Input>
</FormGroup>

            <FormGroup>
              <Label>Note / Description</Label>
              <Input
                type="textarea" name="note" rows={2}
                placeholder="e.g. Cocochan, BBQ Tonight, Kolachi..."
                value={validation.values.note}
                onChange={validation.handleChange}
              />
            </FormGroup>

            <FormGroup>
              <Label><i className="ri-flight-takeoff-line me-1"></i>Trip (optional)</Label>
              <Input
                type="text" list="trip-options"
                placeholder="e.g. UK Nov 2026 — leave empty if not travelling"
                value={tripInput}
                onChange={e => setTripInput(e.target.value)}
              />
              <datalist id="trip-options">
                {trips.map(t => <option key={t} value={t} />)}
              </datalist>
              <small className="text-muted">
                {tripInput.trim()
                  ? 'Saved as normal, and also counted in this trip\'s spend. Stays filled in for your next entries until you clear it.'
                  : 'Tag spending to a trip to see travel spend separately.'}
              </small>
            </FormGroup>

            {/* On-behalf-of toggle — all expense types */}
            {txType === 'expense' && (
              <div className="mt-2 mb-2">
                <div className="form-check form-switch">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="familyToggle"
                    checked={isFamilyTx}
                    onChange={e => { setIsFamilyTx(e.target.checked); setOnBehalfPerson(''); }}
                  />
                  <label className="form-check-label fw-semibold" htmlFor="familyToggle">
                    {accounts.find(a => a.id === validation.values.account_id)?.type === 'credit_card'
                      ? 'Not mine — someone else used the card'
                      : 'I paid this for someone else'}
                  </label>
                </div>
                {isFamilyTx && (
                  <div className="mt-2 border rounded p-2 bg-light">
                    <small className="text-muted d-block mb-2">
                      {accounts.find(a => a.id === validation.values.account_id)?.type === 'credit_card'
                        ? 'Card balance updates, excluded from your budget. Pick a person to track repayment in Splits.'
                        : 'Money leaves your account but is tracked as owed to you. Pick a person to recover from in Splits.'}
                    </small>
                    <Input
                      type="select"
                      value={onBehalfPerson}
                      onChange={e => setOnBehalfPerson(e.target.value)}
                      bsSize="sm"
                    >
                      <option value="">Who used the card? (optional)</option>
                      {peopleList.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Input>
                    {onBehalfPerson && (
                      <small className="text-success d-block mt-1">
                        Full amount will appear in {peopleList.find(p => p.id === onBehalfPerson)?.name}'s settlements.
                      </small>
                    )}
                    {!onBehalfPerson && (
                      <small className="text-muted d-block mt-1">
                        No person selected — won't appear in splits. <a href="/splits">Add contacts first</a> if needed.
                      </small>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Split Toggle — only for expenses */}
            {txType === 'expense' && (
              <div className="mt-2">
                <div className="form-check form-switch mb-2">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="splitToggle"
                    checked={splitEnabled}
                    onChange={e => {
                      setSplitEnabled(e.target.checked);
                      setSelectedPeople([]);
                    }}
                  />
                  <label className="form-check-label fw-semibold" htmlFor="splitToggle">
                    Split this expense?
                  </label>
                </div>

                {splitEnabled && (
                  <div className="border rounded p-3 bg-light">
                    <Label className="mb-2 fs-12">Who was there? (tap to select)</Label>
                    {peopleList.length === 0 ? (
                      <p className="text-muted fs-12 mb-0">
                        No contacts yet. <a href="/splits">Add people in Splits page</a> first.
                      </p>
                    ) : (
                      <>
                        <div className="d-flex flex-wrap gap-2 mb-3">
                          {peopleList.map(person => (
                            <span
                              key={person.id}
                              onClick={() => setSelectedPeople(prev =>
                                prev.includes(person.id)
                                  ? prev.filter(id => id !== person.id)
                                  : [...prev, person.id]
                              )}
                              className={`badge px-3 py-2 fs-12 ${selectedPeople.includes(person.id) ? 'bg-success' : 'bg-secondary'}`}
                              style={{ cursor: 'pointer' }}
                            >
                              {selectedPeople.includes(person.id) ? '✓ ' : ''}{person.name}
                            </span>
                          ))}
                        </div>

                        {selectedPeople.length > 0 && formAmount > 0 && (
                          <div className="bg-white rounded p-2 border">
                            <div className="d-flex justify-content-between">
                              <small className="text-muted">Total people (incl. you)</small>
                              <small className="fw-semibold">{selectedPeople.length + 1}</small>
                            </div>
                            <div className="d-flex justify-content-between">
                              <small className="text-muted">Per person share</small>
                              <small className="fw-semibold text-primary">
                                {formatCurrency(formAmount / (selectedPeople.length + 1), formCurrency)}
                              </small>
                            </div>
                            <div className="d-flex justify-content-between">
                              <small className="text-muted">To recover from others</small>
                              <small className="fw-semibold text-warning">
                                {formatCurrency(formAmount - (formAmount / (selectedPeople.length + 1)), formCurrency)}
                              </small>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
            {/* Recurring Toggle — the Recurring page handles income and expense rules */}
{['expense', 'income'].includes(txType) && (
<div className="mt-2">
  <div className="form-check form-switch mb-2">
    <input
      className="form-check-input"
      type="checkbox"
      id="recurringToggle"
      checked={recurringEnabled}
      onChange={e => setRecurringEnabled(e.target.checked)}
    />
    <label className="form-check-label fw-semibold" htmlFor="recurringToggle">
      Make this recurring?
    </label>
  </div>
  {recurringEnabled && (
    <div className="border rounded p-3 bg-light">
      <Row>
        <Col md={6}>
          <FormGroup className="mb-2">
            <Label className="fs-12">Frequency</Label>
            <Input type="select" value={recurringFrequency} onChange={e => setRecurringFrequency(e.target.value)}>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </Input>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup className="mb-2">
            <Label className="fs-12">Next Due Date</Label>
            <Input type="date" value={recurringStartDate} onChange={e => { setRecurringStartDate(e.target.value); setRecurringDateTouched(true); }} />
          </FormGroup>
        </Col>
      </Row>
      <small className="text-muted">This one is saved now. The next one shows on the Recurring page on its due date for you to confirm.</small>
    </div>
  )}
</div>
)}
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={toggleModal}>Cancel</Button>
          <Button color="success" onClick={() => validation.handleSubmit()} disabled={saving}>
            {saving && <Spinner size="sm" className="me-2" />}
            Save Transaction
          </Button>
        </ModalFooter>
      </Modal>
    </React.Fragment>
  );
};

export default Transactions;