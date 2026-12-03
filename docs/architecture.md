# Architecture

OpenTrading is a Progressive Web App (PWA) for simulated stock and cryptocurrency trading. The browser provides the trading experience and keeps a local portfolio so that the application remains useful offline. An optional Node.js service and MongoDB database add portfolio persistence and OpenID Connect sign-in.

## System overview

```mermaid
flowchart LR
  User[User] --> Browser[PWA in browser]
  Browser -->|local portfolio| LocalStorage[Browser localStorage]
  Browser -->|GET / PUT /api/portfolio| Server[Node.js server]
  Browser -->|/auth/*| Server
  Browser -->|install and offline requests| SW[Service worker cache]
  Browser -->|/api/banking/*| Server
  Server --> MongoDB[(MongoDB)]
  Server -->|OIDC Authorization Code + PKCE| IdP[Google or Microsoft]
  Server -->|Open Banking consent and ISO 20022 payments| Bank[Open Banking provider]
  Server -->|read-only account and portfolio| Broker[Trading 212 API]
  Server -->|delayed quotes| MarketData[Market data provider]
  Server -->|reference exchange rates| Fx[Exchange rate provider]
```

## Client application

- `index.html` defines the accessible dashboard shell and loads the application entry point.
- `src/main.jsx` mounts the React authentication controls. The trading dashboard in `src/app.js` uses the DOM directly to render market data, positions, order feedback, and installation controls.
- `src/core/trading.js` is the domain layer. It contains the fixed, illustrative market data and validates orders, executes trades, summarizes portfolios, and verifies portfolio shapes. Each instrument has an asset class whose rules set the order limits: stocks trade in whole shares from 1 to 10,000, while crypto trades in fractions with up to eight decimal places. Position quantities are rounded to that precision after every trade so fractional positions close exactly. `applyQuotes` overlays live quotes on those instruments so every lookup, search, and valuation uses the freshest price available.
- `src/core/quotes.js` validates provider quotes (`normalizeQuote`) and merges them over the cached instrument prices (`mergeQuotes`), marking each instrument as `live` or `cached`.
- `audit.html` and `src/audit.js` render the audit log page. It loads the signed-in user's pseudonymized audit events, filters them by text and status, and exports the filtered rows to CSV or JSON with `src/core/audit.js`.
- `setup.html` and `src/setup.js` render the Setup page, a static guide covering installation on each platform, first-run account steps, and running the project locally.
- `src/core/banking.js` is the banking domain layer. It validates IBANs with the ISO 13616 mod-97 checksum, validates ISO 9362 BIC codes and Indian IFSC codes and account numbers, masks account identifiers, decides between the SEPA, SWIFT, IMPS, and RTGS settlement schemes, and builds ISO 20022 `pain.001` payment instructions.
- `src/core/institutions.js` lists the banks OpenTrading supports directly (ICICI Bank, HDFC Bank, State Bank of India, AIB, Bank of Ireland, and ABN AMRO) and merges them with the aggregator's own institution list.
- `src/core/brokerage.js` normalizes Trading 212 cash and portfolio payloads into safe, rounded summaries; `src/brokerage-ui.js` renders that summary on the Banking page.
- `banking.html` and `src/banking.js` render the banking page, which shows the available cash balance and reuses `src/banking-ui.js`.
- `src/banking-ui.js` renders the bank connections panel, the bank consent dialog, and the transfer dialog, and talks to the `/api/banking/*` endpoints.
- `research.html` and `src/research.js` render the investment research workspace; `src/research-ui.js` renders each of its tabs and wires the controls that recalculate the engines.
- `src/core/research/` is the research foundation, built once and shared by every research feature. `dataset.js` holds the reference securities, fundamentals, earnings, dividends, price history, and macro series, and `provenance.js` wraps every externally sourced value with its provider, source, as-of timestamp, and currency, or records it as explicitly missing. `stats.js` supplies the shared statistics.
- The analytics engines are pure functions over that foundation: `screener.js`, `dcf.js`, `risk.js`, `technicals.js`, `earnings.js`, `portfolio-builder.js`, `dividends.js`, `competition.js`, `quant.js`, and `macro.js`. `workspace.js`, `watchlists.js`, `portfolios.js`, and `reports.js` provide global search, the company header, watchlists and alerts, research portfolios, and immutable report snapshots that keep a saved report's assumptions and data as of the moment it was generated.
- `orchestrator.js` assembles a grounding packet — security metadata, market data, financial statements, calculated metrics, macro data, and user assumptions — and interprets it. Interpretation only narrates values it was given: it never calculates the financial models itself and lists fields the connected sources do not provide instead of estimating them.
- `src/core/storage.js` is the persistence adapter. It reads and writes the local portfolio and client identifier, then synchronizes the portfolio with the optional server API.
- `public/manifest.webmanifest` and `public/service-worker.js` make the site installable. The service worker precaches essential application assets and caches successful same-origin GET responses for offline fallback. Requests to `/api/` and `/auth/`, and any response marked `Cache-Control: no-store`, are never cached, so account, banking, and audit data stays out of the offline cache.

The client starts with a local portfolio. When remote persistence is available, it loads the remote portfolio after the initial render and sends successful order updates to `PUT /api/portfolio`. A missing or unavailable remote store leaves the local portfolio in place.

## Server and data

`scripts/server.js` serves the built Vite output and exposes the application API:

| Route | Purpose |
| --- | --- |
| `GET /api/portfolio` | Returns the current portfolio, or `404` when none exists. |
| `PUT /api/portfolio` | Validates and saves a portfolio. |
| `GET /api/audit` | Returns the signed-in user's own audit events, newest first, capped by `limit` (default 200, maximum 1000). Returns `401` when signed out and `503` without a database. |
| `GET /api/securities` | Returns cached securities with ticker, ISIN, CUSIP, and SEDOL identifiers (crypto assets have only a symbol and ticker), enriched with live quotes when market data is configured. |
| `GET /api/quotes` | Returns live quotes for the optional `symbols` list (defaults to every cached security, capped at 25). Returns `404` for unknown symbols, `503` without a market-data key, and `502` when the provider is unreachable. |
| `GET /api/securities/{identifierType}/{identifier}` | Returns one cached security by `symbol`, `ticker`, `isin`, `cusip`, or `sedol`. |
| `GET /api/banking/institutions` | Lists banks that can be connected, optionally filtered by `country`. |
| `GET /api/banking/connections` | Lists the caller's bank connections. |
| `POST /api/banking/connections` | Starts a consent flow for one bank and returns its consent URL. |
| `GET /api/banking/connections/{connectionId}/accounts` | Returns masked account details for a linked bank. |
| `DELETE /api/banking/connections/{connectionId}` | Removes a bank connection. |
| `POST /api/banking/transfers` | Validates and submits an ISO 20022 transfer, then settles the cash balance, converting foreign-currency amounts with live exchange rates when they are configured. |
| `GET /api/fx` | Returns reference exchange rates for the optional `currencies` list, relative to the configured base currency. Returns `503` without an exchange-rate key and `502` when the provider is unreachable. |
| `GET /api/broker/summary` | Returns the read-only Trading 212 cash balance, positions, and account value for the deployment's configured account. Requires a signed-in session (`401` without one); returns `503` without an API key. |
| `GET /auth/session` | Returns the signed-in user, if present. |
| `GET /auth/google` and `GET /auth/microsoft` | Starts the corresponding sign-in flow. |
| `GET /auth/{provider}/callback` | Completes the provider callback. |
| `POST /auth/logout` | Deletes the current session. |

### Securities cache flow

```mermaid
flowchart LR
  TradingData[src/core/trading.js instruments] --> Cache[SecuritiesCache in memory]
  Cache -->|GET /api/securities| ListEndpoint[List all securities]
  Cache -->|GET /api/securities/symbol/{value}| SymbolEndpoint[Lookup by symbol]
  Cache -->|GET /api/securities/ticker/{value}| TickerEndpoint[Lookup by ticker]
  Cache -->|GET /api/securities/isin/{value}| IsinEndpoint[Lookup by ISIN]
  Cache -->|GET /api/securities/cusip/{value}| CusipEndpoint[Lookup by CUSIP]
  Cache -->|GET /api/securities/sedol/{value}| SedolEndpoint[Lookup by SEDOL]
```

### Bank connections and transfers

`src/server/bank-service.js` talks to an Open Banking (PSD2/FDX-style) aggregator over HTTPS using a bearer API key that never reaches the browser. Consent happens at the user's own bank, so OpenTrading never sees banking credentials. Only pseudonymous connection references are stored in MongoDB; account numbers are masked before they leave the server, and IBAN, BIC, and account numbers are redacted from audit metadata.

Transfers are validated against the portfolio and payment standards (ISO 4217 currency, ISO 13616 IBAN, ISO 9362 BIC, IFSC code and account number for Indian rupee payments, two-decimal amounts, per-instruction limit) and then serialized as an ISO 20022 `pain.001.001.09` credit-transfer instruction. Euro payments inside the SEPA zone use the SEPA scheme, Indian rupee payments settle over IMPS or, from ₹200,000, over RTGS, and everything else settles over SWIFT. The provider performs strong customer authentication before the payment is executed.

`GET /api/banking/institutions` merges the aggregator's institutions with the built-in list, so ICICI Bank, HDFC Bank, State Bank of India, AIB, Bank of Ireland, and ABN AMRO can always be selected, even before an aggregator is configured.

### Market data

`src/server/market-data-service.js` fetches delayed quotes from one configurable provider (`finnhub` by default, or `twelvedata`) over HTTPS with a server-side API key, rejects non-HTTPS base URLs, times out after 10 seconds, and caches each symbol for 30 seconds. Symbols are validated against the securities cache before a request leaves the server, and `Promise.allSettled` keeps one failing symbol from failing the batch. Crypto symbols are mapped to the provider's pair format (`BINANCE:BTCUSDT` for Finnhub, `BTC/USD` for Twelve Data) so they never resolve to an exchange-listed security with the same ticker, and quotes are returned and cached under the plain symbol. When no key is configured, or the provider is unreachable, the server and client fall back to the bundled illustrative prices, so the offline experience is unchanged. The browser only calls same-origin routes, so the Content Security Policy stays unchanged.

### Exchange rates

`src/server/fx-service.js` fetches reference rates from one configurable provider (`exchangerate` for exchangerate.host by default, or `openexchangerates`) over HTTPS with a server-side API key, rejects non-HTTPS base URLs, times out after 10 seconds, and caches one rate table for 10 minutes. `src/core/fx.js` normalizes the provider payload into a base currency plus positive rates and converts amounts without floating-point drift beyond two decimals. Bank transfers in a currency other than the portfolio's US dollar cash balance are converted with the live rate before the withdrawal limit is checked and the balance is settled; without a key, amounts settle one-to-one exactly as before.

### Trading 212

`src/server/broker-service.js` reads the Trading 212 equity account information, cash, and portfolio over HTTPS with a server-side API key, caches the summary for 30 seconds, and returns only normalized, rounded values. The integration is read-only: no orders are placed through the API, and the key never reaches the browser.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Node server
  participant P as Open Banking provider
  B->>S: POST /api/banking/connections
  S->>P: Create consent (accounts:read, payments:initiate)
  P-->>S: Consent URL
  S-->>B: Consent URL
  B->>P: Authenticate and approve at the bank
  B->>S: GET /api/banking/connections/{id}/accounts
  S->>P: Fetch accounts
  S-->>B: Masked account details
  B->>S: POST /api/banking/transfers
  S->>P: ISO 20022 pain.001 instruction
  P-->>S: Payment status
  S-->>B: Status and updated cash balance
```

When `MONGODB_URI` is configured, `src/server/portfolio-repository.js` creates MongoDB-backed portfolio, authentication, audit, and bank-connection stores. Portfolio owners and audit actors are persisted as pseudonymous keyed hashes rather than raw identifiers, session records keep only minimal display data, and audit metadata is scrubbed for PII before insert. The database also holds short-lived OIDC states and sessions, plus expiring audit events; TTL indexes remove expired records.

Audit history is readable only by its own actor: the API resolves the session user, hashes the identifier with the privacy key, and queries only events stored under that actor key. Metadata is scrubbed again on read, and downloads are generated in the browser from the rows already returned to the page.

MongoDB and authentication are optional. Without a database connection, portfolio and authentication endpoints return `503`, while client-side paper trading and local storage continue to work.

## Authentication and security

`src/server/auth.js` implements Google and Microsoft OpenID Connect Authorization Code Flow with PKCE. It stores the authorization state and PKCE verifier server-side, validates the callback state, and issues an opaque, HTTP-only, secure, `SameSite=Lax` session cookie.

The Node server and page define a restrictive same-origin Content Security Policy. The server also sends frame, MIME-sniffing, referrer, and cross-origin opener protections. API responses are not cached, request bodies are limited to 16 KiB, and portfolio payloads are validated on both the client and server.

## Build and deployment

Vite builds the browser assets into `dist/`. `npm run dev` first builds those assets and then starts the Node server on `127.0.0.1:4173`. GitHub Pages deployment publishes the static build for the PWA; a deployment that needs remote portfolios or sign-in must also run the Node server with MongoDB and the relevant OIDC configuration.

## Desktop apps

`desktop/main.cjs` is an Electron main process that serves the same `dist/` build over a privileged, secure `app://` scheme so the shipped Content Security Policy still applies. The renderer runs with context isolation, sandboxing, and no Node integration; requests are confined to `dist/`, navigation is restricted to the packaged origin, and external `https:` links open in the system browser.

`electron-builder.yml` packages that shell into NSIS installers and portable ZIP archives for Windows `x64` and `arm64`, and into `.dmg` disk images and ZIP archives for macOS Intel `x64` and Apple silicon `arm64`. The `Build desktop apps` workflow (`.github/workflows/desktop.yml`) runs one job on `windows-latest` and one on `macos-latest` that lint, run the unit tests, build the web assets, package both architectures in a single `electron-builder` run, and upload the results as artifacts. Packaging both architectures together keeps a single `latest.yml` and `latest-mac.yml` per platform, so the auto-update metadata of one architecture cannot overwrite the other when the artifacts are merged for a release. macOS packages are built unsigned unless signing secrets are configured. Pushing a `v*` tag additionally attaches every package to a GitHub release.

`package.json` currently overrides `tar` to `^8.1.0` to address high-severity npm audit findings, although `electron-builder` and `node-gyp` declare `tar` 7 ranges. This override is incompatible with node-gyp's Node.js header-download API and can prevent native modules from being compiled from source. `npmRebuild: false` skips native rebuilds during packaging only; it does not make tar 8 safe for native builds performed elsewhere. Windows NSIS and macOS DMG packaging with the override remain unconfirmed. Removing the override would restore consumer-compatible tar 7 versions but leave the audit findings unresolved until upstream consumers support a compatible fix.

## Quality boundaries

Unit tests cover trading, banking, local storage, repositories, and authentication. Playwright covers the desktop, Android, and iOS dashboard flows. The pull-request workflow runs linting, unit tests, builds the application, runs Playwright, and uploads the captured screenshots as a PR artifact.
