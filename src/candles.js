export const MINUTE = 60_000;
export const DAY = 86_400_000;

/** Converte uma kline da API da Binance em candle. */
export function parseKline(k) {
  return {
    openTime: k[0],
    open: +k[1],
    high: +k[2],
    low: +k[3],
    close: +k[4],
    volume: +k[5],
    closeTime: k[6],
    // volume comprado por ordens a mercado (agressão compradora real, "taker buy"); o resto é agressão vendedora
    takerBuyVolume: k[9] != null ? +k[9] : null,
  };
}

/**
 * Monta candles de um tempo gráfico maior (ex.: 60 ou 240 min) a partir dos de 15 min.
 * Só devolve um candle quando ele está COMPLETO, para nunca usar informação do futuro.
 */
export class Aggregator {
  constructor(minutes) {
    this.ms = minutes * MINUTE;
    this.cur = null;
  }

  push(c) {
    const done = [];
    const bucket = Math.floor(c.openTime / this.ms) * this.ms;
    if (this.cur && this.cur.openTime !== bucket) {
      // faltaram candles no fim do bloco anterior: fecha o que existe
      done.push(this.cur);
      this.cur = null;
    }
    if (!this.cur) {
      this.cur = {
        openTime: bucket,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        takerBuyVolume: c.takerBuyVolume ?? null,
        closeTime: bucket + this.ms - 1,
      };
    } else {
      this.cur.high = Math.max(this.cur.high, c.high);
      this.cur.low = Math.min(this.cur.low, c.low);
      this.cur.close = c.close;
      this.cur.volume += c.volume;
      if (this.cur.takerBuyVolume != null && c.takerBuyVolume != null) this.cur.takerBuyVolume += c.takerBuyVolume;
      else this.cur.takerBuyVolume = null;
    }
    if (c.closeTime >= this.cur.closeTime) {
      done.push(this.cur);
      this.cur = null;
    }
    return done;
  }
}
