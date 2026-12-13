import math
from app.providers.base import PriceBar


def compute_returns(bars: list[PriceBar]) -> dict[str, float | None]:
    """
    Compute period returns from a sorted (oldest-first) list of daily price bars.
    All returns are decimal fractions: 0.10 == +10%.

    Lookbacks use trading-day counts:
      1M  = 21 bars
      3M  = 63 bars
      6M  = 126 bars
      12m-ex-1m = bar at -(252+1) to bar at -(21+1)
    """
    if not bars:
        return _empty()

    closes = [b.adjusted_close for b in bars]
    n = len(closes)
    latest = closes[-1]

    def _ret(lookback: int) -> float | None:
        if n <= lookback:
            return None
        base = closes[-(lookback + 1)]
        if base <= 0:
            return None
        return (latest - base) / base

    def _ret_12m_ex_1m() -> float | None:
        # Fama-French style: 12-month return skipping the most recent month
        if n <= 252:
            return None
        start = closes[-(252 + 1)]
        end = closes[-(21 + 1)]
        if start <= 0:
            return None
        return (end - start) / start

    return {
        "return_1m": _ret(21),
        "return_3m": _ret(63),
        "return_6m": _ret(126),
        "return_12m_ex_last_month": _ret_12m_ex_1m(),
    }


def _empty() -> dict[str, float | None]:
    return {
        "return_1m": None,
        "return_3m": None,
        "return_6m": None,
        "return_12m_ex_last_month": None,
    }
