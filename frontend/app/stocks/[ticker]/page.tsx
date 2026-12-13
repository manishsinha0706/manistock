"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  api,
  fmtMarketCap,
  fmtNum,
  fmtPct,
  fmtVolume,
  scoreBadgeColor,
  scoreColor,
  riskBadgeColor,
  type EntryExitResponse,
  type FundamentalsResponse,
  type IndicatorsResponse,
  type PriceBar,
  type StockProfile,
} from "@/lib/api";

type Range = "3m" | "6m" | "1y" | "2y";

const RANGE_DAYS: Record<Range, number> = { "3m": 90, "6m": 180, "1y": 365, "2y": 730 };

// ---------------------------------------------------------------------------
// Tooltip helper
// ---------------------------------------------------------------------------

function InfoTooltip({ text }: { text: string }) {
  return (
    <span className="group relative ml-1 inline-flex cursor-help items-center">
      <span className="text-slate-400 group-hover:text-slate-600 text-xs select-none">ℹ</span>
      <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 w-52 -translate-x-1/2 rounded-md bg-slate-800 px-2.5 py-2 text-xs leading-snug text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
        {text}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Thesis status helpers
// ---------------------------------------------------------------------------

function thesisBg(color: string) {
  if (color === "green") return "bg-green-50 border-green-300 text-green-900";
  if (color === "yellow") return "bg-yellow-50 border-yellow-300 text-yellow-900";
  if (color === "orange") return "bg-orange-50 border-orange-300 text-orange-900";
  if (color === "red") return "bg-red-50 border-red-300 text-red-900";
  return "bg-slate-50 border-slate-200 text-slate-700";
}

function thesisDot(color: string) {
  if (color === "green") return "bg-green-500";
  if (color === "yellow") return "bg-yellow-400";
  if (color === "orange") return "bg-orange-500";
  if (color === "red") return "bg-red-500";
  return "bg-slate-400";
}

// ---------------------------------------------------------------------------
// Position sizing — computed client-side from $ amount to invest
// ---------------------------------------------------------------------------

interface HoldingSummary {
  ticker: string;
  shares: number;
  current_value: number;
  avg_cost: number;
}

function calcPositionSizing(
  entryPrice: number,
  invalidationPrice: number,
  amountToInvest: number,
  portfolioVal: number,
) {
  if (entryPrice <= 0) return null;
  const priceRisk = Math.max(entryPrice - invalidationPrice, 0.01);
  const suggestedShares = Math.max(0, Math.floor(amountToInvest / entryPrice));
  const dollarPosition = suggestedShares * entryPrice;
  const maxLoss = suggestedShares * priceRisk;
  const allocationPct = portfolioVal > 0 ? (dollarPosition / portfolioVal) * 100 : 0;
  return {
    entryPrice,
    invalidationPrice,
    priceRisk,
    suggestedShares,
    dollarPosition,
    maxLoss,
    allocationPct,
  };
}

// ---------------------------------------------------------------------------
// SMA helper
// ---------------------------------------------------------------------------

function computeSMA(bars: PriceBar[], period: number): { time: string; value: number }[] {
  const result: { time: string; value: number }[] = [];
  for (let i = period - 1; i < bars.length; i++) {
    const slice = bars.slice(i - period + 1, i + 1);
    const avg = slice.reduce((s, b) => s + b.close, 0) / period;
    result.push({ time: bars[i].trade_date as string, value: avg });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Projection computation — 4 methods
// ---------------------------------------------------------------------------

type TimeValue = { time: string; value: number };

interface MCResult {
  p5:  TimeValue[];
  p25: TimeValue[];
  p50: TimeValue[];
  p75: TimeValue[];
  p95: TimeValue[];
  endPrices: { p5: number; p50: number; p95: number };
}

function gaussianRandom(): number {
  const u1 = Math.random();
  const u2 = Math.random();
  return Math.sqrt(-2 * Math.log(u1 || 1e-10)) * Math.cos(2 * Math.PI * u2);
}

// SMA values aligned to a closes array: undefined for first (period−1) positions
function computeSMAAligned(closes: number[], period: number): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(closes.length).fill(undefined);
  for (let i = period - 1; i < closes.length; i++) {
    let s = 0;
    for (let j = i - period + 1; j <= i; j++) s += closes[j];
    out[i] = s / period;
  }
  return out;
}

// nDays future trading-day ISO date strings, skipping weekends
function futureTradingDates(lastDate: string, nDays: number): string[] {
  const dates: string[] = [];
  let cur = new Date(lastDate + "T00:00:00");
  for (let d = 0; d < nDays; d++) {
    do { cur = new Date(cur.getTime() + 86_400_000); } while (cur.getDay() === 0 || cur.getDay() === 6);
    dates.push(cur.toISOString().split("T")[0]);
  }
  return dates;
}

// Extract percentile curves from a dayPrices[day][sim] matrix
function extractPercentiles(dayPrices: number[][], lastClose: number, lastDate: string): MCResult {
  const nSims = dayPrices[0].length;
  const dates = futureTradingDates(lastDate, dayPrices.length);
  const p5: TimeValue[] = [{ time: lastDate, value: lastClose }];
  const p25: TimeValue[] = [{ time: lastDate, value: lastClose }];
  const p50: TimeValue[] = [{ time: lastDate, value: lastClose }];
  const p75: TimeValue[] = [{ time: lastDate, value: lastClose }];
  const p95: TimeValue[] = [{ time: lastDate, value: lastClose }];
  dayPrices.forEach((dayArr, d) => {
    const sorted = [...dayArr].sort((a, b) => a - b);
    p5.push({ time: dates[d], value: sorted[Math.floor(nSims * 0.05)] });
    p25.push({ time: dates[d], value: sorted[Math.floor(nSims * 0.25)] });
    p50.push({ time: dates[d], value: sorted[Math.floor(nSims * 0.50)] });
    p75.push({ time: dates[d], value: sorted[Math.floor(nSims * 0.75)] });
    p95.push({ time: dates[d], value: sorted[Math.floor(nSims * 0.95)] });
  });
  return {
    p5, p25, p50, p75, p95,
    endPrices: {
      p5: p5[p5.length - 1].value,
      p50: p50[p50.length - 1].value,
      p95: p95[p95.length - 1].value,
    },
  };
}

// Bootstrap 500 paths by sampling randomly with replacement from a return pool
function bootstrapFromReturns(returns: number[], lastClose: number, lastDate: string): MCResult {
  const N_SIMS = 500;
  const N_DAYS = 60;
  const dayPrices: number[][] = Array.from({ length: N_DAYS }, () => new Array(N_SIMS));
  for (let s = 0; s < N_SIMS; s++) {
    let price = lastClose;
    for (let d = 0; d < N_DAYS; d++) {
      price = price * Math.exp(returns[Math.floor(Math.random() * returns.length)]);
      dayPrices[d][s] = price;
    }
  }
  return extractPercentiles(dayPrices, lastClose, lastDate);
}

// Detect the current market regime for display
function detectRegime(bars: PriceBar[]): "Uptrend" | "Downtrend" | "Sideways" {
  const closes = bars.map(b => b.close);
  const ma50 = computeSMAAligned(closes, 50);
  const ma200 = computeSMAAligned(closes, 200);
  const last = closes[closes.length - 1];
  const m50 = ma50[ma50.length - 1];
  const m200 = ma200[ma200.length - 1];
  if (m50 != null && m200 != null) {
    if (last > m50 && m50 > m200) return "Uptrend";
    if (last < m50 && m50 < m200) return "Downtrend";
  }
  return "Sideways";
}

// Option 1 — Regime-Based Historical Bootstrap (default)
function computeRegimeProjection(bars: PriceBar[]): MCResult | null {
  if (bars.length < 20) return null;
  const closes = bars.map(b => b.close);
  const lastClose = closes[closes.length - 1];
  const lastDate = bars[bars.length - 1].trade_date as string;

  const m50 = computeSMAAligned(closes, 50)[closes.length - 1];
  const m200 = computeSMAAligned(closes, 200)[closes.length - 1];

  let regime: "uptrend" | "downtrend" | "sideways" = "sideways";
  if (m50 != null && m200 != null) {
    if (lastClose > m50 && m50 > m200) regime = "uptrend";
    else if (lastClose < m50 && m50 < m200) regime = "downtrend";
  }

  const window = bars.slice(-200);
  const winCloses = window.map(b => b.close);
  const winMA50 = computeSMAAligned(winCloses, 50);

  const returns: number[] = [];
  for (let i = 1; i < window.length; i++) {
    if (window[i - 1].close <= 0) continue;
    const logR = Math.log(window[i].close / window[i - 1].close);
    const ma = winMA50[i];
    const matches =
      regime === "sideways" ? true :
      regime === "uptrend"  ? (ma != null && window[i].close > ma) :
                              (ma != null && window[i].close < ma);
    if (matches) returns.push(logR);
  }

  // Fall back to all returns if regime filter yields too few samples
  if (returns.length < 10) {
    for (let i = 1; i < window.length; i++) {
      if (window[i - 1].close > 0) returns.push(Math.log(window[i].close / window[i - 1].close));
    }
  }
  if (returns.length < 5) return null;

  return bootstrapFromReturns(returns, lastClose, lastDate);
}

// Option 2 — Plain Bootstrap (all 200-day returns, no regime filter)
function computeBootstrapProjection(bars: PriceBar[]): MCResult | null {
  if (bars.length < 10) return null;
  const window = bars.slice(-200);
  const returns: number[] = [];
  for (let i = 1; i < window.length; i++) {
    const prev = window[i - 1].close;
    const curr = window[i].close;
    if (prev > 0 && curr > 0) returns.push(Math.log(curr / prev));
  }
  if (returns.length < 5) return null;
  const lastClose = bars[bars.length - 1].close;
  const lastDate = bars[bars.length - 1].trade_date as string;
  return bootstrapFromReturns(returns, lastClose, lastDate);
}

// Option 3 — Monte Carlo GBM (Itô-corrected drift, 500 paths)
function computeGBMProjection(bars: PriceBar[]): MCResult | null {
  if (bars.length < 10) return null;
  const recent = bars.slice(-60);
  const logReturns: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const prev = recent[i - 1].close;
    const curr = recent[i].close;
    if (prev > 0 && curr > 0) logReturns.push(Math.log(curr / prev));
  }
  if (logReturns.length < 5) return null;
  const drift = logReturns.reduce((a, b) => a + b, 0) / logReturns.length;
  const variance = logReturns.reduce((s, r) => s + (r - drift) ** 2, 0) / (logReturns.length - 1);
  const vol = Math.sqrt(variance);
  const gbmDrift = drift - 0.5 * vol * vol;
  const lastClose = bars[bars.length - 1].close;
  const lastDate = bars[bars.length - 1].trade_date as string;
  const N_SIMS = 500;
  const N_DAYS = 60;
  const dayPrices: number[][] = Array.from({ length: N_DAYS }, () => new Array(N_SIMS));
  for (let s = 0; s < N_SIMS; s++) {
    let price = lastClose;
    for (let d = 0; d < N_DAYS; d++) {
      price = price * Math.exp(gbmDrift + vol * gaussianRandom());
      dayPrices[d][s] = price;
    }
  }
  return extractPercentiles(dayPrices, lastClose, lastDate);
}

// Option 4 — Moving Average Trend Projection with Bollinger Band expansion
function computeMAProjection(bars: PriceBar[]): MCResult | null {
  if (bars.length < 25) return null;
  const ma20data = computeSMA(bars, 20);
  if (ma20data.length < 11) return null;

  // MA20 slope from last 10 days
  const recentMA = ma20data.slice(-11).map(d => d.value);
  const slope = (recentMA[recentMA.length - 1] - recentMA[0]) / 10;
  const lastMA20 = recentMA[recentMA.length - 1];

  // Bollinger Band std dev from last 20 closes for expansion width
  const last20 = bars.slice(-20).map(b => b.close);
  const avg20 = last20.reduce((a, b) => a + b, 0) / 20;
  const bbStd = Math.sqrt(last20.reduce((s, p) => s + (p - avg20) ** 2, 0) / 20);

  const lastClose = bars[bars.length - 1].close;
  const lastDate = bars[bars.length - 1].trade_date as string;
  const dates = futureTradingDates(lastDate, 60);

  const p5:  TimeValue[] = [{ time: lastDate, value: lastClose }];
  const p25: TimeValue[] = [{ time: lastDate, value: lastClose }];
  const p50: TimeValue[] = [{ time: lastDate, value: lastClose }];
  const p75: TimeValue[] = [{ time: lastDate, value: lastClose }];
  const p95: TimeValue[] = [{ time: lastDate, value: lastClose }];

  for (let d = 0; d < 60; d++) {
    const projMA = lastMA20 + slope * (d + 1);
    const expansion = 2 * bbStd * Math.sqrt((d + 1) / 20);
    // Inner cone collapses to median; outer cone shows BB expansion band
    p5.push({ time: dates[d], value: projMA - expansion });
    p25.push({ time: dates[d], value: projMA });
    p50.push({ time: dates[d], value: projMA });
    p75.push({ time: dates[d], value: projMA });
    p95.push({ time: dates[d], value: projMA + expansion });
  }

  return {
    p5, p25, p50, p75, p95,
    endPrices: {
      p5: p5[p5.length - 1].value,
      p50: p50[p50.length - 1].value,
      p95: p95[p95.length - 1].value,
    },
  };
}

// ---------------------------------------------------------------------------
// Bollinger Bands computation (20-day, ±2 standard deviations)
// ---------------------------------------------------------------------------

interface BBResult {
  upper: { time: string; value: number }[];
  lower: { time: string; value: number }[];
}

function computeBollingerBands(bars: PriceBar[], period = 20): BBResult {
  const upper: { time: string; value: number }[] = [];
  const lower: { time: string; value: number }[] = [];
  for (let i = period - 1; i < bars.length; i++) {
    const slice = bars.slice(i - period + 1, i + 1);
    const avg = slice.reduce((s, b) => s + b.close, 0) / period;
    const std = Math.sqrt(slice.reduce((s, b) => s + (b.close - avg) ** 2, 0) / period);
    upper.push({ time: bars[i].trade_date as string, value: avg + 2 * std });
    lower.push({ time: bars[i].trade_date as string, value: avg - 2 * std });
  }
  return { upper, lower };
}

// ---------------------------------------------------------------------------
// Candlestick Chart Panel
// ---------------------------------------------------------------------------

interface CandlestickChartPanelProps {
  ticker: string;
  entryExit: EntryExitResponse | null;
}

function CandlestickChartPanel({ ticker, entryExit }: CandlestickChartPanelProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<unknown>(null);
  const ma20Ref = useRef<unknown>(null);
  const ma50Ref = useRef<unknown>(null);
  const ma200Ref = useRef<unknown>(null);
  const projSeriesRef = useRef<unknown[]>([]);
  const bbUpperRef = useRef<unknown>(null);
  const bbLowerRef = useRef<unknown>(null);

  // Chart-local state — changing range only re-renders the chart, not the page
  const [bars, setBars] = useState<PriceBar[]>([]);
  const [range, setRange] = useState<Range>("1y");
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);

  const [showMa20, setShowMa20] = useState(true);
  const [showMa50, setShowMa50] = useState(true);
  const [showMa200, setShowMa200] = useState(true);
  const [showBB, setShowBB] = useState(false);
  const [showProjection, setShowProjection] = useState(false);
  const [projMethod, setProjMethod] = useState<"regime" | "bootstrap" | "gbm" | "ma">("regime");
  const [projEnd, setProjEnd] = useState<{ p5: number; p50: number; p95: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Fetch bars whenever ticker or range changes — isolated from the page
  useEffect(() => {
    setChartLoading(true);
    setChartError(null);
    api.getPrices(ticker, RANGE_DAYS[range])
      .then(r => setBars(r.bars))
      .catch(e => setChartError(e instanceof Error ? e.message : String(e)))
      .finally(() => setChartLoading(false));
  }, [ticker, range]);

  // Build chart once per bars change
  useEffect(() => {
    const container = containerRef.current;
    if (!container || bars.length === 0) return;

    let cleanup: (() => void) | undefined;

    import("lightweight-charts").then((lw) => {
      if (!containerRef.current) return;

      // Remove existing chart
      if (chartRef.current) {
        try { (chartRef.current as { remove: () => void }).remove(); } catch { /* ignore */ }
      }
      projSeriesRef.current = [];
      setProjEnd(null);

      const isMobile = window.innerWidth < 640;
      const chart = lw.createChart(containerRef.current, {
        layout: {
          background: { type: lw.ColorType.Solid, color: "#0d1117" },
          textColor: "#8b949e",
          fontSize: 11,
        },
        grid: {
          vertLines: { color: "#161b22" },
          horzLines: { color: "#161b22" },
        },
        crosshair: {
          vertLine: { color: "#444c56" },
          horzLine: { color: "#444c56" },
        },
        rightPriceScale: {
          borderColor: "#30363d",
          scaleMargins: { top: 0.06, bottom: 0.3 },
        },
        timeScale: {
          borderColor: "#30363d",
          timeVisible: false,
        },
        handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: false, vertTouchDrag: false },
        handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: { time: true, price: false } },
        width: containerRef.current.clientWidth,
        height: isMobile ? 340 : 500,
      });
      chartRef.current = chart;

      // Candlestick series
      const candleSeries = chart.addSeries(lw.CandlestickSeries, {
        upColor: "#26a69a",
        downColor: "#ef5350",
        borderUpColor: "#26a69a",
        borderDownColor: "#ef5350",
        wickUpColor: "#26a69a",
        wickDownColor: "#ef5350",
      });
      candleSeries.setData(
        bars.map((b) => ({
          time: b.trade_date as string,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );

      // Volume pane — lower 28% of chart
      const volumeSeries = chart.addSeries(lw.HistogramSeries, {
        priceFormat: { type: "volume" },
        priceScaleId: "volume",
        color: "#26a69a99",
        title: "Vol",
      });
      chart.priceScale("volume").applyOptions({
        scaleMargins: { top: 0.74, bottom: 0.01 },
        borderVisible: false,
      });
      volumeSeries.setData(
        bars.map((b, i) => ({
          time: b.trade_date as string,
          value: b.volume,
          color: i === 0 || b.close >= bars[i - 1].close ? "#26a69acc" : "#ef5350aa",
        }))
      );

      // MA series
      const ma20 = chart.addSeries(lw.LineSeries, {
        color: "#f59e0b",
        lineWidth: 1,
        title: "20-Day MA",
        visible: showMa20,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ma20.setData(computeSMA(bars, 20));
      ma20Ref.current = ma20;

      const ma50 = chart.addSeries(lw.LineSeries, {
        color: "#60a5fa",
        lineWidth: 1,
        title: "50-Day MA",
        visible: showMa50,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ma50.setData(computeSMA(bars, 50));
      ma50Ref.current = ma50;

      const ma200 = chart.addSeries(lw.LineSeries, {
        color: "#f87171",
        lineWidth: 1,
        title: "200-Day MA",
        visible: showMa200,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ma200.setData(computeSMA(bars, 200));
      ma200Ref.current = ma200;

      // Bollinger Bands (20-day, ±2 standard deviations) — dotted indigo lines
      const bb = computeBollingerBands(bars);
      const bbUp = chart.addSeries(lw.LineSeries, {
        color: "#818cf8",
        lineWidth: 1,
        lineStyle: lw.LineStyle.Dotted,
        title: "Upper BB (20,2)",
        visible: showBB,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      bbUp.setData(bb.upper);
      bbUpperRef.current = bbUp;

      const bbLo = chart.addSeries(lw.LineSeries, {
        color: "#818cf8",
        lineWidth: 1,
        lineStyle: lw.LineStyle.Dotted,
        title: "Lower BB (20,2)",
        visible: showBB,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      bbLo.setData(bb.lower);
      bbLowerRef.current = bbLo;

      // Key levels as price lines on candle series
      if (entryExit?.key_support) {
        candleSeries.createPriceLine({
          price: entryExit.key_support,
          color: "#22c55e",
          lineWidth: 1,
          lineStyle: lw.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "Support",
        });
      }
      if (entryExit?.key_resistance) {
        candleSeries.createPriceLine({
          price: entryExit.key_resistance,
          color: "#ef4444",
          lineWidth: 1,
          lineStyle: lw.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "Resistance",
        });
      }
      if (entryExit?.entries?.[0]?.invalidation) {
        candleSeries.createPriceLine({
          price: entryExit.entries[0].invalidation,
          color: "#f97316",
          lineWidth: 1,
          lineStyle: lw.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "Invalidation",
        });
      }

      // Breakout zone — shaded band between key support and key resistance
      const hasBreakout = entryExit?.entries?.some((e: { type: string }) => e.type === "Breakout");
      if (
        hasBreakout &&
        entryExit?.key_support != null &&
        entryExit?.key_resistance != null &&
        bars.length > 0
      ) {
        const firstDate = bars[0].trade_date as string;
        const lastDate = bars[bars.length - 1].trade_date as string;
        const zoneSeries = chart.addSeries(lw.AreaSeries, {
          topColor: "rgba(34, 197, 94, 0.15)",
          bottomColor: "rgba(34, 197, 94, 0.04)",
          lineColor: "rgba(34, 197, 94, 0)",
          baseValue: { type: "price", price: entryExit.key_support },
          crosshairMarkerVisible: false,
          priceLineVisible: false,
          lastValueVisible: false,
          title: "Breakout Zone",
        });
        zoneSeries.setData([
          { time: firstDate, value: entryExit.key_resistance },
          { time: lastDate, value: entryExit.key_resistance },
        ]);

        // Breakout trigger line at entry_high of first Breakout entry
        const breakoutEntry = entryExit.entries.find((e: { type: string }) => e.type === "Breakout");
        if (breakoutEntry?.entry_high) {
          candleSeries.createPriceLine({
            price: breakoutEntry.entry_high,
            color: "#22c55e",
            lineWidth: 2,
            lineStyle: lw.LineStyle.Solid,
            axisLabelVisible: true,
            title: "Breakout Trigger",
          });
        }
      }

      // Responsive resize (width + height on mobile orientation change)
      const ro = new ResizeObserver(() => {
        if (containerRef.current) {
          const mobile = window.innerWidth < 640;
          chart.applyOptions({
            width: containerRef.current.clientWidth,
            height: mobile ? 340 : 500,
          });
        }
      });
      ro.observe(containerRef.current);

      cleanup = () => {
        ro.disconnect();
        try { chart.remove(); } catch { /* ignore */ }
        chartRef.current = null;
        ma20Ref.current = null;
        ma50Ref.current = null;
        ma200Ref.current = null;
        bbUpperRef.current = null;
        bbLowerRef.current = null;
        projSeriesRef.current = [];
      };
    });

    return () => { cleanup?.(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, entryExit]);

  // MA visibility toggles — update existing series without recreating chart
  useEffect(() => {
    if (ma20Ref.current) {
      (ma20Ref.current as { applyOptions: (o: object) => void }).applyOptions({ visible: showMa20 });
    }
  }, [showMa20]);

  useEffect(() => {
    if (ma50Ref.current) {
      (ma50Ref.current as { applyOptions: (o: object) => void }).applyOptions({ visible: showMa50 });
    }
  }, [showMa50]);

  useEffect(() => {
    if (ma200Ref.current) {
      (ma200Ref.current as { applyOptions: (o: object) => void }).applyOptions({ visible: showMa200 });
    }
  }, [showMa200]);

  useEffect(() => {
    if (bbUpperRef.current) (bbUpperRef.current as { applyOptions: (o: object) => void }).applyOptions({ visible: showBB });
    if (bbLowerRef.current) (bbLowerRef.current as { applyOptions: (o: object) => void }).applyOptions({ visible: showBB });
  }, [showBB]);

  // Projection toggle — dispatches to the selected simulation method
  useEffect(() => {
    if (!chartRef.current) return;

    const chartInst = chartRef.current as { removeSeries: (s: unknown) => void };
    projSeriesRef.current.forEach((s) => { try { chartInst.removeSeries(s); } catch { /* ignore */ } });
    projSeriesRef.current = [];
    setProjEnd(null);

    if (!showProjection || bars.length < 10) return;

    import("lightweight-charts").then((lw) => {
      if (!chartRef.current) return;
      let mc: MCResult | null = null;
      if (projMethod === "regime")    mc = computeRegimeProjection(bars);
      else if (projMethod === "bootstrap") mc = computeBootstrapProjection(bars);
      else if (projMethod === "gbm")  mc = computeGBMProjection(bars);
      else                            mc = computeMAProjection(bars);
      if (!mc) return;

      type ChartAdd = { addSeries: (d: unknown, o: object) => unknown };
      type SeriesData = { setData: (d: unknown) => void };
      const chart = chartRef.current as ChartAdd;
      const anchor = mc.p50[0].value; // lastClose

      const addArea = (
        data: { time: string; value: number }[],
        topColor: string,
        bottomColor: string,
        lineColor: string,
        title: string,
      ) => {
        const s = chart.addSeries(lw.AreaSeries, {
          topColor,
          bottomColor,
          lineColor,
          lineWidth: 1,
          baseValue: { type: "price", price: anchor },
          crosshairMarkerVisible: false,
          priceLineVisible: false,
          lastValueVisible: false,
          title,
        });
        (s as SeriesData).setData(data);
        projSeriesRef.current.push(s);
      };

      // Outer cone — p5 and p95 filled from anchor (very subtle grey)
      addArea(mc.p95, "rgba(148,163,184,0.07)", "rgba(148,163,184,0.01)", "rgba(148,163,184,0)", "95th");
      addArea(mc.p5,  "rgba(148,163,184,0.01)", "rgba(148,163,184,0.07)", "rgba(148,163,184,0)", "5th");

      // Inner cone — p25 and p75 filled from anchor (slightly more visible blue)
      addArea(mc.p75, "rgba(99,102,241,0.15)", "rgba(99,102,241,0.02)", "rgba(99,102,241,0.3)", "75th");
      addArea(mc.p25, "rgba(99,102,241,0.02)", "rgba(99,102,241,0.15)", "rgba(99,102,241,0.3)", "25th");

      // Median — dashed white/grey line on top
      const medLine = chart.addSeries(lw.LineSeries, {
        color: "#e2e8f0",
        lineWidth: 1,
        lineStyle: lw.LineStyle.Dashed,
        title: "Median",
        priceLineVisible: false,
        lastValueVisible: false,
      });
      (medLine as SeriesData).setData(mc.p50);
      projSeriesRef.current.push(medLine);

      setProjEnd(mc.endPrices);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showProjection, projMethod, bars]);

  // Resize chart height when entering/exiting fullscreen
  useEffect(() => {
    if (!chartRef.current) return;
    const chart = chartRef.current as { applyOptions: (o: object) => void };
    chart.applyOptions({ height: isFullscreen ? window.innerHeight - 130 : 460 });
  }, [isFullscreen]);

  // Escape key exits fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setIsFullscreen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen]);

  // Zoom controls
  type TimeScaleApi = { options: () => { barSpacing: number }; applyOptions: (o: object) => void; fitContent: () => void };
  type ChartWithTimeScale = { timeScale: () => TimeScaleApi };

  function handleZoomIn() {
    if (!chartRef.current) return;
    const ts = (chartRef.current as ChartWithTimeScale).timeScale();
    ts.applyOptions({ barSpacing: Math.min(ts.options().barSpacing * 1.5, 50) });
  }
  function handleZoomOut() {
    if (!chartRef.current) return;
    const ts = (chartRef.current as ChartWithTimeScale).timeScale();
    ts.applyOptions({ barSpacing: Math.max(ts.options().barSpacing * 0.7, 3) });
  }
  function handleZoomReset() {
    if (!chartRef.current) return;
    (chartRef.current as ChartWithTimeScale).timeScale().fitContent();
  }

  return (
    <div className={
      isFullscreen
        ? "fixed inset-0 z-[9999] flex flex-col bg-[#0d1117] p-4 overflow-y-auto"
        : "rounded-xl border border-slate-700 bg-[#0d1117] p-4 shadow-sm"
    }>
      {/* Controls */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-300">Price Chart — Candlestick</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Range buttons */}
          {(["3m", "6m", "1y", "2y"] as Range[]).map((r) => (
            <button key={r} onClick={() => setRange(r)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                range === r ? "bg-blue-600 text-white" : "text-slate-400 hover:bg-slate-700"
              }`}>
              {r.toUpperCase()}
            </button>
          ))}
          <span className="mx-1 text-slate-600">|</span>
          {/* Zoom controls */}
          <button onClick={handleZoomIn} title="Zoom In"
            className="rounded px-2 py-1 text-xs font-medium text-slate-400 hover:bg-slate-700 hover:text-slate-200 transition-colors">
            🔍+
          </button>
          <button onClick={handleZoomOut} title="Zoom Out"
            className="rounded px-2 py-1 text-xs font-medium text-slate-400 hover:bg-slate-700 hover:text-slate-200 transition-colors">
            🔍−
          </button>
          <button onClick={handleZoomReset} title="Reset zoom"
            className="rounded px-2 py-1 text-xs font-medium text-slate-400 hover:bg-slate-700 hover:text-slate-200 transition-colors">
            ↺
          </button>
          <span className="mx-1 text-slate-600">|</span>
          {/* MA toggles */}
          {[
            { label: "20-Day MA", show: showMa20, setShow: setShowMa20, color: "#f59e0b" },
            { label: "50-Day MA", show: showMa50, setShow: setShowMa50, color: "#60a5fa" },
            { label: "200-Day MA", show: showMa200, setShow: setShowMa200, color: "#f87171" },
          ].map(({ label, show, setShow, color }) => (
            <button key={label} onClick={() => setShow(!show)}
              className={`flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-opacity ${show ? "opacity-100" : "opacity-35"}`}
              style={{ color }}>
              <span className="inline-block h-0.5 w-4 rounded" style={{ backgroundColor: color }} />
              {label}
            </button>
          ))}
          <span className="mx-1 text-slate-600">|</span>
          <button onClick={() => setShowBB(!showBB)}
            className={`flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-opacity ${showBB ? "opacity-100" : "opacity-35"}`}
            style={{ color: "#818cf8" }}>
            <span className="inline-block h-0.5 w-4 rounded" style={{ backgroundColor: "#818cf8" }} />
            Bollinger Bands
          </button>
          <button onClick={() => setShowProjection(!showProjection)}
            className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
              showProjection ? "bg-purple-700 text-white" : "text-slate-400 hover:bg-slate-700"
            }`}>
            {showProjection ? "Hide Projection" : "Show Projection"}
          </button>
          <button
            onClick={() => setIsFullscreen(!isFullscreen)}
            title={isFullscreen ? "Exit fullscreen (Esc)" : "Fullscreen"}
            className="rounded px-2 py-1 text-slate-400 hover:bg-slate-700 hover:text-slate-200 transition-colors"
          >
            {isFullscreen ? (
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M15 9h4.5M15 9V4.5M15 9l5.25-5.25M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 15h4.5M15 15v4.5M15 15l5.25 5.25" />
              </svg>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* Projection method selector — visible only when projection is active */}
      {showProjection && (
        <div className="mb-2 flex flex-wrap items-center gap-3 rounded-lg border border-slate-700 bg-slate-800/50 px-3 py-2">
          <span className="text-xs font-medium text-slate-400">Method:</span>
          <select
            value={projMethod}
            onChange={e => setProjMethod(e.target.value as "regime" | "bootstrap" | "gbm" | "ma")}
            className="rounded bg-slate-700 px-2 py-1 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-purple-500"
          >
            <option value="regime">Regime-Based Historical Simulation (default)</option>
            <option value="bootstrap">Bootstrap Simulation</option>
            <option value="gbm">Monte Carlo (GBM)</option>
            <option value="ma">Moving Average Projection</option>
          </select>
          {projMethod === "regime" && (
            <span className="text-xs text-slate-500">
              Detected:{" "}
              <span className={
                detectRegime(bars) === "Uptrend"   ? "font-medium text-green-400" :
                detectRegime(bars) === "Downtrend" ? "font-medium text-red-400"   :
                                                     "font-medium text-yellow-400"
              }>
                {detectRegime(bars)}
              </span>
            </span>
          )}
        </div>
      )}

      {/* Chart mount point */}
      {chartLoading && (
        <div className="flex items-center justify-center h-32 text-slate-500 text-sm">
          <svg className="mr-2 h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
          </svg>
          Loading chart…
        </div>
      )}
      {chartError && !chartLoading && (
        <div className="flex items-center justify-center h-20 text-red-400 text-sm">{chartError}</div>
      )}
      <div ref={containerRef} className={chartLoading || chartError ? "hidden" : ""} />

      {/* Legend row */}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-[#26a69a]" /> Up day
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-[#ef5350]" /> Down day
        </span>
        {entryExit?.key_support && <span className="text-green-500">— — Support</span>}
        {entryExit?.key_resistance && <span className="text-red-400">— — Resistance</span>}
        {entryExit?.entries?.[0]?.invalidation && <span className="text-orange-400">— — Invalidation</span>}
      </div>

      {/* Projection target prices at day 60 */}
      {showProjection && projEnd && (
        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
          <span className="text-slate-500">60-day percentiles:</span>
          <span className="font-mono font-semibold text-green-400">Bull (95th): ${projEnd.p95.toFixed(2)}</span>
          <span className="font-mono text-slate-300">Median (50th): ${projEnd.p50.toFixed(2)}</span>
          <span className="font-mono font-semibold text-red-400">Bear (5th): ${projEnd.p5.toFixed(2)}</span>
        </div>
      )}

      {/* Projection disclaimer */}
      {showProjection && (
        <p className="mt-2 text-xs italic text-slate-600">
          {projMethod === "regime" &&
            `Statistical projection using Regime-Based Historical Simulation (regime: ${detectRegime(bars)}). Samples real historical returns from matching market conditions. 500 bootstrap paths. This is a research tool, not a price forecast.`}
          {projMethod === "bootstrap" &&
            "Statistical projection using Bootstrap Simulation. Samples randomly from 200 days of actual historical daily returns. 500 bootstrap paths. This is a research tool, not a price forecast."}
          {projMethod === "gbm" &&
            "Statistical projection using Monte Carlo GBM. Assumes normally distributed returns based on 60-day historical drift and volatility. 500 simulated paths. This is a research tool, not a price forecast."}
          {projMethod === "ma" &&
            "Statistical projection using Moving Average Trend. Projects MA20 slope forward with Bollinger Band expansion. Upper/lower bounds show uncertainty range. This is a research tool, not a price forecast."}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Futures panel
// ---------------------------------------------------------------------------

const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

interface NseContract {
  expiry: string;
  futures_price: number;
  spot_price: number | null;
  basis: number | null;
  basis_pct: number | null;
  change: number;
  change_pct: number;
  open: number;
  high: number;
  low: number;
  prev_close: number;
  volume: number;
  open_interest: number;
  oi_change: number;
  oi_change_pct: number;
  lot_size: number;
  total_buy_qty: number;
  total_sell_qty: number;
}

interface IndexFuture {
  symbol: string;
  label: string;
  price: number;
  change: number;
  change_pct: number | null;
}

interface ImpliedForward {
  expiry: string;
  strike: number;
  spot: number;
  forward: number;
  premium: number;
  premium_pct: number | null;
}

interface FuturesData {
  ticker: string;
  market: string;
  type: string;
  contracts?: NseContract[];
  sector?: string;
  index_futures?: IndexFuture[];
  implied_forward?: ImpliedForward | null;
  note?: string;
}

function FuturesInlinePanel({ data, onRefresh }: { data: FuturesData; onRefresh: () => void }) {
  const isNSE = data.type === "single_stock_futures";

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-700">Futures</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {data.market === "NSE"
              ? "NSE single-stock futures chain — near, mid & far month"
              : "Index futures context + options-implied forward price"}
          </p>
        </div>
        <button onClick={onRefresh}
          className="text-xs text-slate-400 hover:text-slate-600 border border-slate-200 rounded px-2 py-1 font-medium">
          ↻ Refresh
        </button>
      </div>

      {/* ── NSE single-stock futures ── */}
      {isNSE && data.contracts && data.contracts.length > 0 && (
        <div className="space-y-3">
          {data.contracts.map((c, i) => {
            const label = i === 0 ? "Near Month" : i === 1 ? "Mid Month" : "Far Month";
            const basisPositive = (c.basis ?? 0) >= 0;
            const oiUp = c.oi_change >= 0;
            return (
              <div key={c.expiry} className="rounded-lg border border-slate-200 overflow-hidden">
                {/* Header */}
                <div className={`flex flex-wrap items-center gap-3 px-4 py-2 ${
                  i === 0 ? "bg-brand-50 border-b border-brand-100" :
                  i === 1 ? "bg-slate-50 border-b border-slate-100" : "bg-slate-50 border-b border-slate-100"
                }`}>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                    i === 0 ? "bg-brand-100 text-brand-700" : "bg-slate-200 text-slate-600"
                  }`}>{label}</span>
                  <span className="text-sm font-bold text-slate-800">Expiry: {c.expiry}</span>
                  <span className={`ml-auto text-sm font-bold font-mono ${c.change >= 0 ? "text-green-600" : "text-red-500"}`}>
                    {c.change >= 0 ? "+" : ""}{c.change_pct.toFixed(2)}%
                  </span>
                </div>

                {/* Price grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-0 divide-x divide-y divide-slate-100">
                  {[
                    { label: "Futures Price", value: `₹${c.futures_price.toLocaleString("en-IN")}`, bold: true },
                    { label: "Spot Price",    value: c.spot_price ? `₹${c.spot_price.toLocaleString("en-IN")}` : "—" },
                    {
                      label: "Basis",
                      value: c.basis != null ? `₹${c.basis >= 0 ? "+" : ""}${c.basis.toFixed(2)} (${c.basis_pct?.toFixed(2)}%)` : "—",
                      color: basisPositive ? "text-green-600" : "text-red-500",
                    },
                    { label: "Change",        value: `${c.change >= 0 ? "+" : ""}₹${c.change.toFixed(2)}`, color: c.change >= 0 ? "text-green-600" : "text-red-500" },
                    { label: "Open",          value: `₹${c.open.toLocaleString("en-IN")}` },
                    { label: "High",          value: `₹${c.high.toLocaleString("en-IN")}`, color: "text-green-700" },
                    { label: "Low",           value: `₹${c.low.toLocaleString("en-IN")}`,  color: "text-red-600" },
                    { label: "Prev Close",    value: `₹${c.prev_close.toLocaleString("en-IN")}` },
                  ].map(({ label: lbl, value, bold, color }) => (
                    <div key={lbl} className="px-3 py-2.5">
                      <div className="text-xs text-slate-400 mb-0.5">{lbl}</div>
                      <div className={`text-sm font-mono ${bold ? "font-bold text-slate-800" : "text-slate-700"} ${color ?? ""}`}>{value}</div>
                    </div>
                  ))}
                </div>

                {/* OI + Volume bar */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-0 divide-x divide-slate-100 border-t border-slate-100 bg-slate-50/50">
                  {[
                    { label: "Open Interest", value: c.open_interest.toLocaleString("en-IN"), note: `${oiUp ? "▲" : "▼"} ${Math.abs(c.oi_change).toLocaleString("en-IN")} (${c.oi_change_pct.toFixed(1)}%)`, noteColor: oiUp ? "text-green-600" : "text-red-500" },
                    { label: "Volume",        value: c.volume.toLocaleString("en-IN"), note: null },
                    { label: "Total Buy Qty", value: c.total_buy_qty.toLocaleString("en-IN"), note: null, noteColor: "text-green-600" },
                    { label: "Total Sell Qty",value: c.total_sell_qty.toLocaleString("en-IN"), note: null, noteColor: "text-red-500" },
                  ].map(({ label: lbl, value, note, noteColor }) => (
                    <div key={lbl} className="px-3 py-2">
                      <div className="text-xs text-slate-400 mb-0.5">{lbl}</div>
                      <div className="text-sm font-mono font-semibold text-slate-700">{value}</div>
                      {note && <div className={`text-xs font-medium mt-0.5 ${noteColor}`}>{note}</div>}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── US: index futures context ── */}
      {data.type === "us_context" && (
        <div className="space-y-4">
          {data.note && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-800">
              {data.note}
            </div>
          )}

          {/* Index futures */}
          {data.index_futures && data.index_futures.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
                Index Futures Context · {data.sector}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {data.index_futures.map(f => (
                  <div key={f.symbol} className="rounded-lg border border-slate-200 px-3 py-3">
                    <div className="text-xs text-slate-400 mb-1">{f.label}</div>
                    <div className="text-base font-bold font-mono text-slate-800">{f.price.toLocaleString()}</div>
                    <div className={`text-xs font-semibold mt-0.5 ${f.change >= 0 ? "text-green-600" : "text-red-500"}`}>
                      {f.change >= 0 ? "+" : ""}{f.change.toFixed(2)} ({f.change_pct != null ? (f.change_pct >= 0 ? "+" : "") + f.change_pct.toFixed(2) + "%" : "—"})
                    </div>
                    <div className="text-xs text-slate-400 mt-1 font-mono">{f.symbol}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Implied forward */}
          {data.implied_forward && (
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
                Options-Implied Forward Price · {data.implied_forward.expiry}
              </div>
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="grid grid-cols-2 sm:grid-cols-5 divide-x divide-y divide-slate-100">
                  {[
                    { label: "Spot Price",    value: `$${data.implied_forward.spot.toFixed(2)}` },
                    { label: "ATM Strike",    value: `$${data.implied_forward.strike.toFixed(2)}` },
                    { label: "Implied Forward", value: `$${data.implied_forward.forward.toFixed(2)}`, bold: true },
                    { label: "Premium",        value: `${data.implied_forward.premium >= 0 ? "+" : ""}$${data.implied_forward.premium.toFixed(2)}`, color: data.implied_forward.premium >= 0 ? "text-green-600" : "text-red-500" },
                    { label: "Premium %",      value: data.implied_forward.premium_pct != null ? `${data.implied_forward.premium_pct >= 0 ? "+" : ""}${data.implied_forward.premium_pct.toFixed(2)}%` : "—", color: (data.implied_forward.premium_pct ?? 0) >= 0 ? "text-green-600" : "text-red-500" },
                  ].map(({ label: lbl, value, bold, color }) => (
                    <div key={lbl} className="px-3 py-2.5">
                      <div className="text-xs text-slate-400 mb-0.5">{lbl}</div>
                      <div className={`text-sm font-mono ${bold ? "font-bold text-slate-800" : "text-slate-700"} ${color ?? ""}`}>{value}</div>
                    </div>
                  ))}
                </div>
                <div className="px-4 py-2 bg-slate-50 text-xs text-slate-400">
                  Derived from put-call parity using near-term ATM options. Positive premium = market pricing in upside; negative = discount.
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Options Chain Panel — isolated component so expiry changes don't re-render page
// ---------------------------------------------------------------------------

type OptionRow = { contract: string; strike: number; last: number; bid: number; ask: number; volume: number; open_interest: number; iv: number | null; itm: boolean };
type OptionsChain = { expiry: string; current_price: number; calls: OptionRow[]; puts: OptionRow[]; summary: { bias: string; bias_color: string; pc_ratio_vol: number | null; pc_ratio_oi: number | null; top_call_oi_strike: number | null; top_put_oi_strike: number | null } };

function OptionsChainPanel({ ticker, currencySymbol }: { ticker: string; currencySymbol: string }) {
  const [optionsExpiries, setOptionsExpiries] = useState<string[]>([]);
  const [optionsExpiry, setOptionsExpiry] = useState<string>("");
  const [optionsChain, setOptionsChain] = useState<OptionsChain | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(false);

  useEffect(() => {
    setOptionsExpiries([]);
    setOptionsChain(null);
    setOptionsExpiry("");
    fetch(`${BASE_URL}/api/stocks/${encodeURIComponent(ticker)}/options/expiries`)
      .then(r => r.ok ? r.json() : { expiries: [] })
      .then(d => {
        const exps: string[] = d.expiries ?? [];
        setOptionsExpiries(exps);
        if (exps.length > 0) setOptionsExpiry(exps[0]);
      })
      .catch(() => {});
  }, [ticker]);

  useEffect(() => {
    if (!optionsExpiry) return;
    setOptionsLoading(true);
    setOptionsChain(null);
    fetch(`${BASE_URL}/api/stocks/${encodeURIComponent(ticker)}/options/chain?expiry=${encodeURIComponent(optionsExpiry)}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setOptionsChain(d); })
      .catch(() => {})
      .finally(() => setOptionsLoading(false));
  }, [ticker, optionsExpiry]);

  if (!optionsLoading && !optionsChain && optionsExpiries.length === 0) return null;

  const safeBet = (row: { strike: number; iv: number | null; open_interest: number; bid: number; ask: number; itm: boolean }, current_price: number) => {
    const spread = row.ask - row.bid;
    const mid = (row.ask + row.bid) / 2 || 0.01;
    const spreadPct = spread / mid;
    const nearATM = Math.abs(row.strike - current_price) / current_price < 0.05;
    const lowIV = row.iv != null && row.iv < 60;
    const liquid = row.open_interest > 200;
    const tightSpread = spreadPct < 0.15;
    return (row.itm || nearATM) && lowIV && liquid && tightSpread;
  };

  const biasColors: Record<string, string> = {
    green: "text-green-700 bg-green-50 border-green-200",
    emerald: "text-emerald-700 bg-emerald-50 border-emerald-200",
    blue: "text-blue-700 bg-blue-50 border-blue-200",
    orange: "text-orange-700 bg-orange-50 border-orange-200",
    red: "text-red-700 bg-red-50 border-red-200",
  };

  const OptionTable = ({ rows, isCall, current_price }: { rows: OptionRow[]; isCall: boolean; current_price: number }) => (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-slate-100 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            <th className="pb-2 pr-3">Strike</th>
            <th className="pb-2 pr-3">Last</th>
            <th className="pb-2 pr-3">Bid / Ask</th>
            <th className="pb-2 pr-3">IV</th>
            <th className="pb-2 pr-3">Volume</th>
            <th className="pb-2 pr-3">OI</th>
            <th className="pb-2">Signal</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-50">
          {rows.map(row => {
            const safe = safeBet(row, current_price);
            return (
              <tr key={row.contract} className={`${row.itm ? (isCall ? "bg-green-50/40" : "bg-red-50/40") : ""}`}>
                <td className="py-1.5 pr-3 font-mono font-semibold text-slate-700">
                  {currencySymbol}{row.strike.toFixed(2)}
                  {row.itm && <span className="ml-1 text-[9px] font-bold uppercase tracking-wide text-slate-400">ITM</span>}
                </td>
                <td className="py-1.5 pr-3 font-mono text-slate-700">{row.last > 0 ? `${currencySymbol}${row.last.toFixed(2)}` : "—"}</td>
                <td className="py-1.5 pr-3 font-mono text-slate-500">
                  {row.bid > 0 || row.ask > 0 ? `${currencySymbol}${row.bid.toFixed(2)} / ${currencySymbol}${row.ask.toFixed(2)}` : "—"}
                </td>
                <td className={`py-1.5 pr-3 font-mono ${row.iv != null && row.iv > 80 ? "text-red-500" : row.iv != null && row.iv < 40 ? "text-green-600" : "text-slate-600"}`}>
                  {row.iv != null ? `${row.iv.toFixed(0)}%` : "—"}
                </td>
                <td className="py-1.5 pr-3 font-mono text-slate-500">{row.volume > 0 ? row.volume.toLocaleString() : "—"}</td>
                <td className="py-1.5 pr-3 font-mono text-slate-500">{row.open_interest > 0 ? row.open_interest.toLocaleString() : "—"}</td>
                <td className="py-1.5">
                  {safe ? (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-700">
                      ✓ Safe Bet
                    </span>
                  ) : row.iv != null && row.iv > 80 ? (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-600">
                      High Risk
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm print:hidden">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-700">Options Chain</h2>
        {optionsExpiries.length > 0 && (
          <select
            value={optionsExpiry}
            onChange={e => setOptionsExpiry(e.target.value)}
            className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 focus:outline-none"
          >
            {optionsExpiries.map(exp => (
              <option key={exp} value={exp}>{exp}</option>
            ))}
          </select>
        )}
      </div>

      {optionsLoading && (
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/>
          </svg>
          Loading options…
        </div>
      )}

      {optionsChain && !optionsLoading && (() => {
        const { calls, puts, summary, current_price } = optionsChain;
        return (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3 text-xs">
              <div className={`rounded-full border px-3 py-1 font-semibold ${biasColors[summary.bias_color] ?? "text-slate-700 bg-slate-50 border-slate-200"}`}>
                Market Bias: {summary.bias}
              </div>
              {summary.pc_ratio_vol != null && (
                <span className="text-slate-500">P/C Vol: <span className="font-mono font-semibold text-slate-700">{summary.pc_ratio_vol.toFixed(2)}</span></span>
              )}
              {summary.top_call_oi_strike != null && (
                <span className="text-slate-500">Call Wall: <span className="font-mono font-semibold text-green-700">{currencySymbol}{summary.top_call_oi_strike.toFixed(0)}</span></span>
              )}
              {summary.top_put_oi_strike != null && (
                <span className="text-slate-500">Put Wall: <span className="font-mono font-semibold text-red-600">{currencySymbol}{summary.top_put_oi_strike.toFixed(0)}</span></span>
              )}
              <span className="text-slate-400 ml-auto">
                <span className="inline-block h-2 w-2 rounded-full bg-green-100 border border-green-400 mr-1" />Safe Bet = ITM/near-ATM · low IV · liquid · tight spread
              </span>
            </div>

            <div className="grid gap-6 sm:grid-cols-2">
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-green-700">Calls</h3>
                <OptionTable rows={calls} isCall={true} current_price={current_price} />
              </div>
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-red-600">Puts</h3>
                <OptionTable rows={puts} isCall={false} current_price={current_price} />
              </div>
            </div>
          </>
        );
      })()}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

export default function StockDetailPage() {
  const { ticker } = useParams<{ ticker: string }>();

  const [profile, setProfile] = useState<StockProfile | null>(null);
  const [indicators, setIndicators] = useState<IndicatorsResponse | null>(null);
  const [entryExit, setEntryExit] = useState<EntryExitResponse | null>(null);
  const [fundamentals, setFundamentals] = useState<FundamentalsResponse | null>(null);
  const [fundLoading, setFundLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [futuresData, setFuturesData] = useState<FuturesData | null>(null);
  const [futuresLoading, setFuturesLoading] = useState(false);
  const [futuresError, setFuturesError] = useState<string | null>(null);

  // Watchlist
  const [inWatchlist, setInWatchlist] = useState(false);
  const [watchlistId, setWatchlistId] = useState<number | null>(null);
  const [watchlistLoading, setWatchlistLoading] = useState(false);

  // Collapsible sections
  const [showCalc, setShowCalc] = useState(false);
  const [showFundCalc, setShowFundCalc] = useState(false);
  const [showEECalc, setShowEECalc] = useState(false);

  // Position sizing — $ amount to invest; portfolio value from holdings
  const [amtInput, setAmtInput] = useState("5000");
  const [entryInput, setEntryInput] = useState("");
  const [stopInput, setStopInput] = useState("");
  const [holdingsPortfolioValue, setHoldingsPortfolioValue] = useState<number | null>(null);
  const [currentHolding, setCurrentHolding] = useState<HoldingSummary | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [prof, ind] = await Promise.all([
          api.getStock(ticker),
          api.getIndicators(ticker),
        ]);
        setProfile(prof);
        setIndicators(ind);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [ticker]);

  // Entry/exit and fundamentals load once per ticker (non-blocking)
  useEffect(() => {
    setFundamentals(null);
    setFundLoading(true);
    setEntryExit(null);
    Promise.all([
      api.getEntryExit(ticker).catch(() => null),
      api.getFundamentals(ticker).catch(() => null),
    ]).then(([ee, fund]) => {
      setEntryExit(ee);
      setFundamentals(fund);
      // Pre-fill position sizing inputs from signal data
      if (ee) {
        const ep = ee.entries.length > 0 ? ee.entries[0].entry_low : (ee.current_price ?? 0);
        const sp = ee.entries.length > 0 ? ee.entries[0].invalidation : ep * 0.92;
        setEntryInput(ep.toFixed(2));
        setStopInput(sp.toFixed(2));
      }
    }).finally(() => setFundLoading(false));
  }, [ticker]);

  // Fetch holdings to get portfolio value and current position in this ticker
  useEffect(() => {
    fetch(`${BASE_URL}/api/holdings`)
      .then(r => r.ok ? r.json() : [])
      .then((list: HoldingSummary[]) => {
        const total = list.reduce((s: number, h: HoldingSummary) => s + (h.current_value ?? 0), 0);
        setHoldingsPortfolioValue(total > 0 ? total : null);
        const mine = list.find(
          (h: HoldingSummary) => h.ticker.toUpperCase() === ticker.toUpperCase()
        );
        setCurrentHolding(mine ?? null);
      })
      .catch(() => {});
  }, [ticker]);

  // Watchlist status — use the DB-backed endpoint
  useEffect(() => {
    setInWatchlist(false);
    setWatchlistId(null);
    fetch(`${BASE_URL}/api/my-stocks/watchlist`)
      .then(r => r.ok ? r.json() : [])
      .then((list: { id: number; ticker: string }[]) => {
        const found = list.find(w => w.ticker.toUpperCase() === ticker.toUpperCase());
        if (found) { setInWatchlist(true); setWatchlistId(found.id); }
      })
      .catch(() => {});
  }, [ticker]);

  // Auto-load futures on mount
  useEffect(() => {
    setFuturesData(null);
    setFuturesError(null);
    setFuturesLoading(true);
    fetch(`${BASE_URL}/api/stocks/${encodeURIComponent(ticker)}/futures`)
      .then(async res => {
        if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail ?? "Failed"); }
        return res.json();
      })
      .then(d => { setFuturesData(d); })
      .catch(e => { setFuturesError(e instanceof Error ? e.message : "Futures unavailable"); })
      .finally(() => setFuturesLoading(false));
  }, [ticker]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-slate-400">
        Loading {ticker}…
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        {error}
      </div>
    );
  }

  if (!profile || !indicators) return null;

  const latestClose = entryExit?.current_price ?? null;
  const currency = (profile.ticker.endsWith(".NS") || profile.ticker.endsWith(".BO")) ? "INR" : "USD";
  const currencySymbol = currency === "INR" ? "₹" : "$";

  // Position sizing (client-side)
  const amountToInvest = Math.max(parseFloat(amtInput) || 5_000, 1);
  const entryPriceVal = parseFloat(entryInput) || 0;
  const stopPriceVal = parseFloat(stopInput) || 0;
  const portfolioVal = holdingsPortfolioValue ?? 0;
  const ps = entryPriceVal > 0
    ? calcPositionSizing(entryPriceVal, stopPriceVal, amountToInvest, portfolioVal)
    : null;

  return (
    <div className="space-y-6">
      {/* Breadcrumb + PDF button */}
      <div className="flex items-center justify-between print:hidden">
        <nav className="text-sm text-slate-400">
          <Link href="/" className="hover:text-slate-600">Scanner</Link>{" "}
          / <span className="text-slate-700 font-medium">{ticker}</span>
        </nav>
        <button
          onClick={() => window.print()}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-50 hover:text-slate-800 transition-colors"
        >
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
          </svg>
          Download PDF
        </button>
      </div>
      {/* Print-only header */}
      <div className="hidden print:block text-xs text-slate-400 mb-2">
        MarketPulse AI · {ticker} · {new Date().toLocaleDateString()}
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-800">{profile.ticker}</h1>
          <p className="mt-1 text-lg text-slate-500">{profile.company_name}</p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className="rounded bg-slate-100 px-2 py-1 text-slate-600">
              {profile.exchange}
            </span>
            {profile.sector && (
              <span className="rounded bg-slate-100 px-2 py-1 text-slate-600">
                {profile.sector}
              </span>
            )}
            {profile.industry && (
              <span className="rounded bg-slate-100 px-2 py-1 text-slate-600">
                {profile.industry}
              </span>
            )}
            <span className="rounded bg-slate-100 px-2 py-1 text-slate-600">
              Market Cap: {fmtMarketCap(profile.market_cap, currency)}
            </span>
          </div>
        </div>

        <div className="text-right">
          <div className="text-3xl font-bold font-mono text-slate-800">
            {latestClose != null ? `${currencySymbol}${fmtNum(latestClose, 2)}` : "—"}
          </div>
          <div className={`mt-1 text-2xl font-bold ${scoreColor(indicators.final_score)}`}>
            Score: {indicators.final_score.toFixed(1)}
          </div>
          <div className="mt-1 flex justify-end gap-2">
            <span
              className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${scoreBadgeColor(indicators.momentum_classification)}`}
            >
              {indicators.momentum_classification}
            </span>
            <span
              className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${riskBadgeColor(indicators.risk_classification)}`}
            >
              {indicators.risk_classification} Risk
            </span>
          </div>
          {/* Watchlist button */}
          <button
            disabled={watchlistLoading}
            onClick={async () => {
              setWatchlistLoading(true);
              try {
                if (inWatchlist && watchlistId != null) {
                  const r = await fetch(`${BASE_URL}/api/my-stocks/watchlist/${watchlistId}`, { method: "DELETE" });
                  if (r.ok || r.status === 204) { setInWatchlist(false); setWatchlistId(null); }
                } else {
                  const country = (ticker.endsWith(".NS") || ticker.endsWith(".BO")) ? "IN" : "US";
                  const r = await fetch(`${BASE_URL}/api/my-stocks/watchlist`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      country,
                      ticker,
                      company_name: profile.company_name,
                      target_entry: entryExit?.entries?.[0]?.entry_low ?? null,
                      invalidation: entryExit?.entries?.[0]?.invalidation ?? null,
                    }),
                  });
                  if (r.ok || r.status === 201) {
                    const data = await r.json();
                    setInWatchlist(true);
                    setWatchlistId(data.id);
                  }
                }
              } catch { /* silent */ } finally {
                setWatchlistLoading(false);
              }
            }}
            className={`mt-3 flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors print:hidden ${
              inWatchlist
                ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            <svg className="h-3.5 w-3.5" fill={inWatchlist ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
            </svg>
            {inWatchlist ? "In Watchlist" : "Add to Watchlist"}
          </button>
        </div>
      </div>

      {/* ── Thesis Status card ────────────────────────────────────────────── */}
      {entryExit && (
        <div
          className={`rounded-xl border px-5 py-4 ${thesisBg(entryExit.thesis_color)}`}
        >
          <div className="flex items-center gap-3">
            <span
              className={`inline-block h-3 w-3 flex-shrink-0 rounded-full ${thesisDot(entryExit.thesis_color)}`}
            />
            <div>
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                Trade Thesis:&nbsp;
                <span className="font-bold">{entryExit.thesis_status}</span>
                <InfoTooltip text="Thesis status combines price position relative to key moving averages with the overall momentum score." />
              </div>
              <p className="mt-0.5 text-xs leading-relaxed opacity-80">
                {entryExit.thesis_description}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── Candlestick Chart ─────────────────────────────────────────────── */}
      <CandlestickChartPanel
        ticker={ticker}
        entryExit={entryExit}
      />

      {/* ── Technical score methodology (collapsible) ─────────────────────── */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <button
          onClick={() => setShowCalc((v) => !v)}
          className="flex w-full items-center justify-between px-6 py-4 text-left text-sm font-medium text-slate-600 hover:bg-slate-50"
        >
          <span>How is the momentum score calculated?</span>
          <span className="text-slate-400">{showCalc ? "▲" : "▼"}</span>
        </button>

        {showCalc && (
          <div className="border-t border-slate-100 px-6 pb-6 pt-4">
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-green-700">
                  Price Momentum · 0–25 pts
                </h3>
                <p className="text-sm text-slate-600">
                  A weighted blend of recent price performance: 1-month return (30%),
                  3-month (25%), 6-month (25%), and 12-month excluding the last month
                  (20%). The combined return is normalised to a 0–25 scale.
                </p>
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-blue-700">
                  Relative Strength · 0–25 pts
                </h3>
                <p className="text-sm text-slate-600">
                  Derived from RSI-14 (Wilder's smoothed relative strength index). RSI
                  &lt; 30 scores 5, RSI 30–50 scores 10, RSI 50–70 scales linearly up
                  to 25, and RSI &gt; 70 is slightly discounted at 22.
                </p>
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-indigo-700">
                  Trend Quality · 0–25 pts
                </h3>
                <p className="text-sm text-slate-600">
                  Four additive checks: MA50 &gt; MA200 (golden cross, +8 pts), MA20
                  &gt; MA50 (short-term uptrend, +7 pts), price within 10% of 52-week
                  high (+5 pts), and within 25% of 52-week high (+5 pts).
                </p>
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-purple-700">
                  Volume Confirmation · 0–25 pts
                </h3>
                <p className="text-sm text-slate-600">
                  Today's volume relative to the 20-day average. Relative volume ≥2×
                  scores 25, ≥1.5× scores 20, ≥1× scores 15, ≥0.7× scores 10, below
                  that scores 5.
                </p>
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-red-600">
                  Penalties (subtracted from base score)
                </h3>
                <ul className="mt-1 space-y-0.5 text-sm text-slate-600">
                  <li>• Price below 200-day moving average: <span className="font-mono text-red-500">−8</span></li>
                  <li>• RSI above 80 (extremely overbought): <span className="font-mono text-red-500">−5</span></li>
                  <li>• More than 30% below 52-week high: <span className="font-mono text-red-500">−6</span></li>
                  <li>• Recent drawdown worse than −10%: <span className="font-mono text-red-500">−7</span></li>
                  <li>• Annualised volatility above 60%: <span className="font-mono text-red-500">−4</span></li>
                </ul>
                <p className="mt-1.5 text-xs text-slate-400">
                  Final score = base score − penalties, clamped 0–100.
                </p>
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Composite Score
                </h3>
                <p className="text-sm text-slate-600">
                  Final = 75% technical score + 25% fundamental score. Fundamental
                  defaults to 50 (neutral) when not loaded.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Metrics grid ───────────────────────────────────────────────────── */}
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {/* Score breakdown */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-base font-semibold text-slate-700">Score Breakdown</h2>
          <div className="space-y-3">
            {[
              { label: "Price Momentum", value: indicators.price_momentum_score, max: 25, color: "bg-green-500" },
              { label: "Relative Strength", value: indicators.relative_strength_score, max: 25, color: "bg-blue-500" },
              { label: "Trend Quality", value: indicators.trend_quality_score, max: 25, color: "bg-indigo-500" },
              { label: "Volume Confirmation", value: indicators.volume_confirmation_score, max: 25, color: "bg-purple-500" },
            ].map(({ label, value, max, color }) => (
              <div key={label}>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-600">{label}</span>
                  <span className="font-mono font-semibold">
                    {value.toFixed(1)} / {max}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100">
                  <div
                    className={`h-2 rounded-full ${color}`}
                    style={{ width: `${(value / max) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 border-t border-slate-100 pt-4">
            <div className="flex justify-between text-sm">
              <span className="text-slate-500">Base score</span>
              <span className="font-semibold">{indicators.base_score.toFixed(1)}</span>
            </div>
            {indicators.penalties.map((p) => (
              <div key={p.name} className="mt-1 flex justify-between text-xs">
                <span className="text-red-500">✕ {p.name.replace(/_/g, " ")}</span>
                <span className="font-mono text-red-500">{p.value}</span>
              </div>
            ))}
            <div className="mt-2 flex justify-between border-t border-slate-100 pt-2 text-sm font-bold">
              <span>Final score</span>
              <span className={scoreColor(indicators.final_score)}>
                {indicators.final_score.toFixed(1)}
              </span>
            </div>
          </div>
        </div>

        {/* Returns */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-base font-semibold text-slate-700">Period Returns</h2>
          <div className="space-y-3">
            {[
              { label: "1 Month", value: indicators.return_1m },
              { label: "3 Months", value: indicators.return_3m },
              { label: "6 Months", value: indicators.return_6m },
              { label: "12 Months (ex last month)", value: indicators.return_12m_ex_last_month },
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between text-sm">
                <span className="text-slate-500">{label}</span>
                <span
                  className={`font-mono font-semibold ${
                    value != null && value > 0
                      ? "text-green-600"
                      : value != null && value < 0
                        ? "text-red-500"
                        : "text-slate-400"
                  }`}
                >
                  {fmtPct(value)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Technical indicators */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-base font-semibold text-slate-700">Technical Indicators</h2>
          <div className="space-y-2 text-sm">
            {[
              { label: "20-Day Moving Average", value: indicators.ma_20 != null ? `$${fmtNum(indicators.ma_20, 2)}` : "—" },
              { label: "50-Day Moving Average", value: indicators.ma_50 != null ? `$${fmtNum(indicators.ma_50, 2)}` : "—" },
              { label: "200-Day Moving Average", value: indicators.ma_200 != null ? `$${fmtNum(indicators.ma_200, 2)}` : "—" },
              { label: "Relative Strength Index (14-Day)", value: fmtNum(indicators.rsi_14) },
              { label: "Percent Below 52-Week High", value: indicators.pct_below_52w_high != null ? `${fmtNum(indicators.pct_below_52w_high)}%` : "—" },
              { label: "Average Volume (20-Day)", value: fmtVolume(indicators.avg_volume_20d) },
              { label: "Relative Volume", value: fmtNum(indicators.relative_volume, 2) + "×" },
              { label: "Annualised Volatility", value: indicators.volatility_annualized != null ? `${fmtNum(indicators.volatility_annualized)}%` : "—" },
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between">
                <span className="text-slate-500">{label}</span>
                <span className="font-mono text-slate-800">{value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Entry Opportunities ───────────────────────────────────────────── */}
      {entryExit && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-700 flex items-center">
              Entry Opportunities
              <InfoTooltip text="Active entry setups identified from price structure, moving averages, and RSI. Only setups meeting all conditions are shown." />
            </h2>
            {entryExit.atr_14 && (
              <span className="text-xs text-slate-400">
                Average True Range (14-Day): ${entryExit.atr_14.toFixed(2)}
                {entryExit.atr_pct != null && ` · ${entryExit.atr_pct.toFixed(1)}%`}
              </span>
            )}
          </div>

          {entryExit.entries.length === 0 ? (
            <p className="text-sm text-slate-500 italic">
              No active entry setups detected at current price levels. The stock may be extended, in a downtrend, or between patterns.
            </p>
          ) : (
            <div className="space-y-4">
              {entryExit.entries.map((entry, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-slate-100 bg-slate-50 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className="inline-block rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                        {entry.type}
                      </span>
                      <p className="mt-1 text-sm text-slate-600">{entry.description}</p>
                    </div>
                    {entry.risk_pct != null && (
                      <span className="text-xs text-slate-500">
                        Risk to invalidation:&nbsp;
                        <span className="font-semibold text-orange-600">{entry.risk_pct.toFixed(1)}%</span>
                      </span>
                    )}
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="block text-slate-400">Entry Range</span>
                      <span className="font-mono font-semibold text-slate-800">
                        ${entry.entry_low.toFixed(2)} – ${entry.entry_high.toFixed(2)}
                      </span>
                    </div>
                    <div>
                      <span className="flex items-center text-slate-400">
                        Invalidation
                        <InfoTooltip text="The price level at which this entry thesis is invalidated and a stop loss should trigger." />
                      </span>
                      <span className="font-mono font-semibold text-orange-600">
                        ${entry.invalidation.toFixed(2)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-slate-400">Pattern</span>
                      <span className="font-semibold text-slate-700">{entry.type}</span>
                    </div>
                  </div>

                  <ul className="mt-3 space-y-0.5">
                    {entry.conditions.map((c, ci) => (
                      <li key={ci} className="flex items-start gap-1.5 text-xs text-slate-500">
                        <span className="mt-0.5 text-green-500">✓</span>
                        {c}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {/* Key levels */}
          <div className="mt-4 border-t border-slate-100 pt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            {[
              { label: "Key Resistance", value: entryExit.key_resistance, color: "text-red-600", tip: "Nearest swing high or 52-week high acting as overhead resistance." },
              { label: "Key Support", value: entryExit.key_support, color: "text-green-600", tip: "Nearest swing low or 52-week low acting as a floor." },
              { label: "52-Week High", value: entryExit.high_52w, color: "text-slate-700", tip: "Highest price reached over the past 52 weeks." },
              { label: "52-Week Low", value: entryExit.low_52w, color: "text-slate-700", tip: "Lowest price reached over the past 52 weeks." },
            ].map(({ label, value, color, tip }) => (
              <div key={label}>
                <span className="flex items-center text-slate-400">
                  {label}
                  <InfoTooltip text={tip} />
                </span>
                <span className={`font-mono font-semibold ${color}`}>
                  {value != null ? `$${value.toFixed(2)}` : "—"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Position Sizing Calculator ────────────────────────────────────── */}
      {entryExit && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-1 text-base font-semibold text-slate-700 flex items-center">
            Position Sizing Calculator
            <InfoTooltip text="Enter how much you want to put into this trade. Entry and stop-loss are pre-filled from signal analysis — edit to override." />
          </h2>
          <p className="mb-4 text-xs text-amber-700 bg-amber-50 rounded px-2 py-1 inline-block border border-amber-100">
            Model calculation only — not personalised financial advice. Consult a financial professional before trading.
          </p>

          {/* Current holding badge — only shown when ticker is in holdings */}
          {currentHolding && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-green-100 bg-green-50 px-3 py-2 text-xs text-green-800">
              <span>Already holding <span className="font-mono font-semibold">{currentHolding.shares}</span> shares · current value <span className="font-mono font-semibold">{currencySymbol}{currentHolding.current_value.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span></span>
            </div>
          )}

          {/* Input row: amount + editable entry/stop */}
          <div className="mb-5 grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Amount to invest ({currency})
                <InfoTooltip text="How much capital you want to put into this trade." />
              </label>
              <input
                type="number"
                min={100}
                step={500}
                value={amtInput}
                onChange={(e) => setAmtInput(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Entry price
                <InfoTooltip text="Pre-filled from signal analysis. Edit to use your actual entry." />
              </label>
              <input
                type="number"
                min={0.01}
                step={0.01}
                value={entryInput}
                onChange={(e) => setEntryInput(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Stop-loss
                <InfoTooltip text="Pre-filled from invalidation level. Edit to use your own stop." />
              </label>
              <input
                type="number"
                min={0.01}
                step={0.01}
                value={stopInput}
                onChange={(e) => setStopInput(e.target.value)}
                className="w-full rounded-md border border-red-200 px-3 py-2 text-sm font-mono text-red-700 focus:border-red-400 focus:outline-none focus:ring-1 focus:ring-red-300"
              />
            </div>
          </div>

          {/* Output grid */}
          {ps && (
          <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 lg:grid-cols-5">
            {([
              {
                label: "Shares to Buy",
                value: ps.suggestedShares.toLocaleString(),
                emphasis: true,
                color: "text-slate-800",
                tip: "Amount ÷ entry price, rounded down to whole shares",
              },
              {
                label: "Total Cost",
                value: `${currencySymbol}${ps.dollarPosition.toLocaleString(undefined, { maximumFractionDigits: 0 })}`,
                emphasis: true,
                color: "text-slate-800",
                tip: "Shares × entry price",
              },
              {
                label: "Max Loss if Stop Hit",
                value: `${currencySymbol}${ps.maxLoss.toLocaleString(undefined, { maximumFractionDigits: 0 })}`,
                emphasis: false,
                color: "text-red-600",
                tip: "Shares × (entry − stop) — worst-case dollar loss if the trade goes wrong",
              },
              ...(portfolioVal > 0 ? [
                {
                  label: "Portfolio Risk",
                  value: `${((ps.maxLoss / portfolioVal) * 100).toFixed(2)}%`,
                  emphasis: false,
                  color: (ps.maxLoss / portfolioVal) > 0.02 ? "text-red-600" : "text-slate-700",
                  tip: "Max loss as % of your holdings portfolio — keep under 1–2% per trade",
                },
                {
                  label: "Portfolio Allocation",
                  value: `${ps.allocationPct.toFixed(1)}%`,
                  emphasis: false,
                  color: "text-slate-700",
                  tip: "Total cost as % of your holdings portfolio value",
                },
              ] : []),
            ] as {label: string; value: string; emphasis: boolean; color: string; tip: string}[]).map(({ label, value, emphasis, color, tip }) => (
              <div key={label} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                <span className="flex items-center text-xs text-slate-500">
                  {label}
                  <InfoTooltip text={tip} />
                </span>
                <span className={`mt-1 block font-mono ${emphasis ? "text-xl font-bold" : "text-base font-semibold"} ${color}`}>
                  {value}
                </span>
              </div>
            ))}
          </div>
          )}
        </div>
      )}

      {/* ── Exit Levels ───────────────────────────────────────────────────── */}
      {entryExit && Object.keys(entryExit.exit_levels).length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-base font-semibold text-slate-700 flex items-center">
            Exit Levels
            <InfoTooltip text="Four different exit strategies at different distances from current price. Use as a reference — actual exit depends on your entry point and risk tolerance." />
          </h2>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                key: "atr_stop" as const,
                label: "ATR Stop Loss",
                color: "border-red-200 bg-red-50",
                labelColor: "text-red-700",
                tip: "Current price minus 2× the 14-day Average True Range. The tightest stop — use for initial risk control.",
              },
              {
                key: "chandelier_exit" as const,
                label: "Chandelier Exit",
                color: "border-orange-200 bg-orange-50",
                labelColor: "text-orange-700",
                tip: "22-day highest high minus 3× ATR. A trailing stop that ratchets up with the price — popular with trend followers.",
              },
              {
                key: "trailing_stop_8pct" as const,
                label: "8% Trailing Stop",
                color: "border-yellow-200 bg-yellow-50",
                labelColor: "text-yellow-700",
                tip: "8% below the current price. A simple trailing stop that gives the position room to breathe.",
              },
              {
                key: "ma50_violation" as const,
                label: "50-Day MA Violation",
                color: "border-slate-200 bg-slate-50",
                labelColor: "text-slate-600",
                tip: "Exit if price closes below the 50-day moving average. A trend-based exit — signals a potential regime change.",
              },
            ].map(({ key, label, color, labelColor, tip }) => {
              const level = entryExit.exit_levels[key];
              if (!level) return null;
              return (
                <div key={key} className={`rounded-lg border p-4 ${color}`}>
                  <span className={`flex items-center text-xs font-semibold ${labelColor}`}>
                    {label}
                    <InfoTooltip text={tip} />
                  </span>
                  <div className="mt-2">
                    <span className="block font-mono text-xl font-bold text-slate-800">
                      {level.price != null ? `$${level.price.toFixed(2)}` : "—"}
                    </span>
                    {level.pct_from_current != null && (
                      <span className="text-xs text-slate-500">
                        {level.pct_from_current.toFixed(1)}% from current price
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-xs leading-snug text-slate-500">
                    {level.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Entry & Exit methodology (collapsible) ───────────────────────── */}
      {entryExit && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <button
            onClick={() => setShowEECalc((v) => !v)}
            className="flex w-full items-center justify-between px-6 py-4 text-left text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            <span>How are Entry & Exit levels calculated?</span>
            <span className="text-slate-400">{showEECalc ? "▲" : "▼"}</span>
          </button>

          {showEECalc && (
            <div className="border-t border-slate-100 px-6 pb-6 pt-4">
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-blue-700">
                    Average True Range (ATR)
                  </h3>
                  <p className="text-sm text-slate-600">
                    ATR measures daily price volatility. True range is the maximum of:
                    today's high minus low, today's high minus yesterday's close, and
                    today's low minus yesterday's close. The 14-day ATR uses Wilder's
                    exponential smoothing. ATR-based stops adapt automatically to each
                    stock's volatility.
                  </p>
                </div>
                <div>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-orange-700">
                    Chandelier Exit
                  </h3>
                  <p className="text-sm text-slate-600">
                    Developed by Chuck LeBeau. Formula: 22-day highest high − (3 × ATR).
                    As price rises, the highest high rises with it, creating a trailing
                    stop that rises but never falls. It exits only when a meaningful
                    pullback relative to the stock's own volatility occurs.
                  </p>
                </div>
                <div>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-green-700">
                    Position Sizing Formula
                  </h3>
                  <p className="text-sm text-slate-600">
                    Dollar risk = portfolio value × risk percent. Shares = dollar
                    risk ÷ (entry − invalidation). Capped at 20% of portfolio by value
                    (concentration limit). This keeps your loss bounded regardless of
                    how many shares you buy.
                  </p>
                </div>
                <div>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Thesis Status
                  </h3>
                  <p className="text-sm text-slate-600">
                    <span className="font-semibold text-green-700">Intact</span>: price
                    above 50-day MA, score &gt; 60.&nbsp;
                    <span className="font-semibold text-yellow-700">Under Review</span>:
                    near 50-day MA or score 45–60.&nbsp;
                    <span className="font-semibold text-orange-700">Weakening</span>: below
                    50-day MA, score 30–45.&nbsp;
                    <span className="font-semibold text-red-600">Broken</span>: below
                    200-day MA, score &lt; 30.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Fundamentals section ─────────────────────────────────────────── */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-700">Fundamentals</h2>
          {fundamentals && !fundamentals.is_estimated && (
            <span className="text-xs text-slate-400">
              Source: {fundamentals.source.toUpperCase()} ·{" "}
              {fundamentals.income_statement.period ?? fundamentals.as_of}
              {fundamentals.cached && " · Cached"}
            </span>
          )}
          {fundamentals?.is_estimated && (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
              Estimated — limited data available
            </span>
          )}
        </div>

        {/* Not yet loaded (shouldn't normally be visible — auto-fetches on load) */}
        {!fundamentals && !fundLoading && (
          <p className="py-4 text-sm text-slate-400 italic">
            Fundamental data unavailable for this ticker.
          </p>
        )}

        {/* Loading spinner */}
        {fundLoading && (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
            </svg>
            Fetching fundamental data…
          </div>
        )}

        {/* Loaded */}
        {fundamentals && (
          <>
            {/* Score pillars */}
            <div className="mb-5 space-y-3">
              {[
                { label: "Overall Fundamental Score", value: fundamentals.overall_score, max: 100, color: "bg-slate-700", tip: "Weighted composite of all four fundamental pillars (0–100)." },
                { label: "Growth", value: fundamentals.growth_score, max: 25, color: "bg-emerald-500", tip: "Revenue and EPS year-over-year growth rates (0–25 pts)." },
                { label: "Profitability", value: fundamentals.profitability_score, max: 25, color: "bg-blue-500", tip: "Gross margin, operating margin, return on equity, and free cash flow generation (0–25 pts)." },
                { label: "Balance Sheet", value: fundamentals.balance_sheet_score, max: 25, color: "bg-violet-500", tip: "Current ratio, debt to equity ratio, and interest coverage (0–25 pts)." },
                { label: "Valuation", value: fundamentals.valuation_score, max: 25, color: "bg-orange-500", tip: "Price to earnings, price to sales, and price to book vs sector medians (0–25 pts)." },
              ].map(({ label, value, max, color, tip }) => (
                <div key={label}>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="flex items-center text-slate-600">
                      {label}
                      <InfoTooltip text={tip} />
                    </span>
                    <span className="font-mono font-semibold">
                      {value.toFixed(1)} / {max}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100">
                    <div
                      className={`h-2 rounded-full ${color}`}
                      style={{ width: `${(value / max) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Key metrics table */}
            {!fundamentals.is_estimated && (
              <div className="mb-5 border-t border-slate-100 pt-5">
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Key Metrics
                </h3>
                <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
                  {[
                    { label: "Price to Earnings Ratio", value: fundamentals.key_metrics.pe_ratio?.toFixed(1), tip: "Stock price divided by trailing twelve-month earnings per share." },
                    { label: "Price to Sales Ratio", value: fundamentals.key_metrics.ps_ratio?.toFixed(1), tip: "Market capitalisation divided by trailing twelve-month revenue." },
                    { label: "Price to Book Ratio", value: fundamentals.key_metrics.pb_ratio?.toFixed(1), tip: "Market price per share divided by book value per share." },
                    { label: "Enterprise Value to EBITDA", value: fundamentals.key_metrics.ev_ebitda?.toFixed(1), tip: "Enterprise value divided by earnings before interest, taxes, depreciation, and amortisation." },
                    { label: "Return on Equity", value: fundamentals.key_metrics.roe != null ? `${(fundamentals.key_metrics.roe * 100).toFixed(1)}%` : null, tip: "Net income divided by shareholder equity — measures how efficiently management uses equity." },
                    { label: "Return on Invested Capital", value: fundamentals.key_metrics.roic != null ? `${(fundamentals.key_metrics.roic * 100).toFixed(1)}%` : null, tip: "Proxy: return on assets. Measures efficiency of capital deployment." },
                    { label: "Gross Profit Margin", value: fundamentals.key_metrics.gross_profit_margin != null ? `${(fundamentals.key_metrics.gross_profit_margin * 100).toFixed(1)}%` : null, tip: "Revenue minus cost of goods sold, divided by revenue." },
                    { label: "Operating Profit Margin", value: fundamentals.key_metrics.operating_profit_margin != null ? `${(fundamentals.key_metrics.operating_profit_margin * 100).toFixed(1)}%` : null, tip: "Operating income divided by revenue — efficiency before interest and taxes." },
                    { label: "Net Profit Margin", value: fundamentals.key_metrics.net_profit_margin != null ? `${(fundamentals.key_metrics.net_profit_margin * 100).toFixed(1)}%` : null, tip: "Net income divided by revenue — the bottom line profitability." },
                    { label: "Current Ratio", value: fundamentals.key_metrics.current_ratio?.toFixed(2), tip: "Current assets divided by current liabilities. Ratios above 1.5 suggest healthy short-term liquidity." },
                    { label: "Debt to Equity Ratio", value: fundamentals.key_metrics.debt_to_equity?.toFixed(2), tip: "Total debt divided by shareholder equity. Lower is generally more conservative." },
                    { label: "Interest Coverage Ratio", value: fundamentals.key_metrics.interest_coverage?.toFixed(1), tip: "Earnings before interest and taxes divided by interest expense. Higher means more comfortable debt servicing." },
                  ].map(({ label, value, tip }) => (
                    <div key={label} className="flex items-baseline justify-between gap-1">
                      <span className="flex items-center text-slate-500 text-xs">
                        {label}
                        <InfoTooltip text={tip} />
                      </span>
                      <span className="font-mono text-slate-800 text-sm">{value ?? "—"}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Income Statement */}
            {!fundamentals.is_estimated && (
              <div className="mb-5 border-t border-slate-100 pt-5">
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Income Statement · {fundamentals.income_statement.period ?? "Trailing Twelve Months"}
                </h3>
                <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
                  {[
                    { label: "Revenue", value: fmtMarketCap(fundamentals.income_statement.revenue, currency), tip: "Total revenue for the trailing twelve months." },
                    { label: "Revenue (Prior Period)", value: fmtMarketCap(fundamentals.income_statement.revenue_prev, currency), tip: "Prior period revenue (back-computed from year-over-year growth rate)." },
                    { label: "Gross Profit", value: fmtMarketCap(fundamentals.income_statement.gross_profit, currency), tip: "Revenue minus cost of goods sold." },
                    { label: "Operating Income", value: fmtMarketCap(fundamentals.income_statement.operating_income, currency), tip: "Gross profit minus operating expenses." },
                    { label: "Net Income", value: fmtMarketCap(fundamentals.income_statement.net_income, currency), tip: "Bottom line profit after all expenses, interest, and taxes." },
                    {
                      label: "Earnings Per Share",
                      value: fundamentals.income_statement.eps != null
                        ? `${currencySymbol}${fundamentals.income_statement.eps.toFixed(2)}`
                        : null,
                      tip: "Trailing twelve-month net income attributable to common shareholders, divided by diluted share count.",
                    },
                    { label: "Free Cash Flow", value: fmtMarketCap(fundamentals.cash_flow.free_cash_flow, currency), tip: "Operating cash flow minus capital expenditures — cash available to return to shareholders or invest." },
                  ].map(({ label, value, tip }) => (
                    <div key={label} className="flex items-baseline justify-between gap-1">
                      <span className="flex items-center text-slate-500 text-xs">
                        {label}
                        <InfoTooltip text={tip} />
                      </span>
                      <span className="font-mono text-slate-800 text-sm">{value ?? "—"}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Company description */}
            {fundamentals.profile.description && (
              <div className="border-t border-slate-100 pt-5">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  About
                </h3>
                <p className="line-clamp-4 text-sm leading-relaxed text-slate-600">
                  {fundamentals.profile.description}
                </p>
              </div>
            )}

            {/* Fundamentals methodology */}
            <div className="mt-4 border-t border-slate-100 pt-1">
              <button
                onClick={() => setShowFundCalc((v) => !v)}
                className="flex w-full items-center justify-between py-3 text-left text-xs font-medium text-slate-500 hover:text-slate-700"
              >
                <span>How is the fundamental score calculated?</span>
                <span>{showFundCalc ? "▲" : "▼"}</span>
              </button>
              {showFundCalc && (
                <div className="grid gap-4 pb-2 sm:grid-cols-2">
                  <div>
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                      Growth · 0–25 pts
                    </h3>
                    <p className="text-xs text-slate-600">
                      Revenue year-over-year growth (0–15 pts: ≥30% growth earns full
                      points, scaled linearly) plus earnings per share year-over-year
                      growth (0–10 pts: ≥20% earns full points).
                    </p>
                  </div>
                  <div>
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-blue-700">
                      Profitability · 0–25 pts
                    </h3>
                    <p className="text-xs text-slate-600">
                      Gross profit margin (0–8 pts), operating profit margin (0–7 pts),
                      return on equity (0–5 pts), and positive free cash flow (+5 pts).
                    </p>
                  </div>
                  <div>
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-violet-700">
                      Balance Sheet · 0–25 pts
                    </h3>
                    <p className="text-xs text-slate-600">
                      Current ratio vs thresholds (0–8 pts), debt to equity ratio
                      penalty scale (0–9 pts), and interest coverage (0–8 pts).
                    </p>
                  </div>
                  <div>
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-orange-700">
                      Valuation · 0–25 pts
                    </h3>
                    <p className="text-xs text-slate-600">
                      Price to earnings ratio vs sector median (0–10 pts), price to
                      sales ratio vs sector median (0–8 pts), price to book ratio vs
                      sector median (0–7 pts). Cheaper than the sector median earns
                      more points.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* ── Options Chain ────────────────────────────────────────────────── */}
      <OptionsChainPanel ticker={ticker} currencySymbol={currencySymbol} />

      {/* ── Futures section ──────────────────────────────────────────────── */}
      {futuresLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/>
            </svg>
            Loading futures data…
          </div>
        </div>
      ) : futuresError ? null : futuresData ? (
        <FuturesInlinePanel data={futuresData} onRefresh={() => {
          setFuturesLoading(true);
          fetch(`${BASE_URL}/api/stocks/${encodeURIComponent(ticker)}/futures`)
            .then(r => r.json()).then(setFuturesData).catch(() => {}).finally(() => setFuturesLoading(false));
        }} />
      ) : null}
    </div>
  );
}
