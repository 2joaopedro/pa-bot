import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candle, fromCloses } from './helpers.js';
import { isHammer, isBullishEngulfing, isBullishHarami, detectPattern } from '../src/patterns.js';
import { StructureTracker, STATE } from '../src/structure.js';
import { Aggregator } from '../src/candles.js';
import { ATR } from '../src/indicators.js';

const P = { hammerWick: 2, hammerClose: 0.6, haramiMax: 0.5 };

test('martelo: pavio inferior longo e fechamento em cima', () => {
  assert.equal(isHammer(candle(0, 100, 101, 90, 100.5), P), true);
  assert.equal(isHammer(candle(0, 100, 110, 99, 101), P), false); // pavio de cima
  assert.equal(isHammer(candle(0, 100, 100, 100, 100), P), false); // range zero
});

test('engolfo de alta: verde cobre o corpo vermelho anterior', () => {
  const prev = candle(0, 105, 106, 99, 100);
  assert.equal(isBullishEngulfing(candle(1, 99, 107, 98, 106), prev), true);
  assert.equal(isBullishEngulfing(candle(1, 101, 104, 100, 103), prev), false);
  assert.equal(isBullishEngulfing(candle(1, 99, 107, 98, 106), null), false);
});

test('harami de alta: verde pequeno dentro do corpo vermelho', () => {
  const prev = candle(0, 110, 111, 99, 100);
  assert.equal(isBullishHarami(candle(1, 102, 105, 101, 104), prev, P), true);
  assert.equal(isBullishHarami(candle(1, 101, 112, 100, 109), prev, P), false); // corpo grande demais
  assert.equal(detectPattern(candle(1, 102, 105, 101, 104), prev, P), 'Harami de alta');
});

test('estrutura: topos e fundos ascendentes = alta', () => {
  const t = new StructureTracker(1);
  // zigue-zague subindo: fundos 100, 102 / topos 110, 112
  const lows = [105, 100, 105, 108, 110, 108, 105, 102, 105, 108, 112, 108];
  lows.forEach((v, i) => t.push(candle(i, v, v + 1, v - 1, v)));
  assert.equal(t.lastL > t.prevL && t.lastH > t.prevH, true);
  assert.equal(t.state(110), STATE.UP);
  assert.equal(t.state(90), STATE.REVERSAL); // fechou abaixo do último fundo
});

test('estrutura: topos e fundos descendentes = baixa; mistos = lateral; poucos pivôs = indefinido', () => {
  const t = new StructureTracker(1);
  const seq = [108, 112, 108, 104, 100, 104, 108, 110, 106, 102, 98, 102];
  seq.forEach((v, i) => t.push(candle(i, v, v + 1, v - 1, v)));
  assert.equal(t.state(100), STATE.DOWN);
  const r = new StructureTracker(1);
  [100, 110, 100, 95, 100, 110, 100, 105, 100].forEach((v, i) => r.push(candle(i, v, v + 1, v - 1, v)));
  assert.equal(r.state(100), STATE.RANGE);
  assert.equal(new StructureTracker(3).state(100), STATE.UNDEFINED);
});

test('pivô só é reconhecido depois de confirmado (sem olhar o futuro)', () => {
  const t = new StructureTracker(2);
  const s = [100, 101, 110, 103, 102].map((h, i) => candle(i, h - 2, h, h - 4, h - 1));
  s.slice(0, 4).forEach((c) => t.push(c));
  assert.equal(t.lastH, null); // ainda falta 1 candle à direita
  t.push(s[4]);
  assert.equal(t.lastH, 110);
});

test('agregador: candle de 1h só sai quando os 4 de 15m fecharem', () => {
  const a = new Aggregator(60);
  const s = fromCloses([100, 101, 102, 103, 104]);
  assert.deepEqual(a.push(s[0]), []);
  assert.deepEqual(a.push(s[1]), []);
  assert.deepEqual(a.push(s[2]), []);
  const [h] = a.push(s[3]);
  assert.equal(h.open, 100);
  assert.equal(h.close, 103);
  assert.equal(h.high, 108);
  assert.equal(h.low, 95);
  assert.deepEqual(a.push(s[4]), []);
});

test('ATR de Wilder', () => {
  const atr = new ATR(3);
  const s = [candle(0, 10, 12, 8, 11), candle(1, 11, 13, 10, 12), candle(2, 12, 15, 11, 14), candle(3, 14, 14, 9, 10)];
  atr.push(s[0]);
  atr.push(s[1]);
  assert.equal(atr.push(s[2]), (4 + 3 + 4) / 3);
  assert.equal(atr.push(s[3]), ((11 / 3) * 2 + 5) / 3);
});
