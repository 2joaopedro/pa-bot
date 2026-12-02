// Fusos e calendário: a sessão de Nova York é calculada em America/New_York (com horário de verão automático)
// e mostrada também no horário do usuário (America/Sao_Paulo). Nada de horário brasileiro fixo.

function parts(ms, timeZone) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  });
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second, weekday: o.weekday };
}

/** Diferença (ms) entre o relógio do fuso e o UTC naquele instante. */
export function tzOffset(ms, timeZone) {
  const p = parts(ms, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** Instante UTC (ms) de um horário de parede num fuso. Ex.: 09:30 em America/New_York num dia. */
export function zonedToUtc(y, m, d, h, mi, timeZone) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - tzOffset(guess, timeZone);
  t = guess - tzOffset(t, timeZone); // 2ª passada acerta a virada do horário de verão
  return t;
}

export function localDate(ms, timeZone) {
  const p = parts(ms, timeZone);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

export function fmtTime(ms, timeZone) {
  return new Date(ms).toLocaleString('pt-BR', { timeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const hm = (s) => s.split(':').map(Number);

/**
 * Sessão de NY de um dia (data local de NY "YYYY-MM-DD"): abertura, fim da faixa de abertura, fim da validade e fechamento,
 * todos em ms UTC. tradingDay=false em fins de semana e feriados da NYSE.
 */
export function nySession(dateStr, orb, holidays = []) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const tz = orb.sessionTimeZone;
  const [oh, om] = hm(orb.sessionOpen);
  const [ch, cm] = hm(orb.sessionClose);
  const open = zonedToUtc(y, m, d, oh, om, tz);
  const weekday = parts(open, tz).weekday;
  const weekend = weekday === 'Sat' || weekday === 'Sun';
  return {
    date: dateStr,
    open,
    rangeEnd: open + orb.rangeMinutes * 60_000,
    validUntil: open + orb.rangeMinutes * 60_000 + orb.validityMinutes * 60_000,
    close: zonedToUtc(y, m, d, ch, cm, tz),
    tradingDay: !weekend && !holidays.includes(dateStr),
    weekday,
  };
}

/** Datas de NY (YYYY-MM-DD) cobertas por um intervalo de tempo. */
export function nyDatesBetween(fromMs, toMs, timeZone) {
  const out = [];
  for (let t = fromMs; t <= toMs + 86_400_000; t += 86_400_000) {
    const ds = localDate(t, timeZone);
    if (!out.includes(ds)) out.push(ds);
  }
  return out;
}
