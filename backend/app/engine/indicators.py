import math
from app.providers.base import PriceBar


def compute_indicators(bars: list[PriceBar]) -> dict[str, float | None]:
    """
    Compute technical indicators from a sorted (oldest-first) list of daily bars.
    Returns None for any indicator where there is insufficient history.
    """
    if not bars:
        return _empty()

    closes = [b.adjusted_close for b in bars]
    volumes = [b.volume for b in bars]
    highs = [b.high for b in bars]
    n = len(closes)

    ma_20 = _sma(closes, 20)
    ma_50 = _sma(closes, 50)
    ma_200 = _sma(closes, 200)
    rsi_14 = _rsi(closes, 14)

    high_52w = max(highs[-252:]) if n >= 252 else max(highs)
    latest = closes[-1]
    pct_below_52w_high = ((high_52w - latest) / high_52w * 100) if high_52w > 0 else None

    avg_volume_20d: float | None = None
    if n >= 20:
        avg_volume_20d = sum(volumes[-20:]) / 20.0

    relative_volume: float | None = None
    if avg_volume_20d and avg_volume_20d > 0:
        relative_volume = volumes[-1] / avg_volume_20d

    volatility_annualized: float | None = None
    if n >= 22:
        recent = closes[-22:]
        log_rets = []
        for i in range(1, len(recent)):
            prev = recent[i - 1]
            curr = recent[i]
            if prev > 0 and curr > 0 and math.isfinite(prev) and math.isfinite(curr):
                log_rets.append(math.log(curr / prev))
        if len(log_rets) >= 2:
            mean = sum(log_rets) / len(log_rets)
            variance = sum((r - mean) ** 2 for r in log_rets) / (len(log_rets) - 1)
            volatility_annualized = math.sqrt(variance) * math.sqrt(252) * 100

    return {
        "ma_20": ma_20,
        "ma_50": ma_50,
        "ma_200": ma_200,
        "rsi_14": rsi_14,
        "pct_below_52w_high": pct_below_52w_high,
        "avg_volume_20d": avg_volume_20d,
        "relative_volume": relative_volume,
        "volatility_annualized": volatility_annualized,
    }


def _sma(series: list[float], period: int) -> float | None:
    if len(series) < period:
        return None
    return sum(series[-period:]) / period


def _rsi(series: list[float], period: int = 14) -> float | None:
    if len(series) < period + 1:
        return None

    deltas = [series[i] - series[i - 1] for i in range(1, len(series))]
    gains = [max(d, 0.0) for d in deltas]
    losses = [abs(min(d, 0.0)) for d in deltas]

    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period

    for i in range(period, len(deltas)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period

    if avg_loss == 0:
        return 100.0

    rs = avg_gain / avg_loss
    return round(100 - (100 / (1 + rs)), 2)


def _empty() -> dict[str, float | None]:
    return {
        "ma_20": None,
        "ma_50": None,
        "ma_200": None,
        "rsi_14": None,
        "pct_below_52w_high": None,
        "avg_volume_20d": None,
        "relative_volume": None,
        "volatility_annualized": None,
    }
