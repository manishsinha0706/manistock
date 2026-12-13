"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import {
  api,
  fmtNum,
  fmtPct,
  regimeBgColor,
  regimeDotColor,
  scoreColor,
  type RegimeResponse,
  type SectorsResponse,
} from "@/lib/api";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function regimeColorKey(regime: string): string {
  if (regime === "Strong Risk-On" || regime === "Risk-On") return "green";
  if (regime === "Constructive") return "blue";
  if (regime === "Mixed") return "yellow";
  return "red";
}

function pctColor(v: number | null): string {
  if (v == null) return "text-slate-400";
  if (v > 0) return "text-green-600";
  if (v < 0) return "text-red-500";
  return "text-slate-500";
}

function breadthBar(pct: number | null) {
  if (pct == null) return null;
  const color =
    pct >= 70
      ? "bg-green-500"
      : pct >= 50
        ? "bg-blue-500"
        : pct >= 35
          ? "bg-yellow-400"
          : "bg-red-500";
  return (
    <div className="mt-1 h-2 w-full rounded-full bg-slate-100">
      <div className={`h-2 rounded-full ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function MarketPage() {
  const [regime, setRegime] = useState<RegimeResponse | null>(null);
  const [sectors, setSectors] = useState<SectorsResponse | null>(null);
  const [loadingRegime, setLoadingRegime] = useState(true);
  const [loadingSectors, setLoadingSectors] = useState(true);
  const [regimeError, setRegimeError] = useState<string | null>(null);
  const [sectorsError, setSectorsError] = useState<string | null>(null);
  const [expandedSector, setExpandedSector] = useState<string | null>(null);

  useEffect(() => {
    api
      .getRegime()
      .then(setRegime)
      .catch((e: unknown) =>
        setRegimeError(e instanceof Error ? e.message : String(e))
      )
      .finally(() => setLoadingRegime(false));

    api
      .getSectors()
      .then(setSectors)
      .catch((e: unknown) =>
        setSectorsError(e instanceof Error ? e.message : String(e))
      )
      .finally(() => setLoadingSectors(false));
  }, []);

  function toggleSector(sector: string) {
    setExpandedSector(prev => (prev === sector ? null : sector));
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Market Dashboard</h1>
        <p className="mt-1 text-sm text-slate-500">
          Real-time market regime classification, index trends, and sector
          momentum rankings.
        </p>
      </div>

      {/* ── Regime card ──────────────────────────────────────────────────── */}
      <section>
        <h2 className="mb-3 text-base font-semibold text-slate-700">
          Market Regime
        </h2>

        {loadingRegime && (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-400">
            Computing regime — fetching price history for all SP500 stocks…
            <br />
            <span className="text-xs">(first call may take 30-90 s)</span>
          </div>
        )}

        {regimeError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {regimeError}
          </div>
        )}

        {regime && (
          <div
            className={`rounded-xl border p-6 ${regimeBgColor(regimeColorKey(regime.regime))}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`h-3 w-3 rounded-full ${regimeDotColor(regimeColorKey(regime.regime))}`}
                  />
                  <span className="text-2xl font-bold">{regime.regime}</span>
                </div>
                <p className="mt-2 max-w-lg text-sm opacity-80">
                  {regime.description}
                </p>
              </div>

              <div className="text-right">
                <div className="text-xs uppercase tracking-wide opacity-60">
                  Suggested min score
                </div>
                <div className="text-3xl font-bold">
                  {regime.effective_min_score}
                </div>
                <div className="mt-1 text-xs opacity-60">
                  {regime.cached ? "Cached" : "Fresh"} ·{" "}
                  {new Date(regime.computed_at).toLocaleTimeString()}
                </div>
              </div>
            </div>

            {/* Market breadth */}
            {regime.pct_stocks_above_200d_ma != null && (
              <div className="mt-5 border-t border-current border-opacity-10 pt-5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">
                    Percentage of S&amp;P 500 Stocks Above 200-Day Moving Average
                  </span>
                  <span className="font-bold">
                    {regime.pct_stocks_above_200d_ma.toFixed(1)}%
                  </span>
                </div>
                {breadthBar(regime.pct_stocks_above_200d_ma)}
                <div className="mt-1 flex justify-between text-xs opacity-50">
                  <span>0%</span>
                  <span className="text-red-600">20%</span>
                  <span className="text-yellow-600">35%</span>
                  <span className="text-blue-600">50%</span>
                  <span className="text-green-600">70%</span>
                  <span>100%</span>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ── Index trends ──────────────────────────────────────────────────── */}
      {regime && regime.indices.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-semibold text-slate-700">
            Index Trends
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            {regime.indices.map((idx) => (
              <div
                key={idx.ticker}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                {/* FIX 3: ETF ticker as clickable link */}
                <div className="flex items-center justify-between">
                  <span className="text-lg font-bold text-slate-800">
                    {idx.ticker === "SPY" ? (
                      <>S&P 500 ETF (<Link href="/stocks/SPY" className="text-brand-600 hover:underline">SPY</Link>)</>
                    ) : idx.ticker === "QQQ" ? (
                      <>Nasdaq-100 ETF (<Link href="/stocks/QQQ" className="text-brand-600 hover:underline">QQQ</Link>)</>
                    ) : idx.ticker === "IWM" ? (
                      <>Russell 2000 ETF (<Link href="/stocks/IWM" className="text-brand-600 hover:underline">IWM</Link>)</>
                    ) : (
                      <Link href={`/stocks/${idx.ticker}`} className="text-brand-600 hover:underline">
                        {idx.ticker}
                      </Link>
                    )}
                  </span>
                  <span className="font-mono text-lg font-semibold text-slate-700">
                    {idx.close > 0 ? `$${fmtNum(idx.close, 2)}` : "—"}
                  </span>
                </div>

                <div className="mt-4 space-y-2">
                  {[
                    {
                      label: "50-Day Moving Average",
                      ma: idx.ma_50,
                      above: idx.above_ma_50,
                      pct: idx.pct_from_ma_50,
                    },
                    {
                      label: "200-Day Moving Average",
                      ma: idx.ma_200,
                      above: idx.above_ma_200,
                      pct: idx.pct_from_ma_200,
                    },
                  ].map(({ label, ma, above, pct }) => (
                    <div
                      key={label}
                      className="flex items-center justify-between text-sm"
                    >
                      <span className="text-slate-500">{label}</span>
                      <div className="flex items-center gap-2">
                        {ma != null && (
                          <span className="font-mono text-slate-600">
                            ${fmtNum(ma, 2)}
                          </span>
                        )}
                        {pct != null && (
                          <span
                            className={`font-mono text-xs font-semibold ${pctColor(pct)}`}
                          >
                            {pct > 0 ? "+" : ""}
                            {pct.toFixed(1)}%
                          </span>
                        )}
                        {above != null && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                              above
                                ? "bg-green-100 text-green-700"
                                : "bg-red-100 text-red-700"
                            }`}
                          >
                            {above ? "▲ Above" : "▼ Below"}
                          </span>
                        )}
                        {above == null && (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Sector rankings ──────────────────────────────────────────────── */}
      <section>
        <h2 className="mb-3 text-base font-semibold text-slate-700">
          Sector Rankings
        </h2>

        {loadingSectors && (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-400">
            Scoring all sectors…
            <br />
            <span className="text-xs">(first call may take 30-90 s)</span>
          </div>
        )}

        {sectorsError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {sectorsError}
          </div>
        )}

        {sectors && (
          <div className="space-y-6">
            {/* Top / Bottom highlight cards */}
            <div className="grid gap-4 sm:grid-cols-2">
              {/* FIX 1 + FIX 4: Top 3 cards */}
              <div className="rounded-xl border border-green-200 bg-green-50 p-5">
                <h3 className="mb-3 text-sm font-semibold text-green-800">
                  Top 3 Sectors
                </h3>
                <div className="space-y-2">
                  {sectors.top_3.map((s, i) => (
                    <div key={s.sector} className="flex items-center gap-3">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-green-200 text-xs font-bold text-green-800">
                        {i + 1}
                      </span>
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-green-900">
                            {s.sector}
                          </span>
                          <span
                            className={`font-mono text-sm font-bold ${scoreColor(s.avg_score)}`}
                          >
                            {s.avg_score.toFixed(1)}
                          </span>
                        </div>
                        <div className="text-xs text-green-700 opacity-70">
                          {s.stock_count} stocks in this sector ·{" "}
                          Top performer:{" "}
                          <Link
                            href={`/stocks/${s.top_ticker}`}
                            className="font-semibold hover:underline"
                          >
                            {s.top_ticker}
                          </Link>{" "}
                          ({s.top_score.toFixed(1)})
                          {" · "}
                          <Link
                            href={`/?sector=${encodeURIComponent(s.sector)}`}
                            className="hover:underline"
                          >
                            See all →
                          </Link>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* FIX 1 + FIX 4: Bottom 3 cards */}
              <div className="rounded-xl border border-red-200 bg-red-50 p-5">
                <h3 className="mb-3 text-sm font-semibold text-red-800">
                  Bottom 3 Sectors
                </h3>
                <div className="space-y-2">
                  {sectors.bottom_3.map((s, i) => (
                    <div key={s.sector} className="flex items-center gap-3">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-red-200 text-xs font-bold text-red-800">
                        {sectors.all_sectors.length - 2 + i}
                      </span>
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-red-900">
                            {s.sector}
                          </span>
                          <span className="font-mono text-sm font-bold text-red-600">
                            {s.avg_score.toFixed(1)}
                          </span>
                        </div>
                        <div className="text-xs text-red-700 opacity-70">
                          {s.stock_count} stocks in this sector ·{" "}
                          Top performer:{" "}
                          <Link
                            href={`/stocks/${s.top_ticker}`}
                            className="font-semibold hover:underline"
                          >
                            {s.top_ticker}
                          </Link>{" "}
                          ({s.top_score.toFixed(1)})
                          {" · "}
                          <Link
                            href={`/?sector=${encodeURIComponent(s.sector)}`}
                            className="hover:underline"
                          >
                            See all →
                          </Link>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Full rankings table — FIX 1 + FIX 2 */}
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="w-full border-collapse text-sm">
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Rank
                    </th>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Sector
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Avg Score
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Stocks
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Leader
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Leader Score
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sectors.all_sectors.map((s, i) => (
                    <Fragment key={s.sector}>
                      <tr className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 text-slate-400">{i + 1}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-800">
                          {s.sector}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-bold ${scoreColor(s.avg_score)}`}
                        >
                          {s.avg_score.toFixed(1)}
                        </td>
                        {/* FIX 2: clickable stock count */}
                        <td className="px-4 py-2.5 text-right">
                          <button
                            onClick={() => toggleSector(s.sector)}
                            className="text-brand-600 hover:underline text-sm font-medium"
                            title={expandedSector === s.sector ? "Collapse" : "Show all stocks in this sector"}
                          >
                            {s.stock_count} {expandedSector === s.sector ? "▲" : "▼"}
                          </button>
                        </td>
                        {/* FIX 1: leader ticker as link */}
                        <td className="px-4 py-2.5 text-right">
                          <Link
                            href={`/stocks/${s.top_ticker}`}
                            className="font-semibold text-brand-600 hover:underline"
                          >
                            {s.top_ticker}
                          </Link>
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono text-sm ${scoreColor(s.top_score)}`}
                        >
                          {s.top_score.toFixed(1)}
                        </td>
                      </tr>
                      {/* FIX 2: expanded sector stocks row */}
                      {expandedSector === s.sector && (
                        <tr>
                          <td colSpan={6} className="bg-slate-50 px-6 py-3">
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                              All stocks in {s.sector}
                            </p>
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b border-slate-200 text-slate-400">
                                  <th className="pb-1 text-left">Ticker</th>
                                  <th className="pb-1 text-right">Score</th>
                                  <th className="pb-1 text-right">Price</th>
                                  <th className="pb-1 text-right">1-Day Return</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {(s.stocks ?? []).map(stock => (
                                  <tr key={stock.ticker} className="hover:bg-white">
                                    <td className="py-1.5">
                                      <Link
                                        href={`/stocks/${stock.ticker}`}
                                        className="font-semibold text-brand-600 hover:underline"
                                      >
                                        {stock.ticker}
                                      </Link>
                                    </td>
                                    <td className={`py-1.5 text-right font-mono font-bold ${scoreColor(stock.score)}`}>
                                      {stock.score.toFixed(1)}
                                    </td>
                                    <td className="py-1.5 text-right font-mono text-slate-600">
                                      {stock.price > 0 ? `$${stock.price.toFixed(2)}` : "—"}
                                    </td>
                                    <td
                                      className={`py-1.5 text-right font-mono ${
                                        stock.return_1d == null
                                          ? "text-slate-400"
                                          : stock.return_1d > 0
                                            ? "text-green-600"
                                            : "text-red-500"
                                      }`}
                                    >
                                      {stock.return_1d != null ? fmtPct(stock.return_1d) : "—"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">
                As of {sectors.as_of_date} · {sectors.cached ? "Cached" : "Fresh"} · {sectors.universe}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
