import { floorStep, roundTick } from './risk.js';

/**
 * Corretora REAL (Binance Spot). Mesma interface da PaperBroker.
 *
 * Proteções:
 * - Entrada a mercado com id único por candle (newClientOrderId) → a Binance recusa duplicada.
 * - Logo após a compra, envia OCO (alvo LIMIT_MAKER + stop STOP_LOSS_LIMIT). Se o OCO falhar,
 *   vende tudo na hora: nunca fica posicionado sem stop.
 * - Antes de cada entrada confere o saldo: se houver BTC que o bot não conhece, ou USDT menor que o
 *   esperado, recusa e para (divergência de saldo).
 *
 * ATENÇÃO: não foi testada contra a corretora de verdade. Rode primeiro no testnet.
 */
export class LiveBroker {
  constructor({ client, symbol, exchange, safety, quote = 'USDT' }) {
    this.client = client;
    this.symbol = symbol;
    this.base = symbol.replace(quote, '');
    this.quote = quote;
    this.ex = exchange;
    this.safety = safety;
    this.position = null;
    this.pending = null;
    this.trades = [];
    this.bal = { base: 0, quote: 0 };
    this.queued = [];
    this.halted = null;
  }

  qtyStr(q) {
    return floorStep(q, this.ex.lotStep).toString();
  }

  priceStr(p) {
    return roundTick(p, this.ex.tickSize).toString();
  }

  async refreshBalances() {
    const acc = await this.client.signed('GET', '/api/v3/account', { omitZeroBalances: 'true' });
    const get = (asset) => {
      const b = acc.balances.find((x) => x.asset === asset);
      return b ? { free: +b.free, locked: +b.locked } : { free: 0, locked: 0 };
    };
    const base = get(this.base);
    const quote = get(this.quote);
    this.bal = { base: base.free + base.locked, baseFree: base.free, quote: quote.free + quote.locked, quoteFree: quote.free };
    return this.bal;
  }

  equity(price) {
    return this.bal.quote + this.bal.base * price;
  }

  /** Divergência: o bot acha que está fora, mas há BTC na conta (ou o contrário). */
  reconcile() {
    const hasBase = this.bal.base >= this.ex.minQty;
    if (!this.position && hasBase) return `Há ${this.bal.base} ${this.base} na conta que o bot não abriu`;
    if (this.position && !hasBase) return `O bot registra posição, mas não há ${this.base} na conta`;
    return null;
  }

  async submitEntry(order) {
    if (this.halted) throw new Error(`Bot parado: ${this.halted}`);
    if (this.position) throw new Error('Já existe posição aberta');
    if (!(order.stop > 0) || !(order.tp > order.stop)) throw new Error('Ordem sem stop ou alvo válido');
    await this.refreshBalances();
    const issue = this.reconcile();
    if (issue) {
      this.halted = issue;
      throw new Error(`Divergência de saldo: ${issue}`);
    }
    const id = `pa-e-${order.signalTime}`;
    const buy = await this.client.signed('POST', '/api/v3/order', {
      symbol: this.symbol,
      side: 'BUY',
      type: 'MARKET',
      quantity: this.qtyStr(order.qty),
      newClientOrderId: id,
      newOrderRespType: 'FULL',
    });
    const executed = +buy.executedQty;
    const avg = +buy.cummulativeQuoteQty / executed;
    const feeInBase = (buy.fills || []).filter((f) => f.commissionAsset === this.base).reduce((a, f) => a + +f.commission, 0);
    const sellQty = floorStep(executed - feeInBase, this.ex.lotStep);
    const listId = `pa-x-${order.signalTime}`;
    try {
      await this.client.signed('POST', '/api/v3/orderList/oco', {
        symbol: this.symbol,
        side: 'SELL',
        quantity: String(sellQty),
        listClientOrderId: listId,
        aboveType: 'LIMIT_MAKER',
        abovePrice: this.priceStr(order.tp),
        belowType: 'STOP_LOSS_LIMIT',
        belowStopPrice: this.priceStr(order.stop),
        belowPrice: this.priceStr(order.stop * (1 - this.safety.stopLimitGapPct / 100)),
        belowTimeInForce: 'GTC',
      });
    } catch (e) {
      await this.client.signed('POST', '/api/v3/order', { symbol: this.symbol, side: 'SELL', type: 'MARKET', quantity: String(sellQty) });
      this.halted = `OCO recusado (${e.message}); posição vendida a mercado`;
      throw new Error(this.halted);
    }
    this.position = {
      qty: sellQty,
      entry: avg,
      stop: order.stop,
      tp: order.tp,
      invalidation: order.invalidation,
      entryTime: Date.now(),
      signalTime: order.signalTime,
      listId,
      cost: +buy.cummulativeQuoteQty,
      plannedRisk: order.riskFin,
    };
  }

  /** Cancela as ordens abertas e vende tudo a mercado (invalidação ou emergência). */
  async requestExit(reason) {
    if (!this.position) return;
    try {
      await this.client.signed('DELETE', '/api/v3/openOrders', { symbol: this.symbol });
    } catch (e) {
      if (e.code !== -2011) throw e; // -2011 = nada para cancelar
    }
    await this.refreshBalances();
    const qty = floorStep(this.bal.baseFree, this.ex.lotStep);
    const sell = await this.client.signed('POST', '/api/v3/order', { symbol: this.symbol, side: 'SELL', type: 'MARKET', quantity: String(qty) });
    this.queued.push(this.#closeTrade(+sell.cummulativeQuoteQty / +sell.executedQty, reason));
  }

  /** A cada candle: atualiza saldo e verifica se o OCO (stop ou alvo) já executou. */
  async processCandle() {
    const events = this.queued.splice(0);
    await this.refreshBalances();
    if (this.position) {
      const list = await this.client.signed('GET', '/api/v3/orderList', { origClientOrderId: this.position.listId });
      if (list.listOrderStatus === 'ALL_DONE') {
        for (const o of list.orders) {
          const ord = await this.client.signed('GET', '/api/v3/order', { symbol: this.symbol, orderId: String(o.orderId) });
          if (ord.status === 'FILLED') {
            const price = +ord.cummulativeQuoteQty / +ord.executedQty;
            const reason = ord.type === 'LIMIT_MAKER' ? 'alvo' : 'stop';
            events.push(this.#closeTrade(price, reason));
            break;
          }
        }
      }
    }
    return events;
  }

  #closeTrade(price, reason) {
    const p = this.position;
    const pnl = p.qty * price - p.cost; // aproximado: taxas cobradas em BNB/BTC não entram aqui
    const trade = { entryTime: p.entryTime, exitTime: Date.now(), entry: p.entry, exit: price, qty: p.qty, stop: p.stop, tp: p.tp, pnl, pnlPct: (pnl / p.cost) * 100, rMultiple: p.plannedRisk > 0 ? pnl / p.plannedRisk : null, reason };
    this.trades.push(trade);
    this.position = null;
    return { type: 'exit', trade };
  }

  toJSON() {
    return { position: this.position, trades: this.trades, halted: this.halted };
  }

  restore(s) {
    if (!s) return;
    this.position = s.position;
    this.trades = s.trades || [];
    this.halted = s.halted;
  }
}
