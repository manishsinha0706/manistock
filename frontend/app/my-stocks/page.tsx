"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  PieChart, Pie, Cell,
  Tooltip as RechartTooltip,
  ResponsiveContainer,
} from "recharts";
import { api, scoreColor, type StockLookupResult, type TickerSuggestion } from "@/lib/api";

const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Country = "US" | "IN" | "CRYPTO";

interface Holding {
  id: number;
  country: Country;
  ticker: string;         // as stored (e.g. RELIANCE.NS)
  display_ticker: string; // without suffix (e.g. RELIANCE)
  company_name: string;
  shares: number;
  cost_basis: number;
  purchase_date: string;
  notes: string;
  cost_basis_auto_fetched?: boolean;
  cost_basis_date?: string;   // transient: only in POST response
  cost_basis_note?: string;   // transient: only in POST response
  updated?: boolean;          // transient: true when merging into existing row
  message?: string;           // transient: merge summary message
  // Enriched live
  current_price?: number | null;
  currency?: string;
  score?: number | null;
  momentum_classification?: string | null;
}

interface WatchItem {
  id: number;
  country: Country;
  ticker: string;
  display_ticker: string;
  company_name: string;
  target_entry: number;
  invalidation: number;
  notes: string;
  // Enriched live
  current_price?: number | null;
  currency?: string;
  score?: number | null;
  momentum_classification?: string | null;
  thesis_status?: string | null;
  distance_pct?: number | null;
  sector?: string | null;
  five_year_verdict?: string | null;
  suggested_entry?: number | null;
}

// ---------------------------------------------------------------------------
// Currency helpers
// ---------------------------------------------------------------------------

function currencySymbol(currency?: string) {
  return currency === "INR" ? "₹" : "$";
}

function fmtPrice(price?: number | null, currency?: string) {
  if (price == null) return "—";
  const sym = currencySymbol(currency);
  return `${sym}${price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function countryFlag(country: Country) {
  return country === "IN" ? "🇮🇳" : country === "CRYPTO" ? "₿" : "🇺🇸";
}

function watchRowBg(item: WatchItem) {
  if (item.distance_pct != null && item.distance_pct <= 0) return "bg-green-50";
  if (item.distance_pct != null && item.distance_pct <= 5) return "bg-yellow-50";
  return "";
}

// ---------------------------------------------------------------------------
// Enrichment — fetches live price/score for a batch of tickers
// ---------------------------------------------------------------------------

async function enrichLive(
  items: Array<{ ticker: string; country: Country }>,
): Promise<Record<string, StockLookupResult>> {
  const results: Record<string, StockLookupResult> = {};
  await Promise.allSettled(
    items.map(async ({ ticker, country }) => {
      try {
        const data = await api.lookupStock(ticker, country);
        results[ticker] = data;
      } catch {
        // ignore individual failures
      }
    }),
  );
  return results;
}

// ---------------------------------------------------------------------------
// Thesis approximation (client-side for watchlist display)
// ---------------------------------------------------------------------------

function approxThesis(score: number | null | undefined): { status: string; color: string } {
  if (score == null) return { status: "Unknown", color: "slate" };
  if (score >= 60) return { status: "Intact", color: "green" };
  if (score >= 45) return { status: "Under Review", color: "yellow" };
  if (score >= 30) return { status: "Weakening", color: "orange" };
  return { status: "Broken", color: "red" };
}

function ThesisBadge({ score }: { score?: number | null }) {
  const { status, color } = approxThesis(score);
  const cls =
    color === "green" ? "bg-green-100 text-green-800" :
    color === "orange" ? "bg-orange-100 text-orange-800" :
    color === "red" ? "bg-red-100 text-red-800" :
    color === "yellow" ? "bg-yellow-100 text-yellow-800" :
    "bg-slate-100 text-slate-600";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{status}</span>;
}

// ---------------------------------------------------------------------------
// Ticker autocomplete input
// ---------------------------------------------------------------------------

interface TickerAutocompleteInputProps {
  value: string;
  country: Country;
  placeholder?: string;
  onChange: (v: string) => void;
  onSelect: (s: TickerSuggestion) => void;
  onBlur: () => void;
}

function TickerAutocompleteInput({
  value, country, placeholder, onChange, onSelect, onBlur,
}: TickerAutocompleteInputProps) {
  const [suggestions, setSuggestions] = useState<TickerSuggestion[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (value.length < 2) {
      setSuggestions([]);
      setShowDropdown(false);
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const data = await api.searchTickers(value, country);
        setSuggestions(data);
        setShowDropdown(data.length > 0);
      } catch {
        setSuggestions([]);
      }
    }, 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [value, country]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  return (
    <div ref={containerRef} className="relative w-full">
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={e => { onChange(e.target.value.toUpperCase()); }}
        onBlur={() => { setTimeout(() => { setShowDropdown(false); onBlur(); }, 150); }}
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-brand-500"
      />
      {showDropdown && suggestions.length > 0 && (
        <div className="absolute left-0 top-full z-50 mt-1 w-72 rounded-md border border-slate-200 bg-white shadow-lg">
          {suggestions.map(s => {
            const display = s.ticker.replace(".NS", "").replace(".BO", "");
            return (
              <button
                key={s.ticker}
                type="button"
                onMouseDown={e => {
                  e.preventDefault();
                  onSelect(s);
                  setShowDropdown(false);
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50"
              >
                <span>
                  <span className="font-mono font-bold text-slate-800">{display}</span>
                  <span className="ml-2 text-xs text-slate-500 truncate max-w-[160px] inline-block align-bottom">{s.company}</span>
                </span>
                <span className="ml-2 text-xs text-slate-400 shrink-0">{s.exchange}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-tab: Holdings
// ---------------------------------------------------------------------------

function HoldingsTab() {
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [enriching, setEnriching] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [infoToastMsg, setInfoToastMsg] = useState<string | null>(null);
  const [updateToastMsg, setUpdateToastMsg] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  // Options panel state
  const [optionsTicker, setOptionsTicker] = useState<string | null>(null);

  // Inline edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editShares, setEditShares] = useState("");
  const [editCost, setEditCost] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  function startEdit(h: Holding) {
    setEditingId(h.id);
    setEditShares(h.shares.toString());
    setEditCost(h.cost_basis > 0 ? h.cost_basis.toString() : "");
    setEditDate(h.purchase_date || "");
    setEditNotes(h.notes || "");
    setEditError(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditError(null);
  }

  async function saveEdit(h: Holding) {
    if (!editShares || parseFloat(editShares) <= 0) {
      setEditError("Shares must be greater than 0.");
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      const res = await fetch(`${BASE_URL}/api/my-stocks/holdings/${h.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shares: parseFloat(editShares),
          cost_basis: editCost ? parseFloat(editCost) : undefined,
          purchase_date: editDate || undefined,
          notes: editNotes || undefined,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const updated: Holding = await res.json();
      setHoldings(prev => prev.map(x => x.id === updated.id ? { ...x, ...updated, current_price: x.current_price, currency: x.currency, score: x.score, momentum_classification: x.momentum_classification } : x));
      setEditingId(null);
      setUpdateToastMsg(`${updated.display_ticker} updated ✓`);
    } catch {
      setEditError("Failed to save. Please try again.");
    } finally {
      setEditSaving(false);
    }
  }

  // Add form
  const [fCountry, setFCountry] = useState<Country>("US");
  const [fTicker, setFTicker] = useState("");
  const [fCompany, setFCompany] = useState("");
  const [fShares, setFShares] = useState("");
  const [fCost, setFCost] = useState("");
  const [fDate, setFDate] = useState("");
  const [fNotes, setFNotes] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Load holdings from API on mount
  useEffect(() => {
    fetch(`${BASE_URL}/api/my-stocks/holdings`)
      .then(r => r.json())
      .then((data: Holding[]) => {
        setHoldings(data);
        if (data.length > 0) refreshLive(data);
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-dismiss toast after 2 seconds
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 2000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Auto-dismiss info toast after 4 seconds
  useEffect(() => {
    if (!infoToastMsg) return;
    const t = setTimeout(() => setInfoToastMsg(null), 4000);
    return () => clearTimeout(t);
  }, [infoToastMsg]);

  // Auto-dismiss update toast after 3 seconds
  useEffect(() => {
    if (!updateToastMsg) return;
    const t = setTimeout(() => setUpdateToastMsg(null), 3000);
    return () => clearTimeout(t);
  }, [updateToastMsg]);

  async function refreshLive(current: Holding[]) {
    setEnriching(true);
    const map = await enrichLive(current.map(h => ({ ticker: h.ticker, country: h.country })));
    setHoldings(prev =>
      prev.map(h => {
        const live = map[h.ticker];
        if (!live) return h;
        return { ...h, current_price: live.current_price, currency: live.currency, score: live.score, momentum_classification: live.momentum_classification };
      })
    );
    setEnriching(false);
  }

  async function handleTickerBlur() {
    const t = fTicker.trim().toUpperCase();
    if (!t) return;
    // For crypto, build company name from ticker without lookup
    if (fCountry === "CRYPTO") {
      const coinName: Record<string, string> = {
        BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", BNB: "BNB",
        XRP: "XRP", ADA: "Cardano", AVAX: "Avalanche", DOT: "Polkadot",
        DOGE: "Dogecoin", SHIB: "Shiba Inu", LINK: "Chainlink",
        MATIC: "Polygon", LTC: "Litecoin", UNI: "Uniswap", ATOM: "Cosmos",
      };
      const base = t.replace("-USD", "");
      setFCompany(coinName[base] ?? base);
      setAddError(null);
      return;
    }
    setLookupLoading(true);
    try {
      const data = await api.lookupStock(t, fCountry);
      setFCompany(data.company_name);
      setAddError(null);
    } catch {
      setFCompany("");
      setAddError("Ticker not found — check the symbol and country.");
    } finally {
      setLookupLoading(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const t = fTicker.trim().toUpperCase();
    if (!t || !fCompany) {
      setAddError("Please look up a valid ticker first.");
      return;
    }
    if (!fShares) {
      setAddError("Please enter the number of shares.");
      return;
    }
    if (!fCost && !fDate) {
      setAddError("Please enter either a purchase date or cost basis per share (or both).");
      return;
    }
    const tickerFull = fCountry === "IN" && !t.endsWith(".NS") && !t.endsWith(".BO")
      ? t + ".NS"
      : fCountry === "CRYPTO" && !t.endsWith("-USD")
      ? t + "-USD"
      : t;
    try {
      const res = await fetch(`${BASE_URL}/api/my-stocks/holdings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country: fCountry,
          ticker: tickerFull,
          company_name: fCompany,
          shares: parseFloat(fShares),
          cost_basis: fCost ? parseFloat(fCost) : null,
          purchase_date: fDate || null,
          notes: fNotes || null,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const newHolding: Holding = await res.json();
      if (newHolding.updated) {
        setHoldings(prev => prev.map(h => h.id === newHolding.id ? { ...newHolding } : h));
        setUpdateToastMsg((newHolding.message ?? `Updated ${newHolding.display_ticker}`) + " ✓");
      } else {
        setHoldings(prev => [...prev, newHolding]);
        setToastMsg(`${newHolding.display_ticker} added to Holdings ✓`);
      }
      if (newHolding.cost_basis_auto_fetched && newHolding.cost_basis) {
        const sym = currencySymbol(fCountry === "IN" ? "INR" : "USD");
        const dateStr = newHolding.cost_basis_date || fDate;
        const baseMsg = `Cost basis auto-set to ${sym}${newHolding.cost_basis.toFixed(2)} (closing price on ${dateStr})`;
        setInfoToastMsg(newHolding.cost_basis_note ? `${baseMsg} — ${newHolding.cost_basis_note}` : baseMsg);
      }
      setFTicker(""); setFCompany(""); setFShares(""); setFCost(""); setFDate(""); setFNotes("");
      setAddError(null);
      refreshLive([newHolding]);
    } catch {
      setAddError("Failed to save. Please try again.");
    }
  }

  async function handleRemove(id: number) {
    await fetch(`${BASE_URL}/api/my-stocks/holdings/${id}`, { method: "DELETE" });
    setHoldings(prev => prev.filter(h => h.id !== id));
  }

  const totalValue = holdings.reduce((s, h) => s + (h.current_price ?? (h.cost_basis || 0)) * h.shares, 0);
  const totalCost = holdings.filter(h => h.cost_basis > 0).reduce((s, h) => s + h.cost_basis * h.shares, 0);
  const totalGL = totalCost > 0 ? totalValue - totalCost : null;

  return (
    <div className="space-y-6">
      {/* Toast notification */}
      {toastMsg && (
        <div className="fixed right-5 top-5 z-50 flex items-center gap-2 rounded-lg bg-green-600 px-5 py-3 text-sm font-semibold text-white shadow-xl">
          <span>✓</span>
          <span>{toastMsg}</span>
        </div>
      )}
      {/* Info toast — auto-fetch notification */}
      {infoToastMsg && (
        <div className="fixed right-5 top-16 z-50 flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-medium text-white shadow-xl max-w-sm">
          <span className="shrink-0">ℹ</span>
          <span>{infoToastMsg}</span>
        </div>
      )}
      {/* Update toast — merged into existing holding */}
      {updateToastMsg && (
        <div className="fixed right-5 top-28 z-50 flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-3 text-sm font-medium text-white shadow-xl max-w-sm">
          <span className="shrink-0">↑</span>
          <span>{updateToastMsg}</span>
        </div>
      )}
      {/* Add form — collapsed on mobile, always open on desktop */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        {/* Header / toggle row */}
        <button
          type="button"
          className="w-full flex items-center justify-between px-5 py-4 sm:cursor-default"
          onClick={() => setFormOpen(o => !o)}
        >
          <span className="text-base font-semibold text-slate-700">Add Holding</span>
          {/* Chevron only on mobile */}
          <svg
            className={`sm:hidden w-4 h-4 text-slate-400 transition-transform duration-200 ${formOpen ? "rotate-180" : ""}`}
            fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {/* Form body — hidden on mobile until opened, always visible on sm+ */}
        <div className={`px-5 pb-5 ${formOpen ? "block" : "hidden"} sm:block`}>
          <form onSubmit={e => { handleAdd(e); setFormOpen(false); }} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Row 1: type + ticker */}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Asset Type</label>
              <select value={fCountry} onChange={e => { setFCountry(e.target.value as Country); setFCompany(""); setFTicker(""); }}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
                <option value="US">🇺🇸 US Stock</option>
                <option value="IN">🇮🇳 India (NSE)</option>
                <option value="CRYPTO">₿ Crypto</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {fCountry === "CRYPTO" ? "Coin" : "Ticker"}{lookupLoading && <span className="ml-1 text-slate-400">(fetching…)</span>}
              </label>
              {fCountry === "CRYPTO" ? (
                <div className="space-y-1.5">
                  <input
                    type="text" value={fTicker}
                    onChange={e => { setFTicker(e.target.value.toUpperCase()); setFCompany(""); }}
                    onBlur={handleTickerBlur} placeholder="BTC"
                    className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  <div className="flex flex-wrap gap-1">
                    {["BTC","ETH","SOL","BNB","XRP","DOGE","AVAX","LINK"].map(c => (
                      <button key={c} type="button"
                        onClick={() => { setFTicker(c); const names: Record<string,string> = {BTC:"Bitcoin",ETH:"Ethereum",SOL:"Solana",BNB:"BNB",XRP:"XRP",DOGE:"Dogecoin",AVAX:"Avalanche",LINK:"Chainlink"}; setFCompany(names[c] ?? c); }}
                        className="rounded px-1.5 py-0.5 text-xs bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 font-mono">
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <TickerAutocompleteInput
                  value={fTicker} country={fCountry}
                  placeholder={fCountry === "IN" ? "RELIANCE" : "AAPL"}
                  onChange={v => { setFTicker(v); setFCompany(""); }}
                  onSelect={s => { setFTicker(s.ticker.replace(".NS","").replace(".BO","")); setFCompany(s.company); setAddError(null); }}
                  onBlur={handleTickerBlur}
                />
              )}
            </div>

            {/* Company name — hidden on mobile (auto-fetched, no input needed) */}
            <div className="hidden sm:block lg:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Company Name (auto-fetched)</label>
              <input type="text" value={fCompany} readOnly placeholder="Will be fetched after ticker entry"
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600 cursor-not-allowed"
              />
            </div>
            {/* Show company name inline on mobile if fetched */}
            {fCompany && (
              <div className="sm:hidden text-xs text-slate-500 -mt-2 px-0.5">
                <span className="text-slate-400">→ </span>{fCompany}
              </div>
            )}

            {/* Row 2: shares + cost */}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{fCountry === "CRYPTO" ? "Units" : "Shares"}</label>
              <input type="number" min={0} step={0.00001} placeholder={fCountry === "CRYPTO" ? "0.5" : "10"}
                value={fShares} onChange={e => setFShares(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Cost / {fCountry === "CRYPTO" ? "Unit" : "Share"}
                <span className="ml-1 text-slate-400 font-normal">(optional)</span>
              </label>
              <input type="number" min={0} step={0.01} placeholder="150.00"
                value={fCost} onChange={e => setFCost(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Purchase Date
                <span className="ml-1 text-slate-400 font-normal">(optional)</span>
              </label>
              <input type="date" value={fDate} onChange={e => setFDate(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Notes <span className="text-slate-400 font-normal">(optional)</span></label>
              <input type="text" placeholder="Long-term hold" value={fNotes} onChange={e => setFNotes(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div className="flex items-center gap-3 lg:col-span-4">
              <button type="submit"
                disabled={!fCompany || !fTicker.trim() || lookupLoading}
                className="rounded-md bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-40 disabled:cursor-not-allowed w-full sm:w-auto">
                Add Holding
              </button>
              {addError && <span className="text-sm text-red-600">{addError}</span>}
            </div>
          </form>
        </div>
      </div>

      {/* Summary bar */}
      {holdings.length > 0 && (
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          {[
            { label: "Portfolio Value", value: `$${totalValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}`, color: "text-slate-800" },
            { label: "Cost Basis", value: `$${totalCost.toLocaleString(undefined, { maximumFractionDigits: 0 })}`, color: "text-slate-600" },
            { label: "Gain / Loss", value: totalGL != null ? `${totalGL >= 0 ? "+" : ""}$${totalGL.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : "—", color: totalGL != null ? (totalGL >= 0 ? "text-green-600" : "text-red-500") : "text-slate-400" },
          ].map(({ label, value, color }) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white p-3 sm:p-5 shadow-sm">
              <div className="text-[10px] sm:text-xs font-semibold uppercase tracking-wide text-slate-400 leading-tight">{label}</div>
              <div className={`mt-1 text-base sm:text-2xl font-bold font-mono truncate ${color}`}>{value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Holdings list */}
      {holdings.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-400">
          No holdings yet. Add your first stock above.
        </div>
      ) : (
        <>
        {/* ── Mobile cards ── */}
        <div className="sm:hidden rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <span className="text-sm font-semibold text-slate-700">{holdings.length} holding{holdings.length !== 1 ? "s" : ""}</span>
            <button onClick={() => refreshLive(holdings)} disabled={enriching}
              className="text-xs text-slate-400 hover:text-slate-700 underline disabled:opacity-50">
              {enriching ? "Refreshing…" : "Refresh prices"}
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {holdings.map(h => {
              const hasCost = h.cost_basis > 0;
              const cv = h.current_price != null ? h.current_price * h.shares : null;
              const tc = hasCost ? h.cost_basis * h.shares : null;
              const gl = hasCost && cv != null ? cv - tc! : null;
              const glPct = tc != null && tc > 0 && gl != null ? (gl / tc) * 100 : null;
              return (
                <div key={h.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-base">{countryFlag(h.country)}</span>
                      <div className="min-w-0">
                        <Link href={`/stocks/${h.ticker}`} className="font-bold text-brand-600 text-sm hover:underline">
                          {h.display_ticker}
                        </Link>
                        <div className="text-xs text-slate-400 truncate max-w-[140px]">{h.company_name}</div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-semibold text-slate-800">
                        {h.current_price != null ? fmtPrice(h.current_price, h.currency) : "—"}
                      </div>
                      {glPct != null && (
                        <div className={`text-xs font-mono font-semibold ${glPct >= 0 ? "text-green-600" : "text-red-500"}`}>
                          {glPct >= 0 ? "+" : ""}{glPct.toFixed(1)}%
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-4 text-xs text-slate-500">
                    <span><span className="text-slate-400">Shares:</span> <span className="font-mono font-medium text-slate-700">{h.shares.toLocaleString()}</span></span>
                    {cv != null && <span><span className="text-slate-400">Value:</span> <span className="font-mono font-medium text-slate-700">{fmtPrice(cv, h.currency)}</span></span>}
                    {gl != null && <span className={`font-mono font-semibold ${gl >= 0 ? "text-green-600" : "text-red-500"}`}>{gl >= 0 ? "+" : ""}{fmtPrice(gl, h.currency)}</span>}
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    {h.score != null && (
                      <span className={`text-xs font-semibold ${scoreColor(h.score)}`}>Score {h.score.toFixed(1)}</span>
                    )}
                    <span className="ml-auto flex items-center gap-2">
                      {h.country === "US" && (
                        <button onClick={() => setOptionsTicker(optionsTicker === h.ticker ? null : h.ticker)}
                          className={`text-xs font-medium ${optionsTicker === h.ticker ? "text-purple-600" : "text-slate-400 hover:text-purple-600"}`}>
                          Options
                        </button>
                      )}
                      <button onClick={() => editingId === h.id ? cancelEdit() : startEdit(h)}
                        className="text-xs font-medium text-brand-500 hover:text-brand-700">
                        {editingId === h.id ? "Cancel" : "Edit"}
                      </button>
                      <button onClick={() => handleRemove(h.id)} className="text-slate-300 hover:text-red-500 text-sm">✕</button>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Desktop table ── */}
        <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
            <h2 className="text-sm font-semibold text-slate-700">{holdings.length} holding{holdings.length !== 1 ? "s" : ""}</h2>
            <button onClick={() => refreshLive(holdings)} disabled={enriching}
              className="text-xs text-slate-400 hover:text-slate-700 underline disabled:opacity-50">
              {enriching ? "Refreshing…" : "Refresh live prices"}
            </button>
          </div>
          <table className="w-full border-collapse text-xs">
            <thead className="border-b border-slate-100 bg-slate-50">
              <tr>
                {["", "Ticker", "Company", "Shares", "Cost Basis", "Current Price", "Current Value", "Gain/Loss", "Score", ""].map(h => (
                  <th key={h} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {holdings.map(h => {
                const hasCost = h.cost_basis > 0;
                const cv = h.current_price != null ? h.current_price * h.shares : null;
                const tc = hasCost ? h.cost_basis * h.shares : null;
                const gl = hasCost && cv != null ? cv - tc! : null;
                const glPct = tc != null && tc > 0 && gl != null ? (gl / tc) * 100 : null;
                const isEditing = editingId === h.id;
                return (
                  <Fragment key={h.id}>
                    <tr className={`hover:bg-slate-50 ${isEditing ? "bg-brand-50" : ""}`}>
                      <td className="px-3 py-2.5">{countryFlag(h.country)}</td>
                      <td className="px-3 py-2.5 font-semibold">
                        <Link href={`/stocks/${h.ticker}`} className="text-brand-600 hover:underline">
                          {h.display_ticker}
                        </Link>
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-2.5 text-slate-600">{h.company_name}</td>
                      <td className="px-3 py-2.5 font-mono">{h.shares.toLocaleString()}</td>
                      <td className="px-3 py-2.5 font-mono">
                        {hasCost ? (
                          <span className="inline-flex items-center gap-1">
                            {fmtPrice(h.cost_basis, h.currency)}
                            {h.cost_basis_auto_fetched && (
                              <span
                                title={`Auto-fetched closing price on ${h.purchase_date}`}
                                className="cursor-help text-blue-400 hover:text-blue-600 text-xs leading-none"
                              >ℹ</span>
                            )}
                          </span>
                        ) : "—"}
                      </td>
                      <td className="px-3 py-2.5 font-mono">{fmtPrice(h.current_price, h.currency)}</td>
                      <td className="px-3 py-2.5 font-mono font-semibold">{cv != null ? fmtPrice(cv, h.currency) : "—"}</td>
                      <td className={`px-3 py-2.5 font-mono font-semibold ${gl != null ? (gl >= 0 ? "text-green-600" : "text-red-500") : "text-slate-400"}`}>
                        {gl != null && glPct != null
                          ? `${gl >= 0 ? "+" : ""}${fmtPrice(gl, h.currency)} (${glPct >= 0 ? "+" : ""}${glPct.toFixed(1)}%)`
                          : "—"}
                      </td>
                      <td className={`px-3 py-2.5 font-mono font-semibold ${scoreColor(h.score ?? 0)}`}>
                        {h.score?.toFixed(1) ?? "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          {h.country === "US" && (
                            <button
                              onClick={() => setOptionsTicker(optionsTicker === h.ticker ? null : h.ticker)}
                              title="View options chain"
                              className={`text-xs font-medium ${optionsTicker === h.ticker ? "text-purple-600 hover:text-purple-800" : "text-slate-400 hover:text-purple-600"}`}
                            >
                              Options
                            </button>
                          )}
                          <button
                            onClick={() => isEditing ? cancelEdit() : startEdit(h)}
                            title={isEditing ? "Cancel edit" : "Edit holding"}
                            className={`text-xs font-medium ${isEditing ? "text-slate-400 hover:text-slate-600" : "text-brand-500 hover:text-brand-700"}`}
                          >
                            {isEditing ? "Cancel" : "Edit"}
                          </button>
                          <button onClick={() => handleRemove(h.id)} className="text-slate-300 hover:text-red-500">✕</button>
                        </div>
                      </td>
                    </tr>
                    {optionsTicker === h.ticker && !isEditing && (
                      <tr>
                        <td colSpan={10} className="p-0">
                          <OptionsPanel ticker={h.ticker} currentPrice={h.current_price} />
                        </td>
                      </tr>
                    )}
                    {isEditing && (
                      <tr className="bg-brand-50">
                        <td colSpan={10} className="px-4 py-4 border-b border-brand-100">
                          <div className="flex flex-wrap items-end gap-3">
                            <div>
                              <label className="mb-1 block text-xs font-medium text-slate-600">Shares</label>
                              <input
                                type="number" min={0} step={0.001}
                                value={editShares}
                                onChange={e => setEditShares(e.target.value)}
                                className="w-28 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-xs font-medium text-slate-600">
                                Cost Basis / Share ({currencySymbol(h.currency)})
                              </label>
                              <input
                                type="number" min={0} step={0.01}
                                value={editCost}
                                onChange={e => setEditCost(e.target.value)}
                                className="w-32 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-xs font-medium text-slate-600">Purchase Date</label>
                              <input
                                type="date"
                                value={editDate}
                                onChange={e => setEditDate(e.target.value)}
                                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500"
                              />
                            </div>
                            <div className="flex-1 min-w-[140px]">
                              <label className="mb-1 block text-xs font-medium text-slate-600">Notes</label>
                              <input
                                type="text"
                                value={editNotes}
                                onChange={e => setEditNotes(e.target.value)}
                                placeholder="Optional"
                                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500"
                              />
                            </div>
                            <div className="flex items-end gap-2">
                              <button
                                onClick={() => saveEdit(h)}
                                disabled={editSaving}
                                className="rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                              >
                                {editSaving ? "Saving…" : "Save changes"}
                              </button>
                              <button
                                onClick={cancelEdit}
                                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-white"
                              >
                                Cancel
                              </button>
                            </div>
                            {editError && <span className="text-xs text-red-600">{editError}</span>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <div className="border-t border-slate-50 px-5 py-2 text-xs text-slate-400">
            Holdings are stored server-side and persist across devices.
          </div>
        </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-tab: Watchlist
// ---------------------------------------------------------------------------

interface EntrySuggestion {
  setup_type: string;
  entry_low: number | null;
  invalidation: number | null;
  key_resistance: number | null;
  key_support: number | null;
  atr_14: number | null;
  risk_pct: number | null;
  thesis_status: string;
  thesis_color: string;
  thesis_description: string;
}

const THESIS_BADGE_CLS: Record<string, string> = {
  green:  "bg-green-100 text-green-800",
  yellow: "bg-yellow-100 text-yellow-800",
  orange: "bg-orange-100 text-orange-800",
  red:    "bg-red-100 text-red-800",
};

const SECTOR_5Y_VERDICT: Record<string, { verdict: string; color: string; short: string }> = {
  "Technology":            { verdict: "Bullish",  color: "text-green-700 bg-green-50 border-green-200",   short: "Strong hold — AI & cloud tailwinds" },
  "Healthcare":            { verdict: "Bullish",  color: "text-green-700 bg-green-50 border-green-200",   short: "Strong hold — ageing demographics & GLP-1 wave" },
  "Consumer Defensive":    { verdict: "Bullish",  color: "text-green-700 bg-green-50 border-green-200",   short: "Solid hold — recession-resilient cash flows" },
  "Industrials":           { verdict: "Bullish",  color: "text-green-700 bg-green-50 border-green-200",   short: "Strong hold — infrastructure supercycle" },
  "Utilities":             { verdict: "Bullish",  color: "text-green-700 bg-green-50 border-green-200",   short: "Strong hold — AI power demand surge" },
  "Financial Services":    { verdict: "Neutral",  color: "text-blue-700 bg-blue-50 border-blue-200",      short: "Hold selectively — rate & credit cycle risk" },
  "Consumer Cyclical":     { verdict: "Neutral",  color: "text-blue-700 bg-blue-50 border-blue-200",      short: "Hold selectively — consumer confidence sensitive" },
  "Basic Materials":       { verdict: "Neutral",  color: "text-blue-700 bg-blue-50 border-blue-200",      short: "Hold selectively — China/commodity exposure" },
  "Real Estate":           { verdict: "Neutral",  color: "text-blue-700 bg-blue-50 border-blue-200",      short: "Hold selectively — rate sensitive" },
  "Communication Services":{ verdict: "Neutral",  color: "text-blue-700 bg-blue-50 border-blue-200",      short: "Hold selectively — quality matters most here" },
  "Energy":                { verdict: "Cautious", color: "text-orange-700 bg-orange-50 border-orange-200", short: "Cautious — energy transition headwind" },
};

function getFiveYearVerdict(sector?: string | null): { verdict: string; color: string; short: string } {
  if (!sector) return { verdict: "Unknown", color: "text-slate-600 bg-slate-50 border-slate-200", short: "Assess fundamentals case by case" };
  return SECTOR_5Y_VERDICT[sector] ?? { verdict: "Neutral", color: "text-blue-700 bg-blue-50 border-blue-200", short: "No specific sector outlook available" };
}

function WatchlistTab() {
  const [items, setItems] = useState<WatchItem[]>([]);
  const [enriching, setEnriching] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [fCountry, setFCountry] = useState<Country>("US");
  const [fTicker, setFTicker] = useState("");
  const [fCompany, setFCompany] = useState("");
  const [fTarget, setFTarget] = useState("");
  const [fInvalidation, setFInvalidation] = useState("");
  const [fNotes, setFNotes] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [entrySuggestion, setEntrySuggestion] = useState<EntrySuggestion | null>(null);
  const [isSuggested, setIsSuggested] = useState(false);

  // Load watchlist from API on mount
  useEffect(() => {
    fetch(`${BASE_URL}/api/my-stocks/watchlist`)
      .then(r => r.json())
      .then((data: WatchItem[]) => {
        setItems(data);
        if (data.length > 0) refreshLive(data);
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-dismiss toast after 2 seconds
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 2000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  async function refreshLive(current: WatchItem[]) {
    setEnriching(true);
    const [liveMap, ...sectorResults] = await Promise.all([
      enrichLive(current.map(i => ({ ticker: i.ticker, country: i.country }))),
      ...current.map(item =>
        Promise.allSettled([
          fetch(`${BASE_URL}/api/stocks/${encodeURIComponent(item.ticker)}`).then(r => r.ok ? r.json() : null),
          fetch(`${BASE_URL}/api/entry/${encodeURIComponent(item.ticker)}`).then(r => r.ok ? r.json() : null),
        ])
      ),
    ]);

    setItems(prev =>
      prev.map((item, idx) => {
        const live = liveMap[item.ticker];
        const cp = live?.current_price;
        const distPct = cp != null && item.target_entry > 0
          ? ((cp - item.target_entry) / item.target_entry) * 100
          : null;
        const thesis = approxThesis(live?.score);

        const [profileResult, entryResult] = sectorResults[idx] ?? [];
        const profile = profileResult?.status === "fulfilled" ? profileResult.value : null;
        const entryData = entryResult?.status === "fulfilled" ? entryResult.value : null;
        const sector = profile?.sector ?? null;
        const fiveYear = getFiveYearVerdict(sector).verdict;
        const suggestedEntry = entryData?.entries?.[0]?.entry_low ?? null;

        return {
          ...item,
          current_price: cp,
          currency: live?.currency,
          score: live?.score,
          momentum_classification: live?.momentum_classification,
          thesis_status: thesis.status,
          distance_pct: distPct,
          sector,
          five_year_verdict: fiveYear,
          suggested_entry: suggestedEntry,
        };
      })
    );
    setEnriching(false);
  }

  async function fetchEntrySuggestion(fullTicker: string) {
    try {
      const res = await fetch(`${BASE_URL}/api/entry/${fullTicker}`);
      if (!res.ok) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await res.json();
      const entries: any[] = data.entries ?? []; // eslint-disable-line @typescript-eslint/no-explicit-any
      const first = entries[0] ?? null;

      let setup_type = "No active setup";
      let entry_low: number | null = null;
      let invalidation: number | null = null;
      let risk_pct: number | null = null;

      if (first) {
        const desc: string = first.description ?? "";
        if (desc.toLowerCase().includes("resistance")) setup_type = "Breakout";
        else if (desc.toLowerCase().includes("retracement") || desc.toLowerCase().includes("moving average")) setup_type = "Pullback";
        else if (desc.toLowerCase().includes("consolidation") || desc.toLowerCase().includes("base")) setup_type = "Base Building";
        else setup_type = "Active setup";
        entry_low = first.entry_low ?? null;
        invalidation = first.invalidation ?? null;
        risk_pct = first.risk_pct ?? null;
      }

      setEntrySuggestion({
        setup_type,
        entry_low,
        invalidation,
        key_resistance: data.key_resistance ?? null,
        key_support: data.key_support ?? null,
        atr_14: data.atr_14 ?? null,
        risk_pct,
        thesis_status: data.thesis_status ?? "Under Review",
        thesis_color: data.thesis_color ?? "yellow",
        thesis_description: data.thesis_description ?? "",
      });

      if (entry_low != null) {
        setFTarget(entry_low.toFixed(2));
        setIsSuggested(true);
      }
      if (invalidation != null) {
        setFInvalidation(invalidation.toFixed(2));
      }
    } catch {
      // Silently ignore — user can enter manually
    }
  }

  async function handleTickerBlur() {
    const t = fTicker.trim().toUpperCase();
    if (!t) return;
    setLookupLoading(true);
    setEntrySuggestion(null);
    setIsSuggested(false);
    try {
      const data = await api.lookupStock(t, fCountry);
      setFCompany(data.company_name);
      setAddError(null);
      // Fire entry suggestion silently — don't await, don't block form
      fetchEntrySuggestion(data.ticker);
    } catch {
      setFCompany("");
      setAddError("Ticker not found.");
    } finally {
      setLookupLoading(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const t = fTicker.trim().toUpperCase();
    if (!t || !fCompany || !fTarget || !fInvalidation) { setAddError("Fill all required fields."); return; }
    const tickerFull = fCountry === "IN" && !t.endsWith(".NS") && !t.endsWith(".BO") ? t + ".NS" : t;
    try {
      const res = await fetch(`${BASE_URL}/api/my-stocks/watchlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country: fCountry,
          ticker: tickerFull,
          company_name: fCompany,
          target_entry: parseFloat(fTarget),
          invalidation: parseFloat(fInvalidation),
          notes: fNotes || null,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const newItem: WatchItem = await res.json();
      setItems(prev => [...prev, newItem]);
      setToastMsg(`${newItem.display_ticker} added to Watchlist`);
      setFTicker(""); setFCompany(""); setFTarget(""); setFInvalidation(""); setFNotes("");
      setEntrySuggestion(null); setIsSuggested(false);
      setAddError(null);
      refreshLive([newItem]);
    } catch {
      setAddError("Failed to save. Please try again.");
    }
  }

  async function handleRemove(id: number) {
    await fetch(`${BASE_URL}/api/my-stocks/watchlist/${id}`, { method: "DELETE" });
    setItems(prev => prev.filter(i => i.id !== id));
  }

  const sym = fCountry === "IN" ? "₹" : "$";
  const hasActiveSetup = entrySuggestion !== null && entrySuggestion.setup_type !== "No active setup";

  return (
    <div className="space-y-6">
      {/* Toast notification */}
      {toastMsg && (
        <div className="fixed right-5 top-5 z-50 flex items-center gap-2 rounded-lg bg-green-600 px-5 py-3 text-sm font-semibold text-white shadow-xl">
          <span>✓</span>
          <span>{toastMsg}</span>
        </div>
      )}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-base font-semibold text-slate-700">Add to Watchlist</h2>
        <form onSubmit={handleAdd} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Country</label>
            <select value={fCountry} onChange={e => { setFCountry(e.target.value as Country); setFCompany(""); setEntrySuggestion(null); setIsSuggested(false); }}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
              <option value="US">🇺🇸 United States</option>
              <option value="IN">🇮🇳 India (NSE)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Ticker {lookupLoading && <span className="text-slate-400">(fetching…)</span>}
            </label>
            <TickerAutocompleteInput
              value={fTicker}
              country={fCountry}
              placeholder={fCountry === "IN" ? "TCS" : "NVDA"}
              onChange={v => { setFTicker(v); setFCompany(""); setEntrySuggestion(null); setIsSuggested(false); setFTarget(""); setFInvalidation(""); }}
              onSelect={s => {
                const display = s.ticker.replace(".NS", "").replace(".BO", "");
                setFTicker(display);
                setFCompany(s.company);
                setAddError(null);
                setEntrySuggestion(null); setIsSuggested(false);
                fetchEntrySuggestion(s.ticker);
              }}
              onBlur={handleTickerBlur}
            />
          </div>
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">Company Name (auto-fetched)</label>
            <input type="text" value={fCompany} readOnly placeholder="Will be fetched after ticker entry"
              className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600 cursor-not-allowed"
            />
          </div>

          {/* Entry suggestion summary card */}
          {entrySuggestion && (
            <div className={`lg:col-span-4 rounded-lg border px-4 py-3 text-xs space-y-2 ${
              hasActiveSetup ? "border-blue-200 bg-blue-50" : "border-slate-200 bg-slate-50"
            }`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-slate-700">{fTicker} · Thesis:</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${THESIS_BADGE_CLS[entrySuggestion.thesis_color] ?? "bg-slate-100 text-slate-600"}`}>
                  {entrySuggestion.thesis_status}
                </span>
                {hasActiveSetup && (
                  <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-700">
                    {entrySuggestion.setup_type}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-slate-600">
                {entrySuggestion.key_resistance != null && (
                  <span>Key Resistance: <span className="font-mono font-semibold text-red-600">{sym}{entrySuggestion.key_resistance.toFixed(2)}</span></span>
                )}
                {entrySuggestion.key_support != null && (
                  <span>Key Support: <span className="font-mono font-semibold text-green-600">{sym}{entrySuggestion.key_support.toFixed(2)}</span></span>
                )}
                {entrySuggestion.risk_pct != null && (
                  <span>Risk if entered: <span className="font-mono font-semibold text-orange-600">{entrySuggestion.risk_pct.toFixed(1)}%</span></span>
                )}
                {entrySuggestion.atr_14 != null && (
                  <span>ATR (14-day): <span className="font-mono font-semibold text-slate-700">{sym}{entrySuggestion.atr_14.toFixed(2)}</span></span>
                )}
              </div>
              {!hasActiveSetup && (
                <p className="text-slate-400 italic">No active entry setup detected — enter your own target prices.</p>
              )}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Target Entry Price</label>
            <input type="number" min={0} step={0.01} placeholder="450.00"
              value={fTarget} onChange={e => { setFTarget(e.target.value); setIsSuggested(false); }}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Invalidation Price</label>
            <input type="number" min={0} step={0.01} placeholder="420.00"
              value={fInvalidation} onChange={e => setFInvalidation(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Notes (optional)</label>
            <input type="text" placeholder="Breakout setup"
              value={fNotes} onChange={e => setFNotes(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div className="flex items-end">
            <button type="submit"
              className="w-full rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
              Add
            </button>
          </div>
          {isSuggested && (
            <p className="lg:col-span-4 text-xs text-slate-400 italic">
              Auto-suggested from technical analysis · Edit any value if needed.
            </p>
          )}
          {addError && <div className="lg:col-span-4 text-sm text-red-600">{addError}</div>}
        </form>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-400">
          Your watchlist is empty. Add stocks to monitor above.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
            <h2 className="text-sm font-semibold text-slate-700">Watching {items.length} stock{items.length !== 1 ? "s" : ""}</h2>
            <button onClick={() => refreshLive(items)} disabled={enriching}
              className="text-xs text-slate-400 hover:text-slate-700 underline disabled:opacity-50">
              {enriching ? "Refreshing…" : "Refresh live data"}
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {items.map(item => {
              const fiveYr = getFiveYearVerdict(item.sector);
              const sym = item.currency === "INR" ? "₹" : "$";
              const hasNewEntry = item.suggested_entry != null && Math.abs(item.suggested_entry - item.target_entry) > 0.5;
              return (
                <div key={item.id} className={`px-5 py-4 ${watchRowBg(item)}`}>
                  {/* Header row */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-base">{countryFlag(item.country)}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-800 text-sm">{item.display_ticker}</span>
                          <ThesisBadge score={item.score} />
                          {item.five_year_verdict && item.five_year_verdict !== "Unknown" && (
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${fiveYr.color}`}>
                              5Y: {item.five_year_verdict}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 truncate max-w-[200px] mt-0.5">{item.company_name}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Link href={`/stocks/${item.ticker}`}
                        className="inline-flex items-center gap-1 rounded-md border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100">
                        View Details →
                      </Link>
                      <button onClick={() => handleRemove(item.id)} className="rounded p-1.5 text-slate-300 hover:text-red-500 hover:bg-red-50">
                        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
                      </button>
                    </div>
                  </div>

                  {/* Price + entry row */}
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                    <div>
                      <p className="text-slate-400 mb-0.5">Current Price</p>
                      <p className="font-mono font-semibold text-slate-700">{fmtPrice(item.current_price, item.currency)}</p>
                    </div>
                    <div>
                      <p className="text-slate-400 mb-0.5">
                        Target Entry
                        {hasNewEntry && <span className="ml-1 text-blue-500 font-semibold">↑ updated</span>}
                      </p>
                      <p className="font-mono font-semibold text-green-700">
                        {fmtPrice(item.target_entry, item.currency)}
                        {hasNewEntry && item.suggested_entry != null && (
                          <span className="ml-2 text-[10px] text-blue-500">
                            (signal: {sym}{item.suggested_entry.toFixed(2)})
                          </span>
                        )}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400 mb-0.5">Distance to Entry</p>
                      <p className="font-mono font-semibold">
                        {item.distance_pct != null ? (
                          <span className={
                            item.distance_pct <= 0 ? "text-green-700" :
                            item.distance_pct <= 5 ? "text-yellow-700" : "text-slate-500"
                          }>
                            {item.distance_pct > 0 ? "+" : ""}{item.distance_pct.toFixed(1)}%
                            {item.distance_pct <= 0 && " ✓ In zone"}
                          </span>
                        ) : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400 mb-0.5">Stop / Invalidation</p>
                      <p className="font-mono text-orange-600">{fmtPrice(item.invalidation, item.currency)}</p>
                    </div>
                  </div>

                  {/* Score + 5-year thesis */}
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                    {item.score != null && (
                      <span className={`font-mono font-semibold ${scoreColor(item.score)}`}>
                        Score {item.score.toFixed(1)}
                      </span>
                    )}
                    {item.sector && (
                      <span className="text-slate-400">{item.sector}</span>
                    )}
                    {item.five_year_verdict && item.five_year_verdict !== "Unknown" && (
                      <span className="text-slate-500 italic">{fiveYr.short}</span>
                    )}
                    {item.notes && (
                      <span className="text-slate-400">· {item.notes}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="border-t border-slate-50 px-5 py-2 text-xs text-slate-400">
            Green row = at or below target entry (buy zone) · Yellow = within 5% · 5Y = long-term sector outlook
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-tab: Search
// ---------------------------------------------------------------------------

function SearchTab() {
  const [country, setCountry] = useState<Country>("US");
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<StockLookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<"holding" | "watchlist" | null>(null);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const t = query.trim().toUpperCase();
    if (!t) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setAdded(null);
    try {
      const data = await api.lookupStock(t, country);
      setResult(data);
    } catch {
      setError("Ticker not found. Check the symbol and country selection.");
    } finally {
      setLoading(false);
    }
  }

  async function quickAddHolding() {
    if (!result) return;
    try {
      await fetch(`${BASE_URL}/api/my-stocks/holdings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country,
          ticker: result.ticker,
          company_name: result.company_name,
          shares: 0,
          cost_basis: result.current_price ?? 0,
          purchase_date: null,
          notes: null,
        }),
      });
    } catch {}
    setAdded("holding");
  }

  async function quickAddWatchlist() {
    if (!result) return;
    try {
      await fetch(`${BASE_URL}/api/my-stocks/watchlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country,
          ticker: result.ticker,
          company_name: result.company_name,
          target_entry: result.current_price ?? 0,
          invalidation: (result.current_price ?? 0) * 0.92,
          notes: null,
        }),
      });
    } catch {}
    setAdded("watchlist");
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-base font-semibold text-slate-700">Search for a Stock</h2>
        <form onSubmit={handleSearch} className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Country</label>
            <select value={country} onChange={e => setCountry(e.target.value as Country)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
              <option value="US">🇺🇸 United States</option>
              <option value="IN">🇮🇳 India (NSE)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Ticker Symbol
            </label>
            <input type="text" placeholder={country === "IN" ? "INFY" : "AAPL"}
              value={query}
              onChange={e => { setQuery(e.target.value.toUpperCase()); setError(null); }}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-brand-500 w-36"
            />
          </div>
          <button type="submit" disabled={loading}
            className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {loading ? "Searching…" : "Look Up"}
          </button>
        </form>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </div>

      {result && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-2xl">{countryFlag(country)}</span>
                <Link href={`/stocks/${result.ticker}`}
                  className="text-2xl font-bold text-brand-600 hover:underline">
                  {result.display_ticker}
                </Link>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{result.exchange}</span>
              </div>
              <p className="mt-1 text-slate-500">{result.company_name}</p>
            </div>
            <div className="text-right">
              <div className="text-3xl font-bold font-mono">
                {fmtPrice(result.current_price, result.currency)}
              </div>
              {result.score != null && (
                <div className={`mt-1 text-lg font-semibold ${scoreColor(result.score)}`}>
                  Score: {result.score.toFixed(1)}
                </div>
              )}
              {result.momentum_classification && (
                <div className="mt-0.5 text-xs text-slate-400">{result.momentum_classification}</div>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-3">
            <Link href={`/stocks/${result.ticker}`}
              className="rounded-md border border-brand-600 px-4 py-2 text-sm font-medium text-brand-600 hover:bg-brand-50">
              View Full Analysis →
            </Link>
            <button onClick={quickAddHolding}
              className={`rounded-md px-4 py-2 text-sm font-medium ${added === "holding" ? "bg-green-100 text-green-700" : "border border-slate-300 text-slate-600 hover:bg-slate-50"}`}>
              {added === "holding" ? "Added to Holdings ✓" : "+ Add to Holdings"}
            </button>
            <button onClick={quickAddWatchlist}
              className={`rounded-md px-4 py-2 text-sm font-medium ${added === "watchlist" ? "bg-green-100 text-green-700" : "border border-slate-300 text-slate-600 hover:bg-slate-50"}`}>
              {added === "watchlist" ? "Added to Watchlist ✓" : "+ Add to Watchlist"}
            </button>
          </div>
          {added && (
            <p className="mt-3 text-xs text-slate-400">
              Go to the {added === "holding" ? "Holdings" : "Watchlist"} tab to complete the details. Data is saved to the server.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-tab: Portfolio Analysis (lifted from /portfolio)
// ---------------------------------------------------------------------------

interface PAHoldingInput {
  ticker: string;
  shares: number;
  cost_basis: number;
  purchase_date?: string;
  notes?: string;
}

interface PAHoldingResult {
  ticker: string;
  company_name: string;
  sector: string;
  shares: number;
  cost_basis_per_share: number;
  purchase_date: string | null;
  notes: string | null;
  current_price: number;
  current_value: number;
  total_cost: number;
  gain_loss: number;
  gain_loss_pct: number;
  weight: number;
  score: number;
  momentum_classification: string;
  thesis_status: string;
  thesis_color: string;
  ma_50: number | null;
  ma_200: number | null;
}

interface PAPortfolioResult {
  holdings: PAHoldingResult[];
  errors: string[];
  summary: {
    total_value: number;
    total_cost: number;
    total_gain_loss: number;
    total_gain_loss_pct: number;
    portfolio_momentum_score: number;
    holding_count: number;
  };
  sector_allocation: Record<string, number>;
  concentration_warnings: string[];
  highlights: {
    best_performer: string;
    best_return: number;
    worst_performer: string;
    worst_return: number;
    strongest_momentum: string;
    strongest_score: number;
    weakest_momentum: string;
    weakest_score: number;
  };
}

const PA_PIE_COLORS = [
  "#2563eb", "#16a34a", "#dc2626", "#d97706", "#7c3aed",
  "#0891b2", "#be185d", "#65a30d", "#ea580c", "#4338ca", "#475569",
];

const PA_EMPTY: PAHoldingInput = { ticker: "", shares: 0, cost_basis: 0, purchase_date: "", notes: "" };

function paFmtPct(v: number, decimals = 1) {
  return `${v >= 0 ? "+" : ""}${v.toFixed(decimals)}%`;
}

function paGlColor(v: number) {
  return v >= 0 ? "text-green-600" : "text-red-500";
}

function paThesisBadge(status: string, color: string) {
  const cls =
    color === "green"  ? "bg-green-100 text-green-800"
    : color === "orange" ? "bg-orange-100 text-orange-800"
    : color === "red"    ? "bg-red-100 text-red-800"
    : "bg-yellow-100 text-yellow-800";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{status}</span>;
}

function parseCsv(text: string): PAHoldingInput[] {
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  const start = lines[0]?.toLowerCase().includes("ticker") ? 1 : 0;
  return lines.slice(start).map(line => {
    const parts = line.split(",").map(p => p.trim().replace(/^"|"$/g, ""));
    return {
      ticker: (parts[0] ?? "").toUpperCase(),
      shares: parseFloat(parts[1] ?? "0") || 0,
      cost_basis: parseFloat(parts[2] ?? "0") || 0,
      purchase_date: parts[3] || undefined,
      notes: parts[4] || undefined,
    };
  }).filter(h => h.ticker && h.shares > 0 && h.cost_basis > 0);
}

function exportCsv(holdings: PAHoldingResult[]) {
  const headers = "Ticker,Company,Sector,Shares,Cost Basis Per Share,Current Price,Current Value,Gain/Loss,Gain/Loss %,Portfolio Weight,Momentum Score,Thesis Status";
  const rows = holdings.map(h =>
    [h.ticker, h.company_name, h.sector, h.shares, h.cost_basis_per_share.toFixed(2),
     h.current_price.toFixed(2), h.current_value.toFixed(2), h.gain_loss.toFixed(2),
     h.gain_loss_pct.toFixed(2), h.weight.toFixed(1), h.score.toFixed(1), h.thesis_status].join(",")
  );
  const blob = new Blob([[headers, ...rows].join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "portfolio-analysis.csv";
  a.click();
  URL.revokeObjectURL(url);
}

function PortfolioAnalysisTab() {
  const [holdings, setHoldings] = useState<PAHoldingInput[]>([{ ...PA_EMPTY }]);
  const [result, setResult] = useState<PAPortfolioResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showManual, setShowManual] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Auto-load saved holdings and run on mount
  useEffect(() => {
    fetch(`${BASE_URL}/api/my-stocks/holdings`)
      .then(r => r.json())
      .then((data: Holding[]) => {
        const valid = data.filter(h => h.shares > 0 && h.cost_basis > 0);
        if (valid.length > 0) {
          const inputs: PAHoldingInput[] = valid.map(h => ({
            ticker: h.ticker,
            shares: h.shares,
            cost_basis: h.cost_basis,
            purchase_date: h.purchase_date || undefined,
            notes: h.notes || undefined,
          }));
          setHoldings(inputs);
          runAnalysis(inputs);
        }
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function addRow() { setHoldings(h => [...h, { ...PA_EMPTY }]); }
  function removeRow(i: number) { setHoldings(h => h.filter((_, idx) => idx !== i)); }
  function updateRow(i: number, field: keyof PAHoldingInput, value: string | number) {
    setHoldings(h => h.map((row, idx) => idx === i ? { ...row, [field]: value } : row));
  }

  function handleCsvUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => {
      const parsed = parseCsv(evt.target?.result as string);
      if (parsed.length > 0) { setHoldings(parsed); setError(null); }
      else setError("Could not parse CSV. Expected columns: ticker, shares, cost_basis, purchase_date, notes");
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  async function runAnalysis(inputs?: PAHoldingInput[]) {
    const toAnalyse = inputs ?? holdings;
    const valid = toAnalyse.filter(h => h.ticker.trim() && h.shares > 0 && h.cost_basis > 0);
    if (valid.length === 0) { setError("Add at least one holding with ticker, shares, and cost basis."); return; }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BASE_URL}/api/portfolio/analyse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ holdings: valid }),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      setResult(await res.json());
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const pieData = result
    ? Object.entries(result.sector_allocation).map(([name, value]) => ({ name, value: +value.toFixed(1) }))
    : [];

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
        <strong>Analytical tool only.</strong> Enter any set of holdings to get a momentum and risk breakdown.
        Model output — not personalised financial advice.
      </div>

      {/* Auto-run status / refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-slate-500">
          {loading ? (
            <span className="flex items-center gap-2"><span className="animate-spin">↻</span> Fetching market data…</span>
          ) : result ? (
            <span className="text-slate-400">Analysing {result.summary.holding_count} saved holding{result.summary.holding_count !== 1 ? "s" : ""}</span>
          ) : null}
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => runAnalysis()}
            disabled={loading}
            className="rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {loading ? "Running…" : "Refresh Analysis"}
          </button>
          <button
            onClick={() => setShowManual(v => !v)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            {showManual ? "Hide Manual Entry" : "Manual / CSV Entry"}
          </button>
        </div>
      </div>

      {/* Collapsible manual entry form */}
      {showManual && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-700">Custom Holdings to Analyse</h2>
            <div className="flex gap-2">
              <button
                onClick={() => fileRef.current?.click()}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Import CSV
              </button>
              <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={handleCsvUpload} />
              <button
                onClick={addRow}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                + Add Row
              </button>
            </div>
          </div>
          <p className="mb-3 text-xs text-slate-400">
            CSV format: ticker, shares, cost_basis, purchase_date (optional), notes (optional)
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100">
                  {["Ticker", "Shares", "Cost Basis Per Share ($)", "Purchase Date", "Notes", ""].map(h => (
                    <th key={h} className="pb-2 pr-3 text-left text-xs font-semibold text-slate-500">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {holdings.map((row, i) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-3">
                      <input type="text" placeholder="AAPL" value={row.ticker}
                        onChange={e => updateRow(i, "ticker", e.target.value.toUpperCase())}
                        className="w-24 rounded border border-slate-200 px-2 py-1 text-xs font-mono uppercase focus:outline-none focus:ring-1 focus:ring-brand-500"
                      />
                    </td>
                    <td className="py-1.5 pr-3">
                      <input type="number" min={0} step={0.01} value={row.shares || ""}
                        onChange={e => updateRow(i, "shares", parseFloat(e.target.value) || 0)}
                        className="w-24 rounded border border-slate-200 px-2 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
                      />
                    </td>
                    <td className="py-1.5 pr-3">
                      <input type="number" min={0} step={0.01} value={row.cost_basis || ""}
                        onChange={e => updateRow(i, "cost_basis", parseFloat(e.target.value) || 0)}
                        className="w-28 rounded border border-slate-200 px-2 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
                      />
                    </td>
                    <td className="py-1.5 pr-3">
                      <input type="date" value={row.purchase_date || ""}
                        onChange={e => updateRow(i, "purchase_date", e.target.value)}
                        className="rounded border border-slate-200 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-brand-500"
                      />
                    </td>
                    <td className="py-1.5 pr-3">
                      <input type="text" placeholder="Optional note" value={row.notes || ""}
                        onChange={e => updateRow(i, "notes", e.target.value)}
                        className="w-36 rounded border border-slate-200 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-brand-500"
                      />
                    </td>
                    <td className="py-1.5">
                      <button onClick={() => removeRow(i)} className="text-slate-300 hover:text-red-400">✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex items-center gap-4">
            <button onClick={() => runAnalysis()} disabled={loading}
              className="rounded-md bg-brand-600 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
            >
              {loading ? "Analysing…" : "Analyse Portfolio"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {result && (
        <div className="space-y-6">
          {result.errors.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <strong>Some tickers could not be fetched:</strong> {result.errors.join(" · ")}
            </div>
          )}

          {/* Summary cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: "Total Portfolio Value", value: `$${result.summary.total_value.toLocaleString(undefined, { maximumFractionDigits: 0 })}`, color: "text-slate-800" },
              { label: "Total Cost Basis", value: `$${result.summary.total_cost.toLocaleString(undefined, { maximumFractionDigits: 0 })}`, color: "text-slate-600" },
              { label: "Total Gain / Loss", value: `${result.summary.total_gain_loss >= 0 ? "+" : ""}$${result.summary.total_gain_loss.toLocaleString(undefined, { maximumFractionDigits: 0 })}`, color: paGlColor(result.summary.total_gain_loss) },
              { label: "Gain / Loss %", value: paFmtPct(result.summary.total_gain_loss_pct), color: paGlColor(result.summary.total_gain_loss_pct) },
              { label: "Portfolio Momentum Score", value: result.summary.portfolio_momentum_score.toFixed(1), color: scoreColor(result.summary.portfolio_momentum_score) },
            ].map(({ label, value, color }) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
                <div className={`mt-2 text-2xl font-bold font-mono ${color}`}>{value}</div>
              </div>
            ))}
          </div>

          {/* Concentration warnings */}
          {result.concentration_warnings.length > 0 && (
            <div className="rounded-xl border border-orange-200 bg-orange-50 p-5">
              <h2 className="mb-3 text-sm font-semibold text-orange-800">Concentration Warnings</h2>
              <ul className="space-y-1.5">
                {result.concentration_warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-orange-700">
                    <span className="mt-0.5 font-bold">⚠</span>{w}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Holdings table + sector chart */}
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2 overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <h2 className="text-base font-semibold text-slate-700">Holdings</h2>
                <button onClick={() => exportCsv(result.holdings)}
                  className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
                  Export CSV
                </button>
              </div>
              <table className="w-full border-collapse text-xs">
                <thead className="border-b border-slate-100 bg-slate-50">
                  <tr>
                    {["Ticker", "Company", "Sector", "Shares", "Cost Basis", "Current Price", "Current Value", "Gain / Loss", "Weight", "Score", "Thesis"].map(h => (
                      <th key={h} className="px-3 py-2.5 text-left font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {result.holdings.map(h => (
                    <tr key={h.ticker} className={`hover:bg-slate-50 ${
                      h.ticker === result.highlights.best_performer ? "bg-green-50"
                      : h.ticker === result.highlights.worst_performer ? "bg-red-50" : ""
                    }`}>
                      <td className="px-3 py-2.5 font-semibold">
                        <Link href={`/stocks/${h.ticker}`} className="text-brand-600 hover:underline">{h.ticker}</Link>
                      </td>
                      <td className="max-w-[120px] truncate px-3 py-2.5 text-slate-600">{h.company_name}</td>
                      <td className="px-3 py-2.5 text-slate-500">{h.sector}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-700">{h.shares.toLocaleString()}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-600">${h.cost_basis_per_share.toFixed(2)}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-800">${h.current_price.toFixed(2)}</td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-800">
                        ${h.current_value.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                      </td>
                      <td className={`px-3 py-2.5 font-mono font-semibold ${paGlColor(h.gain_loss_pct)}`}>
                        {paFmtPct(h.gain_loss_pct)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-500">{h.weight.toFixed(1)}%</td>
                      <td className={`px-3 py-2.5 font-mono font-semibold ${scoreColor(h.score)}`}>{h.score.toFixed(1)}</td>
                      <td className="px-3 py-2.5">{paThesisBadge(h.thesis_status, h.thesis_color)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="border-t border-slate-50 px-5 py-2 text-xs text-slate-400">
                Green = best performer · Red = worst performer · Model output, not financial advice
              </div>
            </div>

            {/* Sector allocation */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="mb-4 text-base font-semibold text-slate-700">Sector Allocation</h2>
              {pieData.length > 0 && (
                <>
                  <ResponsiveContainer width="100%" height={200}>
                    <PieChart>
                      <Pie data={pieData} cx="50%" cy="50%" innerRadius={50} outerRadius={80}
                        paddingAngle={2} dataKey="value">
                        {pieData.map((_, index) => (
                          <Cell key={index} fill={PA_PIE_COLORS[index % PA_PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <RechartTooltip formatter={(v: number) => [`${v.toFixed(1)}%`, "Weight"]}
                        contentStyle={{ fontSize: 11, borderRadius: 8 }} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="mt-3 space-y-1.5">
                    {[...pieData].sort((a, b) => b.value - a.value).map((s, i) => (
                      <div key={s.name} className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="inline-block h-2.5 w-2.5 rounded-sm flex-shrink-0"
                            style={{ backgroundColor: PA_PIE_COLORS[i % PA_PIE_COLORS.length] }} />
                          <span className="text-slate-600">{s.name}</span>
                        </div>
                        <span className={`font-mono font-semibold ${s.value > 40 ? "text-red-600" : "text-slate-700"}`}>
                          {s.value.toFixed(1)}%{s.value > 40 && " ⚠"}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Highlights */}
          {result.highlights && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: "Best Performer", ticker: result.highlights.best_performer, stat: paFmtPct(result.highlights.best_return), color: "border-green-200 bg-green-50 text-green-800" },
                { label: "Worst Performer", ticker: result.highlights.worst_performer, stat: paFmtPct(result.highlights.worst_return), color: "border-red-200 bg-red-50 text-red-800" },
                { label: "Strongest Momentum", ticker: result.highlights.strongest_momentum, stat: `Score: ${result.highlights.strongest_score.toFixed(1)}`, color: "border-blue-200 bg-blue-50 text-blue-800" },
                { label: "Weakest Momentum", ticker: result.highlights.weakest_momentum, stat: `Score: ${result.highlights.weakest_score.toFixed(1)}`, color: "border-slate-200 bg-slate-50 text-slate-700" },
              ].map(({ label, ticker, stat, color }) => (
                <div key={label} className={`rounded-xl border p-4 ${color}`}>
                  <div className="text-xs font-semibold uppercase tracking-wide opacity-70">{label}</div>
                  <Link href={`/stocks/${ticker}`} className="mt-1 block text-2xl font-bold hover:underline">{ticker}</Link>
                  <div className="mt-0.5 text-sm font-semibold">{stat}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-tab: Adviser (auto-loads DB holdings → verdicts + deep analysis + bets)
// ---------------------------------------------------------------------------

interface DeepAnalysis {
  risks: string[];
  whats_working: string[];
  five_year_verdict: string;
  five_year_thesis: string;
  sector_tailwinds: string[];
  sector_headwinds: string[];
}

interface AdviserHolding {
  ticker: string;
  company_name: string;
  sector: string;
  shares: number;
  cost_basis_per_share: number;
  purchase_date: string | null;
  notes: string | null;
  current_price: number;
  current_value: number;
  total_cost: number;
  gain_loss: number;
  gain_loss_pct: number;
  weight: number;
  score: number;
  momentum_classification: string;
  thesis_status: string;
  thesis_color: string;
  ma_50: number | null;
  ma_200: number | null;
  verdict: { action: string; color: string; reason: string };
  deep?: DeepAnalysis;
}

interface AdviserResult {
  holdings: AdviserHolding[];
  errors: string[];
  summary: {
    total_value: number;
    total_cost: number;
    total_gain_loss: number;
    total_gain_loss_pct: number;
    portfolio_score: number;
    holding_count: number;
  };
  sector_allocation: Record<string, number>;
  warnings: string[];
  verdict_summary: string;
}

interface MarketSentiment {
  overall_score: number;
  overall_label: string;
  overall_color: string;
  vix: number | null;
  vix_label: string;
  vix_signal: string;
  spy_price: number | null;
  spy_1m_return: number | null;
  indicators: Array<{ name: string; value: string; signal: string; note: string }>;
}

interface Bet {
  // Kalshi-style thematic bet
  id: string;
  theme: string;
  question: string;
  thesis: string;
  directional: string;
  plays: string[];
  owned_in_theme: string[];
  conviction: "High" | "Medium" | "Low";
  horizon: string;
  risk: string;
  category: string;
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// BetsTab — dedicated top-level tab, Kalshi-style prediction market layout
// ---------------------------------------------------------------------------

function BetsTab() {
  const [bets, setBets] = useState<Bet[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch(`${BASE_URL}/api/my-stocks/holdings/bets`)
      .then(r => r.json())
      .then(d => { setBets(d.bets ?? []); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const catColors: Record<string, { bg: string; text: string; border: string }> = {
    Secular:     { bg: "bg-purple-50", text: "text-purple-700", border: "border-purple-200" },
    Cyclical:    { bg: "bg-blue-50",   text: "text-blue-700",   border: "border-blue-200" },
    Geopolitical:{ bg: "bg-orange-50", text: "text-orange-700", border: "border-orange-200" },
    Tactical:    { bg: "bg-slate-100", text: "text-slate-600",  border: "border-slate-200" },
  };

  const convPct = (c: Bet["conviction"]) => c === "High" ? 85 : c === "Medium" ? 60 : 38;

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-sm">
        <div className="text-slate-400 text-sm">Loading macro bets…</div>
      </div>
    );
  }

  if (bets.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-sm">
        <div className="text-2xl mb-2">🎯</div>
        <div className="text-slate-600 font-medium">No bets available</div>
        <div className="text-slate-400 text-xs mt-1">Add holdings in My Holdings to generate thematic ideas.</div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-lg">🎯</span>
              <h2 className="text-base font-bold text-slate-800">Macro Bets</h2>
              <span className="text-xs bg-brand-100 text-brand-700 px-2 py-0.5 rounded-full font-medium">
                {bets.filter(b => b.conviction === "High").length} High conviction
              </span>
            </div>
            <p className="text-xs text-slate-500 max-w-2xl">
              Kalshi-style directional theses — multi-year macro plays driven by secular trends, not short-term momentum.
              Broken momentum in a High conviction theme is often the best entry window, not an exit signal.
            </p>
          </div>
          <button onClick={() => { setLoading(true); fetch(`${BASE_URL}/api/my-stocks/holdings/bets`).then(r=>r.json()).then(d=>{setBets(d.bets??[]);setLoading(false);}).catch(()=>setLoading(false)); }}
            className="text-xs border border-slate-200 rounded-lg px-3 py-1.5 text-slate-500 hover:bg-slate-50 font-medium">
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Bet cards — Kalshi style */}
      <div className="grid gap-4 lg:grid-cols-2">
        {bets.map(bet => {
          const cat = catColors[bet.category] ?? { bg: "bg-slate-100", text: "text-slate-600", border: "border-slate-200" };
          const pct = convPct(bet.conviction);
          const isExpanded = expandedId === bet.id;
          const isLong = bet.directional.includes("Long");
          return (
            <div key={bet.id} className={`rounded-xl border-2 bg-white shadow-sm overflow-hidden transition-shadow hover:shadow-md ${
              bet.conviction === "High" ? "border-green-200" :
              bet.conviction === "Medium" ? "border-blue-200" : "border-slate-200"
            }`}>
              {/* Top bar — conviction + direction */}
              <div className={`px-4 py-2 flex items-center justify-between ${
                bet.conviction === "High" ? "bg-green-50" :
                bet.conviction === "Medium" ? "bg-blue-50" : "bg-slate-50"
              }`}>
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${
                    bet.conviction === "High" ? "bg-green-100 text-green-800 border-green-200" :
                    bet.conviction === "Medium" ? "bg-blue-100 text-blue-800 border-blue-200" :
                    "bg-slate-100 text-slate-600 border-slate-200"
                  }`}>{bet.conviction} Conviction</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${cat.bg} ${cat.text} ${cat.border}`}>
                    {bet.category}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded ${isLong ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-700"}`}>
                    {isLong ? "▲ LONG" : "▼ SHORT"}
                  </span>
                  <span className="text-xs text-slate-400">{bet.horizon}</span>
                </div>
              </div>

              {/* Main card body */}
              <div className="px-4 py-3">
                {/* Theme + question */}
                <div className="mb-2">
                  <div className="font-bold text-sm text-slate-800 mb-1">{bet.theme}</div>
                  <div className="text-xs text-slate-500 italic border-l-2 border-brand-300 pl-2">{bet.question}</div>
                </div>

                {/* Conviction probability bar — Kalshi style */}
                <div className="mb-3">
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-400 font-medium">YES probability</span>
                    <span className={`font-bold ${bet.conviction === "High" ? "text-green-600" : bet.conviction === "Medium" ? "text-blue-600" : "text-slate-500"}`}>{pct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className={`h-full rounded-full transition-all ${
                      bet.conviction === "High" ? "bg-green-400" :
                      bet.conviction === "Medium" ? "bg-blue-400" : "bg-slate-400"
                    }`} style={{ width: `${pct}%` }} />
                  </div>
                </div>

                {/* Owned exposure + watchlist plays */}
                <div className="space-y-2">
                  {bet.owned_in_theme.length > 0 && (
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2">
                      <div className="text-xs text-emerald-700 font-semibold mb-1">✓ Your exposure</div>
                      <div className="flex flex-wrap gap-1.5">
                        {bet.owned_in_theme.map(t => (
                          <Link key={t} href={`/stocks/${t}`}
                            className="text-xs font-mono font-bold text-emerald-800 bg-white border border-emerald-300 px-2 py-0.5 rounded hover:bg-emerald-50">
                            {t}
                          </Link>
                        ))}
                      </div>
                      <div className="text-xs text-emerald-600 mt-1">Already exposed to this theme ✓</div>
                    </div>
                  )}
                  {bet.plays.length > 0 && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                      <div className="text-xs text-slate-500 font-semibold mb-1">Potential plays to watch</div>
                      <div className="flex flex-wrap gap-1.5">
                        {bet.plays.map(t => (
                          <Link key={t} href={`/stocks/${t}`}
                            className="text-xs font-mono font-semibold text-brand-700 bg-white border border-brand-200 px-2 py-0.5 rounded hover:bg-brand-50">
                            {t}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Expand toggle */}
                <button
                  onClick={() => setExpandedId(isExpanded ? null : bet.id)}
                  className="mt-3 text-xs text-slate-400 hover:text-brand-600 font-medium flex items-center gap-1"
                >
                  {isExpanded ? "▲ Hide thesis" : "▼ Full thesis & risk"}
                </button>

                {/* Expanded: full thesis + risk */}
                {isExpanded && (
                  <div className="mt-3 pt-3 border-t border-slate-100 space-y-2">
                    <p className="text-xs text-slate-700 leading-relaxed">{bet.thesis}</p>
                    <div className="rounded-lg bg-orange-50 border border-orange-200 px-3 py-2">
                      <span className="text-xs font-semibold text-orange-700">⚠ Risk: </span>
                      <span className="text-xs text-orange-800">{bet.risk}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer note */}
      <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-500">
        <span className="font-semibold text-slate-600">How to read this: </span>
        These are macro directional theses, not trade signals. High conviction (85%) = strong structural tailwinds.
        "Your exposure" shows stocks you already own that benefit from the theme.
        Plays under "Watch" are complementary ideas not yet in your portfolio.
      </div>
    </div>
  );
}

// BetsPanel — compact panel used inside AdviserTab (kept for context)
// ---------------------------------------------------------------------------

function BetsPanel({ bets, onRefresh }: { bets: Bet[]; onRefresh: () => void }) {
  const catColor: Record<string, string> = {
    Secular: "bg-purple-50 text-purple-700",
    Cyclical: "bg-blue-50 text-blue-700",
    Geopolitical: "bg-orange-50 text-orange-700",
    Tactical: "bg-slate-100 text-slate-600",
  };

  return (
    <div className="rounded-xl border-2 border-brand-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <span className="text-base">🎯</span>
          <div className="text-sm font-bold text-slate-800">Macro Bets</div>
          <span className="text-xs bg-brand-100 text-brand-700 px-2 py-0.5 rounded-full font-medium">Long-term themes</span>
        </div>
        <button onClick={onRefresh} className="text-xs text-slate-400 hover:text-slate-600 underline">Refresh</button>
      </div>
      <p className="text-xs text-slate-500 mb-3">
        Kalshi-style directional theses — multi-year macro plays, not momentum calls.
        Broken short-term momentum in a Bullish theme is often the best entry, not an exit signal.
      </p>
      {bets.length === 0 ? (
        <div className="text-xs text-slate-400 py-2">Loading thematic ideas…</div>
      ) : (
        <div className="space-y-3">
          {bets.map((bet) => {
            const convStyle = bet.conviction === "High"
              ? "bg-green-100 text-green-800 border-green-200"
              : bet.conviction === "Medium"
              ? "bg-yellow-50 text-yellow-800 border-yellow-200"
              : "bg-slate-100 text-slate-600 border-slate-200";
            const dirStyle = bet.directional.includes("Long")
              ? "bg-emerald-50 text-emerald-700"
              : "bg-red-50 text-red-700";
            return (
              <div key={bet.id} className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <span className={`text-xs px-2 py-0.5 rounded-full border font-semibold ${convStyle}`}>
                        {bet.conviction} Conviction
                      </span>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${catColor[bet.category] ?? "bg-slate-100 text-slate-600"}`}>
                        {bet.category}
                      </span>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${dirStyle}`}>
                        {bet.directional}
                      </span>
                    </div>
                    <div className="font-semibold text-sm text-slate-800">{bet.theme}</div>
                  </div>
                  <div className="text-xs text-slate-400 whitespace-nowrap">{bet.horizon}</div>
                </div>
                <div className="text-xs text-slate-600 italic mb-2 border-l-2 border-brand-300 pl-2">{bet.question}</div>
                <p className="text-xs text-slate-700 leading-relaxed mb-3">{bet.thesis}</p>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="space-y-1.5">
                    {bet.plays.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs text-slate-400 font-medium">Watch:</span>
                        {bet.plays.map(t => (
                          <Link key={t} href={`/stocks/${t}`}
                            className="text-xs font-mono font-semibold text-brand-600 hover:underline bg-white border border-brand-200 px-1.5 py-0.5 rounded">
                            {t}
                          </Link>
                        ))}
                      </div>
                    )}
                    {bet.owned_in_theme && bet.owned_in_theme.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs text-emerald-600 font-semibold">✓ You hold:</span>
                        {bet.owned_in_theme.map(t => (
                          <span key={t} className="text-xs font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                            {t}
                          </span>
                        ))}
                        <span className="text-xs text-emerald-600">— already exposed to this theme</span>
                      </div>
                    )}
                  </div>
                  <div className="text-xs text-slate-400 flex items-start gap-1 max-w-xs">
                    <span className="text-orange-400 font-semibold shrink-0">Risk:</span>
                    <span>{bet.risk}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const VERDICT_STYLES: Record<string, string> = {
  Add:   "bg-green-100 text-green-800 border-green-200",
  Hold:  "bg-blue-50 text-blue-800 border-blue-200",
  Watch: "bg-yellow-50 text-yellow-800 border-yellow-200",
  Trim:  "bg-orange-50 text-orange-800 border-orange-200",
  Exit:  "bg-red-100 text-red-800 border-red-200",
};

const FIVE_YEAR_STYLES: Record<string, string> = {
  Bullish:  "text-green-700 bg-green-50 border-green-200",
  Neutral:  "text-blue-700 bg-blue-50 border-blue-200",
  Cautious: "text-orange-700 bg-orange-50 border-orange-200",
  Bearish:  "text-red-700 bg-red-50 border-red-200",
};

function SentimentGauge({ score, label, color }: { score: number; label: string; color: string }) {
  const pct = Math.max(5, Math.min(95, score));
  const trackColor = color === "green" ? "#16a34a" : color === "orange" ? "#ea580c" : color === "red" ? "#dc2626" : "#2563eb";
  return (
    <div className="flex flex-col items-center gap-1 w-full">
      <div className="relative w-full h-3 rounded-full bg-slate-100 overflow-hidden">
        <div className="absolute left-0 top-0 h-3 rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: trackColor }} />
        <div className="absolute top-0 h-3 w-0.5 bg-white/80" style={{ left: `${pct}%` }} />
      </div>
      <div className="flex justify-between w-full text-xs text-slate-400">
        <span>Extreme Fear</span>
        <span className="font-semibold" style={{ color: trackColor }}>{label} · {score}/100</span>
        <span>Greed</span>
      </div>
    </div>
  );
}

// Compact futures row for a single holding
interface HoldingFutures {
  ticker: string;
  status: "loading" | "done" | "error" | "unavailable";
  // NSE futures (near month only)
  futuresPrice?: number;
  spotPrice?: number;
  basis?: number;
  basisPct?: number;
  changePct?: number;
  openInterest?: number;
  oiChange?: number;
  oiChangePct?: number;
  volume?: number;
  expiry?: string;
  // US: index futures
  indexFutures?: { label: string; price: number; changePct: number | null }[];
  impliedForward?: number | null;
  impliedPremiumPct?: number | null;
  market?: string;
  errorMsg?: string;
}

function AdviserTab() {
  const [result, setResult] = useState<AdviserResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentiment, setSentiment] = useState<MarketSentiment | null>(null);
  const [bets, setBets] = useState<Bet[]>([]);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [futuresMap, setFuturesMap] = useState<Record<string, HoldingFutures>>({});

  useEffect(() => {
    runAnalysis();
    fetchSentiment();
    fetchBets();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-load futures after adviser result arrives
  useEffect(() => {
    if (!result || result.holdings.length === 0) return;
    const tickers = result.holdings.map(h => h.ticker);
    // Set all to loading
    setFuturesMap(Object.fromEntries(tickers.map(t => [t, { ticker: t, status: "loading" }])));
    // Fetch in parallel
    tickers.forEach(ticker => {
      fetch(`${BASE_URL}/api/stocks/${encodeURIComponent(ticker)}/futures`)
        .then(async res => {
          if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail ?? "unavailable"); }
          return res.json();
        })
        .then(d => {
          const isNSE = d.type === "single_stock_futures";
          if (isNSE && d.contracts?.length > 0) {
            const c = d.contracts[0];
            setFuturesMap(prev => ({ ...prev, [ticker]: {
              ticker, status: "done", market: "NSE",
              futuresPrice: c.futures_price, spotPrice: c.spot_price,
              basis: c.basis, basisPct: c.basis_pct, changePct: c.change_pct,
              openInterest: c.open_interest, oiChange: c.oi_change, oiChangePct: c.oi_change_pct,
              volume: c.volume, expiry: c.expiry,
            }}));
          } else if (d.type === "us_context") {
            setFuturesMap(prev => ({ ...prev, [ticker]: {
              ticker, status: "done", market: "US",
              indexFutures: (d.index_futures ?? []).slice(0, 2).map((f: { label: string; price: number; change_pct: number | null }) => ({
                label: f.label, price: f.price, changePct: f.change_pct,
              })),
              impliedForward: d.implied_forward?.forward ?? null,
              impliedPremiumPct: d.implied_forward?.premium_pct ?? null,
            }}));
          } else {
            setFuturesMap(prev => ({ ...prev, [ticker]: { ticker, status: "unavailable" } }));
          }
        })
        .catch(e => {
          setFuturesMap(prev => ({ ...prev, [ticker]: { ticker, status: "error", errorMsg: e.message } }));
        });
    });
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps

  async function runAnalysis() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BASE_URL}/api/my-stocks/holdings/adviser`);
      if (!res.ok) throw new Error(await res.text());
      setResult(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function fetchSentiment() {
    try {
      const res = await fetch(`${BASE_URL}/api/market/sentiment`);
      if (res.ok) setSentiment(await res.json());
    } catch { /* silent */ }
  }

  async function fetchBets() {
    try {
      const res = await fetch(`${BASE_URL}/api/my-stocks/holdings/bets`);
      if (res.ok) { const d = await res.json(); setBets(d.bets ?? []); }
    } catch { /* silent */ }
  }

  if (loading) return (
    <div className="flex items-center gap-3 py-16 justify-center text-sm text-slate-500">
      <span className="animate-spin text-lg">↻</span>
      Analysing your holdings…
    </div>
  );

  if (error) return (
    <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
  );

  if (!result || result.holdings.length === 0) return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-400">
      No holdings to analyse. Add some stocks in the Holdings tab first.
    </div>
  );

  const { summary, holdings, warnings, verdict_summary, sector_allocation, errors } = result;
  const scoreColor2 = (s: number) =>
    s >= 70 ? "text-green-600" : s >= 50 ? "text-yellow-600" : s >= 35 ? "text-orange-500" : "text-red-500";

  return (
    <div className="space-y-6">
      {/* Disclaimer */}
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 space-y-1">
        <div><strong>Analytical tool only.</strong> Verdicts are based on technical momentum scoring and sector-level research — not personalised financial advice. Always do your own research.</div>
        <div>
          <strong>How to read verdicts:</strong> A <span className="font-semibold">Watch</span> on a stock in a Bullish sector means momentum is weak <em>right now</em> — not that the thesis is broken.
          An <span className="font-semibold">Exit</span> only appears when both momentum AND the long-term sector outlook are weak.
          Check the 5-year thesis in the Details panel before acting on any verdict.
        </div>
      </div>

      {errors.length > 0 && (
        <div className="rounded-lg border border-orange-200 bg-orange-50 px-4 py-2.5 text-xs text-orange-800">
          Could not fetch data for: {errors.join(", ")}
        </div>
      )}

      {/* Market Sentiment */}
      {sentiment && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <div className="text-sm font-semibold text-slate-700">Market Sentiment</div>
            {sentiment.vix != null && (
              <span className="text-xs text-slate-400 font-mono">VIX {sentiment.vix.toFixed(1)} · {sentiment.vix_label}</span>
            )}
          </div>
          <SentimentGauge score={sentiment.overall_score} label={sentiment.overall_label} color={sentiment.overall_color} />
          <div className="mt-3 grid grid-cols-2 gap-3">
            {sentiment.indicators.map(ind => (
              <div key={ind.name} className="rounded-lg bg-slate-50 px-3 py-2">
                <div className="text-xs font-semibold text-slate-600">{ind.name}</div>
                <div className={`text-sm font-bold font-mono mt-0.5 ${ind.signal === "bullish" ? "text-green-600" : ind.signal === "bearish" ? "text-red-500" : "text-slate-700"}`}>
                  {ind.value}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">{ind.note}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Macro Bets — prominent placement before holdings ── */}
      <BetsPanel bets={bets} onRefresh={fetchBets} />

      {/* Summary bar */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[
          { label: "Portfolio Value", value: `$${summary.total_value.toLocaleString(undefined, { maximumFractionDigits: 0 })}` },
          {
            label: "Total G/L",
            value: `${summary.total_gain_loss >= 0 ? "+" : ""}$${Math.abs(summary.total_gain_loss).toLocaleString(undefined, { maximumFractionDigits: 0 })} (${summary.total_gain_loss_pct >= 0 ? "+" : ""}${summary.total_gain_loss_pct.toFixed(1)}%)`,
            color: summary.total_gain_loss >= 0 ? "text-green-600" : "text-red-500",
          },
          { label: "Momentum Score", value: summary.portfolio_score.toFixed(1), color: scoreColor2(summary.portfolio_score) },
          { label: "Positions", value: summary.holding_count.toString() },
        ].map(({ label, value, color }) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</div>
            <div className={`mt-1 text-xl font-bold font-mono ${color ?? "text-slate-800"}`}>{value}</div>
          </div>
        ))}
      </div>

      {/* Adviser summary */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1">Adviser Summary</div>
        <p className="text-sm text-slate-700">{verdict_summary}</p>
      </div>

      {/* Risk flags */}
      {warnings.length > 0 && (
        <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 space-y-1">
          <div className="text-xs font-semibold uppercase tracking-wide text-orange-700 mb-2">Risk Flags</div>
          {warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-2 text-xs text-orange-800">
              <span className="mt-0.5 shrink-0">⚠</span><span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* ── Derivatives at a glance ── */}
      {Object.keys(futuresMap).length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
            <div>
              <span className="text-sm font-semibold text-slate-700">Derivatives at a Glance</span>
              <span className="ml-2 text-xs text-slate-400">Near-month futures for each holding</span>
            </div>
            <span className="text-xs text-slate-400">Auto-loaded</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/60">
                  <th className="px-3 py-2 text-left font-semibold text-slate-500">Ticker</th>
                  <th className="px-3 py-2 text-left font-semibold text-slate-500">Market</th>
                  <th className="px-3 py-2 text-right font-semibold text-slate-500">Futures / Ref</th>
                  <th className="px-3 py-2 text-right font-semibold text-slate-500">Spot</th>
                  <th className="px-3 py-2 text-right font-semibold text-slate-500">Basis</th>
                  <th className="px-3 py-2 text-right font-semibold text-slate-500">Chg%</th>
                  <th className="px-3 py-2 text-right font-semibold text-slate-500">OI</th>
                  <th className="px-3 py-2 text-right font-semibold text-slate-500">OI Chg</th>
                  <th className="px-3 py-2 text-right font-semibold text-slate-500">Expiry</th>
                </tr>
              </thead>
              <tbody>
                {Object.values(futuresMap).map(f => {
                  if (f.status === "loading") return (
                    <tr key={f.ticker} className="border-b border-slate-50">
                      <td className="px-3 py-2 font-mono font-bold text-slate-700">{f.ticker.replace(".NS","").replace(".BO","")}</td>
                      <td colSpan={8} className="px-3 py-2 text-slate-400 italic">Loading…</td>
                    </tr>
                  );
                  if (f.status === "error" || f.status === "unavailable") return (
                    <tr key={f.ticker} className="border-b border-slate-50">
                      <td className="px-3 py-2 font-mono font-bold text-slate-700">{f.ticker.replace(".NS","").replace(".BO","")}</td>
                      <td colSpan={8} className="px-3 py-2 text-slate-400 italic">{f.errorMsg ?? "No futures data"}</td>
                    </tr>
                  );
                  if (f.market === "NSE") return (
                    <tr key={f.ticker} className="border-b border-slate-50 hover:bg-slate-50/50">
                      <td className="px-3 py-2">
                        <Link href={`/stocks/${f.ticker}`} className="font-mono font-bold text-brand-700 hover:underline">
                          {f.ticker.replace(".NS","").replace(".BO","")}
                        </Link>
                      </td>
                      <td className="px-3 py-2"><span className="bg-orange-50 text-orange-700 border border-orange-200 px-1.5 py-0.5 rounded text-[10px] font-semibold">NSE F&O</span></td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-slate-800">₹{(f.futuresPrice ?? 0).toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-500">₹{(f.spotPrice ?? 0).toLocaleString("en-IN")}</td>
                      <td className={`px-3 py-2 text-right font-mono font-semibold ${(f.basis ?? 0) >= 0 ? "text-green-600" : "text-red-500"}`}>
                        {f.basis != null ? `${f.basis >= 0 ? "+" : ""}${f.basis.toFixed(1)} (${f.basisPct?.toFixed(2)}%)` : "—"}
                      </td>
                      <td className={`px-3 py-2 text-right font-mono font-semibold ${(f.changePct ?? 0) >= 0 ? "text-green-600" : "text-red-500"}`}>
                        {f.changePct != null ? `${f.changePct >= 0 ? "+" : ""}${f.changePct.toFixed(2)}%` : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-600">{f.openInterest?.toLocaleString("en-IN") ?? "—"}</td>
                      <td className={`px-3 py-2 text-right font-mono font-semibold ${(f.oiChange ?? 0) >= 0 ? "text-green-600" : "text-red-500"}`}>
                        {f.oiChange != null ? `${f.oiChange >= 0 ? "▲" : "▼"} ${Math.abs(f.oiChange).toLocaleString("en-IN")}` : "—"}
                      </td>
                      <td className="px-3 py-2 text-right text-slate-400">{f.expiry ?? "—"}</td>
                    </tr>
                  );
                  // US: show index futures as summary
                  return (
                    <tr key={f.ticker} className="border-b border-slate-50 hover:bg-slate-50/50">
                      <td className="px-3 py-2">
                        <Link href={`/stocks/${f.ticker}`} className="font-mono font-bold text-brand-700 hover:underline">
                          {f.ticker}
                        </Link>
                      </td>
                      <td className="px-3 py-2"><span className="bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0.5 rounded text-[10px] font-semibold">US Index</span></td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700" colSpan={2}>
                        {(f.indexFutures ?? []).map(ix => (
                          <span key={ix.label} className="mr-3">
                            <span className="text-slate-400">{ix.label.split(" ")[0]}: </span>
                            <span className={ix.changePct != null && ix.changePct >= 0 ? "text-green-600 font-semibold" : "text-red-500 font-semibold"}>
                              {ix.price.toLocaleString()} ({ix.changePct != null ? `${ix.changePct >= 0 ? "+" : ""}${ix.changePct.toFixed(2)}%` : "—"})
                            </span>
                          </span>
                        ))}
                      </td>
                      <td className="px-3 py-2 text-right text-slate-400" colSpan={2}>
                        {f.impliedForward != null
                          ? <>Impl. fwd: <span className="font-mono font-semibold text-slate-700">${f.impliedForward.toFixed(2)}</span>
                            {f.impliedPremiumPct != null && <span className={`ml-1 ${f.impliedPremiumPct >= 0 ? "text-green-600" : "text-red-500"}`}>({f.impliedPremiumPct >= 0 ? "+" : ""}{f.impliedPremiumPct.toFixed(2)}%)</span>}
                          </>
                          : <span className="text-slate-400">No single-stock futures in US</span>}
                      </td>
                      <td colSpan={3} />
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Per-holding deep cards */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-700">Position Deep-Dive</h2>
        {holdings.map(h => {
          const verdict = h.verdict;
          const cls = VERDICT_STYLES[verdict.action] ?? VERDICT_STYLES.Watch;
          const glPct = h.gain_loss_pct;
          const deep = h.deep;
          const isExpanded = expandedTicker === h.ticker;
          const fyvStyle = deep ? (FIVE_YEAR_STYLES[deep.five_year_verdict] ?? FIVE_YEAR_STYLES.Neutral) : "";

          // Compute days held + annualised return
          const daysHeld = h.purchase_date
            ? Math.max(1, Math.floor((Date.now() - new Date(h.purchase_date).getTime()) / 86_400_000))
            : null;
          const annualisedReturn = (daysHeld && h.total_cost > 0)
            ? ((Math.pow(h.current_value / h.total_cost, 365 / daysHeld) - 1) * 100)
            : null;

          return (
            <div key={h.ticker} className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              {/* ── Header row ── */}
              <div className={`flex flex-wrap items-center gap-2 px-4 py-3 border-l-4 ${
                verdict.action === "Exit" ? "border-red-500" :
                verdict.action === "Trim" ? "border-orange-400" :
                verdict.action === "Add"  ? "border-green-500" :
                verdict.action === "Hold" ? "border-blue-400" : "border-yellow-400"
              }`}>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${cls}`}>{verdict.action}</span>
                <Link href={`/stocks/${h.ticker}`} className="text-base font-bold text-slate-800 hover:text-brand-600 hover:underline">
                  {h.ticker}
                </Link>
                <span className="text-xs text-slate-500 truncate max-w-[180px]">{h.company_name}</span>
                <span className="text-xs text-slate-400 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded">{h.sector}</span>
                {h.momentum_classification && (
                  <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${
                    h.momentum_classification.toLowerCase().includes("strong") ? "bg-green-50 text-green-700 border-green-200" :
                    h.momentum_classification.toLowerCase().includes("broken") || h.momentum_classification.toLowerCase().includes("no momentum") ? "bg-red-50 text-red-600 border-red-200" :
                    "bg-yellow-50 text-yellow-700 border-yellow-200"
                  }`}>{h.momentum_classification}</span>
                )}
                <div className="ml-auto flex items-center gap-3 text-xs font-mono">
                  <span className={`font-bold text-sm ${glPct >= 0 ? "text-green-600" : "text-red-500"}`}>
                    {glPct >= 0 ? "+" : ""}{glPct.toFixed(1)}%
                  </span>
                  <span className={`font-semibold ${scoreColor2(h.score)}`}>Score {h.score.toFixed(1)}</span>
                  <span className="text-slate-400">{h.weight.toFixed(1)}%</span>
                </div>
                <button
                  onClick={() => setExpandedTicker(isExpanded ? null : h.ticker)}
                  className="text-xs text-slate-400 hover:text-brand-600 font-medium border border-slate-200 rounded px-2 py-0.5 hover:border-brand-300"
                >
                  {isExpanded ? "Less ▲" : "Details ▼"}
                </button>
              </div>

              {/* ── Position numbers (always visible) ── */}
              <div className="px-4 py-2.5 border-t border-slate-100 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4 text-xs">
                <div>
                  <span className="text-slate-400">Shares</span>
                  <span className="ml-1.5 font-mono font-semibold text-slate-700">{h.shares.toLocaleString()}</span>
                </div>
                <div>
                  <span className="text-slate-400">Cost basis</span>
                  <span className="ml-1.5 font-mono font-semibold text-slate-700">${h.cost_basis_per_share.toFixed(2)}/sh</span>
                </div>
                <div>
                  <span className="text-slate-400">Current price</span>
                  <span className="ml-1.5 font-mono font-semibold text-slate-700">${h.current_price.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-slate-400">Value</span>
                  <span className="ml-1.5 font-mono font-semibold text-slate-700">${h.current_value.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>
                </div>
                <div>
                  <span className="text-slate-400">Total cost</span>
                  <span className="ml-1.5 font-mono font-semibold text-slate-700">${h.total_cost.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>
                </div>
                <div>
                  <span className="text-slate-400">G/L ($)</span>
                  <span className={`ml-1.5 font-mono font-semibold ${h.gain_loss >= 0 ? "text-green-600" : "text-red-500"}`}>
                    {h.gain_loss >= 0 ? "+" : ""}${Math.abs(h.gain_loss).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </span>
                </div>
                {daysHeld && (
                  <div>
                    <span className="text-slate-400">Held</span>
                    <span className="ml-1.5 font-mono font-semibold text-slate-700">
                      {daysHeld >= 365 ? `${(daysHeld / 365).toFixed(1)}y` : `${daysHeld}d`}
                      {h.purchase_date && <span className="text-slate-400 font-normal"> ({h.purchase_date})</span>}
                    </span>
                  </div>
                )}
                {annualisedReturn != null && Math.abs(annualisedReturn) < 1000 && (
                  <div>
                    <span className="text-slate-400">Ann. return</span>
                    <span className={`ml-1.5 font-mono font-semibold ${annualisedReturn >= 0 ? "text-green-600" : "text-red-500"}`}>
                      {annualisedReturn >= 0 ? "+" : ""}{annualisedReturn.toFixed(1)}%/yr
                    </span>
                  </div>
                )}
              </div>

              {/* ── Verdict reason (always visible) ── */}
              <div className="px-4 py-2 border-t border-slate-100 text-xs text-slate-600 italic bg-slate-50/50">
                {verdict.reason}
              </div>

              {/* ── Expanded deep analysis ── */}
              {isExpanded && deep && (
                <div className="border-t border-slate-200 px-4 py-4 space-y-4 bg-slate-50/40">

                  {/* MA position bar */}
                  {(h.ma_50 != null || h.ma_200 != null) && (
                    <div className="rounded-lg bg-white border border-slate-200 px-3 py-2.5">
                      <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Price vs Moving Averages</div>
                      <div className="space-y-2">
                        {h.ma_50 != null && (() => {
                          const above = h.current_price > h.ma_50;
                          const pctFromMa = ((h.current_price - h.ma_50) / h.ma_50 * 100);
                          return (
                            <div className="flex items-center gap-3 text-xs">
                              <span className="w-16 text-slate-400 shrink-0">50-day MA</span>
                              <span className="font-mono text-slate-600 w-16 shrink-0">${h.ma_50.toFixed(2)}</span>
                              <span className={`font-semibold ${above ? "text-green-600" : "text-red-500"}`}>
                                {above ? "▲" : "▼"} {above ? "+" : ""}{pctFromMa.toFixed(1)}% {above ? "above" : "below"}
                              </span>
                            </div>
                          );
                        })()}
                        {h.ma_200 != null && (() => {
                          const above = h.current_price > h.ma_200;
                          const pctFromMa = ((h.current_price - h.ma_200) / h.ma_200 * 100);
                          return (
                            <div className="flex items-center gap-3 text-xs">
                              <span className="w-16 text-slate-400 shrink-0">200-day MA</span>
                              <span className="font-mono text-slate-600 w-16 shrink-0">${h.ma_200.toFixed(2)}</span>
                              <span className={`font-semibold ${above ? "text-green-600" : "text-red-500"}`}>
                                {above ? "▲" : "▼"} {above ? "+" : ""}{pctFromMa.toFixed(1)}% {above ? "above" : "below"}
                              </span>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2">
                    {/* Risks */}
                    <div className="rounded-lg bg-white border border-red-100 px-3 py-2.5">
                      <div className="text-xs font-semibold uppercase tracking-wide text-red-600 mb-2">Risks</div>
                      <ul className="space-y-1.5">
                        {deep.risks.map((r, i) => (
                          <li key={i} className="flex items-start gap-1.5 text-xs text-slate-700">
                            <span className="text-red-400 shrink-0 mt-0.5">•</span>{r}
                          </li>
                        ))}
                      </ul>
                    </div>
                    {/* What's working */}
                    <div className="rounded-lg bg-white border border-green-100 px-3 py-2.5">
                      <div className="text-xs font-semibold uppercase tracking-wide text-green-700 mb-2">What&apos;s Working</div>
                      <ul className="space-y-1.5">
                        {deep.whats_working.map((w, i) => (
                          <li key={i} className="flex items-start gap-1.5 text-xs text-slate-700">
                            <span className="text-green-500 shrink-0 mt-0.5">✓</span>{w}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* 5-year thesis */}
                  <div className={`rounded-lg border p-3 ${fyvStyle}`}>
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-xs font-bold uppercase tracking-wide">5-Year Outlook: {deep.five_year_verdict}</span>
                    </div>
                    <p className="text-xs leading-relaxed">{deep.five_year_thesis}</p>
                    {(deep.sector_tailwinds.length > 0 || deep.sector_headwinds.length > 0) && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {deep.sector_tailwinds.slice(0, 3).map(t => (
                          <span key={t} className="rounded-full bg-green-100 text-green-800 px-2 py-0.5 text-xs">↑ {t}</span>
                        ))}
                        {deep.sector_headwinds.slice(0, 3).map(t => (
                          <span key={t} className="rounded-full bg-red-50 text-red-700 px-2 py-0.5 text-xs">↓ {t}</span>
                        ))}
                      </div>
                    )}
                  </div>

                  {h.notes && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                      <span className="font-semibold">Your note: </span>{h.notes}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Sector allocation */}
      {Object.keys(sector_allocation).length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold text-slate-700 mb-3">Sector Allocation</div>
          <div className="space-y-2">
            {Object.entries(sector_allocation).sort((a, b) => b[1] - a[1]).map(([sector, pct]) => (
              <div key={sector} className="flex items-center gap-3">
                <div className="w-28 text-xs text-slate-600 truncate">{sector}</div>
                <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div className={`h-2 rounded-full ${pct > 40 ? "bg-red-400" : pct > 25 ? "bg-orange-400" : "bg-brand-500"}`}
                    style={{ width: `${Math.min(pct, 100)}%` }} />
                </div>
                <div className={`text-xs font-mono font-semibold w-10 text-right ${pct > 40 ? "text-red-600" : "text-slate-700"}`}>
                  {pct.toFixed(1)}%
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <button onClick={() => { runAnalysis(); fetchSentiment(); fetchBets(); }}
          className="text-xs text-slate-400 hover:text-slate-700 underline">
          Refresh all
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Options chain panel (US stocks only)
// ---------------------------------------------------------------------------

interface OptionRow {
  contract: string;
  strike: number;
  last: number;
  bid: number;
  ask: number;
  volume: number;
  open_interest: number;
  iv: number | null;
  itm: boolean;
}

interface OptionsSummary {
  total_call_vol: number;
  total_put_vol: number;
  total_call_oi: number;
  total_put_oi: number;
  pc_ratio_vol: number | null;
  pc_ratio_oi: number | null;
  bias: string;
  bias_color: string;
  top_call_oi_strike: number | null;
  top_put_oi_strike: number | null;
}

interface OptionsData {
  ticker: string;
  expiry: string;
  current_price: number;
  calls: OptionRow[];
  puts: OptionRow[];
  summary?: OptionsSummary;
}

function OptionsPanel({ ticker, currentPrice }: { ticker: string; currentPrice?: number | null }) {
  const [expiries, setExpiries] = useState<string[]>([]);
  const [selectedExpiry, setSelectedExpiry] = useState<string>("");
  const [side, setSide] = useState<"calls" | "puts">("calls");
  const [data, setData] = useState<OptionsData | null>(null);
  const [loadingExpiries, setLoadingExpiries] = useState(true);
  const [loadingChain, setLoadingChain] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setLoadingExpiries(true);
    fetch(`${BASE_URL}/api/stocks/${ticker}/options/expiries`)
      .then(r => r.json())
      .then(d => {
        const exps: string[] = d.expiries ?? [];
        setExpiries(exps);
        if (exps.length > 0) {
          setSelectedExpiry(exps[0]);
        }
        setLoadingExpiries(false);
      })
      .catch(() => { setErr("Could not load options data."); setLoadingExpiries(false); });
  }, [ticker]);

  useEffect(() => {
    if (!selectedExpiry) return;
    setLoadingChain(true);
    setData(null);
    fetch(`${BASE_URL}/api/stocks/${ticker}/options/chain?expiry=${encodeURIComponent(selectedExpiry)}`)
      .then(r => r.json())
      .then(d => { setData(d); setLoadingChain(false); })
      .catch(() => { setErr("Could not load chain."); setLoadingChain(false); });
  }, [ticker, selectedExpiry]);

  if (err) return <div className="px-4 py-3 text-xs text-red-600">{err}</div>;
  if (loadingExpiries) return <div className="px-4 py-3 text-xs text-slate-400">Loading options…</div>;
  if (expiries.length === 0) return <div className="px-4 py-3 text-xs text-slate-400">No options available for {ticker}.</div>;

  const rows = data ? (side === "calls" ? data.calls : data.puts) : [];
  const cp = data?.current_price ?? currentPrice ?? 0;

  return (
    <div className="bg-slate-50 border-t border-brand-100 px-4 py-4">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <span className="text-xs font-semibold text-slate-600">Options · {ticker}</span>
        {cp > 0 && <span className="text-xs text-slate-400 font-mono">Current: ${cp.toFixed(2)}</span>}
        <div className="flex gap-1 ml-auto">
          {expiries.slice(0, 8).map(e => (
            <button
              key={e}
              onClick={() => setSelectedExpiry(e)}
              className={`rounded px-2 py-0.5 text-xs font-mono ${
                selectedExpiry === e ? "bg-brand-600 text-white" : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
              }`}
            >
              {e}
            </button>
          ))}
        </div>
        <div className="flex rounded-md border border-slate-200 overflow-hidden text-xs">
          <button onClick={() => setSide("calls")} className={`px-3 py-1 font-semibold ${side === "calls" ? "bg-green-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}>Calls</button>
          <button onClick={() => setSide("puts")} className={`px-3 py-1 font-semibold ${side === "puts" ? "bg-red-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}>Puts</button>
        </div>
      </div>

      {/* Directional bias summary */}
      {data?.summary && (
        <div className="mb-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs space-y-2">
          {/* Bias pill + headline */}
          <div className="flex items-center gap-3 flex-wrap">
            <span className={`font-bold text-sm px-3 py-1 rounded-full ${
              data.summary.bias_color === "green"   ? "bg-green-100 text-green-800" :
              data.summary.bias_color === "emerald" ? "bg-emerald-100 text-emerald-800" :
              data.summary.bias_color === "orange"  ? "bg-orange-100 text-orange-800" :
              data.summary.bias_color === "red"     ? "bg-red-100 text-red-800" :
              "bg-slate-100 text-slate-700"
            }`}>
              {data.summary.bias}
            </span>
            <span className="text-slate-600">
              Market is positioning{" "}
              <strong>{data.summary.bias.toLowerCase()}</strong> based on options flow
              {data.summary.pc_ratio_vol != null && (
                <> — put/call ratio: <span className="font-mono font-semibold">{data.summary.pc_ratio_vol.toFixed(2)}</span>
                  {data.summary.pc_ratio_vol < 0.8 ? " (more calls than puts = bullish lean)" :
                   data.summary.pc_ratio_vol > 1.2 ? " (more puts than calls = bearish/hedging)" :
                   " (balanced)"}</>
              )}
            </span>
          </div>
          {/* Volume bar */}
          <div>
            <div className="flex justify-between text-slate-400 mb-0.5">
              <span>Call Vol {data.summary.total_call_vol.toLocaleString()}</span>
              <span>Put Vol {data.summary.total_put_vol.toLocaleString()}</span>
            </div>
            <div className="relative h-2 rounded-full bg-slate-100 overflow-hidden flex">
              {(() => {
                const total = data.summary.total_call_vol + data.summary.total_put_vol;
                const callPct = total > 0 ? (data.summary.total_call_vol / total) * 100 : 50;
                return (
                  <>
                    <div className="h-full bg-green-400 rounded-l-full" style={{ width: `${callPct}%` }} />
                    <div className="h-full bg-red-400 rounded-r-full flex-1" />
                  </>
                );
              })()}
            </div>
            <div className="flex justify-between text-slate-400 mt-0.5">
              <span className="text-green-600 font-semibold">▲ Calls</span>
              <span className="text-red-500 font-semibold">Puts ▼</span>
            </div>
          </div>
          {/* Gamma walls */}
          {(data.summary.top_call_oi_strike || data.summary.top_put_oi_strike) && (
            <div className="flex gap-4 flex-wrap border-t border-slate-100 pt-2">
              {data.summary.top_call_oi_strike && (
                <div>
                  <span className="text-green-600 font-semibold">Call wall (resistance):</span>
                  <span className="font-mono ml-1">${data.summary.top_call_oi_strike.toFixed(2)}</span>
                  <span className="text-slate-400 ml-1">— highest call OI strike</span>
                </div>
              )}
              {data.summary.top_put_oi_strike && (
                <div>
                  <span className="text-red-500 font-semibold">Put wall (support):</span>
                  <span className="font-mono ml-1">${data.summary.top_put_oi_strike.toFixed(2)}</span>
                  <span className="text-slate-400 ml-1">— highest put OI strike</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {loadingChain ? (
        <div className="text-xs text-slate-400 py-2">Loading chain…</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left">
                {["Strike", "Last", "Bid", "Ask", "Volume", "OI", "IV %", "ITM"].map(h => (
                  <th key={h} className="pb-1.5 pr-4 font-semibold text-slate-500">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const isAtm = cp > 0 && Math.abs(row.strike - cp) === Math.min(...rows.map(r => Math.abs(r.strike - cp)));
                const topOiStrike = side === "calls" ? data?.summary?.top_call_oi_strike : data?.summary?.top_put_oi_strike;
                const isWall = topOiStrike != null && row.strike === topOiStrike;
                return (
                  <tr key={i} className={`border-b border-slate-100 ${isAtm ? "bg-brand-50 font-semibold" : ""} ${isWall ? "ring-1 ring-inset ring-amber-300 bg-amber-50" : ""} ${row.itm ? "text-slate-800" : "text-slate-500"}`}>
                    <td className="py-1 pr-4 font-mono">
                      ${row.strike.toFixed(2)}
                      {isAtm && <span className="ml-1 text-brand-600 text-xs">ATM</span>}
                      {isWall && <span className="ml-1 text-amber-600 text-xs font-bold">⚡Wall</span>}
                    </td>
                    <td className="py-1 pr-4 font-mono">${row.last.toFixed(2)}</td>
                    <td className="py-1 pr-4 font-mono">${row.bid.toFixed(2)}</td>
                    <td className="py-1 pr-4 font-mono">${row.ask.toFixed(2)}</td>
                    <td className="py-1 pr-4 font-mono">{row.volume.toLocaleString()}</td>
                    <td className="py-1 pr-4 font-mono">{row.open_interest.toLocaleString()}</td>
                    <td className="py-1 pr-4 font-mono">{row.iv != null ? `${row.iv}%` : "—"}</td>
                    <td className="py-1 pr-4">{row.itm ? <span className="text-green-700 font-semibold">✓</span> : <span className="text-slate-300">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <div className="py-2 text-xs text-slate-400">No data for this expiry.</div>}
        </div>
      )}
      <div className="mt-3 rounded-lg bg-white border border-slate-200 px-3 py-3 text-xs text-slate-600 space-y-3">
        {/* Glossary */}
        <div>
          <div className="font-semibold text-slate-700 text-xs uppercase tracking-wide mb-1.5">What am I looking at?</div>
          <div className="space-y-1">
            <div><span className="font-semibold">Strike</span> — the price at which you can buy (call) or sell (put) the stock.</div>
            <div><span className="font-semibold">Bid / Ask</span> — what buyers pay / sellers ask for the contract. The spread is your transaction cost.</div>
            <div><span className="font-semibold">Volume / OI</span> — how many contracts traded today / how many are open. Higher = more liquid, easier to exit.</div>
            <div><span className="font-semibold">IV%</span> — Implied Volatility. High IV = market expects big moves (options are expensive); low IV = calm.</div>
            <div><span className="font-semibold">ITM</span> — In The Money. A call is ITM when the stock is <em>above</em> the strike; a put when it&apos;s <em>below</em>.</div>
            <div><span className="font-semibold">ATM</span> — At The Money (highlighted in blue) — closest strike to the current stock price.</div>
          </div>
        </div>

        {/* Trend reading */}
        <div className="border-t border-slate-100 pt-3">
          <div className="font-semibold text-slate-700 text-xs uppercase tracking-wide mb-1.5">Reading the Chain — What trends to look for</div>
          <div className="space-y-2">
            <div>
              <span className="font-semibold text-slate-700">IV spike = big move expected.</span>
              {" "}If IV% is significantly higher than usual (especially before earnings or news), the market is pricing in a large move in either direction. Buying options is expensive. Selling premium (covered calls, cash-secured puts) is attractive when IV is elevated.
            </div>
            <div>
              <span className="font-semibold text-slate-700">High OI at a specific strike = price magnet.</span>
              {" "}When a strike has much higher Open Interest than others, market makers are hedging at that level — it acts as support (high OI put strikes) or resistance (high OI call strikes). Stocks often gravitate toward, or stall at, high-OI strikes near expiry. This is called a gamma wall.
            </div>
            <div>
              <span className="font-semibold text-slate-700">Calls vs Puts volume = directional bias.</span>
              {" "}More call volume than puts → traders are positioning for upside. More puts than calls (put/call ratio &gt; 1) → the market is hedging or betting on a decline. Extreme readings are often contrarian signals — excessive put buying can signal a bottom, excessive call buying a top.
            </div>
            <div>
              <span className="font-semibold text-slate-700">IV skew = fear direction.</span>
              {" "}Compare IV% across strikes. If puts (below ATM) have higher IV than calls (above ATM), the market is paying a fear premium — traders expect downside more than upside. When calls are skewing higher, it suggests demand for upside exposure (often in takeover or breakout situations).
            </div>
            <div>
              <span className="font-semibold text-slate-700">Calls above ATM with heavy volume = breakout bet.</span>
              {" "}Large call volume at OTM strikes above the current price is often an institution or hedge fund positioning for a breakout. Watch for unusually large single transactions (block trades) versus the typical daily volume.
            </div>
          </div>
        </div>

        <div className="text-slate-400 border-t border-slate-100 pt-2">Options data via yfinance · US stocks only · ~15 min delay · Not financial advice.</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

type Tab = "holdings" | "watchlist" | "search" | "portfolio" | "adviser" | "bets";

export default function MyStocksPage() {
  const [tab, setTab] = useState<Tab>("holdings");

  const tabs: { key: Tab; label: string }[] = [
    { key: "holdings", label: "My Holdings" },
    { key: "bets", label: "🎯 Macro Bets" },
    { key: "adviser", label: "Adviser" },
    { key: "watchlist", label: "Watchlist" },
    { key: "search", label: "Search" },
    { key: "portfolio", label: "Portfolio Analysis" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">My Stocks</h1>
        <p className="mt-1 text-sm text-slate-500">
          Track your holdings, manage your watchlist, and analyse your portfolio — all in one place.
        </p>
      </div>

      {/* Tab bar */}
      <div className="overflow-x-auto scrollbar-none -mx-4 px-4 sm:mx-0 sm:px-0">
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm w-max sm:w-fit">
          {tabs.map(({ key, label }) => (
            <button key={key} onClick={() => setTab(key)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                tab === key ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50"
              }`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "holdings" && <HoldingsTab />}
      {tab === "bets" && <BetsTab />}
      {tab === "watchlist" && <WatchlistTab />}
      {tab === "search" && <SearchTab />}
      {tab === "adviser" && <AdviserTab />}
      {tab === "portfolio" && <PortfolioAnalysisTab />}
    </div>
  );
}
