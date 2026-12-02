#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, ROOT } from './config.js';
import { MINUTE, DAY } from './candles.js';
import { fetchKlines, fetchRecent, fetchExchangeFilters, BinanceClient } from './binance.js';
import { Engine } from './engine.js';
import { PaperBroker } from './paperBroker.js';
import { LiveBroker } from './liveBroker.js';
import { runBacktest, regimes, byRegime } from './backtest.js';
import { terminalPanel, htmlReport, statusMarkdown, setCurrency } from './panel.js';

let CUR = 'US$'; // definido pelo config (currencySymbol) em main()

const args = process.argv.slice(2);
const cmd = args[0];
const has = (f) => args.includes(f);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};

const DIRS = { data: join(ROOT, 'data'), state: join(ROOT, 'state'), reports: join(ROOT, 'reports') };
for (const d of Object.values(DIRS)) mkdirSync(d, { recursive: true });
const STOP_FILE = join(ROOT, 'STOP');

const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);
const writeJson = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (x, d = 2) => Number(x).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

async function loadHistory(cfg, days) {
  const file = join(DIRS.data, `${cfg.symbol}-${cfg.intervalMinutes}m.json`);
  const now = Date.now();
  const start = now - days * DAY;
  let cached = readJson(file) || [];
  if (!cached.length || cached[0].openTime > start + cfg.intervalMinutes * MINUTE) {
    console.log(`Baixando ${days} dias de candles de ${cfg.intervalMinutes}m da Binance...`);
    cached = await fetchKlines({ symbol: cfg.symbol, intervalMinutes: cfg.intervalMinutes, startTime: start });
  } else {
    const more = await fetchKlines({ symbol: cfg.symbol, intervalMinutes: cfg.intervalMinutes, startTime: cached.at(-1).openTime + 1 });
    cached = cached.concat(more);
  }
  writeFileSync(file, JSON.stringify(cached));
  return cached.filter((c) => c.openTime >= start);
}

async function syncFilters(cfg) {
  try {
    cfg.exchange = { ...cfg.exchange, ...(await fetchExchangeFilters(cfg.symbol)) };
  } catch (e) {
    console.warn(`Não consegui ler os filtros da Binance (${e.message}); usando os do config.`);
  }
}

async function backtest(cfg) {
  const days = +opt('--days', cfg.backtest.days);
  await syncFilters(cfg);
  const candles = await loadHistory(cfg, days);
  const n = candles.length;
  const warm = cfg.backtest.warmupBars;
  const split = Math.floor(warm + (n - warm) * (cfg.backtest.devPct / 100));
  console.log(`${n} candles (${new Date(candles[0].openTime).toISOString().slice(0, 10)} → ${new Date(candles[n - 1].closeTime).toISOString().slice(0, 10)}). Rodando...`);

  const full = await runBacktest(candles, cfg);
  const dev = await runBacktest(candles, cfg, { range: [warm, split] });
  const val = await runBacktest(candles, cfg, { range: [split, n] });
  const months = regimes(candles, warm, n);
  const reg = byRegime(full.trades, months);

  const line = (name, r) =>
    `${name.padEnd(16)} ${String(r.metrics.trades).padStart(4)} op · acerto ${fmt(r.metrics.winRate, 1)}% · líquido ${CUR} ${fmt(r.metrics.net, 3)} (${fmt(r.metrics.netPct)}%) · PF ${r.metrics.profitFactor === Infinity ? '∞' : fmt(r.metrics.profitFactor)} · DD ${fmt(r.metrics.maxDrawdownPct)}% · B&H ${fmt(r.metrics.buyHoldPct)}%`;
  console.log(line('Tudo', full));
  console.log(line('Desenvolvimento', dev));
  console.log(line('Validação', val));
  console.log('Por regime de mercado (meses):', Object.entries(reg).map(([k, v]) => `${k}: ${v.months} meses, ${v.trades} op, ${CUR} ${fmt(v.pnl, 3)}`).join(' | '));
  const top = Object.entries(full.waitReasons).sort((a, b) => b[1] - a[1]).slice(0, 6);
  console.log('Motivos mais comuns para aguardar:');
  for (const [r, c] of top) console.log(`  ${String(c).padStart(6)}× ${r}`);

  const extra = `<section><h3>Por regime de mercado</h3><table><tr><th>Regime</th><th>Meses</th><th>Operações</th><th>Resultado</th></tr>
    ${Object.entries(reg).map(([k, v]) => `<tr><td>${k}</td><td>${v.months}</td><td>${v.trades}</td><td>${CUR} ${fmt(v.pnl, 3)}</td></tr>`).join('')}</table></section>
    <section><h3>Por que o bot aguardou (candles)</h3><table>${top.map(([r, c]) => `<tr><td>${r}</td><td>${c}</td></tr>`).join('')}</table></section>`;
  const html = htmlReport({
    title: `Backtest — ${cfg.symbol} ${cfg.intervalMinutes}m`,
    subtitle: `${days} dias · capital inicial ${CUR} ${cfg.initialCapital} · taxa ${cfg.risk.feePct}% + slippage ${cfg.risk.slipPct}% por lado · desenvolvimento = ${cfg.backtest.devPct}% iniciais`,
    analysis: full.last,
    metricSets: [
      { title: 'Tudo', metrics: full.metrics },
      { title: 'Desenvolvimento', metrics: dev.metrics },
      { title: 'Validação (fora da amostra)', metrics: val.metrics },
    ],
    extra,
    trades: full.trades,
  });
  const out = join(DIRS.reports, 'backtest.html');
  writeFileSync(out, html);
  writeJson(join(DIRS.reports, 'backtest.json'), { full: { ...full, last: undefined }, dev: dev.metrics, val: val.metrics, regimes: reg, months });
  console.log(`Relatório: ${out}`);
}

async function loop({ cfg, broker, mode }) {
  const statePath = join(DIRS.state, `${mode}-${cfg.symbol}.json`);
  const logPath = join(DIRS.state, `${mode}-${cfg.symbol}-decisoes.jsonl`);
  const panelPath = join(DIRS.reports, `painel-${mode}-${cfg.symbol}.html`); // local, fora do git
  const state = readJson(statePath);
  broker.restore(state?.broker);
  const engine = new Engine(cfg, broker);

  console.log('Aquecendo a leitura do mercado com o histórico recente...');
  const hist = await fetchRecent({ symbol: cfg.symbol, intervalMinutes: cfg.intervalMinutes, bars: 1500 });
  for (const c of hist) {
    const missed = state?.lastBar != null && c.openTime > state.lastBar;
    await engine.onCandle(c, { trading: false, manageExits: missed && mode === 'paper' });
  }
  if (state?.engine && state.engine.day === engine.day) engine.restore(state.engine);
  console.log(`Pronto. Modo: ${mode.toUpperCase()}. Aguardando o próximo candle de ${cfg.intervalMinutes}m fechar. (Ctrl+C para sair; "npm run kill" para parada de emergência)`);

  const save = () =>
    writeJson(statePath, { broker: broker.toJSON(), engine: engine.toJSON(), lastBar: engine.lastBarTime, last: engine.last, updatedAt: Date.now() });

  for (;;) {
    try {
      const recent = await fetchRecent({ symbol: cfg.symbol, intervalMinutes: cfg.intervalMinutes, bars: 6 });
      for (const c of recent.filter((x) => x.openTime > engine.lastBarTime)) {
        const stale = Date.now() - c.closeTime > cfg.safety.maxDataDelayBars * cfg.intervalMinutes * MINUTE;
        let r;
        try {
          r = await engine.onCandle(c, { kill: existsSync(STOP_FILE), stale });
        } catch (e) {
          console.error(`Erro ao executar no candle ${new Date(c.openTime).toISOString()}: ${e.message}`);
          continue;
        }
        console.log('\n' + terminalPanel(r, `PA Bot [${mode}]`));
        appendFileSync(logPath, JSON.stringify({ time: r.time, close: r.close, decision: r.decision, reason: r.reason, equity: r.equity }) + '\n');
        save();
        writeFileSync(
          panelPath,
          htmlReport({ title: `Painel — ${mode}`, subtitle: `Atualizado ${new Date().toLocaleString('pt-BR')}`, analysis: r, trades: broker.trades }),
        );
      }
    } catch (e) {
      console.error(`Falha de conexão (${e.message}). Tentando de novo em 30s; nenhuma ordem é enviada sem dados novos.`);
    }
    await sleep(20_000);
  }
}

/**
 * Uma "rodada" da simulação (para servidores agendados, ex.: GitHub Actions a cada 15 min):
 * carrega o estado salvo, reconstrói a leitura do mercado com o histórico, processa só os
 * candles fechados desde a última rodada, salva o estado e atualiza o painel. Depois sai.
 */
async function tick(cfg) {
  await syncFilters(cfg);
  // "nuvem" = rodadas agendadas (GitHub Actions); separado do estado da simulação contínua no PC
  const statePath = join(DIRS.state, `nuvem-${cfg.symbol}.json`);
  const logPath = join(DIRS.state, `nuvem-${cfg.symbol}-decisoes.jsonl`);
  const state = readJson(statePath);
  const broker = new PaperBroker({ cash: cfg.initialCapital, feePct: cfg.risk.feePct, slipPct: cfg.risk.slipPct });
  broker.restore(state?.broker);
  const engine = new Engine(cfg, broker);
  const hist = await fetchRecent({ symbol: cfg.symbol, intervalMinutes: cfg.intervalMinutes, bars: 1500 });
  if (hist.length < cfg.backtest.warmupBars) throw new Error(`Histórico curto demais (${hist.length} candles)`);
  const lastBar = state?.lastBar ?? hist.at(-2).openTime; // 1ª rodada: só o candle mais recente vale
  const kill = existsSync(STOP_FILE);
  let restored = false;
  let processed = 0;
  for (const c of hist) {
    if (c.openTime <= lastBar) {
      await engine.onCandle(c, { trading: false });
      continue;
    }
    if (!restored) {
      if (state?.engine && state.engine.day === engine.day) engine.restore(state.engine);
      restored = true;
    }
    const stale = Date.now() - c.closeTime > cfg.safety.maxDataDelayBars * cfg.intervalMinutes * MINUTE;
    const r = await engine.onCandle(c, { kill, stale });
    processed += 1;
    console.log(terminalPanel(r, 'PA Bot [simulação]'));
    appendFileSync(logPath, JSON.stringify({ time: r.time, close: r.close, decision: r.decision, reason: r.reason, equity: r.equity }) + '\n');
  }
  const last = processed ? engine.last : state?.last;
  const equity = broker.equity(hist.at(-1).close);
  writeJson(statePath, { broker: broker.toJSON(), engine: engine.toJSON(), lastBar: engine.lastBarTime, last, updatedAt: Date.now() });
  writeFileSync(join(DIRS.reports, 'STATUS.md'), statusMarkdown(last, { trades: broker.trades, equity, initialCapital: cfg.initialCapital, killOn: kill }));
  writeFileSync(join(DIRS.reports, 'painel-paper.html'), htmlReport({ title: 'Painel — simulação', subtitle: `Atualizado ${new Date().toLocaleString('pt-BR')}`, analysis: last, trades: broker.trades }));
  console.log(`Rodada concluída: ${processed} candle(s) novo(s). Patrimônio fictício ${CUR} ${fmt(equity, 4)}.`);
}

/** Servidor local só para abrir o painel gráfico (web/) no navegador. Não envia ordens. */
async function dashboard() {
  const { createServer } = await import('node:http');
  const { extname, normalize, sep } = await import('node:path');
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8' };
  const port = +opt('--port', 8080);
  createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') {
      res.writeHead(302, { Location: '/web/' });
      return res.end();
    }
    const file = normalize(join(ROOT, url.endsWith('/') ? url + 'index.html' : url));
    if (!file.startsWith(ROOT + sep) || !existsSync(file)) {
      res.writeHead(404);
      return res.end('não encontrado');
    }
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(readFileSync(file));
  }).listen(port, '127.0.0.1', () => console.log(`Painel em http://localhost:${port}/web/  (Ctrl+C para parar)`));
}

async function main() {
  const cfg = loadConfig(opt('--config'));
  CUR = cfg.currencySymbol || 'US$';
  setCurrency(CUR);
  if (cmd === 'dashboard') return dashboard();
  if (cmd === 'backtest') return backtest(cfg);
  if (cmd === 'tick') return tick(cfg);

  if (cmd === 'paper') {
    await syncFilters(cfg);
    const broker = new PaperBroker({ cash: cfg.initialCapital, feePct: cfg.risk.feePct, slipPct: cfg.risk.slipPct });
    return loop({ cfg, broker, mode: 'paper' });
  }

  if (cmd === 'live') {
    const mainnet = /api\.binance\.com/.test(cfg.live.baseUrl);
    const problems = [];
    if (!cfg.live.enabled) problems.push('live.enabled está false no config.json');
    if (!has('--confirm-live')) problems.push('faltou o argumento --confirm-live');
    if (mainnet && !has('--mainnet')) problems.push('baseUrl aponta para a Binance REAL: é preciso também --mainnet');
    if (!process.env.BINANCE_API_KEY || !process.env.BINANCE_API_SECRET) problems.push('faltam BINANCE_API_KEY / BINANCE_API_SECRET no ambiente');
    if (problems.length) {
      console.error('Modo real BLOQUEADO:\n - ' + problems.join('\n - '));
      process.exit(1);
    }
    await syncFilters(cfg);
    const client = new BinanceClient({ apiKey: process.env.BINANCE_API_KEY, apiSecret: process.env.BINANCE_API_SECRET, baseUrl: cfg.live.baseUrl });
    const broker = new LiveBroker({ client, symbol: cfg.symbol, exchange: cfg.exchange, safety: cfg.safety, quote: cfg.quoteAsset });
    await broker.refreshBalances();
    console.log(`Conectado em ${cfg.live.baseUrl}. Saldo: ${broker.bal.quote} ${cfg.quoteAsset}, ${broker.bal.base} BTC.`);
    return loop({ cfg, broker, mode: mainnet ? 'live' : 'testnet' });
  }

  if (cmd === 'kill') {
    if (has('--off')) {
      if (existsSync(STOP_FILE)) unlinkSync(STOP_FILE);
      return console.log('Parada de emergência DESLIGADA. O bot volta a poder abrir posições.');
    }
    writeFileSync(STOP_FILE, new Date().toISOString());
    return console.log('Parada de emergência LIGADA: nenhuma nova entrada; posição aberta será encerrada no próximo candle. Para desligar: node src/cli.js kill --off');
  }

  if (cmd === 'status') {
    let found = 0;
    for (const mode of ['paper', 'nuvem', 'testnet', 'live']) {
      const s = readJson(join(DIRS.state, `${mode}-${cfg.symbol}.json`));
      if (!s) continue;
      found += 1;
      console.log(terminalPanel(s.last, `PA Bot [${mode} · ${cfg.symbol}]`));
      console.log(`Operações registradas: ${s.broker.trades.length} · atualizado ${new Date(s.updatedAt).toLocaleString('pt-BR')}\n`);
    }
    if (!found) console.log(`Ainda não há análise salva para ${cfg.symbol}: o bot salva a primeira quando fechar um candle de ${cfg.intervalMinutes} min rodando.`);
    if (existsSync(STOP_FILE)) console.log('⚠ Parada de emergência LIGADA.');
    return;
  }

  console.log(`Uso:
  node src/cli.js backtest [--days 365]   Testa a estratégia no histórico da Binance e gera reports/backtest.html
  node src/cli.js paper                   Roda ao vivo com dinheiro fictício (preços reais da Binance)
  node src/cli.js status                  Mostra a última decisão salva
  node src/cli.js kill [--off]            Liga/desliga a parada de emergência
  node src/cli.js live --confirm-live     Modo real (bloqueado por padrão; veja o README)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
