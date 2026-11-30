import { STATE } from '../structure.js';

/**
 * Fase de ciclo como HIPÓTESE baseada em evidências (não há garantia de que ciclos se repitam).
 *
 * Evidências medidas:
 * - Volatilidade: ATR% atual ÷ mediana do ATR% dos últimos 100 candles
 *   (< cycleVolRatioLow = contração; > cycleVolRatioHigh = expansão).
 * - Faixa: máxima − mínima dos últimos `cycleRangeBars` candles ≤ cycleRangeAtr × ATR → preço em faixa.
 * - Movimento anterior: variação do fechamento nos `2×cycleRangeBars` candles ANTES da faixa (±10%).
 * - Agressão compradora média (taker) na faixa, quando disponível.
 *
 * Regras (na ordem): rompimento contra a estrutura recente → possível reversão; faixa após queda →
 * acumulação; faixa após alta → distribuição; faixa sem movimento anterior → consolidação;
 * tendência com volatilidade em alta → expansão; volatilidade baixa → contração.
 */
export function cyclePhase(candles, atr, structure, volume, cfg) {
  const last = candles.length - 1;
  const N = cfg.cycleRangeBars;
  const a = atr[last];
  if (!a || last < 3 * N) return { phase: 'Indefinido', evidence: ['Histórico insuficiente para avaliar o ciclo'] };

  const atrPct = atr.map((v, i) => (v ? v / candles[i].close : null)).filter((v) => v != null);
  const window = atrPct.slice(-100).sort((x, y) => x - y);
  const median = window[Math.floor(window.length / 2)];
  const volRatio = median ? a / candles[last].close / median : 1;

  const rangeBars = candles.slice(last - N + 1);
  const rangeHigh = Math.max(...rangeBars.map((c) => c.high));
  const rangeLow = Math.min(...rangeBars.map((c) => c.low));
  const inRange = (rangeHigh - rangeLow) / a <= cfg.cycleRangeAtr;
  const before = candles[last - N].close;
  const before2 = candles[last - 3 * N].close;
  const priorChg = ((before - before2) / before2) * 100;
  const priorDir = priorChg > 10 ? 'alta' : priorChg < -10 ? 'baixa' : 'neutro';

  const ev = [];
  ev.push(`Volatilidade (ATR%) ${volRatio.toFixed(2)}× a mediana recente`);
  ev.push(inRange ? `Preço em faixa de ${((rangeHigh - rangeLow) / a).toFixed(1)} ATR nos últimos ${N} candles` : 'Preço fora de faixa estreita');
  ev.push(`Movimento anterior: ${priorChg.toFixed(1)}%`);
  if (volume?.buyRatioRecent != null) ev.push(`Agressão compradora recente: ${(volume.buyRatioRecent * 100).toFixed(0)}%`);

  const recentChoch = structure.breakEvent && structure.breakEvent.kind === 'CHoCH' && last - structure.breakEvent.index <= N;
  let phase;
  if (recentChoch) phase = 'Possível reversão';
  else if (inRange && priorDir === 'baixa') phase = 'Acumulação';
  else if (inRange && priorDir === 'alta') phase = 'Distribuição';
  else if (inRange) phase = 'Consolidação';
  else if (volRatio > cfg.cycleVolRatioHigh && (structure.state === STATE.UP || structure.state === STATE.DOWN)) phase = `Expansão de ${structure.state === STATE.UP ? 'alta' : 'baixa'}`;
  else if (volRatio < cfg.cycleVolRatioLow) phase = 'Contração';
  else if (structure.state === STATE.UP) phase = 'Tendência de alta em andamento';
  else if (structure.state === STATE.DOWN) phase = 'Tendência de baixa em andamento';
  else if (structure.state === STATE.RANGE) phase = 'Consolidação (faixa ampla)';
  else phase = 'Indefinido';

  return { phase, hypothesis: true, evidence: ev, volRatio, inRange, priorChangePct: priorChg, range: inRange ? { high: rangeHigh, low: rangeLow } : null };
}

/** Topo/fundo duplo: dois últimos topos (fundos) a até doubleTolAtr ATR, com um fundo (topo) entre eles. */
export function chartPatterns(candles, pivots, atr, cfg) {
  const last = candles.length - 1;
  const a = atr[last] || 0;
  const close = candles[last].close;
  const conf = pivots.filter((p) => p.confirmedAt <= last);
  const out = [];
  const check = (type, between, name, breaks) => {
    const ps = conf.filter((p) => p.type === type).slice(-2);
    if (ps.length < 2 || !(a > 0)) return;
    if (Math.abs(ps[0].price - ps[1].price) > cfg.doubleTolAtr * a) return;
    const mids = conf.filter((p) => p.type === between && p.index > ps[0].index && p.index < ps[1].index);
    if (!mids.length) return;
    const neck = between === 'L' ? Math.min(...mids.map((p) => p.price)) : Math.max(...mids.map((p) => p.price));
    out.push({ name, neckline: neck, confirmed: breaks(close, neck), text: `${name} em ${ps[1].price.toFixed(2)}; linha de pescoço ${neck.toFixed(2)} (${breaks(close, neck) ? 'confirmado' : 'não confirmado'})` });
  };
  check('H', 'L', 'Topo duplo', (c, n) => c < n);
  check('L', 'H', 'Fundo duplo', (c, n) => c > n);
  return out;
}
