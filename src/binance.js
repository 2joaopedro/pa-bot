import { createHmac } from 'node:crypto';
import { parseKline, MINUTE } from './candles.js';

// data-api.binance.vision = espelho oficial só de dados de mercado; funciona também em servidores dos EUA
// (a api.binance.com bloqueia IPs americanos, como os do GitHub Actions).
export const PUBLIC_URL = process.env.BINANCE_PUBLIC_URL || 'https://data-api.binance.vision';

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

/** Busca candles FECHADOS (API pública, sem chave). Pagina de 1000 em 1000. */
export async function fetchKlines({ symbol, intervalMinutes, startTime, endTime, fetchImpl = fetch, now = Date.now() }) {
  const interval = `${intervalMinutes}m`;
  const out = [];
  let from = startTime;
  const end = endTime ?? now;
  while (from < end) {
    const url = `${PUBLIC_URL}/api/v3/klines?symbol=${symbol}&interval=${interval}&startTime=${from}&endTime=${end}&limit=1000`;
    const rows = await getJson(url, fetchImpl);
    if (!rows.length) break;
    for (const r of rows) out.push(parseKline(r));
    const next = rows[rows.length - 1][0] + intervalMinutes * MINUTE;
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

/** Assinatura HMAC-SHA256 exigida pela Binance nas rotas privadas. */
export function sign(queryString, secret) {
  return createHmac('sha256', secret).update(queryString).digest('hex');
}

/** Cliente das rotas privadas. A chave NUNCA fica no código: vem das variáveis de ambiente. */
export class BinanceClient {
  constructor({ apiKey, apiSecret, baseUrl, fetchImpl = fetch, now = () => Date.now() }) {
    if (!apiKey || !apiSecret) throw new Error('Faltam BINANCE_API_KEY e BINANCE_API_SECRET no ambiente');
    this.apiKey = apiKey;
    this.apiSecret = apiSecret;
    this.baseUrl = baseUrl;
    this.fetch = fetchImpl;
    this.now = now;
  }

  async signed(method, path, params = {}) {
    const qs = new URLSearchParams({ ...params, recvWindow: '5000', timestamp: String(this.now()) }).toString();
    const url = `${this.baseUrl}${path}?${qs}&signature=${sign(qs, this.apiSecret)}`;
    const res = await this.fetch(url, { method, headers: { 'X-MBX-APIKEY': this.apiKey } });
    const body = await res.json();
    if (!res.ok) {
      const err = new Error(`Binance ${res.status} (${body.code}): ${body.msg}`);
      err.code = body.code;
      throw err;
    }
    return body;
  }
}
