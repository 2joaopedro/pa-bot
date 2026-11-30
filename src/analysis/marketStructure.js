import { STATE, STATE_LABEL } from '../structure.js';

/**
 * Estrutura de mercado a partir dos pivôs confirmados.
 * - Tendência: dois últimos topos e fundos (mesma regra do motor do bot).
 * - Rompimento de estrutura: primeiro FECHAMENTO além do último topo/fundo confirmado.
 *   A favor de uma tendência definida = continuação (BOS); contra ela = possível mudança (CHoCH);
 *   com estrutura mista (topos e fundos em sentidos opostos) = rompimento de faixa.
 * - Pullback: em alta, recuo ≥ 1 ATR desde a máxima do último impulso sem perder o último fundo
 *   (em baixa, o espelho: repique sem superar o último topo).
 */
export function marketStructure(candles, pivots, atr) {
  const last = candles.length - 1;
  const close = candles[last].close;
  const a = atr[last] || 0;
  const highs = pivots.filter((p) => p.type === 'H' && p.confirmedAt <= last);
  const lows = pivots.filter((p) => p.type === 'L' && p.confirmedAt <= last);
  const [prevH, lastH] = highs.slice(-2);
  const [prevL, lastL] = lows.slice(-2);

  let state = STATE.UNDEFINED;
  if (prevH && prevL) {
    if (lastH.price > prevH.price && lastL.price > prevL.price) state = close < lastL.price ? STATE.REVERSAL : STATE.UP;
    else if (lastH.price < prevH.price && lastL.price < prevL.price) state = close > lastH.price ? STATE.REVERSAL : STATE.DOWN;
    else state = STATE.RANGE;
  }

  // Primeiro fechamento acima do último topo (ou abaixo do último fundo) depois de confirmado
  const firstCross = (level, from, above) => {
    for (let i = from + 1; i <= last; i++) if (above ? candles[i].close > level : candles[i].close < level) return i;
    return null;
  };
  const events = [];
  if (lastH) {
    const i = firstCross(lastH.price, lastH.confirmedAt, true);
    if (i != null) events.push({ dir: 'alta', index: i, time: candles[i].openTime, level: lastH.price });
  }
  if (lastL) {
    const i = firstCross(lastL.price, lastL.confirmedAt, false);
    if (i != null) events.push({ dir: 'baixa', index: i, time: candles[i].openTime, level: lastL.price });
  }
  events.sort((x, y) => y.index - x.index);
  const brk = events[0] || null;
  if (brk) {
    const priorUp = prevH && prevL && lastH.price > prevH.price && lastL.price > prevL.price;
    const priorDown = prevH && prevL && lastH.price < prevH.price && lastL.price < prevL.price;
    const favor = brk.dir === 'alta' ? priorUp : priorDown;
    const against = brk.dir === 'alta' ? priorDown : priorUp;
    brk.kind = favor ? 'BOS' : against ? 'CHoCH' : 'Faixa';
    brk.text = {
      BOS: `Rompimento de estrutura a favor da tendência (${brk.dir}) em ${brk.level.toFixed(2)}`,
      CHoCH: `Rompimento contra a estrutura (${brk.dir}) em ${brk.level.toFixed(2)} — possível mudança de tendência`,
      Faixa: `Rompimento de faixa (${brk.dir}) em ${brk.level.toFixed(2)}, com estrutura mista`,
    }[brk.kind];
  }

  let pullback = null;
  if (a > 0 && state === STATE.UP && lastL) {
    const impulseHigh = Math.max(...candles.slice(lastL.index).map((c) => c.high));
    const depth = (impulseHigh - close) / a;
    if (depth >= 1 && close > lastL.price) pullback = { dir: 'alta', depthAtr: depth, from: impulseHigh, text: `Pullback de ${depth.toFixed(1)} ATR em tendência de alta, acima do último fundo (${lastL.price.toFixed(2)})` };
  } else if (a > 0 && state === STATE.DOWN && lastH) {
    const impulseLow = Math.min(...candles.slice(lastH.index).map((c) => c.low));
    const depth = (close - impulseLow) / a;
    if (depth >= 1 && close < lastH.price) pullback = { dir: 'baixa', depthAtr: depth, from: impulseLow, text: `Repique de ${depth.toFixed(1)} ATR em tendência de baixa, abaixo do último topo (${lastH.price.toFixed(2)})` };
  }

  const seq = [];
  if (prevH && lastH) seq.push(lastH.price > prevH.price ? 'topos ascendentes' : 'topos descendentes');
  if (prevL && lastL) seq.push(lastL.price > prevL.price ? 'fundos ascendentes' : 'fundos descendentes');

  return {
    state,
    label: STATE_LABEL[state],
    sequence: seq.join(' e ') || 'pivôs insuficientes',
    lastHigh: lastH || null,
    prevHigh: prevH || null,
    lastLow: lastL || null,
    prevLow: prevL || null,
    breakEvent: brk,
    pullback,
  };
}
