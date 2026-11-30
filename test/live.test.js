import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sign, BinanceClient } from '../src/binance.js';
import { LiveBroker } from '../src/liveBroker.js';
import { defaultConfig } from '../src/config.js';

test('assinatura HMAC confere com o exemplo oficial da Binance', () => {
  const qs = 'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559';
  const secret = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';
  assert.equal(sign(qs, secret), 'c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71');
});

test('cliente recusa rodar sem chave', () => {
  assert.throws(() => new BinanceClient({ baseUrl: 'x' }));
});

/** Binance falsa: registra as chamadas e responde como a API. */
function fakeExchange({ btc = 0, usdt = 17, ocoFails = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const params = Object.fromEntries(u.searchParams);
    calls.push({ method: init.method, path: u.pathname, params });
    const ok = (body) => ({ ok: true, json: async () => body });
    if (u.pathname === '/api/v3/account') return ok({ balances: [{ asset: 'BTC', free: String(btc), locked: '0' }, { asset: 'USDT', free: String(usdt), locked: '0' }] });
    if (u.pathname === '/api/v3/order' && params.side === 'BUY')
      return ok({ executedQty: params.quantity, cummulativeQuoteQty: String(+params.quantity * 60000), fills: [{ commission: '0.00000011', commissionAsset: 'BTC' }] });
    if (u.pathname === '/api/v3/orderList/oco') return ocoFails ? { ok: false, json: async () => ({ code: -1013, msg: 'Filter failure' }) } : ok({ orderListId: 1 });
    if (u.pathname === '/api/v3/order' && params.side === 'SELL') return ok({ executedQty: params.quantity, cummulativeQuoteQty: String(+params.quantity * 59000) });
    return ok({});
  };
  const client = new BinanceClient({ apiKey: 'k', apiSecret: 's', baseUrl: 'https://testnet.binance.vision', fetchImpl, now: () => 1 });
  return { calls, client };
}

const cfg = defaultConfig();
const order = { qty: 0.00011, stop: 59400, tp: 61200, invalidation: 59500, riskFin: 0.08, signalTime: 123 };

test('entrada real: compra a mercado com id único e logo coloca OCO (stop + alvo)', async () => {
  const { calls, client } = fakeExchange();
  const b = new LiveBroker({ client, symbol: 'BTCUSDT', exchange: cfg.exchange, safety: cfg.safety });
  await b.submitEntry(order);
  const buy = calls.find((c) => c.path === '/api/v3/order');
  assert.equal(buy.params.newClientOrderId, 'pa-e-123');
  assert.equal(buy.params.type, 'MARKET');
  const oco = calls.find((c) => c.path === '/api/v3/orderList/oco');
  assert.equal(oco.params.belowStopPrice, '59400');
  assert.equal(oco.params.abovePrice, '61200');
  assert.equal(oco.params.quantity, '0.0001'); // 0.00011 - taxa em BTC, arredondado para baixo
  assert.ok(b.position);
});

test('se o OCO falhar, vende na hora e para o bot (nunca fica sem stop)', async () => {
  const { calls, client } = fakeExchange({ ocoFails: true });
  const b = new LiveBroker({ client, symbol: 'BTCUSDT', exchange: cfg.exchange, safety: cfg.safety });
  await assert.rejects(() => b.submitEntry(order));
  assert.ok(calls.some((c) => c.path === '/api/v3/order' && c.params.side === 'SELL'));
  assert.ok(b.halted);
});

test('divergência de saldo: BTC desconhecido na conta bloqueia a entrada', async () => {
  const { calls, client } = fakeExchange({ btc: 0.001 });
  const b = new LiveBroker({ client, symbol: 'BTCUSDT', exchange: cfg.exchange, safety: cfg.safety });
  await assert.rejects(() => b.submitEntry(order), /Divergência/);
  assert.equal(calls.filter((c) => c.path === '/api/v3/order').length, 0);
});
