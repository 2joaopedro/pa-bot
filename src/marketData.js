// Dados públicos de mercado da Binance (sem chave). Funciona no Node e no navegador.
import { parseKline, MINUTE } from './candles.js';

const ENV_URL = typeof process !== 'undefined' && process.env ? process.env.BINANCE_PUBLIC_URL : undefined;
// data-api.binance.vision = espelho oficial só de dados de mercado; funciona também em servidores dos EUA
// (a api.binance.com bloqueia IPs americanos, como os do GitHub Actions) e libera CORS para navegadores.
export const PUBLIC_URL = ENV_URL || 'https://data-api.binance.vision';

export const INTERVALS = { 15: '15m', 60: '1h', 240: '4h', 1440: '1d', 10080: '1w' };

async function getJson(url, fetchImpl = fetch, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetchImpl(url);
      const body = await res.json();
      if (!res.ok) throw new Error(`Binance ${res.status}: ${body.msg || JSON.stringify(body)}`);
      return body;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  throw lastErr;
}

/** Busca candles FECHADOS, paginando de 1000 em 1000. */
export async function fetchKlines({ symbol, intervalMinutes, startTime, endTime, fetchImpl = fetch, now = Date.now() }) {
  const interval = INTERVALS[intervalMinutes] || `${intervalMinutes}m`;
  const out = [];
  let from = startTime;
  const end = endTime ?? now;
  while (from < end) {
    const url = `${PUBLIC_URL}/api/v3/klines?symbol=${symbol}&interval=${interval}&startTime=${from}&endTime=${end}&limit=1000`;
    const rows = await getJson(url, fetchImpl);
    if (!rows.length) break;
    for (const r of rows) out.push(parseKline(r));
    const next = rows[rows.length - 1][6] + 1;
    if (next <= from) break;
    from = next;
    if (rows.length < 1000) break;
  }
  return out.filter((c) => c.closeTime < now); // descarta o candle ainda em formação
}

export async function fetchRecent({ symbol, intervalMinutes, bars, fetchImpl = fetch, now = Date.now() }) {
  return fetchKlines({ symbol, intervalMinutes, startTime: now - bars * intervalMinutes * MINUTE, fetchImpl, now });
}

/** Lê os filtros reais do par (passo de quantidade, valor mínimo, tick de preço). */
export async function fetchExchangeFilters(symbol, fetchImpl = fetch) {
  const info = await getJson(`${PUBLIC_URL}/api/v3/exchangeInfo?symbol=${symbol}`, fetchImpl);
  const f = Object.fromEntries(info.symbols[0].filters.map((x) => [x.filterType, x]));
  return {
    lotStep: +f.LOT_SIZE.stepSize,
    minQty: +f.LOT_SIZE.minQty,
    minNotional: +(f.NOTIONAL?.minNotional ?? f.MIN_NOTIONAL?.minNotional ?? 5),
    tickSize: +f.PRICE_FILTER.tickSize,
  };
}
