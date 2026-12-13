"""
Trending stocks endpoint — aggregates ticker mentions from:
  1. Financial news RSS (feedparser)
  2. Reddit public JSON API (httpx, no auth)
  3. StockTwits public trending (httpx, no auth)
  4. YouTube Data API v3 (httpx, optional — requires YOUTUBE_API_KEY)

All tickers validated against the live universe (no hardcoded symbols).

GET  /api/trending?market=US|IN  — fetch trending stocks (cached 1 hour)
POST /api/trending/config         — store YouTube API key in Redis
DELETE /api/trending/cache        — invalidate cache
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import feedparser
import httpx
import redis as _redis
import yfinance as yf
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.config import get_settings
from app.providers.factory import get_market_data_provider

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/trending", tags=["trending"])

# ── Cache keys / TTLs ─────────────────────────────────────────────────────────

_CACHE_TTL_RESULTS = 3_600   # 1 hour — full result set
_CACHE_TTL_YOUTUBE = 21_600  # 6 hours — per-ticker YouTube data
_CACHE_TTL_YT_KEY  = 86_400  # 24 hours — user-supplied YouTube API key

_KEY_RESULTS = "ymani:trending:v1:{market}"
_KEY_YOUTUBE = "ymani:youtube:v1:{ticker}"
_KEY_YT_API  = "ymani:trending:youtube_key"

# ── RSS feeds ─────────────────────────────────────────────────────────────────

_US_FEEDS: list[tuple[str, str]] = [
    ("Yahoo Finance", "https://feeds.finance.yahoo.com/rss/2.0/headline?s=^GSPC&region=US&lang=en-US"),
    ("CNBC",          "https://www.cnbc.com/id/100003114/device/rss/rss.html"),
    ("MarketWatch",   "https://feeds.content.dowjones.io/public/rss/mw_topstories"),
    ("Seeking Alpha", "https://seekingalpha.com/feed.xml"),
]

_IN_FEEDS: list[tuple[str, str]] = [
    ("Economic Times",   "https://economictimes.indiatimes.com/markets/stocks/rss.cms"),
    ("Moneycontrol",     "https://www.moneycontrol.com/rss/marketsnews.xml"),
    ("Business Standard","https://www.business-standard.com/rss/markets-106.rss"),
    ("LiveMint",         "https://www.livemint.com/rss/markets"),
    ("NDTV Profit",      "https://feeds.feedburner.com/ndtvprofit-latest"),
]

# ── Reddit ────────────────────────────────────────────────────────────────────

_REDDIT_SUBS_US: list[tuple[str, str]] = [
    ("Reddit r/stocks",         "https://www.reddit.com/r/stocks/top.json?t=day&limit=25"),
    ("Reddit r/investing",      "https://www.reddit.com/r/investing/top.json?t=day&limit=25"),
    ("Reddit r/wallstreetbets", "https://www.reddit.com/r/wallstreetbets/hot.json?limit=25"),
]

_REDDIT_SUBS_IN: list[tuple[str, str]] = [
    ("Reddit r/IndiaInvestments",  "https://www.reddit.com/r/IndiaInvestments/top.json?t=week&limit=25"),
    ("Reddit r/DalalStreet",       "https://www.reddit.com/r/DalalStreet/top.json?t=week&limit=25"),
    ("Reddit r/IndianStockMarket", "https://www.reddit.com/r/IndianStockMarket/top.json?t=week&limit=25"),
]

# ── YouTube ───────────────────────────────────────────────────────────────────

_YT_SEARCH_URL = "https://www.googleapis.com/youtube/v3/search"
_YT_TOP_N      = 10   # only fetch YouTube for top-N tickers from sources 1-3

# ── HTTP helpers ──────────────────────────────────────────────────────────────

_HEADERS = {"User-Agent": "ymani_agent1/1.0"}
_HEADERS_REDDIT = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/125.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}
_TIMEOUT = 8.0

# ── Ticker extraction ─────────────────────────────────────────────────────────

_TICKER_RE = re.compile(r"\$([A-Z]{1,5})|(?<![A-Z])([A-Z]{2,5})(?![A-Z])")

_STOPWORDS: frozenset[str] = frozenset({
    "A", "I", "IT", "AT", "AS", "AN", "BE", "BY", "DO", "FOR", "GO", "HE",
    "IF", "IN", "IS", "ME", "MY", "NO", "OF", "OK", "ON", "OR", "PM", "RE",
    "SO", "TO", "UP", "US", "WE", "AM", "ARE", "BUT", "CAN", "CEO", "CFO",
    "CTO", "COO", "EPS", "ETF", "GDP", "IPO", "IRS", "NYSE", "SEC", "USA",
    "USD", "THE", "WAS", "ALL", "AND", "INC", "LLC", "LTD", "PLC", "NEW",
    "BIG", "TOP", "NOW", "ONE", "TWO", "DID", "GET", "GOT", "HAS", "HAD",
    "HIM", "HIS", "HOW", "ITS", "LET", "NOT", "OUR", "OUT", "PUT", "RAN",
    "SAY", "SET", "SHE", "SKY", "TAX", "TOO", "TRY", "VIA", "WAR", "WHO",
    "WHY", "WIN", "WON", "YES", "YET", "YOU", "CNBC", "NASDAQ", "WEEK",
    "YEAR", "DAYS", "HIGH", "RATE", "FUND", "BOND", "BULL", "BEAR", "SELL",
    "HOLD", "RISK", "CASH", "DEBT", "GAIN", "LOSS", "PRICE", "TRADE",
    "SHARE", "STOCK", "MARKET", "INDEX", "WATCH",
})

_COMPANY_SUFFIXES = (
    ", Inc.", " Inc.", " Corp.", " Corporation", " Ltd.", " Limited",
    " LLC", " plc", " PLC", " Co.", " Company", " Holdings", " Group",
    " Technologies", " Technology", " International", " Incorporated",
)


# ── Redis ─────────────────────────────────────────────────────────────────────

def _redis_client() -> _redis.Redis:  # type: ignore[type-arg]
    return _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)


# ── Company name helpers ───────────────────────────────────────────────────────

def _short_name(company: str) -> str:
    """Strip legal suffixes to get a matchable short name."""
    for sfx in _COMPANY_SUFFIXES:
        company = company.replace(sfx, "")
    return company.strip()


def _load_company_map(universe: set[str]) -> dict[str, str]:
    """
    Build {short_lower_name: ticker} for company-name matching in headlines.

    Step 1 — bulk read Redis (all tickers in one pipeline, instant when warm).
    Step 2 — for tickers still missing a company name, fetch from yfinance
              (capped at 50 per call, cached 24 h so step 2 runs at most once
              per market per day, even with zero prior scanner activity).
    """
    rc = _redis_client()

    # ── Step 1: bulk Redis pipeline ──────────────────────────────────────────
    ticker_list = list(universe)
    pipe = rc.pipeline(transaction=False)
    for t in ticker_list:
        pipe.get(f"ymani:profile:v1:{t.upper()}")
    raws = pipe.execute()

    name_map: dict[str, str] = {}   # ticker → company_name (already in cache)
    uncached: list[str] = []

    for ticker, raw in zip(ticker_list, raws):
        if raw:
            try:
                profile = json.loads(raw)
                name = profile.get("company_name") or ""
                if name:
                    name_map[ticker] = name
                    continue
            except Exception:
                pass
        uncached.append(ticker)

    # ── Step 2: yfinance fallback for uncached tickers ───────────────────────
    if uncached:
        logger.info(
            "Trending: %d/%d tickers missing company names — fetching from yfinance",
            len(uncached), len(universe),
        )
        for ticker in uncached[:50]:   # cap to keep latency reasonable
            try:
                info = yf.Ticker(ticker).info
                company_name = info.get("longName") or info.get("shortName") or ""
                sector = info.get("sector") or ""
                short_name = info.get("shortName") or ""
                if company_name:
                    name_map[ticker] = company_name
                    profile = {
                        "company_name": company_name,
                        "sector": sector,
                        "short_name": short_name,
                    }
                    rc.setex(
                        f"ymani:profile:v1:{ticker.upper()}",
                        86_400,
                        json.dumps(profile),
                    )
            except Exception:
                continue

    # ── Build the short-name lookup used for headline matching ────────────────
    result: dict[str, str] = {}
    for ticker, name in name_map.items():
        short = _short_name(name)
        if len(short) >= 4:
            result[short.lower()] = ticker

        # For NSE tickers (e.g. TCS.NS) also register the base ticker and
        # the yfinance shortName so "TCS" and "Infosys" both resolve correctly
        if ticker.endswith(".NS"):
            base = ticker[:-3]          # "TCS.NS" → "TCS"
            if len(base) >= 2:
                result[base.lower()] = ticker

            try:
                raw_p = rc.get(f"ymani:profile:v1:{ticker.upper()}")
                if raw_p:
                    sn = json.loads(raw_p).get("short_name") or ""
                    sn_clean = _short_name(sn)
                    if len(sn_clean) >= 3:
                        result[sn_clean.lower()] = ticker
            except Exception:
                pass

    return result


def _extract_tickers(
    text: str,
    universe: set[str],
    company_map: dict[str, str],
) -> list[str]:
    """Return universe tickers mentioned by symbol or company name."""
    found: list[str] = []
    text_lower = text.lower()

    for m in _TICKER_RE.finditer(text):
        t = (m.group(1) or m.group(2) or "").upper()
        if t and t not in _STOPWORDS and t in universe:
            found.append(t)

    for name_lower, ticker in company_map.items():
        if name_lower in text_lower and ticker not in found:
            found.append(ticker)

    return list(dict.fromkeys(found))


# ── Source fetchers (all synchronous — called from thread) ────────────────────

def _fetch_rss(
    feeds: list[tuple[str, str]],
    universe: set[str],
    company_map: dict[str, str],
) -> dict[str, dict[str, Any]]:
    """
    Parse RSS feeds with feedparser.
    Returns {ticker: {news_mentions, headlines: [{title, source, url}]}}.
    """
    mention_map: dict[str, dict[str, Any]] = {}
    cutoff = datetime.now(timezone.utc) - timedelta(days=7)

    for source_name, url in feeds:
        try:
            d = feedparser.parse(url)
            for entry in d.entries[:30]:
                title = getattr(entry, "title", "") or ""
                link  = getattr(entry, "link",  "") or ""
                if not title:
                    continue
                # Filter to last 7 days when published_parsed is available
                pub = getattr(entry, "published_parsed", None)
                if pub is not None:
                    try:
                        pub_dt = datetime(*pub[:6], tzinfo=timezone.utc)
                        if pub_dt < cutoff:
                            continue
                    except Exception:
                        pass
                for ticker in _extract_tickers(title, universe, company_map):
                    rec = mention_map.setdefault(ticker, {"news_mentions": 0, "headlines": []})
                    rec["news_mentions"] += 1
                    if len(rec["headlines"]) < 5:
                        rec["headlines"].append({
                            "title": title,
                            "source": source_name,
                            "url": link,
                        })
        except Exception as exc:
            logger.debug("RSS fetch failed for %s: %s", url, exc)

    return mention_map


def _fetch_reddit(
    universe: set[str],
    company_map: dict[str, str],
    subs: list[tuple[str, str]] | None = None,
) -> dict[str, dict[str, Any]]:
    """
    Fetch Reddit top posts from the given subreddit list.
    Returns {ticker: {reddit_mentions, reddit_upvotes, sources: set}}.
    """
    if subs is None:
        subs = _REDDIT_SUBS_US
    mention_map: dict[str, dict[str, Any]] = {}

    with httpx.Client(timeout=_TIMEOUT, headers=_HEADERS_REDDIT) as client:
        for sub_name, url in subs:
            try:
                r = client.get(url)
                if r.status_code != 200:
                    continue
                posts = r.json().get("data", {}).get("children", [])
                for post in posts:
                    data = post.get("data", {})
                    title   = data.get("title", "")
                    upvotes = int(data.get("ups", 0))
                    for ticker in _extract_tickers(title, universe, company_map):
                        rec = mention_map.setdefault(
                            ticker,
                            {"reddit_mentions": 0, "reddit_upvotes": 0, "sources": set()},
                        )
                        rec["reddit_mentions"] += 1
                        rec["reddit_upvotes"]  += upvotes
                        rec["sources"].add(sub_name)
            except Exception as exc:
                logger.debug("Reddit fetch failed %s: %s", url, exc)

    return mention_map


def _fetch_stocktwits(universe: set[str]) -> set[str]:
    """Return tickers from StockTwits trending that are in our universe."""
    trending: set[str] = set()
    try:
        with httpx.Client(timeout=_TIMEOUT, headers=_HEADERS) as client:
            r = client.get("https://api.stocktwits.com/api/2/trending/symbols.json")
            if r.status_code == 200:
                for sym in r.json().get("symbols", []):
                    t = (sym.get("symbol") or "").upper()
                    if t in universe:
                        trending.add(t)
    except Exception as exc:
        logger.debug("StockTwits fetch failed: %s", exc)
    return trending


def _get_youtube_key() -> str | None:
    """Return YouTube API key from Redis (user-supplied) or env."""
    try:
        key = _redis_client().get(_KEY_YT_API)
        if key:
            return key
    except Exception:
        pass
    env_key = get_settings().youtube_api_key
    return env_key if env_key else None


def _fetch_youtube(ticker: str, yt_key: str, market: str = "US") -> dict[str, Any]:
    """
    Fetch YouTube videos for a ticker.
    Checks Redis cache first (6-hour TTL).
    Returns {video_count, videos: [{title, channel, url, published_at}]}.
    Handles quota errors (403) gracefully.
    """
    rc = _redis_client()
    cache_key = _KEY_YOUTUBE.format(ticker=ticker.upper())

    raw = rc.get(cache_key)
    if raw:
        try:
            return json.loads(raw)
        except Exception:
            pass

    # For India, strip .NS suffix and search in NSE context
    if market == "IN" and ticker.upper().endswith(".NS"):
        base = ticker[:-3]
        yt_query = f"{base} NSE stock analysis"
    else:
        yt_query = f"{ticker} stock analysis"

    published_after = (datetime.now(timezone.utc) - timedelta(days=7)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )

    try:
        with httpx.Client(timeout=_TIMEOUT, headers=_HEADERS) as client:
            r = client.get(
                _YT_SEARCH_URL,
                params={
                    "part":          "snippet",
                    "q":             yt_query,
                    "type":          "video",
                    "order":         "relevance",
                    "publishedAfter": published_after,
                    "maxResults":    3,
                    "key":           yt_key,
                },
            )

            if r.status_code == 403:
                logger.warning("YouTube API quota exceeded or invalid key for %s", ticker)
                return {"video_count": 0, "videos": []}

            if r.status_code != 200:
                logger.debug("YouTube %s returned %d", ticker, r.status_code)
                return {"video_count": 0, "videos": []}

            body = r.json()
            total = min(int(body.get("pageInfo", {}).get("totalResults", 0)), 999)

            videos: list[dict[str, str]] = []
            for item in body.get("items", []):
                snippet  = item.get("snippet", {})
                video_id = item.get("id", {}).get("videoId", "")
                pub_raw  = snippet.get("publishedAt", "")

                rel_time = pub_raw[:10]
                try:
                    pub_dt   = datetime.fromisoformat(pub_raw.replace("Z", "+00:00"))
                    diff_h   = int((datetime.now(timezone.utc) - pub_dt).total_seconds() / 3600)
                    if diff_h < 1:
                        rel_time = "just now"
                    elif diff_h < 24:
                        rel_time = f"{diff_h} hour{'s' if diff_h != 1 else ''} ago"
                    else:
                        days = diff_h // 24
                        rel_time = f"{days} day{'s' if days != 1 else ''} ago"
                except Exception:
                    pass

                videos.append({
                    "title":        snippet.get("title", ""),
                    "channel":      snippet.get("channelTitle", ""),
                    "url":          f"https://youtube.com/watch?v={video_id}" if video_id else "",
                    "published_at": rel_time,
                })

            result: dict[str, Any] = {"video_count": total, "videos": videos}
            try:
                rc.setex(cache_key, _CACHE_TTL_YOUTUBE, json.dumps(result))
            except Exception:
                pass
            return result

    except Exception as exc:
        logger.debug("YouTube fetch failed for %s: %s", ticker, exc)
        return {"video_count": 0, "videos": []}


# ── Momentum score ─────────────────────────────────────────────────────────────

def _get_momentum(ticker: str, rc: _redis.Redis) -> float:  # type: ignore[type-arg]
    """Read momentum score from Redis. Returns 50.0 as default."""
    # Try dedicated score key first, then profile cache
    for key in (
        f"ymani:score:v1:{ticker.upper()}",
        f"ymani:profile:v1:{ticker.upper()}",
    ):
        raw = rc.get(key)
        if raw:
            try:
                data = json.loads(raw)
                v = data if isinstance(data, (int, float)) else data.get("score")
                if v is not None:
                    return float(v)
            except Exception:
                pass
    return 50.0


def _get_price_and_change(ticker: str, rc: _redis.Redis) -> tuple[float | None, float | None]:  # type: ignore[type-arg]
    """Return (price, change_1d_pct) from Redis profile/price cache."""
    price: float | None = None
    change: float | None = None

    raw_profile = rc.get(f"ymani:profile:v1:{ticker.upper()}")
    if raw_profile:
        try:
            price = json.loads(raw_profile).get("current_price")
        except Exception:
            pass

    raw_prices = rc.get(f"ymani:prices:v1:{ticker.upper()}")
    if raw_prices:
        try:
            bars = json.loads(raw_prices)
            if len(bars) >= 2:
                p_now  = float(bars[-1]["close"])
                p_prev = float(bars[-2]["close"])
                if p_prev > 0:
                    change = round((p_now - p_prev) / p_prev * 100, 2)
                if price is None:
                    price = p_now
        except Exception:
            pass

    return price, change


# ── Core aggregation (sync — runs inside asyncio.to_thread) ───────────────────

def _compute_trending_sync(market: str) -> dict[str, Any]:
    provider = get_market_data_provider()

    universes = ["SP500", "NDX"] if market == "US" else ["NIFTY50", "NIFTYNEXT50"]
    feeds     = _US_FEEDS        if market == "US" else _IN_FEEDS
    currency  = "USD"            if market == "US" else "INR"

    all_tickers: list[str] = []
    for u in universes:
        all_tickers.extend(provider.get_universe_tickers(u))
    universe: set[str] = set(all_tickers)

    company_map = _load_company_map(universe)

    # ── Sources 1–3 ──────────────────────────────────────────────────────────
    rss_map = _fetch_rss(feeds, universe, company_map)
    if market == "US":
        rd_map = _fetch_reddit(universe, company_map, subs=_REDDIT_SUBS_US)
        st_set = _fetch_stocktwits(universe)
    else:
        # India: use Indian subreddits; StockTwits doesn't cover NSE stocks
        rd_map = _fetch_reddit(universe, company_map, subs=_REDDIT_SUBS_IN)
        st_set = set()

    all_tickers_found: set[str] = set(rss_map) | set(rd_map) | st_set

    # ── Preliminary score for top-N selection ────────────────────────────────
    def _pre_score(t: str) -> float:
        rss_m = rss_map.get(t, {}).get("news_mentions", 0)
        rd_m  = rd_map.get(t, {}).get("reddit_mentions", 0)
        rd_u  = rd_map.get(t, {}).get("reddit_upvotes", 0)
        st    = 1 if t in st_set else 0
        return rss_m * 3 + rd_m * 2 + rd_u / 1000 + st

    ranked = sorted(all_tickers_found, key=_pre_score, reverse=True)
    top_n  = ranked[:_YT_TOP_N]

    # ── Source 4: YouTube (top-N only, if key available) ─────────────────────
    yt_key = _get_youtube_key()
    yt_map: dict[str, dict[str, Any]] = {}
    if yt_key:
        for ticker in top_n:
            yt_map[ticker] = _fetch_youtube(ticker, yt_key, market=market)
            time.sleep(0.1)   # be polite to YouTube quota

    # ── Final scoring & signal classification ─────────────────────────────────
    rc  = _redis_client()
    results: list[dict[str, Any]] = []

    for ticker in all_tickers_found:
        rss_info = rss_map.get(ticker, {})
        rd_info  = rd_map.get(ticker, {})
        yt_info  = yt_map.get(ticker, {"video_count": 0, "videos": []})

        news_mentions   = rss_info.get("news_mentions", 0)
        reddit_mentions = rd_info.get("reddit_mentions", 0)
        reddit_upvotes  = rd_info.get("reddit_upvotes", 0)
        st_trending     = ticker in st_set
        yt_count        = yt_info.get("video_count", 0)

        # Distinct platform list
        platforms: list[str] = []
        if news_mentions > 0:
            platforms.append("News")
        if reddit_mentions > 0:
            platforms.append("Reddit")
        if st_trending:
            platforms.append("StockTwits")
        if yt_count > 0:
            platforms.append("YouTube")
        platform_count = len(platforms)

        news_contrib   = min(news_mentions,    5)
        reddit_contrib = min(reddit_upvotes / 2000, 5)
        yt_contrib     = yt_count / 20 if yt_count else 0
        trending_score = platform_count * 10 + news_contrib + reddit_contrib + yt_contrib

        momentum = _get_momentum(ticker, rc)
        price, change_1d = _get_price_and_change(ticker, rc)

        # Signal classification based on platform reach
        if platform_count >= 4 and momentum > 65:
            signal = "Strong Signal 🎯"
        elif platform_count >= 4 and momentum < 50:
            signal = "Hype Watch ⚠️"
        elif platform_count >= 3 and momentum > 65:
            signal = "Gaining Attention 📈"
        elif platform_count >= 2:
            signal = "On Radar 👀"
        elif platform_count == 1:
            signal = "Early Signal 🔍"
        elif platform_count == 0 and momentum > 70:
            signal = "Hidden Gem 💎"
        else:
            signal = "Watching 👀"

        # Sources list (detailed, for pills)
        sources: list[str] = []
        if news_mentions:
            seen_srcs: set[str] = set()
            for h in rss_info.get("headlines", []):
                if h["source"] not in seen_srcs:
                    sources.append(h["source"])
                    seen_srcs.add(h["source"])
        sources.extend(rd_info.get("sources", set()))
        if st_trending:
            sources.append("StockTwits")
        if yt_count:
            sources.append(f"YouTube ({yt_count} videos)")

        # Company name from Redis or fall back to ticker
        company_name = ticker
        raw_p = rc.get(f"ymani:profile:v1:{ticker.upper()}")
        if raw_p:
            try:
                company_name = json.loads(raw_p).get("company_name") or ticker
            except Exception:
                pass

        results.append({
            "ticker":              ticker,
            "company_name":        company_name,
            "price":               price,
            "change_1d_pct":       change_1d,
            "currency":            currency,
            "platform_count":      platform_count,
            "platforms":           platforms,
            "news_mentions":       news_mentions,
            "reddit_mentions":     reddit_mentions,
            "reddit_upvotes":      reddit_upvotes,
            "stocktwits_trending": st_trending,
            "youtube_video_count": yt_count,
            "youtube_videos":      yt_info.get("videos", []),
            "sources":             sources,
            "sample_headlines":    rss_info.get("headlines", []),
            "trending_score":      round(trending_score, 2),
            "momentum_score":      round(momentum, 1),
            "signal":              signal,
        })

    results.sort(key=lambda x: -x["trending_score"])
    return {
        "market":       market,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "cached":       False,
        "stocks":       results[:15],
    }


# ── Pydantic models ───────────────────────────────────────────────────────────

class YoutubeVideo(BaseModel):
    title: str
    channel: str
    url: str
    published_at: str


class SampleHeadline(BaseModel):
    title: str
    source: str
    url: str


class TrendingStock(BaseModel):
    ticker: str
    company_name: str
    price: float | None = None
    change_1d_pct: float | None = None
    currency: str = "USD"
    platform_count: int = 0
    platforms: list[str] = []
    news_mentions: int = 0
    reddit_mentions: int = 0
    reddit_upvotes: int = 0
    stocktwits_trending: bool = False
    youtube_video_count: int = 0
    youtube_videos: list[YoutubeVideo] = []
    sources: list[str] = []
    sample_headlines: list[SampleHeadline] = []
    trending_score: float = 0.0
    momentum_score: float = 50.0
    signal: str = "Watching 👀"


class TrendingResponse(BaseModel):
    market: str
    generated_at: str
    cached: bool = False
    stocks: list[TrendingStock]


class TrendingConfig(BaseModel):
    youtube_api_key: str


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("", response_model=TrendingResponse)
async def get_trending(
    market: str = Query(default="US", description="US or IN"),
) -> TrendingResponse:
    """
    Return top 15 trending stocks aggregated from RSS, Reddit, StockTwits and
    YouTube. All tickers validated against our live universe — no hardcoded
    symbols. Results are cached for 1 hour.
    """
    market = market.upper()
    if market not in ("US", "IN"):
        raise HTTPException(status_code=400, detail="market must be US or IN")

    rc = _redis_client()
    cache_key = _KEY_RESULTS.format(market=market)

    try:
        raw = rc.get(cache_key)
        if raw:
            d = json.loads(raw)
            d["cached"] = True
            return TrendingResponse(**d)
    except Exception:
        pass

    try:
        data = await asyncio.to_thread(_compute_trending_sync, market)
    except Exception as exc:
        logger.exception("Trending aggregation failed for market=%s", market)
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    try:
        rc.setex(cache_key, _CACHE_TTL_RESULTS, json.dumps(data))
    except Exception:
        pass

    return TrendingResponse(**data)


@router.get("/youtube-status")
async def get_youtube_status() -> dict[str, Any]:
    """
    Report whether a YouTube API key is available to the backend.
    Checks the env var first, then the Redis key stored by POST /config.
    The frontend uses this on mount so it never asks for a key that is
    already configured server-side.
    """
    env_key = get_settings().youtube_api_key
    if env_key:
        return {"configured": True, "source": "env"}

    try:
        redis_key = _redis_client().get(_KEY_YT_API)
        if redis_key:
            return {"configured": True, "source": "session"}
    except Exception:
        pass

    return {"configured": False, "source": None}


@router.post("/config")
async def set_trending_config(config: TrendingConfig) -> dict[str, Any]:
    """Store YouTube API key in Redis (24-hour TTL)."""
    try:
        rc = _redis_client()
        if config.youtube_api_key:
            rc.setex(_KEY_YT_API, _CACHE_TTL_YT_KEY, config.youtube_api_key)
        else:
            rc.delete(_KEY_YT_API)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {"status": "ok", "youtube_configured": bool(config.youtube_api_key)}


@router.delete("/cache")
async def clear_trending_cache(
    market: str | None = Query(default=None),
) -> dict[str, Any]:
    """Invalidate trending result cache for one or both markets."""
    rc = _redis_client()
    markets = [market.upper()] if market and market.upper() in ("US", "IN") else ["US", "IN"]
    deleted = []
    for m in markets:
        if rc.delete(_KEY_RESULTS.format(market=m)):
            deleted.append(m)
    return {"status": "ok", "cleared": deleted}
