"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type AlertType = "price_above" | "price_below" | "score_above" | "score_below" | "thesis_change";

interface Alert {
  alert_id: string;
  ticker: string;
  alert_type: AlertType;
  threshold: number;
  note: string;
  created_at: string;
  triggered: boolean;
  current_value: number | null;
  triggered_at: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ALERT_TYPE_LABELS: Record<AlertType, string> = {
  price_above: "Price rises above",
  price_below: "Price falls below",
  score_above: "Momentum score rises above",
  score_below: "Momentum score falls below",
  thesis_change: "Thesis becomes Weakening or Broken",
};

const ALERT_TYPE_UNIT: Record<AlertType, string> = {
  price_above: "$",
  price_below: "$",
  score_above: "pts",
  score_below: "pts",
  thesis_change: "",
};

function alertDescription(a: Alert) {
  if (a.alert_type === "thesis_change") {
    return `${a.ticker} thesis becomes Weakening or Broken`;
  }
  const unit = ALERT_TYPE_UNIT[a.alert_type];
  const val = unit === "$" ? `$${a.threshold.toFixed(2)}` : a.threshold.toFixed(1);
  return `${a.ticker} — ${ALERT_TYPE_LABELS[a.alert_type]} ${val}`;
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function AlertsPage() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkLoading, setCheckLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [triggeredMessage, setTriggeredMessage] = useState<string | null>(null);

  // Form state
  const [formTicker, setFormTicker] = useState("");
  const [formType, setFormType] = useState<AlertType>("price_above");
  const [formThreshold, setFormThreshold] = useState("");
  const [formNote, setFormNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [formAdding, setFormAdding] = useState(false);

  async function fetchAlerts() {
    setLoading(true);
    try {
      const res = await fetch(`${BASE_URL}/api/alerts`, { cache: "no-store" });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      const data = await res.json();
      setAlerts(data.alerts ?? data);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchAlerts(); }, []);

  async function handleAddAlert(e: React.FormEvent) {
    e.preventDefault();
    const ticker = formTicker.trim().toUpperCase();
    if (!ticker) { setFormError("Ticker is required."); return; }
    const threshold = formType === "thesis_change" ? 0 : parseFloat(formThreshold);
    if (formType !== "thesis_change" && (isNaN(threshold) || threshold <= 0)) {
      setFormError("Enter a valid threshold value.");
      return;
    }

    setFormAdding(true);
    setFormError(null);
    try {
      const res = await fetch(`${BASE_URL}/api/alerts/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker, alert_type: formType, threshold, note: formNote }),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      setFormTicker(""); setFormThreshold(""); setFormNote("");
      await fetchAlerts();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setFormAdding(false);
    }
  }

  async function handleCheckAlerts() {
    setCheckLoading(true);
    setTriggeredMessage(null);
    try {
      const res = await fetch(`${BASE_URL}/api/alerts/check`, { cache: "no-store" });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      const triggered = await res.json();
      const count = (triggered.triggered ?? triggered).length;
      setTriggeredMessage(
        count > 0
          ? `${count} alert${count !== 1 ? "s" : ""} triggered.`
          : "No alerts triggered at current market levels."
      );
      await fetchAlerts();
    } catch (err: unknown) {
      setTriggeredMessage(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCheckLoading(false);
    }
  }

  async function handleDelete(alertId: string) {
    try {
      await fetch(`${BASE_URL}/api/alerts/${alertId}`, { method: "DELETE" });
      setAlerts(prev => prev.filter(a => a.alert_id !== alertId));
    } catch {
      // ignore
    }
  }

  const needsThreshold = formType !== "thesis_change";

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Price & Score Alerts</h1>
        <p className="mt-1 text-sm text-slate-500">
          Set alerts for price levels, momentum score thresholds, or thesis status changes.
          Alerts are checked on demand — click "Check Alerts Now" to evaluate against live data.
          <span className="ml-1 text-amber-700">Alerts reset on backend restart (in-memory, Phase 6).</span>
        </p>
      </div>

      {/* Add alert form */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-base font-semibold text-slate-700">Add Alert</h2>
        <form onSubmit={handleAddAlert} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Ticker</label>
            <input
              type="text" placeholder="AAPL"
              value={formTicker}
              onChange={e => setFormTicker(e.target.value.toUpperCase())}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Alert Type</label>
            <select
              value={formType}
              onChange={e => setFormType(e.target.value as AlertType)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="price_above">Price rises above threshold</option>
              <option value="price_below">Price falls below threshold</option>
              <option value="score_above">Momentum score rises above threshold</option>
              <option value="score_below">Momentum score falls below threshold</option>
              <option value="thesis_change">Thesis becomes Weakening or Broken</option>
            </select>
          </div>
          {needsThreshold ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Threshold {formType.startsWith("price") ? "(USD)" : "(Score 0–100)"}
              </label>
              <input
                type="number" min={0} step={formType.startsWith("price") ? 0.01 : 1}
                placeholder={formType.startsWith("price") ? "200.00" : "70"}
                value={formThreshold}
                onChange={e => setFormThreshold(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
          ) : (
            <div className="flex items-end pb-0.5">
              <p className="text-xs text-slate-400 italic">
                Triggers when thesis is Weakening or Broken — no threshold needed.
              </p>
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Note (optional)</label>
            <input
              type="text" placeholder="Breakout watch"
              value={formNote}
              onChange={e => setFormNote(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit" disabled={formAdding}
              className="w-full rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {formAdding ? "Adding…" : "Add Alert"}
            </button>
          </div>
        </form>
        {formError && <p className="mt-2 text-sm text-red-600">{formError}</p>}
      </div>

      {/* Check alerts now */}
      <div className="flex items-center gap-4">
        <button
          onClick={handleCheckAlerts}
          disabled={checkLoading}
          className="rounded-md bg-slate-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {checkLoading ? "Checking…" : "Check Alerts Now"}
        </button>
        {triggeredMessage && (
          <span className={`text-sm font-medium ${triggeredMessage.startsWith("Error") ? "text-red-600" : "text-slate-700"}`}>
            {triggeredMessage}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white py-16 text-center text-slate-400">
          Loading alerts…
        </div>
      )}

      {!loading && alerts.length === 0 && !error && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-400">
          No alerts set. Add one above.
        </div>
      )}

      {alerts.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-3">
            <h2 className="text-base font-semibold text-slate-700">
              Active Alerts ({alerts.length})
              {alerts.filter(a => a.triggered).length > 0 && (
                <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                  {alerts.filter(a => a.triggered).length} triggered
                </span>
              )}
            </h2>
          </div>
          <table className="w-full border-collapse text-sm">
            <thead className="border-b border-slate-100 bg-slate-50">
              <tr>
                {["Ticker", "Alert Condition", "Threshold", "Current Value", "Status", "Note", "Created", ""].map(h => (
                  <th key={h} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {alerts.map(a => (
                <tr
                  key={a.alert_id}
                  className={a.triggered ? "bg-green-50 hover:bg-green-100" : "hover:bg-slate-50"}
                >
                  <td className="px-3 py-3 font-semibold">
                    <Link href={`/stocks/${a.ticker}`} className="text-brand-600 hover:underline">
                      {a.ticker}
                    </Link>
                  </td>
                  <td className="px-3 py-3 text-slate-600 max-w-[200px]">
                    {ALERT_TYPE_LABELS[a.alert_type]}
                  </td>
                  <td className="px-3 py-3 font-mono text-slate-700">
                    {a.alert_type === "thesis_change" ? "—" :
                      a.alert_type.startsWith("price") ? `$${a.threshold.toFixed(2)}` : a.threshold.toFixed(1)
                    }
                  </td>
                  <td className="px-3 py-3 font-mono text-slate-600">
                    {a.current_value != null
                      ? a.alert_type.startsWith("price") ? `$${a.current_value.toFixed(2)}` : a.current_value.toFixed(1)
                      : "—"}
                  </td>
                  <td className="px-3 py-3">
                    {a.triggered ? (
                      <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">
                        Triggered {a.triggered_at ? `· ${new Date(a.triggered_at).toLocaleTimeString()}` : ""}
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">
                        Watching
                      </span>
                    )}
                  </td>
                  <td className="max-w-[140px] truncate px-3 py-3 text-xs text-slate-500">
                    {a.note || "—"}
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-400">
                    {new Date(a.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-3 py-3">
                    <button
                      onClick={() => handleDelete(a.alert_id)}
                      className="text-slate-300 hover:text-red-500"
                      title="Delete alert"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
