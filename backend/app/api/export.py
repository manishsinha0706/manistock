import asyncio
import csv
import io
from datetime import date

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.api.scanner import _scan_sync
from app.schemas import ScannerRequest

router = APIRouter(prefix="/export", tags=["export"])

_CSV_FIELDS = [
    "ticker", "company_name", "sector", "exchange", "market_cap",
    "close",
    "return_1m", "return_3m", "return_6m", "return_12m_ex_last_month",
    "rsi_14", "ma_20", "ma_50", "ma_200",
    "avg_volume_20d", "relative_volume", "volatility_annualized", "pct_below_52w_high",
    "price_momentum_score", "relative_strength_score",
    "trend_quality_score", "volume_confirmation_score",
    "base_score", "final_score",
    "momentum_classification", "risk_classification",
]


@router.post("/csv")
async def export_csv(req: ScannerRequest) -> StreamingResponse:
    """
    Run the scanner and stream the results as a CSV file.
    Accepts the same request body as POST /scanner/run.
    """
    as_of = req.as_of_date or date.today()

    scan_result = await asyncio.to_thread(_scan_sync, req, as_of)

    def _generate():
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=_CSV_FIELDS, extrasaction="ignore")
        writer.writeheader()
        yield buf.getvalue()

        for row in scan_result.results:
            buf = io.StringIO()
            writer = csv.DictWriter(buf, fieldnames=_CSV_FIELDS, extrasaction="ignore")
            data = row.model_dump()
            # Flatten penalties to a semicolon-separated string
            data["penalties"] = "; ".join(
                f"{p['name']}({p['value']})" for p in data.get("penalties", [])
            )
            # Format returns as percentages
            for key in ("return_1m", "return_3m", "return_6m", "return_12m_ex_last_month"):
                if data.get(key) is not None:
                    data[key] = f"{data[key] * 100:.2f}%"
            writer.writerow(data)
            yield buf.getvalue()

    filename = f"scanner_{req.universe}_{as_of}.csv"
    return StreamingResponse(
        _generate(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
