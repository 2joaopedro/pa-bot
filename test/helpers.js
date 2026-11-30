import { defaultConfig } from '../src/config.js';

export const M15 = 15 * 60_000;
export const T0 = Date.UTC(2026, 0, 5, 0, 0); // segunda-feira 00:00 UTC

export function candle(i, o, h, l, c, v = 10) {
  const openTime = T0 + i * M15;
  return { openTime, open: o, high: h, low: l, close: c, volume: v, closeTime: openTime + M15 - 1 };
}

/** Série a partir de uma lista de fechamentos: cada candle abre no fechamento anterior. */
export function fromCloses(closes, wick = 5) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return candle(i, o, Math.max(o, c) + wick, Math.min(o, c) - wick, c);
  });
}

export function cfg(over = {}) {
  const base = defaultConfig();
  return { ...base, ...over, risk: { ...base.risk, ...(over.risk || {}) }, structure: { ...base.structure, ...(over.structure || {}) } };
}
