// NEON CORE — formato das notificações, deduplicação por mudança de estado e canais (terminal, arquivo, Telegram).
import { ALERT } from './orb.js';
import { explain } from './mentor.js';
import { fmtTime } from './time.js';

const f = (x) => (x == null ? '—' : Number(x).toLocaleString('pt-BR', { maximumFractionDigits: x < 10 ? 4 : 2 }));
const pair = (s) => s.replace(/(USDT|USDC|BRL)$/, '/$1');
const ICON = {
  [ALERT.MONITORANDO]: '👀', [ALERT.ATENCAO]: '⚠️', [ALERT.ROMPIMENTO]: '💥', [ALERT.RETESTE]: '🔁', [ALERT.COMPRA]: '🟢',
  [ALERT.SAIDA]: '🟠', [ALERT.PRESSAO]: '🔴', [ALERT.AGUARDAR]: '⏸️', [ALERT.INVALIDADO]: '❌', [ALERT.RISCO]: '🛡️',
  [ALERT.ALVO]: '🎯', [ALERT.STOP]: '🛑', [ALERT.DADOS]: '📡',
};

/** Mensagem completa (texto simples, serve para terminal e Telegram). */
export function formatAlert(e, { userTz = 'America/Sao_Paulo', nyTz = 'America/New_York', context, sizing } = {}) {
  const L = [];
  L.push(`${ICON[e.type] || '•'} ${e.type} — ${pair(e.symbol)}`);
  L.push(`🕒 ${fmtTime(e.time, userTz)} (Brasília) · ${fmtTime(e.time, nyTz)} (Nova York)`);
  L.push(`💲 Preço observado: ${f(e.price)} · Fonte: Binance Spot (dados públicos), candle de ${e.tf} fechado`);
  L.push(`📐 Estratégia: ${e.strategy}`);
  if (context) L.push(`🧭 Tendência predominante: ${context.predominant}${context.conflicts?.length ? ` · Conflitos: ${context.conflicts.join('; ')}` : ''}`);
  L.push(`📝 ${e.text}`);
  if (e.pattern) L.push(`🕯️ Padrão técnico: ${e.pattern}`);
  if (e.evidenceFor?.length) L.push(`✅ A favor: ${e.evidenceFor.join('; ')}`);
  if (e.evidenceAgainst?.length) L.push(`⚠️ Contra: ${e.evidenceAgainst.join('; ')}`);
  if (e.plan && (e.type === ALERT.COMPRA || e.type === ALERT.RISCO)) {
    const p = e.plan;
    L.push(`🎯 Entrada possível: ${f(p.entry)} · Stop Loss: ${f(p.stop)} · Take Profit: ${f(p.target)}`);
    L.push(`⚖️ R:R após custos: ${p.rr.toFixed(2).replace(".", ",")}`);
    if (sizing) {
      L.push(sizing.viable
        ? `📦 Tamanho máximo estimado: ${sizing.qty} (${f(sizing.notional)}) · Risco ${f(sizing.riskMoney)} (${sizing.riskPctOfCapital.toFixed(2).replace(".", ",")}% do capital) · Custos estimados ${f(sizing.costs)}`
        : `📦 Operação NÃO viável com o capital informado: ${sizing.reason}`);
    } else L.push('📦 Informe seu capital (neon capital <valor>) para calcular o tamanho da posição e os custos.');
    L.push(`🚫 Invalidação: ${p.invalidation}`);
    L.push(`⏳ Validade: até ${fmtTime(p.validUntil, userTz)} (Brasília)`);
  }
  const m = explain(e);
  if (m) {
    L.push('📚 Neon Mentor:');
    L.push(`• O que aconteceu? ${m.aconteceu}`);
    L.push(`• Por quê? ${m.porque}`);
    L.push(`• O que significa? ${m.significa}`);
    L.push(`• Conceito: ${m.conceito}`);
    L.push(`• Bom ou ruim? ${m.bomRuim}`);
    L.push(`• O que observar agora: ${m.proximo}`);
    if (m.invalida && m.invalida !== '—') L.push(`• Perde a validade se: ${m.invalida}`);
    L.push(`• Segundo a estratégia: ${m.decisao}`);
  }
  L.push('⚠️ Sinal técnico experimental, não é garantia de lucro. A decisão e a execução são exclusivamente manuais.');
  return L.join('\n');
}

/** Só deixa passar alertas que mudam o estado (nada repetido a cada atualização). */
export class Deduper {
  constructor(seen = []) {
    this.seen = new Set(seen);
  }

  key(e) {
    return [e.symbol, e.candleOpen ?? e.time, e.type, e.level ?? '', e.dir ?? ''].join('|');
  }

  isNew(e) {
    const k = this.key(e);
    if (this.seen.has(k)) return false;
    this.seen.add(k);
    return true;
  }

  toJSON() {
    return [...this.seen].slice(-2000);
  }
}

/** Telegram (opcional): precisa de TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID no ambiente. */
export async function sendTelegram(text, { token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.TELEGRAM_CHAT_ID, fetchImpl = fetch } = {}) {
  if (!token || !chatId) return { sent: false, reason: 'Telegram não configurado' };
  const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  return { sent: res.ok, status: res.status };
}
