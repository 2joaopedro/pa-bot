/**
 * Topos e fundos relevantes (pivôs) numa lista de candles FECHADOS.
 * Pivô de topo em i: high[i] > high de todos os `len` candles à esquerda E à direita.
 * Só existe se os `len` candles da direita já fecharam → nunca usa informação futura.
 */
export function findPivots(candles, len) {
  const out = [];
  for (let i = len; i < candles.length - len; i++) {
    const c = candles[i];
    let isH = true;
    let isL = true;
    for (let j = i - len; j <= i + len; j++) {
      if (j === i) continue;
      if (candles[j].high >= c.high) isH = false;
      if (candles[j].low <= c.low) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) out.push({ type: 'H', index: i, time: c.openTime, price: c.high, confirmedAt: i + len });
    if (isL) out.push({ type: 'L', index: i, time: c.openTime, price: c.low, confirmedAt: i + len });
  }
  return out;
}

/** Rotula cada pivô comparando com o anterior do mesmo tipo: HH/LH (topos) e HL/LL (fundos). */
export function labelPivots(pivots) {
  let lastH = null;
  let lastL = null;
  return pivots.map((p) => {
    let label;
    if (p.type === 'H') {
      label = lastH == null ? 'H' : p.price > lastH.price ? 'HH' : 'LH';
      lastH = p;
    } else {
      label = lastL == null ? 'L' : p.price > lastL.price ? 'HL' : 'LL';
      lastL = p;
    }
    return { ...p, label };
  });
}

/** ATR de Wilder em série (um valor por candle; null até ter `len` candles). */
export function atrSeries(candles, len) {
  const out = new Array(candles.length).fill(null);
  let prevClose = null;
  let value = null;
  let sum = 0;
  candles.forEach((c, i) => {
    const tr = prevClose == null ? c.high - c.low : Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    prevClose = c.close;
    if (value == null) {
      sum += tr;
      if (i + 1 === len) value = sum / len;
    } else value = (value * (len - 1) + tr) / len;
    out[i] = value;
  });
  return out;
}
