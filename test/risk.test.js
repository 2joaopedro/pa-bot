import { test } from 'node:test';
import assert from 'node:assert/strict';
import { floorStep, sizePosition, RiskManager } from '../src/risk.js';
import { defaultConfig } from '../src/config.js';

const cfg = defaultConfig();

test('quantidade arredonda para BAIXO no passo da corretora', () => {
  assert.equal(floorStep(0.000239999, 0.00001), 0.00023);
  assert.equal(floorStep(0.00003, 0.00001), 0.00003);
  assert.equal(floorStep(-1, 0.00001), 0);
});

test('risco nunca passa de 0,5% do capital, já contando custos', () => {
  const s = sizePosition({ equity: 1000, entry: 60000, stop: 59000, tp: 62000, risk: cfg.risk, exchange: cfg.exchange });
  assert.ok(s.riskFin <= 5 + 1e-9, `risco ${s.riskFin}`);
  assert.ok(s.riskFin > 4.5);
  assert.ok(s.netRR < 2 && s.netRR > 1.5); // custos reduzem o R:R de 2
});

test('sem alavancagem: nunca compra mais do que o saldo', () => {
  const s = sizePosition({ equity: 17, entry: 60000, stop: 59990, tp: 60020, risk: cfg.risk, exchange: cfg.exchange });
  assert.ok(s.notional <= 17 * 0.98 + 1e-9, `nocional ${s.notional}`);
});

test('com US$ 17 e stop de 1%: quantidade e custos reais', () => {
  const s = sizePosition({ equity: 17, entry: 60000, stop: 59400, tp: 61200, risk: cfg.risk, exchange: cfg.exchange });
  assert.equal(s.qty, 0.00011);
  assert.ok(s.notional >= cfg.exchange.minNotional);
  assert.ok(s.riskFin <= 0.085);
});

test('stop inválido (acima da entrada) → quantidade zero', () => {
  const s = sizePosition({ equity: 17, entry: 60000, stop: 60100, tp: 59800, risk: cfg.risk, exchange: cfg.exchange });
  assert.equal(s.qty, 0);
});

test('limites diários: 3 entradas, 2 perdas seguidas, perda diária, e zera no dia seguinte', () => {
  const r = new RiskManager(cfg.risk);
  r.newDay(100);
  assert.equal(r.checks(100).tradesOk, true);
  r.recordEntry();
  r.recordEntry();
  r.recordEntry();
  assert.equal(r.checks(100).tradesOk, false);
  r.recordClose(-1);
  assert.equal(r.checks(100).streakOk, true);
  r.recordClose(-1);
  assert.equal(r.checks(100).streakOk, false);
  r.newDay(100);
  assert.deepEqual([r.tradesDay, r.lossStreak], [0, 0]);
  assert.equal(r.checks(98.6).dayLossOk, true);
  assert.equal(r.checks(98.5).dayLossOk, false);
});

test('ganho zera a sequência de perdas', () => {
  const r = new RiskManager(cfg.risk);
  r.newDay(100);
  r.recordClose(-1);
  r.recordClose(2);
  assert.equal(r.lossStreak, 0);
});
