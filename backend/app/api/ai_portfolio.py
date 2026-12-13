import json
import logging
from typing import Optional

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.config import get_settings

router = APIRouter(prefix="/ai", tags=["ai"])
logger = logging.getLogger(__name__)

# ── Defaults ──────────────────────────────────────────────────────────────────

PROVIDER_DEFAULTS = {
    "anthropic": "claude-sonnet-4-6",
    "openai":    "gpt-4o",
    "groq":      "llama-3.1-70b-versatile",
    "ollama":    "llama3.1",
}

PROVIDER_META = [
    {
        "id": "groq",
        "name": "Groq (LLaMA 3.1)",
        "description": "Free tier available — 14,400 requests/day",
        "free_tier": True,
        "needs_key": True,
        "signup_url": "https://console.groq.com",
    },
    {
        "id": "ollama",
        "name": "Ollama (Local)",
        "description": "Runs on your Mac, completely free, no internet",
        "free_tier": True,
        "needs_key": False,
        "signup_url": None,
    },
    {
        "id": "anthropic",
        "name": "Anthropic Claude",
        "description": "Best reasoning quality",
        "free_tier": False,
        "needs_key": True,
        "signup_url": "https://console.anthropic.com",
    },
    {
        "id": "openai",
        "name": "OpenAI GPT-4o",
        "description": "Excellent quality",
        "free_tier": False,
        "needs_key": True,
        "signup_url": "https://platform.openai.com",
    },
]

# ── Pydantic schemas ──────────────────────────────────────────────────────────

class PortfolioSuggestionRequest(BaseModel):
    scanner_results: list[dict]
    regime: str
    top_n: int = 5
    provider: str = "anthropic"
    api_key: Optional[str] = None
    model: Optional[str] = None
    ollama_url: str = "http://localhost:11434"


class AIPick(BaseModel):
    ticker: str
    company_name: str
    allocation_pct: float
    thesis: str
    score: float


class PortfolioSuggestionResponse(BaseModel):
    picks: list[AIPick]
    strategy_note: str
    disclaimer: str
    provider_used: str


class ProviderInfo(BaseModel):
    id: str
    name: str
    description: str
    free_tier: bool
    needs_key: bool
    signup_url: Optional[str]
    configured: bool


class ProvidersResponse(BaseModel):
    providers: list[ProviderInfo]


# ── Provider calls ────────────────────────────────────────────────────────────

def _strip_fences(raw: str) -> str:
    if "```" in raw:
        raw = raw.split("```")[1].lstrip("json").strip()
        if "```" in raw:
            raw = raw.split("```")[0].strip()
    return raw.strip()


def _call_anthropic(api_key: str, model: str, prompt: str) -> str:
    try:
        from anthropic import Anthropic
    except ImportError:
        raise HTTPException(status_code=503, detail="anthropic package not installed. Rebuild the backend.")
    client = Anthropic(api_key=api_key)
    response = client.messages.create(
        model=model,
        max_tokens=1000,
        messages=[{"role": "user", "content": prompt}],
    )
    return response.content[0].text


def _call_openai(api_key: str, model: str, prompt: str) -> str:
    try:
        from openai import OpenAI
    except ImportError:
        raise HTTPException(status_code=503, detail="openai package not installed. Rebuild the backend.")
    client = OpenAI(api_key=api_key)
    response = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": prompt}],
        max_tokens=1000,
    )
    return response.choices[0].message.content or ""


def _call_groq(api_key: str, model: str, prompt: str) -> str:
    try:
        from groq import Groq
    except ImportError:
        raise HTTPException(status_code=503, detail="groq package not installed. Rebuild the backend.")
    client = Groq(api_key=api_key)
    response = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": prompt}],
        max_tokens=1000,
    )
    return response.choices[0].message.content or ""


def _call_ollama(ollama_url: str, model: str, prompt: str) -> str:
    url = ollama_url.rstrip("/") + "/api/generate"
    try:
        r = httpx.post(
            url,
            json={"model": model, "prompt": prompt, "stream": False},
            timeout=120.0,
        )
        r.raise_for_status()
        return r.json()["response"]
    except httpx.ConnectError:
        raise HTTPException(
            status_code=503,
            detail=f"Cannot connect to Ollama at {ollama_url}. Make sure Ollama is running: `ollama serve`",
        )
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=502, detail=f"Ollama error: {exc.response.text}")
    except KeyError:
        raise HTTPException(status_code=502, detail="Unexpected response format from Ollama.")


# ── Prompt builder ────────────────────────────────────────────────────────────

def _build_prompt(regime: str, stock_list: str, top_n: int, example_ticker: str) -> str:
    return f"""You are a portfolio manager analyzing momentum stocks.

Current market regime: {regime}

Top momentum stocks available:
{stock_list}

Suggest a concentrated portfolio of exactly {top_n} stocks. For each stock provide:
1. Ticker symbol
2. Allocation percentage (must sum to 100%)
3. One sentence conviction thesis

Format your response as JSON only:
{{
  "picks": [
    {{
      "ticker": "{example_ticker}",
      "allocation": 25,
      "thesis": "Your reasoning here"
    }}
  ],
  "strategy_note": "One sentence on the overall portfolio approach given the current regime."
}}

Base your picks only on the stocks provided above. Do not invent tickers."""


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("/providers", response_model=ProvidersResponse)
async def list_providers() -> ProvidersResponse:
    settings = get_settings()
    providers = []
    for meta in PROVIDER_META:
        if meta["id"] == "ollama":
            configured = True  # always listed — user just needs Ollama installed
        elif meta["id"] == "anthropic":
            configured = bool(settings.anthropic_api_key)
        else:
            configured = False  # openai/groq keys come from the frontend per-session
        providers.append(ProviderInfo(**meta, configured=configured))
    return ProvidersResponse(providers=providers)


@router.post("/portfolio-suggestion", response_model=PortfolioSuggestionResponse)
async def get_portfolio_suggestion(
    body: PortfolioSuggestionRequest,
) -> PortfolioSuggestionResponse:
    provider = body.provider.lower()
    if provider not in PROVIDER_DEFAULTS:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown provider '{provider}'. Supported: {', '.join(PROVIDER_DEFAULTS)}",
        )

    model = body.model or PROVIDER_DEFAULTS[provider]
    settings = get_settings()

    # Resolve API key: prefer per-request key, fall back to env for Anthropic
    api_key = body.api_key
    if not api_key and provider == "anthropic":
        api_key = settings.anthropic_api_key
    if provider != "ollama" and not api_key:
        raise HTTPException(
            status_code=400,
            detail=f"No API key provided for {provider}. Pass it in the request body.",
        )

    results = body.scanner_results[:20]
    top_n = min(body.top_n, 10)

    # Use the top scorer as the prompt example — never hardcode a ticker
    example_ticker = results[0].get("ticker", "TICKER") if results else "TICKER"

    stock_list = "\n".join(
        f"- {r.get('ticker')}: {r.get('company_name')} | "
        f"Score: {r.get('final_score', 0):.1f} | "
        f"Sector: {r.get('sector', 'N/A')} | "
        f"Market Cap: ${(r.get('market_cap') or 0) / 1e9:.1f}B | "
        f"3M Return: {((r.get('return_3m') or 0) * 100):.1f}% | "
        f"RSI: {r.get('rsi_14', 50) or 50:.0f}"
        for r in results
    )

    prompt = _build_prompt(body.regime, stock_list, top_n, example_ticker)

    try:
        if provider == "anthropic":
            raw = _call_anthropic(api_key, model, prompt)
        elif provider == "openai":
            raw = _call_openai(api_key, model, prompt)
        elif provider == "groq":
            raw = _call_groq(api_key, model, prompt)
        else:  # ollama
            raw = _call_ollama(body.ollama_url, model, prompt)

        data = json.loads(_strip_fences(raw))

    except HTTPException:
        raise
    except json.JSONDecodeError as exc:
        logger.error("LLM returned non-JSON (%s): %s", provider, exc)
        # Fall back to the top scorer rather than failing hard
        if results:
            top = results[0]
            data = {
                "picks": [{
                    "ticker": top.get("ticker", ""),
                    "allocation": 100,
                    "thesis": f"Top momentum scorer with score {top.get('final_score', 0):.1f}.",
                }],
                "strategy_note": "Fallback: AI response was unparseable; showing top momentum pick.",
            }
        else:
            raise HTTPException(status_code=502, detail="AI returned an unparseable response. Please retry.")
    except Exception as exc:
        logger.error("LLM error (%s): %s", provider, exc)
        raise HTTPException(status_code=502, detail=f"AI API error: {exc}")

    ticker_map = {r.get("ticker"): r for r in body.scanner_results}

    picks = [
        AIPick(
            ticker=p["ticker"],
            company_name=ticker_map.get(p["ticker"], {}).get("company_name", p["ticker"]),
            allocation_pct=float(p.get("allocation_pct") or p.get("allocation") or 20.0),
            thesis=p["thesis"],
            score=float(ticker_map.get(p["ticker"], {}).get("final_score", 0) or 0),
        )
        for p in data.get("picks", [])
    ]

    provider_display = {
        "anthropic": f"Anthropic ({model})",
        "openai":    f"OpenAI ({model})",
        "groq":      f"Groq/{model}",
        "ollama":    f"Ollama/{model} (local)",
    }.get(provider, provider)

    return PortfolioSuggestionResponse(
        picks=picks,
        strategy_note=data.get("strategy_note", ""),
        disclaimer=(
            "This is an AI-generated suggestion for research purposes only — "
            "not financial advice. Always conduct your own due diligence before investing."
        ),
        provider_used=provider_display,
    )
