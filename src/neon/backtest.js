// NEON LAB — backtest da estratégia NY Opening Range Breakout com a MESMA máquina de estados usada ao vivo.
// Execução conservadora: entrada na ABERTURA do candle seguinte ao sinal (com slippage e meio spread), stop antes do
// alvo se os dois couberem no mesmo candle, saída por tempo no fechamento da sessão de NY, taxa em cada lado.
import { Aggregator } from '../candles.js';
import { StructureTracker } from '../structure.js';
import { atrSeries } from '../analysis/pivots.js';
import { computeMetrics } from '../metrics.js';
import { OrbDay, previousDayLevels, ALERT } from './orb.js';
import { nySession, nyDatesBetween, localDate, zonedToUtc } from './time.js';
import { sizePlan } from './shield.js';

/** Estados de estrutura do diário e do 4h ao longo do tempo, só com candles maiores já FECHADOS. */
function htfTimeline(candles, pivotLen = 3) {
  const aggs = { daily: new Aggregator(1440), h4: new Aggregator(240) };
  const tr = { daily: new StructureTracker(pivotLen), h4: new StructureTracker(pivotLen) };
  const state = { daily: undefined, h4: undefined };
  const out = new Map();
  for (const c of candles) {
    for (const k of ['daily', 'h4']) {
      for (const hc of aggs[k].push(c)) {
        tr[k].push(hc);
        state[k] = tr[k].state(hc.close);
      }
    }
    out.set(c.openTime, { ...state });
  }
  return out;
}

export function runOrbBacktest(candles, cfg, { symbol, exchange }) {
  const N = cfg.neon;
  const orb = N.orb;
  const sh = N.shield;
  const atr = atrSeries(candles, orb.atrLen);
  const idx = new Map(candles.map((c, i) => [c.openTime, i]));
  const htf = htfTimeline(candles);
  const dates = nyDatesBetween(candles[0].openTime + 2 * 86_400_000, candles.at(-1).closeTime, orb.sessionTimeZone);
  let capital = N.backtest.capital;
  const trades = [];
  const equity = [];
  const counts = { dias: 0, diasSemPregao: 0, faixas: 0, rompimentosAlta: 0, rompimentosBaixa: 0, retestes: 0, sinais: 0, bloqueados: {}, invalidados: 0, expirados: 0, pressaoVendedora: 0, inviaveisPorCapital: 0 };

  for (const ds of dates) {
    const s = nySession(ds, orb, N.nyseHolidays);
    if (!idx.has(s.open)) continue;
    counts.dias += 1;
    if (orb.onlyNyseTradingDays && !s.tradingDay) {
      counts.diasSemPregao += 1;
      continue;
    }
    const pd = previousDayLevels(candles, s.open, orb.previousDay, orb.sessionTimeZone, localDate);
    const day = new OrbDay({ symbol, session: s, pd, orb, shield: sh });
    const [eh, em] = orb.timeExit.split(':').map(Number);
    const [y, m, d] = ds.split('-').map(Number);
    const exitAt = zonedToUtc(y, m, d, eh, em, orb.sessionTimeZone);
    let i = idx.get(s.open);
    let signal = null;
    for (; i < candles.length && candles[i].openTime < exitAt; i++) {
      const c = candles[i];
      for (const e of day.step(c, { atr: atr[i], prev: candles[i - 1], htf: htf.get(c.openTime) })) {
        if (e.type === ALERT.MONITORANDO) counts.faixas += 1;
        if (e.type === ALERT.ROMPIMENTO) counts[e.dir === 'baixa' ? 'rompimentosBaixa' : 'rompimentosAlta'] += 1;
        if (e.type === ALERT.RETESTE) counts.retestes += 1;
        if (e.type === ALERT.INVALIDADO) counts.invalidados += 1;
        if (e.type === ALERT.AGUARDAR) counts.expirados += 1;
        if (e.type === ALERT.PRESSAO) counts.pressaoVendedora += 1;
        if (e.type === ALERT.RISCO) for (const b of e.blocks) {
          const k = b.replace(/[\d.,]+/g, 'N');
          counts.bloqueados[k] = (counts.bloqueados[k] || 0) + 1;
        }
        if (e.type === ALERT.COMPRA) {
          counts.sinais += 1;
          signal = { e, i };
        }
      }
      if (signal) break;
    }
    if (!signal || signal.i + 1 >= candles.length) continue;

    // Execução simulada
    const p = signal.e.plan;
    const slip = (sh.slipPct + sh.spreadPct / 2) / 100;
    const fee = sh.feePct / 100;
    const entryBar = candles[signal.i + 1];
    const entry = entryBar.open * (1 + slip);
    if (!(entry > p.stop) || !(p.target > entry)) continue; // abriu além do stop/alvo: não entra
    const size = sizePlan({ capital, entry, stop: p.stop, target: p.target, shield: sh, exchange });
    if (!size.viable) {
      counts.inviaveisPorCapital += 1;
      continue;
    }
    let exit = null;
    let reason = null;
    let exitTime = null;
    for (let j = signal.i + 1; j < candles.length; j++) {
      const c = candles[j];
      if (j > signal.i + 1 && c.open <= p.stop) [exit, reason] = [c.open * (1 - slip), 'stop (gap)'];
      else if (c.low <= p.stop) [exit, reason] = [p.stop * (1 - slip), 'stop'];
      else if (c.high >= p.target) [exit, reason] = [p.target, 'alvo'];
      else if (c.closeTime >= exitAt - 1) [exit, reason] = [c.close * (1 - slip), 'tempo'];
      if (exit != null) {
        exitTime = c.closeTime;
        break;
      }
    }
    if (exit == null) continue;
    const cost = size.qty * entry * fee + size.qty * exit * fee;
    const pnl = size.qty * (exit - entry) - cost;
    const plannedRisk = size.qty * (entry - p.stop) + cost;
    capital += pnl;
    equity.push(capital);
    trades.push({
      symbol, date: ds, entryTime: entryBar.openTime, exitTime, entry, exit, stop: p.stop, tp: p.target, qty: size.qty, fees: cost, pnl,
      pnlPct: (pnl / (size.qty * entry)) * 100, rMultiple: plannedRisk > 0 ? pnl / plannedRisk : null, reason, pattern: p.pattern,
      nyHour: Number(new Intl.DateTimeFormat('en-US', { timeZone: orb.sessionTimeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(entryBar.openTime))),
    });
  }
  const metrics = computeMetrics({ trades, equityCurve: equity, initialCapital: N.backtest.capital, firstPrice: candles[0].open, lastPrice: candles.at(-1).close });
  return { symbol, trades, metrics, counts, from: candles[0].openTime, to: candles.at(-1).closeTime };
}

/** Agrupa operações por chave e resume (n, acerto, soma em R). */
export function groupBy(trades, keyFn) {
  const g = {};
  for (const t of trades) {
    const k = keyFn(t);
    g[k] = g[k] || { n: 0, ganhos: 0, somaR: 0, pnl: 0 };
    g[k].n += 1;
    g[k].ganhos += t.pnl > 0 ? 1 : 0;
    g[k].somaR += t.rMultiple ?? 0;
    g[k].pnl += t.pnl;
  }
  return g;
}

/** Condição de mercado de cada mês (variação do BTC/ativo no mês: >+5% alta, <−5% baixa, senão lateral). */
export function monthRegimes(candles) {
  const months = {};
  for (const c of candles) {
    const d = new Date(c.openTime);
    const k = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    months[k] = months[k] || { open: c.open, close: c.close };
    months[k].close = c.close;
  }
  const out = {};
  for (const [k, m] of Object.entries(months)) {
    const chg = ((m.close - m.open) / m.open) * 100;
    out[k] = chg > 5 ? 'Alta' : chg < -5 ? 'Baixa' : 'Lateral';
  }
  return out;
}
