"use client";

import { useState } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";

const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface BacktestParams {
  universe: string;
  start_date: string;
  end_date: string;
  initial_capital: number;
  top_n_holdings: number;
  rebalance_frequency_days: number;
  min_score: number;
  max_stock_weight: number;
  transaction_cost_pct: number;
  slippage_pct: number;
  benchmark_ticker: string;
}

interface BacktestMetrics {
  total_return: number;
  annualized_return: number;
  benchmark_total_return: number;
  benchmark_annualized_return: number;
  excess_return: number;
  max_drawdown: number;
  sharpe_ratio: number;
  sortino_ratio: number;
  calmar_ratio: number;
  volatility_annualized: number;
  win_rate: number;
  avg_gain: number;
  avg_loss: number;
  profit_factor: number;
  num_trades: number;
  portfolio_turnover: number;
  best_month: number;
  worst_month: number;
  trading_days: number;
}

interface EquityPoint {
  date: string;
  portfolio_value: number;
  benchmark_value: number;
  drawdown: number;
}

interface TradeRecord {
  date: string;
  ticker: string;
  action: string;
  shares: number;
  price: number;
  value: number;
  cost: number;
}

interface HoldingRecord {
  ticker: string;
  weight: number;
  score: number;
  shares: number;
  value: number;
}

interface MonthlyReturn {
  year: number;
  month: number;
  portfolio_return: number;
  benchmark_return: number;
}

interface AnnualReturn {
  year: number;
  portfolio_return: number;
  benchmark_return: number;
}

interface BacktestResult {
  run_id: string;
  universe: string;
  start_date: string;
  end_date: string;
  metrics: BacktestMetrics;
  equity_curve: EquityPoint[];
  trades: TradeRecord[];
  last_holdings: HoldingRecord[];
  monthly_returns: MonthlyReturn[];
  annual_returns: AnnualReturn[];
  computed_at: string;
  duration_seconds: number;
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function fmtPct(v: number, decimals = 1): string {
  return `${(v * 100).toFixed(decimals)}%`;
}
function fmtMoney(v: number): string {
  if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (Math.abs(v) >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
}
function fmtNum(v: number, d = 2): string {
  return v.toFixed(d);
}
function pctColor(v: number): string {
  if (v > 0) return "text-green-600";
  if (v < 0) return "text-red-500";
  return "text-slate-500";
}
function actionColor(a: string): string {
  if (a === "BUY") return "text-green-600 bg-green-50";
  if (a === "SELL") return "text-red-500 bg-red-50";
  return "text-blue-600 bg-blue-50";
}
function monthName(m: number): string {
  return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1] ?? "";
}
function cellClass(v: number): string {
  if (v > 0.05) return "bg-green-600 text-white";
  if (v > 0.02) return "bg-green-400 text-white";
  if (v > 0) return "bg-green-100 text-green-900";
  if (v > -0.02) return "bg-red-100 text-red-900";
  if (v > -0.05) return "bg-red-400 text-white";
  if (v === 0) return "bg-slate-50 text-slate-400";
  return "bg-red-600 text-white";
}

function exportCsv(rows: Record<string, unknown>[], filename: string) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]).join(",");
  const lines = rows.map((r) => Object.values(r).join(","));
  const blob = new Blob([[headers, ...lines].join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// InfoTip tooltip
// ---------------------------------------------------------------------------

function InfoTip({ text }: { text: string }) {
  return (
    <span className="group relative inline-block align-middle">
      <span className="ml-1 cursor-help select-none text-xs text-slate-400 hover:text-slate-600">
        ℹ
      </span>
      <span className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 w-60 -translate-x-1/2 rounded-lg bg-slate-800 px-3 py-2 text-xs text-white opacity-0 shadow-xl transition-opacity duration-150 group-hover:opacity-100">
        {text}
        <span className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-slate-800" />
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Metric card
// ---------------------------------------------------------------------------

function MetricCard({
  label,
  value,
  sub,
  color,
  tip,
}: {
  label: string;
  value: string;
  sub?: string;
  color?: string;
  tip: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
        <InfoTip text={tip} />
      </div>
      <div className={`text-2xl font-bold ${color ?? "text-slate-800"}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-400">{sub}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Equity curve chart
// ---------------------------------------------------------------------------

function EquityChart({ curve }: { curve: EquityPoint[] }) {
  if (!curve.length) return null;
  const base_port = curve[0].portfolio_value;
  const base_bench = curve[0].benchmark_value;

  // Thin to ~200 points for performance
  const step = Math.max(1, Math.floor(curve.length / 200));
  const data = curve
    .filter((_, i) => i % step === 0 || i === curve.length - 1)
    .map((ep) => ({
      date: ep.date,
      Portfolio: +((ep.portfolio_value / base_port) * 100).toFixed(2),
      Benchmark: +((ep.benchmark_value / base_bench) * 100).toFixed(2),
      Drawdown: +(ep.drawdown * 100).toFixed(2),
    }));

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1 text-xs text-slate-400">Indexed to 100 at start</p>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={data} margin={{ left: 0, right: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 10, fill: "#94a3b8" }}
              tickLine={false}
              tickFormatter={(v: string) => {
                const d = new Date(v + "T00:00:00");
                return d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
              }}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10, fill: "#94a3b8" }}
              tickLine={false}
              axisLine={false}
              width={52}
              tickFormatter={(v: number) => `${v.toFixed(0)}`}
            />
            <Tooltip
              formatter={(v: number, name: string) => [`${v.toFixed(2)}`, name]}
              labelStyle={{ color: "#334155", fontWeight: 600, fontSize: 11 }}
              contentStyle={{ border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 11 }}
            />
            <Legend iconType="line" wrapperStyle={{ fontSize: 12 }} />
            <Line
              type="monotone"
              dataKey="Portfolio"
              stroke="#2563eb"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 3 }}
            />
            <Line
              type="monotone"
              dataKey="Benchmark"
              stroke="#94a3b8"
              strokeWidth={1.5}
              strokeDasharray="4 2"
              dot={false}
              activeDot={{ r: 3 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div>
        <p className="mb-1 text-xs text-slate-400">Drawdown from peak (%)</p>
        <ResponsiveContainer width="100%" height={100}>
          <LineChart data={data} margin={{ left: 0, right: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis dataKey="date" hide />
            <YAxis
              tick={{ fontSize: 10, fill: "#94a3b8" }}
              tickLine={false}
              axisLine={false}
              width={52}
              tickFormatter={(v: number) => `−${v.toFixed(0)}%`}
              domain={["auto", 0]}
            />
            <Tooltip
              formatter={(v: number) => [`−${v.toFixed(2)}%`, "Drawdown"]}
              contentStyle={{ border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 11 }}
            />
            <Line
              type="monotone"
              dataKey="Drawdown"
              stroke="#ef4444"
              strokeWidth={1.5}
              dot={false}
              activeDot={{ r: 3 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Monthly returns heatmap
// ---------------------------------------------------------------------------

function MonthlyHeatmap({ data }: { data: MonthlyReturn[] }) {
  const years = [...new Set(data.map((d) => d.year))].sort();
  const byKey: Record<string, number> = {};
  data.forEach((d) => {
    byKey[`${d.year}-${d.month}`] = d.portfolio_return;
  });

  if (!years.length) return null;

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr>
            <th className="py-1.5 px-2 text-left text-slate-500">Year</th>
            {Array.from({ length: 12 }, (_, i) => (
              <th key={i} className="py-1.5 px-1 text-center text-slate-500 font-normal">
                {monthName(i + 1)}
              </th>
            ))}
            <th className="py-1.5 px-2 text-right text-slate-500">Year to Date</th>
          </tr>
        </thead>
        <tbody>
          {years.map((year) => {
            const ytd = data
              .filter((d) => d.year === year && d.month > 1)
              .reduce((acc, d) => acc * (1 + d.portfolio_return), 1) - 1;
            const firstMonth = data.find((d) => d.year === year);
            const adjustedYtd = firstMonth
              ? ytd * (1 + firstMonth.portfolio_return) - firstMonth.portfolio_return
              : ytd;

            return (
              <tr key={year} className="border-t border-slate-100">
                <td className="py-1.5 px-2 font-semibold text-slate-700">{year}</td>
                {Array.from({ length: 12 }, (_, i) => {
                  const v = byKey[`${year}-${i + 1}`];
                  return (
                    <td
                      key={i}
                      className={`py-1.5 px-1 text-center rounded ${
                        v !== undefined ? cellClass(v) : "text-slate-300"
                      }`}
                    >
                      {v !== undefined ? `${(v * 100).toFixed(1)}%` : "—"}
                    </td>
                  );
                })}
                <td className={`py-1.5 px-2 text-right font-semibold ${pctColor(adjustedYtd)}`}>
                  {fmtPct(adjustedYtd)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trade log table with pagination
// ---------------------------------------------------------------------------

const TRADES_PER_PAGE = 25;

function TradeLog({ trades }: { trades: TradeRecord[] }) {
  const [page, setPage] = useState(0);
  const totalPages = Math.ceil(trades.length / TRADES_PER_PAGE);
  const pageSlice = trades.slice(
    page * TRADES_PER_PAGE,
    (page + 1) * TRADES_PER_PAGE
  );

  return (
    <div>
      <div className="overflow-hidden rounded-xl border border-slate-200">
        <table className="w-full border-collapse text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {["Date", "Ticker", "Action", "Shares", "Price", "Value", "Cost"].map(
                (h) => (
                  <th
                    key={h}
                    className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500"
                  >
                    {h}
                  </th>
                )
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pageSlice.map((t, i) => (
              <tr key={i} className="hover:bg-slate-50">
                <td className="px-3 py-2 text-slate-500">{t.date}</td>
                <td className="px-3 py-2 font-semibold text-slate-800">{t.ticker}</td>
                <td className="px-3 py-2">
                  <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${actionColor(t.action)}`}>
                    {t.action}
                  </span>
                </td>
                <td className="px-3 py-2 font-mono text-slate-700">{t.shares.toFixed(2)}</td>
                <td className="px-3 py-2 font-mono text-slate-700">${t.price.toFixed(2)}</td>
                <td className="px-3 py-2 font-mono text-slate-700">${t.value.toFixed(0)}</td>
                <td className="px-3 py-2 font-mono text-slate-400">${t.cost.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
          <span>
            {page * TRADES_PER_PAGE + 1}–{Math.min((page + 1) * TRADES_PER_PAGE, trades.length)} of{" "}
            {trades.length} trades
          </span>
          <div className="flex gap-1">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="rounded px-2 py-1 hover:bg-slate-100 disabled:opacity-40"
            >
              ← Prev
            </button>
            <button
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page === totalPages - 1}
              className="rounded px-2 py-1 hover:bg-slate-100 disabled:opacity-40"
            >
              Next →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Default params
// ---------------------------------------------------------------------------

function defaultParams(): BacktestParams {
  const today = new Date();
  const end = today.toISOString().slice(0, 10);
  const start = new Date(today.getFullYear() - 2, today.getMonth(), today.getDate())
    .toISOString()
    .slice(0, 10);
  return {
    universe: "NDX",
    start_date: start,
    end_date: end,
    initial_capital: 100000,
    top_n_holdings: 10,
    rebalance_frequency_days: 28,
    min_score: 70,
    max_stock_weight: 0.2,
    transaction_cost_pct: 0.001,
    slippage_pct: 0.0005,
    benchmark_ticker: "SPY",
  };
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function BacktestPage() {
  const [params, setParams] = useState<BacktestParams>(defaultParams());
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTradeLog, setShowTradeLog] = useState(false);

  function setP<K extends keyof BacktestParams>(key: K, val: BacktestParams[K]) {
    setParams((prev) => ({ ...prev, [key]: val }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`${BASE_URL}/api/backtest/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
        cache: "no-store",
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`${res.status}: ${txt}`);
      }
      const data: BacktestResult = await res.json();
      setResult(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const m = result?.metrics;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Backtesting Lab</h1>
        <p className="mt-1 text-sm text-slate-500">
          Simulate a momentum strategy using historical data.{" "}
          <span className="font-medium text-amber-600">
            Results are backtested — not live trading performance.
          </span>
        </p>
      </div>

      {/* Parameter form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <h2 className="mb-5 text-base font-semibold text-slate-700">Parameters</h2>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {/* Universe */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Universe</label>
            <select
              value={params.universe}
              onChange={(e) => setP("universe", e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="NDX">Nasdaq-100 (NDX)</option>
              <option value="SP500">S&amp;P 500</option>
            </select>
          </div>

          {/* Start date */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Start Date</label>
            <input
              type="date"
              value={params.start_date}
              onChange={(e) => setP("start_date", e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              required
            />
          </div>

          {/* End date */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">End Date</label>
            <input
              type="date"
              value={params.end_date}
              onChange={(e) => setP("end_date", e.target.value)}
              max={new Date().toISOString().slice(0, 10)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              required
            />
          </div>

          {/* Initial capital */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Initial Capital ($)
            </label>
            <input
              type="number"
              min={1000}
              step={1000}
              value={params.initial_capital}
              onChange={(e) => setP("initial_capital", Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          {/* Top N */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Top N Holdings
            </label>
            <input
              type="number"
              min={1}
              max={50}
              value={params.top_n_holdings}
              onChange={(e) => setP("top_n_holdings", Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          {/* Rebalance frequency */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Rebalance Every (days)
            </label>
            <input
              type="number"
              min={7}
              max={365}
              value={params.rebalance_frequency_days}
              onChange={(e) => setP("rebalance_frequency_days", Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          {/* Min score */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Min Score (0–100)
            </label>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={params.min_score}
              onChange={(e) => setP("min_score", Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          {/* Max stock weight */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Max Single Stock Weight
            </label>
            <input
              type="number"
              min={0.01}
              max={1}
              step={0.01}
              value={params.max_stock_weight}
              onChange={(e) => setP("max_stock_weight", Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          {/* Transaction cost */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Transaction Cost (e.g. 0.001 = 0.1%)
            </label>
            <input
              type="number"
              min={0}
              max={0.05}
              step={0.0001}
              value={params.transaction_cost_pct}
              onChange={(e) => setP("transaction_cost_pct", Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          {/* Slippage */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Slippage (e.g. 0.0005 = 0.05%)
            </label>
            <input
              type="number"
              min={0}
              max={0.05}
              step={0.0001}
              value={params.slippage_pct}
              onChange={(e) => setP("slippage_pct", Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          {/* Benchmark */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Benchmark Ticker
            </label>
            <input
              type="text"
              value={params.benchmark_ticker}
              onChange={(e) => setP("benchmark_ticker", e.target.value.toUpperCase())}
              placeholder="SPY"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>

        <div className="mt-6 flex items-center gap-4">
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-brand-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-700 disabled:opacity-60"
          >
            {loading ? "Running…" : "Run Backtest"}
          </button>
          {loading && (
            <p className="text-sm text-slate-400">
              Fetching data and scoring stocks — this may take 1–3 minutes…
            </p>
          )}
        </div>
      </form>

      {/* Error */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Results */}
      {result && m && (
        <div className="space-y-8">
          {/* Disclaimer + run info */}
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            ⚠ <strong>Backtested results only.</strong> Universe: {result.universe} ·
            Period: {result.start_date} → {result.end_date} · Run ID: {result.run_id} ·
            Computed in {result.duration_seconds.toFixed(1)}s
          </div>

          {/* Key metrics grid */}
          <section>
            <h2 className="mb-4 text-base font-semibold text-slate-700">Performance Metrics</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Total Return"
                value={fmtPct(m.total_return)}
                sub={`Benchmark: ${fmtPct(m.benchmark_total_return)}`}
                color={pctColor(m.total_return)}
                tip="Portfolio value at end divided by initial capital, minus 1. Gross return before taxes."
              />
              <MetricCard
                label="Annualised Return"
                value={fmtPct(m.annualized_return)}
                sub={`Benchmark: ${fmtPct(m.benchmark_annualized_return)}`}
                color={pctColor(m.annualized_return)}
                tip="Compound annual growth rate (CAGR): the constant yearly return that would produce the same total return over the period."
              />
              <MetricCard
                label="Alpha (Excess Return)"
                value={fmtPct(m.excess_return)}
                sub="vs benchmark annualised"
                color={pctColor(m.excess_return)}
                tip="Annualised portfolio return minus annualised benchmark return. Positive means the strategy outperformed buy-and-hold."
              />
              <MetricCard
                label="Max Drawdown"
                value={`−${fmtPct(m.max_drawdown)}`}
                sub="Largest peak-to-trough decline"
                color="text-red-500"
                tip="The largest peak-to-trough percentage loss over the period. Shows worst-case loss from a high point. Lower is better."
              />
              <MetricCard
                label="Sharpe Ratio"
                value={fmtNum(m.sharpe_ratio)}
                sub="Risk-free: 4.5%"
                color={m.sharpe_ratio >= 1 ? "text-green-600" : m.sharpe_ratio >= 0 ? "text-slate-700" : "text-red-500"}
                tip="(Portfolio Return − Risk-Free Rate) / Annualised Volatility. Above 1.0 is good, above 2.0 is excellent. Penalises both up and down volatility."
              />
              <MetricCard
                label="Sortino Ratio"
                value={fmtNum(m.sortino_ratio)}
                sub="Downside risk only"
                color={m.sortino_ratio >= 1 ? "text-green-600" : "text-slate-700"}
                tip="Like Sharpe but the denominator uses only downside volatility (days when return < risk-free rate). Doesn't penalise upside volatility."
              />
              <MetricCard
                label="Calmar Ratio"
                value={fmtNum(m.calmar_ratio)}
                sub="Return / Max Drawdown"
                color={m.calmar_ratio >= 1 ? "text-green-600" : "text-slate-700"}
                tip="Annualised return divided by maximum drawdown. Higher means better risk-adjusted return per unit of worst-case loss."
              />
              <MetricCard
                label="Annualised Volatility"
                value={fmtPct(m.volatility_annualized)}
                sub="Standard deviation of daily returns, annualised"
                color="text-slate-700"
                tip="Standard deviation of daily returns scaled to one year (× √252). Measures how much returns vary day to day. Lower is steadier."
              />
              <MetricCard
                label="Win Rate"
                value={fmtPct(m.win_rate)}
                sub={`${m.num_trades} total trades`}
                color={m.win_rate >= 0.5 ? "text-green-600" : "text-red-500"}
                tip="Percentage of closed stock positions (SELL trades) that were profitable, based on the difference between buy cost basis and sell price."
              />
              <MetricCard
                label="Profit Factor"
                value={fmtNum(m.profit_factor)}
                sub="Gross profit / Gross loss"
                color={m.profit_factor >= 1 ? "text-green-600" : "text-red-500"}
                tip="Total gains on winning trades divided by total losses on losing trades. Above 1.0 means profits outweigh losses. Above 2.0 is strong."
              />
              <MetricCard
                label="Best Month"
                value={fmtPct(m.best_month)}
                color="text-green-600"
                tip="Highest single-month portfolio return in the backtest period."
              />
              <MetricCard
                label="Worst Month"
                value={fmtPct(m.worst_month)}
                color="text-red-500"
                tip="Lowest single-month portfolio return in the backtest period."
              />
              <MetricCard
                label="Average Gain / Average Loss"
                value={`${fmtMoney(m.avg_gain)} / ${fmtMoney(Math.abs(m.avg_loss))}`}
                tip="Average profit per winning closed position vs. average loss per losing closed position (after transaction costs)."
              />
              <MetricCard
                label="Portfolio Turnover"
                value={fmtNum(m.portfolio_turnover, 2) + "×"}
                sub="Buy value / avg portfolio value"
                tip="Total value of buy orders divided by average portfolio value. 1× means you replaced the entire portfolio once. Higher = more trading costs."
              />
              <MetricCard
                label="Trading Days"
                value={m.trading_days.toLocaleString()}
                sub={`${m.num_trades} trades executed`}
                tip="Total number of market days in the backtest period. Rebalances occur every configured number of calendar days."
              />
            </div>
          </section>

          {/* Equity curve */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-4 text-base font-semibold text-slate-700">Equity Curve</h2>
            <EquityChart curve={result.equity_curve} />
          </section>

          {/* Annual returns */}
          {result.annual_returns.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-base font-semibold text-slate-700">Annual Returns</h2>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead className="border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Year
                      </th>
                      <th className="py-2 px-3 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Portfolio
                      </th>
                      <th className="py-2 px-3 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                        {result.metrics ? params.benchmark_ticker : "Benchmark"}
                      </th>
                      <th className="py-2 px-3 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Alpha
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.annual_returns.map((ar) => (
                      <tr key={ar.year} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-semibold text-slate-700">{ar.year}</td>
                        <td className={`py-2 px-3 text-right font-mono font-semibold ${pctColor(ar.portfolio_return)}`}>
                          {fmtPct(ar.portfolio_return)}
                        </td>
                        <td className={`py-2 px-3 text-right font-mono ${pctColor(ar.benchmark_return)}`}>
                          {fmtPct(ar.benchmark_return)}
                        </td>
                        <td className={`py-2 px-3 text-right font-mono ${pctColor(ar.portfolio_return - ar.benchmark_return)}`}>
                          {ar.portfolio_return - ar.benchmark_return > 0 ? "+" : ""}
                          {fmtPct(ar.portfolio_return - ar.benchmark_return)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Monthly heatmap */}
          {result.monthly_returns.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-base font-semibold text-slate-700">
                Monthly Returns Heatmap
              </h2>
              <MonthlyHeatmap data={result.monthly_returns} />
            </section>
          )}

          {/* Last holdings */}
          {result.last_holdings.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-700">
                  Holdings at Last Rebalance
                </h2>
                <button
                  onClick={() => exportCsv(result.last_holdings, `holdings-${result.run_id}.csv`)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Export CSV
                </button>
              </div>
              <div className="overflow-hidden rounded-lg border border-slate-100">
                <table className="w-full border-collapse text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      {["Ticker", "Weight", "Score", "Shares", "Value"].map((h) => (
                        <th
                          key={h}
                          className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.last_holdings.map((h) => (
                      <tr key={h.ticker} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-semibold text-slate-800">{h.ticker}</td>
                        <td className="px-3 py-2 font-mono text-slate-700">
                          {fmtPct(h.weight)}
                        </td>
                        <td className={`px-3 py-2 font-mono font-semibold ${
                          h.score >= 75 ? "text-green-600" : h.score >= 55 ? "text-blue-600" : "text-slate-700"
                        }`}>
                          {h.score.toFixed(1)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {h.shares.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700">
                          {fmtMoney(h.value)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Trade log */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <h2 className="text-base font-semibold text-slate-700">Trade Log</h2>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                  {result.trades.length} trades
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setShowTradeLog((v) => !v)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  {showTradeLog ? "Hide" : "Show"} Trades
                </button>
                <button
                  onClick={() => exportCsv(result.trades, `trades-${result.run_id}.csv`)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Export CSV
                </button>
              </div>
            </div>
            {showTradeLog && <TradeLog trades={result.trades} />}
          </section>
        </div>
      )}
    </div>
  );
}
