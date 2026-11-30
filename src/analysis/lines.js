/**
 * LTA, LTB, canais e zonas de suporte/resistência — só com pivôs confirmados.
 *
 * LTA: liga dois fundos ASCENDENTES (p1 < p2). É válida se nenhum FECHAMENTO entre p1 e o candle atual
 *      ficou abaixo da linha por mais de `trendlineTolAtr` ATR. Entre as válidas, escolhe a com mais
 *      toques (fundos a até tol da linha) e, no empate, a mais longa.
 * LTB: espelho, ligando dois topos DESCENDENTES, sem fechamentos acima da linha.
 * Uma linha que teve fechamento além dela depois do 2º ponto é reportada como "rompida".
 */
function lineAt(p1, p2, index) {
  const slope = (p2.price - p1.price) / (p2.index - p1.index);
  return p1.price + slope * (index - p1.index);
}

function buildLine(kind, candles, pivots, atr, cfg) {
  const last = candles.length - 1;
  const a = atr[last] || 0;
  const tol = cfg.trendlineTolAtr * a;
  const type = kind === 'LTA' ? 'L' : 'H';
  const pts = pivots.filter((p) => p.type === type && p.confirmedAt <= last).slice(-cfg.maxPivotsBack);
  const candidates = [];
  for (let j = pts.length - 1; j >= 1; j--) {
    for (let i = j - 1; i >= 0; i--) {
      const p1 = pts[i];
      const p2 = pts[j];
      if (p2.index - p1.index < cfg.trendlineMinBars) continue;
      if (kind === 'LTA' ? !(p2.price > p1.price) : !(p2.price < p1.price)) continue;
      // estrutura entre os pontos: nenhum fechamento atravessou a linha
      let ok = true;
      for (let k = p1.index; k <= p2.index && ok; k++) {
        const v = lineAt(p1, p2, k);
        if (kind === 'LTA' ? candles[k].close < v - tol : candles[k].close > v + tol) ok = false;
      }
      if (!ok) continue;
      let brokenAt = null;
      for (let k = p2.index + 1; k <= last; k++) {
        const v = lineAt(p1, p2, k);
        if (kind === 'LTA' ? candles[k].close < v - tol : candles[k].close > v + tol) {
          brokenAt = k;
          break;
        }
      }
      const touches = pts.filter((p) => p.index >= p1.index && Math.abs(p.price - lineAt(p1, p2, p.index)) <= Math.max(tol, a * 0.1)).length;
      candidates.push({ kind, p1, p2, touches, span: p2.index - p1.index, brokenAt });
    }
  }
  if (!candidates.length) return null;
  const rank = (c) => [c.brokenAt == null ? 1 : 0, c.p2.index, c.touches, c.span];
  candidates.sort((x, y) => {
    const rx = rank(x);
    const ry = rank(y);
    for (let i = 0; i < rx.length; i++) if (rx[i] !== ry[i]) return ry[i] - rx[i];
    return 0;
  });
  const best = candidates[0];
  const slopePerBar = (best.p2.price - best.p1.price) / (best.p2.index - best.p1.index);
  const valueNow = lineAt(best.p1, best.p2, last);
  return {
    kind,
    from: { index: best.p1.index, time: best.p1.time, price: best.p1.price },
    through: { index: best.p2.index, time: best.p2.time, price: best.p2.price },
    to: { index: last, time: candles[last].openTime, price: valueNow },
    slopePerBar,
    touches: best.touches,
    broken: best.brokenAt != null,
    brokenTime: best.brokenAt != null ? candles[best.brokenAt].openTime : null,
    distanceAtr: a > 0 ? (candles[last].close - valueNow) / a : null,
  };
}

export function trendlines(candles, pivots, atr, cfg) {
  return { lta: buildLine('LTA', candles, pivots, atr, cfg), ltb: buildLine('LTB', candles, pivots, atr, cfg) };
}

/**
 * Canal: LTA válida + paralela pelo maior topo entre os pontos (ascendente);
 * LTB válida + paralela pelo menor fundo (descendente);
 * lateral: últimos 2 topos e 2 fundos dentro de uma faixa ≤ channelLateralAtr ATR e topos/fundos "planos" (diferença < 1 ATR).
 */
export function channel(candles, pivots, atr, lines, cfg) {
  const last = candles.length - 1;
  const a = atr[last] || 0;
  const conf = pivots.filter((p) => p.confirmedAt <= last);
  const make = (base, oppositeType) => {
    const inside = conf.filter((p) => p.type === oppositeType && p.index >= base.from.index);
    if (!inside.length) return null;
    const offs = inside.map((p) => p.price - lineAt(base.from, base.through, p.index));
    const off = oppositeType === 'H' ? Math.max(...offs) : Math.min(...offs);
    return {
      fromTime: base.from.time,
      toTime: base.to.time,
      base: [base.from.price, base.to.price],
      parallel: [base.from.price + off, base.to.price + off],
      widthAtr: a > 0 ? Math.abs(off) / a : null,
    };
  };
  if (lines.lta && !lines.lta.broken) {
    const ch = make(lines.lta, 'H');
    if (ch) return { type: 'ascendente', ...ch, upper: ch.parallel, lower: ch.base };
  }
  if (lines.ltb && !lines.ltb.broken) {
    const ch = make(lines.ltb, 'L');
    if (ch) return { type: 'descendente', ...ch, upper: ch.base, lower: ch.parallel };
  }
  const hs = conf.filter((p) => p.type === 'H').slice(-2);
  const ls = conf.filter((p) => p.type === 'L').slice(-2);
  if (hs.length === 2 && ls.length === 2 && a > 0) {
    const top = Math.max(...hs.map((p) => p.price));
    const bot = Math.min(...ls.map((p) => p.price));
    const flat = Math.abs(hs[0].price - hs[1].price) < a && Math.abs(ls[0].price - ls[1].price) < a;
    if (flat && (top - bot) / a <= cfg.channelLateralAtr) {
      const fromIdx = Math.min(hs[0].index, ls[0].index);
      return { type: 'lateral', fromTime: candles[fromIdx].openTime, toTime: candles[last].openTime, upper: [top, top], lower: [bot, bot], widthAtr: (top - bot) / a };
    }
  }
  return null;
}

/**
 * Zonas de suporte/resistência: ordena os pivôs (topos e fundos) por preço e agrupa os que ficam a até
 * zoneTolAtr ATR do MENOR preço do grupo. Cada zona = [menor, maior] do grupo ± zonePadAtr ATR.
 * Força = número de reações (pivôs) na zona. Abaixo do preço = suporte; acima = resistência.
 */
export function zones(candles, pivots, atr, cfg) {
  const last = candles.length - 1;
  const a = atr[last] || 0;
  const close = candles[last].close;
  if (!(a > 0)) return { supports: [], resistances: [] };
  const pts = pivots
    .filter((p) => p.confirmedAt <= last)
    .slice(-cfg.zoneLookbackPivots)
    .sort((x, y) => x.price - y.price);
  const groups = [];
  for (const p of pts) {
    const g = groups[groups.length - 1];
    // compara com o MENOR preço do grupo: a zona nunca fica mais larga que zoneTolAtr ATR (sem efeito cascata)
    if (g && p.price - g.min <= cfg.zoneTolAtr * a) {
      g.items.push(p);
      g.max = p.price;
    } else groups.push({ min: p.price, max: p.price, items: [p] });
  }
  const pad = cfg.zonePadAtr * a;
  const zs = groups.map((g) => ({
    low: g.min - pad,
    high: g.max + pad,
    mid: (g.min + g.max) / 2,
    touches: g.items.length,
    lastTime: Math.max(...g.items.map((p) => p.time)),
    reactions: { buyers: g.items.filter((p) => p.type === 'L').length, sellers: g.items.filter((p) => p.type === 'H').length },
  }));
  const supports = zs.filter((z) => z.high < close).sort((x, y) => y.high - x.high).slice(0, cfg.maxZones);
  const resistances = zs.filter((z) => z.low > close).sort((x, y) => x.low - y.low).slice(0, cfg.maxZones);
  const inside = zs.find((z) => z.low <= close && close <= z.high) || null;
  return { supports, resistances, inside };
}
