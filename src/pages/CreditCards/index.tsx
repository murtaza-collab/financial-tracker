import React, { useEffect, useState } from 'react';
import { Container, Row, Col, Card, CardBody, CardHeader, Button, Modal, ModalHeader, ModalBody, ModalFooter, Form, FormGroup, Label, Input, Alert, Badge, Spinner, Progress, Table } from 'reactstrap';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, curOf, sumByCurrency, Totals } from '../../lib/currency';
import CurrencyTotals from '../../Components/Common/CurrencyTotals';
import BreadCrumb from '../../Components/Common/BreadCrumb';
import StatementRecon from './StatementRecon';

interface CreditCard {
  id: string; name: string; bank_name: string; balance: number;
  credit_limit: number; billing_date: number; due_date: number; last_four: string;
  currency?: string;
}
interface Bill {
  id: string; account_id: string; month: string; billing_date: string;
  due_date: string; status: string; total_amount: number;
  statement_amount: number; minimum_due: number; total_paid: number;
  currency?: string;
}
interface BillPayment {
  id: string; bill_id: string; amount: number; paid_date: string;
  account_id: string | null; note: string; accounts?: { name: string };
}

const getMonthKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

const getMonthLabel = (monthKey: string) => {
  const [year, month] = monthKey.split('-');
  return new Date(Number(year), Number(month) - 1).toLocaleDateString('en-PK', { month: 'long', year: 'numeric' });
};

const getDaysUntil = (dateStr: string) => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const due = new Date(dateStr); due.setHours(0, 0, 0, 0);
  return Math.ceil((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
};

const ordinal = (n: number) => {
  const s = ['th','st','nd','rd'];
  const v = n % 100;
  return n + (s[(v-20)%10] || s[v] || s[0]);
};

const CreditCards = () => {
  const { user } = useAuth();
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [payments, setPayments] = useState<Record<string, BillPayment[]>>({});
  const [payFromAccounts, setPayFromAccounts] = useState<any[]>([]);
  const [latestBillMonth, setLatestBillMonth] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState(getMonthKey(new Date()));
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [urgentBills, setUrgentBills] = useState<any[]>([]);

  // Modals
  const [statementModal, setStatementModal] = useState(false);
  const [paymentModal, setPaymentModal] = useState(false);
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Statement form
  const [stmtAmount, setStmtAmount] = useState('');
  const [stmtMinDue, setStmtMinDue] = useState('');
  const [stmtDueDate, setStmtDueDate] = useState('');
  const [stmtAlreadyPaid, setStmtAlreadyPaid] = useState('');
  const [stmtAlreadyPaidDate, setStmtAlreadyPaidDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [stmtAlreadyPaidNote, setStmtAlreadyPaidNote] = useState('');
  const [showAlreadyPaid, setShowAlreadyPaid] = useState(false);

  // Payment form
  const [payAmount, setPayAmount] = useState('');
  const [payAccount, setPayAccount] = useState('');
  const [payDate, setPayDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [payNote, setPayNote] = useState('');
  // account: from one of your accounts · other: someone else paid the card ·
  // sbs: the bank moved this part of the bill into an instalment plan
  const [payMode, setPayMode] = useState<'account' | 'other' | 'sbs'>('account');
  const payByOther = payMode !== 'account';

  // Reconciliation
  const [reconCard, setReconCard] = useState<CreditCard | null>(null);

  document.title = 'Credit Card Bills | Finance Portal';

  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(); d.setMonth(d.getMonth() - i);
    return getMonthKey(d);
  });

  const buildBillRow = (card: CreditCard, monthKey: string) => {
    const [year, month] = monthKey.split('-').map(Number);
    const billingDateObj = new Date(year, month - 1, card.billing_date);
    const dueDay = card.due_date;
    const dueMonth = dueDay < card.billing_date ? month : month - 1;
    const dueDateObj = new Date(year, dueMonth, dueDay);
    return {
      user_id: user?.id, account_id: card.id, month: monthKey,
      currency: curOf(card), // a bill is in its card's currency
      billing_date: billingDateObj.toLocaleDateString('en-CA'),
      due_date: dueDateObj.toLocaleDateString('en-CA'),
      status: 'pending', total_amount: 0,
      statement_amount: null, minimum_due: null, total_paid: 0,
    };
  };

  // Past months aren't auto-created — create the bill on demand when the user acts on it
  const ensureBill = async (card: CreditCard, bill?: Bill): Promise<Bill | null> => {
    if (bill) return bill;
    const { data, error: err } = await supabase
      .from('bills').insert(buildBillRow(card, selectedMonth)).select().single();
    if (err || !data) {
      alert(`Could not create bill for ${getMonthLabel(selectedMonth)}: ${err?.message || 'unknown error'}`);
      return null;
    }
    setBills(prev => [...prev, data]);
    return data;
  };

  const fetchData = async (silent = false) => {
    if (!silent) setLoading(true);

    // Fetch cards and bank accounts in parallel
    const [{ data: cardData }, { data: bankData }] = await Promise.all([
      supabase.from('accounts').select('*').eq('user_id', user?.id).eq('type', 'credit_card').eq('is_archived', false).order('name', { ascending: true }),
      supabase.from('accounts').select('id, name, balance, type, credit_limit, currency').eq('user_id', user?.id).eq('is_archived', false).in('type', ['bank_savings', 'bank_current', 'cash', 'custom_wallet', 'credit_card']).order('name', { ascending: true }),
    ]);

    if (cardData) {
      setCards(cardData);

      // Auto-create missing bills for current month — all cards checked in parallel
      const now = new Date();
      const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

      if (selectedMonth === currentMonthKey) {
        await Promise.all(cardData.map(async (card) => {
          const { data: existing } = await supabase
            .from('bills').select('id').eq('account_id', card.id).eq('month', selectedMonth).single();
          if (!existing) {
            await supabase.from('bills').insert(buildBillRow(card, selectedMonth));
          }
        }));
      }
    }

    const { data: billData } = await supabase
      .from('bills').select('*')
      .eq('user_id', user?.id).eq('month', selectedMonth)
      .order('due_date', { ascending: true });

    if (billData) {
      setBills(billData);

      // Fetch all payments in one batched query instead of one per bill
      const billIds = billData.map(b => b.id);
      if (billIds.length > 0) {
        const { data: allPmts } = await supabase
          .from('bill_payments').select('*, accounts!bill_payments_account_id_fkey(name)')
          .in('bill_id', billIds).order('paid_date', { ascending: true });
        const paymentsMap: Record<string, BillPayment[]> = {};
        (allPmts || []).forEach(p => {
          if (!paymentsMap[p.bill_id]) paymentsMap[p.bill_id] = [];
          paymentsMap[p.bill_id].push(p);
        });
        setPayments(paymentsMap);
      } else {
        setPayments({});
      }
    }

    if (bankData) setPayFromAccounts(bankData);

    // Track latest bill month per card (to detect rolled-over old bills).
    // Only bills with an entered statement count — an empty placeholder for the
    // current month shouldn't mark last month's unpaid bill as rolled over.
    const { data: allBills } = await supabase
      .from('bills').select('account_id, month, statement_amount').eq('user_id', user?.id);
    const latestMap: Record<string, string> = {};
    (allBills || []).filter(b => (b.statement_amount || 0) > 0).forEach(b => {
      if (!latestMap[b.account_id] || b.month > latestMap[b.account_id])
        latestMap[b.account_id] = b.month;
    });
    setLatestBillMonth(latestMap);

    // Urgent bills — due within 5 days or overdue, not fully paid (all months)
    // Fetch all unpaid bills, then keep only the most recent per card
    // (older months are rolled into current outstanding — only latest matters)
    const in5Days = new Date(); in5Days.setDate(in5Days.getDate() + 5);
    const { data: urgentData } = await supabase
      .from('bills')
      .select('*, accounts(name, currency)')
      .eq('user_id', user?.id)
      .neq('status', 'paid')
      .lte('due_date', in5Days.toLocaleDateString('en-CA'))
      .order('due_date', { ascending: false });

    // Only show urgent bills for active (non-archived) credit cards
    const activeCardIds = new Set((cardData || []).map((c: any) => c.id));
    const seen = new Set<string>();
    // Skip empty placeholder bills (no statement yet) so they don't hide a real unpaid one
    const deduped = (urgentData || [])
      .filter(b => activeCardIds.has(b.account_id))
      .filter(b => (b.statement_amount || 0) > 0)
      .filter(b => {
        if (seen.has(b.account_id)) return false;
        seen.add(b.account_id);
        return true;
      });
    setUrgentBills(deduped);

    setLoading(false);
  };

  useEffect(() => { fetchData(); setStatusFilter(null); }, [selectedMonth]); // eslint-disable-line react-hooks/exhaustive-deps

  // Open statement modal
  const openStatementModal = (bill: Bill) => {
    setSelectedBill(bill);
    setStmtAmount(bill.statement_amount ? String(bill.statement_amount) : '');
    setStmtMinDue(bill.minimum_due ? String(bill.minimum_due) : '');
    setStmtDueDate(bill.due_date ? bill.due_date : '');
    setStmtAlreadyPaid('');
    setStmtAlreadyPaidDate(new Date().toLocaleDateString('en-CA'));
    setStmtAlreadyPaidNote('');
    setShowAlreadyPaid(false);
    setError('');
    setStatementModal(true);
  };

  // Save statement details
  const handleSaveStatement = async () => {
    if (!selectedBill || !stmtAmount) {
      setError('Please enter statement amount');
      return;
    }
    setSaving(true);
    try {
      const stmtAmt = Number(stmtAmount);
      const minDue = Number(stmtMinDue) || 0;
      const prePaid = showAlreadyPaid ? (Number(stmtAlreadyPaid) || 0) : 0;

      // Combine any existing total_paid with the newly entered pre-paid amount
      const existingPaid = selectedBill.total_paid || 0;
      const newTotalPaid = existingPaid + prePaid;
      const newStatus = newTotalPaid >= stmtAmt ? 'paid' : newTotalPaid > 0 ? 'partial' : 'pending';

      await supabase.from('bills').update({
        statement_amount: stmtAmt,
        minimum_due: minDue,
        due_date: stmtDueDate,
        total_amount: stmtAmt,
        total_paid: newTotalPaid,
        status: newStatus,
      }).eq('id', selectedBill.id);

      // Log the pre-existing payment as a record — NO balance adjustment
      // (bank and card balances already reflect this payment since user entered current balances)
      if (prePaid > 0) {
        await supabase.from('bill_payments').insert({
          bill_id: selectedBill.id,
          user_id: user?.id,
          amount: prePaid,
          paid_date: stmtAlreadyPaidDate,
          account_id: null,
          note: stmtAlreadyPaidNote || 'Paid before adding to app',
        });
      }

      setStatementModal(false);
      fetchData(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // Open payment modal
  const openPaymentModal = (bill: Bill) => {
    setSelectedBill(bill);
    const remaining = (bill.statement_amount || 0) - (bill.total_paid || 0);
    setPayAmount(remaining > 0 ? String(remaining) : '');
    setPayAccount('');
    setPayDate(new Date().toLocaleDateString('en-CA'));
    setPayNote('');
    setPayMode('account');
    setError('');
    setPaymentModal(true);
  };

  // Log a payment
  const handleLogPayment = async () => {
    if (!selectedBill || !payAmount || !payDate) {
      setError('Please fill all required fields');
      return;
    }
    if (!payByOther && !payAccount) {
      setError('Please select an account to pay from');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const amount = Number(payAmount);

      const { data: freshCard } = await supabase
        .from('accounts').select('balance, name').eq('id', selectedBill.account_id).single();

      if (!payByOther) {
        const { data: freshPayFrom } = await supabase
          .from('accounts').select('balance, type').eq('id', payAccount).single();

        const isPayingWithCard = freshPayFrom?.type === 'credit_card';

        if (!isPayingWithCard && (!freshPayFrom || freshPayFrom.balance < amount)) {
          setError('Insufficient balance in selected account');
          setSaving(false);
          return;
        }

        // Log bill payment record
        await supabase.from('bill_payments').insert({
          bill_id: selectedBill.id,
          user_id: user?.id,
          amount,
          paid_date: payDate,
          account_id: payAccount,
          note: payNote || null,
        });

        // Create transaction
        await supabase.from('transactions').insert({
          user_id: user?.id,
          date: new Date(payDate).toISOString(),
          amount,
          type: 'credit_card_payment',
          account_id: payAccount,
          to_account_id: selectedBill.account_id,
          currency: billCurrency,
          category: 'Credit Card Payment',
          note: payNote || `${freshCard?.name} payment - ${getMonthLabel(selectedBill.month)}`,
        });

        // Debit paying account (credit card outstanding increases, others decrease)
        const newPayFromBalance = isPayingWithCard
          ? (freshPayFrom.balance + amount)
          : (freshPayFrom!.balance - amount);
        await supabase.from('accounts')
          .update({ balance: newPayFromBalance })
          .eq('id', payAccount);
      } else {
        // Third-party payment or SBS — only log the payment record, no bank debit, no transaction
        const noteWithMarker = `${payMode === 'sbs' ? '[sbs]' : '[ext]'} ${payNote || ''}`.trim();
        await supabase.from('bill_payments').insert({
          bill_id: selectedBill.id,
          user_id: user?.id,
          amount,
          paid_date: payDate,
          account_id: null,
          note: noteWithMarker,
        });
      }

      // Reduce card outstanding (allow negative = credit/overpaid balance).
      // Not for SBS: the converted amount is still owed on the card, now through
      // the instalment plan, so the outstanding stays as is.
      if (payMode !== 'sbs') {
        const newCardBalance = (freshCard?.balance || 0) - amount;
        await supabase.from('accounts')
          .update({ balance: newCardBalance })
          .eq('id', selectedBill.account_id);
      }

      // Recalculate total_paid from bill_payments table directly
      const { data: allPayments } = await supabase
        .from('bill_payments')
        .select('amount')
        .eq('bill_id', selectedBill.id);

      const newTotalPaid = (allPayments || []).reduce((s, p) => s + Number(p.amount), 0);
      const stmtAmt = selectedBill.statement_amount || 0;
      const newStatus = stmtAmt > 0
        ? (newTotalPaid >= stmtAmt ? 'paid' : 'partial')
        : 'partial';

      await supabase.from('bills').update({
        total_paid: newTotalPaid,
        status: newStatus,
      }).eq('id', selectedBill.id);

      setPaymentModal(false);
      fetchData(true);
    } catch (err: any) {
      setError(err.message || 'Payment failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePayment = async (payment: BillPayment, bill: Bill) => {
    if (!window.confirm('Remove this payment? Balances will be reversed.')) return;
    try {
      const amount = Number(payment.amount);

      // Determine if this payment affected account balances
      const isExternalPayment = !payment.account_id && payment.note?.startsWith('[ext]');
      const isRealPayment = !!payment.account_id;

      if (isRealPayment) {
        // Reverse paying account: credit cards decrease back, others increase back
        const { data: freshPayFrom } = await supabase.from('accounts').select('balance, type').eq('id', payment.account_id).single();
        if (freshPayFrom) {
          const reversed = freshPayFrom.type === 'credit_card'
            ? freshPayFrom.balance - amount
            : freshPayFrom.balance + amount;
          await supabase.from('accounts').update({ balance: reversed }).eq('id', payment.account_id);
        }
      }
      if (isRealPayment || isExternalPayment) {
        // Reverse card outstanding reduction
        const { data: freshCard } = await supabase.from('accounts').select('balance').eq('id', bill.account_id).single();
        if (freshCard) {
          await supabase.from('accounts').update({ balance: freshCard.balance + amount }).eq('id', bill.account_id);
        }
      }

      await supabase.from('bill_payments').delete().eq('id', payment.id);

      // Also delete the linked transaction (credit_card_payment for this bill) — just
      // one, preferring the same date, so other payments of the same amount survive
      if (isRealPayment) {
        const { data: matches } = await supabase.from('transactions')
          .select('id, date')
          .eq('account_id', payment.account_id)
          .eq('to_account_id', bill.account_id)
          .eq('type', 'credit_card_payment')
          .eq('amount', amount);
        const linked = matches?.find(t => t.date?.slice(0, 10) === payment.paid_date) ?? matches?.[0];
        if (linked) await supabase.from('transactions').delete().eq('id', linked.id);
      }

      const { data: remaining } = await supabase.from('bill_payments').select('amount').eq('bill_id', bill.id);
      const newTotalPaid = (remaining || []).reduce((s: number, p: any) => s + Number(p.amount), 0);
      const stmtAmt = bill.statement_amount || 0;
      const newStatus = stmtAmt > 0
        ? (newTotalPaid >= stmtAmt ? 'paid' : newTotalPaid > 0 ? 'partial' : 'pending')
        : (newTotalPaid > 0 ? 'partial' : 'pending');

      await supabase.from('bills').update({ total_paid: newTotalPaid, status: newStatus }).eq('id', bill.id);

      fetchData(true);
    } catch (err: any) {
      alert(err.message || 'Failed to remove payment');
    }
  };

  // One total per currency — cards in different currencies are never added
  const totalOutstanding: Totals = sumByCurrency(cards, c => Number(c.balance), curOf);
  const totalLimit: Totals = sumByCurrency(cards, c => Number(c.credit_limit), curOf);
  const outstandingSum = Object.values(totalOutstanding).reduce((a, b) => a + b, 0);
  const singleCurrency = Object.keys(totalLimit).length <= 1;
  const limitSum = Object.values(totalLimit).reduce((a, b) => a + b, 0);
  // A bill (and its payments) is in its card's currency
  const billCurrency = curOf(cards.find(c => c.id === selectedBill?.account_id) || selectedBill);
  const paidBills = bills.filter(b => b.status === 'paid').length;
  const partialBills = bills.filter(b => b.status === 'partial').length;
  const pendingBills = bills.filter(b => b.status === 'pending').length;

  const filteredCards = statusFilter
    ? cards.filter(card => {
        const bill = bills.find(b => b.account_id === card.id);
        return (bill?.status || 'pending') === statusFilter;
      })
    : cards;

  const toggleFilter = (status: string) =>
    setStatusFilter(prev => (prev === status ? null : status));

  const getStatusColor = (status: string) => {
    if (status === 'paid') return 'success';
    if (status === 'partial') return 'warning';
    return 'danger';
  };

  return (
    <React.Fragment>
      <div className="page-content">
        <Container fluid>
          <BreadCrumb title="Credit Card Bills" pageTitle="Finance Portal" />

          {/* Urgent due-date banner */}
          {urgentBills.length > 0 && (
            <div className="mb-4">
              <div className="alert alert-warning border-warning p-3 mb-0">
                <div className="d-flex align-items-center gap-2 mb-2">
                  <i className="ri-alarm-warning-fill fs-16 text-warning"></i>
                  <strong className="text-warning">Bills Due Soon</strong>
                </div>
                <div className="d-flex flex-wrap gap-2">
                  {urgentBills.map(b => {
                    const days = getDaysUntil(b.due_date);
                    const rem = Math.max(0, (b.statement_amount || 0) - (b.total_paid || 0));
                    const isOverdue = days < 0;
                    return (
                      <div key={b.id} className={`d-flex align-items-center gap-1 px-3 py-2 rounded border ${isOverdue ? 'bg-danger-subtle border-danger' : 'bg-warning-subtle border-warning'}`} style={{ fontSize: 12 }}>
                        <i className={`ri-bank-card-line ${isOverdue ? 'text-danger' : 'text-warning'}`}></i>
                        <strong>{b.accounts?.name}</strong>
                        <span className="text-muted fst-italic">({getMonthLabel(b.month)})</span>
                        <span className="text-muted">•</span>
                        <span className={isOverdue ? 'text-danger fw-semibold' : 'text-warning fw-semibold'}>
                          {isOverdue ? `Overdue ${Math.abs(days)}d` : days === 0 ? 'Due today!' : `Due in ${days}d`}
                        </span>
                        {rem > 0 && <><span className="text-muted">•</span><span className="text-danger">{formatCurrency(rem, b.accounts?.currency || curOf(b))} left</span></>}
                        <span className="text-muted">•</span>
                        <Badge color={b.status === 'partial' ? 'warning' : 'danger'} pill className="fs-11">{b.status === 'partial' ? 'Partial' : 'Pending'}</Badge>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <Row className="mb-4">
            <Col md={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Total Outstanding</p>
                      <h4 className="text-danger"><CurrencyTotals totals={totalOutstanding} primaryFirst /></h4>
                      <small className="text-muted">of <CurrencyTotals totals={totalLimit} inline /> limit</small>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-danger-subtle rounded-circle fs-3"><i className="ri-bank-card-line text-danger"></i></span></div>
                  </div>
                  {singleCurrency && limitSum > 0 && <Progress value={(outstandingSum / limitSum) * 100} color="danger" className="mt-2" style={{ height: 4 }} />}
                </CardBody>
              </Card>
            </Col>
            <Col md={3} style={{ cursor: 'pointer' }} onClick={() => toggleFilter('paid')}>
              <Card className={`card-animate ${statusFilter === 'paid' ? 'border-success border-2' : ''}`}>
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Fully Paid {statusFilter === 'paid' && <Badge color="success" pill className="ms-1 fs-10">filter on</Badge>}</p>
                      <h4 className="text-success">{paidBills}</h4>
                    </div>
                    <div className="avatar-sm"><span className={`avatar-title ${statusFilter === 'paid' ? 'bg-success' : 'bg-success-subtle'} rounded-circle fs-3`}><i className={`ri-checkbox-circle-line ${statusFilter === 'paid' ? 'text-white' : 'text-success'}`}></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={3} style={{ cursor: 'pointer' }} onClick={() => toggleFilter('partial')}>
              <Card className={`card-animate ${statusFilter === 'partial' ? 'border-warning border-2' : ''}`}>
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Partially Paid {statusFilter === 'partial' && <Badge color="warning" pill className="ms-1 fs-10">filter on</Badge>}</p>
                      <h4 className="text-warning">{partialBills}</h4>
                    </div>
                    <div className="avatar-sm"><span className={`avatar-title ${statusFilter === 'partial' ? 'bg-warning' : 'bg-warning-subtle'} rounded-circle fs-3`}><i className={`ri-time-line ${statusFilter === 'partial' ? 'text-white' : 'text-warning'}`}></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={3} style={{ cursor: 'pointer' }} onClick={() => toggleFilter('pending')}>
              <Card className={`card-animate ${statusFilter === 'pending' ? 'border-danger border-2' : ''}`}>
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Pending {statusFilter === 'pending' && <Badge color="danger" pill className="ms-1 fs-10">filter on</Badge>}</p>
                      <h4 className="text-danger">{pendingBills}</h4>
                    </div>
                    <div className="avatar-sm"><span className={`avatar-title ${statusFilter === 'pending' ? 'bg-danger' : 'bg-danger-subtle'} rounded-circle fs-3`}><i className={`ri-error-warning-line ${statusFilter === 'pending' ? 'text-white' : 'text-danger'}`}></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
          </Row>

          {/* Month Selector */}
          <Card className="mb-4">
            <CardBody className="py-2">
              <div className="d-flex gap-2 flex-wrap">
                {months.map(m => (
                  <Button key={m} size="sm" color={selectedMonth === m ? 'success' : 'light'} onClick={() => setSelectedMonth(m)}>
                    {getMonthLabel(m)}
                  </Button>
                ))}
              </div>
            </CardBody>
          </Card>

          {loading ? (
            <div className="text-center py-5"><Spinner color="primary" /></div>
          ) : cards.length === 0 ? (
            <Card><CardBody className="text-center py-5">
              <i className="ri-bank-card-line fs-1 text-muted"></i>
              <p className="text-muted mt-2">No credit cards added yet.</p>
            </CardBody></Card>
          ) : (
            <>
            {statusFilter && (
              <div className="d-flex align-items-center gap-2 mb-3">
                <span className="text-muted fs-13">Showing:</span>
                <Badge color={statusFilter === 'paid' ? 'success' : statusFilter === 'partial' ? 'warning' : 'danger'} className="px-3 py-2 fs-12">
                  {statusFilter === 'paid' ? '✓ Fully Paid' : statusFilter === 'partial' ? '⟳ Partially Paid' : '○ Pending'}
                </Badge>
                <button className="btn btn-sm btn-ghost-secondary py-1 px-2 fs-12" onClick={() => setStatusFilter(null)}>
                  <i className="ri-close-line me-1"></i>Clear filter
                </button>
              </div>
            )}
            {filteredCards.length === 0 && (
              <Card><CardBody className="text-center py-4 text-muted">No bills match this filter.</CardBody></Card>
            )}
            {filteredCards.map(card => {
              const bill = bills.find(b => b.account_id === card.id);
              const billPayments = bill ? (payments[bill.id] || []) : [];
              const daysUntil = bill?.due_date ? getDaysUntil(bill.due_date) : null;
              const utilization = card.credit_limit > 0 ? (card.balance / card.credit_limit) * 100 : 0;
              const stmtAmt = bill?.statement_amount || 0;
              const totalPaid = bill?.total_paid || 0;
              const remaining = Math.max(0, stmtAmt - totalPaid);
              const paidPct = stmtAmt > 0 ? Math.min(100, (totalPaid / stmtAmt) * 100) : 0;

              // A bill is "rolled over" only if it had a real statement amount AND is pending/partial
              // with a newer month's bill existing. Empty placeholder bills are NOT rolled over.
              const isRolledOver = bill
                && (bill.statement_amount || 0) > 0
                && (bill.status === 'pending' || bill.status === 'partial')
                && latestBillMonth[card.id]
                && latestBillMonth[card.id] > selectedMonth;

              return (
                <Card key={card.id} className={`mb-4 border ${isRolledOver ? 'opacity-75' : ''}`}>
                  <CardHeader className="d-flex justify-content-between align-items-center">
                    <div className="d-flex align-items-center gap-3">
                      <div>
                        <h5 className="mb-0">{card.name}</h5>
                        <small className="text-muted">{card.bank_name} •••• {card.last_four} — Bills {ordinal(card.billing_date)}, Due {ordinal(card.due_date)} every month</small>
                      </div>
                    </div>
                    <div className="d-flex align-items-center gap-2">
                      <Button color="soft-info" size="sm" onClick={() => setReconCard(card)}>
                        <i className="ri-file-search-line me-1"></i>Reconcile
                      </Button>
                      {isRolledOver ? (
                        <Badge color="secondary" pill className="fs-12 px-3 py-2" title="Unpaid balance carried into next billing cycle">
                          ↪ Rolled Over
                        </Badge>
                      ) : (
                        <Badge color={getStatusColor(bill?.status || 'pending')} pill className="fs-12 px-3 py-2">
                          {bill?.status === 'paid' ? '✓ Fully Paid' : bill?.status === 'partial' ? '⟳ Partially Paid' : '○ Pending'}
                        </Badge>
                      )}
                    </div>
                  </CardHeader>
                  <CardBody>
                    <Row>
                      {/* Left — Card info */}
                      <Col md={4} className="border-end">
                        <p className="text-muted mb-1 fs-12">{card.balance < 0 ? 'Credit Balance (Overpaid)' : 'Current Outstanding (Card Balance)'}</p>
                        <h4 className={card.balance < 0 ? 'text-success' : 'text-danger'}>{formatCurrency(Math.abs(card.balance), curOf(card))}{card.balance < 0 ? ' CR' : ''}</h4>
                        <Progress value={Math.max(0, utilization)} color={utilization > 80 ? 'danger' : utilization > 60 ? 'warning' : 'success'} style={{ height: 6 }} className="mb-1" />
                        <small className="text-muted">{Math.max(0, utilization).toFixed(1)}% of {formatCurrency(card.credit_limit, curOf(card))} utilized</small>
                        {card.credit_limit > 0 && (
                          <div className="mt-2">
                            <p className="text-muted mb-0 fs-12">Available Limit</p>
                            <h5 className="text-success mb-0">{formatCurrency(card.credit_limit - card.balance, curOf(card))}</h5>
                          </div>
                        )}

                        {daysUntil !== null && bill?.due_date && bill.status !== 'paid' && (
                          <div className={`mt-3 p-2 rounded bg-${daysUntil < 0 ? 'danger' : daysUntil <= 3 ? 'warning' : 'info'}-subtle`}>
                            <small className={`text-${daysUntil < 0 ? 'danger' : daysUntil <= 3 ? 'warning' : 'info'} fw-semibold`}>
                              {daysUntil < 0 ? `Overdue by ${Math.abs(daysUntil)} days` : daysUntil === 0 ? 'Due Today!' : `Due in ${daysUntil} days`}
                              {' — '}{new Date(bill.due_date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' })}
                            </small>
                          </div>
                        )}
                      </Col>

                      {/* Middle — Statement info */}
                      <Col md={4} className="border-end">
                        <p className="text-muted mb-2 fs-12">Statement — {getMonthLabel(selectedMonth)}</p>
                        {stmtAmt > 0 ? (
                          <>
                            <div className="d-flex justify-content-between mb-1">
                              <span className="text-muted fs-12">Statement Amount</span>
                              <span className="fw-semibold">{formatCurrency(stmtAmt, curOf(card))}</span>
                            </div>
                            {bill?.minimum_due ? (
                              <div className="d-flex justify-content-between mb-1">
                                <span className="text-muted fs-12">Minimum Due</span>
                                <span className="fw-semibold text-warning">{formatCurrency(bill.minimum_due, curOf(card))}</span>
                              </div>
                            ) : null}
                            <div className="d-flex justify-content-between mb-1">
                              <span className="text-muted fs-12">Total Paid</span>
                              <span className="fw-semibold text-success">{formatCurrency(totalPaid, curOf(card))}</span>
                            </div>
                            <div className="d-flex justify-content-between mb-2">
                              <span className="text-muted fs-12">Remaining</span>
                              <span className={`fw-semibold ${remaining > 0 ? 'text-danger' : 'text-success'}`}>{formatCurrency(remaining, curOf(card))}</span>
                            </div>
                            <Progress value={paidPct} color={paidPct >= 100 ? 'success' : paidPct > 50 ? 'warning' : 'danger'} style={{ height: 8 }} className="mb-1" />
                            <small className="text-muted">{paidPct.toFixed(0)}% paid</small>
                          </>
                        ) : (
                          <div className="text-center py-3">
                            <p className="text-muted mb-2 fs-12">Statement not entered yet</p>
                            <Button color="soft-primary" size="sm" onClick={async () => { const b = await ensureBill(card, bill); if (b) openStatementModal(b); }}>
                              <i className="ri-file-list-line me-1"></i> Enter Statement
                            </Button>
                          </div>
                        )}
                        {stmtAmt > 0 && (
                          <Button color="soft-secondary" size="sm" className="mt-2 w-100" onClick={async () => { const b = await ensureBill(card, bill); if (b) openStatementModal(b); }}>
                            <i className="ri-edit-line me-1"></i> Edit Statement
                          </Button>
                        )}
                      </Col>

                      {/* Right — Payments */}
                      <Col md={4}>
                        <div className="d-flex justify-content-between align-items-center mb-2">
                          <p className="text-muted mb-0 fs-12">Payments Made</p>
                          <Button color="success" size="sm" onClick={async () => { const b = await ensureBill(card, bill); if (b) openPaymentModal(b); }}>
                            <i className="ri-add-line me-1"></i> Add Payment
                          </Button>
                        </div>
                        {billPayments.length === 0 ? (
                          <p className="text-muted fs-12 text-center py-2">No payments yet</p>
                        ) : (
                          <div className="table-responsive">
                            <Table size="sm" className="mb-0">
                              <thead><tr>
                                <th className="fs-12">Date</th>
                                <th className="fs-12">From</th>
                                <th className="fs-12 text-end">Amount</th>
                                <th></th>
                              </tr></thead>
                              <tbody>
                                {billPayments.map(p => (
                                  <tr key={p.id}>
                                    <td className="fs-12">{new Date(p.paid_date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short' })}</td>
                                    <td className="fs-12 text-muted">
                                      {p.accounts?.name
                                        ? p.accounts.name
                                        : p.note?.startsWith('[ext]')
                                          ? <span className="text-info fst-italic">Third-party</span>
                                        : p.note?.startsWith('[sbs]')
                                          ? <span className="text-warning fst-italic">Instalment plan (SBS)</span>
                                          : <span className="text-muted fst-italic">pre-existing</span>}
                                    </td>
                                    <td className="fs-12 text-end text-success fw-semibold">{formatCurrency(p.amount, curOf(card))}</td>
                                    <td className="text-end">
                                      <button
                                        className="btn btn-sm btn-ghost-danger p-0 px-1"
                                        title="Remove payment"
                                        onClick={() => bill && handleDeletePayment(p, bill)}
                                      >
                                        <i className="ri-delete-bin-line"></i>
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </Table>
                          </div>
                        )}
                        {bill && bill.status !== 'paid' && stmtAmt === 0 && billPayments.length === 0 && (
                          <p className="text-muted fs-12 text-center">No statement yet — you can still log pre-payments</p>
                        )}
                      </Col>
                    </Row>
                  </CardBody>
                </Card>
              );
            })}
            </>
          )}
        </Container>
      </div>

      {/* Statement Modal */}
      <Modal isOpen={statementModal} toggle={() => setStatementModal(false)} centered>
        <ModalHeader toggle={() => setStatementModal(false)}>
          Enter Statement Details
        </ModalHeader>
        <ModalBody>
          {error && <Alert color="danger">{error}</Alert>}
          {selectedBill && (
            <div className="mb-3 p-2 bg-light rounded">
              <small className="text-muted">{cards.find(c => c.id === selectedBill.account_id)?.name} — {getMonthLabel(selectedBill.month)}</small>
            </div>
          )}
          <Form>
            <FormGroup>
              <Label>Statement Amount ({billCurrency}) <span className="text-danger">*</span></Label>
              <Input type="number" value={stmtAmount} onChange={e => setStmtAmount(e.target.value)} placeholder="Total bill amount from statement" />
            </FormGroup>
            <FormGroup>
              <Label>Minimum Due ({billCurrency})</Label>
              <Input type="number" value={stmtMinDue} onChange={e => setStmtMinDue(e.target.value)} placeholder="Minimum payment required" />
            </FormGroup>
            <FormGroup>
              <Label>Due Date</Label>
              <Input type="date" value={stmtDueDate} onChange={e => setStmtDueDate(e.target.value)} />
            </FormGroup>

            {/* Already paid section — only shown on first entry (no existing payments) */}
            {selectedBill && (selectedBill.total_paid || 0) === 0 && (
              <div className="mt-3 border rounded p-3">
                <div className="form-check form-switch mb-2">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="alreadyPaidToggle"
                    checked={showAlreadyPaid}
                    onChange={e => setShowAlreadyPaid(e.target.checked)}
                  />
                  <label className="form-check-label fw-semibold fs-13" htmlFor="alreadyPaidToggle">
                    Already paid some/all before adding this?
                  </label>
                </div>
                {showAlreadyPaid && (
                  <div className="bg-light rounded p-2">
                    <div className="alert alert-info py-2 px-3 mb-2 fs-12">
                      Bank and card balances <strong>won't change</strong> — your current balances already reflect this payment.
                    </div>
                    <Row>
                      <Col md={6}>
                        <FormGroup className="mb-2">
                          <Label className="fs-12">Amount Paid ({billCurrency})</Label>
                          <Input type="number" value={stmtAlreadyPaid} onChange={e => setStmtAlreadyPaid(e.target.value)} placeholder="0" />
                        </FormGroup>
                      </Col>
                      <Col md={6}>
                        <FormGroup className="mb-2">
                          <Label className="fs-12">Payment Date</Label>
                          <Input type="date" value={stmtAlreadyPaidDate} onChange={e => setStmtAlreadyPaidDate(e.target.value)} />
                        </FormGroup>
                      </Col>
                    </Row>
                    <FormGroup className="mb-0">
                      <Label className="fs-12">Note (optional)</Label>
                      <Input type="text" value={stmtAlreadyPaidNote} onChange={e => setStmtAlreadyPaidNote(e.target.value)} placeholder="e.g. Paid via mobile banking on 20 Apr" />
                    </FormGroup>
                  </div>
                )}
              </div>
            )}
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setStatementModal(false)}>Cancel</Button>
          <Button color="success" onClick={handleSaveStatement} disabled={saving}>
            {saving && <Spinner size="sm" className="me-2" />}
            Save Statement
          </Button>
        </ModalFooter>
      </Modal>

      {/* Statement Reconciliation Modal */}
      {reconCard && (
        <StatementRecon
          card={reconCard}
          userId={user?.id || ''}
          onClose={() => setReconCard(null)}
          onDone={() => { setReconCard(null); fetchData(true); }}
        />
      )}

      {/* Payment Modal */}
      <Modal isOpen={paymentModal} toggle={() => setPaymentModal(false)} centered>
        <ModalHeader toggle={() => setPaymentModal(false)}>
          Log Payment
        </ModalHeader>
        <ModalBody>
          {error && <Alert color="danger">{error}</Alert>}
          {selectedBill && (
            <div className="mb-3 p-2 bg-light rounded">
              {selectedBill.statement_amount > 0 ? (
                <>
                  <div className="d-flex justify-content-between">
                    <small className="text-muted">Statement</small>
                    <small className="fw-semibold">{formatCurrency(selectedBill.statement_amount, billCurrency)}</small>
                  </div>
                  <div className="d-flex justify-content-between">
                    <small className="text-muted">Paid so far</small>
                    <small className="fw-semibold text-success">{formatCurrency(selectedBill.total_paid, billCurrency)}</small>
                  </div>
                  <div className="d-flex justify-content-between">
                    <small className="text-muted">Remaining</small>
                    <small className="fw-semibold text-danger">{formatCurrency(Math.max(0, selectedBill.statement_amount - selectedBill.total_paid), billCurrency)}</small>
                  </div>
                </>
              ) : (
                <small className="text-muted">No statement entered yet — recording as pre-payment</small>
              )}
            </div>
          )}
          <Form>
            <FormGroup>
              <Label>Payment Date <span className="text-danger">*</span></Label>
              <Input type="date" value={payDate} onChange={e => setPayDate(e.target.value)} />
            </FormGroup>
            <FormGroup>
              <Label>Amount ({billCurrency}) <span className="text-danger">*</span></Label>
              <Input type="number" value={payAmount} onChange={e => setPayAmount(e.target.value)} placeholder="Amount paid" />
            </FormGroup>
            <FormGroup>
              <Label>Paid by</Label>
              <Input
                type="select"
                value={payMode}
                onChange={e => { setPayMode(e.target.value as 'account' | 'other' | 'sbs'); setPayAccount(''); }}
              >
                <option value="account">One of my accounts</option>
                <option value="other">Someone else paid directly to the card</option>
                <option value="sbs">Moved into an instalment plan (SBS)</option>
              </Input>
            </FormGroup>
            {payMode === 'other' ? (
              <div className="alert alert-info p-2 mb-3 fs-13">
                <i className="ri-information-line me-1"></i>
                Card outstanding will be reduced. Your bank accounts are not affected.
              </div>
            ) : payMode === 'sbs' ? (
              <div className="alert alert-warning p-2 mb-3 fs-13">
                <i className="ri-information-line me-1"></i>
                Enter the amount the bank moved into the plan (the "SBS Funds Transfer" line). It counts toward
                this bill, but the card outstanding doesn't change: you still owe it, through the plan's monthly
                instalments on later bills. Track the plan on the EMI Tracker.
              </div>
            ) : (
              <FormGroup>
                <Label>Pay From <span className="text-danger">*</span></Label>
                <Input type="select" value={payAccount} onChange={e => setPayAccount(e.target.value)}>
                  <option value="">Select account...</option>
                  {(() => {
                    const groups: Record<string, { label: string; accounts: any[] }> = {
                      bank: { label: 'Bank Accounts', accounts: [] },
                      wallet: { label: 'Cash & Wallets', accounts: [] },
                      card: { label: 'Credit Cards', accounts: [] },
                    };
                    payFromAccounts
                      // Only accounts in the card's currency — the same amount leaves one and clears the other
                      .filter(a => a.id !== selectedBill?.account_id && curOf(a) === billCurrency)
                      .forEach(a => {
                        if (a.type === 'bank_savings' || a.type === 'bank_current') groups.bank.accounts.push(a);
                        else if (a.type === 'cash' || a.type === 'custom_wallet') groups.wallet.accounts.push(a);
                        else if (a.type === 'credit_card') groups.card.accounts.push(a);
                      });
                    return Object.values(groups).filter(g => g.accounts.length > 0).map(g => (
                      <optgroup key={g.label} label={g.label}>
                        {g.accounts.map(a => (
                          <option key={a.id} value={a.id}>
                            {a.name} — {a.type === 'credit_card' ? `Available: ${formatCurrency((a.credit_limit ?? 0) - a.balance, curOf(a))}` : formatCurrency(a.balance, curOf(a))}
                          </option>
                        ))}
                      </optgroup>
                    ));
                  })()}
                </Input>
              </FormGroup>
            )}
            <FormGroup>
              <Label>Note</Label>
              <Input type="text" value={payNote} onChange={e => setPayNote(e.target.value)} placeholder="e.g. Paid by parent, partial payment..." />
            </FormGroup>
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setPaymentModal(false)}>Cancel</Button>
          <Button color="success" onClick={handleLogPayment} disabled={saving}>
            {saving && <Spinner size="sm" className="me-2" />}
            Log Payment
          </Button>
        </ModalFooter>
      </Modal>
    </React.Fragment>
  );
};

export default CreditCards;