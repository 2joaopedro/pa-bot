/** Métricas de desempenho a partir das operações fechadas e da curva de patrimônio. */
export function computeMetrics({ trades, equityCurve, initialCapital, firstPrice, lastPrice }) {
  const n = trades.length;
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossProfit = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.pnl, 0);
  const net = grossProfit - grossLoss;

  let peak = initialCapital;
  let maxDD = 0;
  let maxDDPct = 0;
  for (const e of equityCurve) {
    peak = Math.max(peak, e);
    maxDD = Math.max(maxDD, peak - e);
    maxDDPct = Math.max(maxDDPct, peak > 0 ? ((peak - e) / peak) * 100 : 0);
  }

  let streak = 0;
  let maxStreak = 0;
  for (const t of trades) {
    streak = t.pnl <= 0 ? streak + 1 : 0;
    maxStreak = Math.max(maxStreak, streak);
  }

  const rs = trades.map((t) => t.rMultiple).filter((r) => r != null);
  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: n ? (wins.length / n) * 100 : 0,
    net,
    netPct: (net / initialCapital) * 100,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : n && grossProfit > 0 ? Infinity : 0,
    expectancy: n ? net / n : 0,
    expectancyR: rs.length ? rs.reduce((a, r) => a + r, 0) / rs.length : 0,
    avgWin: wins.length ? grossProfit / wins.length : 0,
    avgLoss: losses.length ? grossLoss / losses.length : 0,
    fees: trades.reduce((a, t) => a + (t.fees || 0), 0),
    maxDrawdown: maxDD,
    maxDrawdownPct: maxDDPct,
    maxLossStreak: maxStreak,
    buyHoldPct: firstPrice ? ((lastPrice - firstPrice) / firstPrice) * 100 : 0,
  };
}
