// NEON ANALYST — classifica cada ativo numa condição de mercado, sempre com as evidências observadas.
import { STATE } from '../structure.js';

const short = { 10080: 'semanal', 1440: 'diário', 240: '4h', 60: '1h', 15: '15m' };

/**
 * byTf: análises de analyzeTimeframe (semanal…15m). orbState: estado da estratégia de NY no momento.
 * Condições: Tendência de alta/baixa, Lateralização, Possível reversão, Correção temporária,
 * Rompimento em desenvolvimento, Reteste em desenvolvimento, Volatilidade excessiva, Contexto indefinido.
 */
export function classify(byTf, orbState) {
  const get = (m) => byTf.find((x) => x.tf.minutes === m);
  const m15 = get(15);
  const h4 = get(240);
  const d = get(1440);
  const evidence = [];
  for (const a of byTf) evidence.push(`${short[a.tf.minutes]}: ${a.structure.label.toLowerCase()} (${a.structure.sequence})`);

  let condition;
  if (m15 && m15.cycle.volRatio > 2) {
    condition = 'Volatilidade excessiva';
    evidence.unshift(`ATR do 15m em ${m15.cycle.volRatio.toFixed(1)}× a mediana recente`);
  } else if (orbState === 'ROMPEU_ALTA' || orbState === 'ROMPEU_BAIXA') condition = 'Rompimento em desenvolvimento';
  else if (orbState === 'RETESTE_ALTA' || orbState === 'RETESTE_BAIXA') condition = 'Reteste em desenvolvimento';
  else if (h4?.structure.state === STATE.REVERSAL || (h4?.structure.breakEvent?.kind === 'CHoCH')) condition = 'Possível reversão';
  else if (h4?.structure.pullback) {
    condition = 'Correção temporária';
    evidence.unshift(h4.structure.pullback.text);
  } else if (h4?.structure.state === STATE.UP) condition = 'Tendência de alta';
  else if (h4?.structure.state === STATE.DOWN) condition = 'Tendência de baixa';
  else if (h4?.structure.state === STATE.RANGE) condition = 'Lateralização';
  else condition = 'Contexto indefinido';

  // Conflitos entre períodos (ex.: 15m em alta, diário em baixa)
  const conflicts = [];
  const dir = (s) => (s === STATE.UP ? 'alta' : s === STATE.DOWN ? 'baixa' : null);
  const ref = d ? dir(d.structure.state) : null;
  for (const a of byTf) {
    const x = dir(a.structure.state);
    if (ref && x && x !== ref && a !== d) conflicts.push(`${short[a.tf.minutes]} em ${x}, diário em ${ref}`);
  }
  const predominant = d ? `${d.structure.label} no diário` : 'indefinida';
  return { condition, evidence, conflicts, predominant };
}
