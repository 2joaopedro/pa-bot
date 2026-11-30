import { fetchKlines, fetchRecent } from '../src/marketData.js';
import { analyzeTimeframe, synthesize, botDecisionNow } from '../src/analysis/index.js';

const LC = window.LightweightCharts;
let SYMBOL = 'BTCUSDT'; // vem do config (config.json sobrescreve config.default.json)
const LISTING = Date.UTC(2017, 7, 17); // início do BTC na Binance; a API devolve a partir do primeiro candle existente
const MAX_HISTORY_BARS = 20000; // limite para períodos curtos no "histórico completo"
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmt = (x, d = 2) => (x == null || Number.isNaN(x) ? '—' : Number(x).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));

const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem('pabot:' + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('pabot:' + k, JSON.stringify(v));
    } catch {
      /* armazenamento indisponível: só não lembra a preferência */
    }
  },
};

const ELEMENTS = [
  { key: 'ema20', label: 'EMA 20', color: 'var(--ema20)' },
  { key: 'ema200', label: 'EMA 200', color: 'var(--ema200)' },
  { key: 'volume', label: 'Volume', color: '#6b7280' },
  { key: 'sup', label: 'Suportes', color: 'var(--sup)' },
  { key: 'res', label: 'Resistências', color: 'var(--res)' },
  { key: 'lta', label: 'LTA', color: 'var(--lta)' },
  { key: 'ltb', label: 'LTB', color: 'var(--ltb)' },
  { key: 'channel', label: 'Canais', color: '#94a3b8' },
  { key: 'pivots', label: 'Topos e fundos', color: '#9ca3af' },
];

const state = {
  cfg: null,
  data: {}, // minutos → candles
  analysis: {}, // minutos → análise
  full: {}, // minutos → true se carregou histórico completo
  tf: store.get('tf', 240),
  scale: store.get('scale', null),
  show: Object.fromEntries(ELEMENTS.map((e) => [e.key, store.get('show:' + e.key, true)])),
  bot: null,
  synth: null,
};

// ───────── gráfico ─────────
const chart = LC.createChart($('chart'), {
  autoSize: true,
  layout: { background: { type: 'solid', color: '#000000' }, textColor: '#9aa0aa', fontSize: 12 },
  grid: { vertLines: { color: '#0e1014' }, horzLines: { color: '#0e1014' } },
  rightPriceScale: { borderColor: '#1c1f26', autoScale: true },
  timeScale: { borderColor: '#1c1f26', timeVisible: true, secondsVisible: false, rightOffset: 8 },
  crosshair: { mode: LC.CrosshairMode.Normal },
  localization: { locale: 'pt-BR' },
});
const candleSeries = chart.addCandlestickSeries({
  upColor: '#22c55e', downColor: '#ef4444', borderVisible: false, wickUpColor: '#22c55e', wickDownColor: '#ef4444', priceLineColor: '#555',
});
let extra = [];
let priceLines = [];

function clearDrawings() {
  for (const s of extra) chart.removeSeries(s);
  extra = [];
  for (const pl of priceLines) candleSeries.removePriceLine(pl);
  priceLines = [];
  candleSeries.setMarkers([]);
}

const t = (ms) => Math.floor(ms / 1000);

function addLine(points, opts) {
  const s = chart.addLineSeries({ priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...opts });
  s.setData(points);
  extra.push(s);
  return s;
}

function render(keepRange = true) {
  const tf = state.tf;
  const candles = state.data[tf];
  const a = state.analysis[tf];
  if (!candles || !a) return;
  const range = keepRange ? chart.timeScale().getVisibleLogicalRange() : null;
  clearDrawings();
  candleSeries.setData(candles.map((c) => ({ time: t(c.openTime), open: c.open, high: c.high, low: c.low, close: c.close })));

  if (state.show.volume) {
    const v = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    // cor = quem agrediu (dado "taker" da Binance), NÃO a cor do candle
    v.setData(candles.map((c) => {
      const r = c.takerBuyVolume != null && c.volume > 0 ? c.takerBuyVolume / c.volume : null;
      const color = r == null ? 'rgba(107,114,128,.5)' : r >= 0.5 ? 'rgba(34,197,94,.45)' : 'rgba(239,68,68,.45)';
      return { time: t(c.openTime), value: c.volume, color };
    }));
    extra.push(v);
  }
  const emaPts = (series) => series.map((v, i) => (v == null ? null : { time: t(candles[i].openTime), value: v })).filter(Boolean);
  if (state.show.ema20) addLine(emaPts(a.ema.series.fast), { color: '#3b82f6', lineWidth: 2 });
  if (state.show.ema200) addLine(emaPts(a.ema.series.slow), { color: '#facc15', lineWidth: 2 });

  const zoneLines = (z, color, title) => {
    priceLines.push(candleSeries.createPriceLine({ price: z.high, color, lineWidth: 1, lineStyle: LC.LineStyle.Dashed, axisLabelVisible: false, title: '' }));
    priceLines.push(candleSeries.createPriceLine({ price: z.low, color, lineWidth: 1, lineStyle: LC.LineStyle.Dashed, axisLabelVisible: true, title }));
  };
  if (state.show.sup) a.zones.supports.forEach((z, i) => zoneLines(z, 'rgba(34,197,94,.55)', `S${i + 1} (${z.touches})`));
  if (state.show.res) a.zones.resistances.forEach((z, i) => zoneLines(z, 'rgba(239,68,68,.55)', `R${i + 1} (${z.touches})`));

  const trend = (l, color) => {
    if (!l) return;
    addLine([{ time: t(l.from.time), value: l.from.price }, { time: t(l.to.time), value: l.to.price }], {
      color: l.broken ? color + '88' : color, lineWidth: 2, lineStyle: l.broken ? LC.LineStyle.Dashed : LC.LineStyle.Solid,
    });
  };
  if (state.show.lta) trend(a.lines.lta, '#22d3ee');
  if (state.show.ltb) trend(a.lines.ltb, '#e879f9');

  if (state.show.channel && a.channel) {
    const ch = a.channel;
    for (const side of [ch.upper, ch.lower]) {
      addLine([{ time: t(ch.fromTime), value: side[0] }, { time: t(ch.toTime), value: side[1] }], { color: '#94a3b8', lineWidth: 1, lineStyle: LC.LineStyle.Dotted });
    }
  }
  if (state.show.pivots) {
    const last = a.pivots.filter((p) => p.confirmedAt < candles.length).slice(-40);
    candleSeries.setMarkers(last.sort((x, y) => x.time - y.time).map((p) => ({
      time: t(p.time), position: p.type === 'H' ? 'aboveBar' : 'belowBar', color: p.type === 'H' ? '#9ca3af' : '#9ca3af', shape: 'circle', size: 0.3, text: p.label,
    })));
  }

  const scale = state.scale ?? (tf >= 1440 || state.full[tf] ? 'log' : 'linear');
  chart.priceScale('right').applyOptions({ mode: scale === 'log' ? LC.PriceScaleMode.Logarithmic : LC.PriceScaleMode.Normal, autoScale: true });
  document.querySelectorAll('[data-scale]').forEach((b) => b.classList.toggle('on', b.dataset.scale === scale));

  if (range) chart.timeScale().setVisibleLogicalRange(range);
  else chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, candles.length - 160), to: candles.length + 6 }); // zoom inteligente

  const tfInfo = state.cfg.analysis.timeframes.find((x) => x.minutes === tf);
  $('legend').innerHTML = `<b>${esc(tfInfo.label)}</b> · ${esc(tfInfo.role)} · ${candles.length} candles${state.full[tf] ? ' (histórico completo)' : ''}<br>
    <span style="color:#3b82f6">EMA 20</span> · <span style="color:#facc15">EMA 200</span> · cor do volume = agressão (taker), não a cor do candle`;
}

// ───────── painel ─────────
function panelHtml() {
  const tf = state.tf;
  const a = state.analysis[tf];
  const bot = state.bot;
  const s = state.synth;
  const tfs = state.cfg.analysis.timeframes;
  const parts = [];
  if (bot) {
    const crit = [...bot.gates, ...bot.conditions];
    parts.push(`<div class="card"><h3>Decisão do bot (15m, mesmo motor da simulação)</h3>
      <div class="decision"><div class="badge ${esc(bot.decision)}">${esc(bot.decision)}</div><div><strong>${esc(bot.reason)}</strong><br><span class="mut">Candle de ${esc(new Date(bot.time).toLocaleString('pt-BR'))}</span></div></div>
      <p class="mut" style="margin:8px 0 4px">Critérios atendidos</p><ul class="checks">${crit.filter((c) => c.ok).map((c) => `<li class="ok">${esc(c.label)}</li>`).join('')}</ul>
      <p class="mut" style="margin:8px 0 4px">Critérios não atendidos</p><ul class="checks">${crit.filter((c) => !c.ok).map((c) => `<li class="no">${esc(c.label)}</li>`).join('') || '<li class="mut">nenhum</li>'}</ul>
      <p class="mut" style="margin:8px 0 0;font-size:12px">BUY abre posição; SELL só encerra posição existente (Spot, sem venda a descoberto); HOLD mantém; WAIT aguarda.</p></div>`);
  }
  if (s) {
    parts.push(`<div class="card"><h3>Tendência predominante</h3><strong>${esc(s.predominant)}</strong>
      <h3 style="margin-top:10px">Cenários possíveis (condições, não previsões)</h3><ul>${s.scenarios.map((x) => `<li><strong>${esc(x.type)}:</strong> ${esc(x.when)}</li>`).join('')}</ul></div>`);
  }
  parts.push(`<div class="card"><h3>Contexto por período</h3><table><tr><th>Período</th><th>Estrutura</th><th>EMA 20 / 200</th><th>Ciclo (hipótese)</th></tr>
    ${tfs.map((x) => {
      const r = state.analysis[x.minutes];
      if (!r) return `<tr><td>${esc(x.label)}</td><td colspan="3" class="mut">carregando…</td></tr>`;
      const e = (o) => (o.available ? (o.priceAbove ? 'acima' : 'abaixo') : '—');
      return `<tr><td>${esc(x.label)}</td><td>${esc(r.structure.label)}</td><td>${e(r.ema.fast)} / ${e(r.ema.slow)}</td><td>${esc(r.cycle.phase)}</td></tr>`;
    }).join('')}</table></div>`);
  if (a) {
    const st = a.structure;
    parts.push(`<div class="card"><h3>Estrutura atual — ${esc(a.tf.label)}</h3><ul>
      <li>${esc(st.label)}: ${esc(st.sequence)}</li>
      ${st.lastHigh ? `<li>Último topo: ${fmt(st.lastHigh.price)} · último fundo: ${fmt(st.lastLow?.price)}</li>` : ''}
      ${st.breakEvent ? `<li>${esc(st.breakEvent.text)}</li>` : '<li class="mut">Sem rompimento de estrutura recente</li>'}
      ${st.pullback ? `<li>${esc(st.pullback.text)}</li>` : ''}
      ${a.lines.lta ? `<li>LTA ${a.lines.lta.broken ? 'rompida' : 'válida'} (${a.lines.lta.touches} toques), hoje em ~${fmt(a.lines.lta.to.price)}</li>` : '<li class="mut">Sem LTA válida</li>'}
      ${a.lines.ltb ? `<li>LTB ${a.lines.ltb.broken ? 'rompida' : 'válida'} (${a.lines.ltb.touches} toques), hoje em ~${fmt(a.lines.ltb.to.price)}</li>` : '<li class="mut">Sem LTB válida</li>'}
      ${a.channel ? `<li>Canal ${esc(a.channel.type)} (${fmt(a.channel.widthAtr, 1)} ATR de largura)</li>` : ''}
    </ul></div>`);
    const zrow = (z, i, cls, p) => `<tr><td class="${cls}">${p}${i + 1}</td><td>${fmt(z.low)} – ${fmt(z.high)}</td><td>${z.touches} reação(ões)</td></tr>`;
    parts.push(`<div class="card"><h3>Suportes e resistências (zonas) — ${esc(a.tf.label)}</h3><table>
      ${a.zones.resistances.slice().reverse().map((z, i, arr) => zrow(z, arr.length - 1 - i, 'zone-r', 'R')).join('')}
      <tr><td colspan="3" class="mut">Preço atual ${fmt(a.close)}${a.zones.inside ? ' (dentro de uma zona)' : ''}</td></tr>
      ${a.zones.supports.map((z, i) => zrow(z, i, 'zone-s', 'S')).join('')}</table></div>`);
    parts.push(`<div class="card"><h3>Médias móveis — ${esc(a.tf.label)}</h3><ul>${a.ema.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      <p class="mut" style="margin:6px 0 0;font-size:12px">As médias complementam o Price Action; sozinhas não geram compra nem venda.</p></div>`);
    parts.push(`<div class="card"><h3>Volume — ${esc(a.tf.label)}</h3><ul>${a.volume.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`);
    const pats = [...a.patterns.map((p) => p.text), a.channel ? `Canal ${a.channel.type}` : null, bot && state.tf === 15 && bot.pattern ? `Candle: ${bot.pattern}` : null].filter(Boolean);
    parts.push(`<div class="card"><h3>Padrões e ciclo — ${esc(a.tf.label)}</h3><ul>${pats.map((p) => `<li>${esc(p)}</li>`).join('') || '<li class="mut">Nenhum padrão gráfico identificado</li>'}
      <li>Fase: <strong>${esc(a.cycle.phase)}</strong> <span class="mut">(hipótese)</span></li>${a.cycle.evidence.map((e) => `<li class="mut">${esc(e)}</li>`).join('')}</ul></div>`);
  }
  parts.push('<div class="card mut" style="font-size:12px">Sem probabilidades de sucesso: a estratégia ainda não tem validação estatística suficiente. Todos os desenhos usam só candles fechados e pivôs já confirmados.</div>');
  return parts.join('');
}

function renderPanel() {
  $('panel').innerHTML = panelHtml();
}

// ───────── dados ─────────
async function loadTf(tf, { full = false } = {}) {
  const cfgTf = state.cfg.analysis.timeframes.find((x) => x.minutes === tf);
  let candles;
  if (full) {
    const start = Math.max(LISTING, Date.now() - MAX_HISTORY_BARS * tf * 60_000);
    candles = await fetchKlines({ symbol: SYMBOL, intervalMinutes: tf, startTime: start });
    state.full[tf] = true;
  } else {
    const recent = await fetchRecent({ symbol: SYMBOL, intervalMinutes: tf, bars: cfgTf.bars });
    const old = state.full[tf] ? state.data[tf].filter((c) => c.openTime < recent[0].openTime) : [];
    candles = old.concat(recent); // histórico completo: só acrescenta os candles novos
  }
  state.data[tf] = candles;
  state.analysis[tf] = analyzeTimeframe(candles, cfgTf, state.cfg);
}

async function refreshAll(first = false) {
  $('status').textContent = 'Atualizando…';
  try {
    const tfs = state.cfg.analysis.timeframes.map((x) => x.minutes);
    await Promise.all(tfs.map((m) => loadTf(m)));
    state.synth = synthesize(tfs.map((m) => state.analysis[m]));
    const c15 = state.full[15] ? state.data[15].slice(-1500) : state.data[15];
    state.bot = await botDecisionNow(c15, state.cfg);
    render(!first);
    renderPanel();
    $('status').textContent = `Atualizado ${new Date().toLocaleTimeString('pt-BR')}`;
  } catch (e) {
    $('status').innerHTML = `<span class="err">Falha ao buscar dados (${esc(e.message)}). Nova tentativa em 60s.</span>`;
  }
}

// ───────── controles ─────────
function buildControls() {
  $('tfs').innerHTML = state.cfg.analysis.timeframes
    .map((x) => `<button data-tf="${x.minutes}" title="${esc(x.role)}">${{ 10080: 'S', 1440: 'D', 240: '4H', 60: '1H', 15: '15m' }[x.minutes] || x.label}</button>`)
    .join('');
  const markTf = () => document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', +b.dataset.tf === state.tf));
  markTf();
  $('tfs').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-tf]');
    if (!b) return;
    state.tf = +b.dataset.tf;
    store.set('tf', state.tf);
    markTf();
    render(false);
    renderPanel();
  });
  document.querySelectorAll('[data-scale]').forEach((b) =>
    b.addEventListener('click', () => {
      state.scale = b.dataset.scale;
      store.set('scale', state.scale);
      render(true);
    }),
  );
  $('btn-fit').addEventListener('click', () => chart.timeScale().fitContent());
  $('btn-history').addEventListener('click', async () => {
    const tf = state.tf;
    $('status').textContent = 'Carregando histórico completo…';
    try {
      await loadTf(tf, { full: true });
      if (state.scale == null) state.scale = 'log';
      render(false);
      chart.timeScale().fitContent();
      renderPanel();
      $('status').textContent = tf >= 1440 ? 'Histórico completo carregado' : `Histórico carregado (até ${MAX_HISTORY_BARS.toLocaleString('pt-BR')} candles)`;
    } catch (e) {
      $('status').innerHTML = `<span class="err">${esc(e.message)}</span>`;
    }
  });
  $('toggles').innerHTML = ELEMENTS.map((e) => `<label><input type="checkbox" data-el="${e.key}" ${state.show[e.key] ? 'checked' : ''}><span class="sw" style="background:${e.color}"></span>${esc(e.label)}</label>`).join('');
  $('toggles').addEventListener('change', (ev) => {
    const k = ev.target.dataset.el;
    if (!k) return;
    state.show[k] = ev.target.checked;
    store.set('show:' + k, state.show[k]);
    render(true);
  });
  chart.subscribeDblClick?.(() => chart.timeScale().fitContent());
}

async function main() {
  const base = await (await fetch('../config.default.json')).json();
  let over = {};
  try {
    const r = await fetch('../config.json');
    if (r.ok) over = await r.json();
  } catch {
    /* sem config.json: usa só o padrão */
  }
  const merge = (a, b) => {
    const o = { ...a };
    for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v;
    return o;
  };
  state.cfg = merge(base, over);
  SYMBOL = state.cfg.symbol;
  const pair = SYMBOL.replace(state.cfg.quoteAsset, '') + '/' + state.cfg.quoteAsset;
  document.querySelector('.brand span').textContent = `${pair} · Binance Spot`;
  document.title = `PA Bot — ${pair}`;
  if (!state.cfg.analysis.timeframes.some((x) => x.minutes === state.tf)) state.tf = 240;
  buildControls();
  await refreshAll(true);
  setInterval(() => refreshAll(false), 60_000);
}

main().catch((e) => {
  $('status').innerHTML = `<span class="err">${esc(e.message)}</span>`;
});
