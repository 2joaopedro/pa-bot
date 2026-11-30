// Rotas PRIVADAS da Binance (só Node). Os dados públicos ficam em marketData.js.
import { createHmac } from 'node:crypto';

export { PUBLIC_URL, fetchKlines, fetchRecent, fetchExchangeFilters } from './marketData.js';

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
