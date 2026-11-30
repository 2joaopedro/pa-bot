/**
 * Corretora simulada. Regras de execução (conservadoras):
 * - Entrada a mercado na ABERTURA do candle seguinte ao sinal, com slippage contra você.
 * - Stop: se o candle tocar o stop, sai no stop (ou na abertura, se abriu abaixo dele), com slippage.
 * - Alvo: ordem limitada, sai no preço do alvo, sem slippage.
 * - Se stop e alvo couberem no mesmo candle, assume que o STOP aconteceu primeiro.
 * - Taxa feePct% em cada lado.
 */
export class PaperBroker {
  constructor({ cash, feePct, slipPct }) {
    this.cash = cash;
    this.feeRate = feePct / 100;
    this.slipRate = slipPct / 100;
    this.position = null;
    this.pending = null;
    this.trades = [];
  }

  equity(price) {
    return this.cash + (this.position ? this.position.qty * price : 0);
  }

  async submitEntry(order) {
    if (this.position || this.pending) throw new Error('Já existe posição ou ordem pendente');
    if (!(order.stop > 0) || !(order.tp > order.stop)) throw new Error('Ordem sem stop ou alvo válido');
    this.pending = { type: 'entry', ...order };
  }

  async requestExit(reason) {
    if (this.position) this.pending = { type: 'exit', reason };
  }

  async processCandle(c) {
    const events = [];
    if (this.pending?.type === 'entry') {
      const o = this.pending;
      this.pending = null;
      const price = c.open * (1 + this.slipRate);
      const cost = o.qty * price;
      const fee = cost * this.feeRate;
      if (cost + fee > this.cash + 1e-9) {
        events.push({ type: 'rejected', reason: 'Saldo insuficiente na execução' });
      } else {
        this.cash -= cost + fee;
        this.position = {
          qty: o.qty,
          entry: price,
          stop: o.stop,
          tp: o.tp,
          invalidation: o.invalidation,
          entryTime: c.openTime,
          signalTime: o.signalTime,
          feeIn: fee,
          plannedRisk: o.riskFin,
        };
        events.push({ type: 'entry', price, qty: o.qty });
      }
    }
    if (this.pending?.type === 'exit' && this.position) {
      const reason = this.pending.reason;
      this.pending = null;
      events.push(this.#close(c.open * (1 - this.slipRate), c.openTime, reason));
    }
    const p = this.position;
    if (p) {
      if (c.open <= p.stop) events.push(this.#close(c.open * (1 - this.slipRate), c.openTime, 'stop (gap)'));
      else if (c.low <= p.stop) events.push(this.#close(p.stop * (1 - this.slipRate), c.openTime, 'stop'));
      else if (c.high >= p.tp) events.push(this.#close(p.tp, c.openTime, 'alvo'));
    }
    return events;
  }

  #close(price, time, reason) {
    const p = this.position;
    const proceeds = p.qty * price;
    const fee = proceeds * this.feeRate;
    this.cash += proceeds - fee;
    const cost = p.qty * p.entry + p.feeIn;
    const pnl = proceeds - fee - cost;
    const trade = {
      entryTime: p.entryTime,
      exitTime: time,
      entry: p.entry,
      exit: price,
      qty: p.qty,
      stop: p.stop,
      tp: p.tp,
      fees: p.feeIn + fee,
      pnl,
      pnlPct: (pnl / cost) * 100,
      rMultiple: p.plannedRisk > 0 ? pnl / p.plannedRisk : null,
      reason,
    };
    this.trades.push(trade);
    this.position = null;
    return { type: 'exit', trade };
  }

  toJSON() {
    return { cash: this.cash, position: this.position, pending: this.pending, trades: this.trades };
  }

  restore(s) {
    if (!s) return;
    this.cash = s.cash;
    this.position = s.position;
    this.pending = s.pending;
    this.trades = s.trades || [];
  }
}
