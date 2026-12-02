// NEON MENTOR — explicações simples, com analogias, para cada tipo de alerta. Texto determinístico (sem IA externa),
// sempre lembrando que sinal técnico não é garantia de lucro.
import { ALERT } from './orb.js';

const f = (x) => (x == null ? '—' : Number(x).toLocaleString('pt-BR', { maximumFractionDigits: x < 10 ? 4 : 2 }));

const LESSONS = {
  [ALERT.MONITORANDO]: (e) => ({
    aconteceu: `Abriu a bolsa de Nova York e o primeiro candle de 15 minutos fechou. A máxima dele foi ${f(e.orh)} e a mínima ${f(e.orl)}.`,
    porque: 'Na abertura de NY entra muito dinheiro novo. A faixa desse primeiro candle vira uma "caixinha" de referência para o resto do dia.',
    significa: 'Ainda nada. Agora sabemos onde fica o teto (máxima) e o chão (mínima) da caixinha.',
    conceito: 'Faixa de abertura (opening range): suporte e resistência criados pelo primeiro movimento da sessão.',
    bomRuim: 'É neutro: é só o ponto de partida.',
    proximo: 'Ver se algum candle FECHA fora da caixinha.',
    invalida: '—',
    decisao: 'AGUARDAR. Ainda não existe nenhum sinal.',
  }),
  [ALERT.ATENCAO]: (e) => ({
    aconteceu: `O preço chegou perto de um nível importante (${f(e.level)}).`,
    porque: 'Perto de níveis marcados, compradores e vendedores costumam brigar.',
    significa: 'Pode acontecer um rompimento ou uma rejeição. Ainda não dá para saber qual.',
    conceito: 'Suporte é um chão; resistência é um teto. Os dois podem ser rompidos.',
    bomRuim: 'Neutro: é só um aviso para prestar atenção.',
    proximo: 'Esperar o candle FECHAR. Só o fechamento conta.',
    invalida: '—',
    decisao: 'AGUARDAR.',
  }),
  [ALERT.ROMPIMENTO]: (e) =>
    e.dir === 'baixa'
      ? {
          aconteceu: `Um candle fechou abaixo do chão da caixinha (${f(e.orl)}).`,
          porque: 'Os vendedores tiveram força para empurrar o preço para baixo do chão.',
          significa: 'O chão quebrou. Muitas vezes o preço volta para "testar" o chão quebrado por baixo.',
          conceito: 'Rompimento de suporte: chão quebrado pode virar teto.',
          bomRuim: 'Ruim para quem está comprado: é sinal de fraqueza.',
          proximo: 'Ver se o preço volta até o chão quebrado e é rejeitado (os vendedores defendem).',
          invalida: 'Se o preço fechar de volta dentro da caixinha, foi um falso rompimento.',
          decisao: 'AGUARDAR. No Spot não abrimos venda; se tiver posição, pensar em proteger.',
        }
      : {
          aconteceu: `Um candle fechou acima do teto da caixinha (${f(e.orh)}).`,
          porque: 'Os compradores tiveram força para empurrar o preço acima do teto.',
          significa: 'O teto quebrou. Mas comprar logo no rompimento é arriscado: muitas vezes o preço volta para testar.',
          conceito: 'Rompimento de resistência: teto quebrado pode virar chão.',
          bomRuim: 'Bom sinal para compra, mas ainda incompleto.',
          proximo: 'Esperar o preço VOLTAR até o teto quebrado (reteste) e ver se ele vira chão.',
          invalida: 'Se o preço fechar de volta dentro da caixinha, foi um falso rompimento.',
          decisao: 'AGUARDAR o reteste. Não correr atrás do preço.',
        },
  [ALERT.RETESTE]: (e) => ({
    aconteceu: e.dir === 'baixa' ? `O preço voltou até o chão quebrado (${f(e.orl)}), agora por baixo.` : `O preço voltou até o teto quebrado (${f(e.orh)}).`,
    porque: 'É normal o preço voltar para "conferir" a região rompida.',
    significa: e.dir === 'baixa' ? 'Se os vendedores segurarem aqui, a fraqueza se confirma.' : 'É a hora da verdade: o teto antigo vai segurar como chão novo?',
    conceito: 'Pullback / reteste: correção temporária até a região rompida.',
    bomRuim: 'Bom se aparecer rejeição; ruim se o preço fechar do outro lado.',
    proximo: 'Esperar um candle fechar mostrando rejeição (pavio longo, engolfo ou martelo).',
    invalida: e.dir === 'baixa' ? 'Fechar de volta acima do chão quebrado.' : 'Fechar de volta abaixo do teto quebrado.',
    decisao: 'AGUARDAR a confirmação em candle fechado.',
  }),
  [ALERT.COMPRA]: (e) => ({
    aconteceu: `Rompeu o teto, voltou para testar e fechou um candle de rejeição (${e.pattern}). O plano tem entrada ${f(e.plan.entry)}, stop ${f(e.plan.stop)} e alvo ${f(e.plan.target)}.`,
    porque: 'Os compradores defenderam o teto antigo, que agora funcionou como chão.',
    significa: 'A sequência da estratégia ficou completa. É uma POSSIBILIDADE, não uma garantia.',
    conceito: 'Rompimento + reteste + rejeição: o teto quebrado virou chão.',
    bomRuim: `Bom: o risco está definido (stop) e o alvo paga ${e.plan.rr.toFixed(2).replace(".", ",")}× o risco depois dos custos. Ruim: pode dar errado e bater no stop.`,
    proximo: 'Se você decidir entrar: entrar manualmente, colocar o stop na hora e registrar no diário.',
    invalida: e.plan.invalidation,
    decisao: 'Pela estratégia, a compra pode ser AVALIADA. A decisão e a execução são só suas.',
  }),
  [ALERT.SAIDA]: (e) => ({
    aconteceu: e.text,
    porque: 'A região que sustentava a ideia perdeu força, ou o tempo da sessão acabou.',
    significa: 'O motivo da compra ficou mais fraco.',
    conceito: 'Invalidação: quando a razão da entrada deixa de existir.',
    bomRuim: 'Sair cedo pode evitar uma perda maior, ou deixar de ganhar se o preço voltar.',
    proximo: 'Se tiver posição real, decidir entre sair ou manter o stop original (nunca afastar o stop).',
    invalida: '—',
    decisao: 'AVALIAR SAÍDA. Decisão manual.',
  }),
  [ALERT.PRESSAO]: (e) => ({
    aconteceu: `O chão da caixinha quebrou, o preço voltou para testar e os vendedores rejeitaram (${e.pattern}).`,
    porque: 'Os vendedores defenderam o chão antigo, que virou teto.',
    significa: `Força vendedora. A referência de queda é a mínima do dia anterior (${f(e.refTarget)}).`,
    conceito: 'Suporte rompido virou resistência.',
    bomRuim: 'Ruim para quem está comprado.',
    proximo: 'No Spot: não comprar agora. Se tiver posição, pensar em proteger.',
    invalida: `Fechar de volta acima de ${f(e.orl)}.`,
    decisao: 'AGUARDAR ou proteger. Nunca abrir venda a descoberto.',
  }),
  [ALERT.INVALIDADO]: (e) => ({
    aconteceu: e.text,
    porque: 'O preço não confirmou o movimento.',
    significa: 'A hipótese perdeu a validade. Isso é normal e protege você de entrar errado.',
    conceito: 'Falso rompimento: o preço passa da região mas não se sustenta.',
    bomRuim: 'Bom que o sistema cancelou antes de entrar.',
    proximo: 'Voltar a observar a caixinha (até 2 novas tentativas no dia).',
    invalida: '—',
    decisao: 'AGUARDAR.',
  }),
  [ALERT.RISCO]: (e) => ({
    aconteceu: `O desenho apareceu, mas foi bloqueado: ${(e.blocks || []).join('; ')}.`,
    porque: 'O gerenciamento de risco exige alvo com espaço, R:R mínimo e contexto favorável.',
    significa: 'Mesmo um desenho bonito pode não valer o risco.',
    conceito: 'Relação risco-retorno: só vale arriscar 1 para tentar ganhar pelo menos 2, depois dos custos.',
    bomRuim: 'Bom: evita operações que não compensam.',
    proximo: 'Esperar a próxima sessão.',
    invalida: '—',
    decisao: 'NÃO OPERAR este setup.',
  }),
  [ALERT.AGUARDAR]: () => ({
    aconteceu: 'O tempo da estratégia acabou sem a sequência completa.',
    porque: 'Nem todo dia tem setup. O mercado não tem obrigação de dar oportunidade.',
    significa: 'Não operar também é uma decisão.',
    conceito: 'Disciplina: operar só quando as regras são cumpridas.',
    bomRuim: 'Neutro.',
    proximo: 'Próxima sessão de Nova York.',
    invalida: '—',
    decisao: 'AGUARDAR.',
  }),
  [ALERT.ALVO]: (e) => ({ aconteceu: e.text, porque: 'O preço continuou na direção do rompimento.', significa: 'Na simulação, o plano funcionou.', conceito: 'Alvo = máxima do dia anterior (resistência natural).', bomRuim: 'Bom.', proximo: 'Registrar o resultado no diário.', invalida: '—', decisao: 'Se estiver posicionado, o alvo foi atingido.' }),
  [ALERT.STOP]: (e) => ({ aconteceu: e.text, porque: 'O preço voltou e perdeu a região.', significa: 'Perda pequena e controlada, como planejado.', conceito: 'Stop é o seguro que limita o prejuízo.', bomRuim: 'Ruim, mas faz parte. Perder pouco é o que mantém você no jogo.', proximo: 'Registrar no diário. Não tentar "recuperar" na hora (proibido martingale).', invalida: '—', decisao: 'Respeitar o stop.' }),
  [ALERT.DADOS]: (e) => ({ aconteceu: e.text, porque: 'Falha na conexão com a Binance ou candles faltando.', significa: 'Sem dados confiáveis, nenhuma análise vale.', conceito: '—', bomRuim: '—', proximo: 'O sistema tenta reconectar sozinho.', invalida: '—', decisao: 'AGUARDAR os dados voltarem.' }),
};

export function explain(e) {
  const fn = LESSONS[e.type];
  return fn ? fn(e) : null;
}

/** Exercício com pergunta e resposta a partir da análise real de um período (sem inventar números). */
export function exercise(a) {
  const st = a.structure;
  const ema = a.ema;
  const qs = [];
  qs.push({
    pergunta: `No ${a.tf.label}, o último topo foi ${f(st.lastHigh?.price)} e o anterior ${f(st.prevHigh?.price)}; o último fundo ${f(st.lastLow?.price)} e o anterior ${f(st.prevLow?.price)}. Qual é a tendência?`,
    opcoes: ['Alta', 'Baixa', 'Lateral'],
    resposta: st.label,
    explicacao: `Topos e fundos subindo = alta; caindo = baixa; misturados = lateral. Aqui: ${st.sequence}.`,
  });
  if (ema.slow.available) {
    qs.push({
      pergunta: `O preço (${f(a.close)}) está acima ou abaixo da EMA 200 (${f(ema.slow.value)})?`,
      opcoes: ['Acima', 'Abaixo'],
      resposta: ema.slow.priceAbove ? 'Acima' : 'Abaixo',
      explicacao: 'Preço abaixo da EMA 200 costuma indicar que a direção maior é de baixa. A média complementa; não decide sozinha.',
    });
  }
  const s = a.zones.supports[0];
  const r = a.zones.resistances[0];
  if (s && r) {
    qs.push({
      pergunta: `Qual é o "chão" mais próximo e qual é o "teto" mais próximo do preço ${f(a.close)}?`,
      opcoes: [],
      resposta: `Chão (suporte) ${f(s.low)}–${f(s.high)}; teto (resistência) ${f(r.low)}–${f(r.high)}`,
      explicacao: 'O suporte é onde os compradores reagiram antes; a resistência é onde os vendedores reagiram.',
    });
  }
  return qs;
}
