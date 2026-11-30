import { STATE } from '../structure.js';
import { Engine } from '../engine.js';
import { PaperBroker } from '../paperBroker.js';
import { findPivots, labelPivots, atrSeries } from './pivots.js';
import { marketStructure } from './marketStructure.js';
import { trendlines, channel, zones } from './lines.js';
import { emaAnalysis, volumeAnalysis } from './emaVolume.js';
import { cyclePhase, chartPatterns } from './cycles.js';

/** Análise completa de UM período gráfico (candles fechados, do mais antigo ao mais recente). */
export function analyzeTimeframe(candles, tf, cfg) {
  const A = cfg.analysis;
  const atr = atrSeries(candles, A.atrLen);
  const pivots = labelPivots(findPivots(candles, tf.pivotLen));
  const structure = marketStructure(candles, pivots, atr);
  const lines = trendlines(candles, pivots, atr, A);
  const ch = channel(candles, pivots, atr, lines, A);
  const z = zones(candles, pivots, atr, A);
  const ema = emaAnalysis(candles, atr, A);
  const volume = volumeAnalysis(candles, pivots, structure.breakEvent, A);
  const cycle = cyclePhase(candles, atr, structure, volume, A);
  const patterns = chartPatterns(candles, pivots, atr, A);
  const last = candles[candles.length - 1];
  return { tf, close: last.close, time: last.closeTime, atr: atr[atr.length - 1], pivots, structure, lines, channel: ch, zones: z, ema, volume, cycle, patterns };
}

const fmt = (x) => (x == null ? '—' : Number(x).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));

/**
 * Junta os períodos: tendência predominante (diário, com o semanal como pano de fundo),
 * e cenários de continuidade/reversão montados com os níveis reais (zonas, LTA/LTB, EMA 200).
 * São condições a observar, não previsões nem probabilidades.
 */
export function synthesize(byTf) {
  const get = (m) => byTf.find((x) => x.tf.minutes === m);
  const W = get(10080);
  const D = get(1440);
  const H4 = get(240);
  const H1 = get(60);
  const main = D || H4 || byTf[0];
  const price = (get(15) || main).close;
  // zona mais próxima do preço entre 1h e 4h (onde ficam os suportes/resistências operacionais)
  const near = (list, pick) => list.filter(Boolean).reduce((best, z) => (best == null || pick(z, best) ? z : best), null);
  const sup = near([H1?.zones.supports[0], H4?.zones.supports[0], main.zones.supports[0]], (z, b) => z.high > b.high);
  const res = near([H1?.zones.resistances[0], H4?.zones.resistances[0], main.zones.resistances[0]], (z, b) => z.low < b.low);
  const ema200D = D?.ema.slow.value;
  const ltbD = D?.lines.ltb && !D.lines.ltb.broken ? D.lines.ltb.to.price : null;
  const ltaD = D?.lines.lta && !D.lines.lta.broken ? D.lines.lta.to.price : null;

  const predominant = main.structure.label + (W ? ` (semanal: ${W.structure.label.toLowerCase()})` : '');
  const scenarios = [];
  const belowLastLow = main.structure.lastLow && price < main.structure.lastLow.price;
  if (main.structure.state === STATE.DOWN || (main.structure.state === STATE.REVERSAL && belowLastLow)) {
    scenarios.push({ type: 'Continuidade de baixa', when: `Perder a zona de suporte ${sup ? `${fmt(sup.low)}–${fmt(sup.high)}` : 'mais próxima'} com fechamento abaixo dela no 4h/1h, mantendo topos descendentes.` });
    scenarios.push({ type: 'Reversão para alta', when: [ltbD && `romper a LTB do diário (~${fmt(ltbD)})`, ema200D && `fechar acima da EMA 200 diária (${fmt(ema200D)})`, 'formar fundo ascendente no 4h e no diário'].filter(Boolean).join(', ') + '.' });
  } else if (main.structure.state === STATE.UP) {
    scenarios.push({ type: 'Continuidade de alta', when: `Manter-se acima ${ltaD ? `da LTA (~${fmt(ltaD)}) e ` : ''}do último fundo (${fmt(main.structure.lastLow?.price)}); romper ${res ? `a resistência ${fmt(res.low)}–${fmt(res.high)}` : 'o último topo'} com volume.` });
    scenarios.push({ type: 'Reversão para baixa', when: `Perder o último fundo do diário (${fmt(main.structure.lastLow?.price)})${ltaD ? ` e a LTA (~${fmt(ltaD)})` : ''}, formando topo descendente no 4h.` });
  } else {
    scenarios.push({ type: 'Rompimento para cima', when: `Fechar acima de ${res ? `${fmt(res.high)}` : 'o topo da faixa'} com volume acima da média.` });
    scenarios.push({ type: 'Rompimento para baixo', when: `Fechar abaixo de ${sup ? `${fmt(sup.low)}` : 'o fundo da faixa'} com volume acima da média.` });
  }
  return { predominant, price, structure4h: H4?.structure, scenarios };
}

/** O que o bot (mesmo motor da simulação) decidiria AGORA no 15m, com carteira fictícia zerada. */
export async function botDecisionNow(candles15, cfg) {
  const broker = new PaperBroker({ cash: cfg.initialCapital, feePct: cfg.risk.feePct, slipPct: cfg.risk.slipPct });
  const engine = new Engine(cfg, broker);
  let r = null;
  for (let i = 0; i < candles15.length; i++) r = (await engine.onCandle(candles15[i], { trading: i === candles15.length - 1 })) || r;
  return r;
}
