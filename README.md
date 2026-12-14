# MarketPulse AI (ymani_agent1)

A stock analysis tool for US and Indian (NSE) equities. It scans for momentum, shows entry and exit levels, tracks holdings and a watchlist, and displays options and futures data.

## Features

- **Scanner and market views**: momentum scores, market regime, sector strength
- **Stock detail page** (`/stocks/{ticker}`):
  - Candlestick chart with moving averages, Bollinger Bands and projections
  - Score breakdown, technical indicators, support and resistance
  - Entry and exit levels from signal analysis
  - Position sizing: enter an amount to invest, with entry and stop pre-filled from signals
  - Options chain with expiry selector and "Safe Bet" indicator
  - Futures panel, fundamentals, and PDF download (uses the browser print dialog)
  - Add to watchlist
- **My Stocks**:
  - Holdings with live value, gain/loss and per-holding advice (Hold, Trim, Exit)
  - Watchlist cards with target entry, distance to entry, stop level, and a 5-year sector outlook
  - Macro bets and portfolio analysis
- **Backtest, alerts, learn, and market pages**

## Terminology

Terms used in the app, what they mean, and why they are there.

### Scores and signals

| Term | What it means | Why it matters |
|---|---|---|
| **Momentum score** (0–100) | Combines price momentum, relative strength vs. the market, trend quality and volume confirmation. Penalties apply when price is below the 200-day average. | One number to rank stocks. Higher means the trend is stronger. |
| **Thesis status** | Intact (score ≥ 60), Under Review (≥ 45), Weakening (≥ 30), Broken (< 30). | Tells you whether the reason you bought a stock still holds. |
| **Market regime** | Overall market condition (for example risk-on or risk-off), based on index trends. | Momentum trades work worse in some market conditions, so this shows when to be careful. |
| **Relative strength** | How the stock performed against the market over recent months. | Strong stocks in a weak market are often the best to hold. |
| **RSI (14-day)** | Relative Strength Index. Above 70 is often overbought; below 30 is often oversold. | Shows whether a move may be stretched and due for a pause. |
| **Moving averages (20/50/200-day)** | Average closing price over the last 20, 50 or 200 trading days. | Price above them suggests an uptrend. The 200-day line is the long-term trend marker. |
| **Bollinger Bands** | Bands 2 standard deviations around the 20-day average. | Shows how wide price swings are and when price is unusually high or low. |
| **Annualised volatility** | How much the price typically moves in a year, as a percentage. | Higher volatility means bigger swings and a need for smaller position sizes. |
| **Relative volume** | Today's volume divided by the average. Above 1 means heavier trading than usual. | Big moves on high volume are more reliable. |

### Entry, exit and risk

| Term | What it means | Why it matters |
|---|---|---|
| **Entry setup** | A price pattern that suggests a buy point. Types: Breakout (price clears resistance), Pullback (price returns to a moving average), Base Building (price consolidates). | Gives a specific price to buy at, instead of guessing. |
| **Entry price** | The suggested buy level from the setup. | The price you plan to pay. |
| **Invalidation / stop-loss** | The price where the setup is wrong. | Limits your loss. Exit if price closes below it. |
| **Key support / resistance** | Nearby price floors and ceilings from recent swing highs and lows (plus 52-week high and low). | Shows where price has reacted before, which helps set stops and targets. |
| **ATR (14-day)** | Average True Range: the typical daily price range. | Measures normal daily movement, so stops are not set too tight. |
| **ATR stop** | Current price minus 2 × ATR. | A common, volatility-based stop. |
| **Chandelier exit** | 22-day high minus 3 × ATR. It moves up as price rises. | A trailing stop that locks in gains while letting the trend run. |
| **Risk if entered** | Percentage drop from entry to the invalidation level. | Shows how much you could lose on the trade before you buy. |
| **Position sizing** | Shares = amount to invest ÷ entry price. Max loss = shares × (entry − stop). | Keeps each trade's loss to an amount you can accept. |
| **Max loss if stop hit** | The most you lose if the stop is triggered. | Helps you decide whether the trade is worth taking. |

### Options and futures

| Term | What it means | Why it matters |
|---|---|---|
| **Expiry** | The date an option contract ends. | Options lose their value after expiry, so the date matters. |
| **Calls / Puts** | Calls profit when price rises; puts profit when it falls. | The two sides of the options chain. |
| **ITM / ATM** | In the money (the strike is already favourable) / at the money (strike ≈ current price). | Indicates how much of the option's price is real value. |
| **Strike** | The price at which the option can be exercised. | The level the option is built around. |
| **Bid / Ask** | The best price buyers offer / the best price sellers accept. | The gap (spread) is the cost of trading the option. |
| **IV (implied volatility)** | The market's expectation of future movement, as a percentage. | High IV makes options expensive. |
| **Open interest (OI)** | The number of open contracts. | Higher OI means more liquidity, so buying and selling is easier. |
| **Volume** | Contracts traded that day. | Shows current activity. |
| **P/C ratio** | Put volume ÷ call volume. | Above 1 suggests more bearish positioning. |
| **Call / Put wall** | Strikes with the highest open interest. | Often act as support or resistance near expiry. |
| **Safe Bet** | Flag on an option that is in the money or near the money, with IV under 60%, open interest over 200, and a bid-ask spread under 15% of the mid price. | A screen for liquid, reasonably priced options. It is a filter, not a recommendation. |
| **Futures** | A contract to buy or sell at a set price on a future date. | Shows the market's expected forward price. |

### Holdings and watchlist

| Term | What it means | Why it matters |
|---|---|---|
| **Holding** | A stock you own: shares, cost basis and purchase date. | Lets the app track your gain or loss. |
| **Cost basis** | The average price you paid per share. | The reference for gain or loss. |
| **Verdict** (Hold, Add, Watch, Trim, Exit) | Recommendation for each holding, from its score and gain or loss. Trim means reduce; Exit means close the position. | A quick action for each position. Not financial advice. |
| **5-year outlook** (Bullish, Neutral, Cautious) | Long-term view based on the stock's sector. | Helps judge whether a stock suits a multi-year hold. |
| **Watchlist** | Stocks you are tracking but do not own yet, with a target entry and stop. | Shows when a stock reaches your buy zone, without you checking every day. |
| **Distance to entry** | Percentage between current price and target entry. Zero or below means in the buy zone. | Shows how close a watched stock is to your entry. |
| **Portfolio risk / allocation** | Each position's share of total portfolio value. | Warns if one stock or sector is too large a share. |

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 14 (App Router), React 18, Tailwind CSS, Recharts, lightweight-charts |
| Backend | FastAPI, SQLAlchemy (async), Pydantic 2, Celery, Redis |
| Data | yfinance (default market data), optional mock provider |
| Database | PostgreSQL 16 (required) |
| ORM | SQLAlchemy 2.0 (async), with the `asyncpg` driver for the app and `psycopg2` for sync use |
| Migrations | Alembic is installed; tables are created at startup (see Database) |
| Settings | Pydantic Settings, loaded from `.env` |
| Cache and jobs | Redis 7 (response cache, health cache, Celery broker) |

### What each tool does

| Tool | What it does | Its job in this app | SAP analogy |
|---|---|---|---|
| **Next.js** | A React framework that builds the web pages and serves them. | Renders every page: scanner, stock detail, My Stocks, backtest. | Like the Fiori Launchpad and SAPUI5 app shell that hosts and renders every app screen. |
| **React** | A library for building screens from reusable components. | Updates only the parts of a page that change, such as the options expiry dropdown. | Like reusable SAPUI5 custom controls, each refreshing only its own part of the screen. |
| **Tailwind CSS** | Styling through small utility classes. | Styles the layout, colours, and the print-friendly PDF view. | Like the Fiori theme parameters, applied consistently across the whole app. |
| **Recharts** | A charting library for React. | Draws the pie chart of portfolio allocation. | Like a standard VizFrame chart in a Fiori app. |
| **lightweight-charts** | A fast financial charting library. | Draws the candlestick price chart with moving averages and bands. | Like a specialised analytics chart widget built for price data. |
| **FastAPI** | A Python web framework that exposes API endpoints. | Receives requests from the frontend and returns data, for example `/api/stocks/{ticker}`. | Like SAP Gateway exposing OData services: each endpoint is a service the frontend calls. |
| **Uvicorn** | The server that runs the FastAPI app. | Listens on port 8000 and passes requests to FastAPI. | Like the ICM (Internet Communication Manager) that receives HTTP requests and hands them to the application server. |
| **Pydantic** | Checks and describes data shapes in Python. | Validates request bodies (such as a new watchlist item) and reads settings from `.env`. | Like DDIC data types and field checks that reject bad input before it reaches the logic. |
| **SQLAlchemy** | A Python library that maps tables to Python classes. | Reads and writes holdings, watchlist items and stored prices without raw SQL. | Like CDS entities or Open SQL: you work with table-backed objects instead of hand-written SQL. |
| **asyncpg** | The driver that lets Python talk to PostgreSQL without waiting. | Carries the app's database queries. | Like the database connection layer (DBCON / DBI) that carries SQL to the database. |
| **psycopg2** | The synchronous PostgreSQL driver. | Used by tools that cannot run async, such as Alembic. | Like a blocking RFC call: the program waits for the answer before continuing. |
| **PostgreSQL** | A database that stores data in tables. | Keeps your holdings, watchlist and historical prices so they survive restarts. | Like SAP HANA: the persistent database that holds the business tables. |
| **Alembic** | A tool for changing database tables in controlled steps. | Installed for future schema changes. The app does not use it yet. | Like transport requests moving DDIC changes safely from one system to the next. |
| **Redis** | A very fast in-memory store. | Caches market data and API results so repeat requests are quick. | Like SAP table buffering or shared memory: frequently read data kept in fast memory. |
| **Celery** | A job runner that works through a queue. | Set up for background tasks. The core app does not depend on it. | Like background jobs scheduled in SM36/SM37, run outside the dialog session. |
| **yfinance** | A Python library that downloads free Yahoo Finance data. | Supplies prices, company profiles, and options and futures data. | Like an external interface feed (IDoc or web service) bringing in data from an outside system. |
| **Docker and Docker Compose** | Run each service in its own container. | Start PostgreSQL, Redis, the backend and the frontend with one command. | Like SAP Basis starting every instance of a landscape (database, ICM, app servers) together. |

## Project layout

```
ymani_agent1/
├── backend/            FastAPI app
│   ├── app/api/        Route modules (stocks, my_stocks_db, options_chain, watchlist, ...)
│   ├── app/engine/     Indicators, scoring, entry/exit, fundamentals, backtest
│   ├── app/providers/  Market data providers (yfinance, stooq, mock, fmp)
│   ├── app/db/         Database session and initialisation
│   ├── app/models/     SQLAlchemy models (holdings, watchlist, prices)
│   └── tests/          Pytest suite
├── frontend/           Next.js app
│   ├── app/            Pages (stocks/[ticker], my-stocks, market, backtest, ...)
│   └── lib/api.ts      All calls to the backend
├── docker-compose.yml  Postgres, Redis, backend, frontend
└── .env.example        Configuration template
```

## Prerequisites

- Python 3.11
- Node.js 18 or newer, with npm
- Git
- PostgreSQL 16, or Docker Desktop to run it in a container (recommended)
- Redis 7, or Docker Desktop to run it in a container

## Setup

### 1. Clone and configure

```bash
git clone https://github.com/manishsinha0706/manistock.git
cd manistock
cp .env.example .env
```

Open `.env` and check these values:

- `DATABASE_URL`: `postgresql+asyncpg://marketpulse:<password>@localhost:5432/marketpulse`
- `DATABASE_URL_SYNC`: `postgresql+psycopg2://marketpulse:<password>@localhost:5432/marketpulse`
- `REDIS_URL`: `redis://localhost:6379/0`
- `CELERY_BROKER_URL` and `CELERY_RESULT_BACKEND`: `redis://localhost:6379/1` and `redis://localhost:6379/2`
- `MARKET_DATA_PROVIDER`: `yfinance` for real data, or `mock` to run without internet data
- `NEXT_PUBLIC_API_BASE_URL`: `http://localhost:8000` when running locally
- `CORS_ORIGINS`: must include `http://localhost:3000`
- `YOUTUBE_API_KEY`: optional. Leave blank to disable YouTube mentions

The defaults in `.env.example` point at the Docker host names `db` and `redis`. Change them to `localhost` for a local run outside Docker.

`.env` holds local settings and is git-ignored. Do not commit it.

### 2. Start PostgreSQL and Redis

Easiest: run only the two services from Docker.

```bash
docker compose up -d db redis
```

Without Docker, install PostgreSQL 16 and Redis 7 locally, then create the database and user that match `DATABASE_URL`:

```bash
createuser -P marketpulse          # set the password from .env
createdb -O marketpulse marketpulse
```

### 3. Run the backend

```bash
cd backend
python3.11 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Check it is running:

- API health: http://localhost:8000/health
- Interactive API docs: http://localhost:8000/docs

The database tables are created on startup (see [Database](#database)).

### 4. Run the frontend

In a new terminal:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000.

## Running with Docker

This starts Postgres, Redis, the backend and the frontend together.

```bash
cp .env.example .env
docker compose up --build          # first run
docker compose up                  # later runs
docker compose down -v             # stop and remove volumes
```

## Database

The app uses **PostgreSQL 16** through **SQLAlchemy 2.0** in async mode. There is no SQLite fallback.

| Piece | Where | What it does |
|---|---|---|
| Engine and sessions | `backend/app/db/session.py` | Creates one async connection pool to Postgres (`pool_pre_ping` drops dead connections). Each request gets its own session, closed when the request ends. |
| Table creation | `backend/app/db/init_db.py` | Runs at startup. Calls `create_all` (creates missing tables) and adds any missing columns. |
| Models | `backend/app/models/` | SQLAlchemy models: `user_holdings`, `user_watchlist_items`, `historical_prices`, `technical_indicators`, `daily_stock_scores`, `securities`. |
| Settings | `backend/app/config.py` | Reads `DATABASE_URL` and `DATABASE_URL_SYNC` from `.env`. |

Why these choices:

- **PostgreSQL**: reliable for money-related data such as holdings, cost basis and watchlist targets. It handles concurrent requests well and runs the same way locally and in Docker.
- **SQLAlchemy 2.0 async**: the API is async (FastAPI), so database calls must not block. The ORM turns Python models into tables and queries without hand-written SQL.
- **asyncpg**: the fast async driver the app uses while serving requests.
- **psycopg2**: the synchronous driver, kept for tools that cannot use async, such as Alembic.
- **Alembic**: installed for schema migrations. The app does not yet keep a migration history; it relies on `create_all` plus `ADD COLUMN IF NOT EXISTS` at startup. Adding a new column to an existing table needs an entry in `init_db.py`, or a proper Alembic migration.
- **Redis**: a fast in-memory store used for caching market data and API results (for example the health check, cached for 5 minutes), and as the queue for Celery background jobs. Redis data is temporary; anything that must survive a restart lives in Postgres.
- **Celery**: background job runner, configured through the Redis broker. It is set up, but the core app does not depend on it to run.

Useful commands:

```bash
# Connect to the database (Docker)
docker compose exec db psql -U marketpulse -d marketpulse

# List tables
\dt

# Check Redis
docker compose exec redis redis-cli ping      # replies PONG
```

To reset all data, stop the stack and remove the volumes: `docker compose down -v`. This deletes holdings and watchlist entries.

## Tests

```bash
cd backend
source .venv/bin/activate
pytest
```

## Troubleshooting

- **Data is empty or slow**: yfinance is rate-limited. Lower the request rate in `.env` or switch to `mock`.
- **NSE futures show no data**: NSE blocks many automated requests. The app hides this error on purpose.
- **Frontend cannot reach the API**: check that the backend runs on port 8000 and that `CORS_ORIGINS` includes `http://localhost:3000`.
- **Watchlist or holdings do not persist**: confirm the backend started without errors. Watchlist and holdings are stored in the database through `/api/my-stocks/...`.

## Disclaimer

This is an analysis tool for personal research. It is not financial advice. Check every trade and position size yourself before acting.
