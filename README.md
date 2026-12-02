# PA Bot — Price Action (continuação de tendência) para BTC/USDT na Binance Spot

> **NEON SNAKE AI** (copiloto de alertas, sem execução de ordens): veja [docs/NEON-SNAKE.md](docs/NEON-SNAKE.md) e os [resultados reais do backtest](docs/RESULTADOS-NEON.md).

> **Hipótese experimental**, inspirada em fundamentos de Price Action. Não é recomendação de investimento,
> não é cópia do método de nenhum professor e não há garantia de lucro.

Bot em Node.js (sem dependências, Node 20+). Lê os candles reais da Binance, decide **BUY / SELL / HOLD / WAIT**
com uma justificativa em cada candle de 15 min, e executa numa **corretora simulada** (padrão) ou, se você
ligar explicitamente, na sua conta da Binance.

## Painel técnico (gráfico)

```
node src/cli.js dashboard        # abre http://localhost:8080/web/
```

Gráfico no estilo TradingView (fundo preto, candles verde/vermelho), com dados ao vivo da Binance e atualização a
cada minuto:
- **Períodos**: Semanal, Diário, 4h, 1h e 15m, analisados ao mesmo tempo.
- **Desenhos automáticos**: LTA (ciano), LTB (magenta), canais (pontilhado), zonas de suporte (verde) e resistência
  (vermelho), topos e fundos rotulados (HH/HL/LH/LL). Linhas rompidas ficam tracejadas.
- **EMA 20** (azul) e **EMA 200** (amarela); **volume** embaixo, colorido pela **agressão real** (taker), não pela cor do candle.
- **Escala** linear ou logarítmica, **histórico completo** (desde 2017 no semanal/diário), **Ajustar** e duplo clique para ver tudo.
- Cada elemento pode ser ligado/desligado (a escolha fica salva no navegador).
- **Painel**: decisão do bot com critérios atendidos/não atendidos, tendência predominante, cenários, contexto por
  período, estrutura, zonas, médias, volume, padrões e fase de ciclo (hipótese).

Critérios matemáticos de tudo isso: [docs/ANALISE.md](docs/ANALISE.md).

## Comandos

```
npm test                         # 42 testes automatizados
node src/cli.js backtest         # testa 1 ano de histórico e gera reports/backtest.html
node src/cli.js backtest --days 730
node src/cli.js paper            # roda ao vivo com dinheiro fictício (US$ 17) e preços reais
node src/cli.js status           # última decisão salva
node src/cli.js kill             # PARADA DE EMERGÊNCIA (liga); "kill --off" desliga
node src/cli.js live --confirm-live   # modo real — bloqueado por padrão (veja abaixo)
```

O modo `paper` imprime o painel no terminal a cada candle e atualiza `reports/painel-paper.html`
(abra no navegador). O histórico de decisões fica em `state/paper-decisoes.jsonl`.

## Rodando no PC (24h)

O bot fica em `C:\Users\joaop\pa-bot` e uma tarefa do Windows ("PA Bot (simulacao)") roda `iniciar-bot.ps1`
escondido a cada login, reiniciando sozinho se cair. Ele só funciona com o PC **ligado e sem hibernar**.
- Ver a última decisão: `node src\cli.js status`
- Log: `logs\bot.log`
- Parar: `.\parar-bot.ps1`
- Emergência: `node src\cli.js kill` (desligar: `kill --off`)

Par atual: **BTC/BRL** com R$ 200 fictícios (em `config.json`). Para voltar a BTC/USDT, apague `config.json`.

## Configuração

Valores padrão em `config.default.json`. Para mudar, crie `config.json` só com o que quer trocar, por exemplo:

```json
{ "risk": { "riskPct": 0.5, "feePct": 0.075 } }
```

| Grupo | Parâmetro | Padrão | O que é |
|---|---|---|---|
| risk | riskPct | 0,5 | risco máximo por operação (% do capital), já incluindo custos |
| risk | rrTarget | 2 | alvo em múltiplos do risco (1:2) |
| risk | minNetRR | 1,5 | R:R mínimo **depois** de taxas e slippage |
| risk | maxDayLossPct | 1,5 | para de entrar no dia ao perder 1,5% |
| risk | maxTradesDay | 3 | máximo de entradas por dia |
| risk | maxConsecLoss | 2 | para no dia após 2 perdas seguidas |
| risk | maxStopPct | 2 | stop técnico mais longe que isso = não entra |
| risk | feePct / slipPct | 0,1 / 0,02 | taxa e slippage por lado (%) |
| structure | pivotLen | 3 | candles de cada lado para confirmar topo/fundo |
| structure | pbLen / pbMinAtr | 12 / 1 | janela e tamanho mínimo da correção (em ATR) |
| structure | supTolAtr | 0,5 | quão perto do suporte (em ATR) |
| structure | stopLook / stopBufAtr | 5 / 0,2 | stop abaixo do menor fundo dos últimos 5 candles − 0,2 ATR |
| structure | minRoomR | 2 | espaço mínimo até a resistência, em R |
| patterns | hammerWick, hammerClose, haramiMax | 2 / 0,6 / 0,5 | definições dos padrões |
| patterns | useVol / volMult | false / 1 | volume como filtro (opcional) |

Os filtros da corretora (passo de quantidade 0,00001 BTC, ordem mínima US$ 5, tick 0,01) são lidos da Binance na hora.

## Como o bot decide

**Leitura do mercado (só candles fechados, sem olhar o futuro)**
- Topo/fundo = pivô: máxima (mínima) maior (menor) que a de 3 candles de cada lado. Só é reconhecido depois que os 3 da direita fecham.
- Classificação (dois últimos topos e fundos): **alta** (topo e fundo mais altos), **baixa** (mais baixos), **possível reversão** (estrutura de alta mas fechou abaixo do último fundo, ou o inverso), **lateralização** (mistos), **indefinido** (poucos pivôs).
- 1h e 4h são montados a partir dos candles de 15m e só contam quando o candle maior **fechou**.
- Suporte: topo anterior já rompido (troca de papel) entre o último fundo e o preço; senão, o último fundo. Resistência: último topo acima do preço.
- Padrões: **martelo** (pavio inferior ≥ 2× corpo, fechamento nos 40% de cima), **engolfo de alta** (verde cobre o corpo vermelho anterior), **harami de alta** (verde ≤ 50% do corpo vermelho, dentro dele).

**Setup de compra: todas precisam ser verdadeiras**
1. Contexto 1h **e** 4h em alta
2. 15m com topos e fundos ascendentes
3. Correção ≥ 1 ATR a partir do topo recente
4. A correção não perdeu o último fundo
5. Mínima até 0,5 ATR do suporte, fechamento acima dele
6. Candle fechado de retomada (martelo, engolfo ou harami)
7. Stop técnico válido e ≤ 2%
8. Espaço até a resistência ≥ 2R
9. Quantidade ≥ mínima e ordem ≥ US$ 5
10. R:R depois dos custos ≥ 1,5

Antes delas, as travas: amostra, parada de emergência, dados atualizados, perda diária, perdas seguidas, entradas do dia.
O **motivo** mostrado é a primeira que falhou.

**Plano (definido antes de entrar):** entrada no fechamento, stop abaixo do fundo, alvo 2R, quantidade pelo risco,
risco e retorno em US$, custos, e invalidação (fechar abaixo do fundo que sustentava a entrada → SELL).
O stop **nunca** é afastado. Sem martingale, sem aumentar posição, uma posição por vez.

**Decisões:** BUY (abre) · SELL (encerra: stop, alvo, invalidação ou emergência) · HOLD (posição dentro do plano) · WAIT.

## Simulação realista
- Entrada a mercado na **abertura do candle seguinte**, com slippage contra.
- Stop com slippage; se abrir abaixo do stop (gap), sai na abertura.
- Se stop e alvo couberem no mesmo candle, assume o **stop**.
- Taxa 0,1% em cada lado.

## Backtest — resultado (30/11/2025 a 30/11/2026, 35.039 candles)

| Amostra | Operações | Resultado | Só segurar BTC |
|---|---|---|---|
| Tudo | 0 | 0 | −34,9% |
| Desenvolvimento (70%) | 0 | 0 | −31,6% |
| Validação (30%) | 0 | 0 | −4,9% |

Meses: 4 de alta, 6 de baixa, 2 laterais. O 1h e o 4h estiveram em alta juntos só **7,6%** do tempo.

**Diagnóstico** (não é recomendação de configuração: afrouxar filtros olhando o resultado é overfitting):

| Variante | Op. | Acerto | Líquido | Profit factor | Drawdown | Taxas |
|---|---|---|---|---|---|---|
| Padrão | 0 | — | 0 | — | 0 | 0 |
| R:R líq. ≥ 1,0 e espaço ≥ 1R | 2 | 50% | +US$ 0,01 | 1,12 | 0,8% | US$ 0,04 |
| Sem filtros de custo/espaço | 31 | 58% | −US$ 0,11 (−0,65%) | 0,89 | 3,4% | US$ 0,84 |

**Leitura:** sem os filtros, a estratégia acerta mais do que erra e seria positiva **antes** dos custos, mas as
taxas (~0,24% por operação, ida e volta) transformam em prejuízo. Os filtros de custo fazem o que devem: recusam
essas operações. Com 0 a 31 operações em um ano, **não há amostra suficiente para concluir nada**.

## Modo real (desligado por padrão)

Só roda se **todas** forem verdadeiras:
1. `config.json` com `"live": { "enabled": true }`
2. argumento `--confirm-live`
3. variáveis de ambiente `BINANCE_API_KEY` e `BINANCE_API_SECRET` (nunca no código nem no config)
4. por padrão aponta para o **testnet** (`https://testnet.binance.vision`). Para a Binance real, troque `live.baseUrl`
   para `https://api.binance.com` **e** passe `--mainnet`.

Chave de API: só **leitura + negociação Spot**. **Nunca** habilite saque. Se possível, restrinja por IP.

Proteções do modo real:
- id único por candle na ordem (`pa-e-<horário>`): a Binance recusa duplicada;
- logo após comprar, envia OCO (alvo LIMIT_MAKER + stop STOP_LOSS_LIMIT); se o OCO falhar, **vende na hora** e para;
- antes de cada entrada confere o saldo: BTC que o bot não abriu = divergência → para;
- candle atrasado mais de 2 períodos = "dados desatualizados" → não entra;
- falha de conexão: tenta de novo, nenhuma ordem sem dados novos;
- `node src/cli.js kill`: nenhuma entrada nova e encerra a posição no próximo candle.

**O modo real não foi testado contra a Binance de verdade** (só com uma Binance simulada nos testes).
Rode semanas no `paper` e depois no testnet antes de pensar em dinheiro real.

## Limitações conhecidas
- US$ 17 é pouco: ordem mínima de US$ 5 e taxas pesam muito em cada operação.
- No modo real o P&L é aproximado quando a taxa é cobrada em BNB.
- Só o setup de compra está implementado (Spot, sem venda a descoberto).

## Estrutura
```
src/candles.js      candles e montagem de 1h/4h
src/indicators.js   ATR (Wilder), máximas/mínimas/médias
src/structure.js    topos, fundos e classificação do mercado
src/patterns.js     martelo, engolfo, harami
src/strategy.js     as 10 condições, o motivo e o plano
src/risk.js         tamanho da posição e limites diários
src/engine.js       motor de decisão (BUY/SELL/HOLD/WAIT)
src/paperBroker.js  corretora simulada
src/liveBroker.js   Binance Spot real (OCO, divergência, emergência)
src/marketData.js   dados públicos da Binance (Node e navegador)
src/binance.js      assinatura das rotas privadas (só modo real)
src/analysis/       estrutura, LTA/LTB, canais, zonas, EMAs, volume, ciclos, multi-período
web/                painel gráfico (lightweight-charts do TradingView)
docs/ANALISE.md     critérios matemáticos da análise
src/backtest.js     backtest, amostras e regimes
src/metrics.js      métricas
src/panel.js        painel no terminal e HTML
src/cli.js          comandos
test/               testes automatizados (node --test)
```
