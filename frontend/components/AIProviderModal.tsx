"use client";

import { useState, useEffect } from "react";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface AIConfig {
  provider: "anthropic" | "openai" | "groq" | "ollama";
  api_key: string;
  model: string | null;
  ollama_url: string;
}

const SESSION_KEY = "ymani_ai_config";

export function loadAIConfig(): AIConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as AIConfig) : null;
  } catch {
    return null;
  }
}

export function saveAIConfig(cfg: AIConfig): void {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(cfg));
}

export function clearAIConfig(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

// ── Provider definitions ──────────────────────────────────────────────────────

interface ProviderDef {
  id: AIConfig["provider"];
  name: string;
  tagline: string;
  detail: string;
  freeTier: boolean;
  needsKey: boolean;
  signupUrl?: string;
  defaultModel: string;
  modelPlaceholder: string;
}

const PROVIDERS: ProviderDef[] = [
  {
    id: "ollama",
    name: "Ollama",
    tagline: "Local — Completely free",
    detail: "Runs on your Mac. No internet or API key needed.",
    freeTier: true,
    needsKey: false,
    defaultModel: "llama3.1",
    modelPlaceholder: "llama3.1",
  },
  {
    id: "groq",
    name: "Groq",
    tagline: "LLaMA 3.1 — Free tier",
    detail: "14,400 requests/day free. Extremely fast inference.",
    freeTier: true,
    needsKey: true,
    signupUrl: "https://console.groq.com",
    defaultModel: "llama-3.1-70b-versatile",
    modelPlaceholder: "llama-3.1-70b-versatile",
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    tagline: "Best reasoning quality",
    detail: "claude-sonnet-4-6 — superior analysis and writing.",
    freeTier: false,
    needsKey: true,
    signupUrl: "https://console.anthropic.com",
    defaultModel: "claude-sonnet-4-6",
    modelPlaceholder: "claude-sonnet-4-6",
  },
  {
    id: "openai",
    name: "OpenAI GPT-4o",
    tagline: "Excellent quality",
    detail: "GPT-4o — widely used, strong reasoning.",
    freeTier: false,
    needsKey: true,
    signupUrl: "https://platform.openai.com",
    defaultModel: "gpt-4o",
    modelPlaceholder: "gpt-4o",
  },
];

// ── CodeBlock ─────────────────────────────────────────────────────────────────

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  }

  return (
    <div className="relative mt-1.5 flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 pr-16">
      <code className="flex-1 font-mono text-xs text-slate-100 break-all">{code}</code>
      <button
        onClick={copy}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-xs font-medium text-slate-400 hover:bg-slate-700 hover:text-white transition-colors shrink-0"
      >
        {copied ? "✓ Copied" : "Copy"}
      </button>
    </div>
  );
}

// ── Ollama setup steps ────────────────────────────────────────────────────────

const OLLAMA_STEPS = [
  {
    num: 1,
    title: "Install Ollama",
    desc: "Install Ollama on your Mac using Homebrew:",
    code: "brew install ollama",
    note: (
      <span>
        Or download directly from{" "}
        <a href="https://ollama.ai" target="_blank" rel="noopener noreferrer"
          className="font-medium text-violet-600 hover:underline">
          ollama.ai
        </a>
      </span>
    ),
  },
  {
    num: 2,
    title: "Start Ollama",
    desc: "Start Ollama as a background service:",
    code: "brew services start ollama",
    note: "Ollama runs in your menu bar. You will see the Ollama icon when it is running.",
  },
  {
    num: 3,
    title: "Download the AI model",
    desc: "Download LLaMA 3.1 (4.9 GB — one time only):",
    code: "ollama pull llama3.1",
    note: "This takes 5–10 minutes on first run. The model is saved to ~/.ollama/models/",
  },
  {
    num: 4,
    title: "Stop Ollama when not needed",
    desc: "To stop Ollama and free memory:",
    code: "brew services stop ollama",
  },
  {
    num: 5,
    title: "Check if running",
    desc: "Verify Ollama is active:",
    code: "brew services info ollama",
  },
];

function OllamaSetupSteps({
  defaultExpanded,
}: {
  defaultExpanded: boolean;
}) {
  const [open, setOpen] = useState(defaultExpanded);

  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <button
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg transition-colors"
      >
        <span>Setup instructions</span>
        <span className="text-slate-400 text-sm">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="border-t border-slate-100 px-3 pb-3 pt-2 space-y-3">
          {OLLAMA_STEPS.map(step => (
            <div key={step.num} className="flex gap-3">
              <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 mt-0.5">
                {step.num}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-slate-800">{step.title}</p>
                {step.desc && (
                  <p className="text-xs text-slate-500 mt-0.5">{step.desc}</p>
                )}
                <CodeBlock code={step.code} />
                {step.note && (
                  <p className="text-xs text-slate-400 mt-1">
                    {typeof step.note === "string" ? step.note : step.note}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────

interface Props {
  onClose: () => void;
  onSave: (cfg: AIConfig) => void;
  initialConfig?: AIConfig | null;
}

export default function AIProviderModal({ onClose, onSave, initialConfig }: Props) {
  // Pre-select Ollama when no existing config; otherwise restore the saved provider
  const [selectedId, setSelectedId] = useState<AIConfig["provider"]>(
    initialConfig?.provider ?? "ollama"
  );
  const [apiKey, setApiKey] = useState(initialConfig?.api_key ?? "");
  // Use host.docker.internal so backend (inside Docker) can reach Ollama on the Mac host
  const [ollamaUrl, setOllamaUrl] = useState(
    initialConfig?.ollama_url ?? "http://host.docker.internal:11434"
  );
  const [customModel, setCustomModel] = useState(initialConfig?.model ?? "");
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Setup steps expanded by default only when user has not configured Ollama before
  const setupDefaultExpanded = initialConfig?.provider !== "ollama";

  const selected = PROVIDERS.find(p => p.id === selectedId) ?? PROVIDERS[0];

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function handleSave() {
    if (!selected) return;
    if (selected.needsKey && !apiKey.trim()) return;
    const cfg: AIConfig = {
      provider: selectedId,
      api_key: apiKey.trim(),
      model: customModel.trim() || null,
      ollama_url: ollamaUrl.trim() || "http://host.docker.internal:11434",
    };
    saveAIConfig(cfg);
    onSave(cfg);
    onClose();
  }

  const canSave = selected != null &&
    (!selected.needsKey || apiKey.trim().length > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-800 to-slate-700 text-white flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-bold">Choose AI Provider</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Your key is stored in session memory only — never sent to our servers.
            </p>
          </div>
          <button onClick={onClose} className="text-slate-300 hover:text-white text-xl leading-none">×</button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Provider grid */}
          <div className="grid grid-cols-2 gap-3">
            {PROVIDERS.map(p => {
              const isSelected = selectedId === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => {
                    setSelectedId(p.id);
                    setApiKey("");
                    setCustomModel("");
                  }}
                  className={`text-left rounded-xl border-2 px-4 py-3 transition-all ${
                    isSelected
                      ? "border-violet-500 bg-violet-50"
                      : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-1">
                    <span className="text-sm font-bold text-slate-800">{p.name}</span>
                    {p.freeTier && (
                      <span className="shrink-0 rounded-full bg-green-100 px-1.5 py-0.5 text-xs font-semibold text-green-700">
                        Free
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">{p.tagline}</p>
                  <p className="mt-1 text-xs text-slate-400 leading-relaxed">{p.detail}</p>
                </button>
              );
            })}
          </div>

          {/* Selected provider config */}
          {selected && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-4">

              {/* Ollama section */}
              {selected.id === "ollama" && (
                <>
                  {/* Setup steps (collapsible) */}
                  <OllamaSetupSteps defaultExpanded={setupDefaultExpanded} />

                  {/* URL field */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Ollama Server URL
                    </label>
                    <input
                      type="text"
                      value={ollamaUrl}
                      onChange={e => setOllamaUrl(e.target.value)}
                      placeholder="http://host.docker.internal:11434"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                    <p className="mt-1 text-xs text-slate-400">
                      Uses <code className="font-mono">host.docker.internal</code> so the backend
                      (running in Docker) can reach Ollama on your Mac.
                    </p>
                  </div>

                  {/* Ready confirmation */}
                  <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2.5">
                    <span className="text-green-600 font-bold shrink-0 mt-0.5">✓</span>
                    <p className="text-xs text-green-800">
                      <span className="font-semibold">Ollama is configured</span> — make sure it is
                      running before clicking <em>Get AI Portfolio Suggestion</em>.
                    </p>
                  </div>
                </>
              )}

              {/* API key input for other providers */}
              {selected.needsKey && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {selected.name} API Key
                    {selected.signupUrl && (
                      <a
                        href={selected.signupUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2 font-normal text-violet-600 hover:underline"
                      >
                        Get a key →
                      </a>
                    )}
                  </label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={e => setApiKey(e.target.value)}
                    placeholder={`Paste your ${selected.name} API key`}
                    autoFocus
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                  <p className="mt-1 text-xs text-slate-400">
                    Stored in sessionStorage for this tab only. Cleared when you close the tab.
                  </p>
                </div>
              )}

              {/* Advanced: custom model */}
              <div>
                <button
                  onClick={() => setShowAdvanced(v => !v)}
                  className="text-xs text-slate-400 hover:text-slate-600"
                >
                  {showAdvanced ? "▾" : "▸"} Advanced: custom model
                </button>
                {showAdvanced && (
                  <div className="mt-2">
                    <input
                      type="text"
                      value={customModel}
                      onChange={e => setCustomModel(e.target.value)}
                      placeholder={`Default: ${selected.defaultModel}`}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={!canSave}
              className="rounded-lg bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Use {selected?.name ?? "Provider"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
