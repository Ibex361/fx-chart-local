# fx-chart-local

Local forex chart for Termux. A small Node server connects to your chosen data source and pushes
candles and live prices to a fast Lightweight Charts page at http://localhost:3000.

Pick the source from the dropdown at the top-left of the chart. Your choice is remembered.

| Source | Needs | Timeframes | Volume |
|---|---|---|---|
| **Deriv** | Nothing. Public data, no account or key | M1 to D1 | No |
| **OANDA** | Practice account + API token | M1 to W1 | Yes |
| **Capital.com** | Account + API key | M1 to W1 | Yes |
| **cTrader** | Open API app + access token | M1 to W1 | Yes |
| **Exness** | Trading API key (read access) + account number | M1 to W1 | No |
| **Exness + history** | Exness and cTrader both set up | M1 to W1 | No |

Sources you haven't configured show as "(not set up)". A source connects only when you first select
it, so unused ones cost nothing. Prices differ slightly between brokers because each feeds its own quotes.

## Setup (Termux from F-Droid or GitHub, not the Play Store)
```
pkg update && pkg install nodejs unzip termux-api
termux-setup-storage
cp ~/storage/downloads/fx-chart-local.zip ~ && unzip fx-chart-local.zip && cd fx-chart-local
npm install
cp .env.example .env && nano .env
```
Install the **Termux:API** app too (for alert notifications). Deriv works with an empty `.env`.

## Run
```
termux-wake-lock
npm start
```
Open http://localhost:3000 in Chrome or Samsung Internet.

## Credentials per source
- **Deriv:** none.
- **OANDA:** open an fxTrade *Practice* account, then My Services -> Manage API Access -> generate a
  token. Set `OANDA_TOKEN` (and `OANDA_ENV=live` only for a live account's token).
- **Capital.com:** account Settings -> API integrations -> generate a key and give it a custom
  password. Set `CAPITAL_API_KEY`, `CAPITAL_EMAIL` (your login) and `CAPITAL_PASSWORD` (the key's custom
  password). Two-factor authentication must be on to create keys.
- **cTrader:** register an app at openapi.ctrader.com for `CT_CLIENT_ID` and `CT_CLIENT_SECRET`, then
  generate `CT_ACCESS_TOKEN` for your account. Tokens expire; repeat the authorization if login stops working.
- **Exness:** in your Exness Personal Area open Key Management and create an API key with *Trading read*
  access (a demo account works). Set `EXNESS_API_KEY`, `EXNESS_PRIVATE_KEY`, `EXNESS_ACCOUNT_ID` and
  `EXNESS_GATEWAY_URL` (the Gateway host shown by the DNS widget on that page). Requests are signed
  with Ed25519 and the key never leaves the server. Symbols are your account's own instruments (e.g. `USTEC`).
  Candles and the live chart use bid prices. Signatures are only valid for about 10 seconds, so keep the
  phone clock automatic.

## Exness + history
Exness's own history is short (about 2019 for Gold). This source shows Exness bars as they are and, when you
scroll back past where they start, fills in older bars from cTrader: shifted by a measured price offset and, for
H4/D1/W1, rebuilt on Exness's own UTC grid. Borrowed candles are drawn muted with a marker at the seam; the stretch
before cTrader's hourly data (about 2011 for Gold) is daily/weekly only and its day boundary differs, so open and
close there are approximate. Only symbols listed in `feed-offsets.json` are borrowed
(`{"XAUUSD": 0.065}`, or `{"USTEC": {"offset": 1.5, "ct": "US100"}}` when cTrader names it differently).
Measure an offset first: `npm run compare -- SYMBOL`, then `npm run rebuild-check -- SYMBOL --offset X`.
The full procedure, with how to read every output, is in [docs/FEED-TOOLS.md](docs/FEED-TOOLS.md).

## Notes
- Symbols are normalised (`EUR_USD`, `EUR/USD` and `EURUSD` are the same). The symbol list in the box
  comes from the selected source; switching to a source that lacks your symbol falls back to EURUSD.
- Limits: Capital.com streams at most 40 symbols; Deriv has no weekly bars and no volume; Deriv forex follows
  market hours while its synthetic indices (e.g. `R_50`) run 24/7.
- Alerts: tap the bell, then tap the chart. They belong to the source they were set on and fire only
  while Termux is running. Alerts notify through Termux:API.
- The server listens on localhost only and rejects requests with a foreign Host or Origin header.
  Keep `.env` private.
- If something fails, the error shows on screen and in the terminal log (`[oanda] ...`).

## Layout
```
server.js            HTTP + browser WebSocket, alerts, subscriptions
providers/*.js       one file per source: ctrader, deriv, oanda, capital, exness (+ util.js)
public/index.html    chart UI
```
