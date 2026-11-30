import assert from "node:assert/strict";
import test from "node:test";
import {
  STARTING_CASH,
  applyQuotes,
  createPortfolio,
  executeOrder,
  getInstrument,
  instruments,
  isPortfolio,
  marketInstruments,
  resetQuotes,
  searchIndices,
  searchInstruments,
  summarizePortfolio,
  validateOrder
} from "../src/core/trading.js";

test("creates an empty funded portfolio", () => {
  assert.deepEqual(createPortfolio(), { cash: STARTING_CASH, positions: {} });
  assert.equal(getInstrument("AAPL").name, "Apple");
  assert.equal(getInstrument("UNKNOWN"), undefined);
});

test("validates every order constraint", () => {
  const empty = createPortfolio();
  assert.equal(validateOrder(empty, { symbol: "UNKNOWN", side: "buy", quantity: 1 }), "Select a supported asset.");
  assert.equal(validateOrder(empty, { symbol: "AAPL", side: "buy", quantity: 0 }), "Shares must be a whole number between 1 and 10,000.");
  assert.equal(validateOrder(empty, { symbol: "AAPL", side: "buy", quantity: 10_001 }), "Shares must be a whole number between 1 and 10,000.");
  assert.equal(validateOrder(empty, { symbol: "AAPL", side: "buy", quantity: 1.5 }), "Shares must be a whole number between 1 and 10,000.");
  assert.equal(validateOrder(empty, { symbol: "AAPL", side: "hold", quantity: 1 }), "Choose buy or sell.");
  assert.equal(validateOrder(empty, { symbol: "AAPL", side: "buy", quantity: 10_000 }), "This order exceeds your available cash.");
  assert.equal(validateOrder(empty, { symbol: "AAPL", side: "sell", quantity: 1 }), "You cannot sell more shares than you own.");
  assert.equal(validateOrder(empty, { symbol: "AAPL", side: "buy", quantity: "2" }), "");
});

test("validates fractional crypto quantities up to eight decimal places", () => {
  const empty = createPortfolio();
  const quantityError = "Quantity must be between 0.00000001 and 1,000,000 with up to 8 decimal places.";
  assert.equal(validateOrder(empty, { symbol: "BTC", side: "buy", quantity: 0.00000001 }), "");
  assert.equal(validateOrder(empty, { symbol: "BTC", side: "buy", quantity: "0.05" }), "");
  assert.equal(validateOrder(empty, { symbol: "BTC", side: "buy", quantity: 0.000000001 }), quantityError);
  assert.equal(validateOrder(empty, { symbol: "BTC", side: "buy", quantity: 0.123456789 }), quantityError);
  assert.equal(validateOrder(empty, { symbol: "BTC", side: "buy", quantity: 0 }), quantityError);
  assert.equal(validateOrder(empty, { symbol: "BTC", side: "buy", quantity: "abc" }), quantityError);
  assert.equal(validateOrder(empty, { symbol: "DOGE", side: "buy", quantity: 1_000_001 }), quantityError);
  assert.equal(validateOrder(empty, { symbol: "DOGE", side: "buy", quantity: 1_000_000 }), "This order exceeds your available cash.");
  assert.equal(validateOrder(empty, { symbol: "BTC", side: "buy", quantity: 2 }), "This order exceeds your available cash.");
  assert.equal(validateOrder(empty, { symbol: "BTC", side: "sell", quantity: 0.01 }), "You cannot sell more BTC than you own.");
});

test("trades fractional crypto and closes positions without floating-point dust", () => {
  const first = executeOrder(createPortfolio(), { symbol: "ETH", side: "buy", quantity: 0.1 });
  const second = executeOrder(first.portfolio, { symbol: "ETH", side: "buy", quantity: 0.2 });
  assert.equal(second.error, "");
  assert.equal(second.portfolio.positions.ETH.quantity, 0.3);

  const partial = executeOrder(second.portfolio, { symbol: "ETH", side: "sell", quantity: 0.1 });
  assert.equal(partial.portfolio.positions.ETH.quantity, 0.2);

  const closed = executeOrder(partial.portfolio, { symbol: "ETH", side: "sell", quantity: 0.2 });
  assert.deepEqual(closed.portfolio, { cash: STARTING_CASH, positions: {} });
});

test("rejects crypto trades when the position cannot preserve the requested precision", () => {
  const portfolio = {
    cash: STARTING_CASH,
    positions: { DOGE: { quantity: 134_217_728, averagePrice: 0.3842 } }
  };
  const order = { symbol: "DOGE", side: "buy", quantity: 0.00000001 };
  const error = "This order cannot preserve the position's quantity precision.";

  assert.equal(validateOrder(portfolio, order), error);
  assert.deepEqual(executeOrder(portfolio, order), { portfolio, error });
});

test("buys, adds to, partially sells, and closes a position", () => {
  const first = executeOrder(createPortfolio(), { symbol: "AAPL", side: "buy", quantity: 2 });
  assert.equal(first.error, "");
  assert.equal(first.portfolio.positions.AAPL.quantity, 2);
  assert.equal(first.portfolio.cash, STARTING_CASH - 464.28);

  const second = executeOrder(first.portfolio, { symbol: "AAPL", side: "buy", quantity: 1 });
  assert.equal(second.portfolio.positions.AAPL.quantity, 3);
  assert.equal(second.portfolio.positions.AAPL.averagePrice, 232.14);

  const partial = executeOrder(second.portfolio, { symbol: "AAPL", side: "sell", quantity: 1 });
  assert.deepEqual(partial.portfolio.positions.AAPL, { quantity: 2, averagePrice: 232.14 });

  const closed = executeOrder(partial.portfolio, { symbol: "AAPL", side: "sell", quantity: 2 });
  assert.deepEqual(closed.portfolio.positions, {});
  assert.equal(closed.portfolio.cash, STARTING_CASH);
});

test("does not change the portfolio after an invalid order", () => {
  const portfolio = createPortfolio();
  assert.deepEqual(
    executeOrder(portfolio, { symbol: "AAPL", side: "sell", quantity: 1 }),
    { portfolio, error: "You cannot sell more shares than you own." }
  );
});

test("summarizes empty, profitable, and losing positions", () => {
  assert.deepEqual(summarizePortfolio(createPortfolio()), {
    cash: STARTING_CASH,
    positions: [],
    portfolioValue: STARTING_CASH,
    dailyChange: 0
  });
  const portfolio = {
    cash: 50_000,
    positions: {
      AAPL: { quantity: 2, averagePrice: 200 },
      MSFT: { quantity: 1, averagePrice: 450 }
    }
  };
  const summary = summarizePortfolio(portfolio);
  assert.ok(Math.abs(summary.positions[0].returnValue - 64.28) < Number.EPSILON * 256);
  assert.ok(Math.abs(summary.positions[1].returnValue + 31.21) < Number.EPSILON * 256);
  assert.ok(Math.abs(summary.portfolioValue - 50_883.07) < Number.EPSILON * 256);
  assert.ok(summary.dailyChange > 0);
});

test("recognizes only structurally valid portfolios", () => {
  const valid = { cash: 1, positions: { AAPL: { quantity: 1, averagePrice: 100 } } };
  assert.equal(isPortfolio(valid), true);
  assert.equal(isPortfolio(null), false);
  assert.equal(isPortfolio("portfolio"), false);
  assert.equal(isPortfolio({ cash: "1", positions: {} }), false);
  assert.equal(isPortfolio({ cash: -1, positions: {} }), false);
  assert.equal(isPortfolio({ cash: 1 }), false);
  assert.equal(isPortfolio({ cash: 1, positions: [] }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { BAD: { quantity: 1, averagePrice: 1 } } }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { AAPL: null } }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { AAPL: { quantity: 1.2, averagePrice: 1 } } }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { AAPL: { quantity: "1", averagePrice: 1 } } }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { AAPL: { quantity: 2 ** 53, averagePrice: 1 } } }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { BTC: { quantity: 0.00000001, averagePrice: 97_000 } } }), true);
  assert.equal(isPortfolio({ cash: 1, positions: { BTC: { quantity: 0.000000001, averagePrice: 97_000 } } }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { AAPL: { quantity: 0, averagePrice: 1 } } }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { AAPL: { quantity: 1, averagePrice: "1" } } }), false);
  assert.equal(isPortfolio({ cash: 1, positions: { AAPL: { quantity: 1, averagePrice: 0 } } }), false);
});

test("searches instruments across names, exchanges, and identifiers", () => {
  assert.deepEqual(searchInstruments("").length, 12);
  assert.deepEqual(searchInstruments("   ").length, 12);
  assert.deepEqual(searchInstruments(undefined).length, 12);
  assert.deepEqual(searchInstruments("hsbc").map((instrument) => instrument.symbol), ["HSBA"]);
  assert.deepEqual(searchInstruments("crypto").map((instrument) => instrument.symbol), ["BTC", "ETH", "SOL", "XRP", "ADA", "DOGE"]);
  assert.deepEqual(searchInstruments("bitcoin").map((instrument) => instrument.symbol), ["BTC"]);
  assert.deepEqual(searchInstruments("XETRA").map((instrument) => instrument.symbol), ["SAP"]);
  assert.deepEqual(searchInstruments("US88160R1014").map((instrument) => instrument.symbol), ["TSLA"]);
  assert.deepEqual(searchInstruments("594918104").map((instrument) => instrument.symbol), ["MSFT"]);
  assert.deepEqual(searchInstruments("2046251").map((instrument) => instrument.symbol), ["AAPL"]);
  assert.deepEqual(searchInstruments("apple nasdaq").map((instrument) => instrument.symbol), ["AAPL"]);
  assert.deepEqual(searchInstruments("apple lse"), []);
  assert.deepEqual(searchInstruments("zzzz"), []);
});

test("ignores punctuation and matches comma separated queries", () => {
  assert.deepEqual(searchInstruments("aapl.").map((instrument) => instrument.symbol), ["AAPL"]);
  assert.deepEqual(searchInstruments("US-8816-0R1014").map((instrument) => instrument.symbol), ["TSLA"]);
  assert.deepEqual(searchInstruments("tsla, msft").map((instrument) => instrument.symbol), ["MSFT", "TSLA"]);
  assert.deepEqual(searchInstruments("apple nasdaq, hsbc").map((instrument) => instrument.symbol), ["AAPL", "HSBA"]);
  assert.deepEqual(searchInstruments(",,").length, 12);
  assert.deepEqual(searchIndices("nikkei, dax").map((index) => index.code), ["NKY", "DAX"]);
});

test("searches indices by name and code", () => {
  assert.deepEqual(searchIndices("nikkei").map((index) => index.code), ["NKY"]);
  assert.deepEqual(searchIndices("ukx").map((index) => index.name), ["FTSE 100"]);
  assert.deepEqual(searchIndices("s&p").map((index) => index.code), ["SPX"]);
  assert.deepEqual(searchIndices("").length, 4);
  assert.deepEqual(searchIndices("zzzz"), []);
});

test("applies and resets live quotes across the instrument list", () => {
  const live = applyQuotes([{ symbol: "AAPL", price: 300, previousClose: 290, asOf: "2026-01-05T09:00:00.000Z" }]);
  assert.equal(live.length, instruments.length);
  assert.equal(marketInstruments(), live);
  assert.equal(getInstrument("AAPL").price, 300);
  assert.equal(getInstrument("AAPL").source, "live");
  assert.equal(searchInstruments("apple")[0].price, 300);
  assert.equal(getInstrument("MSFT").price, 418.79);

  assert.equal(resetQuotes(), instruments);
  assert.equal(getInstrument("AAPL").price, 232.14);
  assert.equal(searchInstruments("")[0].price, 232.14);
});
