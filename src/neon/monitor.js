// NEON SCOUT — monitora os ativos com dados PÚBLICOS da Binance Spot (WebSocket + REST). Não tem nenhuma
// rota de ordem: não pede chave, não compra, não vende.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { MINUTE } from '../candles.js';
import { fetchKlines, fetchRecent, fetchExchangeFilters } from '../marketData.js';
import { analyzeTimeframe } from '../analysis/index.js';
import { atrSeries } from '../analysis/pivots.js';
import { OrbDay, previousDayLevels, ALERT } from './orb.js';
import { nySession, localDate } from './time.js';
import { classify } from './classify.js';
import { sizePlan, limitsStatus } from './shield.js';
import { formatAlert, Deduper, sendTelegram } from './notify.js';
import { Journal } from './journal.js';

const M15 = 15 * MINUTE;

export class SymbolFeed {
  constructor(symbol, cfg) {
    this.symbol = symbol;
    this.cfg = cfg;
    this.candles = [];
    this.htf = {};
    this.htfAt = 0;
    this.orb = null;
    this.orbDate = null;
    this.exchange = cfg.exchange;
  }

  /** Acrescenta um candle fechado. Ignora duplicados; devolve o intervalo faltante, se houver buraco. */
  add(c) {
    const last = this.candles[this.candles.length - 1];
    if (last && c.openTime <= last.openTime) return { added: false, gap: null }; // duplicado ou fora de ordem
    const gap = last && c.openTime > last.openTime + M15 ? { from: last.openTime + M15, to: c.openTime - 1 } : null;
    this.candles.push(c);
    if (this.candles.length > 3000) this.candles.shift();
    return { added: true, gap };
  }

  insertMany(list) {
    const map = new Map(this.candles.map((c) => [c.openTime, c]));
    for (const c of list) map.set(c.openTime, c);
    this.candles = [...map.values()].sort((a, b) => a.openTime - b.openTime).slice(-3000);
  }

  missingCount() {
    let n = 0;
    for (let i = 1; i < this.candles.length; i++) n += Math.max(0, Math.round((this.candles[i].openTime - this.candles[i - 1].openTime) / M15) - 1);
    return n;
  }
}

export class Monitor {
  constructor(cfg, { dir, fetchImpl = fetch, WebSocketImpl = globalThis.WebSocket, now = () => Date.now(), log = console.log, telegram = sendTelegram } = {}) {
    this.cfg = cfg;
    this.N = cfg.neon;
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.fetch = fetchImpl;
    this.WS = WebSocketImpl;
    this.now = now;
    this.log = log;
    this.telegram = telegram;
    this.journal = new Journal(dir);
    const st = this.readState();
    this.dedupe = new Deduper(st.seen || []);
    this.feeds = Object.fromEntries(this.N.activeSymbols.map((s) => [s, new SymbolFeed(s, cfg)]));
    this.staleAlerted = new Set();
    this.lastMsgAt = 0;
  }

  statePath() {
    return join(this.dir, 'estado.json');
  }

  readState() {
    return existsSync(this.statePath()) ? JSON.parse(readFileSync(this.statePath(), 'utf8')) : {};
  }

  saveState() {
    const panel = Object.fromEntries(Object.values(this.feeds).map((f) => [f.symbol, f.panel || null]));
    writeFileSync(this.statePath(), JSON.stringify({ seen: this.dedupe.toJSON(), panel, updatedAt: this.now() }, null, 2));
  }

  async start({ useWebSocket = true } = {}) {
    for (const f of Object.values(this.feeds)) await this.bootstrap(f);
    this.saveState();
    if (useWebSocket && this.WS) this.connect();
    this.timer = setInterval(() => this.tick().catch((e) => this.log(`Erro na verificação: ${e.message}`)), 30_000);
    this.log(`NEON SNAKE monitorando ${Object.keys(this.feeds).join(', ')} (${useWebSocket && this.WS ? 'WebSocket + REST' : 'REST'}). Execução: só manual.`);
    this.log(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID ? 'Telegram: ligado (alertas vão para o seu Telegram).' : 'Telegram: desligado (faltam TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID).');
  }

  stop() {
    clearInterval(this.timer);
    this.closing = true;
    try {
      this.ws?.close();
    } catch {
      /* já fechado */
    }
  }

  /** Carrega histórico, análise dos tempos maiores e reconstrói o dia de NY em silêncio (sem repetir alertas). */
  async bootstrap(f) {
    try {
      f.exchange = { ...this.cfg.exchange, ...(await fetchExchangeFilters(f.symbol, this.fetch)) };
    } catch {
      /* usa os filtros do config */
    }
    f.insertMany(await fetchRecent({ symbol: f.symbol, intervalMinutes: 15, bars: 1500, fetchImpl: this.fetch, now: this.now() }));
    await this.refreshHtf(f, true);
    this.replayDay(f);
  }

  async refreshHtf(f, force = false) {
    if (!force && this.now() - f.htfAt < this.N.monitor.htfRefreshMinutes * MINUTE) return;
    for (const tf of this.cfg.analysis.timeframes) {
      if (tf.minutes === 15) continue;
      const c = await fetchRecent({ symbol: f.symbol, intervalMinutes: tf.minutes, bars: tf.bars, fetchImpl: this.fetch, now: this.now() });
      if (c.length > 50) f.htf[tf.minutes] = analyzeTimeframe(c, tf, this.cfg);
    }
    f.htfAt = this.now();
  }

  ensureOrbDay(f, atMs) {
    const orb = this.N.orb;
    const ds = localDate(atMs, orb.sessionTimeZone);
    if (f.orbDate === ds) return;
    f.orbDate = ds;
    const session = nySession(ds, orb, this.N.nyseHolidays);
    if (orb.onlyNyseTradingDays && !session.tradingDay) {
      f.orb = null;
      f.sessionInfo = { ...session, note: 'Dia sem pregão regular na NYSE (fim de semana ou feriado)' };
      return;
    }
    const pd = previousDayLevels(f.candles, session.open, orb.previousDay, orb.sessionTimeZone, localDate);
    f.orb = new OrbDay({ symbol: f.symbol, session, pd, orb, shield: this.N.shield });
    f.sessionInfo = session;
  }

  replayDay(f) {
    const last = f.candles[f.candles.length - 1];
    if (!last) return;
    this.ensureOrbDay(f, last.closeTime);
    if (!f.orb) return this.updatePanel(f);
    const atr = atrSeries(f.candles, this.N.orb.atrLen);
    f.candles.forEach((c, i) => {
      if (c.openTime < f.orb.session.open) return;
      for (const e of f.orb.step(c, { atr: atr[i], prev: f.candles[i - 1], htf: this.htfStates(f) })) this.dedupe.isNew(e); // marca como visto, sem notificar
    });
    this.updatePanel(f);
  }

  htfStates(f) {
    return { daily: f.htf[1440]?.structure.state, h4: f.htf[240]?.structure.state };
  }

  /** Processa um candle de 15m que acabou de fechar. */
  async onClosedCandle(symbol, c) {
    const f = this.feeds[symbol];
    if (!f) return [];
    const { added, gap } = f.add(c);
    if (!added) return [];
    if (gap) {
      try {
        f.insertMany(await fetchKlines({ symbol, intervalMinutes: 15, startTime: gap.from, endTime: gap.to, fetchImpl: this.fetch, now: this.now() }));
      } catch (e) {
        await this.emit(f, { type: ALERT.DADOS, symbol, strategy: 'Monitoramento', tf: '15m', time: this.now(), candleOpen: gap.from, price: c.close, text: `Faltam candles entre ${new Date(gap.from).toISOString()} e ${new Date(gap.to).toISOString()} e a recuperação falhou (${e.message})` });
      }
    }
    this.staleAlerted.delete(symbol);
    await this.refreshHtf(f).catch(() => {});
    const prevDate = f.orbDate;
    this.ensureOrbDay(f, c.closeTime);
    const out = [];
    if (f.orb) {
      if (prevDate !== f.orbDate) this.replayDay(f); // dia novo: reconstrói
      else {
        const atr = atrSeries(f.candles, this.N.orb.atrLen);
        const i = f.candles.findIndex((x) => x.openTime === c.openTime);
        for (const e of f.orb.step(c, { atr: atr[i], prev: f.candles[i - 1], htf: this.htfStates(f) })) out.push(e);
      }
    }
    for (const e of out) await this.emit(f, e);
    this.updatePanel(f);
    this.saveState();
    return out;
  }

  async emit(f, e) {
    if (!this.dedupe.isNew(e)) return;
    const acct = this.journal.account();
    let sizing = null;
    if (e.plan && acct.capital) {
      sizing = sizePlan({ capital: acct.capital, entry: e.plan.entry, stop: e.plan.stop, target: e.plan.target, shield: this.N.shield, exchange: f.exchange });
      const lim = limitsStatus({ trades: acct.trades, capital: acct.capital, shield: this.N.shield, now: this.now() });
      if (e.type === ALERT.COMPRA && (!sizing.viable || !lim.allOk)) {
        e = { ...e, type: ALERT.RISCO, blocks: [...(sizing.viable ? [] : [sizing.reason]), ...lim.checks.filter((x) => !x.ok).map((x) => `Limite: ${x.label}`)] };
        e.text = `Setup bloqueado pelo Neon Shield: ${e.blocks.join('; ')}.`;
      }
    }
    const ctx = this.context(f);
    const msg = formatAlert(e, { userTz: this.N.userTimeZone, nyTz: this.N.orb.sessionTimeZone, context: ctx, sizing });
    this.journal.logAlert({ ...e, sizing, context: ctx });
    if ([ALERT.ALVO, ALERT.STOP].includes(e.type) || (e.type === ALERT.SAIDA && e.exit != null)) {
      const p = e.plan;
      const r = (e.exit - p.entry) / (p.entry - p.stop);
      this.journal.logHypothetical({ symbol: e.symbol, time: e.time, entry: p.entry, stop: p.stop, target: p.target, exit: e.exit, result: e.type, rBruto: r });
    }
    this.log('\n' + msg);
    try {
      const t = await this.telegram(msg);
      if (t.sent === false && t.reason !== 'Telegram não configurado') this.log(`Telegram falhou: ${t.status}`);
    } catch (err) {
      this.log(`Telegram falhou: ${err.message}`);
    }
    f.lastAlerts = [{ type: e.type, time: e.time, text: e.text }, ...(f.lastAlerts || [])].slice(0, 10);
    if (e.pattern) f.lastPattern = e.pattern;
    if (e.plan) f.lastRR = e.plan.rr;
  }

  context(f) {
    const byTf = [...Object.values(f.htf)];
    if (f.candles.length > 300) byTf.push(analyzeTimeframe(f.candles.slice(-1500), this.cfg.analysis.timeframes.find((x) => x.minutes === 15), this.cfg));
    return classify(byTf.sort((a, b) => b.tf.minutes - a.tf.minutes), f.orb?.state);
  }

  updatePanel(f) {
    const ctx = this.context(f);
    const label = (m) => f.htf[m]?.structure.label || '—';
    f.panel = {
      symbol: f.symbol,
      price: f.candles.at(-1)?.close,
      candleTime: f.candles.at(-1)?.closeTime,
      semanal: label(10080),
      diario: label(1440),
      h4: label(240),
      h1: label(60),
      m15: ctx.evidence.find((x) => x.startsWith('15m')) || '—',
      condicao: ctx.condition,
      evidencias: ctx.evidence,
      conflitos: ctx.conflicts,
      estrategia: f.orb ? f.orb.state : f.sessionInfo?.note || '—',
      niveis: f.orb ? { orh: f.orb.orh, orl: f.orb.orl, pdh: f.orb.pd?.high, pdl: f.orb.pd?.low } : null,
      sessao: f.sessionInfo ? { abertura: f.sessionInfo.open, fimFaixa: f.sessionInfo.rangeEnd, validade: f.sessionInfo.validUntil } : null,
      ultimoPadrao: f.lastPattern || null,
      rr: f.lastRR ?? null,
      ultimosAlertas: f.lastAlerts || [],
      faltando: f.missingCount(),
    };
  }

  /** A cada 30 s: detecta dados desatualizados e, sem WebSocket, busca candles novos por REST. */
  async tick() {
    for (const f of Object.values(this.feeds)) {
      const last = f.candles.at(-1);
      const age = last ? this.now() - last.closeTime : Infinity;
      const wsQuiet = this.now() - this.lastMsgAt > this.N.monitor.heartbeatSeconds * 1000;
      if (wsQuiet || age > 16 * MINUTE) {
        try {
          const recent = await fetchRecent({ symbol: f.symbol, intervalMinutes: 15, bars: 8, fetchImpl: this.fetch, now: this.now() });
          for (const c of recent) await this.onClosedCandle(f.symbol, c);
        } catch {
          /* tratado abaixo como dado desatualizado */
        }
      }
      const age2 = f.candles.at(-1) ? this.now() - f.candles.at(-1).closeTime : Infinity;
      if (age2 > this.N.monitor.staleAfterMinutes * MINUTE && !this.staleAlerted.has(f.symbol)) {
        this.staleAlerted.add(f.symbol);
        await this.emit(f, { type: ALERT.DADOS, symbol: f.symbol, strategy: 'Monitoramento', tf: '15m', time: this.now(), candleOpen: Math.floor(this.now() / M15), price: f.candles.at(-1)?.close, text: `Sem candles novos há ${Math.round(age2 / MINUTE)} minutos. Nenhuma análise é válida até os dados voltarem.` });
      }
    }
    if (this.WS && (!this.ws || this.now() - this.lastMsgAt > this.N.monitor.heartbeatSeconds * 1000)) this.reconnect();
  }

  connect() {
    const streams = Object.keys(this.feeds).map((s) => `${s.toLowerCase()}@kline_15m`).join('/');
    const url = `${this.N.monitor.wsUrl.replace(/\/ws$/, '')}/stream?streams=${streams}`;
    const ws = new this.WS(url);
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 2000;
      this.lastMsgAt = this.now();
      this.log('WebSocket conectado.');
    };
    ws.onmessage = (m) => {
      this.lastMsgAt = this.now();
      try {
        const { data } = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString());
        const k = data?.k;
        if (!k || !k.x) return; // só candles fechados
        const c = { openTime: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, closeTime: k.T, takerBuyVolume: +k.V };
        this.onClosedCandle(k.s, c).catch((e) => this.log(`Erro ao processar candle: ${e.message}`));
      } catch {
        /* mensagem inválida: ignora */
      }
    };
    ws.onclose = () => {
      if (!this.closing) this.reconnect();
    };
    ws.onerror = () => {
      /* o onclose cuida da reconexão */
    };
  }

  reconnect() {
    if (this.closing || this.reconnecting) return;
    this.reconnecting = true;
    try {
      this.ws?.close();
    } catch {
      /* ignora */
    }
    this.ws = null;
    const wait = Math.min(this.backoff || 2000, 60_000);
    this.backoff = wait * 2;
    this.log(`Reconectando o WebSocket em ${Math.round(wait / 1000)} s…`);
    setTimeout(() => {
      this.reconnecting = false;
      this.connect();
    }, wait);
  }
}
