/** EMA em série: começa com a média simples dos primeiros `len` valores (igual ao TradingView). */
export function emaSeries(values, len) {
  const out = new Array(values.length).fill(null);
  if (values.length < len) return out;
  const k = 2 / (len + 1);
  let v = values.slice(0, len).reduce((a, x) => a + x, 0) / len;
  out[len - 1] = v;
  for (let i = len; i < values.length; i++) {
    v = values[i] * k + v * (1 - k);
    out[i] = v;
  }
  return out;
}

/**
 * Leitura das médias (complementa o Price Action; sozinha nunca decide compra/venda):
 * - posição do preço; inclinação = variação % da EMA em `emaSlopeBars` candles (|x| < emaFlatPct → plana);
 * - cruzamento da EMA rápida com a lenta nos últimos `emaCrossLookback` candles;
 * - distância do preço à EMA em ATR (≥ emaStretchAtr → esticado);
 * - região de reação: preço a até emaReactAtr ATR de uma média.
 */
export function emaAnalysis(candles, atr, cfg) {
  const closes = candles.map((c) => c.close);
  const fast = emaSeries(closes, cfg.emaFast);
  const slow = emaSeries(closes, cfg.emaSlow);
  const last = candles.length - 1;
  const close = closes[last];
  const a = atr[last] || 0;
  const one = (series, len) => {
    const v = series[last];
    if (v == null) return { len, value: null, available: false };
    const prev = series[last - cfg.emaSlopeBars];
    const slopePct = prev ? ((v - prev) / prev) * 100 : 0;
    return {
      len,
      value: v,
      available: true,
      priceAbove: close > v,
      slopePct,
      slope: Math.abs(slopePct) < cfg.emaFlatPct ? 'plana' : slopePct > 0 ? 'subindo' : 'caindo',
      distanceAtr: a > 0 ? (close - v) / a : null,
      distancePct: ((close - v) / v) * 100,
      nearReaction: a > 0 && Math.abs(close - v) <= cfg.emaReactAtr * a,
    };
  };
  let cross = null;
  for (let i = last; i > Math.max(0, last - cfg.emaCrossLookback); i--) {
    if (fast[i] == null || slow[i] == null || fast[i - 1] == null || slow[i - 1] == null) break;
    const nowUp = fast[i] > slow[i];
    const beforeUp = fast[i - 1] > slow[i - 1];
    if (nowUp !== beforeUp) {
      cross = { type: nowUp ? 'alta' : 'baixa', index: i, time: candles[i].openTime, barsAgo: last - i };
      break;
    }
  }
  const f = one(fast, cfg.emaFast);
  const s = one(slow, cfg.emaSlow);
  const notes = [];
  if (f.available) notes.push(`Preço ${f.priceAbove ? 'acima' : 'abaixo'} da EMA ${cfg.emaFast} (${f.slope})`);
  if (s.available) notes.push(`Preço ${s.priceAbove ? 'acima' : 'abaixo'} da EMA ${cfg.emaSlow} (${s.slope})`);
  if (f.available && s.available) notes.push(`EMA ${cfg.emaFast} ${f.value > s.value ? 'acima' : 'abaixo'} da EMA ${cfg.emaSlow}`);
  if (cross) notes.push(`Cruzamento de ${cross.type} há ${cross.barsAgo} candle(s)`);
  if (f.distanceAtr != null && Math.abs(f.distanceAtr) >= cfg.emaStretchAtr) notes.push(`Preço esticado: ${f.distanceAtr.toFixed(1)} ATR da EMA ${cfg.emaFast}`);
  if (f.nearReaction) notes.push(`Preço na região de reação da EMA ${cfg.emaFast}`);
  if (s.nearReaction) notes.push(`Preço na região de reação da EMA ${cfg.emaSlow}`);
  return { fast: f, slow: s, cross, notes, series: { fast, slow } };
}

/**
 * Volume.
 * - Volume relativo = volume / média de `volLen` candles.
 * - Agressão: a Binance informa o volume comprado A MERCADO ("taker buy"). Proporção compradora =
 *   takerBuy / volume. Isso é a agressão real — diferente da cor do candle.
 * - Tendência do volume: média dos últimos 5 vs média de `volLen`.
 * - Rompimento com volume: rompimento de estrutura cujo candle teve volume relativo ≥ volHigh.
 * - Divergência: preço faz topo mais alto, mas o volume médio dos `divergenceBars` candles até o topo
 *   foi menor que no topo anterior (e o espelho para fundos).
 */
export function volumeAnalysis(candles, pivots, breakEvent, cfg) {
  const last = candles.length - 1;
  const avg = (from, to) => {
    const s = candles.slice(Math.max(0, from), to + 1);
    return s.length ? s.reduce((x, c) => x + c.volume, 0) / s.length : 0;
  };
  const base = avg(last - cfg.volLen + 1, last);
  const rel = base > 0 ? candles[last].volume / base : null;
  const recent = avg(last - 4, last);
  const trend = base > 0 ? (recent / base > 1.15 ? 'aumentando' : recent / base < 0.85 ? 'diminuindo' : 'estável') : 'sem dados';
  const hasTaker = candles[last].takerBuyVolume != null;
  const buyRatio = (from, to) => {
    const s = candles.slice(Math.max(0, from), to + 1).filter((c) => c.takerBuyVolume != null);
    const v = s.reduce((x, c) => x + c.volume, 0);
    return v > 0 ? s.reduce((x, c) => x + c.takerBuyVolume, 0) / v : null;
  };
  const ratioLast = hasTaker ? buyRatio(last, last) : null;
  const ratioRecent = hasTaker ? buyRatio(last - cfg.volLen + 1, last) : null;
  const pressure = ratioRecent == null ? 'sem dados de agressão' : ratioRecent >= cfg.takerBuyHigh ? 'compradora' : ratioRecent <= cfg.takerBuyLow ? 'vendedora' : 'equilibrada';

  let breakoutVolume = null;
  if (breakEvent) {
    const i = breakEvent.index;
    const b = avg(i - cfg.volLen, i - 1);
    const r = b > 0 ? candles[i].volume / b : null;
    breakoutVolume = { relVolume: r, confirmed: r != null && r >= cfg.volHigh };
  }

  const divergences = [];
  const conf = pivots.filter((p) => p.confirmedAt <= last);
  const legVol = (p) => avg(p.index - cfg.divergenceBars + 1, p.index);
  const [h1, h2] = conf.filter((p) => p.type === 'H').slice(-2);
  if (h1 && h2 && h2.price > h1.price && legVol(h2) < legVol(h1)) divergences.push('Topo mais alto com volume menor — possível enfraquecimento da alta');
  const [l1, l2] = conf.filter((p) => p.type === 'L').slice(-2);
  if (l1 && l2 && l2.price < l1.price && legVol(l2) < legVol(l1)) divergences.push('Fundo mais baixo com volume menor — possível enfraquecimento da queda');

  const notes = [];
  if (rel != null) notes.push(`Volume do último candle: ${rel.toFixed(2)}× a média (${rel >= cfg.volHigh ? 'alto' : rel <= cfg.volLow ? 'baixo' : 'normal'})`);
  notes.push(`Volume recente ${trend}`);
  notes.push(ratioRecent == null ? 'Sem dados de agressão (taker) neste período' : `Agressão ${pressure}: ${(ratioRecent * 100).toFixed(0)}% do volume foi compra a mercado`);
  if (breakoutVolume) notes.push(breakoutVolume.confirmed ? 'Rompimento acompanhado de volume alto' : 'Rompimento SEM volume acima da média');
  notes.push(...divergences);
  return { relVolume: rel, trend, buyRatioLast: ratioLast, buyRatioRecent: ratioRecent, pressure, breakoutVolume, divergences, notes };
}
