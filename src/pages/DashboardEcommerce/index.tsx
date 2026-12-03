import React, { useEffect, useState } from 'react';
import { Container, Row, Col, Card, CardBody, CardHeader, Badge, Spinner, Progress } from 'reactstrap';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, curOf, sumByCurrency, addTo, mergeTotals, totalsEntries, totalsIsZero, Totals } from '../../lib/currency';
import { useDefaultCurrency } from '../../hooks/useDefaultCurrency';
import CurrencyTotals from '../../Components/Common/CurrencyTotals';

interface Account { id: string; name: string; type: string; balance: number; credit_limit: number; currency?: string; }
interface Transaction { id: string; date: string; amount: number; type: string; category: string; note: string; accounts?: { name: string }; is_personal?: boolean; currency?: string; }
interface Bill { id: string; account_id: string; due_date: string; status: string; statement_amount: number; total_paid: number; accounts?: { name: string }; currency?: string; }
interface Loan { id: string; direction: string; person_name: string; outstanding: number; currency?: string; }
interface EMI { id: string; loan_name: string; emi_amount: number; tenure_months: number; paid_count: number; account_id: string | null; currency?: string; }
interface Goal { id: string; name: string; target_amount: number; current_amount: number; currency?: string; }
interface BudgetRule { id: string; category: string; monthly_limit: number; currency?: string; }

const MONTH_KEY = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const TYPE_COLORS: Record<string, string> = {
  expense: 'danger', income: 'success', transfer: 'info',
  atm_withdrawal: 'warning', credit_card_payment: 'primary',
  reimbursement_received: 'success', loan_given: 'warning',
  loan_received: 'info', emi_payment: 'danger', goal_contribution: 'success',
};

const TYPE_LABELS: Record<string, string> = {
  expense: 'Expense', income: 'Income', transfer: 'Transfer',
  atm_withdrawal: 'ATM', credit_card_payment: 'Card Payment',
  reimbursement_received: 'Reimbursement', loan_given: 'Loan Given',
  loan_received: 'Loan Received', emi_payment: 'EMI', goal_contribution: 'Goal',
};

const ACCOUNT_ICON: Record<string, { icon: string; color: string }> = {
  bank_savings:  { icon: 'ri-bank-line',                  color: 'success' },
  bank_current:  { icon: 'ri-bank-line',                  color: 'info'    },
  credit_card:   { icon: 'ri-bank-card-line',             color: 'danger'  },
  cash:          { icon: 'ri-money-dollar-circle-line',   color: 'warning' },
  custom_wallet: { icon: 'ri-wallet-3-line',              color: 'primary' },
};

// A balance per currency that can't go below zero (nothing pending = 0)
const clampPositive = (t: Totals): Totals => {
  const out: Totals = {};
  Object.entries(t).forEach(([c, v]) => { if (v > 0) out[c] = v; });
  return out;
};

const Dashboard = () => {
  const { user } = useAuth();
  const [accounts, setAccounts]         = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [bills, setBills]               = useState<Bill[]>([]);
  const [loans, setLoans]               = useState<Loan[]>([]);
  const [emis, setEmis]                 = useState<EMI[]>([]);
  const [goals, setGoals]               = useState<Goal[]>([]);
  const [budgets, setBudgets]           = useState<BudgetRule[]>([]);
  const [splitsPending, setSplitsPending] = useState<Totals>({});
  const [splitsYouOwe, setSplitsYouOwe] = useState<Totals>({});
  const [loading, setLoading]           = useState(true);
  const defaultCurrency = useDefaultCurrency(user?.id);

  document.title = 'Dashboard | Finance Portal';

  const fetchAll = async () => {
    setLoading(true);
    const startOfMonth = new Date();
    startOfMonth.setDate(1); startOfMonth.setHours(0, 0, 0, 0);

    const [
      { data: accData },
      { data: txData },
      { data: billData },
      { data: loanData },
      { data: emiData },
      { data: goalData },
      { data: budgetData },
      { data: outingData },
      { data: settlementData },
      { data: splitPeopleData },
    ] = await Promise.all([
      supabase.from('accounts').select('*').eq('user_id', user?.id).eq('is_archived', false).order('name', { ascending: true }),
      supabase.from('transactions')
        .select('*, accounts!transactions_account_id_fkey(name)')
        .eq('user_id', user?.id)
        .gte('date', startOfMonth.toISOString())
        .order('date', { ascending: false }),
      supabase.from('bills')
        .select('*, accounts!bills_account_id_fkey(name)')
        .eq('user_id', user?.id).eq('month', MONTH_KEY()).neq('status', 'paid'),
      supabase.from('loans')
        .select('id, direction, person_name, outstanding, currency')
        .eq('user_id', user?.id).eq('status', 'active'),
      supabase.from('emis')
        .select('id, loan_name, emi_amount, tenure_months, paid_count, is_active, account_id, currency')
        .eq('user_id', user?.id).eq('is_active', true),
      supabase.from('goals')
        .select('id, name, target_amount, current_amount, currency')
        .eq('user_id', user?.id).eq('status', 'active'),
      supabase.from('budget_rules').select('*').eq('user_id', user?.id).eq('month', MONTH_KEY()),
      supabase.from('outings').select('total_amount, your_share, paid_by_person_id, currency, outing_participants(share_amount)').eq('user_id', user?.id),
      supabase.from('settlements').select('amount, direction, currency').eq('user_id', user?.id),
      supabase.from('split_people').select('opening_balance').eq('user_id', user?.id),
    ]);

    if (accData) setAccounts(accData);
    if (txData)  setTransactions(txData);
    if (billData) {
      const activeIds = new Set((accData || []).map(a => a.id));
      setBills(billData.filter(b => activeIds.has(b.account_id)));
    }
    if (loanData) setLoans(loanData);
    if (emiData)  setEmis(emiData as any[]);
    if (goalData) setGoals(goalData);
    if (budgetData) setBudgets(budgetData);

    // Everyone else's share is owed to the user — including the payer's when a
    // contact paid (the user then repays that payer the full bill, below)
    // Worked out per currency — an outing/settlement is in its own currency
    const outingsToRecover = sumByCurrency(outingData || [], (o: any) => (o.paid_by_person_id
        ? (o.outing_participants || []).reduce((ps: number, p: any) => ps + (Number(p.share_amount) || 0), 0) + (Number(o.your_share) || 0)
        : (o.total_amount || 0) - (o.your_share || 0)), curOf);
    // Opening balances have no currency of their own: they are in the default currency
    const openingBalances: Totals = {};
    (splitPeopleData || []).forEach((p: any) => addTo(openingBalances, defaultCurrency, Number(p.opening_balance) || 0));
    const totalToRecover = mergeTotals(outingsToRecover, openingBalances);
    const totalRecovered = sumByCurrency((settlementData || [])
      .filter((st: any) => !st.direction || st.direction === 'received'), (st: any) => Number(st.amount), curOf);
    setSplitsPending(clampPositive(mergeTotals(totalToRecover, totalRecovered, -1)));

    // Outings someone else paid → user repays them the full bill
    const youOweGross = sumByCurrency((outingData || [])
      .filter((o: any) => !!o.paid_by_person_id), (o: any) => Number(o.total_amount) || 0, curOf);
    const totalPaidOut = sumByCurrency((settlementData || [])
      .filter((st: any) => st.direction === 'paid'), (st: any) => Number(st.amount), curOf);
    setSplitsYouOwe(clampPositive(mergeTotals(youOweGross, totalPaidOut, -1)));
    setLoading(false);
  };

  // Re-run once the default currency is known (opening balances are in it)
  useEffect(() => { fetchAll(); }, [defaultCurrency]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Calculations ────────────────────────────────────────────────────
  // Every total is per currency (Rs. 300,000 · $ 500) — never converted or mixed
  const bankBalance = sumByCurrency(accounts
    .filter(a => ['bank_savings', 'bank_current', 'cash', 'custom_wallet'].includes(a.type)), a => Number(a.balance), curOf);

  const creditOutstanding = sumByCurrency(accounts
    .filter(a => a.type === 'credit_card'), a => Number(a.balance), curOf);

  const personalTx = transactions.filter(t => t.is_personal !== false);

  const incomeTx = personalTx.filter(t => ['income', 'reimbursement_received', 'loan_received'].includes(t.type));
  const expenseTx = personalTx.filter(t => ['expense', 'loan_given', 'emi_payment', 'atm_withdrawal', 'goal_contribution'].includes(t.type));
  const monthIncome = sumByCurrency(incomeTx, t => Number(t.amount), curOf);
  const monthExpenses = sumByCurrency(expenseTx, t => Number(t.amount), curOf);

  const familyTx = transactions.filter(t => t.is_personal === false && t.type === 'expense');
  const familyCardUsage = sumByCurrency(familyTx, t => Number(t.amount), curOf);

  const monthSavings  = mergeTotals(monthIncome, monthExpenses, -1);
  // Savings rate is a ratio, so it is per currency
  const savingsRates = totalsEntries(monthIncome)
    .filter(([, inc]) => inc > 0)
    .map(([c, inc]) => [c, Math.round(((monthSavings[c] || 0) / inc) * 100)] as [string, number]);
  const savingsRate = (savingsRates.find(([c]) => c === defaultCurrency) || savingsRates[0] || ['', 0])[1];
  const hasIncome = savingsRates.length > 0;
  const savingsNegative = Object.values(monthSavings).some(v => v < 0);

  const loansGiven     = loans.filter(l => l.direction === 'given');
  const loansTaken     = loans.filter(l => l.direction === 'taken');
  const totalOwedToMe  = sumByCurrency(loansGiven, l => Number(l.outstanding), curOf);
  const totalIOwe      = sumByCurrency(loansTaken, l => Number(l.outstanding), curOf);
  const monthlyEMI     = sumByCurrency(emis, e => Number(e.emi_amount), curOf);
  // Card installment plans are already blocked in the card's outstanding
  // (limit − available), so only non-card EMIs add to liabilities.
  const cardIds        = new Set(accounts.filter(a => a.type === 'credit_card').map(a => a.id));
  const emiRemaining   = sumByCurrency(emis
    .filter(e => !e.account_id || !cardIds.has(e.account_id)), e => Number(e.emi_amount) * Math.max(0, e.tenure_months - e.paid_count), curOf);
  const cardEmiCount   = emis.filter(e => e.account_id && cardIds.has(e.account_id)).length;

  // Everything you owe: card outstanding + loans taken + remaining EMIs + Splits you owe
  const totalLiabilities = [totalIOwe, emiRemaining, splitsYouOwe].reduce((t, x) => mergeTotals(t, x), creditOutstanding);

  // Net worth = assets (bank & cash + money owed to you) − all liabilities
  const totalReceivables = mergeTotals(totalOwedToMe, splitsPending);
  const netWorth = mergeTotals(mergeTotals(bankBalance, totalReceivables), totalLiabilities, -1);

  // Spend per category per currency: key "Category|CUR"
  const categorySpend: Record<string, number> = {};
  personalTx
    .filter(t => ['expense', 'emi_payment', 'goal_contribution'].includes(t.type))
    .forEach(t => {
      const key = `${t.category || 'Other'}|${curOf(t)}`;
      categorySpend[key] = (categorySpend[key] || 0) + Number(t.amount);
    });

  const budgetItems = budgets
    .map(b => {
      const spent = categorySpend[`${b.category}|${curOf(b)}`] || 0;
      return {
        key: `${b.category}|${curOf(b)}`,
        category: b.category,
        currency: curOf(b),
        limit: b.monthly_limit,
        spent,
        pct: Math.min(100, Math.round((spent / b.monthly_limit) * 100)),
      };
    })
    .sort((a, b) => b.pct - a.pct);
  const budgetMultiCurrency = new Set(budgetItems.map(b => b.currency)).size > 1;

  const getDaysUntil = (dateStr: string) => {
    const days = Math.ceil((new Date(dateStr).getTime() - new Date().setHours(0, 0, 0, 0)) / 86400000);
    if (days < 0)  return { text: `Overdue ${Math.abs(days)}d`, color: 'danger' };
    if (days === 0) return { text: 'Due Today',                  color: 'danger' };
    if (days <= 3)  return { text: `${days}d left`,              color: 'warning' };
    return             { text: `${days}d left`,              color: 'info' };
  };

  if (loading) return (
    <div className="page-content">
      <div className="text-center py-5"><Spinner color="primary" /></div>
    </div>
  );

  return (
    <React.Fragment>
      <div className="page-content">
        <Container fluid>

          <div className="mb-4">
            <h4 className="mb-1">Dashboard</h4>
            <p className="text-muted mb-0">
              {new Date().toLocaleDateString('en-PK', { month: 'long', year: 'numeric' })} — Your complete financial picture
            </p>
          </div>

          {/* ── Row 1 · Position ─────────────────────────────────────────── */}
          <Row className="mb-3">
            <Col md={6} xl={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1 fs-13">Net Worth</p>
                      <h4><CurrencyTotals totals={netWorth} primaryFirst lineClassName={v => v >= 0 ? 'text-success' : 'text-danger'} /></h4>
                      <small className="text-muted">Assets − Liabilities</small>
                    </div>
                    <div className="avatar-sm">
                      <span className="avatar-title bg-success-subtle rounded-circle fs-3">
                        <i className="ri-funds-line text-success"></i>
                      </span>
                    </div>
                  </div>
                  <div className="fs-12 text-muted mt-1">
                    <div className="d-flex justify-content-between gap-2"><span>Bank & cash</span><span className="text-end"><CurrencyTotals totals={bankBalance} inline /></span></div>
                    <div className="d-flex justify-content-between gap-2"><span>Owed to you (loans + splits)</span><span className="text-end"><CurrencyTotals totals={totalReceivables} inline /></span></div>
                    <div className="d-flex justify-content-between gap-2"><span>Liabilities</span><span className="text-end"><CurrencyTotals totals={totalLiabilities} inline prefix="−" /></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={6} xl={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1 fs-13">Bank & Cash</p>
                      <h4 className="text-success"><CurrencyTotals totals={bankBalance} primaryFirst /></h4>
                      <small className="text-muted">{accounts.filter(a => a.type !== 'credit_card').length} accounts</small>
                    </div>
                    <div className="avatar-sm">
                      <span className="avatar-title bg-info-subtle rounded-circle fs-3">
                        <i className="ri-bank-line text-info"></i>
                      </span>
                    </div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={6} xl={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1 fs-13">Credit Outstanding</p>
                      <h4 className="text-danger"><CurrencyTotals totals={creditOutstanding} primaryFirst /></h4>
                      <small className="text-muted">{accounts.filter(a => a.type === 'credit_card').length} credit cards</small>
                    </div>
                    <div className="avatar-sm">
                      <span className="avatar-title bg-danger-subtle rounded-circle fs-3">
                        <i className="ri-bank-card-line text-danger"></i>
                      </span>
                    </div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={6} xl={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1 fs-13">Total Liabilities</p>
                      <h4 className="text-danger"><CurrencyTotals totals={totalLiabilities} primaryFirst /></h4>
                    </div>
                    <div className="avatar-sm">
                      <span className="avatar-title bg-warning-subtle rounded-circle fs-3">
                        <i className="ri-scales-3-line text-warning"></i>
                      </span>
                    </div>
                  </div>
                  <div className="fs-12 text-muted mt-1">
                    <div className="d-flex justify-content-between gap-2"><span>Credit cards</span><span className="text-end"><CurrencyTotals totals={creditOutstanding} inline /></span></div>
                    <div className="d-flex justify-content-between gap-2"><span>Loans taken</span><span className="text-end"><CurrencyTotals totals={totalIOwe} inline /></span></div>
                    <div className="d-flex justify-content-between gap-2"><span>EMIs remaining{cardEmiCount > 0 ? ` (${cardEmiCount} card EMI${cardEmiCount > 1 ? 's' : ''} in card)` : ''}</span><span className="text-end"><CurrencyTotals totals={emiRemaining} inline /></span></div>
                    <div className="d-flex justify-content-between gap-2"><span>Splits you owe</span><span className="text-end"><CurrencyTotals totals={splitsYouOwe} inline /></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
          </Row>

          {/* ── Row 2 · This Month ───────────────────────────────────────── */}
          <Row className="mb-4">
            <Col md={4}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1 fs-13">Income This Month</p>
                      <h4 className="text-success"><CurrencyTotals totals={monthIncome} primaryFirst prefix="+" /></h4>
                      <small className="text-muted">
                        {incomeTx.length} entries
                      </small>
                    </div>
                    <div className="avatar-sm">
                      <span className="avatar-title bg-success-subtle rounded-circle fs-3">
                        <i className="ri-arrow-down-circle-line text-success"></i>
                      </span>
                    </div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={4}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1 fs-13">Spent This Month</p>
                      <h4 className="text-danger"><CurrencyTotals totals={monthExpenses} primaryFirst prefix="-" /></h4>
                      <small className="text-muted">
                        {expenseTx.length} transactions
                      </small>
                    </div>
                    <div className="avatar-sm">
                      <span className="avatar-title bg-danger-subtle rounded-circle fs-3">
                        <i className="ri-arrow-up-circle-line text-danger"></i>
                      </span>
                    </div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={4}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1 fs-13">Saved This Month</p>
                      <h4>
                        <CurrencyTotals
                          totals={monthSavings} primaryFirst
                          lineClassName={v => v >= 0 ? 'text-success' : 'text-danger'}
                        />
                      </h4>
                      <small className={
                        !hasIncome ? 'text-muted'
                          : savingsRate >= 20 ? 'text-success'
                          : savingsRate >= 0  ? 'text-warning'
                          : 'text-danger'
                      }>
                        {!hasIncome
                          ? 'No income recorded'
                          : savingsRates.length > 1
                            ? `Savings rate: ${savingsRates.map(([c, r]) => `${c} ${r}%`).join(' · ')}`
                            : `${savingsRate}% savings rate`}
                      </small>
                    </div>
                    <div className="avatar-sm">
                      <span className={`avatar-title bg-${!savingsNegative ? 'warning' : 'danger'}-subtle rounded-circle fs-3`}>
                        <i className={`ri-piggy-bank-line text-${!savingsNegative ? 'warning' : 'danger'}`}></i>
                      </span>
                    </div>
                  </div>
                </CardBody>
              </Card>
            </Col>
          </Row>

          {/* ── Family Card Usage ───────────────────────────────────────── */}
          {!totalsIsZero(familyCardUsage) && (
            <Row className="mb-4">
              <Col md={4}>
                <Card className="card-animate border-secondary">
                  <CardBody>
                    <div className="d-flex justify-content-between">
                      <div>
                        <p className="text-muted mb-1 fs-13">Family Card Usage</p>
                        <h4 className="text-secondary"><CurrencyTotals totals={familyCardUsage} primaryFirst /></h4>
                        <small className="text-muted">
                          {familyTx.length} transactions — not in your budget
                        </small>
                      </div>
                      <div className="avatar-sm">
                        <span className="avatar-title bg-secondary-subtle rounded-circle fs-3">
                          <i className="ri-user-shared-line text-secondary"></i>
                        </span>
                      </div>
                    </div>
                  </CardBody>
                </Card>
              </Col>
            </Row>
          )}

          {/* ── Row 3 · Budget + Loans ───────────────────────────────────── */}
          <Row className="mb-4">
            <Col md={6}>
              <Card className="h-100">
                <CardHeader className="d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">Budget This Month</h5>
                  <Link to="/budget" className="text-primary fs-12">Manage</Link>
                </CardHeader>
                <CardBody>
                  {budgetItems.length === 0 ? (
                    <div className="text-center py-4">
                      <i className="ri-pie-chart-line fs-1 text-muted"></i>
                      <p className="text-muted mt-2 mb-2">No budget rules set for this month.</p>
                      <Link to="/budget" className="btn btn-sm btn-soft-primary">Set Budget</Link>
                    </div>
                  ) : (
                    budgetItems.map(b => {
                      const barColor = b.pct >= 90 ? 'danger' : b.pct >= 70 ? 'warning' : 'success';
                      return (
                        <div key={b.key} className="mb-3">
                          <div className="d-flex justify-content-between align-items-center mb-1">
                            <span className="fs-13 fw-semibold">{b.category}{budgetMultiCurrency && <small className="text-muted ms-1">({b.currency})</small>}</span>
                            <span className="fs-12 text-muted">
                              {formatCurrency(b.spent, b.currency)} / {formatCurrency(b.limit, b.currency)}
                              {b.pct >= 100 && <Badge color="danger" pill className="ms-1">Over</Badge>}
                            </span>
                          </div>
                          <Progress value={b.pct} color={barColor} style={{ height: 6 }} />
                        </div>
                      );
                    })
                  )}
                </CardBody>
              </Card>
            </Col>

            <Col md={6}>
              <Card className="h-100">
                <CardHeader className="d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">Loans</h5>
                  <Link to="/loans-given" className="text-primary fs-12">View all</Link>
                </CardHeader>
                <CardBody>
                  {loans.length === 0 ? (
                    <div className="text-center py-4">
                      <i className="ri-shake-hands-line fs-1 text-muted"></i>
                      <p className="text-muted mt-2">No active loans.</p>
                    </div>
                  ) : (
                    <>
                      <Row className="g-2 mb-3">
                        <Col xs={6}>
                          <div className="border rounded p-2 text-center">
                            <p className="text-muted fs-12 mb-1">Owed to Me</p>
                            <h6 className="text-success mb-0"><CurrencyTotals totals={totalOwedToMe} /></h6>
                            <small className="text-muted">{loansGiven.length} loan{loansGiven.length !== 1 ? 's' : ''}</small>
                          </div>
                        </Col>
                        <Col xs={6}>
                          <div className="border rounded p-2 text-center">
                            <p className="text-muted fs-12 mb-1">I Owe</p>
                            <h6 className="text-danger mb-0"><CurrencyTotals totals={totalIOwe} /></h6>
                            <small className="text-muted">{loansTaken.length} loan{loansTaken.length !== 1 ? 's' : ''}</small>
                          </div>
                        </Col>
                      </Row>
                      {loans.slice(0, 5).map(loan => (
                        <div key={loan.id} className="d-flex justify-content-between align-items-center py-2 border-bottom">
                          <div>
                            <p className="mb-0 fs-13 fw-semibold">{loan.person_name}</p>
                            <small className={`text-${loan.direction === 'given' ? 'success' : 'danger'}`}>
                              {loan.direction === 'given' ? 'They owe you' : 'You owe them'}
                            </small>
                          </div>
                          <span className={`fw-semibold fs-13 text-${loan.direction === 'given' ? 'success' : 'danger'}`}>
                            {formatCurrency(loan.outstanding, curOf(loan))}
                          </span>
                        </div>
                      ))}
                      {loans.length > 5 && (
                        <p className="text-muted fs-12 mt-2 mb-0 text-center">+{loans.length - 5} more</p>
                      )}
                    </>
                  )}
                </CardBody>
              </Card>
            </Col>
          </Row>

          {/* ── Row 4 · Goals + EMIs + Splits ───────────────────────────── */}
          <Row className="mb-4">
            <Col md={4}>
              <Card className="h-100">
                <CardHeader className="d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">Goals</h5>
                  <Link to="/goals" className="text-primary fs-12">View all</Link>
                </CardHeader>
                <CardBody>
                  {goals.length === 0 ? (
                    <div className="text-center py-4">
                      <i className="ri-trophy-line fs-1 text-muted"></i>
                      <p className="text-muted mt-2 mb-2">No active goals.</p>
                      <Link to="/goals" className="btn btn-sm btn-soft-primary">Add Goal</Link>
                    </div>
                  ) : (
                    goals.map(g => {
                      const pct = Math.min(100, Math.round((g.current_amount / g.target_amount) * 100));
                      return (
                        <div key={g.id} className="mb-3">
                          <div className="d-flex justify-content-between mb-1">
                            <span className="fs-13 fw-semibold">{g.name}</span>
                            <span className="fs-12 text-muted">{pct}%</span>
                          </div>
                          <Progress value={pct} color="info" style={{ height: 6 }} />
                          <div className="d-flex justify-content-between mt-1">
                            <small className="text-muted">{formatCurrency(g.current_amount, curOf(g))}</small>
                            <small className="text-muted">{formatCurrency(g.target_amount, curOf(g))}</small>
                          </div>
                        </div>
                      );
                    })
                  )}
                </CardBody>
              </Card>
            </Col>

            <Col md={4}>
              <Card className="h-100">
                <CardHeader className="d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">EMIs</h5>
                  <Link to="/emis" className="text-primary fs-12">View all</Link>
                </CardHeader>
                <CardBody>
                  {emis.length === 0 ? (
                    <div className="text-center py-4">
                      <i className="ri-calendar-check-line fs-1 text-muted"></i>
                      <p className="text-muted mt-2">No active EMIs.</p>
                    </div>
                  ) : (
                    <>
                      <div className="border rounded p-2 text-center mb-3">
                        <p className="text-muted fs-12 mb-1">Monthly Commitment</p>
                        <h5 className="text-danger mb-0"><CurrencyTotals totals={monthlyEMI} /></h5>
                        <small className="text-muted">{emis.length} active EMI{emis.length !== 1 ? 's' : ''}</small>
                      </div>
                      {emis.map(e => {
                        const remaining = e.tenure_months - e.paid_count;
                        return (
                          <div key={e.id} className="d-flex justify-content-between align-items-center py-2 border-bottom">
                            <div>
                              <p className="mb-0 fs-13 fw-semibold">{e.loan_name}</p>
                              <small className="text-muted">{remaining} month{remaining !== 1 ? 's' : ''} left</small>
                            </div>
                            <span className="fw-semibold fs-13 text-danger">{formatCurrency(e.emi_amount, curOf(e))}/mo</span>
                          </div>
                        );
                      })}
                    </>
                  )}
                </CardBody>
              </Card>
            </Col>

            <Col md={4}>
              <Card className="h-100">
                <CardHeader className="d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">Splits to Recover</h5>
                  <Link to="/splits" className="text-primary fs-12">View all</Link>
                </CardHeader>
                <CardBody>
                  {totalsIsZero(splitsPending) && totalsIsZero(splitsYouOwe) ? (
                    <div className="text-center py-4">
                      <i className="ri-group-line fs-1 text-success"></i>
                      <p className="text-muted mt-2">All splits settled!</p>
                    </div>
                  ) : (
                    <div className="text-center py-3">
                      <i className="ri-group-line fs-1 text-warning"></i>
                      <p className="text-muted mt-2 mb-1">Pending recovery</p>
                      <h4 className="text-warning"><CurrencyTotals totals={splitsPending} primaryFirst /></h4>
                      {!totalsIsZero(splitsYouOwe) && (
                        <p className="mb-2">
                          <small className="text-muted">You owe: </small>
                          <small className="text-danger fw-semibold"><CurrencyTotals totals={splitsYouOwe} inline /></small>
                        </p>
                      )}
                      <Link to="/splits" className="btn btn-sm btn-soft-warning mt-1">
                        See who owes what
                      </Link>
                    </div>
                  )}
                </CardBody>
              </Card>
            </Col>
          </Row>

          {/* ── Row 5 · Bills + Accounts + Recent Transactions ──────────── */}
          <Row>
            <Col md={4}>
              <Card className="h-100">
                <CardHeader className="d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">Upcoming Bills</h5>
                  <Link to="/credit-cards" className="text-primary fs-12">View all</Link>
                </CardHeader>
                <CardBody>
                  {bills.length === 0 ? (
                    <div className="text-center py-4">
                      <i className="ri-checkbox-circle-line fs-1 text-success"></i>
                      <p className="text-muted mt-2">All bills paid!</p>
                    </div>
                  ) : (
                    bills.map(bill => {
                      const due       = getDaysUntil(bill.due_date);
                      const remaining = (bill.statement_amount || 0) - (bill.total_paid || 0);
                      return (
                        <div key={bill.id} className="d-flex justify-content-between align-items-center py-2 border-bottom">
                          <div>
                            <p className="mb-0 fw-semibold fs-13">{bill.accounts?.name}</p>
                            <small className="text-muted">Due: {formatCurrency(remaining, curOf(bill))}</small>
                          </div>
                          <Badge color={due.color} pill>{due.text}</Badge>
                        </div>
                      );
                    })
                  )}
                </CardBody>
              </Card>
            </Col>

            <Col md={4}>
              <Card className="h-100">
                <CardHeader className="d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">Accounts</h5>
                  <Link to="/accounts" className="text-primary fs-12">Manage</Link>
                </CardHeader>
                <CardBody>
                  {accounts.length === 0 ? (
                    <div className="text-center py-4">
                      <p className="text-muted">No accounts added yet</p>
                    </div>
                  ) : (
                    accounts.map(acc => {
                      const ic = ACCOUNT_ICON[acc.type] || { icon: 'ri-wallet-line', color: 'secondary' };
                      return (
                        <div key={acc.id} className="d-flex justify-content-between align-items-center py-2 border-bottom">
                          <div className="d-flex align-items-center gap-2">
                            <div className="avatar-xs">
                              <span className={`avatar-title rounded-circle fs-12 bg-${ic.color}-subtle`}>
                                <i className={`${ic.icon} text-${ic.color} fs-14`}></i>
                              </span>
                            </div>
                            <p className="mb-0 fs-13 fw-semibold">{acc.name}</p>
                          </div>
                          <span className={`fw-semibold fs-13 text-${acc.type === 'credit_card' ? 'danger' : 'success'}`}>
                            {formatCurrency(acc.balance, curOf(acc))}
                          </span>
                        </div>
                      );
                    })
                  )}
                </CardBody>
              </Card>
            </Col>

            <Col md={4}>
              <Card className="h-100">
                <CardHeader className="d-flex justify-content-between align-items-center">
                  <h5 className="mb-0">Recent Transactions</h5>
                  <Link to="/transactions" className="text-primary fs-12">View all</Link>
                </CardHeader>
                <CardBody className="p-0">
                  {transactions.length === 0 ? (
                    <div className="text-center py-4">
                      <p className="text-muted">No transactions this month</p>
                    </div>
                  ) : (
                    <div className="table-responsive">
                      <table className="table table-hover table-sm mb-0">
                        <tbody>
                          {transactions
                            .filter(t => t.type !== 'credit_card_payment')
                            .slice(0, 10)
                            .map(tx => {
                              const isIn = ['income', 'reimbursement_received', 'loan_received'].includes(tx.type);
                              return (
                                <tr key={tx.id}>
                                  <td className="ps-3">
                                    <p className="mb-0 fs-12 fw-semibold">
                                      {tx.note || tx.category || tx.accounts?.name || '—'}
                                    </p>
                                    <small className="text-muted">
                                      {new Date(tx.date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short' })}
                                    </small>
                                  </td>
                                  <td className="text-center">
                                    <Badge color={TYPE_COLORS[tx.type]} pill className="fs-10">
                                      {TYPE_LABELS[tx.type]}
                                    </Badge>
                                  </td>
                                  <td className={`text-end pe-3 fw-semibold fs-12 ${isIn ? 'text-success' : 'text-danger'}`}>
                                    {isIn ? '+' : '-'}{formatCurrency(tx.amount, curOf(tx))}
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardBody>
              </Card>
            </Col>
          </Row>

        </Container>
      </div>
    </React.Fragment>
  );
};

export default Dashboard;
