import { Engine } from './engine.js';
import { PaperBroker } from './paperBroker.js';
import { computeMetrics } from './metrics.js';

/**
 * Roda o motor sobre candles históricos, com a corretora simulada.
 * - Os primeiros `warmupBars` só aquecem a leitura do mercado (não opera).
 * - `range` = [início, fim) em índices: só opera dentro dele (desenvolvimento ou validação),
 *   mas a leitura do mercado continua sendo atualizada antes dele, sem usar dados futuros.
 */
export async function runBacktest(candles, cfg, { range = [0, candles.length], warmupBars = cfg.backtest.warmupBars } = {}) {
  const broker = new PaperBroker({ cash: cfg.initialCapital, feePct: cfg.risk.feePct, slipPct: cfg.risk.slipPct });
  const engine = new Engine(cfg, broker);
  const start = Math.max(range[0], warmupBars);
  const end = range[1];
  const equityCurve = [];
  const decisions = { BUY: 0, SELL: 0, HOLD: 0, WAIT: 0 };
  const waitReasons = {};
  for (let i = 0; i < end; i++) {
    const c = candles[i];
    const trading = i >= start;
    const r = await engine.onCandle(c, { trading });
    if (!r) continue;
    decisions[r.decision] += 1;
    if (r.decision === 'WAIT') waitReasons[r.reason] = (waitReasons[r.reason] || 0) + 1;
    equityCurve.push(broker.equity(c.close));
  }
  // posição ainda aberta no fim: fecha no último preço para a métrica não esconder prejuízo
  if (broker.position) {
    await broker.requestExit('fim do teste');
    const last = candles[end - 1];
    await broker.processCandle({ ...last, openTime: last.closeTime + 1, open: last.close, high: last.close, low: last.close });
  }
  const metrics = computeMetrics({
    trades: broker.trades,
    equityCurve,
    initialCapital: cfg.initialCapital,
    firstPrice: candles[start]?.open,
    lastPrice: candles[end - 1]?.close,
  });
  return {
    from: candles[start]?.openTime,
    to: candles[end - 1]?.closeTime,
    bars: end - start,
    trades: broker.trades,
    metrics,
    decisions,
    waitReasons,
    finalEquity: broker.cash,
    last: engine.last,
  };
}

/** Classifica cada mês da amostra como alta, baixa ou lateral (variação do BTC no mês). */
export function regimes(candles, startIdx, endIdx, threshold = 5) {
  const months = new Map();
  for (let i = startIdx; i < endIdx; i++) {
    const c = candles[i];
    const d = new Date(c.openTime);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const m = months.get(key) || { key, open: c.open, close: c.close };
    m.close = c.close;
    months.set(key, m);
  }
  return [...months.values()].map((m) => {
    const chg = ((m.close - m.open) / m.open) * 100;
    return { ...m, changePct: chg, regime: chg > threshold ? 'Alta' : chg < -threshold ? 'Baixa' : 'Lateral' };
  });
}

export function byRegime(trades, months) {
  const map = Object.fromEntries(months.map((m) => [m.key, m.regime]));
  const out = { Alta: { trades: 0, pnl: 0, months: 0 }, Baixa: { trades: 0, pnl: 0, months: 0 }, Lateral: { trades: 0, pnl: 0, months: 0 } };
  for (const m of months) out[m.regime].months += 1;
  for (const t of trades) {
    const d = new Date(t.entryTime);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const reg = map[key];
    if (!reg) continue;
    out[reg].trades += 1;
    out[reg].pnl += t.pnl;
  }
  return out;
}
