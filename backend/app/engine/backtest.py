"""
Point-in-time backtesting engine for MarketPulse AI.

Fetches OHLCV data via yfinance bulk download, applies the same momentum
scoring engine used in the live scanner, and simulates portfolio construction
with equal-weight rebalancing, transaction costs, and slippage.

WARNING: All results are simulated backtested returns — not live trading.
Past performance is not indicative of future results.
"""

import logging
import math
import statistics
import time
import uuid
from datetime import date, datetime, timedelta
from typing import Any

import yfinance as yf

from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.base import PriceBar
from app.providers.yfinance_provider import _UNIVERSES

logger = logging.getLogger(__name__)

RISK_FREE_RATE = 0.045  # 4.5 % annual
MIN_HISTORY_BARS = 60   # minimum bars before a stock can be scored


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------

def run_backtest(
    universe: str = "NDX",
    start_date: date | None = None,
    end_date: date | None = None,
    initial_capital: float = 100_000.0,
    top_n_holdings: int = 10,
    rebalance_frequency_days: int = 28,
    min_score: float = 70.0,
    max_stock_weight: float = 0.20,
    transaction_cost_pct: float = 0.001,
    slippage_pct: float = 0.0005,
    benchmark_ticker: str = "SPY",
) -> dict[str, Any]:
    t0 = time.time()

    if end_date is None:
        end_date = date.today()
    if start_date is None:
        start_date = end_date.replace(year=end_date.year - 2)

    if start_date >= end_date:
        raise ValueError("start_date must be before end_date")
    if end_date > date.today():
        raise ValueError("end_date cannot be in the future")

    tickers = list(dict.fromkeys(_UNIVERSES.get(universe, [])))
    if not tickers:
        raise ValueError(f"Unknown universe '{universe}'. Supported: SP500, NDX.")

    # Need ~520 extra calendar days before start_date for scoring lookback
    download_start = start_date - timedelta(days=520)
    all_tickers = list(dict.fromkeys(tickers + [benchmark_ticker]))

    logger.info(
        "Backtest: universe=%s, %s→%s, %d tickers + benchmark",
        universe, start_date, end_date, len(tickers),
    )

    bars_by_ticker = _fetch_prices(all_tickers, download_start, end_date)

    bench_bars = bars_by_ticker.get(benchmark_ticker, [])
    if not bench_bars:
        raise ValueError(f"No data returned for benchmark ticker '{benchmark_ticker}'")

    # Trading calendar = days benchmark has data within the backtest range
    trading_days: list[date] = [
        b.trade_date for b in bench_bars
        if start_date <= b.trade_date <= end_date
    ]
    if not trading_days:
        raise ValueError("No trading days found in the requested date range")

    # Fast adj-close lookup with last-known-price carry-forward
    daily_adj: dict[str, dict[date, float]] = _build_daily_adj(
        bars_by_ticker, trading_days
    )

    # Determine rebalance dates aligned to actual trading days
    rebalance_dates = _build_rebalance_dates(
        trading_days, rebalance_frequency_days
    )

    # Benchmark reference
    bench_daily = daily_adj.get(benchmark_ticker, {})
    bench_start_price = bench_daily.get(trading_days[0], 1.0)
    bench_shares = initial_capital / bench_start_price if bench_start_price else 0.0

    # -----------------------------------------------------------------------
    # Simulation state
    # -----------------------------------------------------------------------
    cash: float = initial_capital
    portfolio: dict[str, float] = {}          # ticker → shares held
    cost_basis: dict[str, float] = {}         # ticker → avg cost per share
    trades: list[dict] = []
    equity_curve: list[dict] = []
    closed_pnl: list[float] = []
    last_holdings: list[dict] = []
    peak_value: float = initial_capital
    total_buy_value: float = 0.0

    for day in trading_days:
        if day in rebalance_dates:
            scored = _score_universe_as_of(tickers, bars_by_ticker, day)
            eligible = [(t, s) for t, s in scored if s >= min_score]
            eligible.sort(key=lambda x: x[1], reverse=True)
            target = eligible[:top_n_holdings]
            target_set = {t for t, _ in target}

            n = len(target)
            weight_each = min(1.0 / n, max_stock_weight) if n > 0 else 0.0

            # Portfolio value before any trades
            port_val = cash + _port_value(portfolio, daily_adj, day)

            # --- Sell positions no longer in target ---
            for ticker in list(portfolio.keys()):
                if ticker not in target_set:
                    price = daily_adj.get(ticker, {}).get(day)
                    if not price:
                        continue
                    shares = portfolio[ticker]
                    gross = shares * price
                    cost = gross * (transaction_cost_pct + slippage_pct)
                    cash += gross - cost
                    basis = cost_basis.pop(ticker, price)
                    closed_pnl.append((price - basis) * shares - cost)
                    trades.append(_trade(day, ticker, "SELL", shares, price, gross, cost))
                    del portfolio[ticker]

            # Recalculate after sells
            port_val = cash + _port_value(portfolio, daily_adj, day)

            # --- Trim overweight positions ---
            for ticker, _ in target:
                price = daily_adj.get(ticker, {}).get(day)
                if not price:
                    continue
                target_shares = port_val * weight_each / price
                current_shares = portfolio.get(ticker, 0.0)
                delta = target_shares - current_shares
                if delta < -0.001:
                    trim = abs(delta)
                    gross = trim * price
                    cost = gross * (transaction_cost_pct + slippage_pct)
                    cash += gross - cost
                    portfolio[ticker] = target_shares
                    trades.append(_trade(day, ticker, "REBALANCE", trim, price, gross, cost))

            # --- Buy / top up underweight positions ---
            for ticker, _ in target:
                price = daily_adj.get(ticker, {}).get(day)
                if not price:
                    continue
                target_shares = port_val * weight_each / price
                current_shares = portfolio.get(ticker, 0.0)
                delta = target_shares - current_shares
                if delta < 0.001:
                    continue

                gross = delta * price
                cost = gross * (transaction_cost_pct + slippage_pct)

                if cash < gross + cost:
                    # Affordable fraction
                    affordable = cash / (price * (1 + transaction_cost_pct + slippage_pct))
                    if affordable < 0.001:
                        continue
                    delta = affordable
                    gross = delta * price
                    cost = gross * (transaction_cost_pct + slippage_pct)

                cash -= gross + cost
                total_buy_value += gross
                old_shares = portfolio.get(ticker, 0.0)
                new_shares = old_shares + delta
                old_basis = cost_basis.get(ticker, price)
                if old_shares > 0:
                    cost_basis[ticker] = (old_shares * old_basis + delta * price) / new_shares
                else:
                    cost_basis[ticker] = price
                portfolio[ticker] = new_shares
                action = "BUY" if old_shares < 0.001 else "REBALANCE"
                trades.append(_trade(day, ticker, action, delta, price, gross, cost))

            # Snapshot holdings
            total_val = cash + _port_value(portfolio, daily_adj, day)
            score_map = dict(target)
            last_holdings = sorted([
                {
                    "ticker": t,
                    "weight": round((portfolio[t] * daily_adj.get(t, {}).get(day, 0)) / total_val, 5)
                              if total_val else 0,
                    "score": round(score_map.get(t, 0), 2),
                    "shares": round(portfolio[t], 4),
                    "value": round(portfolio[t] * daily_adj.get(t, {}).get(day, 0), 2),
                }
                for t in portfolio if portfolio[t] > 0
            ], key=lambda h: h["weight"], reverse=True)

        # Daily valuation
        port_val = cash + _port_value(portfolio, daily_adj, day)
        bench_val = bench_shares * bench_daily.get(day, bench_start_price)
        peak_value = max(peak_value, port_val)
        drawdown = (peak_value - port_val) / peak_value if peak_value > 0 else 0.0

        equity_curve.append({
            "date": day.isoformat(),
            "portfolio_value": round(port_val, 2),
            "benchmark_value": round(bench_val, 2),
            "drawdown": round(drawdown, 6),
        })

    # -----------------------------------------------------------------------
    # Post-simulation metrics
    # -----------------------------------------------------------------------
    avg_port = statistics.mean(ep["portfolio_value"] for ep in equity_curve) if equity_curve else 1.0
    turnover = total_buy_value / avg_port if avg_port > 0 else 0.0

    metrics = _compute_metrics(equity_curve, closed_pnl, len(trades), turnover)
    monthly_rets = _compute_monthly_returns(equity_curve)
    annual_rets = _compute_annual_returns(equity_curve)

    port_monthly = [m["portfolio_return"] for m in monthly_rets[1:] if m["portfolio_return"] != 0]
    metrics["best_month"] = max(port_monthly) if port_monthly else 0.0
    metrics["worst_month"] = min(port_monthly) if port_monthly else 0.0

    return {
        "run_id": str(uuid.uuid4())[:8],
        "universe": universe,
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "metrics": metrics,
        "equity_curve": equity_curve,
        "trades": trades,
        "last_holdings": last_holdings,
        "monthly_returns": monthly_rets,
        "annual_returns": annual_rets,
        "computed_at": datetime.utcnow().isoformat() + "Z",
        "duration_seconds": round(time.time() - t0, 2),
    }


# ---------------------------------------------------------------------------
# Data fetching
# ---------------------------------------------------------------------------

def _fetch_prices(
    tickers: list[str],
    start: date,
    end: date,
) -> dict[str, list[PriceBar]]:
    result: dict[str, list[PriceBar]] = {}
    start_str = start.isoformat()
    end_str = (end + timedelta(days=1)).isoformat()
    chunk_size = 50

    for i in range(0, len(tickers), chunk_size):
        chunk = tickers[i:i + chunk_size]
        try:
            raw = yf.download(
                chunk,
                start=start_str,
                end=end_str,
                auto_adjust=False,
                progress=False,
                group_by="ticker",
            )
            if raw is not None and not raw.empty:
                result.update(_parse_download(raw, chunk))
        except Exception as exc:
            logger.warning("Download failed for chunk starting at %d: %s", i, exc)

    return result


def _parse_download(raw: Any, tickers: list[str]) -> dict[str, list[PriceBar]]:
    import pandas as pd

    result: dict[str, list[PriceBar]] = {}
    is_multi = isinstance(raw.columns, pd.MultiIndex)

    for ticker in tickers:
        try:
            if is_multi:
                if ticker not in raw.columns.get_level_values(0):
                    continue
                df = raw[ticker].copy()
            else:
                df = raw.copy()

            df = df.dropna(how="all")
            if df.empty:
                continue

            bars: list[PriceBar] = []
            for ts, row in df.iterrows():
                try:
                    d = ts.date() if hasattr(ts, "date") else date.fromisoformat(str(ts)[:10])
                    adj = float(row.get("Adj Close") or 0)
                    if adj <= 0 or (adj != adj):  # NaN check
                        continue
                    close = float(row.get("Close") or adj)
                    bars.append(PriceBar(
                        ticker=ticker,
                        trade_date=d,
                        open=float(row.get("Open") or adj),
                        high=float(row.get("High") or adj),
                        low=float(row.get("Low") or adj),
                        close=close,
                        adjusted_close=adj,
                        volume=int(row.get("Volume") or 0),
                        data_source="yfinance_bulk",
                    ))
                except Exception:
                    continue

            if bars:
                bars.sort(key=lambda b: b.trade_date)
                result[ticker] = bars

        except Exception as exc:
            logger.debug("Could not parse ticker %s: %s", ticker, exc)

    return result


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _build_daily_adj(
    bars_by_ticker: dict[str, list[PriceBar]],
    trading_days: list[date],
) -> dict[str, dict[date, float]]:
    """Build a {ticker: {date: adj_close}} dict with last-known-price fill."""
    daily: dict[str, dict[date, float]] = {}
    for ticker, bars in bars_by_ticker.items():
        bar_map = {b.trade_date: b.adjusted_close for b in bars}
        last: float | None = None
        ticker_daily: dict[date, float] = {}
        for day in trading_days:
            v = bar_map.get(day)
            if v is not None and v > 0:
                last = v
            if last is not None:
                ticker_daily[day] = last
        daily[ticker] = ticker_daily
    return daily


def _build_rebalance_dates(
    trading_days: list[date],
    freq_days: int,
) -> set[date]:
    dates: set[date] = {trading_days[0]}
    cursor = trading_days[0] + timedelta(days=freq_days)
    for d in trading_days:
        if d >= cursor:
            dates.add(d)
            cursor = d + timedelta(days=freq_days)
    return dates


def _score_universe_as_of(
    tickers: list[str],
    bars_by_ticker: dict[str, list[PriceBar]],
    as_of: date,
) -> list[tuple[str, float]]:
    results: list[tuple[str, float]] = []
    for ticker in tickers:
        all_bars = bars_by_ticker.get(ticker)
        if not all_bars:
            continue
        # Binary search for bars available on or before as_of
        lo, hi = 0, len(all_bars)
        while lo < hi:
            mid = (lo + hi) // 2
            if all_bars[mid].trade_date <= as_of:
                lo = mid + 1
            else:
                hi = mid
        available = all_bars[:lo]
        if len(available) < MIN_HISTORY_BARS:
            continue
        try:
            inds = compute_indicators(available)
            rets = compute_returns(available)
            score = compute_score(rets, inds)
            results.append((ticker, score.final_score))
        except Exception:
            logger.debug("Scoring failed for %s as of %s", ticker, as_of)
    return results


def _port_value(
    portfolio: dict[str, float],
    daily_adj: dict[str, dict[date, float]],
    day: date,
) -> float:
    return sum(
        shares * daily_adj.get(ticker, {}).get(day, 0.0)
        for ticker, shares in portfolio.items()
        if shares > 0
    )


def _trade(
    day: date,
    ticker: str,
    action: str,
    shares: float,
    price: float,
    value: float,
    cost: float,
) -> dict:
    return {
        "date": day.isoformat(),
        "ticker": ticker,
        "action": action,
        "shares": round(shares, 4),
        "price": round(price, 4),
        "value": round(value, 2),
        "cost": round(cost, 4),
    }


# ---------------------------------------------------------------------------
# Metrics
# ---------------------------------------------------------------------------

def _compute_metrics(
    equity_curve: list[dict],
    closed_pnl: list[float],
    num_trades: int,
    turnover: float,
) -> dict:
    if len(equity_curve) < 2:
        return _empty_metrics(num_trades)

    values = [ep["portfolio_value"] for ep in equity_curve]
    bench = [ep["benchmark_value"] for ep in equity_curve]
    n = len(values)
    years = n / 252

    total_ret = (values[-1] / values[0]) - 1
    bench_total = (bench[-1] / bench[0]) - 1
    ann_ret = (1 + total_ret) ** (1 / years) - 1 if years > 0 else 0.0
    bench_ann = (1 + bench_total) ** (1 / years) - 1 if years > 0 else 0.0

    daily_rets = [(values[i] / values[i - 1]) - 1 for i in range(1, n)]
    rf_daily = RISK_FREE_RATE / 252

    vol = statistics.stdev(daily_rets) * math.sqrt(252) if len(daily_rets) > 1 else 0.0

    sharpe = (ann_ret - RISK_FREE_RATE) / vol if vol > 0 else 0.0

    down = [r for r in daily_rets if r < rf_daily]
    if len(down) > 1:
        down_vol = statistics.stdev(down) * math.sqrt(252)
        sortino = (ann_ret - RISK_FREE_RATE) / down_vol if down_vol > 0 else 0.0
    else:
        sortino = 0.0

    max_dd = max(ep["drawdown"] for ep in equity_curve)
    calmar = ann_ret / max_dd if max_dd > 0 else 0.0

    if closed_pnl:
        wins = [g for g in closed_pnl if g > 0]
        losses = [g for g in closed_pnl if g <= 0]
        win_rate = len(wins) / len(closed_pnl)
        avg_gain = statistics.mean(wins) if wins else 0.0
        avg_loss = statistics.mean(losses) if losses else 0.0
        gross_profit = sum(wins)
        gross_loss = abs(sum(losses))
        profit_factor = gross_profit / gross_loss if gross_loss > 0 else 0.0
    else:
        win_rate = avg_gain = avg_loss = profit_factor = 0.0

    return {
        "total_return": round(total_ret, 6),
        "annualized_return": round(ann_ret, 6),
        "benchmark_total_return": round(bench_total, 6),
        "benchmark_annualized_return": round(bench_ann, 6),
        "excess_return": round(ann_ret - bench_ann, 6),
        "max_drawdown": round(max_dd, 6),
        "sharpe_ratio": round(sharpe, 4),
        "sortino_ratio": round(sortino, 4),
        "calmar_ratio": round(calmar, 4),
        "volatility_annualized": round(vol, 6),
        "win_rate": round(win_rate, 4),
        "avg_gain": round(avg_gain, 2),
        "avg_loss": round(avg_loss, 2),
        "profit_factor": round(profit_factor, 4),
        "num_trades": num_trades,
        "portfolio_turnover": round(turnover, 4),
        "best_month": 0.0,
        "worst_month": 0.0,
        "trading_days": n,
    }


def _empty_metrics(num_trades: int = 0) -> dict:
    return {k: 0 for k in (
        "total_return", "annualized_return", "benchmark_total_return",
        "benchmark_annualized_return", "excess_return", "max_drawdown",
        "sharpe_ratio", "sortino_ratio", "calmar_ratio", "volatility_annualized",
        "win_rate", "avg_gain", "avg_loss", "profit_factor", "portfolio_turnover",
        "best_month", "worst_month", "trading_days",
    )} | {"num_trades": num_trades}


def _compute_monthly_returns(equity_curve: list[dict]) -> list[dict]:
    eom: dict[tuple, tuple] = {}
    for ep in equity_curve:
        d = date.fromisoformat(ep["date"])
        eom[(d.year, d.month)] = (ep["portfolio_value"], ep["benchmark_value"])

    result = []
    prev: tuple | None = None
    for key in sorted(eom):
        if prev is not None:
            port_ret = (eom[key][0] / eom[prev][0]) - 1
            bench_ret = (eom[key][1] / eom[prev][1]) - 1
        else:
            port_ret = 0.0
            bench_ret = 0.0
        result.append({
            "year": key[0],
            "month": key[1],
            "portfolio_return": round(port_ret, 6),
            "benchmark_return": round(bench_ret, 6),
        })
        prev = key

    return result


def _compute_annual_returns(equity_curve: list[dict]) -> list[dict]:
    year_start: dict[int, tuple] = {}
    year_end: dict[int, tuple] = {}
    for ep in equity_curve:
        d = date.fromisoformat(ep["date"])
        y = d.year
        if y not in year_start:
            year_start[y] = (ep["portfolio_value"], ep["benchmark_value"])
        year_end[y] = (ep["portfolio_value"], ep["benchmark_value"])

    result = []
    for year in sorted(year_start):
        s = year_start[year]
        e = year_end[year]
        result.append({
            "year": year,
            "portfolio_return": round((e[0] / s[0]) - 1, 6),
            "benchmark_return": round((e[1] / s[1]) - 1, 6),
        })
    return result
