export const STATE = { UP: 1, DOWN: -1, RANGE: 0, REVERSAL: 2, UNDEFINED: 9 };

export const STATE_LABEL = {
  [STATE.UP]: 'Tendência de alta',
  [STATE.DOWN]: 'Tendência de baixa',
  [STATE.RANGE]: 'Lateralização',
  [STATE.REVERSAL]: 'Possível reversão',
  [STATE.UNDEFINED]: 'Indefinido',
};

/**
 * Acompanha topos e fundos (pivôs) e classifica a estrutura do mercado.
 *
 * Pivô de topo: a máxima do candle do meio é MAIOR que a de todos os `len` candles
 * de cada lado. O pivô só é reconhecido depois que os `len` candles da direita fecham,
 * ou seja, com atraso de `len` candles e sem olhar o futuro.
 */
export class StructureTracker {
  constructor(len) {
    this.len = len;
    this.buf = [];
    this.lastH = null;
    this.prevH = null;
    this.lastL = null;
    this.prevL = null;
  }

  push(c) {
    this.buf.push(c);
    const size = 2 * this.len + 1;
    if (this.buf.length > size) this.buf.shift();
    if (this.buf.length < size) return;
    const mid = this.buf[this.len];
    const others = this.buf.filter((_, i) => i !== this.len);
    if (others.every((o) => mid.high > o.high)) {
      this.prevH = this.lastH;
      this.lastH = mid.high;
    }
    if (others.every((o) => mid.low < o.low)) {
      this.prevL = this.lastL;
      this.lastL = mid.low;
    }
  }

  /** Classificação usando os dois últimos topos e fundos e o fechamento atual. */
  state(close) {
    const { lastH, prevH, lastL, prevL } = this;
    if (prevH == null || prevL == null) return STATE.UNDEFINED;
    if (lastH > prevH && lastL > prevL) return close < lastL ? STATE.REVERSAL : STATE.UP;
    if (lastH < prevH && lastL < prevL) return close > lastH ? STATE.REVERSAL : STATE.DOWN;
    return STATE.RANGE;
  }

  levels() {
    return { lastH: this.lastH, prevH: this.prevH, lastL: this.lastL, prevL: this.prevL };
  }
}
