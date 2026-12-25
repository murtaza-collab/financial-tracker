// Card instalment plans made from balance already on the card (e.g. SBS):
// the purchases were already expenses, so each instalment only adds its
// share of the plan's markup as a new cost.

const round2 = (n: number) => Math.round(n * 100) / 100;

// Total markup of the plan: everything you repay minus the amount converted.
export const planMarkup = (principal: number, emiAmount: number, tenure: number) =>
  Math.max(0, round2(Number(emiAmount) * Number(tenure) - Number(principal)));

// Markup charged in one month (1-based). Spread evenly; the last month takes
// the rounding remainder so the months add up to planMarkup exactly.
export const markupForMonth = (principal: number, emiAmount: number, tenure: number, month: number) => {
  const total = planMarkup(principal, emiAmount, tenure);
  if (total === 0 || tenure <= 0) return 0;
  const each = round2(total / tenure);
  return month >= tenure ? round2(total - each * (tenure - 1)) : each;
};

// Statement lines that are the plan itself, not new spending: the transfer of
// outstanding into the plan and the monthly instalment billed back.
// Fees ("SBS Processing Fee", "SBS Service Charges") are real costs and don't match.
const INSTALMENT_LINE = /\bSBS\s+Funds?\s+Transfer\b|\bTenure\s*\d+\b|\bBalance\s+Transfer\b|\binstal?l?ment\s+(?:plan|conversion)\b/i;

export const isInstalmentLine = (description: string) => INSTALMENT_LINE.test(description);
