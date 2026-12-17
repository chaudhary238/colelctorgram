"""Canonical database fields (design_v9 DbSchema) and the mapper from stored data.

Founder decision 2026-12-17: v9's per-category lists are canonical. Existing values are
mapped onto them; any value outside a list moves to the closest option, else "Other".
A value we simply don't know stays EMPTY (the item page shows "Add →" so collectors
can contribute it). The lists live in app/data/catalogue_fields.json, shared with the
frontend (src/lib/catalogue_fields.json — a test keeps the copies identical).

`map_entry()` is pure: it reads a row's title / brand / scale / ingest attributes and
returns {"brand": canonical-brand-to-store, "fields": {field_id: value}}.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

_DATA = Path(__file__).resolve().parent.parent / "data" / "catalogue_fields.json"
OTHER = "Other"


@lru_cache
def spec() -> dict:
    return json.loads(_DATA.read_text())


def fields_for(category: str) -> list[dict]:
    return spec()["schema"].get(category, [])


def options(category: str, field_id: str, game: str | None = None) -> list[str]:
    if category == "tcg" and field_id == "set":
        return spec()["tcg_sets"].get(game or "", [OTHER])
    for f in fields_for(category):
        if f["id"] == field_id:
            return f["options"]
    return []


def _n(s: str | None) -> str:
    """Normalise for matching: lowercase, accents folded, punctuation dropped."""
    s = (s or "").lower().replace("é", "e").replace("&", "and")
    return re.sub(r"[^a-z0-9/%]+", "", s)


def _exact(category: str, field_id: str, value: str | None, game: str | None = None) -> str | None:
    if not value:
        return None
    nv = _n(value)
    for o in options(category, field_id, game):
        if _n(o) == nv:
            return o
    return None


def _other(category: str, field_id: str) -> str:
    opts = options(category, field_id)
    return next((o for o in opts if o.startswith("Original / Other")), OTHER)


def _kw(text: str, table: list[tuple[tuple[str, ...], str]]) -> str | None:
    """First table entry whose keyword appears in `text` (word-ish match)."""
    t = f" {text.lower()} "
    for kws, val in table:
        if any(k in t for k in kws):
            return val
    return None


# ── alias tables (keys normalised with _n) ──────────────────────────────────────

# Stored "brand" values that are really a LINE (or a maker alias) → (brand, line).
FIG_BRAND_ALIASES: dict[str, tuple[str, str | None]] = {
    _n("S.H.Figuarts"): ("Bandai", "S.H.Figuarts"),
    _n("Figuarts ZERO"): ("Bandai", "Figuarts ZERO"),
    _n("MAFEX"): ("Medicom Toy", "Mafex"),
    _n("Medicom"): ("Medicom Toy", None),
    _n("Marvel Legends"): ("Hasbro", "Marvel Legends"),
    _n("Revoltech"): ("Kaiyodo", "Revoltech"),
    _n("Amazing Yamaguchi"): ("Kaiyodo", "Revoltech"),
    _n("Mezco Toyz"): ("Mezco", None),
    _n("Mezco Toys"): ("Mezco", None),
    _n("INART"): ("Inart", None),
    _n("INART / Queen Studios"): ("Inart", None),
    _n("JADA Toys"): ("Jada Toys", None),
    _n("Bandai Spirits"): ("Bandai", None),
    _n("Tamashii Nations"): ("Bandai", None),
    _n("Good Smile"): ("Good Smile Company", None),
    _n("Max Factory"): ("Max Factory", None),
}
FIG_LINE_ALIASES = {
    _n("MAFEX"): "Mafex", _n("Figuarts"): "S.H.Figuarts", _n("Amazing Yamaguchi"): "Revoltech",
    _n("One:12 Collective"): "One:12 Collective",
}
FIG_TITLE_LINES = [
    (("movie masterpiece", " mms"), "Movie Masterpiece (MMS)"),
    (("television masterpiece", " tms"), "Television Masterpiece (TMS)"),
    (("cosbaby",), "Cosbaby"),
    (("premium format",), "Premium Format"),
    (("nendoroid",), "Nendoroid"),
    (("figma",), "Figma"),
    (("pop up parade",), "Pop Up Parade"),
    (("one:12", "one 12 collective"), "One:12 Collective"),
    (("black series",), "Star Wars: The Black Series"),
    (("marvel legends",), "Marvel Legends"),
    (("dc multiverse",), "DC Multiverse"),
]
FIG_TYPES = [
    (("statue", "diorama"), "Statue"),
    (("bust",), "Bust"),
    (("nendoroid", "chibi", "cosbaby"), "Chibi / Nendoroid"),
    (("prize figure",), "Prize figure"),
    (("scale figure", "pvc"), "Scale figure (PVC)"),
]
FRANCHISES = [
    (("star wars", "mandalorian", "boba fett", "darth", "jedi", "stormtrooper"), "Star Wars"),
    (("batman", "superman", "dc comics", " dc ", "justice league", "joker", "wonder woman", "the flash", "aquaman", "harley quinn", "green lantern", "suicide squad", "gotham"), "DC"),
    (("marvel", "spider-man", "spiderman", "iron man", "avengers", "x-men", "deadpool", "captain america", "thor", "hulk", "black panther", "guardians of the galaxy", "venom", "wolverine", "loki", "doctor strange", "ant-man", "fantastic four", "black widow"), "Marvel"),
    (("dragon ball",), "Dragon Ball"),
    (("naruto", "boruto"), "Naruto"),
    (("one piece",), "One Piece"),
    (("demon slayer", "kimetsu"), "Demon Slayer"),
    (("jujutsu",), "Jujutsu Kaisen"),
    (("my hero academia",), "My Hero Academia"),
    (("attack on titan",), "Attack on Titan"),
    (("gundam",), "Gundam"),
    (("transformers",), "Transformers"),
    (("g.i. joe", "gi joe"), "G.I. Joe"),
    (("masters of the universe", "he-man", "motu"), "Masters of the Universe"),
    (("tmnt", "ninja turtles"), "TMNT"),
    (("godzilla",), "Godzilla"),
    (("alien", "predator"), "Alien & Predator"),
    (("halo",), "Halo"),
    (("pokemon", "pokémon"), "Pokémon"),
    (("harry potter",), "Harry Potter"),
    (("lord of the rings", "hobbit"), "Lord of the Rings"),
]

DIECAST_BRAND_ALIASES = {_n("Tomytec"): "Tomica", _n("PopRace"): "Pop Race", _n("AUTOart"): "AutoArt"}
DIECAST_LINES = [
    (("tomica limited vintage", "tomica vintage", "tlv"), "Tomica Limited Vintage"),
    (("tomica premium",), "Tomica Premium"),
    (("car culture",), "Hot Wheels Car Culture"),
    (("red line club", " rlc"), "Red Line Club (RLC)"),
    (("boulevard",), "Hot Wheels Boulevard"),
    (("team transport",), "Hot Wheels Team Transport"),
    (("global64",), "Tarmac Works Global64"),
    (("hobby64",), "Tarmac Works Hobby64"),
]
DIECAST_VEHICLES = [
    (("motorcycle", "motorbike", " bike", "scooter"), "Motorcycle"),
    (("truck", " van", "bus ", " bus", "lorry", "pickup", "trailer"), "Truck & van"),
    (("aircraft", "airplane", "jet ", "helicopter"), "Aircraft"),
    (("tank", "military", "humvee"), "Military"),
    (("excavator", "bulldozer", "crane", "dump"), "Construction"),
    (("train", "locomotive", "shinkansen"), "Train"),
    (("gt3", "gt500", "racing", "race car", "le mans", "formula", "#"), "Race car"),
]
MAKES = [
    (("nissan", "datsun", "skyline", "gt-r", "gtr", "fairlady", "silvia", "cedric", "gloria", "laurel"), "Nissan"),
    (("toyota", "lexus", "supra", "corolla", "crown", "land cruiser", "ae86", "celica", "hiace"), "Toyota"),
    (("honda", "nsx", "civic", "integra", "s2000"), "Honda"),
    (("mazda", "rx-7", "rx7", "miata", "savanna"), "Mazda"),
    (("mitsubishi", "lancer", "evo ", "pajero"), "Mitsubishi"),
    (("subaru", "impreza", "wrx", "brz"), "Subaru"),
    (("porsche",), "Porsche"), (("ferrari",), "Ferrari"), (("lamborghini",), "Lamborghini"),
    (("mclaren",), "McLaren"), (("bugatti",), "Bugatti"), (("aston martin",), "Aston Martin"),
    (("bmw",), "BMW"), (("mercedes", "amg"), "Mercedes-Benz"), (("audi",), "Audi"),
    (("volkswagen", " vw "), "Volkswagen"), (("ford", "mustang"), "Ford"),
    (("chevrolet", "chevy", "corvette", "camaro"), "Chevrolet"), (("dodge", "charger", "challenger"), "Dodge"),
    (("mahindra",), "Mahindra"), (("maruti",), "Maruti Suzuki"), (("tata ",), "Tata"),
]
DIECAST_RELEASES = [(("super treasure hunt",), "Super Treasure Hunt"), (("treasure hunt",), "Treasure Hunt"), (("chase",), "Chase"), (("limited edition",), "Limited edition")]

KIT_GRADES = {
    _n("High Grade (HG)"): "HG", _n("Master Grade (MG)"): "MG", _n("Real Grade (RG)"): "RG",
    _n("Perfect Grade (PG)"): "PG", _n("Entry Grade (EG)"): "EG",
}
KIT_TITLE_GRADES = [(("mgex",), "MGEX"), (("re/100",), "RE/100"), (("full mechanics",), "Full Mechanics"), (("hi-resolution", "hirm"), "Hi-Resolution"), ((" sd ", "sdcs", "sd gundam"), "SD")]

DESIGNER_BRAND_ALIASES = {_n("POP MART"): "Pop Mart", _n("Popmart"): "Pop Mart", _n("Bearbrick"): "Medicom Toy", _n("Medicom"): "Medicom Toy"}
DESIGNER_IP = {
    _n("THE MONSTERS"): "Labubu (The Monsters)", _n("LABUBU"): "Labubu (The Monsters)",
    _n("SKULLPANDA"): "Skullpanda", _n("MOLLY"): "Molly", _n("DIMOO"): "Dimoo", _n("HIRONO"): "Hirono",
    _n("CRYBABY"): "Crybaby", _n("HACIPUPU"): "Hacipupu", _n("PUCKY"): "Pucky", _n("Peach Riot"): "Peach Riot",
}
DESIGNER_FORMATS = [(("mega",), "Large / Mega"), (("plush", "pendant"), "Vinyl plush"), (("blind box", "series", "figures"), "Blind box"), ((" pop!", "funko pop"), "Funko Pop")]
DESIGNER_SIZES = [(("1000%",), "1000%"), (("400%",), "400%"), (("100%",), "100%"), (("mega",), "Mega")]

TCG_GAMES = {_n("One Piece Card Game"): "One Piece", _n("One Piece TCG"): "One Piece", _n("Lorcana"): "Disney Lorcana"}
TCG_PRODUCTS = [
    (("elite trainer box", " etb", "fat pack"), "Elite Trainer Box"),
    (("booster box", "booster display", "box display", "display box", " display "), "Booster box"),
    (("case",), "Sealed case"),
    (("booster pack", "blister", "single pack", "3 pack", "tournament pack", "prerelease pack", "prerelease kit",
      "intro pack", "participation pack", "booster", " pack "), "Booster pack"),
    (("deck",), "Starter deck"),
    (("collection", " tin", "premium box", "gift box", "bundle", "trainer kit", "build & battle", "battle box", " box"), "Collection box / tin"),
    (("promo",), "Promo"),
]
# "Ninetales — Base #12": a named card with a set number is a single.
_SINGLE_RE = re.compile(r"#\s*\d+\s*$")
TCG_LANG = {"en": "English", "jp": "Japanese", "ja": "Japanese", "kr": "Korean", "ko": "Korean", "zh": "Chinese", "cn": "Chinese"}

_SCALE_RE = re.compile(r"^1\s*[/:]\s*(\d+)$")


def _scale(category: str, raw: str | None) -> str | None:
    if not raw:
        return None
    r = raw.strip().lower()
    if "non" in r or re.search(r"\d+\s*(cm|inch|in\b|mm)", r):
        return _exact(category, "scale", "Non-scale") or OTHER
    m = _SCALE_RE.match(r)
    if not m:
        return OTHER
    return _exact(category, "scale", f"1/{m.group(1)}") or OTHER


def map_entry(category: str, title: str | None, brand: str | None, scale: str | None, attributes: dict | None) -> dict:
    """→ {"brand": str|None, "fields": {...}} — canonical values only, unknowns omitted."""
    a = attributes or {}
    t = f"{title or ''}"
    f: dict[str, str] = {}
    canon_brand: str | None = None

    if category == "figures":
        alias = FIG_BRAND_ALIASES.get(_n(brand)) or FIG_BRAND_ALIASES.get(_n(a.get("manufacturer")))
        if alias:
            canon_brand, line = alias
            if line:
                f["line"] = line
        canon_brand = canon_brand or _exact("figures", "brand", brand) or _exact("figures", "brand", a.get("manufacturer")) or (OTHER if brand else None)
        line = FIG_LINE_ALIASES.get(_n(a.get("line"))) or _exact("figures", "line", a.get("line")) \
            or FIG_LINE_ALIASES.get(_n(a.get("item_type"))) or _exact("figures", "line", a.get("item_type")) or _kw(t, FIG_TITLE_LINES)
        if line:
            f["line"] = line
        typ = _kw(t, FIG_TYPES) or ("Action figure" if (a.get("item_type") in ("Action Figures", "Figuarts", "Revoltech") or f.get("line")) else None)
        if typ:
            f["type"] = typ
        fr = _kw(f"{a.get('series') or ''} {t}", FRANCHISES)
        if fr:
            f["franchise"] = fr
        elif a.get("series"):
            f["franchise"] = _other("figures", "franchise")
        sc = _scale("figures", scale)
        if sc:
            f["scale"] = sc

    elif category == "diecast":
        b = brand or a.get("manufacturer")
        canon_brand = DIECAST_BRAND_ALIASES.get(_n(b)) or _exact("diecast", "brand", b) or (OTHER if b else None)
        line = _kw(f"{a.get('series') or ''} {t}", DIECAST_LINES)
        if not line and _n(a.get("series")) == _n("Tomica"):
            line = "Tomica Regular"
        if not line and canon_brand in ("Mini GT", "Inno64", "Pop Race", "Kaido House", "Majorette"):
            line = canon_brand
        if not line and a.get("series"):
            line = OTHER
        if line:
            f["line"] = line
        sc = _scale("diecast", scale)
        if sc:
            f["scale"] = sc
        if a.get("item_type") in ("Completed Models", "Toys") or not a.get("item_type"):
            veh = _kw(t, DIECAST_VEHICLES) or ("Car" if a.get("item_type") == "Completed Models" else None)
        else:
            veh = OTHER  # tyre/wheel sets, accessories, figures
        if veh:
            f["vehicle"] = veh
        mk = _kw(f" {t} ", MAKES)
        if mk:
            f["make"] = mk
        rel = _kw(t, DIECAST_RELEASES)
        if rel:
            f["release"] = rel

    elif category == "kits":
        canon_brand = _exact("kits", "brand", brand) or (OTHER if brand else None)
        grade = KIT_GRADES.get(_n(a.get("grade"))) or _kw(f" {t} ", KIT_TITLE_GRADES)
        tl = t.lower()
        if grade or "gundam" in (a.get("series") or "").lower() or "gundam" in tl or "gunpla" in tl:
            f["kitType"] = "Gunpla"
            f["subject"] = "Mecha"
            if grade:
                f["grade"] = grade
        elif canon_brand == "LEGO" or _n(brand) in (_n("Blokees"), _n("ModoKing")):
            f["kitType"] = "Brick building set"
        sc = _scale("kits", scale)
        if sc:
            f["scale"] = sc

    elif category == "designer":
        canon_brand = DESIGNER_BRAND_ALIASES.get(_n(brand)) or _exact("designer", "brand", brand) or (OTHER if brand else None)
        ip = a.get("ip")
        series = DESIGNER_IP.get(_n(ip)) or _exact("designer", "series", ip) or _kw(t, [((k.lower(),), v) for k, v in [("labubu", "Labubu (The Monsters)"), ("skullpanda", "Skullpanda"), ("molly", "Molly"), ("dimoo", "Dimoo"), ("hirono", "Hirono"), ("crybaby", "Crybaby"), ("hacipupu", "Hacipupu"), ("pucky", "Pucky"), ("bearbrick", "Be@rbrick"), ("be@rbrick", "Be@rbrick"), ("sonny angel", "Sonny Angel"), ("smiski", "Smiski")]])
        if series:
            f["series"] = series
        elif ip and _n(ip) != _n(brand):
            f["series"] = OTHER
        fmt = "Funko Pop" if canon_brand == "Funko" else _kw(t, DESIGNER_FORMATS)
        if fmt:
            f["format"] = fmt
        size = _kw(t, DESIGNER_SIZES)
        if size:
            f["size"] = size

    elif category == "tcg":
        game = TCG_GAMES.get(_n(a.get("game"))) or _exact("tcg", "game", a.get("game"))
        if game:
            f["game"] = game
            st = a.get("set")
            if st:
                sets = options("tcg", "set", game)
                ns = _n(st)
                hit = next((o for o in sets if o != OTHER and (_n(o) == ns or (len(_n(o)) > 5 and _n(o) in ns))), None)
                f["set"] = hit or OTHER
        elif a.get("game"):
            f["game"] = OTHER
        prod = "Single card" if _SINGLE_RE.search(t) else _kw(f" {t} ", TCG_PRODUCTS)
        f["product"] = prod or OTHER
        lang = TCG_LANG.get((a.get("language") or "").strip().lower())
        if lang:
            f["language"] = lang
        canon_brand = brand  # TCG has no Brand field; the publisher stays as stored

    return {"brand": canon_brand, "fields": f}


def display_brand(stored: str | None, canonical: str | None) -> str | None:
    """The brand to keep on the row: the canonical name when we have one, otherwise the
    maker as stored (an unlisted brand is 'Other' in filters, not on the entry)."""
    if canonical and canonical != OTHER:
        return canonical
    return stored
