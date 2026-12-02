// NEON SHIELD — avaliação de risco determinística. Nunca executa nada: só calcula e bloqueia.
import { floorStep } from '../risk.js';
import { roundTripCostPct } from './orb.js';

const DAY = 86_400_000;

/** Segunda-feira 00:00 UTC da semana do instante. */
function weekStart(ms) {
  const d = new Date(ms);
  const dow = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * DAY;
}

/**
 * Tamanho máximo da posição para um plano: risco = riskPct% do capital, incluindo taxas, spread e slippage,
 * limitado ao capital disponível (sem alavancagem) e à quantidade/valor mínimos da corretora.
 */
export function sizePlan({ capital, entry, stop, target, shield, exchange }) {
  const costPct = roundTripCostPct(shield) / 100;
  const riskUnit = entry - stop + entry * costPct;
  if (!(capital > 0) || !(entry > stop)) return { viable: false, reason: 'Capital ou stop inválido' };
  const riskAmt = (capital * shield.riskPct) / 100;
  const qtyRisk = riskAmt / riskUnit;
  const qtyCash = capital / (entry * (1 + costPct / 2));
  const qty = floorStep(Math.min(qtyRisk, qtyCash), exchange.lotStep);
  const notional = qty * entry;
  const costs = notional * costPct;
  const out = {
    qty,
    notional,
    costs,
    riskMoney: qty * (entry - stop) + costs,
    rewardMoney: target != null ? qty * (target - entry) - costs : null,
    riskPctOfCapital: capital > 0 ? ((qty * (entry - stop) + costs) / capital) * 100 : 0,
  };
  if (qty < exchange.minQty) return { ...out, viable: false, reason: `Quantidade ${qty} abaixo do mínimo da corretora (${exchange.minQty})` };
  if (notional < exchange.minNotional) return { ...out, viable: false, reason: `Ordem de ${notional.toFixed(2)} abaixo do valor mínimo da corretora (${exchange.minNotional})` };
  return { ...out, viable: true };
}

/**
 * Limites diários/semanais calculados a partir das operações CONFIRMADAS manualmente (diário real).
 * trades: [{ openTime, closeTime, pnl, status: 'aberta'|'fechada' }]
 */
export function limitsStatus({ trades, capital, shield, now = Date.now() }) {
  const dayStart = Math.floor(now / DAY) * DAY;
  const wk = weekStart(now);
  const closed = trades.filter((t) => t.status === 'fechada');
  const pnlSince = (from) => closed.filter((t) => t.closeTime >= from).reduce((a, t) => a + t.pnl, 0);
  const dayPnl = pnlSince(dayStart);
  const weekPnl = pnlSince(wk);
  const entriesToday = trades.filter((t) => t.openTime >= dayStart).length;
  let streak = 0;
  for (const t of closed.filter((t) => t.closeTime >= dayStart).sort((a, b) => a.closeTime - b.closeTime)) streak = t.pnl < 0 ? streak + 1 : 0;
  const open = trades.filter((t) => t.status === 'aberta').length;
  const checks = [
    { ok: capital > 0 ? (-dayPnl / capital) * 100 < shield.maxDayLossPct : true, label: `Perda do dia abaixo de ${shield.maxDayLossPct}%` },
    { ok: capital > 0 ? (-weekPnl / capital) * 100 < shield.maxWeekLossPct : true, label: `Perda da semana abaixo de ${shield.maxWeekLossPct}%` },
    { ok: entriesToday < shield.maxTradesDay, label: `Menos de ${shield.maxTradesDay} entradas hoje` },
    { ok: streak < shield.maxConsecLoss, label: `Menos de ${shield.maxConsecLoss} perdas seguidas hoje` },
    { ok: open < shield.maxOpenPositions, label: `Nenhuma posição aberta (máx. ${shield.maxOpenPositions})` },
  ];
  return { dayPnl, weekPnl, entriesToday, streak, open, checks, allOk: checks.every((c) => c.ok) };
}
