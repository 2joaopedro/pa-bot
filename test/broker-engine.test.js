import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candle, cfg, fromCloses } from './helpers.js';
import { PaperBroker } from '../src/paperBroker.js';
import { Engine } from '../src/engine.js';
import { evaluate } from '../src/strategy.js';
import { STATE } from '../src/structure.js';
import { runBacktest } from '../src/backtest.js';

const newBroker = () => new PaperBroker({ cash: 1000, feePct: 0.1, slipPct: 0.02 });

test('entrada executa na abertura do candle SEGUINTE, com slippage e taxa', async () => {
  const b = newBroker();
  await b.submitEntry({ qty: 0.01, stop: 95, tp: 120, riskFin: 1, signalTime: 0 });
  assert.equal(b.position, null);
  await b.processCandle(candle(1, 100, 101, 99, 100));
  assert.ok(Math.abs(b.position.entry - 100.02) < 1e-9);
  assert.ok(Math.abs(b.cash - (1000 - 0.01 * 100.02 * 1.001)) < 1e-9);
});

test('stop e alvo no mesmo candle: assume o STOP (conservador)', async () => {
  const b = newBroker();
  await b.submitEntry({ qty: 1, stop: 95, tp: 110, riskFin: 5, signalTime: 0 });
  await b.processCandle(candle(1, 100, 101, 99, 100));
  const [e] = await b.processCandle(candle(2, 100, 115, 90, 105));
  assert.equal(e.trade.reason, 'stop');
  assert.ok(e.trade.pnl < 0);
});

test('alvo atingido: lucro descontando taxas', async () => {
  const b = newBroker();
  await b.submitEntry({ qty: 1, stop: 95, tp: 110, riskFin: 5, signalTime: 0 });
  await b.processCandle(candle(1, 100, 101, 99, 100));
  const [e] = await b.processCandle(candle(2, 101, 111, 100, 109));
  assert.equal(e.trade.reason, 'alvo');
  assert.ok(e.trade.pnl > 9.5 && e.trade.pnl < 10);
});

test('abertura abaixo do stop (gap): sai na abertura, não no stop', async () => {
  const b = newBroker();
  await b.submitEntry({ qty: 1, stop: 95, tp: 110, riskFin: 5, signalTime: 0 });
  await b.processCandle(candle(1, 100, 101, 99, 100));
  const [e] = await b.processCandle(candle(2, 90, 92, 88, 91));
  assert.equal(e.trade.reason, 'stop (gap)');
  assert.ok(e.trade.exit < 90);
});

test('proibido entrar sem stop, ou com posição já aberta (sem martingale/aumento)', async () => {
  const b = newBroker();
  await assert.rejects(() => b.submitEntry({ qty: 1, stop: 0, tp: 110 }));
  await b.submitEntry({ qty: 1, stop: 95, tp: 110, signalTime: 0 });
  await assert.rejects(() => b.submitEntry({ qty: 1, stop: 95, tp: 110, signalTime: 1 }));
});

test('estratégia: o motivo é a PRIMEIRA condição que falha, na ordem documentada', () => {
  const c = cfg();
  const window = fromCloses([100, 101, 102, 101, 100, 99, 100, 101, 102, 103, 102, 101, 100, 101, 102, 103, 104, 105, 104, 103, 104, 105]);
  const base = {
    window,
    atr: 5,
    st15: STATE.UP,
    levels: { lastH: 120, prevH: 110, lastL: 95, prevL: 90 },
    ctx: [STATE.UP, STATE.RANGE],
    equity: 1000,
    riskChecks: { dayLossOk: true, streakOk: true, tradesOk: true },
    flags: {},
  };
  assert.equal(evaluate(base, c).reason, 'Contexto dos tempos maiores não está em alta');
  assert.equal(evaluate({ ...base, flags: { kill: true } }, c).reason, 'Parada de emergência ativada');
  assert.equal(evaluate({ ...base, flags: { stale: true } }, c).reason, 'Dados desatualizados — aguardando conexão');
  assert.equal(evaluate({ ...base, riskChecks: { dayLossOk: true, streakOk: false, tradesOk: true } }, c).reason, 'Perdas seguidas no dia — pausado até amanhã');
  assert.equal(evaluate({ ...base, ctx: [STATE.UP, STATE.UP], st15: STATE.DOWN }, c).reason, '15m sem topos e fundos ascendentes');
});

test('sem olhar o futuro: as decisões até o candle N são iguais com ou sem os candles seguintes', async () => {
  // série sintética com tendência + ruído determinístico
  const closes = [];
  let p = 60000;
  for (let i = 0; i < 3000; i++) {
    p += Math.sin(i / 7) * 60 + Math.sin(i / 53) * 90 + Math.cos(i / 3) * 25 + 4;
    closes.push(Math.round(p * 100) / 100);
  }
  const series = fromCloses(closes, 20);
  const c = cfg({ risk: { minNetRR: 0.3 }, structure: { minRoomR: 0 } });
  c.backtest = { ...c.backtest, warmupBars: 300 };
  const run = async (bars) => {
    const e = new Engine(c, newBroker());
    const out = [];
    for (let i = 0; i < bars.length; i++) {
      const r = await e.onCandle(bars[i], { trading: i >= 300 });
      if (r) out.push(r.decision + '|' + r.reason);
    }
    return out;
  };
  const prefix = await run(series.slice(0, 2000));
  const full = await run(series);
  assert.deepEqual(full.slice(0, prefix.length), prefix);
});

test('backtest roda de ponta a ponta e as contas fecham', async () => {
  const closes = [];
  let p = 60000;
  for (let i = 0; i < 4000; i++) {
    p += Math.sin(i / 9) * 70 + Math.sin(i / 61) * 120 + Math.cos(i / 4) * 30 + 3;
    closes.push(Math.round(p * 100) / 100);
  }
  const c = cfg({ initialCapital: 1000, risk: { minNetRR: 0.3 }, structure: { minRoomR: 0 } });
  c.backtest = { ...c.backtest, warmupBars: 500 };
  const r = await runBacktest(fromCloses(closes, 25), c);
  const sum = r.trades.reduce((a, t) => a + t.pnl, 0);
  assert.ok(Math.abs(r.finalEquity - (1000 + sum)) < 1e-6, 'patrimônio final = capital + soma dos resultados');
  assert.equal(r.metrics.trades, r.trades.length);
  for (const t of r.trades) assert.ok(t.stop < t.entry && t.tp > t.entry, 'toda operação tem stop e alvo');
  // limites diários respeitados
  const perDay = {};
  for (const t of r.trades) {
    const d = Math.floor(t.entryTime / 86_400_000);
    perDay[d] = (perDay[d] || 0) + 1;
  }
  assert.ok(Object.values(perDay).every((n) => n <= 3), 'no máximo 3 entradas por dia');
});
