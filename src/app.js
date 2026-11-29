import { applyQuotes, executeOrder, getInstrument, marketInstruments, quantityRules, searchIndices, searchInstruments, summarizePortfolio } from "./core/trading.js";
import { watchedSymbols } from "./core/news.js";
import { initNavigation } from "./navigation.js";
import { loadPortfolio, loadRemotePortfolio, savePortfolio, saveRemotePortfolio } from "./core/storage.js";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const preciseCurrency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const quantityFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });
const relativeTime = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
let portfolio = loadPortfolio(localStorage);
let installPrompt;
let newsRequestId = 0;
let toastTimer;
let searchQuery = "";

const byId = (id) => document.getElementById(id);
const dialog = byId("trade-dialog");
const form = byId("trade-form");
const symbolSelect = byId("symbol");
const quantityInput = byId("quantity");

function formatPrice(price) {
  return price < 1 ? preciseCurrency.format(price) : currency.format(price);
}

function tickerBadge(instrument) {
  return `<span class="ticker${instrument.assetClass === "crypto" ? " crypto" : ""}">${instrument.symbol.slice(0, 2)}</span>`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function showToast(message) {
  const toast = byId("toast");
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3000);
}

function greetingFor(date) {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function formatRelativeTime(isoDate) {
  const minutes = Math.round((Date.parse(isoDate) - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return relativeTime.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relativeTime.format(hours, "hour");
  return relativeTime.format(Math.round(hours / 24), "day");
}

const KNOWN_NEWS_SOURCES = new Set(["news", "twitter"]);

function newsSourceClass(source) {
  return KNOWN_NEWS_SOURCES.has(source) ? source : "other";
}

function safeArticleUrl(url) {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol) ? url : "";
  } catch {
    return "";
  }
}

function renderNews(articles, emptyMessage) {
  byId("news-feed").removeAttribute("aria-busy");
  byId("news-feed").innerHTML = articles.map((article) => `
    <article class="news-item">
      <span class="news-source ${newsSourceClass(article.source)}">${escapeHtml(article.source)}</span>
      <a href="${escapeHtml(safeArticleUrl(article.url))}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(article.title)}</strong></a>
      <small>${escapeHtml(article.symbol)} · ${escapeHtml(formatRelativeTime(article.publishedAt))}${article.author ? ` · ${escapeHtml(article.author)}` : ""}</small>
    </article>`).join("");
  const empty = byId("empty-news");
  empty.hidden = articles.length > 0;
  if (emptyMessage) empty.textContent = emptyMessage;
}

function showNewsLoading() {
  byId("news-status").textContent = "Loading news…";
  byId("news-feed").setAttribute("aria-busy", "true");
  byId("empty-news").hidden = true;
  byId("news-feed").innerHTML = Array.from({ length: 3 }, () => `
    <article class="news-item news-skeleton" aria-hidden="true">
      <span class="skeleton-line short"></span>
      <span class="skeleton-line"></span>
      <span class="skeleton-line medium"></span>
    </article>`).join("");
}

async function loadNews() {
  const symbols = watchedSymbols(portfolio);
  const requestId = ++newsRequestId;
  if (symbols.length === 0) {
    byId("news-status").textContent = "Updated just now";
    renderNews([], "No news yet. Buy a stock or crypto to follow its headlines and posts.");
    return;
  }
  try {
    showNewsLoading();
    const query = new URLSearchParams({ symbols: symbols.join(",") });
    const response = await fetch(`./api/news?${query}`, { credentials: "same-origin" });
    if (requestId !== newsRequestId) return;
    if (!response.ok) {
      byId("news-status").textContent = "News feed unavailable";
      renderNews([], "News feed is not configured yet. Add API keys to see headlines and posts.");
      return;
    }
    const { articles } = await response.json();
    byId("news-status").textContent = "Updated just now";
    renderNews(Array.isArray(articles) ? articles : [], "No recent news for your watched assets.");
  } catch {
    if (requestId !== newsRequestId) return;
    byId("news-status").textContent = "News feed unavailable";
    renderNews([], "News feed is not configured yet. Add API keys to see headlines and posts.");
  }
}

const QUOTE_REFRESH_MS = 60_000;

async function loadQuotes() {
  try {
    const response = await fetch("./api/quotes", { credentials: "same-origin" });
    if (!response.ok) return;
    const { quotes } = await response.json();
    if (!Array.isArray(quotes) || quotes.length === 0) return;
    applyQuotes(quotes);
    const latest = quotes.map((quote) => Date.parse(quote?.asOf)).filter((time) => !Number.isNaN(time));
    byId("market-status").textContent = latest.length > 0
      ? `Live prices ${formatRelativeTime(new Date(Math.max(...latest)).toISOString())}`
      : "Live prices";
    renderMarkets();
    render();
    updateOrderForm();
  } catch {
    // Keep the cached, illustrative prices when live market data is unavailable.
  }
}

function render() {

  const summary = summarizePortfolio(portfolio);
  byId("portfolio-value").textContent = currency.format(summary.portfolioValue);
  byId("cash-value").textContent = currency.format(summary.cash);
  byId("position-count").textContent = String(summary.positions.length);
  byId("portfolio-change").textContent = `${summary.dailyChange >= 0 ? "+" : ""}${currency.format(summary.dailyChange)} today`;
  byId("portfolio-change").className = summary.dailyChange >= 0 ? "positive" : "negative";

  const rows = summary.positions.map((position) => `
    <tr>
      <td><div class="company">${tickerBadge(position)}<div><strong>${position.name}</strong><small>${position.symbol}</small></div></div></td>
      <td><span class="exchange">${position.exchange}</span></td>
      <td>${quantityFormat.format(position.quantity)}</td>
      <td>${currency.format(position.value)}</td>
      <td class="${position.returnValue >= 0 ? "positive" : "negative"}">${position.returnValue >= 0 ? "+" : ""}${currency.format(position.returnValue)}</td>
    </tr>`).join("");
  byId("positions").innerHTML = rows;
  byId("empty-portfolio").hidden = summary.positions.length > 0;
}

function renderMarkets() {
  const matchedIndices = searchIndices(searchQuery);
  const matchedInstruments = searchInstruments(searchQuery);

  byId("indices").innerHTML = matchedIndices.map((index) => `
    <article class="index-card">
      <div><span class="flag">${index.flag}</span><div><strong>${index.name}</strong><small>${index.code}</small></div></div>
      <div class="index-value"><strong>${number.format(index.value)}</strong><small class="${index.change >= 0 ? "positive" : "negative"}">${index.change >= 0 ? "↗ +" : "↘ "}${index.change}%</small></div>
    </article>`).join("");
  byId("empty-indices").hidden = matchedIndices.length > 0;

  byId("watchlist").innerHTML = matchedInstruments.map((stock) => {
    const change = ((stock.price - stock.previousClose) / stock.previousClose) * 100;
    return `<button class="stock-row" type="button" data-symbol="${stock.symbol}">
      ${tickerBadge(stock)}
      <span><strong>${stock.symbol}</strong><small>${stock.name} · ${stock.exchange}</small></span>
      <span><strong>${formatPrice(stock.price)}</strong><small class="${change >= 0 ? "positive" : "negative"}">${change >= 0 ? "+" : ""}${change.toFixed(2)}%</small></span>
    </button>`;
  }).join("");
  byId("empty-watchlist").hidden = matchedInstruments.length > 0;

  const tradable = matchedInstruments.length > 0 ? matchedInstruments : marketInstruments();
  const selected = symbolSelect.value;
  symbolSelect.innerHTML = [["stock", "Stocks"], ["crypto", "Crypto"]].map(([assetClass, label]) => {
    const options = tradable.filter((instrument) => instrument.assetClass === assetClass).map((instrument) =>
      `<option value="${instrument.symbol}">${instrument.symbol} · ${instrument.name} (${instrument.exchange})</option>`
    ).join("");
    return options ? `<optgroup label="${label}">${options}</optgroup>` : "";
  }).join("");
  if (tradable.some((stock) => stock.symbol === selected)) symbolSelect.value = selected;
}

function updateQuantityField(rules) {
  byId("quantity-label").textContent = rules.quantityLabel;
  quantityInput.min = rules.minQuantity.toFixed(rules.decimals);
  quantityInput.max = String(rules.maxQuantity);
  quantityInput.step = (10 ** -rules.decimals).toFixed(rules.decimals);
}

function updateOrderForm() {
  const stock = getInstrument(symbolSelect.value);
  if (stock) updateQuantityField(quantityRules(stock.symbol));
  const quantity = Number(quantityInput.value);
  byId("order-total").textContent = currency.format(stock ? stock.price * (Number.isFinite(quantity) ? quantity : 0) : 0);
}

function openTrade(symbol) {
  if (symbol) symbolSelect.value = symbol;
  byId("trade-error").textContent = "";
  updateOrderForm();
  if (!dialog.open) dialog.showModal();
}

function openTradeFromHash() {
  if (window.location.hash === "#trade") openTrade();
}

document.querySelectorAll("[data-open-trade]").forEach((button) => button.addEventListener("click", () => openTrade()));
window.addEventListener("hashchange", openTradeFromHash);
byId("watchlist").addEventListener("click", (event) => {
  const row = event.target.closest("[data-symbol]");
  if (row) openTrade(row.dataset.symbol);
});
form.addEventListener("input", updateOrderForm);
form.addEventListener("submit", (event) => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  const order = { ...values, quantity: Number(values.quantity) };
  const result = executeOrder(portfolio, order);
  if (result.error) {
    byId("trade-error").textContent = result.error;
    return;
  }
  portfolio = result.portfolio;
  savePortfolio(localStorage, portfolio);
  saveRemotePortfolio(localStorage, portfolio, fetch).catch(() => {});
  render();
  loadNews();
  dialog.close();
  showToast(`${order.side === "buy" ? "Bought" : "Sold"} ${quantityFormat.format(order.quantity)} ${order.symbol}`);
});

byId("search").addEventListener("input", (event) => {
  searchQuery = event.target.value;
  renderMarkets();
  updateOrderForm();
});

initNavigation();

const sections = [...document.querySelectorAll(".nav-link")]
  .filter((link) => link.getAttribute("href").startsWith("#"))
  .map((link) => ({ link, section: document.querySelector(link.getAttribute("href")) }))
  .filter(({ section }) => section);

function updateActiveSection() {
  if (sections.length === 0) return;
  const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
  const current = atBottom
    ? sections.at(-1)
    : [...sections].reverse().find(({ section }) => section.getBoundingClientRect().top <= 120) ?? sections[0];
  sections.forEach(({ link }) => link.classList.toggle("active", link === current.link));
}

window.addEventListener("scroll", updateActiveSection, { passive: true });
window.addEventListener("resize", updateActiveSection);
updateActiveSection();

byId("greeting").textContent = `${greetingFor(new Date())}, Demo`;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  byId("install").hidden = false;
});
byId("install").addEventListener("click", async () => {
  await installPrompt?.prompt();
  installPrompt = undefined;
  byId("install").hidden = true;
});

searchQuery = byId("search").value;
renderMarkets();
render();
loadNews();
loadQuotes();
window.setInterval(loadQuotes, QUOTE_REFRESH_MS);
openTradeFromHash();
loadRemotePortfolio(localStorage, fetch).then((remotePortfolio) => {
  if (!remotePortfolio) return;
  portfolio = remotePortfolio;
  savePortfolio(localStorage, portfolio);
  render();
  loadNews();
}).catch(() => {});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js"));
}
