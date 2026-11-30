import { STATE } from './structure.js';
import { detectPattern } from './patterns.js';
import { highest, lowest, average } from './indicators.js';
import { sizePosition } from './risk.js';

/**
 * Avalia o setup de compra "continuação de tendência" no candle que acabou de FECHAR.
 * Não decide nada sozinho: devolve as condições (✔/✘), o motivo e o plano da operação.
 *
 * input: { window (candles fechados, o último é o atual), atr, st15, levels, ctx: [estado1, estado2],
 *          equity, riskChecks, flags: { inSample, kill, stale } }
 */
export function evaluate(input, cfg) {
  const { window, atr, st15, levels, ctx, equity, riskChecks, flags } = input;
  const s = cfg.structure;
  const c = window[window.length - 1];
  const prev = window[window.length - 2];
  const { lastH, prevH, lastL } = levels;

  const pattern = detectPattern(c, prev, cfg.patterns);
  const volAvg = average(window, cfg.patterns.volLen);
  const volOk = !cfg.patterns.useVol || c.volume >= cfg.patterns.volMult * volAvg;

  // Suporte: topo anterior já rompido (troca de papel) entre o último fundo e o preço; senão o último fundo.
  const support = prevH != null && lastL != null && prevH < c.close && prevH > lastL ? prevH : lastL;
  const resistance = lastH != null && lastH > c.close ? lastH : null;

  const entry = c.close;
  const stop = lowest(window, s.stopLook) - s.stopBufAtr * (atr ?? 0);
  const riskUnit = entry - stop;
  const tp = entry + cfg.risk.rrTarget * riskUnit;
  const size = sizePosition({ equity, entry, stop, tp, risk: cfg.risk, exchange: cfg.exchange });

  const recentHigh = highest(window, s.pbLen);
  const pbLow = lowest(window, s.pbLen);
  const hasAtr = atr != null && atr > 0;

  const gates = [
    { key: 'sample', label: 'Dentro da amostra', ok: flags.inSample !== false, fail: 'Fora da amostra selecionada' },
    { key: 'kill', label: 'Sem parada de emergência', ok: !flags.kill, fail: 'Parada de emergência ativada' },
    { key: 'data', label: 'Dados atualizados', ok: !flags.stale, fail: 'Dados desatualizados — aguardando conexão' },
    { key: 'dayLoss', label: 'Limite de perda diária', ok: riskChecks.dayLossOk, fail: 'Limite de perda diária atingido' },
    { key: 'streak', label: 'Perdas seguidas no dia', ok: riskChecks.streakOk, fail: 'Perdas seguidas no dia — pausado até amanhã' },
    { key: 'trades', label: 'Entradas do dia', ok: riskChecks.tradesOk, fail: 'Máximo de entradas do dia atingido' },
  ];

  const conditions = [
    { key: 'c1', label: `Contexto ${cfg.contextMinutes.map((m) => m / 60 + 'h').join(' e ')} em alta`, ok: ctx.every((x) => x === STATE.UP), fail: 'Contexto dos tempos maiores não está em alta' },
    { key: 'c2', label: 'Topos e fundos ascendentes (15m)', ok: st15 === STATE.UP, fail: '15m sem topos e fundos ascendentes' },
    { key: 'c3', label: 'Correção (pullback)', ok: hasAtr && recentHigh - c.low >= s.pbMinAtr * atr && c.close < recentHigh, fail: 'Sem correção relevante (pullback)' },
    { key: 'c4', label: 'Estrutura de alta preservada', ok: lastL != null && pbLow >= lastL, fail: 'Correção rompeu o último fundo — estrutura comprometida' },
    { key: 'c5', label: 'Perto do suporte', ok: hasAtr && support != null && c.low - support <= s.supTolAtr * atr && c.close > support, fail: 'Preço longe de um suporte relevante' },
    { key: 'c6', label: 'Candle de retomada' + (cfg.patterns.useVol ? ' + volume' : ''), ok: pattern != null && volOk, fail: 'Sem candle fechado de retomada compradora' },
    { key: 'c7', label: 'Stop técnico aceitável', ok: hasAtr && riskUnit > 0 && (riskUnit / entry) * 100 <= cfg.risk.maxStopPct, fail: 'Stop técnico inválido ou distante demais' },
    { key: 'c8', label: 'Espaço até a resistência', ok: resistance == null || resistance - entry >= s.minRoomR * riskUnit, fail: 'Pouco espaço até a próxima resistência' },
    { key: 'c9', label: 'Capital e quantidade mínima', ok: size.qty >= cfg.exchange.minQty && size.notional >= cfg.exchange.minNotional, fail: 'Capital insuficiente para a quantidade mínima da corretora' },
    { key: 'c10', label: `R:R depois dos custos (${size.netRR.toFixed(2)})`, ok: size.netRR >= cfg.risk.minNetRR, fail: 'R:R depois dos custos abaixo do mínimo' },
  ];

  const firstFail = [...gates, ...conditions].find((x) => !x.ok);
  return {
    time: c.closeTime,
    close: c.close,
    pattern,
    support,
    resistance,
    volumeRatio: volAvg > 0 ? c.volume / volAvg : null,
    gates,
    conditions,
    allOk: !firstFail,
    reason: firstFail ? firstFail.fail : 'Todas as condições atendidas',
    plan: { entry, stop, tp, invalidation: lastL, ...size },
  };
}
