import React, { useEffect, useState } from 'react';
import { Modal, ModalHeader, ModalBody, ModalFooter, Button, Input, Label, Row, Col, Alert, Spinner, Table, Badge } from 'reactstrap';
import AmountInput from '../../Components/Common/AmountInput';
import CurrencyTotals from '../../Components/Common/CurrencyTotals';
import { evalAmount } from '../../lib/amountExpr';
import { curOf, sumByCurrency, formatCurrency } from '../../lib/currency';
import { accountOptionLabel } from '../../lib/balances';
import type { NewTx } from './index';

interface Account { id: string; name: string; type: string; balance: number; credit_limit?: number; currency?: string; }
interface Person { id: string; name: string; }

// Bulk Add covers day-to-day spending; transfers, loans and the rest keep the full form
const BULK_TYPES = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'reimbursement_received', label: 'Reimbursement' },
];

interface BulkRow {
  key: number;
  date: string; dateOwn: boolean;          // dateOwn: changed on this row, so the "all rows" date leaves it alone
  account_id: string; accountOwn: boolean;
  type: string; amount: string; category: string; note: string;
  people: string[]; showSplit: boolean;
  error?: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  accounts: Account[];
  categories: string[];
  people: Person[];
  trips: string[];
  activeTrip: string;
  recordTransaction: (tx: NewTx) => Promise<unknown>;
  onSaved: (trip: string) => void;
}

const today = () => new Date().toLocaleDateString('en-CA');
let nextKey = 1;

const BulkAddModal = ({ isOpen, onClose, accounts, categories, people, trips, activeTrip, recordTransaction, onSaved }: Props) => {
  const [allDate, setAllDate] = useState(today());
  const [allAccount, setAllAccount] = useState('');
  const [trip, setTrip] = useState(activeTrip);
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');

  const blankRow = (date = allDate, account_id = allAccount): BulkRow => ({
    key: nextKey++, date, dateOwn: false, account_id, accountOwn: false,
    type: 'expense', amount: '', category: '', note: '', people: [], showSplit: false,
  });

  // Fresh sheet each time it opens
  useEffect(() => {
    if (!isOpen) return;
    const d = today();
    setAllDate(d); setAllAccount(''); setTrip(activeTrip);
    setError(''); setProgress('');
    setRows([blankRow(d, ''), blankRow(d, ''), blankRow(d, '')]);
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (key: number, patch: Partial<BulkRow>) =>
    setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch, error: undefined } : r)));

  // "All rows" values flow into every row not changed by hand
  const changeAllDate = (d: string) => { setAllDate(d); setRows(rs => rs.map(r => (r.dateOwn ? r : { ...r, date: d }))); };
  const changeAllAccount = (a: string) => { setAllAccount(a); setRows(rs => rs.map(r => (r.accountOwn ? r : { ...r, account_id: a }))); };

  const addRows = (n: number) => setRows(rs => [...rs, ...Array.from({ length: n }, () => blankRow())]);
  const duplicate = (r: BulkRow) => setRows(rs => {
    const i = rs.findIndex(x => x.key === r.key);
    const copy = { ...r, key: nextKey++, amount: '', note: '', error: undefined };
    return [...rs.slice(0, i + 1), copy, ...rs.slice(i + 1)];
  });
  const remove = (key: number) => setRows(rs => (rs.length > 1 ? rs.filter(r => r.key !== key) : rs));

  const togglePerson = (r: BulkRow, id: string) =>
    update(r.key, { people: r.people.includes(id) ? r.people.filter(p => p !== id) : [...r.people, id] });

  const accOf = (id: string) => accounts.find(a => a.id === id);
  const filled = rows.filter(r => r.amount.trim());
  const isOut = (t: string) => t === 'expense';
  const totalOut = sumByCurrency(filled.filter(r => isOut(r.type)), r => evalAmount(r.amount) || 0, r => curOf(accOf(r.account_id)));
  const totalIn = sumByCurrency(filled.filter(r => !isOut(r.type)), r => evalAmount(r.amount) || 0, r => curOf(accOf(r.account_id)));

  const save = async () => {
    setError('');
    if (filled.length === 0) { setError('Enter an amount on at least one row.'); return; }

    // Check every row first so nothing is half-saved because of a typo
    let bad = false;
    const checked = rows.map(r => {
      if (!r.amount.trim()) return r;
      let err = '';
      if (!(evalAmount(r.amount) > 0)) err = 'Amount must be a number or a sum like 1550+50';
      else if (!r.account_id) err = 'Pick an account';
      else if (!r.date) err = 'Pick a date';
      if (err) bad = true;
      return { ...r, error: err || undefined };
    });
    setRows(checked);
    if (bad) { setError('Fix the highlighted rows — nothing was saved.'); return; }

    setSaving(true);
    const savedKeys: number[] = [];
    try {
      for (let i = 0; i < filled.length; i++) {
        const r = filled[i];
        setProgress(`Saving ${i + 1} of ${filled.length}…`);
        await recordTransaction({
          date: r.date,
          amount: evalAmount(r.amount),
          type: r.type,
          account_id: r.account_id,
          category: r.category,
          note: r.note,
          trip,
          splitPeople: r.type === 'expense' ? r.people : [],
        });
        savedKeys.push(r.key);
      }
      onSaved(trip.trim());
      onClose();
    } catch (err: any) {
      // Saved rows leave the sheet, so retrying can't double-save them
      const failedKey = filled[savedKeys.length]?.key;
      setRows(rs => {
        const left = rs.filter(r => !savedKeys.includes(r.key))
          .map(r => (r.key === failedKey ? { ...r, error: err.message || 'Failed to save' } : r));
        return left.length ? left : [blankRow()];
      });
      setError(`${savedKeys.length} saved. Stopped at the highlighted row — fix it and save again to add the rest.`);
      if (savedKeys.length) onSaved(trip.trim());
    } finally {
      setSaving(false);
      setProgress('');
    }
  };

  return (
    <Modal isOpen={isOpen} toggle={saving ? undefined : onClose} size="xl" centered scrollable>
      <ModalHeader toggle={saving ? undefined : onClose}>Bulk Add Transactions</ModalHeader>
      <ModalBody>
        {error && <Alert color="danger">{error}</Alert>}

        <div className="border rounded p-3 bg-light mb-3">
          <Row className="g-2 align-items-end">
            <Col md={3}>
              <Label className="fs-12 mb-1">Date for all rows</Label>
              <Input type="date" value={allDate} onChange={e => changeAllDate(e.target.value)} />
            </Col>
            <Col md={5}>
              <Label className="fs-12 mb-1">Account for all rows</Label>
              <Input type="select" value={allAccount} onChange={e => changeAllAccount(e.target.value)}>
                <option value="">Select account...</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{accountOptionLabel(a)}</option>)}
              </Input>
            </Col>
            <Col md={4}>
              <Label className="fs-12 mb-1"><i className="ri-flight-takeoff-line me-1"></i>Trip (optional)</Label>
              <Input type="text" list="trip-options-bulk" placeholder="Leave empty if not travelling" value={trip} onChange={e => setTrip(e.target.value)} />
              <datalist id="trip-options-bulk">{trips.map(t => <option key={t} value={t} />)}</datalist>
            </Col>
          </Row>
          <small className="text-muted d-block mt-2">
            Each row can have its own date or account — change it on the row and it stays put when you change the values above.
            Amounts take sums: <code>1550+50+200+900</code>.
          </small>
        </div>

        <div className="table-responsive">
          <Table className="align-middle mb-2" size="sm">
            <thead className="table-light">
              <tr>
                <th style={{ minWidth: 140 }}>Date</th>
                <th style={{ minWidth: 170 }}>Account</th>
                <th style={{ minWidth: 130 }}>Type</th>
                <th style={{ minWidth: 150 }}>Amount</th>
                <th style={{ minWidth: 150 }}>Category</th>
                <th style={{ minWidth: 160 }}>Note</th>
                <th>Split</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const cur = curOf(accOf(r.account_id));
                const amt = evalAmount(r.amount);
                return (
                  <React.Fragment key={r.key}>
                    <tr className={r.error ? 'table-danger' : ''}>
                      <td>
                        <Input
                          type="date" bsSize="sm" value={r.date}
                          className={r.dateOwn ? 'border-primary' : ''}
                          title={r.dateOwn ? 'Own date — not following "Date for all rows"' : 'Follows "Date for all rows"'}
                          onChange={e => update(r.key, { date: e.target.value, dateOwn: e.target.value !== allDate })}
                        />
                      </td>
                      <td>
                        <Input
                          type="select" bsSize="sm" value={r.account_id}
                          className={r.accountOwn ? 'border-primary' : ''}
                          onChange={e => update(r.key, { account_id: e.target.value, accountOwn: e.target.value !== allAccount })}
                        >
                          <option value="">Account...</option>
                          {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </Input>
                      </td>
                      <td>
                        <Input type="select" bsSize="sm" value={r.type} onChange={e => update(r.key, { type: e.target.value })}>
                          {BULK_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </Input>
                      </td>
                      <td>
                        <AmountInput bsSize="sm" currency={cur} placeholder="0" value={r.amount} onChange={v => update(r.key, { amount: v })} />
                      </td>
                      <td>
                        <Input type="select" bsSize="sm" value={r.category} onChange={e => update(r.key, { category: e.target.value })}>
                          <option value="">Category...</option>
                          {categories.map(c => <option key={c} value={c}>{c}</option>)}
                        </Input>
                      </td>
                      <td>
                        <Input type="text" bsSize="sm" placeholder="e.g. Kolachi" value={r.note} onChange={e => update(r.key, { note: e.target.value })} />
                      </td>
                      <td className="text-nowrap">
                        {r.type === 'expense' ? (
                          <Button
                            size="sm" color={r.people.length ? 'success' : 'light'}
                            onClick={() => update(r.key, { showSplit: !r.showSplit })}
                            title="Split this expense"
                          >
                            <i className="ri-group-line me-1"></i>{r.people.length ? `${r.people.length + 1} ppl` : 'No'}
                          </Button>
                        ) : <span className="text-muted">—</span>}
                      </td>
                      <td className="text-nowrap">
                        <button className="btn btn-sm btn-ghost-primary p-1" title="Copy row" onClick={() => duplicate(r)}>
                          <i className="ri-file-copy-line fs-15"></i>
                        </button>
                        <button className="btn btn-sm btn-ghost-danger p-1" title="Remove row" onClick={() => remove(r.key)} disabled={rows.length === 1}>
                          <i className="ri-close-line fs-15"></i>
                        </button>
                      </td>
                    </tr>
                    {r.error && (
                      <tr className="table-danger"><td colSpan={8} className="pt-0"><small className="text-danger">{r.error}</small></td></tr>
                    )}
                    {r.showSplit && r.type === 'expense' && (
                      <tr>
                        <td colSpan={8} className="bg-light">
                          {people.length === 0 ? (
                            <small className="text-muted">No contacts yet. <a href="/splits">Add people in Splits</a> first.</small>
                          ) : (
                            <div className="d-flex flex-wrap align-items-center gap-2">
                              <small className="text-muted me-1">Who was there?</small>
                              {people.map(p => (
                                <span
                                  key={p.id}
                                  onClick={() => togglePerson(r, p.id)}
                                  className={`badge px-3 py-2 fs-12 ${r.people.includes(p.id) ? 'bg-success' : 'bg-secondary'}`}
                                  style={{ cursor: 'pointer' }}
                                >
                                  {r.people.includes(p.id) ? '✓ ' : ''}{p.name}
                                </span>
                              ))}
                              {r.people.length > 0 && amt > 0 && (
                                <small className="ms-2">
                                  Each pays <b className="text-primary">{formatCurrency(amt / (r.people.length + 1), cur)}</b>
                                  {' · '}to recover <b className="text-warning">{formatCurrency(amt - amt / (r.people.length + 1), cur)}</b>
                                </small>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </Table>
        </div>

        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div className="d-flex gap-2">
            <Button size="sm" color="light" onClick={() => addRows(1)}><i className="ri-add-line me-1"></i>Add row</Button>
            <Button size="sm" color="light" onClick={() => addRows(5)}>+5 rows</Button>
          </div>
          <div className="text-end">
            <Badge color="light" className="text-body me-2">{filled.length} to save</Badge>
            {Object.keys(totalOut).length > 0 && <span className="text-danger fw-semibold me-3">Out: <CurrencyTotals totals={totalOut} inline /></span>}
            {Object.keys(totalIn).length > 0 && <span className="text-success fw-semibold">In: <CurrencyTotals totals={totalIn} inline /></span>}
          </div>
        </div>
      </ModalBody>
      <ModalFooter>
        {progress && <small className="text-muted me-auto">{progress}</small>}
        <Button color="light" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button color="success" onClick={save} disabled={saving}>
          {saving && <Spinner size="sm" className="me-2" />}
          Save {filled.length || ''} Transaction{filled.length === 1 ? '' : 's'}
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default BulkAddModal;
