# Análise técnica — critérios matemáticos

> Estratégia **experimental** inspirada em fundamentos de Price Action. Não é reprodução comprovada do método
> pessoal de nenhum professor e não há probabilidade de sucesso validada estatisticamente.

Todos os parâmetros ficam em `config.default.json` → `analysis` (troque em `config.json`).
Tudo usa **só candles fechados** e **pivôs já confirmados**; há teste automatizado garantindo que o resultado
até o candle N é o mesmo com ou sem os candles seguintes.

## 1. Períodos analisados

| Período | Papel | Candles | Pivô (`pivotLen`) |
|---|---|---|---|
| Semanal | contexto histórico e ciclos | 500 | 2 |
| Diário | tendência principal | 600 | 3 |
| 4 horas | estrutura de mercado | 600 | 3 |
| 1 hora | suportes e resistências | 600 | 3 |
| 15 minutos | oportunidades operacionais | 1500 | 3 |

O **bot** (decisão BUY/SELL/HOLD/WAIT) continua operando no 15m e exigindo contexto de alta no 1h **e** 4h. O
diário e o semanal entram no painel como contexto e nos cenários, mas **não mudam a decisão**. Assim o
gerenciamento de risco e o backtest continuam idênticos.

## 2. Estrutura de mercado (`src/analysis/pivots.js`, `marketStructure.js`)
- **Topo (fundo) relevante**: máxima (mínima) estritamente maior (menor) que a de `pivotLen` candles de cada lado.
  Confirmado só quando os candles da direita fecham.
- **Rótulos**: HH/LH (topo acima/abaixo do anterior), HL/LL (fundo acima/abaixo do anterior).
- **Tendência**: dois últimos topos e fundos → alta (ambos sobem), baixa (ambos caem), lateralização (mistos),
  possível reversão (estrutura de alta mas fechou abaixo do último fundo, ou o inverso).
- **Rompimento de estrutura**: primeiro fechamento além do último topo/fundo confirmado.
  BOS = a favor de uma tendência definida; CHoCH = contra ela (possível mudança); "faixa" = estrutura mista.
- **Pullback**: em alta, recuo ≥ 1 ATR desde a máxima do último impulso sem perder o último fundo (espelho em baixa).

## 3. Desenhos (`lines.js`)
- **LTA**: liga dois fundos ascendentes a ≥ `trendlineMinBars` candles de distância. Válida se nenhum fechamento
  entre o 1º ponto e o 2º ficou abaixo da linha por mais de `trendlineTolAtr` × ATR. Preferência: não rompida →
  2º ponto mais recente → mais toques → mais longa. "Rompida" se um fechamento posterior ficou abaixo (tracejada).
- **LTB**: espelho com topos descendentes.
- **Canal**: LTA válida + paralela pelo maior topo desde o 1º ponto (ascendente); LTB + paralela pelo menor fundo
  (descendente); lateral se os 2 últimos topos e fundos estão a < 1 ATR entre si e a faixa ≤ `channelLateralAtr` ATR.
- **Zonas de suporte/resistência**: pivôs (topos e fundos) ordenados por preço, agrupados enquanto estiverem a até
  `zoneTolAtr` ATR do menor preço do grupo. Zona = [menor, maior] ± `zonePadAtr` ATR. "Reações" = pivôs na zona.
  Abaixo do preço = suporte (verde); acima = resistência (vermelho). Mostra as `maxZones` mais próximas.

## 4. Médias móveis (`emaVolume.js`)
EMA 20 (azul) e EMA 200 (amarela), começando pela média simples (igual ao TradingView).
- Posição do preço; **inclinação** = variação % em `emaSlopeBars` candles (|x| < `emaFlatPct` = plana);
- **Cruzamento** da 20 com a 200 nos últimos `emaCrossLookback` candles;
- **Distanciamento** em ATR (≥ `emaStretchAtr` = esticado);
- **Região de reação**: preço a até `emaReactAtr` ATR de uma média.
As médias **complementam** o Price Action e nunca decidem sozinhas.

## 5. Volume (`emaVolume.js`)
- Volume relativo = volume ÷ média de `volLen`; alto ≥ `volHigh`, baixo ≤ `volLow`.
- **Agressão real**: a Binance informa o volume comprado a mercado (*taker buy*). Proporção compradora =
  taker buy ÷ volume. ≥ `takerBuyHigh` = compradora; ≤ `takerBuyLow` = vendedora. **No gráfico, a cor da barra de
  volume é essa agressão, não a cor do candle.**
- Tendência do volume: média de 5 ÷ média de `volLen` (> 1,15 aumentando; < 0,85 diminuindo).
- **Rompimento com volume**: o candle do rompimento teve volume ≥ `volHigh` × a média anterior.
- **Divergência**: topo mais alto com volume médio menor nos `divergenceBars` candles até ele (espelho nos fundos).

## 6. Ciclos (`cycles.js`) — hipóteses, não certezas
Evidências: volatilidade (ATR% ÷ mediana de 100 candles), faixa dos últimos `cycleRangeBars` candles
(≤ `cycleRangeAtr` ATR), variação de preço antes da faixa (±10%) e agressão compradora.
Ordem: CHoCH recente → **possível reversão**; faixa após queda → **acumulação**; faixa após alta → **distribuição**;
faixa sem movimento anterior → **consolidação**; tendência com volatilidade > `cycleVolRatioHigh` → **expansão**;
volatilidade < `cycleVolRatioLow` → **contração**. Nada garante que ciclos passados se repitam.

## 7. Padrões gráficos
Topo/fundo duplo: dois últimos topos (fundos) a até `doubleTolAtr` ATR, com um fundo (topo) entre eles; a linha de
pescoço é esse ponto do meio; "confirmado" quando o preço fecha além dela. Padrões de candle (martelo, engolfo,
harami) continuam no motor do bot.

## 8. Cenários
Montados com níveis reais (zona mais próxima entre 1h e 4h, LTA/LTB e EMA 200 do diário), conforme a estrutura do
diário. São **condições a observar**, não previsões.
