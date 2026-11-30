/** Anatomia do candle: corpo, range e pavios. */
export function anatomy(c) {
  const body = Math.abs(c.close - c.open);
  const range = c.high - c.low;
  return {
    body,
    range,
    upperWick: c.high - Math.max(c.open, c.close),
    lowerWick: Math.min(c.open, c.close) - c.low,
    bullish: c.close > c.open,
    bearish: c.close < c.open,
  };
}

/** Martelo: pavio inferior ≥ hammerWick × corpo e fechamento na parte de cima do candle. */
export function isHammer(c, p) {
  const a = anatomy(c);
  if (a.range <= 0) return false;
  const minBody = Math.max(a.body, a.range * 0.05); // evita doji com corpo zero passar fácil
  return a.lowerWick >= p.hammerWick * minBody && (c.close - c.low) / a.range >= p.hammerClose;
}

/** Engolfo de alta: candle verde cujo corpo cobre todo o corpo do candle vermelho anterior. */
export function isBullishEngulfing(c, prev) {
  if (!prev) return false;
  const a = anatomy(c);
  const b = anatomy(prev);
  return a.bullish && b.bearish && c.close >= prev.open && c.open <= prev.close && a.body > b.body;
}

/** Harami de alta: candle verde pequeno (≤ haramiMax do corpo anterior) dentro do corpo vermelho anterior. */
export function isBullishHarami(c, prev, p) {
  if (!prev) return false;
  const a = anatomy(c);
  const b = anatomy(prev);
  return a.bullish && b.bearish && c.open >= prev.close && c.close <= prev.open && a.body <= p.haramiMax * b.body;
}

export function detectPattern(c, prev, p) {
  if (isBullishEngulfing(c, prev)) return 'Engolfo de alta';
  if (isHammer(c, p)) return 'Martelo';
  if (isBullishHarami(c, prev, p)) return 'Harami de alta';
  return null;
}
