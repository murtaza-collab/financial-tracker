import { planMarkup, markupForMonth, isInstalmentLine } from './cardInstalment';

describe('planMarkup', () => {
  it('is what you repay minus the amount converted', () => {
    expect(planMarkup(86341, 29653.15, 3)).toBe(2618.45);
  });
  it('is never negative', () => {
    expect(planMarkup(90000, 29000, 3)).toBe(0);
  });
});

describe('markupForMonth', () => {
  it('spreads the markup and the months add up exactly', () => {
    const months = [1, 2, 3].map(m => markupForMonth(86341, 29653.15, 3, m));
    expect(months[0]).toBe(872.82);
    expect(months[1]).toBe(872.82);
    expect(Math.round(months.reduce((a, b) => a + b, 0) * 100) / 100).toBe(2618.45);
  });
  it('is zero for an interest-free plan', () => {
    expect(markupForMonth(90000, 30000, 3, 1)).toBe(0);
  });
});

describe('isInstalmentLine', () => {
  it.each([
    'SBS Funds Transfer',
    'Regular -Tenure 3 with rate 35.2 01st/03',
  ])('matches %s', d => expect(isInstalmentLine(d)).toBe(true));

  it.each([
    'SBS Processing Fee',
    'SBS Service Charges',
    '15.00% EXCISE DUTY ON CHARGES',
    'IMTIAZ STORE Karachi PAK',
    'PAYMENT RECEIVED - THANK YOU',
  ])('does not match %s', d => expect(isInstalmentLine(d)).toBe(false));
});
