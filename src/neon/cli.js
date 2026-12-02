#!/usr/bin/env node
// NEON SNAKE AI — copiloto de análise. A inteligência analisa, o conhecimento evolui, o humano decide.
// Não existe nenhum comando de compra ou venda aqui: tudo é análise, alerta, diário e estudo.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, ROOT } from '../config.js';
import { DAY } from '../candles.js';
import { fetchKlines, fetchRecent, fetchExchangeFilters } from '../marketData.js';
import { analyzeTimeframe } from '../analysis/index.js';
import { runOrbBacktest, groupBy, monthRegimes } from './backtest.js';
import { Monitor } from './monitor.js';
import { Journal } from './journal.js';
import { limitsStatus } from './shield.js';
import { exercise } from './mentor.js';
import { nySession, fmtTime, localDate } from './time.js';

const args = process.argv.slice(2);
const cmd = args[0];
const sub = args[1];
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : d;
};
const has = (n) => args.includes(n);
const DIR = join(ROOT, 'state', 'neon');
const DATA = join(ROOT, 'data');
mkdirSync(DATA, { recursive: true });
const f2 = (x, d = 2) => (x == null || Number.isNaN(x) ? '—' : Number(x).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));

async function history(symbol, days) {
  const file = join(DATA, `${symbol}-15m.json`);
  const start = Date.now() - days * DAY;
  let c = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  if (!c.length || c[0].openTime > start + 15 * 60_000) c = await fetchKlines({ symbol, intervalMinutes: 15, startTime: start });
  else c = c.concat(await fetchKlines({ symbol, intervalMinutes: 15, startTime: c.at(-1).openTime + 1 }));
  writeFileSync(file, JSON.stringify(c));
  return c.filter((x) => x.openTime >= start);
}

async function backtest(cfg) {
  const N = cfg.neon;
  const symbols = opt('--symbols', N.symbols.join(',')).split(',');
  const days = +opt('--days', N.backtest.days);
  const results = [];
  for (const s of symbols) {
    process.stdout.write(`Baixando ${days} dias de ${s} (15m)… `);
    const candles = await history(s, days + 3);
    const exchange = { ...cfg.exchange, ...(await fetchExchangeFilters(s)) };
    const r = runOrbBacktest(candles, cfg, { symbol: s, exchange });
    r.regimes = monthRegimes(candles);
    const split = candles[Math.floor(candles.length * (N.backtest.devPct / 100))].openTime;
    r.dev = r.trades.filter((t) => t.entryTime < split);
    r.val = r.trades.filter((t) => t.entryTime >= split);
    r.split = split;
    results.push(r);
    console.log(`${r.metrics.trades} operações`);
  }
  const all = results.flatMap((r) => r.trades);
  const line = (name, m) => `${name.padEnd(10)} ${String(m.trades).padStart(3)} op · acerto ${f2(m.winRate, 1)}% · PF ${m.profitFactor === Infinity ? '∞' : f2(m.profitFactor)} · média ${f2(m.expectancyR)} R · líquido ${f2(m.net)} USDT (${f2(m.netPct)}%) · DD ${f2(m.maxDrawdownPct)}% · maior seq. perdas ${m.maxLossStreak}`;
  console.log('\nResultado por ativo (capital simulado de', N.backtest.capital, 'USDT cada):');
  for (const r of results) console.log(line(r.symbol, r.metrics));
  const sumR = (ts) => ts.reduce((a, t) => a + (t.rMultiple ?? 0), 0);
  const devAll = results.flatMap((r) => r.dev);
  const valAll = results.flatMap((r) => r.val);
  console.log(`\nDesenvolvimento: ${devAll.length} op, soma ${f2(sumR(devAll))} R · Validação (fora da amostra): ${valAll.length} op, soma ${f2(sumR(valAll))} R`);
  const byHour = groupBy(all, (t) => `${String(t.nyHour).padStart(2, '0')}h NY`);
  console.log('Por horário de entrada:', Object.entries(byHour).sort().map(([k, v]) => `${k}: ${v.n} op, ${f2(v.somaR)} R`).join(' | '));
  const byRegime = groupBy(all, (t) => results.find((r) => r.symbol === t.symbol).regimes[t.date.slice(0, 7)] || '?');
  console.log('Por condição de mercado (mês do ativo):', Object.entries(byRegime).map(([k, v]) => `${k}: ${v.n} op, ${f2(v.somaR)} R`).join(' | '));
  const counts = results.reduce((a, r) => {
    for (const [k, v] of Object.entries(r.counts)) {
      if (typeof v === 'number') a[k] = (a[k] || 0) + v;
      else for (const [kk, vv] of Object.entries(v)) a.bloqueados[kk] = (a.bloqueados[kk] || 0) + vv;
    }
    return a;
  }, { bloqueados: {} });
  console.log('Funil:', JSON.stringify(counts));
  const out = { geradoEm: new Date().toISOString(), days, capital: N.backtest.capital, parametros: N.orb, custos: N.shield, resultados: results.map((r) => ({ symbol: r.symbol, metrics: r.metrics, counts: r.counts, dev: r.dev.length, val: r.val.length, devR: sumR(r.dev), valR: sumR(r.val), split: r.split, from: r.from, to: r.to })), porHorario: byHour, porCondicao: byRegime, funil: counts, operacoes: all };
  mkdirSync(join(ROOT, 'reports'), { recursive: true });
  writeFileSync(join(ROOT, 'reports', 'neon-backtest.json'), JSON.stringify(out, null, 2));
  console.log('\nDetalhes: reports/neon-backtest.json');
}

async function status(cfg) {
  const st = existsSync(join(DIR, 'estado.json')) ? JSON.parse(readFileSync(join(DIR, 'estado.json'), 'utf8')) : null;
  const j = new Journal(DIR);
  const a = j.account();
  const tz = cfg.neon.userTimeZone;
  const today = localDate(Date.now(), cfg.neon.orb.sessionTimeZone);
  const s = nySession(today, cfg.neon.orb, cfg.neon.nyseHolidays);
  console.log(`Sessão de NY hoje (${today}): ${s.tradingDay ? `abertura ${fmtTime(s.open, tz)} · faixa até ${fmtTime(s.rangeEnd, tz)} · novas oportunidades até ${fmtTime(s.validUntil, tz)} (horário de Brasília)` : 'sem pregão regular (fim de semana/feriado)'}`);
  if (!st?.panel) console.log('O monitor ainda não rodou. Use: node src/neon/cli.js monitor');
  else for (const p of Object.values(st.panel).filter(Boolean)) {
    console.log(`\n━━ ${p.symbol} · ${f2(p.price)} · ${p.condicao}`);
    console.log(`Semanal: ${p.semanal} | Diário: ${p.diario} | 4h: ${p.h4} | 1h: ${p.h1}`);
    console.log(`Estratégia NY: ${p.estrategia}${p.niveis ? ` · ORH ${f2(p.niveis.orh)} ORL ${f2(p.niveis.orl)} PDH ${f2(p.niveis.pdh)} PDL ${f2(p.niveis.pdl)}` : ''}`);
    if (p.conflitos?.length) console.log(`Conflitos: ${p.conflitos.join('; ')}`);
    for (const x of p.ultimosAlertas.slice(0, 3)) console.log(`  · ${fmtTime(x.time, tz)} ${x.type}: ${x.text}`);
  }
  console.log(`\nCapital informado: ${a.capital == null ? 'não informado (use: neon capital <valor>)' : `${f2(a.capital)} ${a.currency}`}`);
  if (a.capital) {
    const lim = limitsStatus({ trades: a.trades, capital: a.capital, shield: cfg.neon.shield });
    for (const c of lim.checks) console.log(`  ${c.ok ? '✔' : '✘'} ${c.label}`);
  }
  const hyp = j.hypotheticals();
  console.log(`Sinais simulados encerrados: ${hyp.length} (resultados HIPOTÉTICOS, separados das operações reais)`);
  console.log(`Operações reais registradas por você: ${a.trades.length}`);
}

async function exercicio(cfg) {
  const minutes = +opt('--tf', 240);
  const tf = cfg.analysis.timeframes.find((x) => x.minutes === minutes);
  const sym = opt('--par', 'BTCUSDT');
  const c = await fetchRecent({ symbol: sym, intervalMinutes: minutes, bars: tf.bars });
  const qs = exercise(analyzeTimeframe(c, tf, cfg));
  console.log(`Exercício com dados reais de ${sym} (${tf.label}). Responda no caderno antes de olhar a resposta.\n`);
  qs.forEach((q, i) => console.log(`${i + 1}) ${q.pergunta}${q.opcoes.length ? `\n   Opções: ${q.opcoes.join(' / ')}` : ''}`));
  console.log('\n—— Respostas ——');
  qs.forEach((q, i) => console.log(`${i + 1}) ${q.resposta}. ${q.explicacao}`));
}

async function main() {
  const cfg = loadConfig(opt('--config'));
  const j = new Journal(DIR);
  if (cmd === 'monitor') {
    const m = new Monitor(cfg, { dir: DIR });
    await m.start({ useWebSocket: !has('--rest') });
    process.on('SIGINT', () => {
      m.stop();
      process.exit(0);
    });
    return;
  }
  if (cmd === 'backtest') return backtest(cfg);
  if (cmd === 'status') return status(cfg);
  if (cmd === 'exercicio') return exercicio(cfg);
  if (cmd === 'capital') {
    const a = j.setCapital(+sub, opt('--moeda', 'USDT'));
    return console.log(`Capital registrado: ${f2(a.capital)} ${a.currency}. Usado só para calcular tamanho de posição e limites.`);
  }
  if (cmd === 'trade' && sub === 'abrir') {
    const t = j.openTrade({ symbol: opt('--par', 'BTCUSDT'), price: +opt('--preco'), qty: +opt('--qtd'), stop: +opt('--stop'), target: opt('--alvo') ? +opt('--alvo') : null, note: opt('--nota', '') });
    return console.log(`Operação REAL registrada (você executou manualmente): ${t.symbol} ${t.qty} a ${f2(t.entry)}, stop ${f2(t.stop)}.`);
  }
  if (cmd === 'trade' && sub === 'fechar') {
    const t = j.closeTrade({ price: +opt('--preco'), fees: +opt('--taxas', 0) });
    return console.log(`Operação encerrada: resultado ${f2(t.pnl)} (${t.pnl >= 0 ? 'ganho' : 'perda'}).`);
  }
  console.log(`NEON SNAKE AI — comandos:
  node src/neon/cli.js monitor [--rest]          Monitora (WebSocket + REST) e envia alertas. Não executa ordens.
  node src/neon/cli.js status                     Estado atual, sessão de NY de hoje e limites de risco
  node src/neon/cli.js backtest [--symbols BTCUSDT,ETHUSDT] [--days 365]
  node src/neon/cli.js capital 35 --moeda USDT    Informa seu capital (para tamanho de posição)
  node src/neon/cli.js trade abrir --par BTCUSDT --preco 60000 --qtd 0.0002 --stop 59500 [--alvo 61000]
  node src/neon/cli.js trade fechar --preco 60500 [--taxas 0.02]
  node src/neon/cli.js exercicio [--tf 240] [--par BTCUSDT]`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
