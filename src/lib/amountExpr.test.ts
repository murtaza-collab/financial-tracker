import { evalAmount, isAmountExpr } from './amountExpr';

describe('evalAmount', () => {
  it('adds up cash spent at several places', () => {
    expect(evalAmount('1550+50+200+900')).toBe(2700);
    expect(evalAmount(' 1,550 + 50 ')).toBe(1600);
  });
  it('handles - * / and parentheses', () => {
    expect(evalAmount('1000-250')).toBe(750);
    expect(evalAmount('3*450')).toBe(1350);
    expect(evalAmount('3x450')).toBe(1350);
    expect(evalAmount('(1200+300)/3')).toBe(500);
    expect(evalAmount('2.5+0.25')).toBe(2.75);
  });
  it('reads plain numbers', () => {
    expect(evalAmount('2700')).toBe(2700);
    expect(evalAmount(42)).toBe(42);
  });
  it('rejects anything that is not a sum', () => {
    expect(evalAmount('')).toBeNaN();
    expect(evalAmount('1550+')).toBeNaN();
    expect(evalAmount('abc')).toBeNaN();
    expect(evalAmount('5/0')).toBeNaN();
    expect(evalAmount('alert(1)')).toBeNaN();
  });
  it('spots expressions', () => {
    expect(isAmountExpr('1550+50')).toBe(true);
    expect(isAmountExpr('1550')).toBe(false);
    expect(isAmountExpr('-50')).toBe(false);
  });
});
