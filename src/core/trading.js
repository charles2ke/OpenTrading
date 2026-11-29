import { mergeQuotes } from "./quotes.js";

export const STARTING_CASH = 100_000;

export const ASSET_CLASSES = Object.freeze({
  stock: Object.freeze({
    quantityLabel: "Shares",
    decimals: 0,
    minQuantity: 1,
    maxQuantity: 10_000,
    quantityError: "Shares must be a whole number between 1 and 10,000."
  }),
  crypto: Object.freeze({
    quantityLabel: "Quantity",
    decimals: 8,
    minQuantity: 0.00000001,
    maxQuantity: 1_000_000,
    quantityError: "Quantity must be between 0.00000001 and 1,000,000 with up to 8 decimal places."
  })
});

export const instruments = Object.freeze([
  { symbol: "AAPL", ticker: "AAPL", isin: "US0378331005", cusip: "037833100", sedol: "2046251", name: "Apple", exchange: "NASDAQ", country: "US", assetClass: "stock", price: 232.14, previousClose: 228.76 },
  { symbol: "MSFT", ticker: "MSFT", isin: "US5949181045", cusip: "594918104", sedol: "2588173", name: "Microsoft", exchange: "NASDAQ", country: "US", assetClass: "stock", price: 418.79, previousClose: 420.43 },
  { symbol: "TSLA", ticker: "TSLA", isin: "US88160R1014", cusip: "88160R101", sedol: "B616C79", name: "Tesla", exchange: "NASDAQ", country: "US", assetClass: "stock", price: 351.62, previousClose: 342.11 },
  { symbol: "7203", ticker: "7203", isin: "JP3633400001", cusip: "892331307", sedol: "6900643", name: "Toyota Motor", exchange: "TSE", country: "JP", assetClass: "stock", price: 18.42, previousClose: 18.19 },
  { symbol: "SAP", ticker: "SAP", isin: "DE0007164600", cusip: "803054204", sedol: "4846288", name: "SAP", exchange: "XETRA", country: "DE", assetClass: "stock", price: 271.24, previousClose: 267.8 },
  { symbol: "HSBA", ticker: "HSBA", isin: "GB0005405286", cusip: "404280406", sedol: "0540528", name: "HSBC", exchange: "LSE", country: "GB", assetClass: "stock", price: 13.76, previousClose: 13.59 },
  { symbol: "BTC", ticker: "BTC", name: "Bitcoin", exchange: "CRYPTO", assetClass: "crypto", price: 97_250.4, previousClose: 95_812.75 },
  { symbol: "ETH", ticker: "ETH", name: "Ethereum", exchange: "CRYPTO", assetClass: "crypto", price: 3_612.85, previousClose: 3_540.1 },
  { symbol: "SOL", ticker: "SOL", name: "Solana", exchange: "CRYPTO", assetClass: "crypto", price: 238.42, previousClose: 244.97 },
  { symbol: "XRP", ticker: "XRP", name: "XRP", exchange: "CRYPTO", assetClass: "crypto", price: 2.3148, previousClose: 2.2861 },
  { symbol: "ADA", ticker: "ADA", name: "Cardano", exchange: "CRYPTO", assetClass: "crypto", price: 0.9874, previousClose: 1.0125 },
  { symbol: "DOGE", ticker: "DOGE", name: "Dogecoin", exchange: "CRYPTO", assetClass: "crypto", price: 0.3842, previousClose: 0.3716 }
]);

export const indices = Object.freeze([
  { name: "S&P 500", code: "SPX", flag: "🇺🇸", value: 6481.4, change: 0.72 },
  { name: "FTSE 100", code: "UKX", flag: "🇬🇧", value: 9312.05, change: 0.31 },
  { name: "Nikkei 225", code: "NKY", flag: "🇯🇵", value: 42520.27, change: -0.46 },
  { name: "DAX", code: "DAX", flag: "🇩🇪", value: 24309.62, change: 0.58 }
]);

let liveInstruments = instruments;

export function marketInstruments() {
  return liveInstruments;
}

export function applyQuotes(quotes) {
  liveInstruments = Object.freeze(mergeQuotes(instruments, quotes).map((instrument) => Object.freeze(instrument)));
  return liveInstruments;
}

export function resetQuotes() {
  liveInstruments = instruments;
  return liveInstruments;
}

function normalizeSearchText(value) {
  return value.toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim();
}

function searchTerms(query) {
  return String(query ?? "")
    .split(",")
    .map((group) => normalizeSearchText(group).split(" ").filter(Boolean))
    .filter((terms) => terms.length > 0);
}

function matchesTerms(fields, termGroups) {
  const haystack = normalizeSearchText(fields.join(" "));
  return termGroups.some((terms) => terms.every((term) => haystack.includes(term)));
}

export function searchInstruments(query) {
  const termGroups = searchTerms(query);
  if (termGroups.length === 0) return [...liveInstruments];
  return liveInstruments.filter((instrument) => matchesTerms(
    [instrument.symbol, instrument.ticker, instrument.isin, instrument.cusip, instrument.sedol, instrument.name, instrument.exchange, instrument.country],
    termGroups
  ));
}

export function searchIndices(query) {
  const termGroups = searchTerms(query);
  if (termGroups.length === 0) return [...indices];
  return indices.filter((index) => matchesTerms([index.name, index.code], termGroups));
}

export function createPortfolio() {
  return { cash: STARTING_CASH, positions: {} };
}

export function getInstrument(symbol) {
  return liveInstruments.find((instrument) => instrument.symbol === symbol);
}

export function quantityRules(symbol) {
  const instrument = getInstrument(symbol);
  return instrument ? ASSET_CLASSES[instrument.assetClass] : undefined;
}

// Rounding to the asset's precision keeps fractional positions free of floating-point dust (0.1 + 0.2 - 0.3 === 0).
function roundQuantity(quantity, decimals) {
  return Number(quantity.toFixed(decimals));
}

function isQuantity(quantity, decimals) {
  return Number.isFinite(quantity) &&
    quantity > 0 &&
    quantity <= Number.MAX_SAFE_INTEGER &&
    roundQuantity(quantity, decimals) === quantity;
}

export function validateOrder(portfolio, order) {
  const instrument = getInstrument(order.symbol);
  if (!instrument) return "Select a supported asset.";
  const rules = ASSET_CLASSES[instrument.assetClass];
  const quantity = Number(order.quantity);
  if (!isQuantity(quantity, rules.decimals) || quantity < rules.minQuantity || quantity > rules.maxQuantity) return rules.quantityError;
  if (order.side !== "buy" && order.side !== "sell") return "Choose buy or sell.";
  const currentQuantity = portfolio.positions[order.symbol]?.quantity ?? 0;
  if (order.side === "sell" && quantity > currentQuantity) {
    return `You cannot sell more ${instrument.assetClass === "stock" ? "shares" : instrument.symbol} than you own.`;
  }
  const direction = order.side === "buy" ? 1 : -1;
  const nextQuantity = roundQuantity(currentQuantity + direction * quantity, rules.decimals);
  if (roundQuantity(nextQuantity - currentQuantity, rules.decimals) !== direction * quantity) {
    return "This order cannot preserve the position's quantity precision.";
  }
  if (order.side === "buy" && instrument.price * quantity > portfolio.cash) return "This order exceeds your available cash.";
  return "";
}

export function executeOrder(portfolio, order) {
  const error = validateOrder(portfolio, order);
  if (error) return { portfolio, error };

  const quantity = Number(order.quantity);
  const instrument = getInstrument(order.symbol);
  const existing = portfolio.positions[order.symbol] ?? { quantity: 0, averagePrice: 0 };
  const direction = order.side === "buy" ? 1 : -1;
  const nextQuantity = roundQuantity(existing.quantity + direction * quantity, ASSET_CLASSES[instrument.assetClass].decimals);
  const nextPositions = { ...portfolio.positions };

  if (nextQuantity === 0) {
    delete nextPositions[order.symbol];
  } else {
    nextPositions[order.symbol] = {
      quantity: nextQuantity,
      averagePrice: order.side === "buy"
        ? ((existing.averagePrice * existing.quantity) + (instrument.price * quantity)) / nextQuantity
        : existing.averagePrice
    };
  }

  return {
    portfolio: {
      cash: portfolio.cash - direction * instrument.price * quantity,
      positions: nextPositions
    },
    error: ""
  };
}

export function summarizePortfolio(portfolio) {
  const positions = Object.entries(portfolio.positions).map(([symbol, position]) => {
    const instrument = getInstrument(symbol);
    const value = instrument.price * position.quantity;
    const returnValue = (instrument.price - position.averagePrice) * position.quantity;
    return { ...instrument, ...position, value, returnValue };
  });
  const holdingsValue = positions.reduce((total, position) => total + position.value, 0);
  return {
    cash: portfolio.cash,
    positions,
    portfolioValue: portfolio.cash + holdingsValue,
    dailyChange: positions.reduce(
      (total, position) => total + (position.price - position.previousClose) * position.quantity,
      0
    )
  };
}

export function isPortfolio(value) {
  if (!value || typeof value !== "object" || !Number.isFinite(value.cash) || value.cash < 0) return false;
  if (!value.positions || typeof value.positions !== "object" || Array.isArray(value.positions)) return false;
  return Object.entries(value.positions).every(([symbol, position]) => {
    const rules = quantityRules(symbol);
    return Boolean(rules) &&
      isQuantity(position?.quantity, rules.decimals) &&
      Number.isFinite(position.averagePrice) &&
      position.averagePrice > 0;
  });
}
