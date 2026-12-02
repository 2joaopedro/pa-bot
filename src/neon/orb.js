// NY Opening Range Breakout (experimental) — máquina de estados determinística, só candles FECHADOS de 15m.
//
// Sequência de compra: faixa de abertura (1º candle 09:30–09:45 NY) → fechamento ACIMA da máxima (ORH) com folga
// → reteste (mínima volta até ORH + tolerância) → rejeição em candle fechado → plano (entrada, stop, alvo = PDH)
// → filtros (alvo acima da entrada e ainda não atingido, R:R ≥ mínimo após custos, contexto dos tempos maiores).
// Espelho de baixa (Spot): fechamento abaixo da mínima (ORL) → reteste → rejeição → PRESSÃO VENDEDORA (sem venda a descoberto).
//
// Parâmetros (config neon.orb), todos em múltiplos do ATR(14) de 15m:
//   breakoutBufferAtr: o fechamento precisa passar a região por pelo menos isso
//   retestTolAtr:      a mínima (máxima, na baixa) precisa voltar até a região ± isso para contar como reteste
//   failAtr:           fechar do lado errado da região por mais que isso = falso rompimento / reteste perdido
//   rejectionWickRatio: pavio de rejeição ≥ essa fração do tamanho do candle (ou engolfo / martelo / estrela cadente)
//   stopBufferAtr:     stop abaixo da menor mínima do reteste, menos isso
//   attentionAtr:      ATENÇÃO quando o fechamento fica a até isso de ORH, ORL, PDH ou PDL
//   validityMinutes:   novas oportunidades só até esse tempo depois da faixa (hipótese inicial: 180)
import { STATE } from '../structure.js';

export const ALERT = {
  MONITORANDO: 'MONITORANDO',
  ATENCAO: 'ATENÇÃO',
  ROMPIMENTO: 'ROMPIMENTO',
  RETESTE: 'RETESTE',
  COMPRA: 'POSSÍVEL COMPRA',
  SAIDA: 'POSSÍVEL SAÍDA',
  PRESSAO: 'PRESSÃO VENDEDORA',
  AGUARDAR: 'AGUARDAR',
  INVALIDADO: 'INVALIDADO',
  RISCO: 'RISCO ELEVADO',
  ALVO: 'ALVO ATINGIDO',
  STOP: 'STOP ATINGIDO',
  DADOS: 'DADOS INDISPONÍVEIS',
};

function anatomy(c) {
  const range = c.high - c.low;
  const body = Math.abs(c.close - c.open);
  return { range, body, lower: Math.min(c.open, c.close) - c.low, upper: c.high - Math.max(c.open, c.close) };
}

/** Rejeição compradora no fechamento: fechou acima do nível, candle verde e pavio inferior/engolfo/martelo. */
export function bullishRejection(c, prev, level, p) {
  const a = anatomy(c);
  if (!(c.close > level && c.close > c.open && a.range > 0)) return null;
  if (prev && prev.close < prev.open && c.close >= prev.open && c.open <= prev.close) return 'Engolfo de alta';
  if (a.lower >= 2 * Math.max(a.body, a.range * 0.05) && (c.close - c.low) / a.range >= 0.6) return 'Martelo';
  if (a.lower / a.range >= p.rejectionWickRatio) return 'Pavio de rejeição inferior';
  return null;
}

/** Rejeição vendedora: fechou abaixo do nível, candle vermelho e pavio superior/engolfo de baixa/estrela cadente. */
export function bearishRejection(c, prev, level, p) {
  const a = anatomy(c);
  if (!(c.close < level && c.close < c.open && a.range > 0)) return null;
  if (prev && prev.close > prev.open && c.close <= prev.open && c.open >= prev.close) return 'Engolfo de baixa';
  if (a.upper >= 2 * Math.max(a.body, a.range * 0.05) && (c.high - c.close) / a.range >= 0.6) return 'Estrela cadente';
  if (a.upper / a.range >= p.rejectionWickRatio) return 'Pavio de rejeição superior';
  return null;
}

/** Máxima e mínima do dia anterior. previousDay = "utc" (dia UTC completo) ou "ny" (dia civil de Nova York). */
export function previousDayLevels(candles, sessionOpenMs, previousDay, nyTz, localDateFn) {
  let from;
  let to;
  if (previousDay === 'ny') {
    const today = localDateFn(sessionOpenMs, nyTz);
    const yest = localDateFn(sessionOpenMs - 86_400_000, nyTz);
    const inDay = (c, ds) => localDateFn(c.openTime, nyTz) === ds;
    const s = candles.filter((c) => inDay(c, yest) && !inDay(c, today));
    if (!s.length) return null;
    return { high: Math.max(...s.map((c) => c.high)), low: Math.min(...s.map((c) => c.low)), def: 'ny' };
  }
  const dayStart = Math.floor(sessionOpenMs / 86_400_000) * 86_400_000;
  from = dayStart - 86_400_000;
  to = dayStart;
  const s = candles.filter((c) => c.openTime >= from && c.openTime < to);
  if (s.length < 80) return null; // dia incompleto (faltam candles): não inventa nível
  return { high: Math.max(...s.map((c) => c.high)), low: Math.min(...s.map((c) => c.low)), def: 'utc' };
}

/** Custos de ida e volta em % do preço (taxa + spread/2 + slippage, nos dois lados). */
export function roundTripCostPct(shield) {
  return 2 * (shield.feePct + shield.slipPct + shield.spreadPct / 2);
}

/** R:R líquido por unidade: (alvo − entrada − custos) ÷ (entrada − stop + custos). */
export function netRR(entry, stop, target, shield) {
  const cost = (entry * roundTripCostPct(shield)) / 100;
  const risk = entry - stop + cost;
  return risk > 0 ? (target - entry - cost) / risk : 0;
}

/**
 * Um dia de sessão. Chame step(candle, ctx) para cada candle de 15m FECHADO, em ordem.
 * ctx = { atr, prev (candle anterior), htf: { daily, h4 } (estados STATE) }.
 * Devolve uma lista de eventos (cada mudança de estado relevante gera um evento; nada é repetido).
 */
export class OrbDay {
  constructor({ symbol, session, pd, orb, shield }) {
    Object.assign(this, { symbol, session, pd, p: orb, shield });
    this.state = 'AGUARDANDO_FAIXA';
    this.orh = null;
    this.orl = null;
    this.sessionHigh = -Infinity;
    this.sessionLow = Infinity;
    this.attention = new Set();
    this.plan = null;
    this.rearms = 0;
  }

  ev(type, c, text, extra = {}) {
    return { type, symbol: this.symbol, strategy: 'NY Opening Range Breakout', tf: '15m', time: c.closeTime + 1, candleOpen: c.openTime, price: c.close, state: this.state, text, orh: this.orh, orl: this.orl, pdh: this.pd?.high, pdl: this.pd?.low, validUntil: this.session.validUntil, ...extra };
  }

  step(c, ctx) {
    const out = [];
    const { p } = this;
    const atr = ctx.atr || 0;
    if (c.openTime >= this.session.open) {
      this.sessionHigh = Math.max(this.sessionHigh, c.high);
      this.sessionLow = Math.min(this.sessionLow, c.low);
    }

    if (this.state === 'AGUARDANDO_FAIXA') {
      if (c.openTime === this.session.open) {
        this.orh = c.high;
        this.orl = c.low;
        this.state = 'FAIXA_MARCADA';
        out.push(this.ev(ALERT.MONITORANDO, c, `Faixa de abertura de NY marcada: máxima ${fx(this.orh)}, mínima ${fx(this.orl)}`));
      }
      return out;
    }

    // Gestão de um sinal de compra já emitido (resultado hipotético, conservador: stop primeiro)
    if (this.state === 'SINAL_COMPRA') {
      const pl = this.plan;
      if (c.low <= pl.stop) {
        this.state = 'ENCERRADO';
        out.push(this.ev(ALERT.STOP, c, `Preço atingiu o stop ${fx(pl.stop)} (análise invalidada)`, { plan: pl, exit: pl.stop }));
      } else if (c.high >= pl.target) {
        this.state = 'ENCERRADO';
        out.push(this.ev(ALERT.ALVO, c, `Preço atingiu o alvo ${fx(pl.target)} (máxima do dia anterior)`, { plan: pl, exit: pl.target }));
      } else if (c.closeTime >= this.session.close) {
        this.state = 'ENCERRADO';
        out.push(this.ev(ALERT.SAIDA, c, 'Fim da sessão de NY sem stop nem alvo: avaliar encerramento por tempo', { plan: pl, exit: c.close }));
      } else if (!pl.warnedLoss && c.close < this.orh - p.failAtr * atr) {
        pl.warnedLoss = true;
        out.push(this.ev(ALERT.SAIDA, c, `Fechou abaixo da região rompida (${fx(this.orh)}): avaliar saída antes do stop`, { plan: pl }));
      }
      return out;
    }
    if (this.state === 'ENCERRADO' || this.state === 'EXPIRADO' || this.state === 'BLOQUEADO') return out;

    // Janela de validade
    if (c.closeTime > this.session.validUntil) {
      this.state = 'EXPIRADO';
      out.push(this.ev(ALERT.AGUARDAR, c, `Janela de ${p.validityMinutes / 60}h depois da faixa terminou sem setup completo. Aguardar a próxima sessão.`));
      return out;
    }

    const prev = ctx.prev;
    const near = (lvl) => atr > 0 && lvl != null && Math.abs(c.close - lvl) <= p.attentionAtr * atr;

    if (this.state === 'FAIXA_MARCADA') {
      for (const [name, lvl] of [['máxima da faixa (ORH)', this.orh], ['mínima da faixa (ORL)', this.orl], ['máxima do dia anterior (PDH)', this.pd?.high], ['mínima do dia anterior (PDL)', this.pd?.low]]) {
        if (near(lvl) && !this.attention.has(name)) {
          this.attention.add(name);
          out.push(this.ev(ALERT.ATENCAO, c, `Preço perto da ${name} em ${fx(lvl)}`, { level: lvl }));
        }
      }
      if (c.close > this.orh + p.breakoutBufferAtr * atr) {
        this.state = 'ROMPEU_ALTA';
        out.push(this.ev(ALERT.ROMPIMENTO, c, `Fechou ACIMA da máxima da faixa (${fx(this.orh)}): rompimento para cima. Agora esperar o reteste.`, { dir: 'alta' }));
      } else if (c.close < this.orl - p.breakoutBufferAtr * atr) {
        this.state = 'ROMPEU_BAIXA';
        out.push(this.ev(ALERT.ROMPIMENTO, c, `Fechou ABAIXO da mínima da faixa (${fx(this.orl)}): rompimento para baixo.`, { dir: 'baixa' }));
      }
      return out;
    }

    if (this.state === 'ROMPEU_ALTA' || this.state === 'RETESTE_ALTA') {
      if (c.close < this.orh - p.failAtr * atr) {
        const why = this.state === 'ROMPEU_ALTA' ? 'Falso rompimento: o preço fechou de volta dentro da faixa' : 'O reteste perdeu a região rompida';
        this.rearm();
        out.push(this.ev(ALERT.INVALIDADO, c, `${why} (fechamento ${fx(c.close)} abaixo de ${fx(this.orh)}). Sinal pendente cancelado.`));
        return out;
      }
      if (this.state === 'ROMPEU_ALTA') {
        if (atr > 0 && c.low <= this.orh + p.retestTolAtr * atr) {
          this.state = 'RETESTE_ALTA';
          this.retestLow = c.low;
          out.push(this.ev(ALERT.RETESTE, c, `O preço voltou à região rompida (${fx(this.orh)}). Esperar um candle fechar mostrando rejeição dos preços mais baixos.`));
        } else return out;
      } else this.retestLow = Math.min(this.retestLow, c.low);

      const pattern = bullishRejection(c, prev, this.orh, p);
      if (!pattern) return out;
      return out.concat(this.evaluateLong(c, ctx, pattern));
    }

    if (this.state === 'ROMPEU_BAIXA' || this.state === 'RETESTE_BAIXA') {
      if (c.close > this.orl + p.failAtr * atr) {
        const why = this.state === 'ROMPEU_BAIXA' ? 'Falso rompimento para baixo: fechou de volta dentro da faixa' : 'O reteste recuperou a região';
        this.rearm();
        out.push(this.ev(ALERT.INVALIDADO, c, `${why} (fechamento ${fx(c.close)}).`));
        return out;
      }
      if (this.state === 'ROMPEU_BAIXA') {
        if (atr > 0 && c.high >= this.orl - p.retestTolAtr * atr) {
          this.state = 'RETESTE_BAIXA';
          out.push(this.ev(ALERT.RETESTE, c, `O preço voltou à região rompida por baixo (${fx(this.orl)}). Observando se os vendedores defendem.`, { dir: 'baixa' }));
        } else return out;
      }
      const pattern = bearishRejection(c, prev, this.orl, p);
      if (pattern) {
        this.state = 'ENCERRADO';
        out.push(this.ev(ALERT.PRESSAO, c, `${pattern} rejeitando a região ${fx(this.orl)}: pressão vendedora. No Spot: proteger posições ou aguardar; não abrir venda a descoberto.`, { pattern, refTarget: this.pd?.low }));
      }
      return out;
    }
    return out;
  }

  rearm() {
    this.rearms += 1;
    this.state = this.rearms > 2 ? 'BLOQUEADO' : 'FAIXA_MARCADA';
  }

  evaluateLong(c, ctx, pattern) {
    const { p } = this;
    const atr = ctx.atr;
    const entry = c.close;
    const stop = this.retestLow - p.stopBufferAtr * atr;
    const target = this.pd?.high;
    const rr = target != null ? netRR(entry, stop, target, this.shield) : 0;
    const blocks = [];
    if (target == null) blocks.push('Sem máxima do dia anterior confiável (dados incompletos)');
    else if (target <= entry) blocks.push(`A máxima do dia anterior (${fx(target)}) está abaixo da entrada`);
    else if (this.sessionHigh >= target) blocks.push(`A máxima do dia anterior (${fx(target)}) já foi atingida nesta sessão`);
    if (!(entry > stop)) blocks.push('Stop inválido');
    if (target != null && target > entry && rr < p.minNetRR) blocks.push(`R:R após custos ${rr.toFixed(2)} abaixo do mínimo ${p.minNetRR}`);
    const htf = ctx.htf || {};
    const htfDown = htf.daily === STATE.DOWN && htf.h4 === STATE.DOWN;
    if (p.htfFilter === 'block-if-daily-and-4h-down' && htfDown) blocks.push('Diário e 4h em tendência de baixa: contexto contrário à compra');

    const evidenceFor = [`Rompimento confirmado por fechamento acima de ${fx(this.orh)}`, `Reteste da região com ${pattern.toLowerCase()} em candle fechado`];
    const evidenceAgainst = [];
    if (htf.daily === STATE.DOWN) evidenceAgainst.push('Diário em tendência de baixa');
    else if (htf.daily === STATE.UP) evidenceFor.push('Diário em tendência de alta');
    if (htf.h4 === STATE.DOWN) evidenceAgainst.push('4h em tendência de baixa');
    else if (htf.h4 === STATE.UP) evidenceFor.push('4h em tendência de alta');
    const plan = { entry, stop, target, rr, pattern, invalidation: `Fechar abaixo de ${fx(this.orh - p.failAtr * atr)} ou tocar o stop ${fx(stop)}`, validUntil: this.session.validUntil };

    if (blocks.length) {
      this.state = 'BLOQUEADO';
      return [this.ev(ALERT.RISCO, c, `Setup bloqueado: ${blocks.join('; ')}.`, { plan, blocks, evidenceFor, evidenceAgainst, pattern })];
    }
    this.state = 'SINAL_COMPRA';
    this.plan = plan;
    return [this.ev(ALERT.COMPRA, c, `Critérios experimentais de compra atendidos (${pattern} no reteste de ${fx(this.orh)}).`, { plan, evidenceFor, evidenceAgainst, pattern })];
  }
}

function fx(x) {
  return x == null ? '—' : Number(x).toLocaleString('pt-BR', { maximumFractionDigits: x < 10 ? 4 : 2 });
}
