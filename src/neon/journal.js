// NEON JOURNAL — registra alertas, resultados HIPOTÉTICOS dos sinais e operações REAIS confirmadas por você.
// Um alerta nunca vira operação sozinho: posição real só existe depois de `neon trade abrir ...`.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

export class Journal {
  constructor(dir) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.paths = {
      alerts: join(dir, 'alertas.jsonl'),
      hypo: join(dir, 'sinais-hipoteticos.jsonl'),
      account: join(dir, 'conta.json'),
    };
  }

  readJsonl(p) {
    if (!existsSync(p)) return [];
    return readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }

  logAlert(e) {
    appendFileSync(this.paths.alerts, JSON.stringify(e) + '\n');
  }

  alerts() {
    return this.readJsonl(this.paths.alerts);
  }

  /** Resultado hipotético de um sinal (simulação; nunca misturado com operações reais). */
  logHypothetical(r) {
    appendFileSync(this.paths.hypo, JSON.stringify(r) + '\n');
  }

  hypotheticals() {
    return this.readJsonl(this.paths.hypo);
  }

  account() {
    if (!existsSync(this.paths.account)) return { capital: null, currency: 'USDT', trades: [] };
    return JSON.parse(readFileSync(this.paths.account, 'utf8'));
  }

  saveAccount(a) {
    writeFileSync(this.paths.account, JSON.stringify(a, null, 2));
  }

  setCapital(value, currency) {
    const a = this.account();
    a.capital = value;
    a.currency = currency || a.currency;
    a.capitalUpdatedAt = Date.now();
    this.saveAccount(a);
    return a;
  }

  /** Registra uma operação REAL que você executou manualmente. */
  openTrade({ symbol, price, qty, stop, target, note, now = Date.now() }) {
    const a = this.account();
    if (a.trades.some((t) => t.status === 'aberta')) throw new Error('Já existe uma posição real aberta registrada (máx. 1)');
    if (!(stop < price)) throw new Error('Toda operação precisa de stop abaixo do preço de entrada');
    const t = { id: `op-${now}`, symbol, entry: price, qty, stop, target: target ?? null, note: note || '', openTime: now, status: 'aberta' };
    a.trades.push(t);
    this.saveAccount(a);
    return t;
  }

  closeTrade({ price, fees = 0, now = Date.now() }) {
    const a = this.account();
    const t = a.trades.find((x) => x.status === 'aberta');
    if (!t) throw new Error('Nenhuma posição real aberta registrada');
    t.exit = price;
    t.closeTime = now;
    t.fees = fees;
    t.pnl = (price - t.entry) * t.qty - fees;
    t.status = 'fechada';
    if (a.capital != null) a.capital += t.pnl;
    this.saveAccount(a);
    return t;
  }
}
