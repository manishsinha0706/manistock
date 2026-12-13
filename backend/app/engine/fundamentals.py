"""
Fundamental scoring engine — converts raw financial data into a 0-100 score
split across four 0-25 pillars: Growth, Profitability, Balance Sheet, Valuation.
"""
from __future__ import annotations

# Approximate sector-median PE / PS / PB ratios (2024-2025).
_SECTOR_MEDIANS: dict[str, dict[str, float]] = {
    "Technology":             {"pe": 28, "ps": 5.0, "pb": 6.0},
    "Healthcare":             {"pe": 22, "ps": 3.0, "pb": 4.0},
    "Consumer Discretionary": {"pe": 25, "ps": 1.5, "pb": 4.0},
    "Consumer Staples":       {"pe": 20, "ps": 0.8, "pb": 4.5},
    "Financials":             {"pe": 12, "ps": 2.0, "pb": 1.2},
    "Industrials":            {"pe": 20, "ps": 1.5, "pb": 3.5},
    "Energy":                 {"pe": 12, "ps": 0.8, "pb": 1.5},
    "Utilities":              {"pe": 18, "ps": 1.5, "pb": 1.5},
    "Materials":              {"pe": 16, "ps": 1.2, "pb": 2.0},
    "Communication Services": {"pe": 20, "ps": 2.5, "pb": 3.0},
    "Real Estate":            {"pe": 30, "ps": 5.0, "pb": 1.5},
    "_default":               {"pe": 20, "ps": 2.0, "pb": 3.0},
}


def compute_fundamental_score(data: dict) -> dict:
    """
    Return score components to be merged into a fundamentals dict.
    Returns neutral 50 with is_estimated=True when no real data is present.
    """
    inc = data.get("income_statement") or {}
    cf  = data.get("cash_flow") or {}
    met = data.get("key_metrics") or {}
    bal = data.get("balance_sheet") or {}
    sector = (data.get("profile") or {}).get("sector") or "_default"

    # No meaningful data — return estimated neutral
    if not any([inc.get("revenue"), met.get("pe_ratio"), met.get("gross_profit_margin")]):
        return {
            "growth_score":        12.5,
            "profitability_score": 12.5,
            "balance_sheet_score": 12.5,
            "valuation_score":     12.5,
            "overall_score":       50.0,
            "is_estimated":        True,
        }

    g = _growth(inc)
    p = _profitability(met, cf)
    b = _balance_sheet(met, bal)
    v = _valuation(met, sector)
    total = round(min(100.0, g + p + b + v), 2)

    return {
        "growth_score":        round(g, 2),
        "profitability_score": round(p, 2),
        "balance_sheet_score": round(b, 2),
        "valuation_score":     round(v, 2),
        "overall_score":       total,
        "is_estimated":        False,
    }


def _growth(inc: dict) -> float:
    score = 0.0

    # Revenue YoY (0-15 pts)
    rev, rev_p = inc.get("revenue"), inc.get("revenue_prev")
    if rev and rev_p and rev_p != 0:
        g = (rev - rev_p) / abs(rev_p)
        score += (
            15.0 if g >= 0.30 else
            12.0 if g >= 0.20 else
            9.0  if g >= 0.10 else
            6.0  if g >= 0.05 else
            3.0  if g >= 0    else 0.0
        )
    else:
        score += 7.5  # neutral

    # EPS YoY (0-10 pts)
    eps, eps_p = inc.get("eps"), inc.get("eps_prev")
    if eps is not None and eps_p is not None and eps_p != 0:
        g = (eps - eps_p) / abs(eps_p)
        score += (
            10.0 if g >= 0.30 else
            8.0  if g >= 0.15 else
            5.0  if g >= 0.05 else
            2.0  if g >= 0    else 0.0
        )
    else:
        score += 5.0

    return min(25.0, score)


def _profitability(met: dict, cf: dict) -> float:
    score = 0.0

    # Gross margin (0-8 pts)
    gm = met.get("gross_profit_margin")
    if gm is not None:
        score += 8.0 if gm >= 0.60 else 6.0 if gm >= 0.40 else 4.0 if gm >= 0.25 else 2.0 if gm >= 0.10 else 0.0
    else:
        score += 4.0

    # Operating margin (0-7 pts)
    om = met.get("operating_profit_margin")
    if om is not None:
        score += 7.0 if om >= 0.25 else 5.5 if om >= 0.15 else 3.5 if om >= 0.08 else 1.5 if om >= 0 else 0.0
    else:
        score += 3.5

    # ROE (0-5 pts)
    roe = met.get("roe")
    if roe is not None:
        score += 5.0 if roe >= 0.25 else 3.5 if roe >= 0.15 else 2.0 if roe >= 0.08 else 0.5 if roe >= 0 else 0.0
    else:
        score += 2.5

    # Positive FCF (0-5 pts)
    fcf = cf.get("free_cash_flow")
    if fcf is not None:
        score += 5.0 if fcf > 0 else 0.0
    else:
        score += 2.5

    return min(25.0, score)


def _balance_sheet(met: dict, bal: dict) -> float:
    score = 0.0

    # Current ratio (0-8 pts)
    cr = met.get("current_ratio")
    if cr is not None:
        score += 8.0 if cr >= 2.0 else 6.0 if cr >= 1.5 else 3.0 if cr >= 1.0 else 1.0 if cr >= 0.7 else 0.0
    else:
        score += 4.0

    # Debt / equity (0-9 pts)
    de = met.get("debt_to_equity")
    if de is not None:
        score += (
            9.0 if de < 0.3 else
            7.0 if de < 0.6 else
            5.0 if de < 1.0 else
            3.0 if de < 2.0 else
            1.0 if de < 3.0 else 0.0
        )
    else:
        score += 4.5

    # Interest coverage (0-8 pts)
    ic = met.get("interest_coverage")
    if ic is not None:
        score += 8.0 if ic >= 10 else 6.0 if ic >= 5 else 3.0 if ic >= 2 else 1.0 if ic >= 1 else 0.0
    else:
        score += 4.0

    return min(25.0, score)


def _valuation(met: dict, sector: str) -> float:
    score = 0.0
    m = _SECTOR_MEDIANS.get(sector, _SECTOR_MEDIANS["_default"])

    # PE vs sector median (0-10 pts)
    pe = met.get("pe_ratio")
    if pe is not None and pe > 0:
        r = pe / m["pe"]
        score += 10.0 if r <= 0.7 else 8.0 if r <= 0.9 else 6.0 if r <= 1.1 else 4.0 if r <= 1.4 else 2.0 if r <= 2.0 else 0.0
    else:
        score += 5.0

    # PS vs sector median (0-8 pts)
    ps = met.get("ps_ratio")
    if ps is not None and ps > 0:
        r = ps / m["ps"]
        score += 8.0 if r <= 0.5 else 6.5 if r <= 0.8 else 5.0 if r <= 1.2 else 2.5 if r <= 2.0 else 0.0
    else:
        score += 4.0

    # PB vs sector median (0-7 pts)
    pb = met.get("pb_ratio")
    if pb is not None and pb > 0:
        r = pb / m["pb"]
        score += 7.0 if r <= 0.5 else 5.5 if r <= 0.9 else 4.0 if r <= 1.3 else 2.0 if r <= 2.0 else 0.0
    else:
        score += 3.5

    return min(25.0, score)
