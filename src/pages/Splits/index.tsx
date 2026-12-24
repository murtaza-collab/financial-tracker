import React, { useEffect, useState } from 'react';
import { Container, Row, Col, Card, CardBody, CardHeader, Button, Modal, ModalHeader, ModalBody, ModalFooter, Form, FormGroup, Label, Input, Alert, Badge, Spinner, Table, Nav, NavItem, NavLink, Progress } from 'reactstrap';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, curOf, currencyInfo, currenciesIn, CURRENCIES, Totals, addTo, supportedCurrency } from '../../lib/currency';
import { useDefaultCurrency } from '../../hooks/useDefaultCurrency';
import CurrencyTotals from '../../Components/Common/CurrencyTotals';
import { balanceAfter, accountOptionLabel } from '../../lib/balances';
import { sinceLastSettled } from '../../lib/splitLedger';
import BreadCrumb from '../../Components/Common/BreadCrumb';

interface Person { id: string; name: string; phone: string; email: string | null; notes: string; opening_balance: number; linked_user_id: string | null; link_status: string | null; }
interface Outing {
  id: string; place_name: string; date: string; total_amount: number;
  total_people: number; your_share: number; paid_by: string; notes: string;
  transaction_id: string; paid_by_person_id: string | null;
  currency?: string;
  created_at?: string;
  outing_participants: { person_id: string; share_amount: number; split_people: { name: string } }[];
}
interface Settlement {
  id: string; person_id: string; amount: number; date: string; notes: string;
  direction?: string;
  currency?: string;
  created_at?: string;
  accounts?: { name: string };
}
// Loans linked to a Splits contact — they roll into that person's net balance
interface PersonLoan {
  id: string; person_id: string; person_name: string; direction: string;
  outstanding: number; date: string; status: string;
  currency?: string;
}
interface PendingInvite {
  person_id: string; creator_id: string; creator_name: string | null;
  creator_email: string | null; invited_as: string;
}
// A split_people row where the current user is the *counterparty* (linked_user_id = me)
interface SharedPerson {
  id: string; user_id: string; name: string; opening_balance: number; notes: string | null;
}
interface SharedOuting {
  id: string; place_name: string; date: string; total_amount: number; total_people: number;
  your_share: number; paid_by_person_id: string | null;
  currency?: string;
  outing_participants: { person_id: string; share_amount: number }[];
}

// Ledger model: the user collects every share — the payer's too — and repays the
// payer the full bill. A payer isn't an outing_participants row; their share
// equals your_share since outings split evenly.
type ShareOuting = { your_share: number; paid_by_person_id: string | null; outing_participants: { person_id: string; share_amount: number }[] };
const isInOuting = (o: ShareOuting, personId: string) =>
  o.paid_by_person_id === personId || !!o.outing_participants?.some(p => p.person_id === personId);
const shareOf = (o: ShareOuting, personId: string) =>
  o.paid_by_person_id === personId
    ? Number(o.your_share) || 0
    : Number(o.outing_participants?.find(p => p.person_id === personId)?.share_amount) || 0;

// Sentinel for "I paid" in the outing payer dropdown (person ids are uuids)
const PAYER_ME = 'me';
// Sentinel for "no account" in the settlement dropdown — record it in Splits only
const NO_ACCOUNT = 'none';

// Round to the currency's smallest unit — uneven splits leave fractions that
// shouldn't block "settled" (whole rupees for PKR, cents for USD).
const roundIn = (v: number, currency: string) => {
  const f = Math.pow(10, currencyInfo(currency).decimals);
  return Math.round(v * f) / f;
};

const Splits = () => {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('people');
  const [peopleFilter, setPeopleFilter] = useState<'all' | 'to_receive' | 'to_pay' | 'settled'>('all');
  const [people, setPeople] = useState<Person[]>([]);
  const [outings, setOutings] = useState<Outing[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [personLoans, setPersonLoans] = useState<PersonLoan[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  // Opening balances on contacts are in the user's default currency
  const defaultCurrency = useDefaultCurrency(user?.id);

  const [personModal, setPersonModal] = useState(false);
  const [settlementModal, setSettlementModal] = useState(false);
  const [summary, setSummary] = useState<{ name: string; text: string; copied: boolean } | null>(null);
  const [outingModal, setOutingModal] = useState(false);
  const [editPerson, setEditPerson] = useState<Person | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [personName, setPersonName] = useState('');
  const [personPhone, setPersonPhone] = useState('');
  const [personEmail, setPersonEmail] = useState('');
  const [personNotes, setPersonNotes] = useState('');
  const [personOpeningBalance, setPersonOpeningBalance] = useState('');

  const [settleAmount, setSettleAmount] = useState('');
  // Part of settleAmount that actually moved through the account; '' = all of it
  const [settleViaAccount, setSettleViaAccount] = useState('');
  const [settleAccount, setSettleAccount] = useState('');
  const [settleDate, setSettleDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [settleNote, setSettleNote] = useState('');
  const [settleDirection, setSettleDirection] = useState<'received' | 'paid'>('received');
  const [applyToLoans, setApplyToLoans] = useState(true);
  // A person's balance is per currency; a settlement clears one currency at a time
  const [settleCurrency, setSettleCurrency] = useState('PKR');

  const [outingName, setOutingName] = useState('');
  const [outingDate, setOutingDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [outingAmount, setOutingAmount] = useState('');
  const [outingPayer, setOutingPayer] = useState('');
  const [outingParticipants, setOutingParticipants] = useState<string[]>([]);
  const [outingIncludeMe, setOutingIncludeMe] = useState(true);
  const [outingCurrency, setOutingCurrency] = useState('PKR');

  // Phase 2 — splits shared with ME (I'm the counterparty)
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [sharedPeople, setSharedPeople] = useState<SharedPerson[]>([]);
  const [sharedOutings, setSharedOutings] = useState<SharedOuting[]>([]);
  const [sharedSettlements, setSharedSettlements] = useState<Settlement[]>([]);
  const [creators, setCreators] = useState<{ id: string; name: string | null; email: string | null; currency?: string | null }[]>([]);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  document.title = 'Splits & Recoveries | Finance Portal';

  const fetchData = async () => {
    setLoading(true);
    // Phase 1: flag which of your contacts are real app users (matched by email).
    // Foundation only — this shares nothing; it just sets linked_user_id / link_status.
    await supabase.rpc('refresh_split_links');
    const [{ data: peopleData }, { data: outingData }, { data: settlementData }, { data: accData }, { data: loanData }] = await Promise.all([
      supabase.from('split_people').select('*').eq('user_id', user?.id).order('name'),
      supabase.from('outings').select('*, outing_participants(person_id, share_amount, split_people(name))').eq('user_id', user?.id).order('date', { ascending: false }),
      supabase.from('settlements').select('*, accounts!settlements_account_id_fkey(name)').eq('user_id', user?.id).order('date', { ascending: false }),
      supabase.from('accounts').select('id, name, balance, type, credit_limit, currency').eq('user_id', user?.id).eq('is_archived', false).order('name', { ascending: true }),
      // Only loans tied to a contact; oldest first so settlements clear them FIFO
      supabase.from('loans').select('id, person_id, person_name, direction, outstanding, date, status, currency')
        .eq('user_id', user?.id).not('person_id', 'is', null).order('date', { ascending: true }),
    ]);
    if (peopleData) setPeople(peopleData);
    if (outingData) setOutings(outingData as Outing[]);
    if (settlementData) setSettlements(settlementData);
    if (accData) setAccounts(accData);
    setPersonLoans((loanData as PersonLoan[]) || []);
    setLoading(false);
  };

  // Phase 2: discover & load splits where I'm the counterparty (read-only).
  const fetchShared = async () => {
    // Link any contact whose email matches my login, then read my pending invites.
    await supabase.rpc('claim_split_links');
    const { data: invites } = await supabase.rpc('my_pending_split_invites');
    setPendingInvites((invites as PendingInvite[]) || []);

    const { data: sp } = await supabase
      .from('split_people')
      .select('id, user_id, name, opening_balance, notes')
      .eq('linked_user_id', user?.id)
      .eq('link_status', 'accepted');
    const shared = (sp as SharedPerson[]) || [];
    setSharedPeople(shared);

    if (shared.length) {
      const creatorIds = Array.from(new Set(shared.map(p => p.user_id)));
      const personIds = shared.map(p => p.id);
      const [{ data: sOutings }, { data: sSettlements }, { data: sCreators }] = await Promise.all([
        supabase.from('outings').select('id, place_name, date, total_amount, total_people, your_share, paid_by_person_id, currency, outing_participants(person_id, share_amount)').in('user_id', creatorIds),
        supabase.from('settlements').select('*').in('person_id', personIds),
        supabase.from('profiles').select('id, name, email, currency').in('id', creatorIds),
      ]);
      setSharedOutings((sOutings as SharedOuting[]) || []);
      setSharedSettlements((sSettlements as Settlement[]) || []);
      setCreators(sCreators || []);
    } else {
      setSharedOutings([]);
      setSharedSettlements([]);
      setCreators([]);
    }
  };

  const resendInvite = async (personId: string) => {
    setRespondingId(personId);
    try {
      await supabase.rpc('resend_split_invite', { p_person_id: personId });
      await fetchData();
    } finally {
      setRespondingId(null);
    }
  };

  const respondInvite = async (personId: string, accept: boolean) => {
    setRespondingId(personId);
    try {
      await supabase.rpc('respond_to_split_invite', { p_person_id: personId, p_accept: accept });
      await fetchShared();
    } finally {
      setRespondingId(null);
    }
  };

  // The creator's opening balance on me is in the creator's default currency
  const sharedOpeningCurrency = (personId: string) => {
    const person = sharedPeople.find(p => p.id === personId);
    return supportedCurrency(creators.find(c => c.id === person?.user_id)?.currency);
  };

  // Currencies with any activity between me and this creator
  const sharedCurrencies = (personId: string): string[] => {
    const person = sharedPeople.find(p => p.id === personId);
    const rows: { currency?: string | null }[] = [
      ...sharedOutings.filter(o => isInOuting(o, personId)),
      ...sharedSettlements.filter(s => s.person_id === personId),
    ];
    if (Number(person?.opening_balance)) rows.push({ currency: sharedOpeningCurrency(personId) });
    return rows.length ? currenciesIn(rows) : [sharedOpeningCurrency(personId)];
  };

  // Balance from the counterparty's side, in one currency. balance > 0 => I owe the creator.
  const getSharedBalance = (personId: string, currency: string) => {
    const person = sharedPeople.find(p => p.id === personId);
    const opening = currency === sharedOpeningCurrency(personId) ? Number(person?.opening_balance) || 0 : 0;
    const inCur = <T extends { currency?: string | null }>(rows: T[]) => rows.filter(r => curOf(r) === currency);
    const myOutings = inCur(sharedOutings).filter(o => isInOuting(o, personId));
    const owedByMe = myOutings.reduce((sum, o) => sum + shareOf(o, personId), 0);
    const paidByMe = inCur(sharedOutings).filter(o => o.paid_by_person_id === personId);
    const creatorOwesMe = paidByMe.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);
    const ps = inCur(sharedSettlements).filter(s => s.person_id === personId);
    const received = ps.filter(s => !s.direction || s.direction === 'received').reduce((sum, s) => sum + Number(s.amount), 0);
    const paid = ps.filter(s => s.direction === 'paid').reduce((sum, s) => sum + Number(s.amount), 0);
    const balance = roundIn(opening + owedByMe - creatorOwesMe - received + paid, currency);
    return { opening, owedByMe, creatorOwesMe, received, paid, myOutings, paidByMe, balance };
  };

  useEffect(() => { fetchData(); fetchShared(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openPersonModal = (person?: Person) => {
    setEditPerson(person || null);
    setPersonName(person?.name || '');
    setPersonPhone(person?.phone || '');
    setPersonEmail(person?.email || '');
    setPersonNotes(person?.notes || '');
    setPersonOpeningBalance(person?.opening_balance ? String(person.opening_balance) : '');
    setError('');
    setPersonModal(true);
  };

  const handleSavePerson = async () => {
    if (!personName) { setError('Please enter a name'); return; }
    const trimmedEmail = personEmail.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address');
      return;
    }
    setSaving(true);
    try {
      const payload = { name: personName, phone: personPhone || null, email: trimmedEmail || null, notes: personNotes || null, opening_balance: Number(personOpeningBalance) || 0 };
      const { error: saveErr } = editPerson
        ? await supabase.from('split_people').update(payload).eq('id', editPerson.id)
        : await supabase.from('split_people').insert({ user_id: user?.id, ...payload });
      if (saveErr) throw new Error(saveErr.message);
      setPersonModal(false);
      fetchData();
    } catch (err: any) { setError(err.message || 'Could not save. Please try again.'); }
    finally { setSaving(false); }
  };

  const handleDeletePerson = async (id: string) => {
    if (window.confirm('Delete this person? Their outing history will be kept.')) {
      const { error: delErr } = await supabase.from('split_people').delete().eq('id', id);
      if (delErr) { alert(delErr.message); return; }
      fetchData();
    }
  };

  // Loans with this contact that still have money on them, oldest first.
  // With a currency, only loans in that currency.
  const getOpenLoans = (personId: string, direction?: 'given' | 'taken', currency?: string) =>
    personLoans.filter(l =>
      l.person_id === personId &&
      Number(l.outstanding) > 0 &&
      l.status !== 'fully_repaid' &&
      (!direction || l.direction === direction) &&
      (!currency || curOf(l) === currency)
    );

  // Every currency this person has any activity in, PKR first. A contact with
  // nothing yet shows in the default currency.
  const personCurrencies = (personId: string): string[] => {
    const person = people.find(p => p.id === personId);
    const rows: { currency?: string | null }[] = [
      ...outings.filter(o => isInOuting(o, personId)),
      ...settlements.filter(s => s.person_id === personId),
      ...getOpenLoans(personId),
    ];
    if (Number(person?.opening_balance)) rows.push({ currency: defaultCurrency });
    return rows.length ? currenciesIn(rows) : [defaultCurrency];
  };

  // A person's ledger in ONE currency — different currencies are never added.
  const getPersonTab = (personId: string, currency: string) => {
    const person = people.find(p => p.id === personId);
    // Opening balances are recorded in the default currency
    const openingBalance = currency === defaultCurrency ? Number(person?.opening_balance) || 0 : 0;
    const curOutings = outings.filter(o => curOf(o) === currency);

    // Every outing this person was in (payer included) — they owe user their share
    const personOutings = curOutings.filter(o => isInOuting(o, personId));
    const outingOwed = personOutings.reduce((sum, o) => sum + shareOf(o, personId), 0);

    // Outings this person paid — user repays them the full bill
    const paidByPersonOutings = curOutings.filter(o => o.paid_by_person_id === personId);
    const userOwesToPerson = paidByPersonOutings.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);

    const personSettlements = settlements.filter(s => s.person_id === personId && curOf(s) === currency);
    const receivedSettlements = personSettlements
      .filter(s => !s.direction || s.direction === 'received')
      .reduce((sum, s) => sum + Number(s.amount), 0);
    const paidSettlements = personSettlements
      .filter(s => s.direction === 'paid')
      .reduce((sum, s) => sum + Number(s.amount), 0);

    // Loans linked to this contact. `outstanding` is already net of any repayments
    // logged on the Loans page, so it never double-counts against settlements —
    // handleSettle deducts the loan portion before writing the settlement row.
    const openLoans = getOpenLoans(personId, undefined, currency);
    const loansGivenOut = openLoans.filter(l => l.direction === 'given')
      .reduce((sum, l) => sum + Number(l.outstanding), 0);
    const loansTakenOut = openLoans.filter(l => l.direction === 'taken')
      .reduce((sum, l) => sum + Number(l.outstanding), 0);

    // positive = they owe user; negative = user owes them
    const balance = roundIn(openingBalance + outingOwed + loansGivenOut
      - userOwesToPerson - loansTakenOut - receivedSettlements + paidSettlements, currency);

    return {
      personOutings, paidByPersonOutings, personSettlements, openingBalance, outingOwed, userOwesToPerson,
      receivedSettlements, paidSettlements, openLoans, loansGivenOut, loansTakenOut, balance,
    };
  };

  // Net balance per currency: { PKR: 5000, USD: -20 }
  const getPersonBalances = (personId: string): Totals =>
    personCurrencies(personId).reduce<Totals>((t, c) => addTo(t, c, getPersonTab(personId, c).balance), {});
  const nonZero = (t: Totals) => Object.entries(t).filter(([, v]) => v !== 0);

  const openOutingModal = () => {
    setOutingName('');
    setOutingDate(new Date().toLocaleDateString('en-CA'));
    setOutingAmount('');
    setOutingPayer('');
    setOutingParticipants([]);
    setOutingIncludeMe(true);
    setOutingCurrency(defaultCurrency);
    setError('');
    setOutingModal(true);
  };

  const toggleOutingParticipant = (id: string) => {
    setOutingParticipants(prev => prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]);
  };

  const handleAddOuting = async () => {
    if (!outingName || !outingAmount || !outingPayer) {
      setError('Please fill all required fields');
      return;
    }
    const paidByMe = outingPayer === PAYER_ME;
    if (paidByMe && outingParticipants.length === 0) {
      setError('Select at least one person to split with');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const amount = Number(outingAmount);
      const payer = people.find(p => p.id === outingPayer);
      // total people = participants + user (unless paying on their behalf) + payer when a contact paid
      const includeMe = !paidByMe || outingIncludeMe;
      const totalPeople = outingParticipants.length + (includeMe ? 1 : 0) + (paidByMe ? 0 : 1);
      const sharePerPerson = amount / totalPeople;

      const { data: newOuting, error: outingErr } = await supabase.from('outings').insert({
        user_id: user?.id,
        place_name: outingName,
        date: outingDate,
        total_amount: amount,
        total_people: totalPeople,
        // 0 = paid on their behalf — the full bill is recoverable
        your_share: includeMe ? sharePerPerson : 0,
        paid_by: paidByMe ? 'me' : payer?.name || 'Someone else',
        paid_by_person_id: paidByMe ? null : outingPayer,
        notes: null,
        // Splits-only entry: no transaction, no account balance change
        transaction_id: null,
        // No account to take it from, so the currency is sent explicitly
        currency: outingCurrency,
      }).select().single();

      if (outingErr) throw new Error(outingErr.message);

      if (outingParticipants.length > 0) {
        const rows = outingParticipants.map(personId => ({
          outing_id: newOuting.id,
          user_id: user?.id,
          person_id: personId,
          share_amount: sharePerPerson,
        }));
        const { error: partErr } = await supabase.from('outing_participants').insert(rows);
        if (partErr) throw new Error(partErr.message);
      }

      setOutingModal(false);
      fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // Split a settlement across the person's outstanding loans (oldest first), and
  // return what's left over for the split side. Keeping the two apart is what
  // stops a loan-inclusive settlement from being counted twice in the balance.
  const allocateSettlement = (
    personId: string,
    direction: 'received' | 'paid',
    amount: number,
    includeLoans: boolean,
    currency: string,
  ) => {
    // They pay me -> clears loans I gave. I pay them -> clears loans I took.
    // Only loans in the currency being settled.
    const loans = includeLoans ? getOpenLoans(personId, direction === 'received' ? 'given' : 'taken', currency) : [];
    const toLoans: { loan: PersonLoan; amount: number }[] = [];
    let remaining = amount;
    for (const loan of loans) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, Number(loan.outstanding));
      if (take > 0) {
        toLoans.push({ loan, amount: take });
        remaining -= take;
      }
    }
    const loanTotal = toLoans.reduce((s, a) => s + a.amount, 0);
    return { toLoans, loanTotal, splitPortion: remaining };
  };

  // Prefill direction and amount from the balance in the chosen currency
  const pickSettleCurrency = (personId: string, currency: string) => {
    setSettleCurrency(currency);
    const { balance } = getPersonTab(personId, currency);
    setSettleDirection(balance >= 0 ? 'received' : 'paid');
    setSettleAmount(String(Math.abs(balance)));
    setSettleViaAccount('');
    setSettleAccount('');
  };

  const openSettlementModal = (person: Person) => {
    setSelectedPerson(person);
    // Default to the first currency with money still owed either way
    const owing = nonZero(getPersonBalances(person.id));
    pickSettleCurrency(person.id, owing.length ? owing[0][0] : personCurrencies(person.id)[0]);
    setSettleDate(new Date().toLocaleDateString('en-CA'));
    setSettleNote('');
    setApplyToLoans(true);
    setError('');
    setSettlementModal(true);
  };

  const handleSettle = async () => {
    if (!selectedPerson || !settleAmount || !settleAccount) {
      setError('Please fill all required fields');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const amount = Number(settleAmount);
      const noAccount = settleAccount === NO_ACCOUNT;
      const accountId = noAccount ? null : settleAccount;
      // Only this much touches the account; the rest is settled off-account
      const viaAccount = noAccount ? 0 : settleViaAccount === '' ? amount : Number(settleViaAccount);
      if (!noAccount && (viaAccount <= 0 || viaAccount > amount)) {
        throw new Error('Amount via account must be more than 0 and not more than the total settled');
      }
      const offAccount = amount - viaAccount;
      // Fresh balance at submit time — page state may be stale
      const { data: acc } = noAccount ? { data: null } : await supabase
        .from('accounts').select('balance, type, currency').eq('id', settleAccount).single();
      if (acc && curOf(acc) !== settleCurrency) {
        throw new Error(`That account is in ${curOf(acc)} — pick a ${settleCurrency} account for a ${settleCurrency} settlement`);
      }
      const { toLoans, splitPortion } = allocateSettlement(
        selectedPerson.id, settleDirection, amount, applyToLoans, settleCurrency,
      );

      // One transaction for the full amount — it was one real payment, however
      // it gets divided between loans and splits below. Skipped for "no account".
      const { data: tx } = noAccount ? { data: null } : await supabase.from('transactions').insert({
        user_id: user?.id,
        date: new Date(settleDate).toISOString(),
        amount: viaAccount,
        type: settleDirection === 'received' ? 'reimbursement_received' : 'expense',
        account_id: settleAccount,
        category: settleDirection === 'received' ? 'Reimbursement' : 'Split Settlement',
        note: settleNote || (settleDirection === 'received'
          ? `Settlement from ${selectedPerson.name}`
          : `Payment to ${selectedPerson.name}`),
      }).select().single();

      if (acc) {
        const newBalance = balanceAfter(acc.balance, acc.type, settleDirection === 'received' ? 'in' : 'out', viaAccount);
        await supabase.from('accounts').update({ balance: newBalance }).eq('id', settleAccount);
      }

      // Loan portion: record a repayment and draw down each loan's outstanding.
      for (const { loan, amount: applied } of toLoans) {
        const { error: repayErr } = await supabase.from('loan_repayments').insert({
          loan_id: loan.id,
          user_id: user?.id,
          amount: applied,
          date: settleDate,
          transaction_id: tx?.id || null,
        });
        if (repayErr) throw new Error(repayErr.message);

        const newOutstanding = Math.max(0, Number(loan.outstanding) - applied);
        await supabase.from('loans').update({
          outstanding: newOutstanding,
          status: newOutstanding === 0 ? 'fully_repaid' : 'active',
        }).eq('id', loan.id);
      }

      // Split portion: only what wasn't absorbed by loans, so the balance
      // isn't reduced twice for the same money.
      if (splitPortion > 0) {
        const { error: settleErr } = await supabase.from('settlements').insert({
          user_id: user?.id,
          person_id: selectedPerson.id,
          amount: splitPortion,
          date: settleDate,
          account_id: accountId,
          notes: [settleNote, offAccount > 0 ? `${formatCurrency(offAccount, settleCurrency)} settled without account` : '']
            .filter(Boolean).join(' · ') || null,
          direction: settleDirection,
          currency: settleCurrency,
        });
        if (settleErr) throw new Error(settleErr.message);
      }

      setSettlementModal(false);
      fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // Clear the oldest debits first (FIFO) using the settled pool; return only
  // what's still unpaid, with the first partially-paid item at its remainder.
  const fifoUnpaid = (items: { place: string; text: string; amount: number }[], pool: number) => {
    let remaining = pool;
    const unpaid: { place: string; text: string; show: number; partial: boolean }[] = [];
    items.forEach(it => {
      if (remaining >= it.amount) {
        remaining -= it.amount; // fully cleared — drop from list
      } else if (remaining > 0) {
        unpaid.push({ place: it.place, text: it.text, show: it.amount - remaining, partial: true });
        remaining = 0;
      } else {
        unpaid.push({ place: it.place, text: it.text, show: it.amount, partial: false });
      }
    });
    return { unpaid, cleared: pool - remaining };
  };

  // WhatsApp summary: one section per currency, each with its own net
  const generateSummary = (person: Person) => {
    const currencies = personCurrencies(person.id);
    const multi = currencies.length > 1;
    let text = `*${person.name} - Balance Summary*\n`;
    const nets: string[] = [];
    currencies.forEach(c => {
      const part = summaryFor(person, c);
      if (!part.body && part.balance === 0) return;
      text += multi ? `\n*— ${c} —*\n` : '\n';
      text += part.body;
      if (part.balance !== 0) {
        nets.push(part.balance > 0
          ? `${person.name} owes you ${formatCurrency(part.balance, c)}`
          : `You owe ${person.name} ${formatCurrency(Math.abs(part.balance), c)}`);
      }
    });
    text += nets.length === 0
      ? `\n*Net: All settled ✓*`
      : nets.length === 1 ? `\n*Net: ${nets[0]}*` : `\n*Net:*\n${nets.map(n => `*${n}*`).join('\n')}`;
    setSummary({ name: person.name, text, copied: false });
    copySummary(text);
  };

  const summaryFor = (person: Person, currency: string) => {
    const fmt = (v: number) => formatCurrency(v, currency);
    const tab = getPersonTab(person.id, currency);
    const { openLoans, balance } = tab;

    // A settlement pays the net of both sides, so once one brings the splits to
    // zero, list only what came after it. Otherwise the offset amount would show
    // as unpaid on both sides.
    const ledger = [
      ...tab.personOutings.map(o => ({
        delta: shareOf(o, person.id) - (o.paid_by_person_id === person.id ? Number(o.total_amount) || 0 : 0),
        date: o.date, created_at: o.created_at, isSettlement: false, id: o.id,
      })),
      ...tab.personSettlements.map(s => ({
        delta: s.direction === 'paid' ? Number(s.amount) : -Number(s.amount),
        date: s.date, created_at: s.created_at, isSettlement: true, id: s.id,
      })),
    ];
    const current = sinceLastSettled(ledger, tab.openingBalance, v => roundIn(v, currency) === 0);
    const currentIds = new Set(current.map(e => e.id));
    const openingBalance = current.length === ledger.length ? tab.openingBalance : 0;
    const personOutings = tab.personOutings.filter(o => currentIds.has(o.id));
    const paidByPersonOutings = tab.paidByPersonOutings.filter(o => currentIds.has(o.id));
    const openSettlements = tab.personSettlements.filter(s => currentIds.has(s.id));
    const receivedSettlements = openSettlements.filter(s => s.direction !== 'paid').reduce((sum, s) => sum + Number(s.amount), 0);
    const paidSettlements = openSettlements.filter(s => s.direction === 'paid').reduce((sum, s) => sum + Number(s.amount), 0);

    // "they owe you" debits, oldest first
    const owedItems: { place: string; text: string; amount: number }[] = [];
    if (openingBalance > 0) owedItems.push({ place: 'Previous balance', text: `Previous balance - ${fmt(openingBalance)}`, amount: openingBalance });
    [...personOutings].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()).forEach(o => {
      const share = shareOf(o, person.id);
      const isOnBehalf = o.your_share === 0 && !o.paid_by_person_id;
      const text = isOnBehalf
        ? `${o.place_name} - ${fmt(share)}`
        : `${o.place_name} - ${fmt(o.total_amount)}/${o.total_people} = ${fmt(share)}`;
      owedItems.push({ place: o.place_name, text, amount: share });
    });

    // "you owe them" debits, oldest first
    const youOweItems: { place: string; text: string; amount: number }[] = [];
    [...paidByPersonOutings].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()).forEach(o => {
      youOweItems.push({ place: o.place_name, text: `${o.place_name} - you paid ${fmt(o.total_amount)}`, amount: Number(o.total_amount) || 0 });
    });

    const owed = fifoUnpaid(owedItems, receivedSettlements);
    const youOwe = fifoUnpaid(youOweItems, paidSettlements);

    let text = '';

    if (owed.unpaid.length > 0) {
      text += `*${person.name} owes you:*\n`;
      owed.unpaid.forEach(it => {
        text += it.partial ? `${it.place} - ${fmt(it.show)} (partial)\n` : `${it.text}\n`;
      });
      const sub = owed.unpaid.reduce((s, it) => s + it.show, 0);
      text += `Subtotal: ${fmt(sub)}\n`;
      if (owed.cleared > 0) text += `(${fmt(owed.cleared)} already paid — older items cleared)\n`;
    }

    if (youOwe.unpaid.length > 0) {
      text += `\n*You owe ${person.name}:*\n`;
      youOwe.unpaid.forEach(it => {
        text += it.partial ? `${it.place} - ${fmt(it.show)} (partial)\n` : `${it.text}\n`;
      });
      const sub = youOwe.unpaid.reduce((s, it) => s + it.show, 0);
      text += `Subtotal: ${fmt(sub)}\n`;
      if (youOwe.cleared > 0) text += `(${fmt(youOwe.cleared)} already paid — older items cleared)\n`;
    }

    // Loans are listed separately, not through fifoUnpaid — their `outstanding`
    // is already net of repayments, so the settlement pool must not touch them.
    const fmtLoanDate = (d: string) =>
      new Date(d).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' });

    const loansGiven = openLoans.filter(l => l.direction === 'given');
    if (loansGiven.length > 0) {
      text += `\n*Loan${loansGiven.length > 1 ? 's' : ''} you gave ${person.name}:*\n`;
      loansGiven.forEach(l => { text += `${fmtLoanDate(l.date)} - ${fmt(Number(l.outstanding))} outstanding\n`; });
      text += `Subtotal: ${fmt(loansGiven.reduce((s, l) => s + Number(l.outstanding), 0))}\n`;
    }

    const loansTaken = openLoans.filter(l => l.direction === 'taken');
    if (loansTaken.length > 0) {
      text += `\n*Loan${loansTaken.length > 1 ? 's' : ''} you took from ${person.name}:*\n`;
      loansTaken.forEach(l => { text += `${fmtLoanDate(l.date)} - ${fmt(Number(l.outstanding))} outstanding\n`; });
      text += `Subtotal: ${fmt(loansTaken.reduce((s, l) => s + Number(l.outstanding), 0))}\n`;
    }

    return { body: text, balance };
  };

  const copySummary = (text: string) => {
    navigator.clipboard.writeText(text)
      .then(() => setSummary(prev => prev && { ...prev, copied: true }))
      .catch(() => setSummary(prev => prev && { ...prev, copied: false }));
  };

  // Page totals, one per currency
  const totalPendingAll: Totals = {};
  const totalYouOwe: Totals = {};
  people.forEach(p => {
    Object.entries(getPersonBalances(p.id)).forEach(([c, b]) => {
      if (b > 0) addTo(totalPendingAll, c, b);
      if (b < 0) addTo(totalYouOwe, c, Math.abs(b));
    });
  });

  return (
    <React.Fragment>
      <div className="page-content">
        <Container fluid>
          <BreadCrumb title="Splits & Recoveries" pageTitle="Finance Portal" />

          {pendingInvites.map(inv => (
            <Alert color="info" className="d-flex flex-wrap align-items-center justify-content-between gap-2" key={inv.person_id}>
              <div>
                <i className="ri-user-shared-line me-2"></i>
                <strong>{inv.creator_name || inv.creator_email || 'Someone'}</strong> added you to their splits
                {inv.invited_as ? <> as “{inv.invited_as}”</> : null}.
                Accept to see what you owe or are owed — read-only. Declining changes nothing.
              </div>
              <div className="d-flex gap-2">
                <Button color="success" size="sm" disabled={respondingId === inv.person_id}
                  onClick={() => respondInvite(inv.person_id, true)}>
                  {respondingId === inv.person_id && <Spinner size="sm" className="me-1" />}Accept
                </Button>
                <Button color="light" size="sm" disabled={respondingId === inv.person_id}
                  onClick={() => respondInvite(inv.person_id, false)}>
                  Decline
                </Button>
              </div>
            </Alert>
          ))}

          <Row className="mb-4">
            <Col md={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Pending Recovery</p>
                      <h4 className="text-warning"><CurrencyTotals totals={totalPendingAll} primaryFirst /></h4>
                      <small className="text-muted">They owe you</small>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-warning-subtle rounded-circle fs-3"><i className="ri-arrow-down-circle-line text-warning"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">You Owe</p>
                      <h4 className="text-danger"><CurrencyTotals totals={totalYouOwe} primaryFirst /></h4>
                      <small className="text-muted">To others</small>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-danger-subtle rounded-circle fs-3"><i className="ri-arrow-up-circle-line text-danger"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">Total Outings</p>
                      <h4>{outings.length}</h4>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-info-subtle rounded-circle fs-3"><i className="ri-restaurant-line text-info"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
            <Col md={3}>
              <Card className="card-animate">
                <CardBody>
                  <div className="d-flex justify-content-between">
                    <div>
                      <p className="text-muted mb-1">People</p>
                      <h4>{people.length}</h4>
                    </div>
                    <div className="avatar-sm"><span className="avatar-title bg-success-subtle rounded-circle fs-3"><i className="ri-user-line text-success"></i></span></div>
                  </div>
                </CardBody>
              </Card>
            </Col>
          </Row>

          <Card>
            <CardHeader>
              <Nav tabs className="card-header-tabs">
                <NavItem>
                  <NavLink active={activeTab === 'people'} onClick={() => setActiveTab('people')} style={{ cursor: 'pointer' }}>
                    People & Balances
                  </NavLink>
                </NavItem>
                <NavItem>
                  <NavLink active={activeTab === 'outings'} onClick={() => setActiveTab('outings')} style={{ cursor: 'pointer' }}>
                    All Outings
                  </NavLink>
                </NavItem>
                {sharedPeople.length > 0 && (
                  <NavItem>
                    <NavLink active={activeTab === 'owed'} onClick={() => setActiveTab('owed')} style={{ cursor: 'pointer' }}>
                      Shared With Me <Badge color="info" className="ms-1">{sharedPeople.length}</Badge>
                    </NavLink>
                  </NavItem>
                )}
              </Nav>
            </CardHeader>
            <CardBody>
              {loading ? (
                <div className="text-center py-5"><Spinner color="primary" /></div>
              ) : activeTab === 'people' ? (
                <>
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                    <div className="d-flex flex-wrap gap-1">
                      {(() => {
                        // A person can be in both "pending" and "to be paid" if
                        // they owe you in one currency and you owe them in another
                        const balances = people.map(p => Object.values(getPersonBalances(p.id)));
                        const filters: { key: typeof peopleFilter; label: string; count: number; color: string }[] = [
                          { key: 'all', label: 'All', count: people.length, color: 'secondary' },
                          { key: 'to_receive', label: 'Pending (they owe you)', count: balances.filter(b => b.some(v => v > 0)).length, color: 'warning' },
                          { key: 'to_pay', label: 'To be paid (you owe)', count: balances.filter(b => b.some(v => v < 0)).length, color: 'danger' },
                          { key: 'settled', label: 'Settled', count: balances.filter(b => b.every(v => v === 0)).length, color: 'success' },
                        ];
                        return filters.map(f => (
                          <Button key={f.key} size="sm" color={peopleFilter === f.key ? f.color : `soft-${f.color}`}
                            onClick={() => setPeopleFilter(f.key)}>
                            {f.label} <Badge color="light" className="text-dark ms-1">{f.count}</Badge>
                          </Button>
                        ));
                      })()}
                    </div>
                    <div className="d-flex gap-2">
                    <Button color="primary" size="sm" onClick={openOutingModal}>
                      <i className="ri-bill-line me-1"></i> Add Group Outing
                    </Button>
                    <Button color="success" size="sm" onClick={() => openPersonModal()}>
                      <i className="ri-user-add-line me-1"></i> Add Person
                    </Button>
                    </div>
                  </div>
                  {people.length === 0 ? (
                    <div className="text-center py-5">
                      <i className="ri-group-line fs-1 text-muted"></i>
                      <p className="text-muted mt-2">No people added yet. Add your contacts to start splitting.</p>
                    </div>
                  ) : (
                    <Row>
                      {people.filter(person => {
                        if (peopleFilter === 'all') return true;
                        const b = Object.values(getPersonBalances(person.id));
                        return peopleFilter === 'to_receive' ? b.some(v => v > 0)
                          : peopleFilter === 'to_pay' ? b.some(v => v < 0)
                          : b.every(v => v === 0);
                      }).map(person => {
                        // One ledger per currency; the progress bar shows the least-settled one
                        const currencies = personCurrencies(person.id);
                        const multiCur = currencies.length > 1;
                        const tabs = currencies.map(c => ({ c, tab: getPersonTab(person.id, c) }));
                        const pct = Math.min(...tabs.map(({ tab: t }) => {
                          const totalActivity = t.openingBalance + t.outingOwed + t.loansGivenOut + t.userOwesToPerson + t.loansTakenOut;
                          const netSettled = t.receivedSettlements - t.paidSettlements;
                          return totalActivity > 0 ? Math.min(100, Math.max(0, (netSettled / totalActivity) * 100)) : 100;
                        }));
                        const totalOutings = outings.filter(o => isInOuting(o, person.id)).length;
                        const owing = tabs.filter(({ tab: t }) => t.balance !== 0);
                        const balance = owing.length ? owing[0].tab.balance : 0;
                        const mixed = owing.some(({ tab: t }) => t.balance > 0) && owing.some(({ tab: t }) => t.balance < 0);
                        return (
                          <Col md={6} xl={4} key={person.id} className="mb-3">
                            <Card className="border h-100">
                              <CardBody>
                                <div className="d-flex justify-content-between align-items-start mb-3">
                                  <div className="d-flex align-items-center gap-2">
                                    <div className="avatar-sm">
                                      <span className="avatar-title bg-primary-subtle rounded-circle fs-4 fw-bold text-primary">
                                        {person.name.charAt(0).toUpperCase()}
                                      </span>
                                    </div>
                                    <div>
                                      <h6 className="mb-0">
                                        {person.name}
                                        {person.linked_user_id && person.link_status === 'accepted' && (
                                          <Badge color="soft-success" className="text-success fs-11 ms-1" title="This person has accepted — they can see this split read-only.">
                                            <i className="ri-check-double-line me-1"></i>Sharing
                                          </Badge>
                                        )}
                                        {person.linked_user_id && person.link_status === 'pending' && (
                                          <Badge color="soft-info" className="text-info fs-11 ms-1" title="They have an app account and an invite is waiting for them to accept.">
                                            <i className="ri-mail-send-line me-1"></i>Invite sent
                                          </Badge>
                                        )}
                                        {person.linked_user_id && person.link_status === 'declined' && (
                                          <Badge color="soft-secondary" className="text-secondary fs-11 ms-1" title="They declined the invite. You can resend it.">
                                            <i className="ri-close-circle-line me-1"></i>Declined
                                          </Badge>
                                        )}
                                      </h6>
                                      {person.phone && <small className="text-muted d-block">{person.phone}</small>}
                                      {person.email && <small className="text-muted d-block">{person.email}</small>}
                                      {person.linked_user_id && person.link_status === 'declined' && (
                                        <Button color="link" size="sm" className="p-0 mt-1" disabled={respondingId === person.id}
                                          onClick={() => resendInvite(person.id)}>
                                          {respondingId === person.id && <Spinner size="sm" className="me-1" />}
                                          <i className="ri-refresh-line me-1"></i>Resend invite
                                        </Button>
                                      )}
                                    </div>
                                  </div>
                                  <div className="d-flex gap-1">
                                    <Button color="soft-primary" size="sm" onClick={() => openPersonModal(person)}>
                                      <i className="ri-edit-line"></i>
                                    </Button>
                                    <Button color="soft-danger" size="sm" onClick={() => handleDeletePerson(person.id)}>
                                      <i className="ri-delete-bin-line"></i>
                                    </Button>
                                  </div>
                                </div>

                                <div className="mb-2">
                                  {tabs.map(({ c, tab: { openingBalance, outingOwed, userOwesToPerson, receivedSettlements, paidSettlements, loansGivenOut, loansTakenOut, balance } }) => {
                                    const fmt = (v: number) => formatCurrency(v, c);
                                    return (
                                  <div key={c}>
                                  {multiCur && <small className="d-block fw-semibold text-uppercase text-muted fs-11 mt-2 mb-1">{c}</small>}
                                  {openingBalance > 0 && (
                                    <div className="d-flex justify-content-between mb-1">
                                      <small className="text-muted">Previous balance</small>
                                      <small className="fw-semibold text-warning">{fmt(openingBalance)}</small>
                                    </div>
                                  )}
                                  {outingOwed > 0 && (
                                    <div className="d-flex justify-content-between mb-1">
                                      <small className="text-muted">They owe you</small>
                                      <small className="fw-semibold text-primary">{fmt(outingOwed)}</small>
                                    </div>
                                  )}
                                  {loansGivenOut > 0 && (
                                    <div className="d-flex justify-content-between mb-1">
                                      <small className="text-muted"><i className="ri-hand-coin-line me-1"></i>Loan given (outstanding)</small>
                                      <small className="fw-semibold text-primary">{fmt(loansGivenOut)}</small>
                                    </div>
                                  )}
                                  {userOwesToPerson > 0 && (
                                    <div className="d-flex justify-content-between mb-1">
                                      <small className="text-muted">You owe them</small>
                                      <small className="fw-semibold text-danger">{fmt(userOwesToPerson)}</small>
                                    </div>
                                  )}
                                  {loansTakenOut > 0 && (
                                    <div className="d-flex justify-content-between mb-1">
                                      <small className="text-muted"><i className="ri-hand-coin-line me-1"></i>Loan taken (outstanding)</small>
                                      <small className="fw-semibold text-danger">{fmt(loansTakenOut)}</small>
                                    </div>
                                  )}
                                  {receivedSettlements > 0 && (
                                    <div className="d-flex justify-content-between mb-1">
                                      <small className="text-muted">They settled</small>
                                      <small className="fw-semibold text-success">{fmt(receivedSettlements)}</small>
                                    </div>
                                  )}
                                  {paidSettlements > 0 && (
                                    <div className="d-flex justify-content-between mb-1">
                                      <small className="text-muted">You paid them</small>
                                      <small className="fw-semibold text-info">{fmt(paidSettlements)}</small>
                                    </div>
                                  )}
                                  <div className="d-flex justify-content-between mb-2 pt-1 border-top">
                                    <small className="fw-semibold text-muted">Net Balance</small>
                                    <small className={`fw-bold ${balance > 0 ? 'text-warning' : balance < 0 ? 'text-danger' : 'text-success'}`}>
                                      {balance > 0
                                        ? `They owe ${fmt(balance)}`
                                        : balance < 0
                                        ? `You owe ${fmt(Math.abs(balance))}`
                                        : 'Settled ✓'}
                                    </small>
                                  </div>
                                  </div>
                                    );
                                  })}
                                  <Progress value={pct} color={pct >= 100 ? 'success' : pct > 50 ? 'warning' : 'danger'} style={{ height: 6 }} />
                                  <small className="text-muted">{totalOutings} outing{totalOutings !== 1 ? 's' : ''}</small>
                                </div>

                                <div className="d-flex gap-2 mt-3">
                                  {balance !== 0 && (
                                    <Button
                                      color={mixed || balance > 0 ? 'success' : 'primary'}
                                      size="sm"
                                      className="flex-grow-1"
                                      onClick={() => openSettlementModal(person)}
                                    >
                                      <i className={`${mixed || balance > 0 ? 'ri-money-dollar-circle-line' : 'ri-send-plane-line'} me-1`}></i>
                                      {mixed || balance > 0 ? 'Settle' : 'Pay'}
                                    </Button>
                                  )}
                                  <Button color="soft-info" size="sm" className="flex-grow-1" onClick={() => generateSummary(person)}>
                                    <i className="ri-whatsapp-line me-1"></i> Copy Summary
                                  </Button>
                                </div>
                              </CardBody>
                            </Card>
                          </Col>
                        );
                      })}
                    </Row>
                  )}
                </>
              ) : activeTab === 'outings' ? (
                outings.length === 0 ? (
                  <div className="text-center py-5">
                    <i className="ri-restaurant-line fs-1 text-muted"></i>
                    <p className="text-muted mt-2">No outings yet.</p>
                  </div>
                ) : (
                  <div className="table-responsive">
                    <Table className="table-hover mb-0">
                      <thead className="table-light">
                        <tr>
                          <th>Date</th>
                          <th>Place</th>
                          <th>Paid By</th>
                          <th>People</th>
                          <th className="text-end">Total</th>
                          <th className="text-end">Your Share</th>
                          <th className="text-end">To Recover / You Owe</th>
                        </tr>
                      </thead>
                      <tbody>
                        {outings.map(outing => {
                          const payerPerson = outing.paid_by_person_id
                            ? people.find(p => p.id === outing.paid_by_person_id)
                            : null;
                          const isPersonPaid = !!outing.paid_by_person_id;
                          return (
                            <tr key={outing.id}>
                              <td>{new Date(outing.date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                              <td className="fw-semibold">{outing.place_name}</td>
                              <td>
                                {isPersonPaid ? (
                                  <Badge color="soft-warning" className="text-warning fs-11">
                                    {payerPerson?.name || 'Someone else'}
                                  </Badge>
                                ) : (
                                  <Badge color="soft-success" className="text-success fs-11">You</Badge>
                                )}
                              </td>
                              <td>
                                <div className="d-flex flex-wrap gap-1">
                                  {outing.outing_participants.map((p, i) => (
                                    <Badge key={i} color="soft-primary" className="text-primary fs-11">{p.split_people?.name}</Badge>
                                  ))}
                                  {!isPersonPaid && <Badge color="soft-success" className="text-success fs-11">You</Badge>}
                                </div>
                              </td>
                              <td className="text-end">{formatCurrency(outing.total_amount, curOf(outing))}</td>
                              <td className="text-end text-muted">{formatCurrency(outing.your_share, curOf(outing))}</td>
                              <td className="text-end fw-semibold">
                                {isPersonPaid ? (
                                  <span className="text-danger">-{formatCurrency(outing.your_share, curOf(outing))}</span>
                                ) : (
                                  <span className="text-warning">{formatCurrency(outing.total_amount - outing.your_share, curOf(outing))}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </Table>
                  </div>
                )
              ) : (
                // Shared With Me — read-only view of splits where I'm the counterparty
                sharedPeople.length === 0 ? (
                  <div className="text-center py-5">
                    <i className="ri-inbox-line fs-1 text-muted"></i>
                    <p className="text-muted mt-2">No splits have been shared with you yet.</p>
                  </div>
                ) : (
                  <Row>
                    {sharedPeople.map(person => {
                      const creator = creators.find(c => c.id === person.user_id);
                      const creatorName = creator?.name || creator?.email || 'Someone';
                      const sCurrencies = sharedCurrencies(person.id);
                      const sTabs = sCurrencies.map(c => ({ c, tab: getSharedBalance(person.id, c) }));
                      const allMyOutings = sharedOutings.filter(o => isInOuting(o, person.id));
                      const allPaidByMe = sharedOutings.filter(o => o.paid_by_person_id === person.id);
                      return (
                        <Col md={6} xl={4} key={person.id} className="mb-3">
                          <Card className="border h-100">
                            <CardBody>
                              <div className="d-flex align-items-center gap-2 mb-3">
                                <div className="avatar-sm">
                                  <span className="avatar-title bg-info-subtle rounded-circle fs-4 fw-bold text-info">
                                    {creatorName.charAt(0).toUpperCase()}
                                  </span>
                                </div>
                                <div>
                                  <h6 className="mb-0">{creatorName}</h6>
                                  <small className="text-muted">Shared with you · read-only</small>
                                </div>
                              </div>

                              <div className="mb-2">
                                {sTabs.map(({ c, tab: { opening, owedByMe, creatorOwesMe, received, paid, balance } }) => {
                                  const fmt = (v: number) => formatCurrency(v, c);
                                  return (
                                <div key={c}>
                                {sTabs.length > 1 && <small className="d-block fw-semibold text-uppercase text-muted fs-11 mt-2 mb-1">{c}</small>}
                                {opening > 0 && (
                                  <div className="d-flex justify-content-between mb-1">
                                    <small className="text-muted">Previous balance</small>
                                    <small className="fw-semibold text-warning">{fmt(opening)}</small>
                                  </div>
                                )}
                                {owedByMe > 0 && (
                                  <div className="d-flex justify-content-between mb-1">
                                    <small className="text-muted">You owe them</small>
                                    <small className="fw-semibold text-danger">{fmt(owedByMe)}</small>
                                  </div>
                                )}
                                {creatorOwesMe > 0 && (
                                  <div className="d-flex justify-content-between mb-1">
                                    <small className="text-muted">They owe you</small>
                                    <small className="fw-semibold text-primary">{fmt(creatorOwesMe)}</small>
                                  </div>
                                )}
                                {received > 0 && (
                                  <div className="d-flex justify-content-between mb-1">
                                    <small className="text-muted">You paid them</small>
                                    <small className="fw-semibold text-success">{fmt(received)}</small>
                                  </div>
                                )}
                                {paid > 0 && (
                                  <div className="d-flex justify-content-between mb-1">
                                    <small className="text-muted">They paid you</small>
                                    <small className="fw-semibold text-info">{fmt(paid)}</small>
                                  </div>
                                )}
                                <div className="d-flex justify-content-between mb-2 pt-1 border-top">
                                  <small className="fw-semibold text-muted">Net Balance</small>
                                  <small className={`fw-bold ${balance > 0 ? 'text-danger' : balance < 0 ? 'text-warning' : 'text-success'}`}>
                                    {balance > 0
                                      ? `You owe ${fmt(balance)}`
                                      : balance < 0
                                      ? `They owe you ${fmt(Math.abs(balance))}`
                                      : 'Settled ✓'}
                                  </small>
                                </div>
                                </div>
                                  );
                                })}
                                <small className="text-muted">{allMyOutings.length} outing{allMyOutings.length !== 1 ? 's' : ''}</small>
                              </div>

                              {(allMyOutings.length > 0 || allPaidByMe.length > 0) && (
                                <div className="mt-2 pt-2 border-top">
                                  {allMyOutings.map(o => {
                                    const share = shareOf(o, person.id);
                                    return (
                                      <div className="d-flex justify-content-between" key={o.id}>
                                        <small className="text-muted">{o.place_name}</small>
                                        <small className="text-danger">{formatCurrency(share, curOf(o))}</small>
                                      </div>
                                    );
                                  })}
                                  {allPaidByMe.map(o => (
                                    <div className="d-flex justify-content-between" key={o.id}>
                                      <small className="text-muted">{o.place_name} (you paid)</small>
                                      <small className="text-primary">{formatCurrency(o.total_amount, curOf(o))}</small>
                                    </div>
                                  ))}
                                </div>
                              )}
                              <Alert color="light" className="mt-3 mb-0 py-2">
                                <small className="text-muted">
                                  <i className="ri-lock-line me-1"></i>
                                  This is {creatorName}'s record. To settle, arrange payment with them directly.
                                </small>
                              </Alert>
                            </CardBody>
                          </Card>
                        </Col>
                      );
                    })}
                  </Row>
                )
              )}
            </CardBody>
          </Card>
        </Container>
      </div>

      {/* Person Modal */}
      <Modal isOpen={personModal} toggle={() => setPersonModal(false)} centered>
        <ModalHeader toggle={() => setPersonModal(false)}>
          {editPerson ? 'Edit Person' : 'Add Person'}
        </ModalHeader>
        <ModalBody>
          {error && <Alert color="danger">{error}</Alert>}
          <Form>
            <FormGroup>
              <Label>Name <span className="text-danger">*</span></Label>
              <Input value={personName} onChange={e => setPersonName(e.target.value)} placeholder="e.g. Amir, Saud, Hozaifa" />
            </FormGroup>
            <FormGroup>
              <Label>Phone (optional)</Label>
              <Input value={personPhone} onChange={e => setPersonPhone(e.target.value)} placeholder="03XX-XXXXXXX" />
            </FormGroup>
            <FormGroup>
              <Label>Email (optional)</Label>
              <Input type="email" value={personEmail} onChange={e => setPersonEmail(e.target.value)} placeholder="name@example.com" />
              <small className="text-muted">
                If they sign up for the app with this email, you'll be able to share this split with them later. Adding it now does nothing on its own.
              </small>
            </FormGroup>
            <FormGroup>
              <Label>Notes (optional)</Label>
              <Input value={personNotes} onChange={e => setPersonNotes(e.target.value)} placeholder="e.g. Office colleague" />
            </FormGroup>
            <div className="border rounded p-3 bg-light">
              <FormGroup className="mb-0">
                <Label>Previous balance they owe you ({defaultCurrency})</Label>
                <Input type="number" value={personOpeningBalance} onChange={e => setPersonOpeningBalance(e.target.value)} placeholder="0" />
                <small className="text-muted">Old debt from before you started tracking, in your default currency ({defaultCurrency}) — no transaction created.</small>
              </FormGroup>
            </div>
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setPersonModal(false)}>Cancel</Button>
          <Button color="success" onClick={handleSavePerson} disabled={saving}>
            {saving && <Spinner size="sm" className="me-2" />}
            {editPerson ? 'Save Changes' : 'Add Person'}
          </Button>
        </ModalFooter>
      </Modal>

      {/* Outing Modal — someone else paid */}
      <Modal isOpen={outingModal} toggle={() => setOutingModal(false)} centered size="lg">
        <ModalHeader toggle={() => setOutingModal(false)}>
          Add Group Outing
        </ModalHeader>
        <ModalBody>
          {error && <Alert color="danger">{error}</Alert>}
          <Form>
            <Row>
              <Col md={6}>
                <FormGroup>
                  <Label>Place / Description <span className="text-danger">*</span></Label>
                  <Input value={outingName} onChange={e => setOutingName(e.target.value)} placeholder="e.g. Team Lunch, Pizza Night" />
                </FormGroup>
              </Col>
              <Col md={6}>
                <FormGroup>
                  <Label>Date <span className="text-danger">*</span></Label>
                  <Input type="date" value={outingDate} onChange={e => setOutingDate(e.target.value)} />
                </FormGroup>
              </Col>
            </Row>
            <Row>
              <Col md={6}>
                <FormGroup>
                  <Label>Total Bill <span className="text-danger">*</span></Label>
                  <div className="d-flex gap-2">
                    <Input type="select" style={{ width: 100 }} value={outingCurrency} onChange={e => setOutingCurrency(e.target.value)} title="Currency of the bill">
                      {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
                    </Input>
                    <Input type="number" value={outingAmount} onChange={e => setOutingAmount(e.target.value)} placeholder="0" />
                  </div>
                </FormGroup>
              </Col>
              <Col md={6}>
                <FormGroup>
                  <Label>Paid By <span className="text-danger">*</span></Label>
                  <Input type="select" value={outingPayer} onChange={e => {
                    const newPayer = e.target.value;
                    setOutingPayer(newPayer);
                    setOutingParticipants(prev => prev.filter(id => id !== newPayer));
                  }}>
                    <option value="">Select person...</option>
                    <option value={PAYER_ME}>Me (not recorded as a transaction)</option>
                    {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Input>
                </FormGroup>
              </Col>
            </Row>
            <FormGroup>
              <Label>Other Participants</Label>
              <small className="text-muted d-block mb-2">
                {outingPayer === PAYER_ME
                  ? 'Select everyone you split with.'
                  : 'Select everyone else who was there (excluding payer). You are always included.'}
              </small>
              <div className="border rounded p-3">
                {people.filter(p => p.id !== outingPayer).length === 0 ? (
                  <small className="text-muted">{outingPayer ? 'No other people to add.' : 'Select a payer first.'}</small>
                ) : (
                  <Row>
                    {people.filter(p => p.id !== outingPayer).map(p => (
                      <Col xs={6} key={p.id}>
                        <div className="form-check mb-2">
                          <input
                            className="form-check-input"
                            type="checkbox"
                            id={`part-${p.id}`}
                            checked={outingParticipants.includes(p.id)}
                            onChange={() => toggleOutingParticipant(p.id)}
                          />
                          <label className="form-check-label" htmlFor={`part-${p.id}`}>{p.name}</label>
                        </div>
                      </Col>
                    ))}
                  </Row>
                )}
              </div>
            </FormGroup>
            {outingPayer === PAYER_ME && (
              <div className="form-check mb-3">
                <input className="form-check-input" type="checkbox" id="outing-include-me"
                  checked={outingIncludeMe} onChange={e => setOutingIncludeMe(e.target.checked)} />
                <label className="form-check-label" htmlFor="outing-include-me">
                  Include me in the split <small className="text-muted">(untick if you paid on their behalf)</small>
                </label>
              </div>
            )}
            {outingAmount && outingPayer === PAYER_ME && outingParticipants.length > 0 && (() => {
              const n = outingParticipants.length + (outingIncludeMe ? 1 : 0);
              return (
                <Alert color="info" className="py-2 mb-0">
                  <small>
                    <strong>{n} {n === 1 ? 'person' : 'people'}</strong> total ({outingIncludeMe ? 'you + ' : ''}{outingParticipants.length} other{outingParticipants.length !== 1 ? 's' : ''})
                    {' → '}
                    <strong>Each share: {formatCurrency(Number(outingAmount) / n, outingCurrency)}</strong>
                    {` — they owe you ${outingIncludeMe ? 'their share' : 'the full amount'}. Saved in Splits only; no transaction or account change.`}
                  </small>
                </Alert>
              );
            })()}
            {outingAmount && outingPayer && outingPayer !== PAYER_ME && (
              <Alert color="info" className="py-2 mb-0">
                <small>
                  <strong>{outingParticipants.length + 2} people</strong> total (you + {people.find(p => p.id === outingPayer)?.name} + {outingParticipants.length} other{outingParticipants.length !== 1 ? 's' : ''})
                  {' → '}
                  <strong>Each share: {formatCurrency(Number(outingAmount) / (outingParticipants.length + 2), outingCurrency)}</strong>
                  {' — everyone (incl. '}{people.find(p => p.id === outingPayer)?.name}{') owes you their share; you owe '}
                  {people.find(p => p.id === outingPayer)?.name}{' the full '}<strong>{formatCurrency(Number(outingAmount), outingCurrency)}</strong>
                </small>
              </Alert>
            )}
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setOutingModal(false)}>Cancel</Button>
          <Button color="primary" onClick={handleAddOuting} disabled={saving}>
            {saving && <Spinner size="sm" className="me-2" />}
            Add Outing
          </Button>
        </ModalFooter>
      </Modal>

      {/* Summary Preview Modal — WhatsApp *bold* lines rendered bold */}
      <Modal isOpen={!!summary} toggle={() => setSummary(null)} centered scrollable>
        <ModalHeader toggle={() => setSummary(null)}>
          Summary — {summary?.name}
        </ModalHeader>
        <ModalBody>
          {summary && (
            <Alert color={summary.copied ? 'success' : 'warning'} className="py-2 fs-13">
              <i className={`${summary.copied ? 'ri-checkbox-circle-line' : 'ri-error-warning-line'} me-1`}></i>
              {summary.copied ? 'Copied to clipboard — paste in WhatsApp.' : "Couldn't copy automatically — tap Copy again."}
            </Alert>
          )}
          <div className="bg-light rounded p-3 fs-13" style={{ whiteSpace: 'pre-wrap' }}>
            {summary?.text.split('\n').map((line, i) => {
              const bold = line.length > 1 && line.startsWith('*') && line.endsWith('*');
              return <div key={i} className={bold ? 'fw-semibold' : ''}>{(bold ? line.slice(1, -1) : line) || '\u00A0'}</div>;
            })}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setSummary(null)}>Close</Button>
          <Button color="success" onClick={() => summary && copySummary(summary.text)}>
            <i className="ri-file-copy-line me-1"></i> Copy again
          </Button>
        </ModalFooter>
      </Modal>

      {/* Settlement Modal */}
      <Modal isOpen={settlementModal} toggle={() => setSettlementModal(false)} centered>
        <ModalHeader toggle={() => setSettlementModal(false)}>
          Log Settlement — {selectedPerson?.name}
        </ModalHeader>
        <ModalBody>
          {error && <Alert color="danger">{error}</Alert>}
          {selectedPerson && personCurrencies(selectedPerson.id).length > 1 && (
            <div className="mb-3">
              <Label className="d-block mb-2">Currency to settle</Label>
              <div className="d-flex flex-wrap gap-2">
                {personCurrencies(selectedPerson.id).map(c => {
                  const b = getPersonTab(selectedPerson.id, c).balance;
                  return (
                    <Button key={c} size="sm" color={settleCurrency === c ? 'primary' : 'light'}
                      onClick={() => pickSettleCurrency(selectedPerson.id, c)}>
                      {c} <small className={settleCurrency === c ? '' : 'text-muted'}>
                        {b === 0 ? '· settled' : `· ${b > 0 ? 'owes you' : 'you owe'} ${formatCurrency(Math.abs(b), c)}`}
                      </small>
                    </Button>
                  );
                })}
              </div>
              <small className="text-muted">Each currency is settled on its own — amounts are never converted.</small>
            </div>
          )}
          {selectedPerson && (() => {
            const { openingBalance, outingOwed, userOwesToPerson, receivedSettlements, paidSettlements, loansGivenOut, loansTakenOut, balance } = getPersonTab(selectedPerson.id, settleCurrency);
            const fmt = (v: number) => formatCurrency(v, settleCurrency);
            return (
              <div className="bg-light rounded p-3 mb-3">
                {openingBalance + outingOwed > 0 && (
                  <div className="d-flex justify-content-between">
                    <small className="text-muted">They owe you (splits)</small>
                    <small className="fw-semibold text-primary">{fmt(openingBalance + outingOwed)}</small>
                  </div>
                )}
                {loansGivenOut > 0 && (
                  <div className="d-flex justify-content-between mt-1">
                    <small className="text-muted">Loan given (outstanding)</small>
                    <small className="fw-semibold text-primary">{fmt(loansGivenOut)}</small>
                  </div>
                )}
                {userOwesToPerson > 0 && (
                  <div className="d-flex justify-content-between mt-1">
                    <small className="text-muted">You owe them (splits)</small>
                    <small className="fw-semibold text-danger">{fmt(userOwesToPerson)}</small>
                  </div>
                )}
                {loansTakenOut > 0 && (
                  <div className="d-flex justify-content-between mt-1">
                    <small className="text-muted">Loan taken (outstanding)</small>
                    <small className="fw-semibold text-danger">{fmt(loansTakenOut)}</small>
                  </div>
                )}
                {(receivedSettlements > 0 || paidSettlements > 0) && (
                  <div className="d-flex justify-content-between mt-1">
                    <small className="text-muted">Net settled</small>
                    <small className="fw-semibold text-success">{fmt(receivedSettlements - paidSettlements)}</small>
                  </div>
                )}
                <div className="d-flex justify-content-between mt-1 pt-1 border-top">
                  <small className="fw-semibold text-muted">Net balance</small>
                  <small className={`fw-bold ${balance > 0 ? 'text-warning' : balance < 0 ? 'text-danger' : 'text-success'}`}>
                    {balance > 0
                      ? `They owe you ${fmt(balance)}`
                      : balance < 0
                      ? `You owe them ${fmt(Math.abs(balance))}`
                      : 'Settled ✓'}
                  </small>
                </div>
              </div>
            );
          })()}
          <div className="mb-3">
            <Label className="d-block mb-2">Settlement Direction</Label>
            <div className="d-flex gap-2">
              <Button
                color={settleDirection === 'received' ? 'success' : 'light'}
                size="sm"
                onClick={() => setSettleDirection('received')}
              >
                <i className="ri-arrow-down-circle-line me-1"></i> They paid me
              </Button>
              <Button
                color={settleDirection === 'paid' ? 'primary' : 'light'}
                size="sm"
                onClick={() => setSettleDirection('paid')}
              >
                <i className="ri-arrow-up-circle-line me-1"></i> I paid them
              </Button>
            </div>
          </div>
          <Form>
            <FormGroup>
              <Label>Date <span className="text-danger">*</span></Label>
              <Input type="date" value={settleDate} onChange={e => setSettleDate(e.target.value)} />
            </FormGroup>
            <FormGroup>
              <Label>Amount Settled ({settleCurrency}) <span className="text-danger">*</span></Label>
              <Input type="number" value={settleAmount} onChange={e => setSettleAmount(e.target.value)} />
              {selectedPerson && getOpenLoans(selectedPerson.id, settleDirection === 'received' ? 'given' : 'taken', settleCurrency).length > 0 && (() => {
                const { toLoans, loanTotal, splitPortion } = allocateSettlement(
                  selectedPerson.id, settleDirection, Number(settleAmount) || 0, applyToLoans, settleCurrency,
                );
                return (
                  <div className="mt-2">
                    <div className="form-check form-switch">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="applyToLoansToggle"
                        checked={applyToLoans}
                        onChange={e => setApplyToLoans(e.target.checked)}
                      />
                      <label className="form-check-label fs-12" htmlFor="applyToLoansToggle">
                        Clear outstanding loans first
                      </label>
                    </div>
                    {applyToLoans && loanTotal > 0 && (
                      <div className="border rounded p-2 mt-2">
                        <small className="text-muted d-block mb-1">This payment will be applied as:</small>
                        {toLoans.map(({ loan, amount: applied }) => (
                          <div className="d-flex justify-content-between" key={loan.id}>
                            <small>Loan {loan.direction} — {new Date(loan.date).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' })}</small>
                            <small className="fw-semibold">{formatCurrency(applied, settleCurrency)}</small>
                          </div>
                        ))}
                        <div className="d-flex justify-content-between">
                          <small>Splits</small>
                          <small className="fw-semibold">{formatCurrency(splitPortion, settleCurrency)}</small>
                        </div>
                      </div>
                    )}
                    {!applyToLoans && (
                      <small className="text-muted">The whole amount goes against splits; loans stay untouched.</small>
                    )}
                  </div>
                );
              })()}
            </FormGroup>
            <FormGroup>
              <Label>{settleDirection === 'received' ? 'Received In' : 'Paid From'} <span className="text-danger">*</span></Label>
              <Input type="select" value={settleAccount} onChange={e => setSettleAccount(e.target.value)}>
                <option value="">Select account...</option>
                <option value={NO_ACCOUNT}>No account (Splits only, no transaction)</option>
                {/* Only accounts in the currency being settled */}
                {accounts.filter(a => curOf(a) === settleCurrency).map(a => <option key={a.id} value={a.id}>{accountOptionLabel(a)}</option>)}
              </Input>
              {accounts.length > 0 && !accounts.some(a => curOf(a) === settleCurrency) && (
                <small className="text-muted d-block">No {settleCurrency} account — add one on Accounts, or record it in Splits only.</small>
              )}
              {settleAccount === NO_ACCOUNT && (
                <small className="text-muted">Marks it as {settleDirection === 'received' ? 'received' : 'paid'} in Splits only — no transaction is created and no account balance changes.</small>
              )}
            </FormGroup>
            {settleAccount && settleAccount !== NO_ACCOUNT && (() => {
              const total = Number(settleAmount) || 0;
              const via = settleViaAccount === '' ? total : Number(settleViaAccount) || 0;
              const rest = total - via;
              return (
                <FormGroup>
                  <Label>Amount {settleDirection === 'received' ? 'received in' : 'paid from'} {accounts.find(a => a.id === settleAccount)?.name}</Label>
                  <Input type="number" value={settleViaAccount} placeholder={String(total)}
                    onChange={e => setSettleViaAccount(e.target.value)} />
                  <small className={`d-block mt-1 ${rest < 0 ? 'text-danger' : 'text-muted'}`}>
                    {rest > 0
                      ? `Settling ${formatCurrency(total, settleCurrency)}: ${formatCurrency(via, settleCurrency)} through the account + ${formatCurrency(rest, settleCurrency)} without account.`
                      : rest < 0
                        ? 'Can’t be more than the amount settled.'
                        : 'Leave as is if the full amount went through this account.'}
                  </small>
                </FormGroup>
              );
            })()}
            <FormGroup>
              <Label>Note</Label>
              <Input type="text" value={settleNote} onChange={e => setSettleNote(e.target.value)}
                placeholder="e.g. Bank transfer, cash..." />
            </FormGroup>
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button color="light" onClick={() => setSettlementModal(false)}>Cancel</Button>
          <Button color={settleDirection === 'received' ? 'success' : 'primary'} onClick={handleSettle} disabled={saving}>
            {saving && <Spinner size="sm" className="me-2" />}
            {settleDirection === 'received' ? 'Log Receipt' : 'Log Payment'}
          </Button>
        </ModalFooter>
      </Modal>
    </React.Fragment>
  );
};

export default Splits;
