# NEON SNAKE — Resultados reais do backtest (NY Opening Range Breakout)

> Rodado de verdade em 01/12/2026 com `node src/neon/cli.js backtest --days 365`.
> Dados: Binance Spot, dados públicos, candles de 15m de **29/11/2025 a 01/12/2026**.
> Arquivo completo, com cada operação: `reports/neon-backtest.json`.
> **Resultados simulados (hipotéticos).** Não são operações reais e não garantem nada no futuro.

## Como foi simulado (conservador)
- É a mesma máquina de estados do monitor ao vivo (`src/neon/orb.js`). Ela só usa candles fechados, então não olha o futuro.
- **Entrada:** abertura do candle seguinte ao sinal, com slippage de 0,02% + meio spread (0,005%).
- **Taxa:** 0,1% na entrada e 0,1% na saída.
- **Stop antes do alvo:** quando os dois cabem no mesmo candle, conta como stop. Se o candle abre além do stop (gap), sai na abertura.
- **Saída por tempo:** às 16:00 de Nova York.
- **Dias sem pregão:** fins de semana e feriados da NYSE ficam de fora.
- **Capital e risco:** 1.000 USDT por ativo, risco de 0,5% por operação, sem alavancagem, 1 posição por vez.
- **Desenvolvimento/validação:** os primeiros 70% do período (até 13/08/2026) são desenvolvimento. Os últimos 30% são validação, fora da amostra.
- **Parâmetros:** os padrões do `config.default.json` (`neon.orb`). **Nenhum** parâmetro foi otimizado nesses dados.

## Resultado por ativo

| Ativo | Operações | Acerto | Profit factor | Média por operação | Líquido | Drawdown máx. | Maior seq. de perdas | Comprar e segurar no período |
|---|---|---|---|---|---|---|---|---|
| BTCUSDT | 19 | 21,1% | 0,38 | −0,46 R | −39,01 USDT (−3,90%) | 3,90% | 5 | −34,3% |
| ETHUSDT | 23 | 34,8% | 0,83 | −0,12 R | −11,04 USDT (−1,10%) | 2,72% | 6 | −45,2% |
| SOLUSDT | 19 | 42,1% | 0,86 | −0,08 R | −6,60 USDT (−0,66%) | 2,05% | 4 | −47,2% |
| XRPUSDT | 19 | 31,6% | 0,95 | −0,04 R | −3,04 USDT (−0,30%) | 2,80% | 6 | −56,5% |
| BNBUSDT | 20 | 25,0% | 0,18 | −0,58 R | −49,41 USDT (−4,94%) | 4,95% | 5 | −36,1% |
| **Total** | **100** | | | **−0,25 R** | **soma −25,5 R** | | | |

**Desenvolvimento** (até 13/08/2026): 71 operações, soma −12,86 R.
**Validação** (fora da amostra): 29 operações, soma −12,62 R.

## Por horário de entrada (Nova York)

| Hora | Operações | Soma |
|---|---|---|
| 10h | 29 | −13,61 R |
| 11h | 39 | −0,26 R |
| 12h | 32 | −11,62 R |

## Por condição de mercado do mês (variação do ativo no mês: acima de +5% é alta, abaixo de −5% é baixa)

| Condição | Operações | Soma |
|---|---|---|
| Lateral | 26 | +0,37 R |
| Alta | 32 | −4,72 R |
| Baixa | 42 | −21,13 R |

## Por padrão de rejeição

| Padrão | Operações | Soma |
|---|---|---|
| Martelo | 30 | −3,72 R |
| Pavio de rejeição inferior | 35 | −9,06 R |
| Engolfo de alta | 35 | −12,70 R |

## Como as operações terminaram
- **Stop:** 59
- **Saída por tempo:** 40
- **Alvo (PDH):** **apenas 1** de 100

## Funil: quantas oportunidades viraram sinal (5 ativos somados)
- **1.260 faixas de abertura:** 806 rompimentos para cima e 855 para baixo.
- **Retestes:** 1.036.
- **Falsos rompimentos invalidados:** 595.
- **Janelas que expiraram sem setup:** 626.
- **Pressão vendedora:** 323.
- **Bloqueados pelo filtro de risco:**
  - 92 com PDH abaixo da entrada
  - 97 com R:R após custos abaixo de 2
  - 23 com diário e 4h em baixa
  - 15 com PDH já atingido
- **Sinais de POSSÍVEL COMPRA:** 100.

## O que isso quer dizer (sem enfeite)
1. **Nos últimos 12 meses, a estratégia de NY como foi especificada teve expectativa negativa em todos os 5 ativos**, tanto no desenvolvimento quanto na validação. Ela perdeu bem menos que comprar e segurar porque ficou pouco tempo exposta. Mesmo assim, perdeu.
2. **O alvo na máxima do dia anterior quase nunca é alcançado no mesmo dia.** Para o R:R ficar ≥ 2, a PDH tem que estar longe; quando está longe, o preço raramente chega lá antes das 16h de NY. 40% das operações saíram por tempo.
3. **Foi um ano de queda forte** (BTC −34%, XRP −56%), e a maior parte da perda veio dos meses de baixa. Só nos meses laterais o resultado ficou perto de zero.
4. **Isso é uma medição, não um veredito para sempre.** Outros períodos podem dar outro resultado. O sistema **não muda a estratégia sozinho**. Qualquer ajuste (outro alvo, filtro de tendência mais forte, outro horário) precisa ser uma hipótese nova, testada primeiro no período de desenvolvimento e só depois conferida na validação.

**Recomendação do LAB:** usar o NEON SNAKE como **ferramenta de estudo e alerta**, e não seguir os sinais de compra com dinheiro real enquanto não existir uma versão com resultado positivo fora da amostra.

## Resultados reais (seus)
Nenhuma operação real foi registrada até agora (`neon trade abrir ...`). Quando houver, elas ficam em `state/neon/conta.json`, sempre separadas dos resultados simulados.
