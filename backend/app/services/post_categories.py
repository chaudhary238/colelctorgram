"""v9 post categories — several per post, plus "general" (Other). Founder 2026-12-17."""
from __future__ import annotations

OTHER = "general"
VALID = {"figures", "diecast", "kits", "designer", "tcg", OTHER}


def normalise(categories: list[str] | None, category: str | None = None) -> list[str]:
    """Clean list in pick order; Other only on its own; defaults to Other."""
    raw = list(categories or []) or ([category] if category else [])
    out: list[str] = []
    for c in raw:
        c = (c or "").strip()
        if c in VALID and c not in out:
            out.append(c)
    real = [c for c in out if c != OTHER]
    return real or [OTHER]


def primary(cats: list[str]) -> str | None:
    """The legacy single `category`: first real category, None for Other."""
    return next((c for c in cats if c != OTHER), None)


def of(post) -> list[str]:
    """A post's categories, for posts written before the list existed too."""
    return getattr(post, "categories", None) or ([post.category] if post.category else [OTHER])
