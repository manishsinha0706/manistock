"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  api,
  fmtMarketCap,
  fmtNum,
  fmtPct,
  fmtPrice,
  scoreBadgeColor,
  scoreColor,
  riskBadgeColor,
  regimeBgColor,
  regimeDotColor,
  type ScanResult,
  type ScannerResponse,
  type ScannerRequest,
  type TrendingResponse,
  type TrendingStock,
  type PennyStock,
} from "@/lib/api";

// ---------------------------------------------------------------------------
// Hot Now types
// ---------------------------------------------------------------------------

interface HotSectorInfo {
  sector: string;
  count: number;
}

interface HotPickStock {
  ticker: string;
  company_name: string;
  price: number;
  currency: string;
  return_7d: number | null;
  return_1d: number | null;
  return_30d: number | null;
  relative_volume: number | null;
  sector: string;
}

interface SectorPicksResult {
  market: string;
  sector: string;
  generated_at: string;
  cached: boolean;
  stocks: HotPickStock[];
}

const _HOT_API      = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000") + "/api/hot-now";
const _TRENDING_API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000") + "/api/trending";

// ---------------------------------------------------------------------------
// Hot Now Panel helpers
// ---------------------------------------------------------------------------

function ret7dClass(v: number | null): string {
  if (v == null) return "text-slate-400";
  if (v > 5)  return "text-green-700 font-bold";
  if (v > 1)  return "text-green-600";
  if (v >= 0) return "text-slate-500";
  if (v > -1) return "text-red-400";
  return "text-red-600 font-bold";
}

function fmtReturn(v: number | null): string {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function fmtRelVol(v: number | null): string {
  return v == null ? "—" : `${v.toFixed(1)}×`;
}

function relVolClass(v: number | null): string {
  if (v == null) return "text-slate-400";
  if (v >= 2)   return "text-orange-600 font-semibold";
  if (v >= 1.3) return "text-blue-600";
  return "text-slate-500";
}

// ---------------------------------------------------------------------------
// Hot Now Panel
// ---------------------------------------------------------------------------

function HotNowPanel() {
  const [hotMarket, setHotMarket] = useState<"US" | "IN" | null>(null);
  const [availableSectors, setAvailableSectors] = useState<HotSectorInfo[]>([]);
  const [sectorsLoading, setSectorsLoading] = useState(false);
  const [sectorsMsg, setSectorsMsg] = useState<string | null>(null);
  const [expandedSectors, setExpandedSectors] = useState<Set<string>>(new Set());
  const [sectorResults, setSectorResults] = useState<Record<string, HotPickStock[]>>({});
  const [sectorLoading, setSectorLoading] = useState<Record<string, boolean>>({});
  const [runAllLoading, setRunAllLoading] = useState(false);

  async function _loadSectors(market: "US" | "IN") {
    setSectorsLoading(true);
    setSectorsMsg(null);
    try {
      const res = await fetch(`${_HOT_API}/sectors?market=${market}`);
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      if (data.message) {
        setSectorsMsg(data.message);
      } else {
        setAvailableSectors(data.sectors ?? []);
      }
    } catch (e: unknown) {
      setSectorsMsg(e instanceof Error ? e.message : "Failed to load sectors.");
    } finally {
      setSectorsLoading(false);
    }
  }

  async function selectMarket(market: "US" | "IN") {
    if (market === hotMarket) return;
    setHotMarket(market);
    setAvailableSectors([]);
    setSectorResults({});
    setSectorLoading({});
    setExpandedSectors(new Set());
    await _loadSectors(market);
  }

  async function refreshSectors() {
    if (!hotMarket) return;
    setAvailableSectors([]);
    setSectorResults({});
    setSectorLoading({});
    setExpandedSectors(new Set());
    // Clear stale cache first so the backend recomputes from current Redis data
    try {
      await fetch(`${_HOT_API}/cache?market=${hotMarket}`, { method: "DELETE" });
    } catch { /* ignore */ }
    await _loadSectors(hotMarket);
  }

  async function _fetchPicks(sector: string, market: "US" | "IN") {
    setSectorLoading(prev => ({ ...prev, [sector]: true }));
    try {
      const url = `${_HOT_API}/picks?market=${market}&sector=${encodeURIComponent(sector)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error();
      const data: SectorPicksResult = await res.json();
      setSectorResults(prev => ({ ...prev, [sector]: data.stocks }));
    } catch {
      setSectorResults(prev => ({ ...prev, [sector]: [] }));
    } finally {
      setSectorLoading(prev => ({ ...prev, [sector]: false }));
    }
  }

  async function toggleSector(sector: string) {
    if (sectorLoading[sector]) return;
    if (expandedSectors.has(sector)) {
      setExpandedSectors(prev => { const s = new Set(prev); s.delete(sector); return s; });
      return;
    }
    setExpandedSectors(prev => new Set([...prev, sector]));
    if (sectorResults[sector] !== undefined) return;
    if (!hotMarket) return;
    await _fetchPicks(sector, hotMarket);
  }

  async function runAllSectors() {
    if (!hotMarket || availableSectors.length === 0) return;
    setRunAllLoading(true);
    setExpandedSectors(new Set(availableSectors.map(s => s.sector)));
    const market = hotMarket;
    await Promise.allSettled(
      availableSectors
        .filter(s => sectorResults[s.sector] === undefined)
        .map(s => _fetchPicks(s.sector, market))
    );
    setRunAllLoading(false);
  }

  const Spinner = ({ cls = "h-4 w-4" }: { cls?: string }) => (
    <svg className={`animate-spin ${cls}`} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
    </svg>
  );

  return (
    <div className="space-y-6">

      {/* Market selection */}
      <div>
        <h2 className="mb-1 text-xl font-bold text-slate-800">Hot Now 🔥</h2>
        <p className="mb-4 text-sm text-slate-500">
          Short-term momentum ranked by 7-day return, grouped by sector.
          Stocks come from your scanned universe — run the scanner first.
        </p>
        <div className="flex gap-3 flex-wrap items-center">
          {(["US", "IN"] as const).map(m => (
            <button
              key={m}
              onClick={() => selectMarket(m)}
              disabled={sectorsLoading && hotMarket === m}
              className={`flex items-center gap-2 rounded-xl border-2 px-6 py-3 text-sm font-semibold transition-all ${
                hotMarket === m
                  ? "border-brand-600 bg-brand-50 text-brand-700 shadow-sm"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <span className="text-lg">{m === "US" ? "🇺🇸" : "🇮🇳"}</span>
              {m === "US" ? "US Market" : "India Market"}
            </button>
          ))}
          {hotMarket && (
            <button
              onClick={refreshSectors}
              disabled={sectorsLoading}
              title="Clear sector cache and reload"
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 transition-all font-medium"
            >
              {sectorsLoading ? <Spinner cls="h-4 w-4" /> : "↻"} Refresh sectors
            </button>
          )}
        </div>
      </div>

      {/* No market selected yet */}
      {!hotMarket && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-14 text-center text-sm text-slate-400">
          Select a market above to see available sectors
        </div>
      )}

      {/* Sectors loading */}
      {sectorsLoading && (
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Spinner cls="h-4 w-4 text-brand-500" />
          Loading sectors…
        </div>
      )}

      {/* Message (scanner not run / error) */}
      {sectorsMsg && !sectorsLoading && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 space-y-1">
          <p>{sectorsMsg}</p>
          <Link href="/" className="inline-block font-semibold underline">
            Go to Scanner →
          </Link>
        </div>
      )}

      {/* Sector pills + Run All */}
      {availableSectors.length > 0 && !sectorsLoading && (
        <div className="flex flex-wrap items-center gap-2">
          {availableSectors.map(s => {
            const isExp = expandedSectors.has(s.sector);
            const isLd  = !!sectorLoading[s.sector];
            return (
              <button
                key={s.sector}
                onClick={() => toggleSector(s.sector)}
                disabled={isLd}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-all ${
                  isExp
                    ? "bg-brand-700 text-white shadow-sm"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {isLd && <Spinner cls="h-3 w-3" />}
                {s.sector}
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                  isExp ? "bg-white/20 text-white" : "bg-slate-200 text-slate-500"
                }`}>
                  {s.count}
                </span>
              </button>
            );
          })}
          <button
            onClick={runAllSectors}
            disabled={runAllLoading}
            className="flex items-center gap-1.5 rounded-full bg-orange-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60 transition-colors"
          >
            {runAllLoading && <Spinner cls="h-3 w-3" />}
            🔥 Run All Sectors
          </button>
        </div>
      )}

      {/* Sector result cards */}
      {[...expandedSectors].map(sector => {
        const stocks = sectorResults[sector];
        const isLd   = !!sectorLoading[sector];
        return (
          <div key={sector} className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            {/* Card header */}
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-800">{sector}</span>
                {!isLd && stocks && (
                  <span className="text-xs text-slate-400">
                    {stocks.length} stock{stocks.length !== 1 ? "s" : ""}
                    {hotMarket === "IN" && " · ₹ prices"}
                  </span>
                )}
              </div>
              <button
                onClick={() => setExpandedSectors(prev => { const s = new Set(prev); s.delete(sector); return s; })}
                className="rounded p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                title="Close"
              >
                ×
              </button>
            </div>

            {/* Loading */}
            {isLd && (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400">
                <Spinner cls="h-5 w-5 text-brand-400" />
                Fetching price data…
              </div>
            )}

            {/* Empty */}
            {!isLd && stocks && stocks.length === 0 && (
              <div className="py-10 text-center text-sm text-slate-400">
                No stocks found with sufficient price history in this sector.
              </div>
            )}

            {/* Results table */}
            {!isLd && stocks && stocks.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/50">
                      <th className="px-3 py-2 text-left text-slate-400 font-semibold">#</th>
                      <th className="px-3 py-2 text-left text-slate-600 font-semibold">Ticker</th>
                      <th className="px-3 py-2 text-left text-slate-400 font-semibold">Company</th>
                      <th className="px-3 py-2 text-right text-slate-400 font-semibold">Price</th>
                      <th className="px-3 py-2 text-right text-slate-800 font-semibold">7-Day ▾</th>
                      <th className="px-3 py-2 text-right text-slate-400 font-semibold">1-Day</th>
                      <th className="px-3 py-2 text-right text-slate-400 font-semibold">30-Day</th>
                      <th className="px-3 py-2 text-right text-slate-400 font-semibold">Rel.Vol</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {stocks.map((stock, rank) => (
                      <tr key={stock.ticker} className="hover:bg-slate-50 transition-colors">
                        <td className="px-3 py-2 text-slate-300 tabular-nums">{rank + 1}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1">
                            {rank === 0 && <span>🔥</span>}
                            <Link
                              href={`/stocks/${stock.ticker}`}
                              className="font-bold text-brand-600 hover:underline"
                            >
                              {stock.ticker.replace(".NS", "").replace(".BO", "")}
                            </Link>
                          </div>
                        </td>
                        <td className="max-w-[160px] truncate px-3 py-2 text-slate-500">
                          {stock.company_name}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-600">
                          {fmtPrice(stock.price, stock.currency)}
                        </td>
                        <td className={`px-3 py-2 text-right font-mono ${ret7dClass(stock.return_7d)}`}>
                          {fmtReturn(stock.return_7d)}
                        </td>
                        <td className={`px-3 py-2 text-right font-mono ${ret7dClass(stock.return_1d)}`}>
                          {fmtReturn(stock.return_1d)}
                        </td>
                        <td className={`px-3 py-2 text-right font-mono ${ret7dClass(stock.return_30d)}`}>
                          {fmtReturn(stock.return_30d)}
                        </td>
                        <td className={`px-3 py-2 text-right font-mono ${relVolClass(stock.relative_volume)}`}>
                          {fmtRelVol(stock.relative_volume)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      <p className="text-center text-xs text-slate-400">
        Data from Yahoo Finance. Returns based on closing prices. Picks cached 30 min · Sector list cached 1 h.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filter types and defaults
// ---------------------------------------------------------------------------

interface Filters {
  universe: string;
  min_price: number;
  max_price: number | null;
  min_market_cap: number;
  min_avg_daily_dollar_volume: number;
  min_score: number;
  limit: number;
}

const US_DEFAULTS: Filters = {
  universe: "SP500",
  min_price: 3,
  max_price: null,
  min_market_cap: 500_000_000,
  min_avg_daily_dollar_volume: 5_000_000,
  min_score: 0,
  limit: 25,
};

const INDIA_DEFAULTS: Filters = {
  universe: "NIFTY50",
  min_price: 50,
  max_price: null,
  min_market_cap: 40_000_000_000,   // ₹4000 Cr
  min_avg_daily_dollar_volume: 1_000_000_000, // ₹100 Cr/day
  min_score: 0,
  limit: 25,
};

type SortKey = keyof ScanResult;

// ---------------------------------------------------------------------------
// Penny Stocks Panel
// ---------------------------------------------------------------------------

function relVolColor(rv: number | null): string {
  if (rv == null) return "text-slate-400";
  if (rv >= 3)   return "text-green-600 font-bold";
  if (rv >= 2)   return "text-green-500 font-semibold";
  if (rv >= 1.5) return "text-yellow-600";
  return "text-slate-400";
}

function relVolLabel(rv: number | null): string {
  if (rv == null) return "—";
  const fmt = `${rv.toFixed(1)}×`;
  return rv >= 3 ? `🔥 ${fmt}` : fmt;
}

function ret1dColor(v: number | null): string {
  if (v == null) return "text-slate-400";
  return v > 0 ? "text-green-600" : v < 0 ? "text-red-500" : "text-slate-400";
}

// ---------------------------------------------------------------------------
// Trending Panel
// ---------------------------------------------------------------------------

const _SIGNAL_BADGE: Record<string, string> = {
  "Strong Signal 🎯":      "bg-green-100 text-green-800 border border-green-200",
  "Hype Watch ⚠️":        "bg-amber-100 text-amber-800 border border-amber-200",
  "Hidden Gem 💎":        "bg-violet-100 text-violet-800 border border-violet-200",
  "Gaining Attention 📈": "bg-blue-100 text-blue-700 border border-blue-200",
  "On Radar 👀":          "bg-sky-100 text-sky-700 border border-sky-200",
  "Early Signal 🔍":      "bg-indigo-100 text-indigo-700 border border-indigo-200",
  "YouTube Trending 📺":  "bg-red-100 text-red-700 border border-red-200",
  "Viral on YouTube 🔥":  "bg-red-600 text-white border border-red-600",
  "Watching 👀":          "bg-slate-100 text-slate-600 border border-slate-200",
};

function _sourcePill(src: string): string {
  if (src.startsWith("Reddit")) return "bg-orange-100 text-orange-700";
  if (src === "StockTwits")     return "bg-teal-100 text-teal-700";
  if (src.startsWith("YouTube")) return "bg-red-100 text-red-700";
  // News sources → blue family
  return "bg-blue-100 text-blue-700";
}

function _ago(iso: string): string {
  const diff = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (diff < 1)  return "just now";
  if (diff < 60) return `${diff}m ago`;
  const h = Math.floor(diff / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function TrendingStockCard({ stock, rank, currency }: {
  stock: TrendingStock;
  rank: number;
  currency: "USD" | "INR";
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);

  const badge = _SIGNAL_BADGE[stock.signal] ?? _SIGNAL_BADGE["Watching 👀"];

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* Card header */}
      <div className="flex items-start gap-4 p-5">
        {/* Rank */}
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-500 mt-0.5">
          {rank}
        </span>

        {/* Main info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => router.push(`/stocks/${stock.ticker}`)}
              className="font-mono text-base font-bold text-brand-600 hover:underline"
            >
              {stock.ticker}
            </button>
            <span className="text-sm text-slate-500 truncate">{stock.company_name}</span>
            <span className={`ml-auto shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${badge}`}>
              {stock.signal}
            </span>
          </div>

          {/* Price row */}
          <div className="mt-1 flex items-center gap-3 text-sm">
            {stock.price != null && (
              <span className="font-mono font-medium text-slate-800">
                {fmtPrice(stock.price, currency)}
              </span>
            )}
            {stock.change_1d_pct != null && (
              <span className={`text-xs font-medium ${ret1dColor(stock.change_1d_pct)}`}>
                {stock.change_1d_pct >= 0 ? "+" : ""}{stock.change_1d_pct.toFixed(1)}% today
              </span>
            )}
          </div>

          {/* Platform reach row */}
          <div className="mt-2 flex flex-col gap-1.5 text-xs">
            {stock.platform_count === 0 ? (
              <span className="text-slate-400 text-xs">Not yet trending in media</span>
            ) : (
              <>
                <span className="font-semibold text-slate-700">
                  Trending on {stock.platform_count} platform{stock.platform_count !== 1 ? "s" : ""}
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {stock.platforms.includes("News") && (
                    <span className="rounded-full px-2 py-0.5 bg-blue-100 text-blue-700 font-medium">📰 News</span>
                  )}
                  {stock.platforms.includes("Reddit") && (
                    <span className="rounded-full px-2 py-0.5 bg-orange-100 text-orange-700 font-medium">💬 Reddit</span>
                  )}
                  {stock.platforms.includes("StockTwits") && (
                    <span className="rounded-full px-2 py-0.5 bg-teal-100 text-teal-700 font-medium">📊 StockTwits</span>
                  )}
                  {stock.platforms.includes("YouTube") && (
                    <span className="rounded-full px-2 py-0.5 bg-red-100 text-red-700 font-medium">📺 YouTube</span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-slate-500 flex-wrap">
                  {stock.news_mentions > 0 && (
                    <span>{stock.news_mentions} news article{stock.news_mentions !== 1 ? "s" : ""} this week</span>
                  )}
                  {stock.reddit_mentions > 0 && (
                    <span>
                      {stock.reddit_mentions} Reddit post{stock.reddit_mentions !== 1 ? "s" : ""}
                      {stock.reddit_upvotes > 0 && ` · ${stock.reddit_upvotes.toLocaleString()} upvotes`}
                    </span>
                  )}
                  {stock.youtube_video_count > 0 && (
                    <span>{stock.youtube_video_count} video{stock.youtube_video_count !== 1 ? "s" : ""} this week</span>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Source pills */}
          {stock.sources.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {stock.sources.map(s => (
                <span key={s} className={`rounded-full px-2 py-0.5 text-xs font-medium ${_sourcePill(s)}`}>
                  {s.startsWith("Reddit r/") ? s.replace("Reddit r/", "r/") : s}
                </span>
              ))}
            </div>
          )}

          {/* Momentum score */}
          <div className="mt-2 flex items-center gap-2 text-xs">
            <span className="text-slate-400">Momentum Score</span>
            <span className={`font-bold ${scoreColor(stock.momentum_score)}`}>
              {stock.momentum_score.toFixed(0)}
            </span>
            {stock.stocktwits_trending && (
              <span className="text-teal-600 font-medium">· 📊 StockTwits trending</span>
            )}
          </div>
        </div>
      </div>

      {/* Sample headline */}
      {stock.sample_headlines.length > 0 && (
        <div className="border-t border-slate-100 bg-slate-50 px-5 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
            Latest news
          </p>
          <p className="text-xs text-slate-700 leading-relaxed">
            &ldquo;{stock.sample_headlines[0].title}&rdquo;
          </p>
          <p className="mt-0.5 text-xs text-slate-400">{stock.sample_headlines[0].source}</p>
        </div>
      )}

      {/* YouTube section */}
      {stock.youtube_video_count > 0 && (
        <div className="border-t border-slate-100 px-5 py-3">
          <p className="text-xs font-semibold text-slate-500 mb-2">
            📺 YouTube ({stock.youtube_video_count} video{stock.youtube_video_count !== 1 ? "s" : ""} this week)
          </p>
          <ul className="space-y-1.5">
            {stock.youtube_videos.map((v, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="text-red-400 mt-0.5 shrink-0">▶</span>
                <div className="min-w-0">
                  {v.url ? (
                    <a
                      href={v.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-brand-600 hover:underline leading-snug block"
                    >
                      {v.title}
                    </a>
                  ) : (
                    <p className="text-xs text-slate-700 leading-snug">{v.title}</p>
                  )}
                  <p className="text-xs text-slate-400">{v.channel} · {v.published_at}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Expand/collapse more headlines */}
      {stock.sample_headlines.length > 1 && (
        <div className="border-t border-slate-100 px-5 py-2">
          <button
            onClick={() => setExpanded(e => !e)}
            className="text-xs text-brand-600 hover:underline"
          >
            {expanded ? "▲ Hide headlines" : `▼ ${stock.sample_headlines.length - 1} more headline${stock.sample_headlines.length - 1 > 1 ? "s" : ""}`}
          </button>
          {expanded && (
            <ul className="mt-2 space-y-1.5">
              {stock.sample_headlines.slice(1).map((h, i) => (
                <li key={i} className="flex items-start gap-2 text-xs text-slate-600">
                  <span className="text-slate-300 shrink-0 mt-0.5">▸</span>
                  <div>
                    <p className="leading-snug">{h.title}</p>
                    <p className="text-slate-400">{h.source}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* View stock link */}
      <div className="border-t border-slate-100 px-5 py-2.5">
        <button
          onClick={() => router.push(`/stocks/${stock.ticker}`)}
          className="text-xs font-medium text-brand-600 hover:underline"
        >
          View stock detail →
        </button>
      </div>
    </div>
  );
}

function TrendingPanel() {
  const [trendMarket,   setTrendMarket]   = useState<"US" | "IN">("US");
  const [data,          setData]          = useState<TrendingResponse | null>(null);
  const [loading,       setLoading]       = useState(false);
  const [error,         setError]         = useState<string | null>(null);

  // ytKey === "configured" → backend has a key (env or Redis); don't show input
  // ytKey === ""           → no key anywhere; show input form
  // ytKey === <user value> → user just pasted a key this session
  const [ytKey,         setYtKey]         = useState<string>(() =>
    typeof window !== "undefined" ? sessionStorage.getItem("yt_api_key") ?? "" : ""
  );
  const [ytSource,      setYtSource]      = useState<"env" | "session" | null>(null);
  const [ytKeyInput,    setYtKeyInput]    = useState("");
  const [ytKeyVisible,  setYtKeyVisible]  = useState(false);
  const [ytSaved,       setYtSaved]       = useState(false);
  const [showOverride,  setShowOverride]  = useState(false);

  // On mount: check server-side YouTube status
  useEffect(() => {
    fetch(`${_TRENDING_API}/youtube-status`)
      .then(r => r.json())
      .then((s: { configured: boolean; source: "env" | "session" | null }) => {
        if (s.configured) {
          setYtKey("configured");
          setYtSource(s.source);
        }
        // If not configured on server, fall back to sessionStorage (already set in useState init)
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchTrending(market: "US" | "IN", bust = false) {
    setLoading(true);
    setError(null);
    try {
      if (bust) {
        await fetch(`${_TRENDING_API}/cache?market=${market}`, { method: "DELETE" });
      }
      const res = await fetch(`${_TRENDING_API}?market=${market}`);
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      setData(await res.json());
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  function switchMarket(m: "US" | "IN") {
    setTrendMarket(m);
    setData(null);
    fetchTrending(m);
  }

  async function saveYtKey() {
    const key = ytKeyInput.trim();
    sessionStorage.setItem("yt_api_key", key);
    setYtKey(key);
    setYtSource("session");
    try {
      await api.setTrendingConfig({ youtube_api_key: key });
      setYtSaved(true);
      setShowOverride(false);
      if (data) fetchTrending(trendMarket, true);
    } catch {
      // Key stored locally; backend will pick it up on next fetch
    }
  }

  function removeYtKey() {
    sessionStorage.removeItem("yt_api_key");
    setYtKey("");
    setYtKeyInput("");
    setYtSaved(false);
    setShowOverride(false);
    api.setTrendingConfig({ youtube_api_key: "" }).catch(() => {});
  }

  const ytConnected = ytKey !== "";
  const currency = trendMarket === "IN" ? "INR" : "USD";

  return (
    <div className="space-y-4">
      {/* ── YouTube API key panel ───────────────────────────────────────────── */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className="text-base">📺</span>
          <span className="text-sm font-semibold text-slate-700">YouTube API Key</span>
          <span className="text-xs text-slate-400">(optional)</span>
          {ytConnected && (
            <span className="ml-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
              {ytSource === "env"
                ? "✓ YouTube connected (from server)"
                : "✓ YouTube connected"}
            </span>
          )}
        </div>

        {ytConnected ? (
          <div className="mt-2 space-y-2">
            <div className="flex items-center gap-4 text-xs text-slate-500">
              <span>YouTube video mentions are enabled.</span>
              {ytSource !== "env" && (
                <button onClick={removeYtKey} className="text-red-500 hover:underline">
                  Remove key
                </button>
              )}
              <button
                onClick={() => setShowOverride(v => !v)}
                className="text-brand-600 hover:underline"
              >
                {showOverride ? "Cancel override ▲" : "Override with different key ▼"}
              </button>
            </div>

            {showOverride && (
              <div className="flex items-center gap-2 flex-wrap pt-1">
                <div className="relative">
                  <input
                    type={ytKeyVisible ? "text" : "password"}
                    placeholder="AIza…"
                    value={ytKeyInput}
                    onChange={e => setYtKeyInput(e.target.value)}
                    onKeyDown={e => e.key === "Enter" && ytKeyInput.trim() && saveYtKey()}
                    className="w-72 rounded-md border border-slate-300 px-3 py-1.5 pr-9 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  <button
                    type="button"
                    onClick={() => setYtKeyVisible(v => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600"
                    tabIndex={-1}
                  >
                    {ytKeyVisible ? "hide" : "show"}
                  </button>
                </div>
                <button
                  onClick={saveYtKey}
                  disabled={!ytKeyInput.trim()}
                  className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 hover:bg-brand-700 transition-colors"
                >
                  Save override
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-slate-500">
              Add a key to see how many YouTube videos discuss each trending stock this week.
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <input
                  type={ytKeyVisible ? "text" : "password"}
                  placeholder="AIza…"
                  value={ytKeyInput}
                  onChange={e => setYtKeyInput(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && ytKeyInput.trim() && saveYtKey()}
                  className="w-72 rounded-md border border-slate-300 px-3 py-1.5 pr-9 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
                <button
                  type="button"
                  onClick={() => setYtKeyVisible(v => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600"
                  tabIndex={-1}
                >
                  {ytKeyVisible ? "hide" : "show"}
                </button>
              </div>
              <button
                onClick={saveYtKey}
                disabled={!ytKeyInput.trim()}
                className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 hover:bg-brand-700 transition-colors"
              >
                Save
              </button>
              <a
                href="https://console.cloud.google.com/apis/library/youtube.googleapis.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-brand-600 hover:underline"
              >
                Get free key at console.cloud.google.com →
              </a>
            </div>
            {ytSaved && (
              <p className="text-xs text-green-600">✓ Key saved. Re-run scan to include YouTube data.</p>
            )}
          </div>
        )}
      </div>

      {/* ── Header: market selector + data sources ─────────────────────────── */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-base font-bold text-slate-800">Trending Stocks 📡</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Top stocks trending across financial media — last 7 days
            </p>
            {data && (
              <p className="mt-1 text-xs text-slate-400">
                Last updated: {_ago(data.generated_at)}{data.cached ? " · cached" : ""}
              </p>
            )}
            {/* Data sources legend */}
            <div className="mt-3 space-y-1">
              <p className="text-xs text-slate-400 font-medium">Aggregates mentions from:</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                <span>📰 Financial News (Yahoo, CNBC, Reuters, MarketWatch)</span>
                {trendMarket === "US" && <span>💬 Reddit (r/stocks, r/investing, r/wallstreetbets)</span>}
                {trendMarket === "US" && <span>📊 StockTwits</span>}
                <span className={ytConnected ? "text-red-600" : "text-slate-400"}>
                  📺 YouTube {ytConnected ? "(enabled)" : "(add key above to enable)"}
                </span>
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            {/* Market selector */}
            <div className="flex gap-2">
              {(["US", "IN"] as const).map(m => (
                <button
                  key={m}
                  onClick={() => switchMarket(m)}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium border transition-colors ${
                    trendMarket === m
                      ? "bg-slate-800 text-white border-slate-800"
                      : "bg-white text-slate-600 border-slate-300 hover:border-slate-400"
                  }`}
                >
                  {m === "US" ? "🇺🇸 US Markets" : "🇮🇳 India Markets"}
                </button>
              ))}
            </div>
            {/* Scan button */}
            <button
              onClick={() => fetchTrending(trendMarket, true)}
              disabled={loading}
              className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50 transition-colors"
            >
              {loading ? (
                <>
                  <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/>
                  </svg>
                  Scanning…
                </>
              ) : (
                <>📡 Scan Trending Stocks</>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* ── Error ──────────────────────────────────────────────────────────── */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => fetchTrending(trendMarket)} className="text-xs underline ml-4">
            Retry
          </button>
        </div>
      )}

      {/* ── Loading ────────────────────────────────────────────────────────── */}
      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white py-16 text-center">
          <svg className="mx-auto h-10 w-10 animate-spin text-brand-500" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/>
          </svg>
          <p className="mt-4 text-base font-medium text-slate-600">
            Scanning news, Reddit, StockTwits{ytConnected ? " and YouTube" : ""}…
          </p>
          <p className="mt-1 text-sm text-slate-400">
            Cross-referencing mentions against our universe. This may take 20–40 seconds.
          </p>
        </div>
      )}

      {/* ── Initial empty state (never scanned) ───────────────────────────── */}
      {!loading && !data && !error && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center">
          <p className="text-2xl mb-3">📡</p>
          <p className="text-base font-medium text-slate-600">Select a market and click Scan</p>
          <p className="text-sm text-slate-400 mt-1">
            We&apos;ll scan news, Reddit and StockTwits for the hottest tickers right now.
          </p>
        </div>
      )}

      {/* ── Results: cards ────────────────────────────────────────────────── */}
      {!loading && data && data.stocks.length > 0 && (
        <>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 px-1">
            Top trending stocks across financial media — last 7 days
          </p>
          <div className="space-y-3">
            {data.stocks.map((s, i) => (
              <TrendingStockCard
                key={s.ticker}
                stock={s}
                rank={i + 1}
                currency={currency as "USD" | "INR"}
              />
            ))}
          </div>

          {/* Disclaimer */}
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            Trending data is aggregated from public news RSS feeds, Reddit, StockTwits and YouTube.
            Mention count is not a buy or sell signal. Always do your own research.
          </div>
        </>
      )}

      {/* ── No results ────────────────────────────────────────────────────── */}
      {!loading && data && data.stocks.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-500">
          No trending stocks found for {trendMarket === "US" ? "US markets" : "India markets"} right now.
          Try again in a few minutes.
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Penny Stocks Panel
// ---------------------------------------------------------------------------

function PennyStocksPanel() {
  const router = useRouter();
  const [pennyMarket, setPennyMarket] = useState<"us" | "india">("us");
  const [maxPrice, setMaxPrice] = useState(10);
  const [minRelVol, setMinRelVol] = useState(1.5);
  const [results, setResults] = useState<PennyStock[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<string>("");

  function switchMarket(m: "us" | "india") {
    setPennyMarket(m);
    setMaxPrice(m === "us" ? 10 : 500);
    setResults(null);
    setError(null);
    setSource("");
  }

  async function runScan() {
    setLoading(true);
    setError(null);
    setResults(null);
    setSource("");
    try {
      const data = await api.getPennyStocks(
        pennyMarket === "us" ? "US" : "IN",
        maxPrice,
        minRelVol,
      );
      setResults(data.stocks);
      setSource(data.source);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const currency = pennyMarket === "us" ? "$" : "₹";

  return (
    <div className="space-y-4">
      {/* Risk warning */}
      <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
        <span className="font-bold">⚠ High Risk Warning: </span>
        Small cap and micro cap stocks are highly speculative. Many have limited liquidity.
        This is research only — not financial advice.
      </div>

      {/* Market + filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        {/* Market selector */}
        <div className="flex gap-2">
          {(["us", "india"] as const).map(m => (
            <button
              key={m}
              onClick={() => switchMarket(m)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors border ${
                pennyMarket === m
                  ? "bg-slate-800 text-white border-slate-800"
                  : "bg-white text-slate-600 border-slate-300 hover:border-slate-400"
              }`}
            >
              {m === "us" ? "🇺🇸 US" : "🇮🇳 India"}
            </button>
          ))}
        </div>

        {/* Universe note */}
        <p className="text-xs text-slate-500">
          {pennyMarket === "us"
            ? "Scanning small cap universe (Russell 2000 via yfinance screener) for stocks under $10 with unusual volume"
            : "Scanning NSE stocks (NIFTY50 + NIFTYNEXT50) — yfinance screener first, falls back to batch download if no results"}
        </p>

        {/* Filter row */}
        <div className="flex flex-wrap gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Max Price ({currency}) — stocks below this price only
            </label>
            <input
              type="number"
              min={0.01}
              step={pennyMarket === "us" ? 1 : 10}
              value={maxPrice}
              onChange={e => setMaxPrice(parseFloat(e.target.value) || 0)}
              className="w-28 rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {pennyMarket === "us" ? (
              <p className="mt-1 text-xs text-slate-400">
                Under $5 = micro cap · Under $10 = penny stocks · Under $50 = small cap
              </p>
            ) : (
              <p className="mt-1 text-xs text-slate-400">
                Under ₹50 = micro cap · Under ₹200 = small cap · Under ₹500 = mid-small cap
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Min Relative Volume
            </label>
            <input
              type="number"
              min={0}
              step={0.5}
              value={minRelVol}
              onChange={e => setMinRelVol(Number(e.target.value))}
              className="w-24 rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <button
            onClick={runScan}
            disabled={loading}
            className="rounded-md bg-brand-600 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {loading ? "Scanning…" : "Scan Penny Stocks"}
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white py-16 text-center">
          <svg className="mx-auto h-10 w-10 animate-spin text-brand-500" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
          </svg>
          <p className="mt-4 text-base font-medium text-slate-600">
            Scanning {pennyMarket === "us" ? "small cap universe (Russell 2000)" : "NSE small cap stocks"} for penny stocks…
          </p>
          <p className="mt-1 text-sm text-slate-400">Sorted by highest relative volume spike.</p>
        </div>
      )}

      {/* No results */}
      {!loading && results !== null && results.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-500">
          No penny stocks found matching your filters. Try lowering Min Relative Volume.
        </div>
      )}

      {/* Results table */}
      {!loading && results !== null && results.length > 0 && (
        <div>
          <p className="mb-2 text-sm text-slate-500">
            <span className="font-semibold text-slate-700">{results.length}</span> stocks found · sorted by volume spike
            {source && <span className="ml-2 text-slate-400">· {source}</span>}
          </p>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full border-collapse text-sm">
              <thead className="border-b border-slate-200 bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">#</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Ticker</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Company</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">Price</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">1-Day Ret</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">Rel Vol</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">Market Cap</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Sector</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {results.map((r, i) => (
                  <tr
                    key={r.ticker}
                    onClick={() => router.push(`/stocks/${r.ticker}`)}
                    className="cursor-pointer transition-colors hover:bg-slate-50"
                  >
                    <td className="px-3 py-2.5 text-slate-400">{i + 1}</td>
                    <td className="px-3 py-2.5 font-mono font-bold text-brand-600">{r.ticker}</td>
                    <td className="max-w-[160px] truncate px-3 py-2.5 text-slate-700">{r.company_name}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{fmtPrice(r.price, r.currency)}</td>
                    <td className={`px-3 py-2.5 text-right font-mono text-xs ${ret1dColor(r.return_1d)}`}>
                      {r.return_1d != null ? `${r.return_1d >= 0 ? "+" : ""}${(r.return_1d * 100).toFixed(1)}%` : "—"}
                    </td>
                    <td className={`px-3 py-2.5 text-right font-mono text-xs ${relVolColor(r.relative_volume)}`}>
                      {relVolLabel(r.relative_volume)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-xs text-slate-500">
                      {r.market_cap != null ? fmtMarketCap(r.market_cap, r.currency) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-500">
                      {r.sector ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Initial state */}
      {!loading && results === null && !error && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-400">
          Set filters above and click <strong>Scan Penny Stocks</strong> to find high-volume movers.
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function ScannerPage() {
  const router = useRouter();
  const [marketTab, setMarketTab] = useState<"us" | "india" | "hotnow" | "penny" | "trending">("us");

  // US state
  const [usFilters, setUsFilters] = useState<Filters>(US_DEFAULTS);
  const [usResult, setUsResult] = useState<ScannerResponse | null>(null);
  const [usLoading, setUsLoading] = useState(false);
  const [usError, setUsError] = useState<string | null>(null);

  // India state
  const [indiaFilters, setIndiaFilters] = useState<Filters>(INDIA_DEFAULTS);
  const [indiaResult, setIndiaResult] = useState<ScannerResponse | null>(null);
  const [indiaLoading, setIndiaLoading] = useState(false);
  const [indiaError, setIndiaError] = useState<string | null>(null);

  // Shared sort
  const [sortKey, setSortKey] = useState<SortKey>("final_score");
  const [sortAsc, setSortAsc] = useState(false);

  // Sector filter — populated from ?sector= URL param (set by Market Dashboard "See all →")
  const [sectorFilter, setSectorFilter] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const s = params.get("sector");
    if (s) setSectorFilter(decodeURIComponent(s));
  }, []);

  // Single stock search
  const [stockSearch, setStockSearch] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);

  function handleStockSearch() {
    let ticker = stockSearch.trim().toUpperCase();
    if (!ticker) { setSearchError("Please enter a ticker symbol."); return; }
    if (marketTab === "india") {
      if (!ticker.endsWith(".NS") && !ticker.endsWith(".BO")) {
        ticker = ticker + ".NS";
      }
    }
    setSearchError(null);
    router.push(`/stocks/${ticker}`);
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") handleStockSearch();
  }

  async function handleUsScan() {
    setUsLoading(true);
    setUsError(null);
    try {
      const data = await api.runScanner(usFilters);
      setUsResult(data);
    } catch (err: unknown) {
      setUsError(err instanceof Error ? err.message : String(err));
    } finally {
      setUsLoading(false);
    }
  }

  async function handleIndiaScan() {
    setIndiaLoading(true);
    setIndiaError(null);
    try {
      const data = await api.runScanner(indiaFilters);
      setIndiaResult(data);
    } catch (err: unknown) {
      setIndiaError(err instanceof Error ? err.message : String(err));
    } finally {
      setIndiaLoading(false);
    }
  }

  function handleSort(key: SortKey) {
    if (sortKey === key) { setSortAsc(v => !v); }
    else { setSortKey(key); setSortAsc(false); }
  }

  function sortedRows(result: ScannerResponse | null) {
    if (!result) return [];
    return [...result.results].sort((a, b) => {
      const av = a[sortKey] as number | string | null;
      const bv = b[sortKey] as number | string | null;
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return sortAsc ? cmp : -cmp;
    });
  }

  function Th({ label, field, right }: { label: string; field: SortKey; right?: boolean }) {
    const active = sortKey === field;
    return (
      <th
        onClick={() => handleSort(field)}
        className={`cursor-pointer select-none whitespace-nowrap px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800 ${right ? "text-right" : "text-left"}`}
      >
        {label}{active ? (sortAsc ? " ↑" : " ↓") : ""}
      </th>
    );
  }

  function RegimeBanner({ result }: { result: ScannerResponse }) {
    if (!result.regime) return null;
    const regimeColor =
      result.regime === "Strong Risk-On" || result.regime === "Risk-On" ? "green"
      : result.regime === "Constructive" ? "blue"
      : result.regime === "Mixed" ? "yellow"
      : "red";
    return (
      <div className={`flex flex-wrap items-center gap-3 rounded-lg border px-4 py-2.5 text-sm ${regimeBgColor(regimeColor)}`}>
        <span className={`inline-block h-2 w-2 rounded-full ${regimeDotColor(regimeColor)}`} />
        <span>
          Current regime: <strong>{result.regime}</strong>
          {result.effective_min_score != null && (
            <> · Suggested minimum score: <strong>{result.effective_min_score}</strong></>
          )}
        </span>
        <a href="/market" className="ml-auto text-xs underline opacity-60 hover:opacity-100">
          Market Dashboard →
        </a>
      </div>
    );
  }

  function ResultsTable({ rows }: { rows: ScanResult[] }) {
    return (
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full border-collapse text-sm">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">#</th>
              <Th label="Ticker" field="ticker" />
              <Th label="Company" field="company_name" />
              <Th label="Sector" field="sector" />
              <Th label="Price" field="close" right />
              <Th label="Score" field="final_score" right />
              <Th label="Classification" field="momentum_classification" />
              <Th label="Risk" field="risk_classification" />
              <Th label="1M Return" field="return_1m" right />
              <Th label="3M Return" field="return_3m" right />
              <Th label="6M Return" field="return_6m" right />
              <Th label="RSI" field="rsi_14" right />
              <Th label="Volatility" field="volatility_annualized" right />
              <Th label="Market Cap" field="market_cap" right />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row, i) => (
              <tr key={row.ticker} className="transition-colors hover:bg-slate-50">
                <td className="px-3 py-2.5 text-slate-400">{i + 1}</td>
                <td className="px-3 py-2.5 font-semibold">
                  <Link href={`/stocks/${row.ticker}`} className="text-brand-600 hover:underline">{row.ticker}</Link>
                </td>
                <td className="max-w-[180px] truncate px-3 py-2.5 text-slate-700">{row.company_name}</td>
                <td className="px-3 py-2.5 text-slate-500">{row.sector ?? "—"}</td>
                <td className="px-3 py-2.5 text-right font-mono">
                  {fmtPrice(row.close, row.currency)}
                </td>
                <td className={`px-3 py-2.5 text-right font-bold ${scoreColor(row.final_score)}`}>
                  {row.final_score.toFixed(1)}
                </td>
                <td className="px-3 py-2.5">
                  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${scoreBadgeColor(row.momentum_classification)}`}>
                    {row.momentum_classification}
                  </span>
                </td>
                <td className="px-3 py-2.5">
                  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${riskBadgeColor(row.risk_classification)}`}>
                    {row.risk_classification}
                  </span>
                </td>
                <td className={`px-3 py-2.5 text-right font-mono text-xs ${row.return_1m != null && row.return_1m > 0 ? "text-green-600" : "text-red-500"}`}>
                  {fmtPct(row.return_1m)}
                </td>
                <td className={`px-3 py-2.5 text-right font-mono text-xs ${row.return_3m != null && row.return_3m > 0 ? "text-green-600" : "text-red-500"}`}>
                  {fmtPct(row.return_3m)}
                </td>
                <td className={`px-3 py-2.5 text-right font-mono text-xs ${row.return_6m != null && row.return_6m > 0 ? "text-green-600" : "text-red-500"}`}>
                  {fmtPct(row.return_6m)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">{fmtNum(row.rsi_14)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">
                  {row.volatility_annualized != null ? `${fmtNum(row.volatility_annualized)}%` : "—"}
                </td>
                <td className="px-3 py-2.5 text-right font-mono text-xs text-slate-500">
                  {fmtMarketCap(row.market_cap, row.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const usRows = sortedRows(usResult).filter(r => !sectorFilter || r.sector === sectorFilter);
  const indiaRows = sortedRows(indiaResult).filter(r => !sectorFilter || r.sector === sectorFilter);

  return (
    <div className="space-y-6">
      {/* Page title */}
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Stock Scanner</h1>
        <p className="mt-1 text-sm text-slate-500">
          Momentum scoring for US 🇺🇸 and India 🇮🇳 markets.
        </p>
      </div>

      {/* ── Tab switcher ── */}
      <div className="flex gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 w-fit flex-wrap">
        {(["us", "india", "hotnow", "penny", "trending"] as const).map(t => (
          <button
            key={t}
            onClick={() => setMarketTab(t)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              marketTab === t ? "bg-white text-slate-800 shadow-sm" : "text-slate-500 hover:text-slate-700"
            }`}
          >
            {t === "us" ? "🇺🇸 US Markets"
              : t === "india" ? "🇮🇳 India Markets"
              : t === "hotnow" ? "Hot Now 🔥"
              : t === "penny" ? "Penny Stocks ⚡"
              : "Trending 📡"}
          </button>
        ))}
      </div>

      {/* ── Hot Now ── */}
      {marketTab === "hotnow" && <HotNowPanel />}

      {/* ── Penny Stocks ── */}
      {marketTab === "penny" && <PennyStocksPanel />}

      {/* ── Trending ── */}
      {marketTab === "trending" && <TrendingPanel />}

      {/* ── Single stock search — shown for US and India tabs ── */}
      {(marketTab === "us" || marketTab === "india") && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Jump to a specific stock</p>
          <div className="flex items-center gap-3 flex-wrap">
            <input
              type="text"
              placeholder={marketTab === "india" ? "e.g. RELIANCE, TCS, INFY" : "e.g. AAPL, NVDA, MSFT"}
              value={stockSearch}
              onChange={e => { setStockSearch(e.target.value); setSearchError(null); }}
              onKeyDown={handleSearchKeyDown}
              className="w-64 rounded-md border border-slate-300 px-3 py-2 text-sm uppercase placeholder:normal-case focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            <button
              onClick={handleStockSearch}
              className="rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-500 focus:ring-offset-2"
            >
              View Stock →
            </button>
            {marketTab === "india" && (
              <span className="text-xs text-slate-400">.NS suffix added automatically</span>
            )}
            {searchError && <span className="text-sm text-red-500">{searchError}</span>}
          </div>
        </div>
      )}

      {/* Sector filter badge — shown when navigating from Market Dashboard "See all →" */}
      {sectorFilter && (marketTab === "us" || marketTab === "india") && (
        <div className="flex items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm text-brand-800">
          <span>Filtering by sector: <strong>{sectorFilter}</strong></span>
          <button
            onClick={() => setSectorFilter(null)}
            className="ml-auto rounded px-2 py-0.5 text-xs hover:bg-brand-100 underline"
          >
            Clear filter ×
          </button>
        </div>
      )}

      {/* ── US Markets ── */}
      {marketTab === "us" && (
        <>
          {/* US filter panel */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-7">
              <div>
                <label className="block text-xs font-medium text-slate-600">Universe</label>
                <select
                  value={usFilters.universe}
                  onChange={e => setUsFilters(f => ({ ...f, universe: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="SP500">S&P 500</option>
                  <option value="NDX">Nasdaq-100</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Min Price ($)</label>
                <input type="number" min={0}
                  value={usFilters.min_price}
                  onChange={e => setUsFilters(f => ({ ...f, min_price: Number(e.target.value) }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Max Price ($)</label>
                <input type="number" min={0} placeholder="No limit"
                  value={usFilters.max_price ?? ""}
                  onChange={e => setUsFilters(f => ({ ...f, max_price: e.target.value === "" ? null : Number(e.target.value) }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Min Market Cap ($B)</label>
                <input type="number" min={0} step={0.1}
                  value={usFilters.min_market_cap / 1e9}
                  onChange={e => setUsFilters(f => ({ ...f, min_market_cap: Number(e.target.value) * 1e9 }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Min Avg Daily Vol ($M)</label>
                <input type="number" min={0} step={1}
                  value={usFilters.min_avg_daily_dollar_volume / 1e6}
                  onChange={e => setUsFilters(f => ({ ...f, min_avg_daily_dollar_volume: Number(e.target.value) * 1e6 }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Min Score (0–100)</label>
                <input type="number" min={0} max={100}
                  value={usFilters.min_score}
                  onChange={e => setUsFilters(f => ({ ...f, min_score: Number(e.target.value) }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div className="flex items-end">
                <button
                  onClick={handleUsScan}
                  disabled={usLoading}
                  className="w-full rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
                >
                  {usLoading ? "Scanning…" : "Run Scan"}
                </button>
              </div>
            </div>
          </div>

          {usError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{usError}</div>
          )}

          {usResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
                <span>Scanned <strong>{usResult.total_scanned}</strong> stocks</span>
                <span>·</span>
                <span><strong>{usResult.total_passed}</strong> passed filters</span>
                <span>·</span>
                <span>As of {usResult.as_of_date}</span>
              </div>
              <RegimeBanner result={usResult} />
            </div>
          )}

          {usRows.length > 0 && <ResultsTable rows={usRows} />}

          {usLoading && (
            <div className="rounded-xl border border-slate-200 bg-white py-16 text-center">
              <svg className="mx-auto h-10 w-10 animate-spin text-brand-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
              <p className="mt-4 text-base font-medium text-slate-600">Scanning {usFilters.universe} universe…</p>
              <p className="mt-2 text-sm text-slate-400">Fetching price data from Yahoo Finance. This takes 15–30 seconds on first load.</p>
              <p className="mt-1 text-sm text-slate-400">Results are cached for 1 hour after the first scan.</p>
            </div>
          )}

          {!usLoading && usResult && usRows.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white py-16 text-center text-slate-500">
              No stocks matched your filters. Try relaxing the criteria.
            </div>
          )}

          {!usLoading && !usResult && !usError && (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-400">
              Configure filters above and click <strong>Run Scan</strong> to see results.
            </div>
          )}
        </>
      )}

      {/* ── India Markets ── */}
      {marketTab === "india" && (
        <>
          {/* Info banner */}
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-800">
            Indian market data via Yahoo Finance NSE. Prices in Indian Rupees (₹).
            Market cap in Crores (1 Crore = ₹10 million).
          </div>

          {/* India filter panel */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-7">
              <div>
                <label className="block text-xs font-medium text-slate-600">Universe</label>
                <select
                  value={indiaFilters.universe}
                  onChange={e => setIndiaFilters(f => ({ ...f, universe: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="NIFTY50">NIFTY 50 🇮🇳</option>
                  <option value="NIFTYNEXT50">NIFTY Next 50 🇮🇳</option>
                  <option value="SENSEX30">SENSEX 30 🇮🇳</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Min Price (₹)</label>
                <input type="number" min={0}
                  value={indiaFilters.min_price}
                  onChange={e => setIndiaFilters(f => ({ ...f, min_price: Number(e.target.value) }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Max Price (₹)</label>
                <input type="number" min={0} placeholder="No limit"
                  value={indiaFilters.max_price ?? ""}
                  onChange={e => setIndiaFilters(f => ({ ...f, max_price: e.target.value === "" ? null : Number(e.target.value) }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Min Market Cap (₹ Cr)</label>
                <input type="number" min={0} step={100}
                  value={indiaFilters.min_market_cap / 1e7}
                  onChange={e => setIndiaFilters(f => ({ ...f, min_market_cap: Number(e.target.value) * 1e7 }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Min Avg Daily Vol (₹ Cr)</label>
                <input type="number" min={0} step={10}
                  value={indiaFilters.min_avg_daily_dollar_volume / 1e7}
                  onChange={e => setIndiaFilters(f => ({ ...f, min_avg_daily_dollar_volume: Number(e.target.value) * 1e7 }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Min Score (0–100)</label>
                <input type="number" min={0} max={100}
                  value={indiaFilters.min_score}
                  onChange={e => setIndiaFilters(f => ({ ...f, min_score: Number(e.target.value) }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div className="flex items-end">
                <button
                  onClick={handleIndiaScan}
                  disabled={indiaLoading}
                  className="w-full rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
                >
                  {indiaLoading ? "Scanning…" : "Run Scan"}
                </button>
              </div>
            </div>
          </div>

          {indiaError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{indiaError}</div>
          )}

          {indiaResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
                <span>Scanned <strong>{indiaResult.total_scanned}</strong> stocks</span>
                <span>·</span>
                <span><strong>{indiaResult.total_passed}</strong> passed filters</span>
                <span>·</span>
                <span>As of {indiaResult.as_of_date}</span>
              </div>
            </div>
          )}

          {indiaRows.length > 0 && <ResultsTable rows={indiaRows} />}

          {indiaLoading && (
            <div className="rounded-xl border border-slate-200 bg-white py-16 text-center">
              <svg className="mx-auto h-10 w-10 animate-spin text-brand-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
              <p className="mt-4 text-base font-medium text-slate-600">Scanning {indiaFilters.universe} universe…</p>
              <p className="mt-2 text-sm text-slate-400">Fetching price data from Yahoo Finance NSE. This takes 20–40 seconds on first load.</p>
              <p className="mt-1 text-sm text-slate-400">Results are cached for 1 hour after the first scan.</p>
            </div>
          )}

          {!indiaLoading && indiaResult && indiaRows.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white py-16 text-center text-slate-500">
              No stocks matched your filters. Try relaxing the criteria.
            </div>
          )}

          {!indiaLoading && !indiaResult && !indiaError && (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-400">
              Configure filters above and click <strong>Run Scan</strong> to see results.
            </div>
          )}
        </>
      )}
    </div>
  );
}
