const BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PenaltyItem {
  name: string;
  value: number;
}

export interface ScanResult {
  ticker: string;
  company_name: string;
  sector: string | null;
  exchange: string;
  market_cap: number | null;
  close: number;
  return_1m: number | null;
  return_3m: number | null;
  return_6m: number | null;
  return_12m_ex_last_month: number | null;
  rsi_14: number | null;
  ma_20: number | null;
  ma_50: number | null;
  ma_200: number | null;
  avg_volume_20d: number | null;
  relative_volume: number | null;
  volatility_annualized: number | null;
  pct_below_52w_high: number | null;
  price_momentum_score: number;
  relative_strength_score: number;
  trend_quality_score: number;
  volume_confirmation_score: number;
  base_score: number;
  penalties: PenaltyItem[];
  final_score: number;
  momentum_classification: string;
  risk_classification: string;
  fundamental_score: number;
  is_fundamental_estimated: boolean;
  currency: string;
}

export interface ScannerResponse {
  as_of_date: string;
  universe: string;
  total_scanned: number;
  total_passed: number;
  results: ScanResult[];
  regime?: string;
  effective_min_score?: number;
}

export interface ScannerRequest {
  universe: string;
  min_price: number;
  max_price?: number | null;
  min_market_cap: number;
  min_avg_daily_dollar_volume: number;
  min_score: number;
  min_fundamental_score?: number;
  limit: number;
}

// ---------------------------------------------------------------------------
// My Stocks lookup
// ---------------------------------------------------------------------------

export interface TickerSuggestion {
  ticker: string;
  company: string;
  exchange: string;
}

export interface StockLookupResult {
  ticker: string;
  display_ticker: string;
  company_name: string;
  currency: string;
  exchange: string;
  current_price: number | null;
  score: number | null;
  momentum_classification: string | null;
  risk_classification: string | null;
}

// ---------------------------------------------------------------------------
// Market regime
// ---------------------------------------------------------------------------

export interface IndexTrend {
  ticker: string;
  close: number;
  ma_50: number | null;
  ma_200: number | null;
  above_ma_50: boolean | null;
  above_ma_200: boolean | null;
  pct_from_ma_50: number | null;
  pct_from_ma_200: number | null;
}

export interface RegimeResponse {
  regime: string;
  color: string;
  description: string;
  effective_min_score: number;
  pct_stocks_above_200d_ma: number | null;
  indices: IndexTrend[];
  computed_at: string;
  cached: boolean;
}

// ---------------------------------------------------------------------------
// Sector rankings
// ---------------------------------------------------------------------------

export interface SectorStock {
  ticker: string;
  score: number;
  price: number;
  return_1d: number | null;
}

export interface SectorRanking {
  sector: string;
  avg_score: number;
  stock_count: number;
  top_ticker: string;
  top_score: number;
  stocks: SectorStock[];
}

export interface SectorsResponse {
  as_of_date: string;
  universe: string;
  top_3: SectorRanking[];
  bottom_3: SectorRanking[];
  all_sectors: SectorRanking[];
  cached: boolean;
}

export interface StockProfile {
  ticker: string;
  company_name: string;
  exchange: string;
  sector: string | null;
  industry: string | null;
  market_cap: number | null;
}

export interface PriceBar {
  trade_date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  adjusted_close: number;
  volume: number;
}

export interface PricesResponse {
  ticker: string;
  start_date: string;
  end_date: string;
  bars: PriceBar[];
}

export interface IndicatorsResponse {
  ticker: string;
  as_of_date: string;
  return_1m: number | null;
  return_3m: number | null;
  return_6m: number | null;
  return_12m_ex_last_month: number | null;
  ma_20: number | null;
  ma_50: number | null;
  ma_200: number | null;
  rsi_14: number | null;
  pct_below_52w_high: number | null;
  avg_volume_20d: number | null;
  relative_volume: number | null;
  volatility_annualized: number | null;
  price_momentum_score: number;
  relative_strength_score: number;
  trend_quality_score: number;
  volume_confirmation_score: number;
  base_score: number;
  penalties: PenaltyItem[];
  final_score: number;
  momentum_classification: string;
  risk_classification: string;
  fundamental_score: number;
  is_fundamental_estimated: boolean;
}

// ---------------------------------------------------------------------------
// Fundamentals
// ---------------------------------------------------------------------------

export interface FundamentalsKeyMetrics {
  pe_ratio: number | null;
  ps_ratio: number | null;
  pb_ratio: number | null;
  ev_ebitda: number | null;
  roe: number | null;
  roic: number | null;
  gross_profit_margin: number | null;
  operating_profit_margin: number | null;
  net_profit_margin: number | null;
  current_ratio: number | null;
  debt_to_equity: number | null;
  interest_coverage: number | null;
}

export interface FundamentalsProfile {
  company_name: string;
  description: string | null;
  sector: string | null;
  industry: string | null;
  market_cap: number | null;
}

export interface FundamentalsIncomeStatement {
  revenue: number | null;
  revenue_prev: number | null;
  gross_profit: number | null;
  operating_income: number | null;
  net_income: number | null;
  eps: number | null;
  eps_prev: number | null;
  period: string | null;
}

export interface FundamentalsBalanceSheet {
  total_debt: number | null;
  total_equity: number | null;
  cash: number | null;
  current_assets: number | null;
  current_liabilities: number | null;
  period: string | null;
}

export interface FundamentalsCashFlow {
  free_cash_flow: number | null;
  operating_cash_flow: number | null;
  period: string | null;
}

// ---------------------------------------------------------------------------
// Entry & Exit
// ---------------------------------------------------------------------------

export interface EntryOpportunity {
  type: string;
  description: string;
  entry_low: number;
  entry_high: number;
  invalidation: number;
  risk_pct: number | null;
  conditions: string[];
}

export interface PositionSizing {
  portfolio_value: number;
  risk_pct: number;
  dollar_risk: number;
  entry_price: number;
  invalidation_price: number;
  price_risk_per_share: number;
  suggested_shares: number;
  dollar_position: number;
  allocation_pct: number;
  max_shares_20pct_rule: number;
}

export interface ExitLevel {
  price: number | null;
  description: string;
  pct_from_current: number | null;
}

export interface EntryExitResponse {
  ticker: string;
  current_price: number | null;
  atr_14: number | null;
  atr_pct: number | null;
  ma_20: number | null;
  ma_50: number | null;
  ma_200: number | null;
  high_52w: number | null;
  low_52w: number | null;
  key_resistance: number | null;
  key_support: number | null;
  thesis_status: string;
  thesis_color: string;
  thesis_description: string;
  entries: EntryOpportunity[];
  position_sizing: PositionSizing | null;
  exit_levels: {
    atr_stop?: ExitLevel;
    chandelier_exit?: ExitLevel;
    trailing_stop_8pct?: ExitLevel;
    ma50_violation?: ExitLevel;
  };
}

export interface FundamentalsResponse {
  ticker: string;
  as_of: string;
  source: string;
  cached: boolean;
  is_estimated: boolean;
  overall_score: number;
  growth_score: number;
  profitability_score: number;
  balance_sheet_score: number;
  valuation_score: number;
  profile: FundamentalsProfile;
  key_metrics: FundamentalsKeyMetrics;
  income_statement: FundamentalsIncomeStatement;
  balance_sheet: FundamentalsBalanceSheet;
  cash_flow: FundamentalsCashFlow;
}

// ---------------------------------------------------------------------------
// Trending types
// ---------------------------------------------------------------------------

export interface YoutubeVideo {
  title: string;
  channel: string;
  url: string;
  published_at: string;
}

export interface SampleHeadline {
  title: string;
  source: string;
  url: string;
}

export interface TrendingStock {
  ticker: string;
  company_name: string;
  price: number | null;
  change_1d_pct: number | null;
  currency: string;
  platform_count: number;
  platforms: string[];
  news_mentions: number;
  reddit_mentions: number;
  reddit_upvotes: number;
  stocktwits_trending: boolean;
  youtube_video_count: number;
  youtube_videos: YoutubeVideo[];
  sources: string[];
  sample_headlines: SampleHeadline[];
  trending_score: number;
  momentum_score: number;
  signal: string;
}

export interface TrendingResponse {
  market: string;
  generated_at: string;
  cached: boolean;
  stocks: TrendingStock[];
}

// ---------------------------------------------------------------------------
// Penny stocks types
// ---------------------------------------------------------------------------

export interface PennyStock {
  ticker: string;
  company_name: string;
  price: number;
  currency: string;
  return_1d: number | null;
  relative_volume: number | null;
  avg_volume_20d: number | null;
  market_cap: number | null;
  sector: string | null;
}

export interface PennyStocksResponse {
  market: string;
  stocks: PennyStock[];
  source: string;
  cached: boolean;
}

export interface YoutubeStatusResponse {
  configured: boolean;
  source: "env" | "session" | null;
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${path} → ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, { cache: "no-store" });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${path} → ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const api = {
  runScanner: (req: ScannerRequest) =>
    post<ScannerResponse>("/api/scanner/run", req),

  getStock: (ticker: string) =>
    get<StockProfile>(`/api/stocks/${ticker}`),

  getPrices: (ticker: string, days = 365) =>
    get<PricesResponse>(`/api/prices/${ticker}?days=${days}`),

  getIndicators: (ticker: string) =>
    get<IndicatorsResponse>(`/api/indicators/${ticker}`),

  getRegime: () =>
    get<RegimeResponse>("/api/regime"),

  getSectors: (universe = "SP500") =>
    get<SectorsResponse>(`/api/sectors?universe=${universe}`),

  getFundamentals: (ticker: string) =>
    get<FundamentalsResponse>(`/api/fundamentals/${ticker}`),

  getEntryExit: (ticker: string, portfolioValue = 100_000, riskPct = 0.01) =>
    get<EntryExitResponse>(
      `/api/entry/${ticker}?portfolio_value=${portfolioValue}&risk_pct=${riskPct}`
    ),

  lookupStock: (ticker: string, country = "US") =>
    get<StockLookupResult>(`/api/lookup/stock?ticker=${encodeURIComponent(ticker)}&country=${country}`),

  searchTickers: (q: string, country = "US") =>
    get<TickerSuggestion[]>(`/api/search/tickers?q=${encodeURIComponent(q)}&country=${country}`),

  getTrending: (market: "US" | "IN") =>
    get<TrendingResponse>(`/api/trending?market=${market}`),

  setTrendingConfig: (config: { youtube_api_key: string }) =>
    post<{ status: string; youtube_configured: boolean }>("/api/trending/config", config),

  getPennyStocks: (market: "US" | "IN", maxPrice = 10, minRelVol = 1.5) =>
    get<PennyStocksResponse>(
      `/api/penny-stocks?market=${market}&max_price=${maxPrice}&min_rel_volume=${minRelVol}`
    ),
};

// ---------------------------------------------------------------------------
// Formatters (used in multiple pages)
// ---------------------------------------------------------------------------

export function fmtPrice(value: number | null, currency = "USD"): string {
  if (value == null) return "—";
  if (currency === "INR") {
    return "₹" + value.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  return "$" + value.toFixed(2);
}

export function fmtPct(v: number | null, decimals = 1): string {
  if (v == null) return "—";
  return `${(v * 100).toFixed(decimals)}%`;
}

export function fmtNum(v: number | null, decimals = 1): string {
  if (v == null) return "—";
  return v.toFixed(decimals);
}

export function fmtMarketCap(v: number | null, currency = "USD"): string {
  if (v == null) return "—";
  if (currency === "INR") {
    const cr = v / 10_000_000;
    if (cr >= 100_000) return `₹${(cr / 100_000).toFixed(1)} L Cr`;
    if (cr >= 1_000)   return `₹${(cr / 1_000).toFixed(1)}K Cr`;
    return `₹${cr.toFixed(0)} Cr`;
  }
  if (v >= 1e12) return `$${(v / 1e12).toFixed(1)}T`;
  if (v >= 1e9)  return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6)  return `$${(v / 1e6).toFixed(0)}M`;
  return `$${v.toFixed(0)}`;
}

export function fmtVolume(v: number | null): string {
  if (v == null) return "—";
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
  return `${v}`;
}

export function scoreColor(score: number): string {
  if (score >= 75) return "text-green-600";
  if (score >= 55) return "text-blue-600";
  if (score >= 35) return "text-yellow-600";
  return "text-red-500";
}

export function scoreBadgeColor(classification: string): string {
  if (classification === "Strong Momentum") return "bg-green-100 text-green-800";
  if (classification === "Moderate Momentum") return "bg-blue-100 text-blue-800";
  if (classification === "Weak Momentum") return "bg-yellow-100 text-yellow-800";
  return "bg-red-100 text-red-800";
}

export function riskBadgeColor(risk: string): string {
  if (risk === "Low") return "bg-green-100 text-green-800";
  if (risk === "Moderate") return "bg-yellow-100 text-yellow-800";
  if (risk === "High") return "bg-orange-100 text-orange-800";
  if (risk === "Very High") return "bg-red-100 text-red-800";
  return "bg-gray-100 text-gray-600";
}

export function regimeBgColor(color: string): string {
  if (color === "green") return "bg-green-50 border-green-200 text-green-900";
  if (color === "blue") return "bg-blue-50 border-blue-200 text-blue-900";
  if (color === "yellow") return "bg-yellow-50 border-yellow-200 text-yellow-900";
  if (color === "red") return "bg-red-50 border-red-200 text-red-900";
  return "bg-slate-50 border-slate-200 text-slate-900";
}

export function regimeDotColor(color: string): string {
  if (color === "green") return "bg-green-500";
  if (color === "blue") return "bg-blue-500";
  if (color === "yellow") return "bg-yellow-500";
  if (color === "red") return "bg-red-500";
  return "bg-slate-400";
}
