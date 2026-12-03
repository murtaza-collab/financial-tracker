import React, { useEffect, useState } from 'react';
import { Container, Row, Col, Card, CardBody, CardHeader, Button, Modal, ModalHeader, ModalBody, ModalFooter, Form, FormGroup, Label, Input, Alert, Badge, Spinner, Table, Nav, NavItem, NavLink, Progress } from 'reactstrap';
import * as Yup from 'yup';
import { useFormik } from 'formik';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, curOf, sumByCurrency, CURRENCIES } from '../../lib/currency';
import { useDefaultCurrency } from '../../hooks/useDefaultCurrency';
import CurrencyTotals from '../../Components/Common/CurrencyTotals';
import { balanceAfter, accountOptionLabel } from '../../lib/balances';
import BreadCrumb from '../../Components/Common/BreadCrumb';
import { useLocation } from 'react-router-dom';

interface Account { id: string; name: string; type: string; balance: number; credit_limit?: number; currency?: string; }
interface SplitPerson { id: string; name: string; }
interface Loan {
  id: string; direction: string; person_name: string; principal: number;
  date: string; due_date: string; account_id: string; outstanding: number;
  status: string; notes: string;
  person_id: string | null;
  currency?: string;
  monthly_installment?: number; repayment_start_date?: string;
}
interface LoanRepayment {
  id: string; loan_id: string; amount: number; date: string;
  transaction_id: string;
}
interface ScheduleSlot {
  num: number; date: Date; amount: number;
  status: 'paid' | 'overdue' | 'upcoming';
}

const Loans = () => {
  const { user } = useAuth();
  const [loans, setLoans] = useState<Loan[]>([]);
  const [repayments, setRepayments] = useState<Record<string, LoanRepayment[]>>({});
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [people, setPeople] = useState<SplitPerson[]>([]);
  // true = user is typing a one-off name instead of picking a Splits contact
  const [otherPerson, setOtherPerson] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('given');
  const [modal, setModal] = useState(false);
  const [repayModal, setRepayModal] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState<Loan | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [alreadyInBalance, setAlreadyInBalance] = useState(false);
  // Currency of a loan with no account ("Already in my balance"); otherwise the account's
  const defaultCurrency = useDefaultCurrency(user?.id);
  const [loanCurrency, setLoanCurrency] = useState('');
  const [showScheduleForm, setShowScheduleForm] = useState(false);
  const [scheduleInstallment, setScheduleInstallment] = useState('');
  const [scheduleStartDate, setScheduleStartDate] = useState('');
  const [scheduleModal, setScheduleModal] = useState(false);
  const [scheduleLoan, setScheduleLoan] = useState<Loan | null>(null);
  const [scheduleEditInstallment, setScheduleEditInstallment] = useState('');
  const [scheduleEditStartDate, setScheduleEditStartDate] = useState('');
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [deletingLoan, setDeletingLoan] = useState<string | null>(null);

  // Repayment form
  const [repayAmount, setRepayAmount] = useState('');
  const [repayAccount, setRepayAccount] = useState('');
  const [repayDate, setRepayDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [repayNote, setRepayNote] = useState('');
  const [repayAlreadyPaid, setRepayAlreadyPaid] = useState(false);

  document.title = 'Loans | Finance Portal';

  const location = useLocation();
useEffect(() => {
  if (location.pathname === '/loans-taken') {
    setActiveTab('taken');
  }
}, [location.pathname]);
  const fetchData = async () => {
    setLoading(true);
    const { data: accData } = await supabase
      .from('accounts').select('id, name, type, balance, credit_limit, currency')
      .eq('user_id', user?.id).eq('is_archived', false).order('name', { ascending: true });

    const { data: loanData } = await supabase
      .from('loans').select('*')
      .eq('user_id', user?.id)
      .order('date', { ascending: false });

    const { data: peopleData } = await supabase
      .from('split_people').select('id, name')
      .eq('user_id', user?.id).order('name');

    if (accData) setAccounts(accData);
    if (peopleData) setPeople(peopleData);
    if (loanData) {
      setLoans(loanData);
      const repayMap: Record<string, LoanRepayment[]> = {};
      for (const loan of loanData) {
        const { data: repays } = await supabase
          .from('loan_repayments').select('*')
          .eq('loan_id', loan.id)
          .order('date', { ascending: true });
        if (repays) repayMap[loan.id] = repays;
      }
      setRepayments(repayMap);
    }
    setLoading(false);
  };

  useEffect(() => { fetchData(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loanForm = useFormik({
    initialValues: {
      direction: 'given',
      person_name: '',
      person_id: '',
      principal: '',
      date: new Date().toLocaleDateString('en-CA'),
      due_date: '',
      account_id: '',
      notes: '',
    },
    validationSchema: Yup.object({
      person_name: Yup.string().trim().required('Please pick or enter a person'),
      principal: Yup.number().positive().required('Please enter amount'),
    }),
    onSubmit: async (values) => {
      if (!alreadyInBalance && !values.account_id) {
        setError('Please select an account, or tick "Already in my balance"');
        return;
      }
      setSaving(true);
      setError('');
      try {
        const amount = Number(values.principal);
        const currency = newLoanCurrency;

        if (!alreadyInBalance) {
          // Fresh balance at submit time — page state may be stale
          const { data: acc } = await supabase
            .from('accounts').select('balance, type').eq('id', values.account_id).single();

          // Create transaction and adjust balance only for new money movement
          await supabase.from('transactions').insert({
            user_id: user?.id,
            date: new Date(values.date).toISOString(),
            amount,
            type: values.direction === 'given' ? 'loan_given' : 'loan_received',
            account_id: values.account_id,
            category: values.direction === 'given' ? 'Loan Given' : 'Loan Received',
            note: `${values.direction === 'given' ? 'Lent to' : 'Borrowed from'} ${values.person_name}`,
            currency,
          });

          if (acc) {
            const newBalance = balanceAfter(acc.balance, acc.type, values.direction === 'given' ? 'out' : 'in', amount);
            await supabase.from('accounts').update({ balance: newBalance }).eq('id', values.account_id);
          }
        }

        // Create loan record (always)
        await supabase.from('loans').insert({
          user_id: user?.id,
          direction: values.direction,
          person_name: values.person_name.trim(),
          person_id: values.person_id || null,
          principal: amount,
          date: values.date,
          due_date: values.due_date || null,
          account_id: values.account_id || null,
          currency,
          outstanding: amount,
          status: 'active',
          notes: values.notes || null,
          monthly_installment: showScheduleForm && scheduleInstallment ? Number(scheduleInstallment) : null,
          repayment_start_date: showScheduleForm && scheduleStartDate ? scheduleStartDate : null,
        });

        setModal(false);
        setAlreadyInBalance(false);
        setOtherPerson(false);
        setShowScheduleForm(false);
        setScheduleInstallment('');
        setScheduleStartDate('');
        loanForm.resetForm();
        fetchData();
      } catch (err: any) {
        setError(err.message);
      } finally {
        setSaving(false);
      }
    }
  });

  const openLoanModal = () => {
    loanForm.resetForm();
    setAlreadyInBalance(false);
    setLoanCurrency('');
    // With no Splits contacts yet there is nothing to pick, so go straight to free text
    setOtherPerson(people.length === 0);
    setError('');
    setModal(true);
  };

  const closeLoanModal = () => {
    setModal(false);
    setOtherPerson(false);
    loanForm.resetForm();
  };

  // Picking a contact fills person_name from it so the rest of the app (notes,
  // cards, summaries) keeps reading a plain name.
  const handlePersonSelect = (value: string) => {
    if (value === '__other__') {
      setOtherPerson(true);
      loanForm.setFieldValue('person_id', '');
      loanForm.setFieldValue('person_name', '');
    } else {
      setOtherPerson(false);
      loanForm.setFieldValue('person_id', value);
      loanForm.setFieldValue('person_name', people.find(p => p.id === value)?.name || '');
    }
  };

  const openScheduleModal = (loan: Loan) => {
    setScheduleLoan(loan);
    setScheduleEditInstallment(loan.monthly_installment ? String(loan.monthly_installment) : '');
    setScheduleEditStartDate(loan.repayment_start_date || '');
    setScheduleModal(true);
  };

  const handleDeleteLoan = async (loan: Loan) => {
    if (!window.confirm(`Delete loan with ${loan.person_name}? Repayment records will also be removed. Linked transactions remain in your transaction history.`)) return;
    setDeletingLoan(loan.id);
    try {
      await supabase.from('loan_repayments').delete().eq('loan_id', loan.id);
      await supabase.from('loans').delete().eq('id', loan.id);
      fetchData();
    } catch (err: any) {
      alert(err.message || 'Failed to delete loan');
    } finally {
      setDeletingLoan(null);
    }
  };

  const handleSaveSchedule = async () => {
    if (!scheduleLoan) return;
    setScheduleSaving(true);
    await supabase.from('loans').update({
      monthly_installment: scheduleEditInstallment ? Number(scheduleEditInstallment) : null,
      repayment_start_date: scheduleEditStartDate || null,
    }).eq('id', scheduleLoan.id);
    setScheduleModal(false);
    setScheduleSaving(false);
    fetchData();
  };

  const generateSchedule = (loan: Loan, loanRepayments: LoanRepayment[]): ScheduleSlot[] => {
    if (!loan.monthly_installment || !loan.repayment_start_date) return [];
    const slots: ScheduleSlot[] = [];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const end = loan.due_date ? new Date(loan.due_date) : null;
    let current = new Date(loan.repayment_start_date);
    let num = 1;
    while ((!end || current <= end) && num <= 360) {
      const monthKey = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}`;
      const paid = loanRepayments.some(r => String(r.date).slice(0, 7) === monthKey);
      slots.push({
        num,
        date: new Date(current),
        amount: loan.monthly_installment!,
        status: paid ? 'paid' : current < today ? 'overdue' : 'upcoming',
      });
      current = new Date(current);
      current.setMonth(current.getMonth() + 1);
      num++;
    }
    return slots;
  };

  const openRepayModal = (loan: Loan, prefillDate?: string, prefillAmount?: number) => {
    setSelectedLoan(loan);
    setRepayAmount(prefillAmount ? String(prefillAmount) : String(loan.outstanding));
    setRepayAccount('');
    setRepayDate(prefillDate || new Date().toLocaleDateString('en-CA'));
    setRepayNote('');
    setRepayAlreadyPaid(false);
    setError('');
    setRepayModal(true);
  };

  const handleRepayment = async () => {
    if (!selectedLoan || !repayAmount) {
      setError('Please fill all required fields');
      return;
    }
    if (!repayAlreadyPaid && !repayAccount) {
      setError('Please select an account, or tick "Already paid"');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const amount = Number(repayAmount);
      let txId: string | null = null;

      if (!repayAlreadyPaid) {
        const { data: freshAcc } = await supabase
          .from('accounts').select('balance, type').eq('id', repayAccount).single();

        // Create transaction
        const { data: tx } = await supabase.from('transactions').insert({
          user_id: user?.id,
          date: new Date(repayDate).toISOString(),
          amount,
          type: selectedLoan.direction === 'given' ? 'reimbursement_received' : 'expense',
          account_id: repayAccount,
          category: 'Loan Repayment',
          note: repayNote || `Repayment ${selectedLoan.direction === 'given' ? 'from' : 'to'} ${selectedLoan.person_name}`,
          currency: curOf(selectedLoan),
        }).select().single();
        txId = tx?.id || null;

        // Update account balance
        if (freshAcc) {
          const newBalance = balanceAfter(freshAcc.balance, freshAcc.type, selectedLoan.direction === 'given' ? 'in' : 'out', amount);
          await supabase.from('accounts').update({ balance: newBalance }).eq('id', repayAccount);
        }
      }

      // Create repayment record (always)
      const { error: repayErr } = await supabase.from('loan_repayments').insert({
        loan_id: selectedLoan.id,
        user_id: user?.id,
        amount,
        date: repayDate,
        transaction_id: txId,
      });
      if (repayErr) throw new Error(repayErr.message);

      // Update loan outstanding
      const newOutstanding = Math.max(0, selectedLoan.outstanding - amount);
      const newStatus = newOutstanding === 0 ? 'fully_repaid' : 'active';
      await supabase.from('loans').update({
        outstanding: newOutstanding,
        status: newStatus,
      }).eq('id', selectedLoan.id);

      setRepayModal(false);
      fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const givenLoans = loans.filter(l => l.direction === 'given');
  const takenLoans = loans.filter(l => l.direction === 'taken');
  const activeGiven = givenLoans.filter(l => l.status === 'active');
  const activeTaken = takenLoans.filter(l => l.status === 'active');
  // One total per currency — never added across currencies
  const totalToReceive = sumByCurrency(activeGiven, l => Number(l.outstanding), curOf);
  const totalToPayBack = sumByCurrency(activeTaken, l => Number(l.outstanding), curOf);

  // New loan: the account's currency, or the picked one when no account is used
  const selectedLoanAccount = accounts.find(a => a.id === loanForm.values.account_id);
  const newLoanCurrency = !alreadyInBalance && selectedLoanAccount
    ? curOf(selectedLoanAccount)
    : (loanCurrency || defaultCurrency);
  // Repayments move money in the loan's own currency only
  const repayAccounts = selectedLoan ? accounts.filter(a => curOf(a) === curOf(selectedLoan)) : accounts;

  const displayLoans = activeTab === 'given' ? givenLoans : takenLoans;

  const getDaysUntil = (dateStr: string) => {
    if (!dateStr) return null;
    const days = Math.ceil((new Date(dateStr).getTime() - new Date().setHours(0,0,0,0)) / 86400000);
    if (days < 0) return { text: `Overdue ${Math.abs(days)}d`, color: 'danger' };
    if (days === 0) return { text: 'Due Today', color: 'danger' };
    if (days <= 7) return { text: `${days}d left`, color: 'warning' };
    return { text: `${days}d left`, color: 'info' };
  };

  return (
    <React.Fragment>
      <div className="page-content">
        <Container fluid>
          <BreadCrumb title="Loans" pageTitle="Finance Portal" />

          <Row className="mb-4">
            <Col md={4}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Money to Receive</p>
                      <h4 className="text-success"><CurrencyTotals totals={totalToReceive} primaryFirst /></h4>
                      <small className="text-muted">{activeGiven.length} active loans given</small>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-success-subtle rounded-circle fs-3"><i className="ri-hand-coin-line text-success"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={4}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Money to Pay Back</p>
                      <h4 className="text-danger"><CurrencyTotals totals={totalToPayBack} primaryFirst /></h4>
                      <small className="text-muted">{activeTaken.length} active loans taken</small>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-danger-subtle rounded-circle fs-3"><i className="ri-money-dollar-circle-line text-danger"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={4} className="d-flex align-items-center">
              <Button color="success" className="w-100" onClick={openLoanModal}>
                <i className="ri-add-line me-2"></i> Add Loan
              </Button>
            </Col>
          </Row>

          <Card>
            <CardHeader>
              <Nav tabs className="card-header-tabs">
                <NavItem>
                  <NavLink active={activeTab === 'given'} onClick={() => setActiveTab('given')} style={{ cursor: 'pointer' }}>
                    Loans Given <Badge color="success" className="ms-1">{activeGiven.length} active</Badge>
                  </NavLink>
                </NavItem>
                <NavItem>
                  <NavLink active={activeTab === 'taken'} onClick={() => setActiveTab('taken')} style={{ cursor: 'pointer' }}>
                    Loans Taken <Badge color="danger" className="ms-1">{activeTaken.length} active</Badge>
                  </NavLink>
                </NavItem>
              </Nav>
            </CardHeader>
            <CardBody>
              {loading ? (
                <div className="text-center py-5"><Spinner color="primary" /></div>
              ) : displayLoans.length === 0 ? (
                <div className="text-center py-5">
                  <i className="ri-hand-coin-line fs-1 text-muted"></i>
                  <p className="text-muted mt-2">No {activeTab === 'given' ? 'loans given' : 'loans taken'} yet.</p>
                </div>
              ) : (
                <Row>
                  {displayLoans.map(loan => {
                    const loanRepayments = repayments[loan.id] || [];
                    const paidAmount = loan.principal - loan.outstanding;
                    const paidPct = loan.principal > 0 ? Math.min(100, (paidAmount / loan.principal) * 100) : 0;
                    const due = loan.due_date ? getDaysUntil(loan.due_date) : null;

                    return (
                      <Col md={6} xl={4} key={loan.id} className="mb-3">
                        <Card className="border h-100">
                          <CardBody>
                            <div className="d-flex justify-content-between align-items-start mb-3">
                              <div className="d-flex align-items-center gap-2">
                                <div className="avatar-sm">
                                  <span className={`avatar-title rounded-circle fs-4 bg-${activeTab === 'given' ? 'success' : 'danger'}-subtle`}>
                                    <span className={`fw-bold text-${activeTab === 'given' ? 'success' : 'danger'} fs-14`}>
                                      {loan.person_name.charAt(0).toUpperCase()}
                                    </span>
                                  </span>
                                </div>
                                <div>
                                  <h6 className="mb-0">
                                    {loan.person_name}
                                    {loan.person_id && (
                                      <Badge color="soft-primary" className="text-primary fs-11 ms-1" title="Linked to a Splits contact — included in their net balance and settled together.">
                                        <i className="ri-link me-1"></i>Splits
                                      </Badge>
                                    )}
                                  </h6>
                                  <small className="text-muted">{new Date(loan.date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' })}</small>
                                </div>
                              </div>
                              <Badge color={loan.status === 'fully_repaid' ? 'success' : loan.status === 'overdue' ? 'danger' : 'warning'} pill>
                                {loan.status === 'fully_repaid' ? '✓ Repaid' : loan.status === 'overdue' ? 'Overdue' : 'Active'}
                              </Badge>
                            </div>

                            <div className="mb-3">
                              <div className="d-flex justify-content-between mb-1">
                                <small className="text-muted">Principal</small>
                                <small className="fw-semibold">{formatCurrency(loan.principal, curOf(loan))}</small>
                              </div>
                              <div className="d-flex justify-content-between mb-1">
                                <small className="text-muted">Paid Back</small>
                                <small className="fw-semibold text-success">{formatCurrency(paidAmount, curOf(loan))}</small>
                              </div>
                              <div className="d-flex justify-content-between mb-2">
                                <small className="text-muted">Outstanding</small>
                                <small className={`fw-semibold ${loan.outstanding > 0 ? 'text-danger' : 'text-success'}`}>
                                  {loan.outstanding > 0 ? formatCurrency(loan.outstanding, curOf(loan)) : 'Fully Repaid ✓'}
                                </small>
                              </div>
                              <Progress value={paidPct} color={paidPct >= 100 ? 'success' : paidPct > 50 ? 'warning' : 'danger'} style={{ height: 6 }} />
                              <small className="text-muted">{paidPct.toFixed(0)}% repaid</small>
                            </div>

                            {due && loan.status !== 'fully_repaid' && (
                              <div className={`p-2 rounded bg-${due.color}-subtle mb-3`}>
                                <small className={`text-${due.color} fw-semibold`}>
                                  <i className="ri-time-line me-1"></i>{due.text}
                                  {' — '}{new Date(loan.due_date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' })}
                                </small>
                              </div>
                            )}

                            {loan.notes && (
                              <p className="text-muted fs-12 mb-3">{loan.notes}</p>
                            )}

                            {/* Repayment schedule (if set up) */}
                            {(() => {
                              const schedule = generateSchedule(loan, loanRepayments);
                              if (schedule.length > 0) {
                                const overdueCount = schedule.filter(s => s.status === 'overdue').length;
                                return (
                                  <div className="mb-3">
                                    <div className="d-flex justify-content-between align-items-center mb-1">
                                      <small className="text-muted fw-semibold">Repayment Schedule</small>
                                      {overdueCount > 0 && <Badge color="danger" pill className="fs-11">{overdueCount} overdue</Badge>}
                                    </div>
                                    <div style={{ maxHeight: 200, overflowY: 'auto' }}>
                                      <Table size="sm" className="mb-0">
                                        <tbody>
                                          {schedule.map(slot => (
                                            <tr key={slot.num}>
                                              <td className="fs-11 text-muted" style={{ width: 24 }}>#{slot.num}</td>
                                              <td className="fs-11">{slot.date.toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: '2-digit' })}</td>
                                              <td className="fs-11 text-end fw-semibold">{formatCurrency(slot.amount, curOf(loan))}</td>
                                              <td className="text-center" style={{ width: 80 }}>
                                                {slot.status === 'paid'
                                                  ? <Badge color="success" pill className="fs-10">✓ Paid</Badge>
                                                  : slot.status === 'overdue'
                                                  ? <Badge color="danger" pill className="fs-10">Overdue</Badge>
                                                  : <Badge color="light" pill className="fs-10 text-muted">Upcoming</Badge>}
                                              </td>
                                              <td style={{ width: 50 }}>
                                                {slot.status !== 'paid' && loan.status !== 'fully_repaid' && (
                                                  <button
                                                    className="btn btn-sm btn-ghost-success p-0 px-1 fs-11"
                                                    title="Log this payment"
                                                    onClick={() => openRepayModal(loan, slot.date.toLocaleDateString('en-CA'), slot.amount)}
                                                  >
                                                    Log
                                                  </button>
                                                )}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </Table>
                                    </div>
                                  </div>
                                );
                              }
                              // Fallback: plain repayment history when no schedule
                              if (loanRepayments.length > 0) {
                                return (
                                  <div className="mb-3">
                                    <small className="text-muted d-block mb-1">Repayment History</small>
                                    <div className="table-responsive">
                                      <Table size="sm" className="mb-0">
                                        <tbody>
                                          {loanRepayments.map(r => (
                                            <tr key={r.id}>
                                              <td className="fs-11">{new Date(r.date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short' })}</td>
                                              <td className="fs-11 text-end text-success fw-semibold">{formatCurrency(r.amount, curOf(loan))}</td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </Table>
                                    </div>
                                  </div>
                                );
                              }
                              return null;
                            })()}

                            <div className="d-flex gap-2">
                              {loan.status !== 'fully_repaid' && (
                                <Button color="success" size="sm" className="flex-grow-1" onClick={() => openRepayModal(loan)}>
                                  <i className="ri-money-dollar-circle-line me-1"></i>
                                  {activeTab === 'given' ? 'Log Received' : 'Log Payment'}
                                </Button>
                              )}
                              <Button color="soft-secondary" size="sm" onClick={() => openScheduleModal(loan)} title="Edit repayment schedule">
                                <i className="ri-calendar-2-line"></i>
                              </Button>
                              <Button color="soft-danger" size="sm" onClick={() => handleDeleteLoan(loan)} disabled={deletingLoan === loan.id} title="Delete loan">
                                {deletingLoan === loan.id ? <Spinner size="sm" /> : <i className="ri-delete-bin-line"></i>}
                              </Button>
                            </div>
                          </CardBody>
                        </Card>
                      </Col>
                    );
                  })}
                </Row>
              )}
            </CardBody>
          </Card>
        </Container>
      </div>

      {/* Add Loan Modal */}
      <Modal isOpen={modal} toggle={closeLoanModal} centered size="md">
        <ModalHeader toggle={closeLoanModal}>Add Loan</ModalHeader>
        <ModalBody>
          {error && <Alert color="danger">{error}</Alert>}
          <Form>
            <FormGroup>
              <Label>Direction</Label>
              <Input type="select" name="direction" value={loanForm.values.direction} onChange={loanForm.handleChange}>
                <option value="given">I gave money (Loan Given)</option>
                <option value="taken">I borrowed money (Loan Taken)</option>
              </Input>
            </FormGroup>
            <FormGroup>
              <Label>{loanForm.values.direction === 'given' ? 'Lent To' : 'Borrowed From'} <span className="text-danger">*</span></Label>
              <Input
                type="select"
                value={otherPerson ? '__other__' : loanForm.values.person_id}
                onChange={e => handlePersonSelect(e.target.value)}
              >
                <option value="">Select person...</option>
                {people.length > 0 && (
                  <optgroup label="Splits contacts">
                    {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </optgroup>
                )}
                <option value="__other__">Someone else — type a name…</option>
              </Input>
              {otherPerson && (
                <Input
                  className="mt-2"
                  name="person_name"
                  placeholder="Person name"
                  value={loanForm.values.person_name}
                  onChange={loanForm.handleChange} onBlur={loanForm.handleBlur}
                  invalid={loanForm.touched.person_name && !!loanForm.errors.person_name}
                />
              )}
              {loanForm.submitCount > 0 && !loanForm.values.person_name.trim() ? (
                <small className="text-danger d-block">Please pick or enter a person</small>
              ) : (
                <small className="text-muted">
                  {loanForm.values.person_id
                    ? 'This loan will roll into their Splits balance and settle together.'
                    : 'Pick a Splits contact to settle this loan together with their splits.'}
                </small>
              )}
            </FormGroup>
            <Row>
              <Col md={6}>
                <FormGroup>
                  <Label>Amount ({newLoanCurrency}) <span className="text-danger">*</span></Label>
                  <Input
                    type="number" name="principal" placeholder="0.00"
                    value={loanForm.values.principal}
                    onChange={loanForm.handleChange} onBlur={loanForm.handleBlur}
                    invalid={loanForm.touched.principal && !!loanForm.errors.principal}
                  />
                </FormGroup>
              </Col>
              <Col md={6}>
                <FormGroup>
                  <Label>Date <span className="text-danger">*</span></Label>
                  <Input type="date" name="date" value={loanForm.values.date} onChange={loanForm.handleChange} />
                </FormGroup>
              </Col>
            </Row>
            <FormGroup>
              <Label>Due / Return Date</Label>
              <Input type="date" name="due_date" value={loanForm.values.due_date} onChange={loanForm.handleChange} />
              <small className="text-muted">Leave blank if no fixed date</small>
            </FormGroup>
            <div className="mb-3">
              <div className="form-check form-switch mb-2">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="alreadyInBalanceToggle"
                  checked={alreadyInBalance}
                  onChange={e => { setAlreadyInBalance(e.target.checked); loanForm.setFieldValue('account_id', ''); }}
                />
                <label className="form-check-label fw-semibold fs-13" htmlFor="alreadyInBalanceToggle">
                  Already in my balance — just track the loan
                </label>
              </div>
              {alreadyInBalance ? (
                <>
                  <small className="text-muted d-block mb-2">Only the loan record will be created. No balance or transaction changes.</small>
                  <FormGroup className="mb-0">
                    <Label>Currency</Label>
                    <Input type="select" value={newLoanCurrency} onChange={e => setLoanCurrency(e.target.value)}>
                      {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
                    </Input>
                  </FormGroup>
                </>
              ) : (
                <FormGroup className="mb-0">
                  <Label>{loanForm.values.direction === 'given' ? 'Paid From' : 'Received In'} <span className="text-danger">*</span></Label>
                  <Input
                    type="select" name="account_id"
                    value={loanForm.values.account_id}
                    onChange={loanForm.handleChange}
                  >
                    <option value="">Select account...</option>
                    {accounts.map(a => <option key={a.id} value={a.id}>{accountOptionLabel(a)}</option>)}
                  </Input>
                </FormGroup>
              )}
            </div>
            <FormGroup>
              <Label>Notes</Label>
              <Input
                type="textarea" name="notes" rows={2}
                placeholder="e.g. Return in 3 months, monthly 5,000..."
                value={loanForm.values.notes} onChange={loanForm.handleChange}
              />
            </FormGroup>

            <div className="mb-2">
              <div className="form-check form-switch mb-2">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="scheduleToggle"
                  checked={showScheduleForm}
                  onChange={e => setShowScheduleForm(e.target.checked)}
                />
                <label className="form-check-label fw-semibold fs-13" htmlFor="scheduleToggle">
                  Set up monthly repayment schedule
                </label>
              </div>
              {showScheduleForm && (
                <div className="border rounded p-3 bg-light">
                  <Row>
                    <Col md={6}>
                      <FormGroup className="mb-2">
                        <Label className="fs-13">Monthly Installment ({newLoanCurrency})</Label>
                        <Input
                          type="number"
                          placeholder="e.g. 5000"
                          value={scheduleInstallment}
                          onChange={e => setScheduleInstallment(e.target.value)}
                        />
                      </FormGroup>
                    </Col>
                    <Col md={6}>
                      <FormGroup className="mb-2">
                        <Label className="fs-13">First Payment Date</Label>
                        <Input
                          type="date"
                          value={scheduleStartDate}
                          onChange={e => setScheduleStartDate(e.target.value)}
                        />
                      </FormGroup>
                    </Col>
                  </Row>
                  {scheduleInstallment && scheduleStartDate && loanForm.values.due_date && (() => {
                    const months = Math.round(
                      (new Date(loanForm.values.due_date).getTime() - new Date(scheduleStartDate).getTime())
                      / (1000 * 60 * 60 * 24 * 30)
                    ) + 1;
                    return <small className="text-muted">{months} payment(s) × {formatCurrency(Number(scheduleInstallment), newLoanCurrency)}</small>;
                  })()}
                </div>
              )}
            </div>
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => { setModal(false); loanForm.resetForm(); }}>Cancel</Button>
          <Button color="success" onClick={() => loanForm.handleSubmit()} disabled={saving}>
            {saving && <Spinner size="sm" className="me-2" />}
            Add Loan
          </Button>
        </ModalFooter>
      </Modal>

      {/* Repayment Modal */}
      <Modal isOpen={repayModal} toggle={() => setRepayModal(false)} centered>
        <ModalHeader toggle={() => setRepayModal(false)}>
          {selectedLoan?.direction === 'given' ? 'Log Repayment Received' : 'Log Repayment Made'}
        </ModalHeader>
        <ModalBody>
          {error && <Alert color="danger">{error}</Alert>}
          {selectedLoan && (
            <div className="bg-light rounded p-3 mb-3">
              <div className="d-flex justify-content-between">
                <small className="text-muted">Person</small>
                <small className="fw-semibold">{selectedLoan.person_name}</small>
              </div>
              <div className="d-flex justify-content-between mt-1">
                <small className="text-muted">Principal</small>
                <small className="fw-semibold">{formatCurrency(selectedLoan.principal, curOf(selectedLoan))}</small>
              </div>
              <div className="d-flex justify-content-between mt-1">
                <small className="text-muted">Outstanding</small>
                <small className="fw-semibold text-danger">{formatCurrency(selectedLoan.outstanding, curOf(selectedLoan))}</small>
              </div>
            </div>
          )}
          <Form>
            <FormGroup>
              <Label>Date <span className="text-danger">*</span></Label>
              <Input type="date" value={repayDate} onChange={e => setRepayDate(e.target.value)} />
            </FormGroup>
            <FormGroup>
              <Label>Amount ({curOf(selectedLoan)}) <span className="text-danger">*</span></Label>
              <Input type="number" value={repayAmount} onChange={e => setRepayAmount(e.target.value)} />
            </FormGroup>
            <FormGroup check className="mb-3">
              <Input
                type="checkbox"
                id="repayAlreadyPaidCheck"
                checked={repayAlreadyPaid}
                onChange={e => { setRepayAlreadyPaid(e.target.checked); setRepayAccount(''); }}
              />
              <Label check htmlFor="repayAlreadyPaidCheck" className="ms-2">
                Already paid — balance already reflects this
              </Label>
            </FormGroup>
            {repayAlreadyPaid ? (
              <div className="alert alert-info p-2 mb-3 fs-13">
                <i className="ri-information-line me-1"></i>
                Outstanding will be reduced. No account balance changes.
              </div>
            ) : (
              <FormGroup>
                <Label>{selectedLoan?.direction === 'given' ? 'Received In' : 'Paid From'} <span className="text-danger">*</span></Label>
                <Input type="select" value={repayAccount} onChange={e => setRepayAccount(e.target.value)}>
                  <option value="">Select account...</option>
                  {repayAccounts.map(a => <option key={a.id} value={a.id}>{accountOptionLabel(a)}</option>)}
                </Input>
                {repayAccounts.length === 0 && (
                  <small className="text-warning d-block mt-1">No {curOf(selectedLoan)} account yet — add one on Accounts, or tick "Already paid".</small>
                )}
              </FormGroup>
            )}
            <FormGroup>
              <Label>Note</Label>
              <Input type="text" value={repayNote} onChange={e => setRepayNote(e.target.value)} placeholder="e.g. Bank transfer, partial payment..." />
            </FormGroup>
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setRepayModal(false)}>Cancel</Button>
          <Button color="success" onClick={handleRepayment} disabled={saving}>
            {saving && <Spinner size="sm" className="me-2" />}
            Log Repayment
          </Button>
        </ModalFooter>
      </Modal>

      {/* Schedule Edit Modal */}
      <Modal isOpen={scheduleModal} toggle={() => setScheduleModal(false)} centered>
        <ModalHeader toggle={() => setScheduleModal(false)}>
          Repayment Schedule — {scheduleLoan?.person_name}
        </ModalHeader>
        <ModalBody>
          <p className="text-muted fs-13 mb-3">
            Set a monthly installment and first payment date. The schedule will show each month's status automatically.
          </p>
          <Row>
            <Col md={6}>
              <FormGroup>
                <Label>Monthly Installment ({curOf(scheduleLoan)})</Label>
                <Input
                  type="number"
                  placeholder="e.g. 5000"
                  value={scheduleEditInstallment}
                  onChange={e => setScheduleEditInstallment(e.target.value)}
                />
              </FormGroup>
            </Col>
            <Col md={6}>
              <FormGroup>
                <Label>First Payment Date</Label>
                <Input
                  type="date"
                  value={scheduleEditStartDate}
                  onChange={e => setScheduleEditStartDate(e.target.value)}
                />
              </FormGroup>
            </Col>
          </Row>
          {scheduleEditInstallment && scheduleEditStartDate && scheduleLoan?.due_date && (() => {
            const months = Math.round(
              (new Date(scheduleLoan.due_date).getTime() - new Date(scheduleEditStartDate).getTime())
              / (1000 * 60 * 60 * 24 * 30)
            ) + 1;
            return (
              <div className="alert alert-info p-2 fs-13">
                {months} payment(s) × {formatCurrency(Number(scheduleEditInstallment), curOf(scheduleLoan))} = {formatCurrency(months * Number(scheduleEditInstallment), curOf(scheduleLoan))}
              </div>
            );
          })()}
          {(scheduleEditInstallment || scheduleEditStartDate) && (
            <button className="btn btn-link btn-sm text-danger p-0" onClick={() => { setScheduleEditInstallment(''); setScheduleEditStartDate(''); }}>
              Clear schedule
            </button>
          )}
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setScheduleModal(false)}>Cancel</Button>
          <Button color="primary" onClick={handleSaveSchedule} disabled={scheduleSaving}>
            {scheduleSaving && <Spinner size="sm" className="me-2" />}
            Save Schedule
          </Button>
        </ModalFooter>
      </Modal>
    </React.Fragment>
  );
};

export default Loans;