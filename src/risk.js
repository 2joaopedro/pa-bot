/** Arredonda PARA BAIXO até o passo da corretora (nunca compra mais do que o calculado). */
export function floorStep(x, step) {
  if (!(x > 0)) return 0;
  const decimals = Math.max(0, Math.round(-Math.log10(step)));
  const v = Math.floor(x / step + 1e-9) * step;
  return Number(v.toFixed(decimals));
}

export function roundTick(x, tick) {
  const decimals = Math.max(0, Math.round(-Math.log10(tick)));
  return Number((Math.round(x / tick) * tick).toFixed(decimals));
}

/**
 * Calcula a quantidade e o resultado esperado de uma operação, já com custos.
 * - risco por operação = riskPct% do capital, incluindo taxas e slippage de ida e volta
 * - nunca usa mais que o saldo (sem alavancagem), deixando cashBufferPct% de folga
 */
export function sizePosition({ equity, entry, stop, tp, risk, exchange }) {
  const riskUnit = entry - stop;
  const costPct = (2 * (risk.feePct + risk.slipPct)) / 100;
  const empty = { qty: 0, notional: 0, costs: 0, riskFin: 0, retFin: 0, netRR: 0, riskUnit, riskAmt: 0 };
  if (!(riskUnit > 0) || !(equity > 0)) return empty;
  const riskAmt = (equity * risk.riskPct) / 100;
  const qtyRisk = riskAmt / (riskUnit + entry * costPct);
  const qtyCash = (equity * (1 - risk.cashBufferPct / 100)) / entry;
  const qty = floorStep(Math.min(qtyRisk, qtyCash), exchange.lotStep);
  const notional = qty * entry;
  const costs = notional * costPct;
  const riskFin = qty * riskUnit + costs;
  const retFin = qty * (tp - entry) - costs;
  return { qty, notional, costs, riskFin, retFin, netRR: riskFin > 0 ? retFin / riskFin : 0, riskUnit, riskAmt };
}

/** Limites diários: perda máxima, número de entradas e perdas seguidas. Zera a cada dia (UTC). */
export class RiskManager {
  constructor(risk) {
    this.r = risk;
    this.dayEquity = null;
    this.tradesDay = 0;
    this.lossStreak = 0;
  }

  newDay(equity) {
    this.dayEquity = equity;
    this.tradesDay = 0;
    this.lossStreak = 0;
  }

  recordEntry() {
    this.tradesDay += 1;
  }

  recordClose(pnl) {
    this.lossStreak = pnl < 0 ? this.lossStreak + 1 : 0;
  }

  checks(equity) {
    const dayPnLPct = this.dayEquity ? ((equity - this.dayEquity) / this.dayEquity) * 100 : 0;
    return {
      dayPnLPct,
      dayLossOk: dayPnLPct > -this.r.maxDayLossPct,
      streakOk: this.lossStreak < this.r.maxConsecLoss,
      tradesOk: this.tradesDay < this.r.maxTradesDay,
    };
  }

  toJSON() {
    return { dayEquity: this.dayEquity, tradesDay: this.tradesDay, lossStreak: this.lossStreak };
  }

  restore(s) {
    if (!s) return;
    this.dayEquity = s.dayEquity;
    this.tradesDay = s.tradesDay;
    this.lossStreak = s.lossStreak;
  }
}
