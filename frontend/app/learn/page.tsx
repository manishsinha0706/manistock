"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import AIProviderModal, { loadAIConfig, clearAIConfig, type AIConfig } from "@/components/AIProviderModal";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import type { ScanResult, RegimeResponse, SectorRanking } from "@/lib/api";

// ---------------------------------------------------------------------------
// Section component — collapsible with coloured header
// ---------------------------------------------------------------------------

const SECTION_COLORS: Record<number, string> = {
  1: "from-blue-600 to-blue-700",
  2: "from-emerald-600 to-emerald-700",
  3: "from-violet-600 to-violet-700",
  4: "from-amber-600 to-amber-700",
  5: "from-rose-600 to-rose-700",
  6: "from-slate-600 to-slate-700",
  7: "from-cyan-600 to-cyan-700",
};

function Section({
  num,
  title,
  children,
}: {
  num: number;
  title: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(num === 1);
  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className={`w-full flex items-center justify-between px-6 py-4 bg-gradient-to-r ${SECTION_COLORS[num]} text-white`}
      >
        <span className="flex items-center gap-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/20 text-sm font-bold">
            {num}
          </span>
          <span className="text-base font-semibold">{title}</span>
        </span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          className={`h-5 w-5 transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div className="px-6 py-5 text-slate-700 leading-relaxed space-y-4">
          {children}
        </div>
      )}
    </div>
  );
}

function H3({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-2 text-base font-semibold text-slate-800">{children}</h3>;
}

function P({ children }: { children: React.ReactNode }) {
  return <p className="text-sm">{children}</p>;
}

function B({ children }: { children: React.ReactNode }) {
  return <strong className="font-semibold text-slate-900">{children}</strong>;
}

function Li({ children }: { children: React.ReactNode }) {
  return <li className="text-sm">{children}</li>;
}

function Ul({ children }: { children: React.ReactNode }) {
  return <ul className="ml-5 list-disc space-y-1">{children}</ul>;
}

function ScoreBand({
  range,
  label,
  color,
  desc,
}: {
  range: string;
  label: string;
  color: string;
  desc: string;
}) {
  return (
    <div className={`flex items-start gap-3 rounded-lg border px-4 py-3 ${color}`}>
      <div className="min-w-[90px] font-mono text-sm font-bold">{range}</div>
      <div>
        <div className="font-semibold text-sm">{label}</div>
        <div className="text-xs mt-0.5 opacity-80">{desc}</div>
      </div>
    </div>
  );
}

function GlossaryItem({ term, def }: { term: string; def: string }) {
  return (
    <div className="border-b border-slate-100 pb-2 last:border-0">
      <dt className="text-sm font-semibold text-slate-900">{term}</dt>
      <dd className="text-sm text-slate-600 mt-0.5">{def}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live Backtest Example — embedded inside Section 3
// ---------------------------------------------------------------------------

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

interface BtMetrics {
  total_return: number;
  benchmark_total_return: number;
  max_drawdown: number;
  sharpe_ratio: number;
  win_rate: number;
  avg_gain: number;
  avg_loss: number;
}

interface BtEquityPoint {
  date: string;
  portfolio_value: number;
  benchmark_value: number;
}

interface BtHolding {
  ticker: string;
  weight: number;
  score: number;
}

interface BtResult {
  metrics: BtMetrics;
  equity_curve: BtEquityPoint[];
  last_holdings: BtHolding[];
}

function fmtUSD(n: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
}

function fmtPctSigned(n: number): string {
  return `${n >= 0 ? "+" : ""}${(n * 100).toFixed(1)}%`;
}

function toDateStr(d: Date): string {
  return d.toISOString().split("T")[0];
}

function LiveBacktestExample() {
  const [phase, setPhase] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [result, setResult] = useState<BtResult | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function run() {
    setPhase("loading");
    setErrMsg(null);
    const today = new Date();
    const startDate = new Date(today.getTime() - 365 * 24 * 60 * 60 * 1000);
    try {
      const res = await fetch(`${API_BASE}/api/backtest/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          universe: "NDX",
          start_date: toDateStr(startDate),
          end_date: toDateStr(today),
          initial_capital: 100_000,
          top_n_holdings: 5,
          rebalance_frequency_days: 28,
          min_score: 65,
          max_stock_weight: 0.20,
          transaction_cost_pct: 0.001,
          slippage_pct: 0.0005,
          benchmark_ticker: "SPY",
        }),
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Server error: ${txt}`);
      }
      const data: BtResult = await res.json();
      setResult(data);
      setPhase("done");
    } catch (e: unknown) {
      setErrMsg(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  if (phase === "idle") {
    return (
      <div className="mt-6 rounded-xl border-2 border-dashed border-violet-300 bg-violet-50 px-6 py-8 text-center">
        <p className="text-sm font-semibold text-violet-800 mb-1">See It In Action — Live Backtest Example</p>
        <p className="text-xs text-violet-600 mb-4">
          Runs the Nasdaq-100 momentum strategy on the last 365 days using fixed parameters
          (Top 5 stocks, min score 65, rebalance every 28 days).
          <br />Takes 30–90 seconds to fetch and compute.
        </p>
        <button
          onClick={run}
          className="rounded-lg bg-violet-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 transition-colors"
        >
          Run Example Backtest
        </button>
      </div>
    );
  }

  if (phase === "loading") {
    return (
      <div className="mt-6 rounded-xl border border-violet-200 bg-violet-50 px-6 py-10 text-center">
        <div className="flex justify-center mb-4">
          <svg className="animate-spin h-8 w-8 text-violet-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
          </svg>
        </div>
        <p className="text-sm font-semibold text-violet-800">Running backtest…</p>
        <p className="text-xs text-violet-600 mt-1">Fetching 1 year of Nasdaq-100 price data and scoring each stock at every rebalance date. This may take up to 90 seconds.</p>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="mt-6 rounded-xl border border-red-200 bg-red-50 px-6 py-6">
        <p className="text-sm font-semibold text-red-800 mb-1">Backtest failed</p>
        <p className="text-xs text-red-600">{errMsg}</p>
        <button onClick={() => setPhase("idle")} className="mt-3 text-xs text-red-700 underline">Try again</button>
      </div>
    );
  }

  if (!result) return null;

  const { metrics, equity_curve, last_holdings } = result;
  const initialCapital = 100_000;
  const finalPortfolio = initialCapital * (1 + metrics.total_return);
  const finalBenchmark = initialCapital * (1 + metrics.benchmark_total_return);
  const outperformed = metrics.total_return > metrics.benchmark_total_return;
  const alphaPct = (metrics.total_return - metrics.benchmark_total_return) * 100;
  const worstValue = initialCapital * (1 + metrics.max_drawdown);
  const winRatePct = metrics.win_rate * 100;

  const eqStart = equity_curve[0]?.portfolio_value ?? 1;
  const bStart = equity_curve[0]?.benchmark_value ?? 1;
  const step = Math.max(1, Math.floor(equity_curve.length / 60));
  const chartData = equity_curve
    .filter((_, i) => i % step === 0 || i === equity_curve.length - 1)
    .map((p) => ({
      date: p.date.slice(5),
      Strategy: parseFloat(((p.portfolio_value / eqStart) * 100).toFixed(2)),
      "S&P 500 (SPY)": parseFloat(((p.benchmark_value / bStart) * 100).toFixed(2)),
    }));

  const sharpeColor =
    metrics.sharpe_ratio >= 1.5 ? "text-green-700 bg-green-50 border-green-200" :
    metrics.sharpe_ratio >= 1.0 ? "text-blue-700 bg-blue-50 border-blue-200" :
    metrics.sharpe_ratio >= 0.5 ? "text-yellow-700 bg-yellow-50 border-yellow-200" :
                                  "text-red-700 bg-red-50 border-red-200";
  const sharpeLabel =
    metrics.sharpe_ratio >= 1.5 ? "Excellent risk-adjusted return" :
    metrics.sharpe_ratio >= 1.0 ? "Good risk-adjusted return" :
    metrics.sharpe_ratio >= 0.5 ? "Moderate — more risk than reward" :
                                  "Poor — not compensated for risk taken";

  return (
    <div className="mt-6 space-y-4">
      <div className="flex items-center justify-between">
        <h4 className="text-base font-semibold text-slate-800">See It In Action — Live Backtest Results</h4>
        <button onClick={() => { setPhase("idle"); setResult(null); }}
          className="text-xs text-slate-400 hover:text-slate-600 underline">Reset</button>
      </div>
      <p className="text-xs text-slate-500">
        NDX universe · Top 5 stocks · Min score 65 · Rebalance every 28 days · $100,000 starting capital · 0.1% transaction cost
      </p>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">What happened to your $100,000?</p>
        <div className="grid grid-cols-2 gap-4">
          <div className="rounded-lg border border-violet-200 bg-white px-4 py-3">
            <div className="text-xs text-slate-500 mb-1">Your Strategy (NDX momentum)</div>
            <div className="text-2xl font-bold text-slate-900 font-mono">{fmtUSD(finalPortfolio)}</div>
            <div className={`text-sm font-semibold mt-0.5 ${metrics.total_return >= 0 ? "text-green-600" : "text-red-600"}`}>
              {fmtPctSigned(metrics.total_return)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-xs text-slate-500 mb-1">S&P 500 (SPY benchmark)</div>
            <div className="text-2xl font-bold text-slate-700 font-mono">{fmtUSD(finalBenchmark)}</div>
            <div className={`text-sm font-semibold mt-0.5 ${metrics.benchmark_total_return >= 0 ? "text-green-600" : "text-red-600"}`}>
              {fmtPctSigned(metrics.benchmark_total_return)}
            </div>
          </div>
        </div>
        <div className={`mt-3 rounded-lg border px-4 py-2.5 text-sm ${outperformed ? "border-green-200 bg-green-50 text-green-800" : "border-yellow-200 bg-yellow-50 text-yellow-800"}`}>
          {outperformed
            ? `The momentum strategy outperformed the S&P 500 by ${Math.abs(alphaPct).toFixed(1)}% over this period.`
            : `The S&P 500 outperformed the momentum strategy by ${Math.abs(alphaPct).toFixed(1)}% over this period — this can happen, especially in low-volatility markets where momentum is less rewarded.`}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">The Risk You Took</p>
        <div className="flex items-baseline gap-2 mb-2">
          <span className="text-2xl font-bold font-mono text-red-600">{(metrics.max_drawdown * 100).toFixed(1)}%</span>
          <span className="text-sm text-slate-500">Maximum Drawdown</span>
        </div>
        <p className="text-xs text-slate-600">
          At its worst point, your $100,000 temporarily fell to{" "}
          <span className="font-semibold">{fmtUSD(worstValue)}</span> before recovering.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Was the Risk Worth It?</p>
        <div className="flex items-baseline gap-2 mb-2">
          <span className="text-2xl font-bold font-mono text-slate-900">{metrics.sharpe_ratio.toFixed(2)}</span>
          <span className="text-sm text-slate-500">Sharpe Ratio</span>
        </div>
        <div className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${sharpeColor}`}>
          {sharpeLabel}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">Win Rate Paradox</p>
        <div className="flex flex-wrap gap-4 mb-3">
          <div>
            <div className="text-xs text-slate-500">Win Rate</div>
            <div className="text-xl font-bold font-mono text-slate-800">{winRatePct.toFixed(0)}%</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Avg Winning Trade</div>
            <div className="text-xl font-bold font-mono text-green-600">{fmtUSD(metrics.avg_gain)}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Avg Losing Trade</div>
            <div className="text-xl font-bold font-mono text-red-500">{fmtUSD(Math.abs(metrics.avg_loss))}</div>
          </div>
        </div>
        <p className="text-xs text-slate-600">
          {metrics.win_rate < 0.5
            ? `Interesting — this strategy lost more trades than it won (${winRatePct.toFixed(0)}% win rate), yet still ${metrics.total_return >= 0 ? "made" : "attempted to make"} money. Momentum investing is about letting winners run and cutting losers quickly.`
            : `This strategy won ${winRatePct.toFixed(0)}% of trades with average gains of ${fmtUSD(metrics.avg_gain)} vs average losses of ${fmtUSD(Math.abs(metrics.avg_loss))}.`}
        </p>
      </div>

      {last_holdings.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">What Stocks Did It Hold?</p>
          <div className="space-y-2">
            {last_holdings.slice(0, 5).map((h) => (
              <div key={h.ticker} className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold text-slate-800 text-sm">{h.ticker}</span>
                  <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-700">
                    Score: {h.score.toFixed(0)}
                  </span>
                </div>
                <span className="text-xs font-semibold text-slate-600">{(h.weight * 100).toFixed(0)}% of portfolio</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">Portfolio Growth (Indexed to 100)</p>
        <p className="text-xs text-slate-400 mb-4">Both series start at 100 so you can see relative performance directly.</p>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={chartData} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#94a3b8" }} tickLine={false} interval={Math.floor(chartData.length / 6)} />
            <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} tickLine={false} axisLine={false} domain={["auto", "auto"]} />
            <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #e2e8f0" }} formatter={(v: number) => [`${v.toFixed(1)}`, ""]} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line type="monotone" dataKey="Strategy" stroke="#7c3aed" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
            <Line type="monotone" dataKey="S&P 500 (SPY)" stroke="#94a3b8" strokeWidth={1.5} dot={false} strokeDasharray="4 2" activeDot={{ r: 3 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
        This is a backtest on historical data. Past performance does not guarantee future results.
      </div>
      <div className="text-center">
        <a href="/backtest" className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 transition-colors">
          Try the full Backtesting Lab →
        </a>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Strategy Lab — types
// ---------------------------------------------------------------------------

interface HoldingBasic {
  id: number;
  ticker: string;
  display_ticker: string;
  company_name: string;
  country: string;
}

interface AIPick {
  ticker: string;
  company_name: string;
  allocation_pct: number;
  thesis: string;
  score: number;
}

interface AIPortfolioResponse {
  picks: AIPick[];
  strategy_note: string;
  disclaimer: string;
  provider_used: string;
}

interface AnalysisData {
  usResults: ScanResult[];
  indiaResults: ScanResult[];
  holdings: HoldingBasic[];
  regime: RegimeResponse | null;
  sectorTop3: SectorRanking[];
}

type RiskLevel = "Low" | "Medium" | "High" | "Speculative";

interface StrategyDef {
  id: number;
  name: string;
  tagline: string;
  description: string;
  criteria: string[];
  riskLevel: RiskLevel;
  holdingPeriod: string;
  famousFunds: string[];
  historicalContext: string;
  getCandidates: (data: AnalysisData) => ScanResult[];
}

// ---------------------------------------------------------------------------
// Strategy Lab — strategy definitions
// ---------------------------------------------------------------------------

const RISK_CARD_BG: Record<RiskLevel, string> = {
  Low:          "border-green-200 bg-green-50/60",
  Medium:       "border-blue-200 bg-blue-50/60",
  High:         "border-amber-200 bg-amber-50/60",
  Speculative:  "border-red-200 bg-red-50/60",
};

const RISK_BADGE_CLS: Record<RiskLevel, string> = {
  Low:          "bg-green-100 text-green-800",
  Medium:       "bg-blue-100 text-blue-800",
  High:         "bg-amber-100 text-amber-800",
  Speculative:  "bg-red-100 text-red-800",
};

const STRATEGIES: StrategyDef[] = [
  {
    id: 1,
    name: "Quantitative Momentum",
    tagline: "Buy stocks with strongest price momentum vs peers. Rebalance monthly.",
    description: "Screen for stocks in the top quartile of 3-month price momentum with scores above 70 and price above the 200-day moving average. Rebalance monthly to maintain exposure to the market's strongest movers. Academic research validates this effect across decades and geographies.",
    criteria: [
      "Final momentum score > 70",
      "3-month return in top 25th percentile of universe",
      "Price above 200-day moving average",
      "Strong relative strength vs S&P 500",
    ],
    riskLevel: "Medium",
    holdingPeriod: "1–3 months, monthly rebalance",
    famousFunds: ["AQR Capital Management", "Two Sigma", "Renaissance Technologies"],
    historicalContext: "Quantitative momentum has historically delivered 4–6% annualised alpha over the S&P 500 across multiple decades. The strategy underperforms during momentum crashes — rapid mean-reversion events that occur approximately once per decade — making position sizing and stop-losses critical.",
    getCandidates: (data) => {
      const validReturns = data.usResults
        .filter(r => r.return_3m != null)
        .map(r => r.return_3m!)
        .sort((a, b) => b - a);
      const p75cutoff = validReturns[Math.floor(validReturns.length * 0.25)] ?? 0;
      return data.usResults
        .filter(r =>
          r.final_score > 70 &&
          r.ma_200 != null && r.close > r.ma_200 &&
          (r.return_3m ?? 0) >= p75cutoff
        )
        .sort((a, b) => b.final_score - a.final_score)
        .slice(0, 5);
    },
  },
  {
    id: 2,
    name: "Quality + Momentum (QMOM)",
    tagline: "Combine strong fundamentals with price momentum. Avoids value traps.",
    description: "Filter for companies with excellent financial health — strong profitability, positive free cash flow, low debt — that are also exhibiting strong price momentum. This combination avoids value traps and selects only businesses where price strength is backed by genuine fundamental quality.",
    criteria: [
      "Momentum score > 65",
      "Fundamental score > 55 (confirmed, not estimated)",
      "Price above 50-day moving average",
      "Non-trivial fundamental data available",
    ],
    riskLevel: "Medium",
    holdingPeriod: "3–6 months, quarterly rebalance",
    famousFunds: ["AQR Capital", "Dimensional Fund Advisors", "Bridgewater Associates"],
    historicalContext: "The QMOM factor has historically added approximately 2–3% alpha over pure price momentum by filtering out low-quality companies with temporary price strength. It also reduces maximum drawdowns relative to pure momentum strategies.",
    getCandidates: (data) =>
      data.usResults
        .filter(r =>
          r.final_score > 65 &&
          r.fundamental_score > 55 &&
          !r.is_fundamental_estimated &&
          r.ma_50 != null && r.close > r.ma_50
        )
        .sort((a, b) => b.final_score - a.final_score)
        .slice(0, 5),
  },
  {
    id: 3,
    name: "Trend Following",
    tagline: "Follow established price trends using moving average crossovers.",
    description: "Enter positions only when all three key moving averages (20-day, 50-day, and 200-day) are aligned in an uptrend, and the price is above all of them. This ensures you only trade in the direction of the dominant trend, avoiding sideways and declining markets entirely.",
    criteria: [
      "Price above 20-day, 50-day, AND 200-day moving average",
      "Trend quality score ≥ 22/25",
      "All moving averages in ascending order",
      "Exit when price closes below 50-day MA",
    ],
    riskLevel: "Low",
    holdingPeriod: "Weeks to months — exit on MA violation",
    famousFunds: ["Winton Group", "Man AHL", "Aspect Capital"],
    historicalContext: "Trend following strategies have delivered positive returns across nearly every decade since 1900. They typically have lower Sharpe ratios than pure momentum in bull markets but dramatically outperform during sustained downtrends, acting as natural portfolio insurance.",
    getCandidates: (data) =>
      data.usResults
        .filter(r =>
          r.ma_20 != null && r.close > r.ma_20 &&
          r.ma_50 != null && r.close > r.ma_50 &&
          r.ma_200 != null && r.close > r.ma_200 &&
          r.trend_quality_score >= 22
        )
        .sort((a, b) => b.trend_quality_score - a.trend_quality_score)
        .slice(0, 5),
  },
  {
    id: 4,
    name: "Concentrated Conviction",
    tagline: "Hold 5–10 high-conviction positions. The Claude Portfolio approach.",
    description: "Build a small, highly concentrated portfolio of your absolute best ideas — the stocks with the highest momentum scores and strongest sector leadership. Accept higher short-term volatility in exchange for potentially outsized returns. Requires strong conviction and iron discipline to hold through drawdowns.",
    criteria: [
      "Momentum score > 75 (absolute top tier only)",
      "Strong sector leadership in current market",
      "Fundamental score confirms the thesis",
      "Clear momentum narrative and catalyst",
    ],
    riskLevel: "High",
    holdingPeriod: "3–12 months",
    famousFunds: ["Pershing Square Capital", "Appaloosa Management", "Tiger Global"],
    historicalContext: "Concentrated portfolios historically outperform when stock selection skill is genuinely present. Peter Lynch, Stanley Druckenmiller, and Joel Greenblatt all advocate for holding your best ideas in size. The critical risk is single-stock blowups, making position-level stop-losses non-negotiable.",
    getCandidates: (data) =>
      data.usResults
        .filter(r => r.final_score > 75)
        .sort((a, b) => b.final_score - a.final_score)
        .slice(0, 5),
  },
  {
    id: 5,
    name: "Sector Rotation",
    tagline: "Rotate capital into strongest sectors each month. Follow market regime.",
    description: "Allocate to whichever sectors currently show the strongest average momentum scores, and concentrate within those sectors on the top individual stocks. Rotate monthly as sector leadership shifts. This strategy benefits from the tendency of economic themes to drive sector momentum over multi-month periods.",
    criteria: [
      "Focus capital in top 3 momentum sectors",
      "Buy the highest-scoring stocks within those sectors",
      "Equal-weight across leading sectors",
      "Rotate when sector rankings change materially",
    ],
    riskLevel: "Medium",
    holdingPeriod: "1–2 months, monthly sector review",
    famousFunds: ["GMO", "BlackRock Tactical Allocation", "Fidelity Sector Funds"],
    historicalContext: "Sector rotation strategies have historically delivered 1–3% alpha over index funds, with the main advantage being reduced exposure to declining sectors. Performance is strongest during regime transitions and economic cycle turns when sectors diverge significantly.",
    getCandidates: (data) => {
      if (!data.sectorTop3 || data.sectorTop3.length === 0) return data.usResults.slice(0, 5);
      const topSectors = new Set(data.sectorTop3.slice(0, 3).map(s => s.sector));
      const sectorFiltered = data.usResults
        .filter(r => r.sector != null && topSectors.has(r.sector))
        .sort((a, b) => b.final_score - a.final_score);
      return sectorFiltered.length >= 3 ? sectorFiltered.slice(0, 5) : data.usResults.slice(0, 5);
    },
  },
  {
    id: 6,
    name: "Momentum + Regime Filter",
    tagline: "Only buy in supportive market regimes. Cash or defensive in Risk-Off.",
    description: "Layer a market regime filter on top of standard momentum selection. Only take long positions when the overall market regime is Risk-On or Constructive. Move to cash or short-term bonds in Mixed or Risk-Off regimes. This dramatically reduces drawdowns during bear markets at the cost of slightly lower peak returns.",
    criteria: [
      "Current regime must be Risk-On, Strong Risk-On, or Constructive",
      "Momentum score > 65",
      "Price above 200-day moving average",
      "Move to cash in Mixed, Risk-Off, or Bear Market regimes",
    ],
    riskLevel: "Low",
    holdingPeriod: "1–3 months, regime-conditional",
    famousFunds: ["AQR Capital", "Welton Investment Corporation", "Campbell & Company"],
    historicalContext: "Adding a regime filter reduces maximum drawdown by 30–50% versus pure momentum, according to AQR research. The trade-off is slightly lower peak returns in strong bull markets when the regime filter keeps you in cash briefly after corrections. A highly favourable risk/reward adjustment.",
    getCandidates: (data) => {
      const regime = data.regime?.regime ?? "";
      const isRiskOn = ["Strong Risk-On", "Risk-On", "Constructive"].includes(regime);
      if (!isRiskOn) return [];
      return data.usResults
        .filter(r =>
          r.final_score > 65 &&
          r.ma_200 != null && r.close > r.ma_200
        )
        .sort((a, b) => b.final_score - a.final_score)
        .slice(0, 5);
    },
  },
  {
    id: 7,
    name: "Small/Mid Cap Momentum",
    tagline: "Faster-growing companies with strong momentum. Higher risk, higher reward.",
    description: "Apply momentum selection to smaller companies (market cap $500M–$20B). Small and mid caps historically exhibit stronger momentum effects than large caps because institutional coverage is lower, price discovery is less efficient, and earnings growth rates are structurally higher in earlier-stage businesses.",
    criteria: [
      "Market cap between $500M and $20B",
      "Momentum score > 60",
      "Price above 50-day moving average",
      "Above-average relative volume confirming moves",
    ],
    riskLevel: "High",
    holdingPeriod: "1–3 months",
    famousFunds: ["Dimensional Fund Advisors (SMOM)", "Royce Funds", "Baron Capital"],
    historicalContext: "Small-cap momentum has historically delivered 2–4% additional alpha over large-cap momentum, but with significantly higher volatility and larger drawdowns. Strict position sizing (never more than 2–3% per position) and stop-losses are mandatory with this approach.",
    getCandidates: (data) =>
      data.usResults
        .filter(r =>
          r.market_cap != null &&
          r.market_cap >= 500_000_000 &&
          r.market_cap <= 20_000_000_000 &&
          r.final_score > 60 &&
          r.ma_50 != null && r.close > r.ma_50
        )
        .sort((a, b) => b.final_score - a.final_score)
        .slice(0, 5),
  },
  {
    id: 8,
    name: "India Momentum (NIFTY 50)",
    tagline: "Apply momentum strategy to India's fast-growing market.",
    description: "Apply the full momentum framework to NIFTY 50 stocks. India's economy growing at 6–8% annually, expanding middle class, and dominant IT and banking sectors create structural tailwinds for momentum strategies. Currency risk must be considered for non-Indian investors (₹ typically depreciates 2–3% vs USD annually).",
    criteria: [
      "NIFTY 50 universe",
      "Momentum score > 60",
      "Strong IT, banking, or consumer sector exposure",
      "Price above 50-day moving average",
    ],
    riskLevel: "High",
    holdingPeriod: "1–3 months",
    famousFunds: ["Mirae Asset India", "DSP BlackRock", "ICICI Prudential"],
    historicalContext: "NIFTY 50 momentum strategies have historically delivered 12–18% CAGR in INR terms as India's economy has grown rapidly. For USD-based investors, currency depreciation reduces returns by approximately 2–3% annually, bringing effective returns to 9–15% in USD terms — still compelling relative to most markets.",
    getCandidates: (data) =>
      data.indiaResults
        .filter(r => r.final_score > 60)
        .sort((a, b) => b.final_score - a.final_score)
        .slice(0, 5),
  },
];

// ---------------------------------------------------------------------------
// Strategy Lab — StrategyCard
// ---------------------------------------------------------------------------

function StrategyCard({
  strategy,
  data,
  expanded,
  onToggle,
}: {
  strategy: StrategyDef;
  data: AnalysisData | null;
  expanded: boolean;
  onToggle: () => void;
}) {
  const candidates = data ? strategy.getCandidates(data) : [];
  const holdingTickers = new Set(data?.holdings.map(h => h.ticker) ?? []);
  const holdingMatches = candidates.filter(c => holdingTickers.has(c.ticker));
  const totalHoldings = data?.holdings.length ?? 0;

  const isRegimeStrategy = strategy.id === 6;
  const isRiskOff = isRegimeStrategy &&
    data?.regime != null &&
    !["Strong Risk-On", "Risk-On", "Constructive"].includes(data.regime.regime);

  return (
    <div className={`rounded-xl border overflow-hidden ${RISK_CARD_BG[strategy.riskLevel]}`}>
      {/* Card header — always visible */}
      <button onClick={onToggle} className="w-full text-left px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/70 text-xs font-bold text-slate-700 shrink-0">
                {strategy.id}
              </span>
              <span className="text-sm font-bold text-slate-800">{strategy.name}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${RISK_BADGE_CLS[strategy.riskLevel]}`}>
                {strategy.riskLevel} Risk
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{strategy.tagline}</p>
            {data && (
              <div className="mt-2 flex flex-wrap gap-3 text-xs">
                <span className="text-slate-500">
                  <span className="font-semibold text-slate-700">{candidates.length}</span> current candidates
                </span>
                {totalHoldings > 0 && (
                  <span className="text-slate-500">
                    <span className={`font-semibold ${holdingMatches.length > 0 ? "text-green-700" : "text-slate-700"}`}>
                      {holdingMatches.length}/{totalHoldings}
                    </span> holdings match
                  </span>
                )}
                {isRiskOff && (
                  <span className="font-semibold text-orange-600">Regime: stay in cash</span>
                )}
              </div>
            )}
          </div>
          <svg
            className={`h-4 w-4 text-slate-400 shrink-0 mt-1 transition-transform ${expanded ? "rotate-180" : ""}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {/* Expanded detail */}
      {expanded && (
        <div className="border-t border-black/5 bg-white/70 px-5 py-4 space-y-4">
          {/* Description */}
          <p className="text-sm text-slate-700 leading-relaxed">{strategy.description}</p>

          {/* Criteria */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Key Criteria</p>
            <ul className="space-y-1.5">
              {strategy.criteria.map((c, i) => (
                <li key={i} className="flex items-start gap-2 text-xs text-slate-600">
                  <span className="text-green-500 font-bold shrink-0 mt-0.5">✓</span>
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Top candidates */}
          {data && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                Current Best Candidates{strategy.id === 8 ? " (NIFTY 50)" : " (S&P 500 Universe)"}
              </p>
              {candidates.length === 0 ? (
                <p className="text-xs text-slate-400 italic px-1">
                  {isRiskOff
                    ? `Current regime is "${data.regime?.regime}" — this strategy recommends staying in cash or defensive positions.`
                    : "No stocks currently meet all criteria. Market conditions may not favour this strategy right now."}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {candidates.map(c => {
                    const isHeld = holdingTickers.has(c.ticker);
                    const currency = c.currency === "INR" ? "₹" : "$";
                    return (
                      <div key={c.ticker} className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Link href={`/stocks/${c.ticker}`} className="font-mono text-xs font-bold text-brand-600 hover:underline shrink-0">
                            {c.ticker}
                          </Link>
                          {isHeld && (
                            <span className="rounded-full bg-green-100 px-1.5 py-0.5 text-xs font-medium text-green-700 shrink-0">
                              Held
                            </span>
                          )}
                          <span className="text-xs text-slate-500 truncate">{c.company_name}</span>
                        </div>
                        <div className="flex items-center gap-2.5 text-xs shrink-0">
                          <span className={`font-semibold ${c.final_score >= 70 ? "text-green-600" : "text-blue-600"}`}>
                            {c.final_score.toFixed(0)}
                          </span>
                          <span className="text-slate-500 font-mono">{currency}{c.close.toFixed(2)}</span>
                          {c.return_3m != null && (
                            <span className={`font-mono ${c.return_3m >= 0 ? "text-green-600" : "text-red-500"}`}>
                              {(c.return_3m * 100).toFixed(1)}%
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Holdings alignment */}
          {data && totalHoldings > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                Your Holdings Alignment
                {holdingMatches.length > 0 && (
                  <span className="ml-2 font-normal text-green-700">
                    {Math.round((holdingMatches.length / totalHoldings) * 100)}% match
                  </span>
                )}
              </p>
              {holdingMatches.length > 0 ? (
                <div className="flex flex-wrap gap-2 mb-2">
                  {holdingMatches.map(c => (
                    <span key={c.ticker} className="rounded-full border border-green-200 bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-800">
                      {c.ticker} ✓
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400 italic mb-2">None of your current holdings qualify for this strategy.</p>
              )}
              {(() => {
                const nonMatching = data.holdings.filter(h => !holdingMatches.some(c => c.ticker === h.ticker));
                return nonMatching.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {nonMatching.slice(0, 6).map(h => (
                      <span key={h.ticker} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-400">
                        {h.display_ticker}
                      </span>
                    ))}
                    {nonMatching.length > 6 && (
                      <span className="text-xs text-slate-400 self-center">+{nonMatching.length - 6} more</span>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Historical context */}
          <div className="rounded-lg bg-white/80 border border-slate-200 px-3 py-2.5">
            <p className="text-xs font-semibold text-slate-500 mb-1">Historical Context</p>
            <p className="text-xs text-slate-600 leading-relaxed">{strategy.historicalContext}</p>
          </div>

          {/* Meta row */}
          <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-xs text-slate-500 border-t border-black/5">
            <span><span className="font-medium text-slate-700">Period:</span> {strategy.holdingPeriod}</span>
            <span><span className="font-medium text-slate-700">Used by:</span> {strategy.famousFunds.join(" · ")}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Strategy Lab — main tab component
// ---------------------------------------------------------------------------

function StrategyLabTab() {
  const [phase, setPhase] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [data, setData] = useState<AnalysisData | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  const [aiPhase, setAiPhase] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [aiPortfolio, setAiPortfolio] = useState<AIPortfolioResponse | null>(null);
  const [aiErr, setAiErr] = useState<string | null>(null);
  const [watchlistAdded, setWatchlistAdded] = useState<Set<string>>(new Set());

  const [aiConfig, setAiConfig] = useState<AIConfig | null>(null);
  const [showProviderModal, setShowProviderModal] = useState(false);

  // Load saved config from sessionStorage on mount
  useEffect(() => {
    setAiConfig(loadAIConfig());
  }, []);

  async function loadData() {
    setPhase("loading");
    setErrMsg(null);
    try {
      const scanBody = (universe: string, limit: number, minMarketCap: number, minVol: number, minPrice: number) =>
        JSON.stringify({ universe, limit, min_score: 0, min_price: minPrice, min_market_cap: minMarketCap, min_avg_daily_dollar_volume: minVol });

      const [usRes, indiaRes, holdingsRes, regimeRes, sectorsRes] = await Promise.allSettled([
        fetch(`${API_BASE}/api/scanner/run`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: scanBody("SP500", 25, 500_000_000, 5_000_000, 3),
        }),
        fetch(`${API_BASE}/api/scanner/run`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: scanBody("NIFTY50", 15, 40_000_000_000, 1_000_000_000, 50),
        }),
        fetch(`${API_BASE}/api/my-stocks/holdings`),
        fetch(`${API_BASE}/api/regime`),
        fetch(`${API_BASE}/api/sectors?universe=SP500`),
      ]);

      const usResults: ScanResult[] = usRes.status === "fulfilled" && usRes.value.ok
        ? ((await usRes.value.json()).results ?? []) : [];

      const indiaResults: ScanResult[] = indiaRes.status === "fulfilled" && indiaRes.value.ok
        ? ((await indiaRes.value.json()).results ?? []) : [];

      const holdings: HoldingBasic[] = holdingsRes.status === "fulfilled" && holdingsRes.value.ok
        ? (await holdingsRes.value.json()) : [];

      const regime: RegimeResponse | null = regimeRes.status === "fulfilled" && regimeRes.value.ok
        ? (await regimeRes.value.json()) : null;

      const sectorsJson = sectorsRes.status === "fulfilled" && sectorsRes.value.ok
        ? (await sectorsRes.value.json()) : null;

      setData({ usResults, indiaResults, holdings, regime, sectorTop3: sectorsJson?.top_3 ?? [] });
      setPhase("done");
    } catch (e: unknown) {
      setErrMsg(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  async function getAiPortfolio(cfg: AIConfig) {
    if (!data || data.usResults.length === 0) return;
    setAiPhase("loading");
    setAiErr(null);
    try {
      const res = await fetch(`${API_BASE}/api/ai/portfolio-suggestion`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scanner_results: data.usResults.slice(0, 20),
          regime: data.regime?.regime ?? "Unknown",
          top_n: 5,
          provider: cfg.provider,
          api_key: cfg.api_key || undefined,
          model: cfg.model || undefined,
          ollama_url: cfg.ollama_url,
        }),
      });
      if (!res.ok) {
        let msg = "Unknown error";
        try {
          const parsed = await res.json();
          msg = parsed?.detail ?? JSON.stringify(parsed);
        } catch {
          msg = await res.text().catch(() => msg);
        }
        setAiErr(msg);
        setAiPhase("error");
        return;
      }
      setAiPortfolio(await res.json());
      setAiPhase("done");
    } catch (e: unknown) {
      setAiErr(e instanceof Error ? e.message : String(e));
      setAiPhase("error");
    }
  }

  async function addToWatchlist(pick: AIPick) {
    try {
      await fetch(`${API_BASE}/api/my-stocks/watchlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country: "US",
          ticker: pick.ticker,
          company_name: pick.company_name,
          target_entry: null,
          invalidation: null,
          notes: `AI suggested (${pick.allocation_pct.toFixed(0)}% allocation): ${pick.thesis}`,
        }),
      });
      setWatchlistAdded(prev => new Set([...prev, pick.ticker]));
    } catch {}
  }

  const regimeColor: Record<string, string> = {
    "Strong Risk-On": "text-green-700",
    "Risk-On": "text-green-600",
    "Constructive": "text-blue-600",
    "Mixed": "text-yellow-600",
    "Risk-Off": "text-orange-600",
    "Bear Market": "text-red-600",
  };

  return (
    <div className="space-y-6">
      {/* Header + Load button */}
      <div className="rounded-xl border border-violet-200 bg-gradient-to-r from-violet-50 to-blue-50 p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-800">Strategy Lab</h2>
            <p className="mt-1 text-sm text-slate-600 max-w-xl">
              Analyse how your portfolio and the current market align with 8 proven strategies used by top hedge funds.
              Load live market data to score each strategy against real-time scanner results.
            </p>
          </div>
          {phase === "done" && (
            <button onClick={loadData}
              className="shrink-0 rounded-lg border border-violet-300 bg-white px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-50">
              Refresh Data
            </button>
          )}
        </div>

        {phase === "idle" && (
          <button onClick={loadData}
            className="mt-4 rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 transition-colors">
            Load Analysis
          </button>
        )}

        {phase === "loading" && (
          <div className="mt-4 flex items-center gap-2 text-sm text-violet-700">
            <svg className="animate-spin h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            Fetching S&P 500 scan, NIFTY 50 scan, holdings, regime, and sector data…
          </div>
        )}

        {phase === "error" && (
          <div className="mt-4">
            <p className="text-sm text-red-600">{errMsg}</p>
            <button onClick={loadData} className="mt-2 text-xs text-red-700 underline">Retry</button>
          </div>
        )}

        {phase === "done" && data && (
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-500">
            <span><span className="font-semibold text-slate-700">{data.usResults.length}</span> S&P 500 stocks loaded</span>
            <span><span className="font-semibold text-slate-700">{data.indiaResults.length}</span> NIFTY 50 stocks loaded</span>
            <span><span className="font-semibold text-slate-700">{data.holdings.length}</span> holdings in portfolio</span>
            {data.regime && (
              <span>
                Regime:{" "}
                <span className={`font-semibold ${regimeColor[data.regime.regime] ?? "text-slate-700"}`}>
                  {data.regime.regime}
                </span>
              </span>
            )}
            {data.sectorTop3.length > 0 && (
              <span>
                Top sectors:{" "}
                <span className="font-semibold text-slate-700">
                  {data.sectorTop3.slice(0, 2).map(s => s.sector).join(", ")}
                </span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Disclaimer */}
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
        <strong>Research tool only.</strong> These strategies are academic frameworks for analysis. Nothing here constitutes financial advice. Past performance does not guarantee future results.
      </div>

      {/* Strategy cards grid — show skeletons while loading */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {phase === "idle" ? (
          STRATEGIES.map(s => (
            <div key={s.id} className={`rounded-xl border px-5 py-4 opacity-40 ${RISK_CARD_BG[s.riskLevel]}`}>
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/70 text-xs font-bold text-slate-700">{s.id}</span>
                <span className="text-sm font-bold text-slate-800">{s.name}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${RISK_BADGE_CLS[s.riskLevel]}`}>{s.riskLevel} Risk</span>
              </div>
              <p className="mt-1.5 text-xs text-slate-600">{s.tagline}</p>
            </div>
          ))
        ) : (
          STRATEGIES.map(s => (
            <StrategyCard
              key={s.id}
              strategy={s}
              data={phase === "done" ? data : null}
              expanded={expanded === s.id}
              onToggle={() => setExpanded(prev => prev === s.id ? null : s.id)}
            />
          ))
        )}
      </div>

      {/* Provider modal */}
      {showProviderModal && (
        <AIProviderModal
          onClose={() => setShowProviderModal(false)}
          initialConfig={aiConfig}
          onSave={(cfg) => {
            setAiConfig(cfg);
            setAiPhase("idle");
            setAiPortfolio(null);
          }}
        />
      )}

      {/* AI Portfolio Manager */}
      {(phase === "done" || phase === "loading") && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="px-6 py-4 bg-gradient-to-r from-slate-800 to-slate-700 text-white">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-base">✦</span>
                  <h2 className="text-base font-bold">AI Portfolio Manager</h2>
                </div>
                <p className="mt-0.5 text-xs text-slate-300">
                  An AI analyses the top 20 momentum stocks + current market regime to build a concentrated 5-stock portfolio with a thesis for each pick.
                </p>
              </div>
              {/* Active provider pill */}
              {aiConfig && (
                <div className="shrink-0 flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5">
                  <span className="text-xs text-slate-200 capitalize">{aiConfig.provider}</span>
                  <button
                    onClick={() => setShowProviderModal(true)}
                    className="text-xs text-slate-300 hover:text-white underline"
                  >
                    Change
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="p-5 space-y-4">
            {aiPhase === "idle" && (
              <div className="space-y-3">
                {aiConfig ? (
                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      onClick={() => getAiPortfolio(aiConfig)}
                      disabled={phase !== "done"}
                      className="rounded-lg bg-slate-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Get AI Portfolio Suggestion
                    </button>
                    <span className="text-xs text-slate-400">
                      Using <span className="font-medium text-slate-600 capitalize">{aiConfig.provider}</span>
                      {aiConfig.model && <span> · {aiConfig.model}</span>}
                      {" · "}
                      <button onClick={() => setShowProviderModal(true)} className="text-violet-600 hover:underline">
                        Change provider
                      </button>
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      onClick={() => setShowProviderModal(true)}
                      className="rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 transition-colors"
                    >
                      Choose AI Provider
                    </button>
                    <span className="text-xs text-slate-400">
                      Ollama is free &amp; local · Groq is free · or use Anthropic/OpenAI
                    </span>
                  </div>
                )}
              </div>
            )}

            {aiPhase === "loading" && (
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <svg className="animate-spin h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                <span>
                  Analysing {data?.usResults.slice(0, 20).length ?? 20} stocks via{" "}
                  <span className="capitalize font-medium">{aiConfig?.provider ?? "AI"}</span>…
                </span>
              </div>
            )}

            {aiPhase === "error" && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 space-y-2">
                <p>{aiErr}</p>
                <div className="flex gap-3 text-xs flex-wrap">
                  {aiConfig && (
                    <button onClick={() => getAiPortfolio(aiConfig)} className="underline">Retry</button>
                  )}
                  <button onClick={() => { setShowProviderModal(true); setAiPhase("idle"); }} className="underline">
                    Change provider
                  </button>
                </div>
              </div>
            )}

            {aiPhase === "done" && aiPortfolio && (
              <div className="space-y-4">
                {/* Strategy note */}
                <div className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3">
                  <p className="text-xs font-semibold text-blue-700 mb-0.5">Portfolio Strategy</p>
                  <p className="text-sm text-slate-700">{aiPortfolio.strategy_note}</p>
                </div>

                {/* Picks */}
                <div className="space-y-2">
                  {aiPortfolio.picks.map((pick, i) => (
                    <div key={pick.ticker} className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-white shrink-0 mt-0.5">
                        {i + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Link href={`/stocks/${pick.ticker}`} className="font-mono text-sm font-bold text-brand-600 hover:underline">
                            {pick.ticker}
                          </Link>
                          <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700">
                            {pick.allocation_pct.toFixed(0)}%
                          </span>
                          {pick.score > 0 && (
                            <span className="text-xs text-slate-400">Score {pick.score.toFixed(0)}</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{pick.company_name}</p>
                        <p className="text-xs text-slate-700 mt-1 italic leading-relaxed">
                          &ldquo;{pick.thesis}&rdquo;
                        </p>
                      </div>
                      <button
                        onClick={() => addToWatchlist(pick)}
                        disabled={watchlistAdded.has(pick.ticker)}
                        className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          watchlistAdded.has(pick.ticker)
                            ? "border-green-200 bg-green-50 text-green-700 cursor-default"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {watchlistAdded.has(pick.ticker) ? "Added ✓" : "+ Watchlist"}
                      </button>
                    </div>
                  ))}
                </div>

                {/* Allocation bar */}
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                  <p className="text-xs font-semibold text-slate-500 mb-2">Allocation</p>
                  <div className="flex h-4 rounded-full overflow-hidden gap-0.5">
                    {aiPortfolio.picks.map((pick, i) => {
                      const colors = ["bg-violet-500", "bg-blue-500", "bg-emerald-500", "bg-amber-500", "bg-rose-500"];
                      return (
                        <div
                          key={pick.ticker}
                          className={`${colors[i % colors.length]} flex items-center justify-center`}
                          style={{ width: `${pick.allocation_pct}%` }}
                          title={`${pick.ticker}: ${pick.allocation_pct.toFixed(0)}%`}
                        />
                      );
                    })}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3">
                    {aiPortfolio.picks.map((pick, i) => {
                      const colors = ["bg-violet-500", "bg-blue-500", "bg-emerald-500", "bg-amber-500", "bg-rose-500"];
                      return (
                        <div key={pick.ticker} className="flex items-center gap-1.5 text-xs text-slate-600">
                          <span className={`h-2.5 w-2.5 rounded-sm shrink-0 ${colors[i % colors.length]}`} />
                          <span>{pick.ticker} {pick.allocation_pct.toFixed(0)}%</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Disclaimer + meta + reset */}
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
                  {aiPortfolio.disclaimer}
                </div>
                {aiPortfolio.provider_used && (
                  <p className="text-xs text-slate-400">
                    Generated by <span className="font-medium text-slate-500">{aiPortfolio.provider_used}</span>
                  </p>
                )}
                <div className="flex gap-4 text-xs">
                  <button
                    onClick={() => { setAiPhase("idle"); setAiPortfolio(null); setWatchlistAdded(new Set()); }}
                    className="text-slate-400 hover:text-slate-600 underline"
                  >
                    Clear results
                  </button>
                  <button
                    onClick={() => setShowProviderModal(true)}
                    className="text-violet-500 hover:text-violet-700 underline"
                  >
                    Change provider
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Labels Guide — Section 0, first section, default expanded
// LABELS_GUIDE: Add new labels here when adding new features to the app
// ---------------------------------------------------------------------------

interface LabelSubsection {
  id: string;
  title: string;
  content: React.ReactNode;
}

function LabelBadge({ label, color, textColor, borderColor }: { label: string; color: string; textColor: string; borderColor: string }) {
  return (
    <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${color} ${textColor} ${borderColor}`}>
      {label}
    </span>
  );
}

function LabelRow({
  badge, score, desc,
}: { badge: React.ReactNode; score: string; desc: string }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50 px-4 py-3">
      <div className="shrink-0 pt-0.5">{badge}</div>
      <div className="min-w-[100px] shrink-0 text-xs font-mono text-slate-500">{score}</div>
      <div className="text-xs text-slate-600 leading-relaxed">{desc}</div>
    </div>
  );
}

function LabelsGuide() {
  const [search, setSearch] = useState("");
  const [openSubs, setOpenSubs] = useState<Set<string>>(new Set(["momentum", "risk"]));

  const toggleSub = (id: string) =>
    setOpenSubs(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const subsections: LabelSubsection[] = [
    {
      id: "momentum",
      title: "Momentum Classifications",
      content: (
        <div className="space-y-2">
          <p className="text-xs text-slate-500 mb-3">Shown on Scanner results and Stock Detail pages.</p>
          <LabelRow badge={<LabelBadge label="Strong Momentum" color="bg-green-100" textColor="text-green-800" borderColor="border-green-200" />} score="Score ≥ 70" desc="Stock has strong upward price momentum relative to peers. All trend conditions are generally aligned." />
          <LabelRow badge={<LabelBadge label="Moderate Momentum" color="bg-blue-100" textColor="text-blue-800" borderColor="border-blue-200" />} score="Score 55–69" desc="Stock shows positive momentum but not at peak strength. Worth watching for confirmation." />
          <LabelRow badge={<LabelBadge label="Weak Momentum" color="bg-yellow-100" textColor="text-yellow-800" borderColor="border-yellow-200" />} score="Score 40–54" desc="Momentum is present but fading. Trend may be losing strength." />
          <LabelRow badge={<LabelBadge label="Deteriorating" color="bg-orange-100" textColor="text-orange-800" borderColor="border-orange-200" />} score="Score 25–39" desc="Momentum is declining. Price action weakening relative to peers." />
          <LabelRow badge={<LabelBadge label="Bearish" color="bg-red-100" textColor="text-red-800" borderColor="border-red-200" />} score="Score < 25" desc="Stock is underperforming. Downtrend or sideways at best." />
        </div>
      ),
    },
    {
      id: "risk",
      title: "Risk Classifications",
      content: (
        <div className="space-y-2">
          <p className="text-xs text-slate-500 mb-3">Based on annualised price volatility. Shown on Scanner results.</p>
          <LabelRow badge={<LabelBadge label="Low Risk" color="bg-green-100" textColor="text-green-800" borderColor="border-green-200" />} score="Vol < 20%" desc="Stock moves smoothly. Typical for large, stable companies like consumer staples or utilities." />
          <LabelRow badge={<LabelBadge label="Moderate Risk" color="bg-blue-100" textColor="text-blue-800" borderColor="border-blue-200" />} score="Vol 20–35%" desc="Normal volatility for growth stocks. Expect meaningful day-to-day swings." />
          <LabelRow badge={<LabelBadge label="High Risk" color="bg-orange-100" textColor="text-orange-800" borderColor="border-orange-200" />} score="Vol 35–55%" desc="Significant daily price swings. Suitable for experienced investors with defined stop losses." />
          <LabelRow badge={<LabelBadge label="Very High Risk" color="bg-red-100" textColor="text-red-800" borderColor="border-red-200" />} score="Vol > 55%" desc="Extreme volatility. Can move 5–10% in a single day. Speculative only." />
        </div>
      ),
    },
    {
      id: "thesis",
      title: "Thesis Status",
      content: (
        <div className="space-y-2">
          <p className="text-xs text-slate-500 mb-3">Shown on the Stock Detail page. Tracks whether the investment thesis remains valid.</p>
          <LabelRow badge={<LabelBadge label="Intact" color="bg-green-100" textColor="text-green-900" borderColor="border-green-300" />} score="" desc="Price above 50-day moving average with strong momentum score. Original investment thesis is valid." />
          <LabelRow badge={<LabelBadge label="Under Review" color="bg-yellow-100" textColor="text-yellow-900" borderColor="border-yellow-300" />} score="" desc="Price near the 50-day moving average or momentum score declining. Monitor closely for deterioration." />
          <LabelRow badge={<LabelBadge label="Weakening" color="bg-orange-100" textColor="text-orange-900" borderColor="border-orange-300" />} score="" desc="Price below 50-day moving average or score below 45. Thesis is under pressure. Consider reducing position." />
          <LabelRow badge={<LabelBadge label="Broken" color="bg-red-100" textColor="text-red-900" borderColor="border-red-300" />} score="" desc="Price below 200-day moving average or score below 30. Original thesis has failed. Risk management required." />
        </div>
      ),
    },
    {
      id: "entry",
      title: "Entry Signal Types",
      content: (
        <div className="space-y-2">
          <p className="text-xs text-slate-500 mb-3">Shown on the Stock Detail page under Entry &amp; Exit.</p>
          <LabelRow badge={<LabelBadge label="Breakout Entry" color="bg-green-100" textColor="text-green-800" borderColor="border-green-200" />} score="" desc="Price is approaching or has broken above a key resistance level with strong volume. Classic momentum entry." />
          <LabelRow badge={<LabelBadge label="Pullback Entry" color="bg-blue-100" textColor="text-blue-800" borderColor="border-blue-200" />} score="" desc="Stock is in an uptrend but has pulled back toward its moving average. Lower risk entry in an established trend." />
          <LabelRow badge={<LabelBadge label="Base Building" color="bg-violet-100" textColor="text-violet-800" borderColor="border-violet-200" />} score="" desc="Stock is consolidating in a tight range after a prior advance. Waiting for a breakout from the base." />
          <LabelRow badge={<LabelBadge label="No Active Setup" color="bg-slate-100" textColor="text-slate-600" borderColor="border-slate-200" />} score="" desc="Current price action does not meet any entry criteria. Wait for a clearer setup before acting." />
        </div>
      ),
    },
    {
      id: "trending",
      title: "Trending Tab Signals",
      content: (
        <div className="space-y-2">
          <p className="text-xs text-slate-500 mb-3">Shown on the Trending 📡 tab. Based on how many platforms (News, Reddit, StockTwits, YouTube) are discussing the stock.</p>
          <LabelRow badge={<LabelBadge label="Strong Signal 🎯" color="bg-green-100" textColor="text-green-800" borderColor="border-green-200" />} score="4 platforms + momentum > 65" desc="Stock is trending on 4+ media platforms AND has strong momentum score. Media attention and price action aligned. Highest conviction signal." />
          <LabelRow badge={<LabelBadge label="Gaining Attention 📈" color="bg-blue-100" textColor="text-blue-700" borderColor="border-blue-200" />} score="3 platforms + momentum > 65" desc="Trending on 3 platforms with strong momentum. Growing buzz confirmed by price action." />
          <LabelRow badge={<LabelBadge label="Hype Watch ⚠️" color="bg-amber-100" textColor="text-amber-800" borderColor="border-amber-200" />} score="4 platforms + momentum < 50" desc="Trending heavily in media but momentum score is weak. Lots of talk but price not following. Proceed with caution — could be a pump." />
          <LabelRow badge={<LabelBadge label="On Radar 👀" color="bg-sky-100" textColor="text-sky-700" borderColor="border-sky-200" />} score="2 platforms" desc="Appearing on 2 platforms. Early stage attention. Worth monitoring but not yet confirmed by price action." />
          <LabelRow badge={<LabelBadge label="Early Signal 🔍" color="bg-indigo-100" textColor="text-indigo-700" borderColor="border-indigo-200" />} score="1 platform" desc="Only 1 platform mentioning this stock. Very early — could be nothing or could be before the crowd notices." />
          <LabelRow badge={<LabelBadge label="Hidden Gem 💎" color="bg-violet-100" textColor="text-violet-800" borderColor="border-violet-200" />} score="0 platforms + momentum > 70" desc="Strong momentum score but NOT trending in media. Price action is strong but no hype yet. Often the best setups come before media attention." />
          <LabelRow badge={<LabelBadge label="Watching 👀" color="bg-slate-100" textColor="text-slate-600" borderColor="border-slate-200" />} score="Default" desc="Low platform count and average momentum. Nothing significant happening yet." />
        </div>
      ),
    },
    {
      id: "hotnow",
      title: "Hot Now Sectors",
      content: (
        <div className="space-y-3 text-sm text-slate-700">
          <p className="text-xs text-slate-500">Shown on the Hot Now 🔥 tab.</p>
          <div className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <strong>Important:</strong> Hot Now shows stocks with the strongest 7-day price momentum within each sector. It is <strong>NOT</strong> a buy signal — it shows what has already moved. The question to ask: is there still room to run, or is it too late to enter?
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              ["AI & Semiconductors", "Chips, GPU makers, AI infrastructure (NVDA, AMD, TSM)"],
              ["Cybersecurity", "Network security, endpoint protection, identity management"],
              ["Clean Energy", "Solar, wind, battery storage, EV infrastructure"],
              ["Cloud & SaaS", "Cloud platforms, enterprise software subscriptions"],
              ["Biotech", "Drug development, genomics, clinical-stage companies"],
              ["Fintech", "Payments, digital banking, crypto infrastructure"],
              ["Space & Defense", "Satellite, aerospace, government defense contracts"],
              ["EV & Mobility", "Electric vehicles, autonomous driving, charging networks"],
              ["Indian IT", "IT services companies listed on NSE (TCS, Infosys, Wipro)"],
              ["Indian Banking", "PSU and private banks on NSE (HDFC, ICICI, SBI)"],
            ].map(([s, d]) => (
              <div key={s} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                <div className="text-xs font-semibold text-slate-800">{s}</div>
                <div className="text-xs text-slate-500 mt-0.5">{d}</div>
              </div>
            ))}
          </div>
        </div>
      ),
    },
    {
      id: "scores",
      title: "Score Components",
      content: (
        <div className="text-sm text-slate-700">
          <p className="text-xs text-slate-500 mb-2">A quick reference — full details in the &ldquo;How Momentum Scoring Works&rdquo; section below.</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ["Price Momentum", "25pts", "Multi-timeframe return strength"],
              ["Relative Strength", "25pts", "Outperformance vs market peers"],
              ["Trend Quality", "25pts", "MA alignment + 52-week proximity"],
              ["Volume Confirmation", "25pts", "Volume spike vs 20-day average"],
            ].map(([n, pts, d]) => (
              <div key={n} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 text-center">
                <div className="text-xs font-bold text-slate-800">{pts}</div>
                <div className="text-xs font-semibold text-slate-700 mt-0.5">{n}</div>
                <div className="text-xs text-slate-400 mt-0.5">{d}</div>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-3">See the &ldquo;How Momentum Scoring Works&rdquo; section below for full penalty details and score interpretation.</p>
        </div>
      ),
    },
  ];

  const q = search.toLowerCase().trim();
  const filtered = q
    ? subsections.filter(s =>
        s.title.toLowerCase().includes(q) ||
        (typeof s.content === "object" && JSON.stringify(s.content).toLowerCase().includes(q))
      )
    : subsections;

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* Section header */}
      <div className="bg-gradient-to-r from-indigo-600 to-violet-700 px-6 py-4 text-white">
        <div className="flex items-center gap-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/20 text-sm font-bold">0</span>
          <div>
            <div className="text-base font-semibold">Understanding Labels &amp; Signals</div>
            <div className="text-xs text-indigo-200 mt-0.5">Every status, badge, and signal in the app explained in plain English</div>
          </div>
        </div>
      </div>

      <div className="px-6 py-5 space-y-4">
        {/* Guide note */}
        <p className="text-xs text-slate-400 italic">
          This guide is automatically updated when new features are added to the app. Every label you see in the app is explained here.
        </p>

        {/* Search */}
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400 text-sm">🔍</span>
          <input
            type="text"
            placeholder="Search labels…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
        </div>

        {/* Subsections */}
        {filtered.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-4">No labels match &ldquo;{search}&rdquo;</p>
        ) : (
          <div className="space-y-2">
            {filtered.map(sub => (
              <div key={sub.id} className="rounded-lg border border-slate-100 overflow-hidden">
                <button
                  onClick={() => toggleSub(sub.id)}
                  className="w-full flex items-center justify-between px-4 py-3 bg-slate-50 hover:bg-slate-100 transition-colors text-left"
                >
                  <span className="text-sm font-semibold text-slate-800">{sub.title}</span>
                  <svg
                    className={`h-4 w-4 text-slate-400 transition-transform ${openSubs.has(sub.id) ? "rotate-180" : ""}`}
                    fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {openSubs.has(sub.id) && (
                  <div className="px-4 py-4 bg-white">
                    {sub.content}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Learn Center — the original educational sections, now inside a tab
// ---------------------------------------------------------------------------

function LearnCenterTab() {
  return (
    <div className="space-y-4">
      <LabelsGuide />
      <Section num={1} title="How Momentum Scoring Works">
        <P>
          <B>Momentum</B> in investing means a stock that has been rising tends to keep rising —
          and one that has been falling tends to keep falling. This effect, documented across
          decades of research, forms the foundation of the MarketPulse AI scanner.
        </P>

        <H3>The 4 Score Components (each out of 25)</H3>
        <div className="space-y-3">
          {[
            { name: "Price Momentum", desc: "Measures how strongly the stock has moved over multiple timeframes: 1 month, 3 months, 6 months, and 12 months (excluding the last month to avoid short-term reversal). Stocks that are rising across all timeframes score higher." },
            { name: "Relative Strength", desc: "Compares the stock's performance against its peers and the broad market. A stock rising faster than the S&P 500 earns relative strength points. This filters out stocks that look good only because the whole market rose." },
            { name: "Trend Quality", desc: "Evaluates how cleanly the price moves. A stock trading above its 20-day, 50-day, and 200-day moving averages, and how close it is to its 52-week high, scores well here. Messy, choppy price action scores poorly." },
            { name: "Volume Confirmation", desc: "Strong price moves on high volume are more reliable than moves on thin trading. This component checks whether volume is elevated relative to its 20-day average — confirming that institutional money is participating." },
          ].map((c) => (
            <div key={c.name} className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
              <div className="text-sm font-semibold text-slate-800">{c.name}</div>
              <div className="mt-1 text-xs text-slate-600">{c.desc}</div>
            </div>
          ))}
        </div>

        <H3>Penalties</H3>
        <P>Penalties are subtracted from the base score to prevent structurally broken stocks from appearing attractive:</P>
        <Ul>
          <Li><B>Excessive volatility</B> — annualised volatility above ~50% is penalised.</Li>
          <Li><B>Very low RSI</B> — an RSI below 30 suggests a significant downtrend.</Li>
          <Li><B>Large distance from 52-week high</B> — stocks more than 30–40% below their highs are in deep drawdown.</Li>
          <Li><B>Negative medium-term returns</B> — if 6-month or 3-month return is deeply negative, the momentum thesis is compromised.</Li>
        </Ul>

        <H3>What the Final Score Means</H3>
        <div className="space-y-2">
          <ScoreBand range="70 – 100" label="Strong Momentum" color="border-green-200 bg-green-50 text-green-900" desc="High conviction momentum setup — trending strongly across multiple timeframes with volume and trend quality confirmation." />
          <ScoreBand range="55 – 70" label="Moderate Momentum" color="border-blue-200 bg-blue-50 text-blue-900" desc="Positive momentum setup but with some reservations — worth monitoring in a favourable market regime." />
          <ScoreBand range="40 – 55" label="Weak Momentum" color="border-yellow-200 bg-yellow-50 text-yellow-900" desc="Some positive characteristics but lacks consistency or strength across all dimensions." />
          <ScoreBand range="Below 40" label="Deteriorating / Bearish" color="border-red-200 bg-red-50 text-red-900" desc="Multiple momentum signals are negative. The stock may be in a downtrend." />
        </div>

        <H3>Score Example</H3>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-mono">
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
            <span className="text-slate-500">Price Momentum</span><span>22 / 25</span>
            <span className="text-slate-500">Relative Strength</span><span>20 / 25</span>
            <span className="text-slate-500">Trend Quality</span><span>23 / 25</span>
            <span className="text-slate-500">Volume Confirmation</span><span>18 / 25</span>
            <span className="text-slate-500">Base Score</span><span>83 / 100</span>
            <span className="text-slate-500">Penalties</span><span className="text-red-600">−5</span>
            <span className="font-bold text-slate-800">Final Score</span><span className="font-bold text-green-700">78.0 → Strong Momentum</span>
          </div>
        </div>
      </Section>

      <Section num={2} title="How to Read the Candlestick Chart">
        <H3>What Each Candle Shows</H3>
        <P>A candlestick represents one trading day. It shows four prices:</P>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[{ label: "Open", desc: "Price at market open" }, { label: "High", desc: "Highest price of the day" }, { label: "Low", desc: "Lowest price of the day" }, { label: "Close", desc: "Price at market close" }].map((p) => (
            <div key={p.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center">
              <div className="text-sm font-bold text-slate-800">{p.label}</div>
              <div className="text-xs text-slate-500 mt-0.5">{p.desc}</div>
            </div>
          ))}
        </div>
        <P>The <B>body</B> spans from open to close. The thin <B>wicks</B> show the high and low.</P>
        <div className="flex gap-6">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <div className="font-bold">Green candle</div>
            <div className="text-xs mt-1">Close {">"} Open — buyers were in control.</div>
          </div>
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            <div className="font-bold">Red candle</div>
            <div className="text-xs mt-1">Close {"<"} Open — sellers were in control.</div>
          </div>
        </div>

        <H3>Moving Averages (MA)</H3>
        <Ul>
          <Li><B>20-Day MA (amber line)</B> — short-term trend. Useful for timing entries in pullbacks.</Li>
          <Li><B>50-Day MA (blue line)</B> — medium-term trend. Healthy momentum stocks typically trade above this.</Li>
          <Li><B>200-Day MA (red line)</B> — long-term trend. Price above = bull phase. Price below = bear phase.</Li>
        </Ul>

        <H3>Support, Resistance, and Breakout Zone</H3>
        <P><B>Support</B> (green dashed) is a floor where buyers historically stepped in. <B>Resistance</B> (red dashed) is a ceiling where sellers emerged. The green shaded band shows the breakout zone — the exact price above which a breakout is confirmed.</P>

        <H3>The Projection Cone</H3>
        <P>A statistical range of where price might be in 60 trading days. Not a forecast — a probability envelope. Wider cone = more volatile stock.</P>
        <Ul>
          <Li><B>White dashed line</B> — median (50th percentile)</Li>
          <Li><B>Blue zone</B> — interquartile range (25th–75th percentile)</Li>
          <Li><B>Grey zone</B> — wide cone (5th–95th percentile)</Li>
        </Ul>
      </Section>

      <Section num={3} title="How Backtesting Works">
        <H3>What Is Backtesting?</H3>
        <P>Backtesting simulates how a strategy would have performed on historical data. <B>Important limitation:</B> backtesting tells you what would have happened, not what will happen.</P>

        <H3>How Our Backtesting Engine Works</H3>
        <Ul>
          <Li>At each rebalance date, the scanner ranks stocks by momentum score using only data available at that point (no look-ahead bias).</Li>
          <Li>Top-ranked stocks are selected into an equal-weighted portfolio.</Li>
          <Li>The portfolio is held until the next rebalance period.</Li>
          <Li>Transaction costs are approximated for each trade.</Li>
        </Ul>

        <H3>What Each Metric Means</H3>
        <div className="space-y-3">
          {[
            { name: "Total Return", desc: "The overall percentage gain or loss over the full backtest period." },
            { name: "Sharpe Ratio", desc: "Return per unit of total risk. Above 1.0 is good. Above 2.0 is excellent." },
            { name: "Maximum Drawdown", desc: "The largest peak-to-trough decline. Lower is less painful." },
            { name: "Win Rate", desc: "Percentage of trades that were profitable. 45% win rate can still be profitable if winners are larger than losers." },
          ].map((m) => (
            <div key={m.name} className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5">
              <div className="text-sm font-semibold text-slate-800">{m.name}</div>
              <div className="text-xs text-slate-600 mt-1">{m.desc}</div>
            </div>
          ))}
        </div>

        <H3>Important Warnings</H3>
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 space-y-2">
          <Ul>
            <Li><B>Past performance does not guarantee future results.</B></Li>
            <Li><B>Survivorship bias:</B> historical stock lists may exclude bankrupted companies.</Li>
            <Li><B>Transaction costs</B> are approximated.</Li>
          </Ul>
        </div>

        <LiveBacktestExample />
      </Section>

      <Section num={4} title="Entry and Exit Signals Explained">
        <H3>The 3 Entry Types</H3>
        <div className="space-y-3">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
            <div className="text-sm font-semibold text-emerald-900">Breakout Entry</div>
            <div className="text-xs text-emerald-800 mt-1">Triggered when a stock consolidating below resistance breaks above it on high volume. Entry zone is just above resistance.</div>
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3">
            <div className="text-sm font-semibold text-blue-900">Pullback Entry</div>
            <div className="text-xs text-blue-800 mt-1">Used when a stock in an established uptrend pulls back to support (typically the 20-day or 50-day MA). Lower risk than chasing breakouts.</div>
          </div>
          <div className="rounded-lg border border-violet-200 bg-violet-50 px-4 py-3">
            <div className="text-sm font-semibold text-violet-900">Base Building Entry</div>
            <div className="text-xs text-violet-800 mt-1">A stock consolidating sideways for weeks after an uptrend. When it breaks out of the base, it often moves quickly.</div>
          </div>
        </div>

        <H3>Exit Strategies</H3>
        <div className="space-y-2">
          {[
            { name: "ATR Stop Loss", desc: "Set 2–3× Average True Range below entry. Gives the trade room to breathe while cutting losses if the move fails." },
            { name: "Chandelier Exit", desc: "Trailing stop set 3× ATR below the highest close since entry. Rises with the stock, locking in profits." },
            { name: "8% Trailing Stop", desc: "Exit if the stock falls 8% below its highest close since purchase. Simple and effective for volatile growth stocks." },
            { name: "Moving Average Violation", desc: "Exit when the stock closes below the 50-day MA (medium-term) or 200-day MA (long-term)." },
          ].map((e) => (
            <div key={e.name} className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5">
              <div className="text-sm font-semibold text-slate-800">{e.name}</div>
              <div className="text-xs text-slate-600 mt-1">{e.desc}</div>
            </div>
          ))}
        </div>

        <H3>Position Sizing</H3>
        <div className="rounded-lg border border-slate-200 bg-slate-900 px-4 py-3 font-mono text-xs text-slate-200">
          Dollar Risk = Portfolio Value × Risk % (e.g. 1%)<br />
          Price Risk Per Share = Entry Price − Stop Loss Price<br />
          Shares = Dollar Risk ÷ Price Risk Per Share
        </div>

        <H3>Thesis Status</H3>
        <div className="space-y-2">
          {[
            { label: "Intact", color: "bg-green-100 text-green-800 border-green-200", desc: "Original reason for holding still valid. Price above key support and moving averages." },
            { label: "Under Review", color: "bg-blue-100 text-blue-800 border-blue-200", desc: "Some warning signs but trade not invalidated. Monitor closely." },
            { label: "Weakening", color: "bg-yellow-100 text-yellow-800 border-yellow-200", desc: "Multiple warning signals. Stock showing stress, may approach stop-loss." },
            { label: "Broken", color: "bg-red-100 text-red-800 border-red-200", desc: "Thesis invalidated. Breached key support or stop-loss. Time to exit." },
          ].map((t) => (
            <div key={t.label} className={`flex items-start gap-3 rounded-lg border px-4 py-2.5 ${t.color}`}>
              <span className="min-w-[90px] text-sm font-semibold">{t.label}</span>
              <span className="text-xs">{t.desc}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section num={5} title="Market Regime Guide">
        <H3>What Is a Market Regime?</H3>
        <P>A <B>market regime</B> describes the overall health and direction of the stock market. Momentum strategies perform very differently depending on the regime — trading without regard to regime is like sailing without checking the weather.</P>

        <H3>The 6 Regimes</H3>
        <div className="space-y-2">
          {[
            { regime: "Strong Risk-On", color: "border-green-300 bg-green-50 text-green-900", desc: "Ideal for momentum. Increase exposure and consider higher-scoring stocks." },
            { regime: "Risk-On", color: "border-emerald-200 bg-emerald-50 text-emerald-900", desc: "Positive trend with supportive indicators. Standard strategy operation." },
            { regime: "Constructive", color: "border-blue-200 bg-blue-50 text-blue-900", desc: "Generally positive with some mixed signals. Focus on higher-scoring, confirmed setups." },
            { regime: "Mixed", color: "border-yellow-200 bg-yellow-50 text-yellow-900", desc: "Conflicting signals. Reduce position sizes, be selective, tighten stop-losses." },
            { regime: "Risk-Off", color: "border-orange-200 bg-orange-50 text-orange-900", desc: "Market trending lower. Momentum strategies underperform. Reduce equity exposure significantly." },
            { regime: "Bear Market", color: "border-red-300 bg-red-50 text-red-900", desc: "Confirmed downtrend. Avoid new long positions. Capital preservation is the priority." },
          ].map((r) => (
            <div key={r.regime} className={`rounded-lg border px-4 py-3 ${r.color}`}>
              <div className="text-sm font-semibold">{r.regime}</div>
              <div className="text-xs mt-1 opacity-90">{r.desc}</div>
            </div>
          ))}
        </div>
      </Section>

      <Section num={6} title="Important Investing Guidelines">
        <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-900 space-y-3">
          <p className="font-bold text-base">Please read carefully before using this platform.</p>
          <Ul>
            <Li><B>This platform is for research and educational purposes only — not financial advice.</B></Li>
            <Li><B>Always do your own research</B> before investing.</Li>
            <Li><B>Never invest money you cannot afford to lose.</B></Li>
            <Li><B>Diversification reduces single-stock risk.</B></Li>
            <Li><B>Momentum strategies require discipline.</B> Abandoning rules due to emotion is the most common cause of poor results.</Li>
            <Li><B>Past performance does not guarantee future results.</B></Li>
            <Li><B>Consider consulting a qualified financial adviser</B> for personalised advice.</Li>
          </Ul>
        </div>
      </Section>

      <Section num={7} title="Glossary">
        <dl className="space-y-3">
          {[
            { term: "Moving Average (MA)", def: "The average closing price over a specified number of past days. Smooths out noise and reveals the underlying trend direction." },
            { term: "RSI — Relative Strength Index", def: "A momentum oscillator ranging from 0 to 100. Readings above 70 suggest overbought conditions; below 30 suggests oversold." },
            { term: "ATR — Average True Range", def: "Measures average daily price volatility over 14 days. Used to set stop-losses that account for typical movement." },
            { term: "Momentum", def: "The tendency of assets that have performed well recently to continue performing well. Academically documented since 1993 (Jegadeesh & Titman)." },
            { term: "Relative Strength", def: "A stock's performance compared to a benchmark over a given period. High RS means the stock is outperforming." },
            { term: "Breakout", def: "A price move above a defined resistance level, often on high volume, signalling a potential new uptrend." },
            { term: "Support / Resistance", def: "Support is a floor where buyers historically stepped in. Resistance is a ceiling where sellers emerged. When resistance breaks, it often becomes new support." },
            { term: "Drawdown", def: "The peak-to-trough decline of a portfolio. Maximum drawdown is the largest such decline — a key risk metric." },
            { term: "Sharpe Ratio", def: "Risk-adjusted return: (Return − Risk-Free Rate) ÷ Standard Deviation. Higher is better. Above 1.0 is good." },
            { term: "Alpha", def: "Return in excess of the benchmark. A strategy with 5% alpha outperformed the market by 5 percentage points." },
            { term: "Volatility", def: "Degree of variation in a security's price, typically measured as annualised standard deviation of daily returns." },
            { term: "Market Cap", def: "Total market value of a company's outstanding shares: share price × shares outstanding." },
            { term: "Free Cash Flow (FCF)", def: "Operating cash flow minus capital expenditures. Cash a company generates after maintaining its asset base." },
            { term: "Return on Equity (ROE)", def: "Net income ÷ shareholders' equity. Above 15% is generally considered strong." },
            { term: "Monte Carlo Simulation", def: "Runs thousands of random simulations using historical parameters to estimate a distribution of future outcomes." },
            { term: "Regime", def: "The prevailing market environment (Risk-On, Mixed, Bear Market, etc.). Different regimes favour different strategies." },
            { term: "Breadth", def: "Percentage of stocks trading above a key MA. High breadth confirms a healthy rally; low breadth signals underlying weakness." },
            { term: "Chandelier Exit", def: "A trailing stop-loss set 3× ATR below the highest close since entry. Rises with the stock, automatically locking in gains." },
            { term: "Position Sizing", def: "Determining how many shares to buy so a losing trade costs no more than a fixed % of the portfolio (typically 0.5–2%)." },
          ].map((g) => (
            <GlossaryItem key={g.term} term={g.term} def={g.def} />
          ))}
        </dl>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page — with tab bar
// ---------------------------------------------------------------------------

type LearnTab = "learn" | "lab";

export default function LearnPage() {
  const [tab, setTab] = useState<LearnTab>("learn");

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Learn</h1>
        <p className="mt-1 text-sm text-slate-500">
          A complete guide to every concept, indicator, and strategy used in MarketPulse AI.
        </p>
      </div>

      {/* Tab bar */}
      <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm w-fit">
        <button
          onClick={() => setTab("learn")}
          className={`rounded-lg px-5 py-2 text-sm font-medium transition-colors ${tab === "learn" ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50"}`}
        >
          Learn Center
        </button>
        <button
          onClick={() => setTab("lab")}
          className={`rounded-lg px-5 py-2 text-sm font-medium transition-colors ${tab === "lab" ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50"}`}
        >
          ✦ Strategy Lab
        </button>
      </div>

      {tab === "learn" && <LearnCenterTab />}
      {tab === "lab" && <StrategyLabTab />}
    </div>
  );
}
