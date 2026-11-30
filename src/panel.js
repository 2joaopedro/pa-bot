const fmt = (x, d = 2) => (x == null || Number.isNaN(x) ? '—' : Number(x).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const dt = (t) => (t ? new Date(t).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** Símbolo da moeda de cotação nos painéis (ex.: "R$" para BTC/BRL, "US$" para BTC/USDT). */
let CUR = 'US$';
export function setCurrency(symbol) {
  CUR = symbol || 'US$';
}

/** Painel no terminal para a última análise. */
export function terminalPanel(a, title = 'PA Bot') {
  if (!a) return `${title}: ainda sem análise (aguardando o próximo candle fechado)`;
  const L = [];
  L.push(`━━━ ${title} · ${dt(a.time)} · BTC ${fmt(a.close)} ━━━`);
  L.push(`Decisão: ${a.decision}  —  ${a.reason}`);
  L.push(`Mercado 15m: ${a.market.base} | ` + a.market.context.map((x) => `${x.minutes / 60}h: ${x.label}`).join(' | '));
  L.push(`Suporte ${fmt(a.support)} · Resistência ${fmt(a.resistance)} · Padrão: ${a.pattern || 'nenhum'}`);
  for (const c of [...a.gates, ...a.conditions]) L.push(`  ${c.ok ? '✔' : '✘'} ${c.label}`);
  const p = a.plan;
  L.push(`Plano: entrada ${fmt(p.entry)} · stop ${fmt(p.stop)} · alvo ${fmt(p.tp)} · qtd ${p.qty} BTC`);
  L.push(`Risco ${CUR} ${fmt(p.riskFin, 3)} · retorno ${CUR} ${fmt(p.retFin, 3)} · custos ${CUR} ${fmt(p.costs, 3)}`);
  L.push(`Hoje: ${a.risk.tradesDay} entradas · ${a.risk.lossStreak} perdas seguidas · P&L ${fmt(a.risk.dayPnLPct)}% · Patrimônio ${CUR} ${fmt(a.equity)}`);
  if (a.position) L.push(`Posição: ${a.position.qty} BTC a ${fmt(a.position.entry)} · stop ${fmt(a.position.stop)} · alvo ${fmt(a.position.tp)}`);
  return L.join('\n');
}

/** Painel em Markdown (o GitHub mostra formatado ao abrir o arquivo). */
export function statusMarkdown(a, { trades = [], equity, initialCapital, mode = 'simulação', updatedAt = Date.now(), killOn = false } = {}) {
  const L = [`# PA Bot — painel (${mode})`, '', `Atualizado: ${dt(updatedAt)} (horário de Brasília)`, ''];
  if (killOn) L.push('> ⚠ **Parada de emergência LIGADA** (arquivo `STOP` no repositório).', '');
  if (!a) return L.concat('Ainda sem análise: aguardando o próximo candle de 15m fechar.').join('\n');
  const net = equity - initialCapital;
  L.push(`## ${a.decision} — ${a.reason}`, '');
  L.push(`Candle de ${dt(a.time)} · BTC **${fmt(a.close)}** · Patrimônio fictício **${CUR} ${fmt(equity, 4)}** (${net >= 0 ? '+' : ''}${fmt(net, 4)})`, '');
  L.push('| Contexto | Leitura |', '|---|---|', `| 15m | ${a.market.base} |`);
  for (const x of a.market.context) L.push(`| ${x.minutes / 60}h | ${x.label} |`);
  L.push(`| Suporte | ${fmt(a.support)} |`, `| Resistência | ${fmt(a.resistance)} |`, `| Padrão de candle | ${a.pattern || 'nenhum'} |`, '');
  L.push('### Condições', '');
  for (const c of [...a.gates, ...a.conditions]) L.push(`- ${c.ok ? '✅' : '❌'} ${c.label}`);
  const p = a.plan;
  L.push('', '### Plano (se entrasse agora)', '', `Entrada ${fmt(p.entry)} · Stop ${fmt(p.stop)} · Alvo ${fmt(p.tp)} · ${p.qty} BTC · Risco ${CUR} ${fmt(p.riskFin, 3)} · Retorno ${CUR} ${fmt(p.retFin, 3)} · Custos ${CUR} ${fmt(p.costs, 3)}`, '');
  if (a.position) L.push(`**Posição aberta:** ${a.position.qty} BTC a ${fmt(a.position.entry)} · stop ${fmt(a.position.stop)} · alvo ${fmt(a.position.tp)}`, '');
  L.push(`### Operações (${trades.length})`, '');
  if (!trades.length) L.push('Nenhuma ainda.');
  else {
    L.push('| Entrada | Saída | Preço entrada | Preço saída | Resultado | Motivo |', '|---|---|---|---|---|---|');
    for (const t of trades.slice(-30).reverse()) L.push(`| ${dt(t.entryTime)} | ${dt(t.exitTime)} | ${fmt(t.entry)} | ${fmt(t.exit)} | ${CUR} ${fmt(t.pnl, 4)} | ${t.reason} |`);
  }
  L.push('', '_Hipótese experimental, dinheiro fictício. Não é recomendação de investimento._');
  return L.join('\n');
}

function metricsTable(title, m) {
  const pf = m.profitFactor === Infinity ? '∞' : fmt(m.profitFactor);
  const rows = [
    ['Operações', m.trades],
    ['Taxa de acerto', `${fmt(m.winRate, 1)}% (${m.wins}/${m.trades})`],
    ['Lucro/prejuízo líquido', `${CUR} ${fmt(m.net, 3)} (${fmt(m.netPct)}%)`],
    ['Profit factor', pf],
    ['Expectativa por operação', `${CUR} ${fmt(m.expectancy, 4)} (${fmt(m.expectancyR)} R)`],
    ['Drawdown máximo', `${CUR} ${fmt(m.maxDrawdown, 3)} (${fmt(m.maxDrawdownPct)}%)`],
    ['Custos (taxas)', `${CUR} ${fmt(m.fees, 3)}`],
    ['Maior sequência de perdas', m.maxLossStreak],
    ['Só comprar e segurar', `${fmt(m.buyHoldPct)}%`],
  ];
  return `<section><h3>${esc(title)}</h3><table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table></section>`;
}

function analysisBlock(a) {
  if (!a) return '<p>Sem análise ainda.</p>';
  const checks = [...a.gates, ...a.conditions]
    .map((c) => `<li class="${c.ok ? 'ok' : 'no'}"><span>${c.ok ? '✔' : '✘'}</span> ${esc(c.label)}</li>`)
    .join('');
  const p = a.plan;
  return `<section class="decision"><div class="badge ${esc(a.decision)}">${esc(a.decision)}</div>
  <div><strong>${esc(a.reason)}</strong><br><small>${esc(dt(a.time))} · BTC ${esc(fmt(a.close))}</small></div></section>
  <div class="grid">
   <section><h3>Contexto</h3><table>
    <tr><th>15m</th><td>${esc(a.market.base)}</td></tr>
    ${a.market.context.map((x) => `<tr><th>${x.minutes / 60}h</th><td>${esc(x.label)}</td></tr>`).join('')}
    <tr><th>Suporte</th><td>${esc(fmt(a.support))}</td></tr>
    <tr><th>Resistência</th><td>${esc(fmt(a.resistance))}</td></tr>
    <tr><th>Padrão de candle</th><td>${esc(a.pattern || 'nenhum')}</td></tr>
    <tr><th>Volume / média</th><td>${esc(fmt(a.volumeRatio))}×</td></tr>
   </table></section>
   <section><h3>Condições</h3><ul class="checks">${checks}</ul></section>
   <section><h3>Plano (se entrasse agora)</h3><table>
    <tr><th>Entrada</th><td>${esc(fmt(p.entry))}</td></tr><tr><th>Stop</th><td>${esc(fmt(p.stop))}</td></tr>
    <tr><th>Alvo</th><td>${esc(fmt(p.tp))}</td></tr><tr><th>Quantidade</th><td>${esc(p.qty)} BTC</td></tr>
    <tr><th>Risco</th><td>${CUR} ${esc(fmt(p.riskFin, 3))}</td></tr><tr><th>Retorno potencial</th><td>${CUR} ${esc(fmt(p.retFin, 3))}</td></tr>
    <tr><th>Custos estimados</th><td>${CUR} ${esc(fmt(p.costs, 3))}</td></tr><tr><th>Invalidação</th><td>fechar abaixo de ${esc(fmt(p.invalidation))}</td></tr>
   </table></section>
  </div>`;
}

function tradesTable(trades) {
  if (!trades?.length) return '<p>Nenhuma operação.</p>';
  return `<table class="trades"><tr><th>Entrada</th><th>Saída</th><th>Preço entrada</th><th>Preço saída</th><th>Qtd</th><th>Resultado</th><th>R</th><th>Motivo</th></tr>
  ${trades
    .map(
      (t) => `<tr><td>${esc(dt(t.entryTime))}</td><td>${esc(dt(t.exitTime))}</td><td>${esc(fmt(t.entry))}</td><td>${esc(fmt(t.exit))}</td><td>${esc(t.qty)}</td>
      <td class="${t.pnl > 0 ? 'pos' : 'neg'}">${CUR} ${esc(fmt(t.pnl, 4))}</td><td>${esc(fmt(t.rMultiple))}</td><td>${esc(t.reason)}</td></tr>`,
    )
    .join('')}</table>`;
}

/** Painel/relatório em HTML (abre no navegador). */
export function htmlReport({ title, subtitle, analysis, metricSets = [], extra = '', trades }) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
:root{--bg:#0f1115;--fg:#e8e8e8;--mut:#9aa0a6;--card:#181b22;--line:#2a2f3a;--ok:#3ecf8e;--no:#ef5350;--buy:#3ecf8e;--wait:#f5c542;--hold:#4fc3f7;--sell:#ff9800}
@media (prefers-color-scheme: light){:root{--bg:#f7f7f8;--fg:#1d1d1f;--mut:#5f6368;--card:#fff;--line:#e3e3e6}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:16px}
main{max-width:1100px;margin:auto}h1{margin:0 0 4px}h3{margin:0 0 8px}small,.sub{color:var(--mut)}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;margin:12px 0;overflow-x:auto}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}.grid section{margin:0}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--mut);font-weight:500}
.checks{list-style:none;padding:0;margin:0}.checks li{padding:3px 0}.ok span{color:var(--ok)}.no span{color:var(--no)}
.decision{display:flex;gap:14px;align-items:center}.badge{font-weight:700;font-size:22px;padding:8px 16px;border-radius:8px;color:#111}
.BUY{background:var(--buy)}.WAIT{background:var(--wait)}.HOLD{background:var(--hold)}.SELL{background:var(--sell)}
.pos{color:var(--ok)}.neg{color:var(--no)}.warn{border-color:var(--wait)}
</style></head><body><main>
<h1>${esc(title)}</h1><p class="sub">${esc(subtitle || '')}</p>
<section class="warn"><strong>Hipótese experimental.</strong> Não é recomendação de investimento. Resultados passados não garantem resultados futuros.</section>
${analysisBlock(analysis)}
<div class="grid">${metricSets.map((s) => metricsTable(s.title, s.metrics)).join('')}</div>
${extra}
<section><h3>Histórico de operações</h3>${tradesTable(trades)}</section>
</main></body></html>`;
}
