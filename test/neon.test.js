import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { STATE } from '../src/structure.js';
import { nySession, zonedToUtc, localDate } from '../src/neon/time.js';
import { OrbDay, ALERT, netRR, bullishRejection, bearishRejection } from '../src/neon/orb.js';
import { sizePlan, limitsStatus } from '../src/neon/shield.js';
import { Journal } from '../src/neon/journal.js';
import { Deduper, formatAlert, sendTelegram } from '../src/neon/notify.js';
import { SymbolFeed } from '../src/neon/monitor.js';
import { explain } from '../src/neon/mentor.js';

const cfg = loadConfig();
const N = cfg.neon;
const M15 = 15 * 60_000;

// ── Fuso e calendário ───────────────────────────────────────────────
test('abertura de NY respeita o horário de verão automaticamente', () => {
  assert.equal(nySession('2026-07-15', N.orb).open, Date.UTC(2026, 6, 15, 13, 30)); // EDT (UTC-4)
  assert.equal(nySession('2026-01-15', N.orb).open, Date.UTC(2026, 0, 15, 14, 30)); // EST (UTC-5)
  assert.equal(nySession('2026-03-09', N.orb).open, Date.UTC(2026, 2, 9, 13, 30)); // dia seguinte à mudança (8/mar)
  assert.equal(nySession('2026-11-02', N.orb).open, Date.UTC(2026, 10, 2, 14, 30)); // dia seguinte ao fim (1/nov)
});

test('faixa de abertura e validade de 3h', () => {
  const s = nySession('2026-07-15', N.orb);
  assert.equal(s.rangeEnd - s.open, 15 * 60_000);
  assert.equal(s.validUntil - s.rangeEnd, 180 * 60_000);
  assert.equal(new Date(s.open).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }), '10:30');
});

test('fins de semana e feriados da NYSE não têm pregão', () => {
  assert.equal(nySession('2026-07-18', N.orb, N.nyseHolidays).tradingDay, false); // sábado
  assert.equal(nySession('2026-12-25', N.orb, N.nyseHolidays).tradingDay, false); // Natal
  assert.equal(nySession('2026-07-03', N.orb, N.nyseHolidays).tradingDay, false); // 4 de julho observado
  assert.equal(nySession('2026-07-15', N.orb, N.nyseHolidays).tradingDay, true);
  assert.equal(localDate(zonedToUtc(2026, 7, 15, 23, 59, 'America/New_York'), 'America/New_York'), '2026-07-15');
});

// ── Estratégia de NY ─────────────────────────────────────────────────
const S = nySession('2026-07-15', N.orb);
const mk = (i, o, h, l, c) => ({ openTime: S.open + i * M15, closeTime: S.open + (i + 1) * M15 - 1, open: o, high: h, low: l, close: c, volume: 1 });
function run(candles, { pd = { high: 1060, low: 950 }, htf = {}, atr = 10 } = {}) {
  const day = new OrbDay({ symbol: 'BTCUSDT', session: S, pd, orb: N.orb, shield: N.shield });
  const ev = [];
  candles.forEach((c, i) => ev.push(...day.step(c, { atr, prev: candles[i - 1], htf })));
  return { day, ev, types: ev.map((e) => e.type) };
}
const faixa = mk(0, 1000, 1010, 990, 1005);
const rompe = mk(1, 1006, 1016, 1005, 1015);
const martelo = mk(2, 1016, 1019, 1011, 1018);

test('rompimento → reteste → rejeição gera POSSÍVEL COMPRA com alvo na máxima do dia anterior', () => {
  const { ev, types, day } = run([faixa, rompe, martelo]);
  assert.deepEqual(types, [ALERT.MONITORANDO, ALERT.ROMPIMENTO, ALERT.RETESTE, ALERT.COMPRA]);
  const buy = ev.at(-1);
  assert.equal(buy.pattern, 'Martelo');
  assert.equal(buy.plan.entry, 1018);
  assert.equal(buy.plan.stop, 1010); // mínima do reteste − 0,1 ATR
  assert.equal(buy.plan.target, 1060);
  assert.ok(buy.plan.rr >= N.orb.minNetRR);
  assert.equal(day.state, 'SINAL_COMPRA');
});

test('alvo e stop são acompanhados depois do sinal (stop primeiro se os dois couberem no candle)', () => {
  assert.equal(run([faixa, rompe, martelo, mk(3, 1020, 1061, 1015, 1050)]).types.at(-1), ALERT.ALVO);
  assert.equal(run([faixa, rompe, martelo, mk(3, 1020, 1070, 1005, 1050)]).types.at(-1), ALERT.STOP);
});

test('falso rompimento cancela o sinal pendente', () => {
  const { types, day } = run([faixa, rompe, mk(2, 1014, 1015, 998, 1000)]);
  assert.equal(types.at(-1), ALERT.INVALIDADO);
  assert.equal(day.state, 'FAIXA_MARCADA');
});

test('bloqueia quando a máxima do dia anterior está abaixo da entrada', () => {
  const { ev } = run([faixa, rompe, martelo], { pd: { high: 1015, low: 950 } });
  assert.equal(ev.at(-1).type, ALERT.RISCO);
  assert.match(ev.at(-1).text, /abaixo da entrada/);
});

test('bloqueia quando o R:R após custos é insuficiente', () => {
  const { ev } = run([faixa, rompe, martelo], { pd: { high: 1030, low: 950 } });
  assert.equal(ev.at(-1).type, ALERT.RISCO);
  assert.match(ev.at(-1).text, /R:R/);
});

test('bloqueia compra com diário e 4h em tendência de baixa', () => {
  const { ev } = run([faixa, rompe, martelo], { htf: { daily: STATE.DOWN, h4: STATE.DOWN } });
  assert.equal(ev.at(-1).type, ALERT.RISCO);
  assert.match(ev.at(-1).text, /contexto contrário/);
});

test('espelho de baixa gera só PRESSÃO VENDEDORA (sem venda a descoberto)', () => {
  const { types, ev } = run([faixa, mk(1, 994, 995, 984, 985), mk(2, 989, 994, 982, 983)]);
  assert.deepEqual(types, [ALERT.MONITORANDO, ALERT.ROMPIMENTO, ALERT.RETESTE, ALERT.PRESSAO]);
  assert.match(ev.at(-1).text, /não abrir venda a descoberto/);
});

test('sem setup até o fim da janela → AGUARDAR', () => {
  const later = mk(13, 1001, 1004, 998, 1002); // fecha depois de 3h15 da abertura
  assert.equal(run([faixa, later]).types.at(-1), ALERT.AGUARDAR);
});

test('padrões de rejeição', () => {
  const p = N.orb;
  assert.equal(bullishRejection({ open: 1016, high: 1019, low: 1011, close: 1018 }, null, 1010, p), 'Martelo');
  assert.equal(bullishRejection({ open: 1000, high: 1020, low: 999, close: 1018 }, { open: 1012, close: 1001 }, 1010, p), 'Engolfo de alta');
  assert.equal(bullishRejection({ open: 1018, high: 1019, low: 1011, close: 1012 }, null, 1010, p), null); // vermelho
  assert.equal(bearishRejection({ open: 989, high: 994, low: 982, close: 983 }, null, 990, p), 'Pavio de rejeição superior');
});

test('R:R líquido desconta taxas, spread e slippage', () => {
  const gross = (1060 - 1018) / (1018 - 1010);
  const net = netRR(1018, 1010, 1060, N.shield);
  assert.ok(net < gross);
  assert.ok(net > 2);
});

// ── Shield ───────────────────────────────────────────────────────────
const ex = { lotStep: 0.00001, minQty: 0.00001, minNotional: 5 };

test('tamanho de posição arrisca no máximo 0,5% do capital, com custos', () => {
  const s = sizePlan({ capital: 1000, entry: 100000, stop: 99000, target: 103000, shield: N.shield, exchange: ex });
  assert.equal(s.viable, true);
  assert.ok(s.riskMoney <= 5 + 1e-9);
  assert.ok(s.notional <= 1000);
});

test('capital pequeno: operação inviável pelo mínimo da corretora', () => {
  const s = sizePlan({ capital: 10, entry: 100000, stop: 99000, target: 103000, shield: N.shield, exchange: ex });
  assert.equal(s.viable, false);
  assert.match(s.reason, /mínimo/);
});

test('limites diário, semanal, de entradas e de perdas seguidas', () => {
  const now = Date.UTC(2026, 6, 15, 18);
  const t = (h, pnl) => ({ openTime: Date.UTC(2026, 6, 15, h), closeTime: Date.UTC(2026, 6, 15, h, 30), pnl, status: 'fechada' });
  let l = limitsStatus({ trades: [t(13, -5), t(14, -5)], capital: 1000, shield: N.shield, now });
  assert.equal(l.allOk, false);
  assert.equal(l.checks.find((c) => /seguidas/.test(c.label)).ok, false);
  l = limitsStatus({ trades: [t(13, -16)], capital: 1000, shield: N.shield, now });
  assert.equal(l.checks.find((c) => /dia/.test(c.label)).ok, false);
  const monday = { openTime: Date.UTC(2026, 6, 13, 13), closeTime: Date.UTC(2026, 6, 13, 14), pnl: -31, status: 'fechada' };
  l = limitsStatus({ trades: [monday], capital: 1000, shield: N.shield, now });
  assert.equal(l.checks.find((c) => /semana/.test(c.label)).ok, false);
  assert.equal(l.checks.find((c) => /dia/.test(c.label)).ok, true);
  l = limitsStatus({ trades: [t(13, 1), t(14, 1), t(15, 1)], capital: 1000, shield: N.shield, now });
  assert.equal(l.checks.find((c) => /entradas/.test(c.label)).ok, false);
});

// ── Diário: posição real só com confirmação manual ────────────────────
test('alerta não vira operação; posição real só depois do registro manual', () => {
  const j = new Journal(mkdtempSync(join(tmpdir(), 'neon-')));
  j.logAlert({ type: ALERT.COMPRA, symbol: 'BTCUSDT' });
  assert.equal(j.account().trades.length, 0);
  assert.throws(() => j.openTrade({ symbol: 'BTCUSDT', price: 100, qty: 1, stop: 101 }), /stop/);
  j.setCapital(1000, 'USDT');
  j.openTrade({ symbol: 'BTCUSDT', price: 100, qty: 1, stop: 95 });
  assert.throws(() => j.openTrade({ symbol: 'BTCUSDT', price: 100, qty: 1, stop: 95 }), /máx. 1/);
  const t = j.closeTrade({ price: 110, fees: 0.2 });
  assert.equal(t.pnl, 9.8);
  assert.equal(j.account().capital, 1009.8);
});

// ── Alertas ──────────────────────────────────────────────────────────
test('deduplicação: o mesmo evento não é enviado duas vezes', () => {
  const d = new Deduper();
  const e = { symbol: 'BTCUSDT', candleOpen: 1, type: ALERT.ROMPIMENTO, dir: 'alta' };
  assert.equal(d.isNew(e), true);
  assert.equal(d.isNew({ ...e }), false);
  assert.equal(d.isNew({ ...e, type: ALERT.RETESTE }), true);
  assert.equal(new Deduper(d.toJSON()).isNew(e), false); // sobrevive a reinício
});

test('notificação tem os campos obrigatórios e termina dizendo que a decisão é manual', () => {
  const { ev } = run([faixa, rompe, martelo]);
  const msg = formatAlert(ev.at(-1), { sizing: sizePlan({ capital: 1000, entry: 1018, stop: 1010, target: 1060, shield: N.shield, exchange: ex }) });
  for (const s of ['POSSÍVEL COMPRA', 'BTC/USDT', 'Brasília', 'Nova York', 'Binance Spot', 'Entrada possível', 'Stop Loss', 'Take Profit', 'R:R após custos', 'Invalidação', 'Validade', 'Neon Mentor']) assert.ok(msg.includes(s), s);
  assert.match(msg.split('\n').at(-1), /decisão e a execução são exclusivamente manuais/);
  assert.doesNotMatch(msg, /probabilidade de \d+%/i);
  for (const e of ev) assert.ok(explain(e), `mentor explica ${e.type}`);
});

test('Telegram desligado sem token (nenhuma chamada de rede)', async () => {
  let called = false;
  const r = await sendTelegram('x', { token: '', chatId: '', fetchImpl: () => { called = true; } });
  assert.equal(r.sent, false);
  assert.equal(called, false);
});

// ── Monitor: duplicados e buracos ─────────────────────────────────────
test('feed ignora candles repetidos e detecta buracos', () => {
  const f = new SymbolFeed('BTCUSDT', cfg);
  const c = (i) => ({ openTime: i * M15, closeTime: (i + 1) * M15 - 1, open: 1, high: 1, low: 1, close: 1 });
  assert.equal(f.add(c(0)).added, true);
  assert.equal(f.add(c(0)).added, false);
  const r = f.add(c(3));
  assert.deepEqual(r.gap, { from: M15, to: 3 * M15 - 1 });
  assert.equal(f.missingCount(), 2);
  f.insertMany([c(1), c(2)]);
  assert.equal(f.missingCount(), 0);
});
