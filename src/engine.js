import { Aggregator, DAY } from './candles.js';
import { ATR } from './indicators.js';
import { StructureTracker, STATE, STATE_LABEL } from './structure.js';
import { RiskManager } from './risk.js';
import { evaluate } from './strategy.js';

/**
 * Motor de decisão. Recebe um candle de 15m FECHADO por vez e devolve:
 * BUY (abre), SELL (encerra), HOLD (mantém conforme o plano) ou WAIT (aguarda), sempre com o motivo.
 * O mesmo motor roda no backtest, na simulação ao vivo e no modo real — só muda a corretora.
 */
export class Engine {
  constructor(cfg, broker) {
    this.cfg = cfg;
    this.broker = broker;
    this.base = new StructureTracker(cfg.structure.pivotLen);
    this.ctx = cfg.contextMinutes.map((minutes) => ({
      minutes,
      agg: new Aggregator(minutes),
      tracker: new StructureTracker(cfg.structure.pivotLen),
      state: STATE.UNDEFINED,
    }));
    this.atr = new ATR(cfg.structure.atrLen);
    this.window = [];
    const s = cfg.structure;
    this.maxWindow = Math.max(s.pbLen, s.stopLook, cfg.patterns.volLen) + 2;
    this.risk = new RiskManager(cfg.risk);
    this.day = null;
    this.lastBarTime = null;
    this.last = null;
  }

  /** Atualiza só a leitura do mercado (sem operar). Usado no aquecimento. */
  #updateMarket(c) {
    this.window.push(c);
    if (this.window.length > this.maxWindow) this.window.shift();
    this.base.push(c);
    this.atrValue = this.atr.push(c);
    for (const x of this.ctx) {
      for (const hc of x.agg.push(c)) {
        x.tracker.push(hc);
        x.state = x.tracker.state(hc.close); // estado do último candle MAIOR já fechado
      }
    }
    this.lastBarTime = c.openTime;
  }

  /**
   * flags: { trading=true, manageExits=false, inSample=true, kill=false, stale=false }
   * trading=false → só aquece; manageExits=true → ainda deixa a corretora checar stop/alvo.
   */
  async onCandle(c, flags = {}) {
    const trading = flags.trading ?? true;
    if (this.lastBarTime != null && c.openTime <= this.lastBarTime) return null; // nunca processa o mesmo candle 2x

    const day = Math.floor(c.openTime / DAY);
    if (day !== this.day) {
      this.day = day;
      this.risk.newDay(this.broker.equity(c.open));
    }

    const events = trading || flags.manageExits ? await this.broker.processCandle(c) : [];
    for (const e of events) if (e.type === 'exit') this.risk.recordClose(e.trade.pnl);

    this.#updateMarket(c);
    if (!trading) return null;

    const equity = this.broker.equity(c.close);
    const analysis = evaluate(
      {
        window: this.window,
        atr: this.atrValue,
        st15: this.base.state(c.close),
        levels: this.base.levels(),
        ctx: this.ctx.map((x) => x.state),
        equity,
        riskChecks: this.risk.checks(equity),
        flags,
      },
      this.cfg,
    );

    let decision = 'WAIT';
    let reason = analysis.reason;
    const exited = events.find((e) => e.type === 'exit');
    if (exited) {
      decision = 'SELL';
      reason = `Posição encerrada: ${exited.trade.reason}`;
    }

    const pos = this.broker.position;
    if (pos) {
      decision = 'HOLD';
      reason = `Posição aberta conforme o plano (stop ${pos.stop.toFixed(2)}, alvo ${pos.tp.toFixed(2)})`;
      if (flags.kill) {
        await this.broker.requestExit('emergência');
        decision = 'SELL';
        reason = 'Parada de emergência: encerrando posição';
      } else if (this.cfg.exits.exitOnBreak && pos.invalidation != null && c.close < pos.invalidation) {
        await this.broker.requestExit('invalidação');
        decision = 'SELL';
        reason = 'Fechou abaixo do fundo que sustentava a entrada (análise invalidada)';
      }
    } else if (!this.broker.pending && analysis.allOk) {
      const p = analysis.plan;
      await this.broker.submitEntry({
        qty: p.qty,
        stop: p.stop,
        tp: p.tp,
        invalidation: p.invalidation,
        riskFin: p.riskFin,
        signalTime: c.openTime,
      });
      this.risk.recordEntry();
      decision = 'BUY';
      reason = `Setup completo: ${analysis.pattern} no suporte, R:R líquido ${p.netRR.toFixed(2)}`;
    }

    this.last = {
      ...analysis,
      decision,
      reason,
      market: {
        base: STATE_LABEL[this.base.state(c.close)],
        context: this.ctx.map((x) => ({ minutes: x.minutes, label: STATE_LABEL[x.state] })),
      },
      position: this.broker.position,
      risk: { ...this.risk.toJSON(), ...this.risk.checks(equity) },
      equity,
      events,
    };
    return this.last;
  }

  toJSON() {
    return { risk: this.risk.toJSON(), day: this.day };
  }

  restore(s) {
    if (!s) return;
    this.risk.restore(s.risk);
    this.day = s.day;
  }
}
