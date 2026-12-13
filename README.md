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

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 14 (App Router), React 18, Tailwind CSS, Recharts, lightweight-charts |
| Backend | FastAPI, SQLAlchemy (async), Pydantic 2, Celery, Redis |
| Data | yfinance (default market data), optional mock provider |
| Database | SQLite for local runs; PostgreSQL 16 in Docker |
| Cache and jobs | Redis 7, Celery |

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
- Optional: Docker Desktop (for the full stack with Postgres and Redis)

## Setup

### 1. Clone and configure

```bash
git clone https://github.com/manishsinha0706/manistockscanner.git
cd manistockscanner
cp .env.example .env
```

Open `.env` and check these values:

- `MARKET_DATA_PROVIDER`: `yfinance` for real data, or `mock` to run without internet data
- `NEXT_PUBLIC_API_BASE_URL`: `http://localhost:8000` when running locally
- `CORS_ORIGINS`: must include `http://localhost:3000`
- `YOUTUBE_API_KEY`: optional. Leave blank to disable YouTube mentions

`.env` holds local settings and is git-ignored. Do not commit it.

### 2. Run the backend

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

The database tables are created on startup.

### 3. Run the frontend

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
