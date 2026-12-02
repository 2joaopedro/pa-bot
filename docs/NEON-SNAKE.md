# NEON SNAKE AI — copiloto de análise (experimental)

> A inteligência analisa, o conhecimento evolui, **o humano decide**.
>
> - O NEON SNAKE **não compra nem vende**. Ele não tem código para enviar ordens, não pede chave de API e não tem acesso ao seu dinheiro.
> - Ele lê dados públicos da Binance Spot, analisa, alerta e explica. **Você** decide e executa, manualmente, se quiser.
> - Todas as estratégias são experimentais. Elas não garantem lucro e não reproduzem de forma comprovada a estratégia pessoal de Eduardo Becker.
> - Resultados medidos: [RESULTADOS-NEON.md](RESULTADOS-NEON.md).

## Módulos

| Módulo | Arquivo | O que faz |
|---|---|---|
| SCOUT | `src/neon/monitor.js` | WebSocket + REST da Binance (dados públicos). Só usa candle fechado. Também cuida de reconexão, buracos e duplicados, e detecta dados parados. |
| ANALYST | `src/analysis/*`, `src/neon/classify.js` | Analisa topos e fundos, LTA/LTB, zonas, EMA 20/200, volume e ATR nos tempos semanal, diário, 4h, 1h e 15m. Classifica o mercado em 9 condições, com as evidências, e mostra os conflitos entre os tempos. |
| CORE | `src/neon/orb.js`, `src/neon/notify.js` | Máquina de estados da estratégia de NY. Gera os 13 tipos de alerta, só quando o estado muda. |
| SHIELD | `src/neon/shield.js` | Calcula o tamanho da posição já com taxa, spread, slippage e mínimos da corretora. Aplica os limites de risco (tabela abaixo). |
| MENTOR | `src/neon/mentor.js` | Explica cada alerta de forma simples e monta exercícios com o gráfico real. |
| JOURNAL | `src/neon/journal.js` | Guarda os alertas, os resultados hipotéticos e as **suas** operações reais. Uma operação real só existe depois que você a registra. |
| LAB | `src/neon/backtest.js` | Backtest conservador. Usa a mesma máquina de estados do monitor ao vivo. |

**Limites do SHIELD**

| Regra | Valor |
|---|---|
| Risco por operação | 0,5% |
| Perda máxima no dia | 1,5% |
| Perda máxima na semana | 3% |
| Entradas por dia | no máximo 3 |
| Perdas seguidas | pausa depois de 2 |
| Posições abertas | no máximo 1 |
| R:R após custos | pelo menos 2 |

Todos os cálculos são determinísticos (código e matemática). Nenhum número é inventado por IA.

## Instalação (Windows)
1. Instale o Node.js 20 ou mais novo (o seu já tem o 24).
2. Abra o PowerShell na pasta do projeto: `cd C:\Users\joaop\pa-bot`
3. Rode os testes: `npm test`. Na última execução, 63 de 63 passaram.

Não precisa instalar nenhum pacote: o projeto não tem dependências.

## Comandos
```
node src/neon/cli.js monitor            # monitora e alerta (Ctrl+C para parar)
node src/neon/cli.js status             # sessão de NY de hoje, estado, limites
node src/neon/cli.js capital 35 --moeda USDT
node src/neon/cli.js trade abrir --par BTCUSDT --preco 60000 --qtd 0.0002 --stop 59500 --alvo 61000
node src/neon/cli.js trade fechar --preco 60500 --taxas 0.02
node src/neon/cli.js exercicio --tf 240
node src/neon/cli.js backtest --symbols BTCUSDT,ETHUSDT --days 365
```

**Monitoramento 24h:** o monitor só funciona enquanto o comando `monitor` estiver rodando. Se o PC desligar, ele para. Para ter 24h de verdade, é preciso deixá-lo rodando num servidor (veja a parte de recursos pagos). Hoje **não existe** nenhum servidor 24h rodando o NEON.

## Horários (convertidos automaticamente)
- **Faixa de abertura:** 09:30–09:45 em Nova York. Isso dá 10:30–10:45 em Brasília quando NY está no horário de verão (mar–nov) e 11:30–11:45 no resto do ano.
- **Feriados:** a lista de feriados da NYSE está em `config.default.json` → `neon.nyseHolidays`. Ela precisa ser atualizada todo ano.

## Ativos
- **Ativo inicial:** só o BTCUSDT (`neon.activeSymbols`).
- **Monitorar mais ativos:** coloque mais pares nessa lista, por exemplo `["BTCUSDT","ETHUSDT"]`, no seu `config.json`.

## Telegram (grátis, opcional)
1. No Telegram, fale com o **@BotFather** → `/newbot` → ele te dá um **token**. Você mesmo cria o bot. Eu não crio contas.
2. Mande qualquer mensagem para o seu bot. Depois abra `https://api.telegram.org/bot<TOKEN>/getUpdates` e copie o número em `"chat":{"id": ...}`.
3. Antes de rodar o monitor, defina as variáveis **só nessa janela do PowerShell** (não grave em arquivo do repositório):
   ```
   $env:TELEGRAM_BOT_TOKEN = "seu-token"
   $env:TELEGRAM_CHAT_ID = "seu-chat-id"
   node src/neon/cli.js monitor
   ```

Sem essas variáveis, os alertas aparecem só no terminal e ficam gravados em `state/neon/alertas.jsonl`.

## Modelo de notificação (saída real do código, com preços de teste)
```
🟢 POSSÍVEL COMPRA — BTC/USDT
🕒 15/07, 11:15 (Brasília) · 15/07, 10:15 (Nova York)
💲 Preço observado: 1.018 · Fonte: Binance Spot (dados públicos), candle de 15m fechado
📐 Estratégia: NY Opening Range Breakout
📝 Critérios experimentais de compra atendidos (Martelo no reteste de 1.010).
🕯️ Padrão técnico: Martelo
✅ A favor: Rompimento confirmado por fechamento acima de 1.010; Reteste da região com martelo em candle fechado
🎯 Entrada possível: 1.018 · Stop Loss: 1.010 · Take Profit: 1.060
⚖️ R:R após custos: 3,74
📦 Tamanho máximo estimado: 0.474 (482,53) · Risco 4,9983 (0,50% do capital) · Custos estimados 1,2063
🚫 Invalidação: Fechar abaixo de 1.007,5 ou tocar o stop 1.010
⏳ Validade: até 15/07, 13:45 (Brasília)
📚 Neon Mentor:
• O que aconteceu? Rompeu o teto, voltou para testar e fechou um candle de rejeição (Martelo). O plano tem entrada 1.018, stop 1.010 e alvo 1.060.
• Por quê? Os compradores defenderam o teto antigo, que agora funcionou como chão.
• O que significa? A sequência da estratégia ficou completa. É uma POSSIBILIDADE, não uma garantia.
• Conceito: Rompimento + reteste + rejeição: o teto quebrado virou chão.
• Bom ou ruim? Bom: o risco está definido (stop) e o alvo paga 3,74× o risco depois dos custos. Ruim: pode dar errado e bater no stop.
• O que observar agora: Se você decidir entrar: entrar manualmente, colocar o stop na hora e registrar no diário.
• Perde a validade se: Fechar abaixo de 1.007,5 ou tocar o stop 1.010
• Segundo a estratégia: Pela estratégia, a compra pode ser AVALIADA. A decisão e a execução são só suas.
⚠️ Sinal técnico experimental, não é garantia de lucro. A decisão e a execução são exclusivamente manuais.
```

## TradingView
Arquivos:
- `pine/neon-snake-indicator.pine`: o indicador visual completo.
- `pine/neon-snake-orb-strategy.pine`: a estratégia, só para o Testador de Estratégia.

Os dois são **Pine Script v6**. O verificador ao vivo do editor Pine do TradingView foi testado com um erro proposital (ele acusou o erro) e depois apontou **0 erros e 0 avisos** nos dois scripts. Eles **ainda não foram adicionados ao gráfico nem salvos**, porque o plano grátis permite só 1 script salvo e você já tem um.

**Para usar:**
1. Abra o gráfico **BINANCE:BTCUSDT** no tempo de **15 minutos**.
2. Abra o **Editor Pine** → nome do script → **Criar novo → Indicador**.
3. Apague o conteúdo, cole o arquivo `.pine` e clique em **Adicionar ao gráfico**.
4. Nas configurações do indicador, liste e desligue cada camada (EMA, PDH/PDL, faixa de NY, pivôs, S/R, LTA/LTB, marcas, plano, painel).

**Limitações conhecidas do Pine:**
- O Pine não conhece os feriados da NYSE. O monitor Node conhece.
- O TradingView decide sozinho a ordem de stop e alvo dentro de um candle. O backtest Node sempre assume stop primeiro.

**Desenhos e cores:**
- Fundo preto e velas verde/vermelho.
- EMA 20 azul e EMA 200 amarela.
- PDH/PDL em roxo.
- Faixa de NY em caixa ciano.
- Topos e fundos marcados com triângulos.
- S/R em linhas pontilhadas.
- LTA verde e LTB vermelha.
- Etiquetas de ROMPEU, RETESTE, FALSO, BLOQUEADO, POSSÍVEL COMPRA, ALVO e STOP.
- Linhas de entrada, stop e alvo.
- Painel com as tendências do semanal, diário, 4h e 1h, a estrutura do 15m, a posição em relação à EMA200, o estado da estratégia, o último padrão, o R:R e o aviso "Execução: somente manual".

**MCP oficial do TradingView:** existe, em beta desde set/2026, mas **exige o plano Essential ou superior**. Por isso não foi usado, e ele também não serve de fonte automática de dados para o monitor.

## Gratuito x pago

| Recurso | Custo | Situação |
|---|---|---|
| Dados públicos da Binance (REST + WebSocket) | Grátis | Em uso |
| Node.js, testes, backtest | Grátis | Em uso |
| GitHub (repositório, Pages) | Grátis | Em uso |
| Telegram Bot | Grátis | Opcional; você cria o bot |
| TradingView Básico | Grátis | Indicador funciona; 2 indicadores por gráfico, 1 script salvo, **sem alertas técnicos nem webhooks** |
| TradingView Essential ou superior | **Pago** | Libera alertas do indicador, webhooks e o MCP oficial. **Não contratado** |
| Servidor 24h (VPS) | **Pago**, a partir de alguns dólares por mês | Preciso da sua autorização antes de contratar. **Não contratado** |
| GitHub Actions como "servidor" | Grátis | Agenda pouco confiável (já vimos rodar poucas vezes). Não serve para WebSocket contínuo |

## Segunda estratégia (Pivô/Pullback)
- **Configuração:** fica em `neon.strategies.pivotPullback` e começa **desligada** (`false`).
- **Situação atual:** ela ainda **não está ligada ao monitor do NEON**. A versão que existe hoje é a estratégia de continuação de tendência do pa-bot (`src/strategy.js`), com backtest próprio (`node src/cli.js backtest`).
- **Antes de ativar:** ela precisa de validação separada da estratégia de NY.

## Segurança
- **Sem execução:** o NEON não importa nem usa `src/liveBroker.js` (o módulo de execução antigo do pa-bot) nem nenhuma rota de ordens.
- **Nada guardado:**
  - nenhuma chave da Binance
  - nenhum token no repositório
  - estado e diário só em `state/neon/`, que fica fora do git
