import React from 'react';
import { Input } from 'reactstrap';
import { evalAmount, isAmountExpr } from '../../lib/amountExpr';
import { formatCurrency } from '../../lib/currency';

interface Props {
  value: string;
  onChange: (value: string) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  name?: string;
  currency?: string;
  invalid?: boolean;
  bsSize?: 'sm' | 'lg';
  placeholder?: string;
  autoFocus?: boolean;
}

/** Amount box that also takes a sum ("1550+50+200+900") and shows the total under it. */
const AmountInput = ({ value, onChange, onBlur, name, currency, invalid, bsSize, placeholder = '0 or 1550+50+200', autoFocus }: Props) => {
  const expr = isAmountExpr(value);
  const total = evalAmount(value);
  return (
    <>
      <Input
        type="text" inputMode="text" autoComplete="off"
        name={name} placeholder={placeholder} bsSize={bsSize} autoFocus={autoFocus}
        value={value}
        onChange={e => onChange(e.target.value)}
        onBlur={onBlur}
        // Enter works out the sum in place
        onKeyDown={e => { if (e.key === 'Enter' && expr && total > 0) { e.preventDefault(); onChange(String(total)); } }}
        invalid={invalid}
      />
      {expr && (
        <small className={`d-block mt-1 ${total > 0 ? 'text-success' : 'text-danger'}`}>
          {total > 0 ? <>= <b>{formatCurrency(total, currency)}</b></> : 'Not a valid sum'}
        </small>
      )}
    </>
  );
};

export default AmountInput;
