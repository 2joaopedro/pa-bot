/** ATR de Wilder (mesma conta do ta.atr do TradingView): média móvel do "true range". */
export class ATR {
  constructor(len) {
    this.len = len;
    this.prevClose = null;
    this.value = null;
    this.count = 0;
    this.sum = 0;
  }

  push(c) {
    const tr =
      this.prevClose == null
        ? c.high - c.low
        : Math.max(c.high - c.low, Math.abs(c.high - this.prevClose), Math.abs(c.low - this.prevClose));
    this.prevClose = c.close;
    if (this.value == null) {
      this.sum += tr;
      this.count += 1;
      if (this.count === this.len) this.value = this.sum / this.len;
    } else {
      this.value = (this.value * (this.len - 1) + tr) / this.len;
    }
    return this.value;
  }
}

export function highest(candles, n, key = 'high') {
  let v = -Infinity;
  for (const c of candles.slice(-n)) v = Math.max(v, c[key]);
  return v;
}

export function lowest(candles, n, key = 'low') {
  let v = Infinity;
  for (const c of candles.slice(-n)) v = Math.min(v, c[key]);
  return v;
}

export function average(candles, n, key = 'volume') {
  const s = candles.slice(-n);
  return s.reduce((a, c) => a + c[key], 0) / s.length;
}
