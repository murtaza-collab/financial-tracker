// Amount fields accept simple sums, so spending at several places can be
// entered as typed: "1550+50+200+900" -> 2700. Supports + - * / and
// parentheses; commas and spaces are ignored. No eval — a tiny parser.

/** The value of an amount expression, or NaN if it isn't one. */
export const evalAmount = (input: string | number | null | undefined): number => {
  if (typeof input === 'number') return input;
  const src = String(input ?? '').replace(/[,\s]/g, '');
  if (!src) return NaN;
  let i = 0;

  const number = (): number => {
    const m = /^\d*\.?\d+|^\d+\.?/.exec(src.slice(i));
    if (!m) throw new Error('number expected');
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const factor = (): number => {
    if (src[i] === '-') { i++; return -factor(); }
    if (src[i] === '+') { i++; return factor(); }
    if (src[i] === '(') {
      i++;
      const v = sum();
      if (src[i] !== ')') throw new Error(') expected');
      i++;
      return v;
    }
    return number();
  };
  const product = (): number => {
    let v = factor();
    while (src[i] === '*' || src[i] === 'x' || src[i] === '/') {
      const op = src[i++];
      const r = factor();
      v = op === '/' ? v / r : v * r;
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (src[i] === '+' || src[i] === '-') {
      const op = src[i++];
      const r = product();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };

  try {
    const v = sum();
    if (i !== src.length || !isFinite(v)) return NaN;
    return Math.round(v * 1000) / 1000;
  } catch {
    return NaN;
  }
};

/** True when the text is a sum to work out rather than a plain number. */
export const isAmountExpr = (input: string | null | undefined) =>
  /\d\s*[-+*x/]\s*[\d(]/.test(String(input ?? '').replace(/,/g, ''));
