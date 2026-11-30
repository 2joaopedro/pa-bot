import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candle } from './helpers.js';
import { defaultConfig } from '../src/config.js';
import { Aggregator } from '../src/candles.js';
import { STATE } from '../src/structure.js';
import { findPivots, labelPivots, atrSeries } from '../src/analysis/pivots.js';
import { marketStructure } from '../src/analysis/marketStructure.js';
import { trendlines, channel, zones } from '../src/analysis/lines.js';
import { emaSeries, emaAnalysis, volumeAnalysis } from '../src/analysis/emaVolume.js';
import { cyclePhase, chartPatterns } from '../src/analysis/cycles.js';
import { analyzeTimeframe, synthesize } from '../src/analysis/index.js';

const cfg = defaultConfig();
const A = cfg.analysis;

/** Zigue-zague: liga os pontos com `steps` candles por perna (fechamento = ponto da reta). */
function zigzag(points, steps = 6, { vol = 10, buy = 0.5 } = {}) {
  const out = [];
  let i = 0;
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1];
    const b = points[k];
    for (let s = 0; s < steps; s++) {
      const o = a + ((b - a) * s) / steps;
      const c = a + ((b - a) * (s + 1)) / steps;
      // o último candle de cada perna tem o pavio mais longo → topo/fundo único (sem empate)
      const turn = s === steps - 1 ? 0.3 : 0;
      const x = candle(i++, o, Math.max(o, c) + 0.2 + (b > a ? turn : 0), Math.min(o, c) - 0.2 - (b < a ? turn : 0), c, vol);
      x.takerBuyVolume = vol * buy;
      out.push(x);
    }
  }
  return out;
}

test('pivôs: só confirmados, e iguais com ou sem candles futuros (sem olhar o futuro)', () => {
  const s = zigzag([100, 110, 104, 116, 108, 122, 112], 6);
  const full = findPivots(s, 3);
  assert.ok(full.every((p) => p.confirmedAt <= s.length - 1));
  for (const n of [20, 27, 33]) {
    const prefix = findPivots(s.slice(0, n), 3);
    assert.deepEqual(prefix, full.filter((p) => p.confirmedAt <= n - 1));
  }
});

test('rótulos HH/HL em tendência de alta e LH/LL em baixa', () => {
  const up = labelPivots(findPivots(zigzag([100, 110, 104, 116, 108, 122, 112], 6), 3));
  assert.deepEqual(up.filter((p) => p.type === 'H').map((p) => p.label), ['H', 'HH', 'HH']);
  assert.deepEqual(up.filter((p) => p.type === 'L').map((p) => p.label), ['L', 'HL']);
  const dn = labelPivots(findPivots(zigzag([130, 120, 126, 114, 120, 108, 114], 6), 3));
  assert.ok(dn.filter((p) => p.type === 'H').slice(1).every((p) => p.label === 'LH'));
});

test('estrutura: alta, rompimento a favor (BOS) e contra (CHoCH)', () => {
  const up = zigzag([100, 110, 104, 116, 108, 122, 114, 125], 6);
  const atr = atrSeries(up, 14);
  const st = marketStructure(up, findPivots(up, 3), atr);
  assert.equal(st.state, STATE.UP);
  assert.equal(st.breakEvent?.dir, 'alta');
  assert.equal(st.breakEvent?.kind, 'BOS');
  const rev = zigzag([100, 110, 104, 116, 108, 122, 114, 126, 90], 6);
  const st2 = marketStructure(rev, findPivots(rev, 3), atrSeries(rev, 14));
  assert.equal(st2.breakEvent?.dir, 'baixa');
  assert.equal(st2.breakEvent?.kind, 'CHoCH');
});

test('LTA liga fundos ascendentes sem fechamentos abaixo; rompe quando o preço fecha abaixo', () => {
  const s = zigzag([100, 110, 104, 116, 108, 122, 112, 120], 6);
  const atr = atrSeries(s, 14);
  const l = trendlines(s, findPivots(s, 3), atr, A);
  assert.ok(l.lta, 'deveria haver LTA');
  assert.ok(l.lta.through.price > l.lta.from.price);
  assert.equal(l.lta.broken, false);
  const crash = s.concat(zigzag([120, 90], 6).map((c, k) => ({ ...c, openTime: s.at(-1).openTime + (k + 1) * 900000, closeTime: s.at(-1).closeTime + (k + 1) * 900000 })));
  const l2 = trendlines(crash, findPivots(crash, 3), atrSeries(crash, 14), A);
  assert.equal(l2.lta.broken, true);
});

test('LTB liga topos descendentes', () => {
  const s = zigzag([130, 118, 126, 112, 120, 106, 114, 108], 6);
  const l = trendlines(s, findPivots(s, 3), atrSeries(s, 14), A);
  assert.ok(l.ltb);
  assert.ok(l.ltb.through.price < l.ltb.from.price);
});

test('canal lateral quando topos e fundos estão planos', () => {
  const s = zigzag([100, 110, 100, 110.3, 100.2, 110.1, 100.1, 105], 6);
  const atr = atrSeries(s, 14);
  const p = findPivots(s, 3);
  const ch = channel(s, p, atr, { lta: null, ltb: null }, { ...A, channelLateralAtr: 20 });
  assert.equal(ch?.type, 'lateral');
});

test('zonas: agrupa reações próximas, não passa da tolerância e separa suporte de resistência', () => {
  const s = zigzag([100, 120, 101, 119, 100.5, 120.5, 110], 6);
  const atr = atrSeries(s, 14);
  const z = zones(s, findPivots(s, 3), atr, A);
  assert.ok(z.supports.length >= 1 && z.resistances.length >= 1);
  assert.ok(z.supports[0].high < 110 && z.resistances[0].low > 110);
  const a = atr.at(-1);
  for (const zone of [...z.supports, ...z.resistances]) assert.ok(zone.high - zone.low <= (A.zoneTolAtr + 2 * A.zonePadAtr) * a + 1e-9);
  assert.ok(z.supports[0].touches >= 2);
});

test('EMA: mesma conta do TradingView e detecção de cruzamento', () => {
  assert.deepEqual(emaSeries([1, 2, 3, 4], 3).map((v) => (v == null ? null : +v.toFixed(4))), [null, null, 2, 3]);
  const closes = [...Array(260).fill(0).map((_, i) => 130 - i * 0.1), ...Array(15).fill(0).map((_, i) => 104 + (i + 1) * 3)];
  const cs = closes.map((c, i) => candle(i, c, c + 1, c - 1, c));
  const e = emaAnalysis(cs, atrSeries(cs, 14), A);
  assert.equal(e.cross?.type, 'alta');
  assert.equal(e.fast.priceAbove, true);
  assert.equal(e.fast.slope, 'subindo');
});

test('volume: agressão real (taker) é separada da cor do candle', () => {
  // candles VERMELHOS, mas 70% do volume foi compra a mercado → agressão compradora
  const cs = Array.from({ length: 30 }, (_, i) => ({ ...candle(i, 101, 102, 99, 100, 10), takerBuyVolume: 7 }));
  const v = volumeAnalysis(cs, [], null, A);
  assert.equal(v.pressure, 'compradora');
  const noTaker = cs.map((c) => ({ ...c, takerBuyVolume: null }));
  assert.equal(volumeAnalysis(noTaker, [], null, A).pressure, 'sem dados de agressão');
});

test('volume: rompimento com volume e divergência de topo', () => {
  const cs = Array.from({ length: 30 }, (_, i) => candle(i, 100, 101, 99, 100, i === 29 ? 30 : 10));
  const v = volumeAnalysis(cs, [], { index: 29 }, A);
  assert.equal(v.breakoutVolume.confirmed, true);
  const s = zigzag([100, 110, 104, 116, 110], 6);
  s.forEach((c, i) => (c.volume = i < 12 ? 20 : 8)); // 2º topo com menos volume
  const p = findPivots(s, 3);
  const v2 = volumeAnalysis(s, p, null, A);
  assert.ok(v2.divergences.some((d) => d.includes('Topo mais alto')));
});

test('ciclo: faixa estreita depois de queda = acumulação (hipótese)', () => {
  const fall = zigzag([200, 120], 60);
  const range = zigzag([120, 124, 120, 124, 120, 124, 120], 6).map((c, k) => ({ ...c, openTime: fall.at(-1).openTime + (k + 1) * 900000, closeTime: fall.at(-1).closeTime + (k + 1) * 900000 }));
  const s = fall.concat(range);
  const atr = atrSeries(s, 14);
  const p = findPivots(s, 3);
  const st = marketStructure(s, p, atr);
  const c = cyclePhase(s, atr, st, null, { ...A, cycleRangeBars: 30 });
  assert.equal(c.phase, 'Acumulação');
  assert.equal(c.hypothesis, true);
});

test('topo duplo com linha de pescoço', () => {
  const s = zigzag([100, 120, 110, 120.2, 105], 6);
  const pats = chartPatterns(s, findPivots(s, 3), atrSeries(s, 14), A);
  const td = pats.find((x) => x.name === 'Topo duplo');
  assert.ok(td);
  assert.equal(td.confirmed, true);
});

test('agregador soma o volume de agressão', () => {
  const ag = new Aggregator(60);
  let out = [];
  for (let i = 0; i < 4; i++) out = ag.push({ ...candle(i, 1, 2, 0, 1, 10), takerBuyVolume: 4 });
  assert.equal(out[0].takerBuyVolume, 16);
  assert.equal(out[0].volume, 40);
});

test('análise completa de ponta a ponta e síntese multi-período', () => {
  const s = zigzag([100, 110, 104, 116, 108, 122, 112, 126, 118, 130, 121, 128], 25, { buy: 0.6 });
  const tfs = A.timeframes.map((tf) => analyzeTimeframe(s, tf, cfg));
  for (const r of tfs) {
    assert.ok(r.structure.label);
    assert.ok(Array.isArray(r.ema.notes) && r.volume.notes.length);
  }
  const syn = synthesize(tfs);
  assert.ok(syn.predominant);
  assert.ok(syn.scenarios.length >= 2);
});
