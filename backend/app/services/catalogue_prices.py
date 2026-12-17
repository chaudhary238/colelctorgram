"""Price spread for a database entry (founder 2026-12-17: no single "Avg price").

An average can be pushed up or down on purpose, so the item page shows every price:
"Most paid ₹X – ₹Y" (the middle half), a median marker, and one dot per collector.
  - one price per collector: their most recently updated copy (owned → what they paid,
    pre-order → the total), INR only, zero/blank ignored;
  - only owners contribute (prices come from collection items, never free text);
  - no minimum count (founder: show from the first price);
  - outliers (beyond 1.5 × the middle-half spread) are flagged so the UI greys them,
    never dropped.
"""
from __future__ import annotations

from statistics import median


def _quantile(sorted_vals: list[int], q: float) -> float:
    """Linear-interpolated quantile of an already-sorted list."""
    if len(sorted_vals) == 1:
        return float(sorted_vals[0])
    pos = (len(sorted_vals) - 1) * q
    lo = int(pos)
    hi = min(lo + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo)


def price_spread(prices: list[int]) -> dict:
    """prices in paise → the payload the item page draws."""
    vals = sorted(p for p in prices if p and p > 0)
    if not vals:
        return {"count": 0, "prices": [], "median": None, "low": None, "high": None, "min": None, "max": None}
    q1, q3 = _quantile(vals, 0.25), _quantile(vals, 0.75)
    iqr = q3 - q1
    lo_fence, hi_fence = q1 - 1.5 * iqr, q3 + 1.5 * iqr
    return {
        "count": len(vals),
        "median": round(median(vals)),
        "low": round(q1),
        "high": round(q3),
        "min": vals[0],
        "max": vals[-1],
        "prices": [{"value": v, "outlier": len(vals) >= 4 and (v < lo_fence or v > hi_fence)} for v in vals],
    }
