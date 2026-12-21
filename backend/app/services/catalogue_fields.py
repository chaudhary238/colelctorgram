"""Canonical database fields and the mapper from stored data.

Founder decision 2026-12-21: the designers' filter spreadsheet (app v30, 19 Dec) is
canonical, replacing design_v9's lists (2026-12-17). Line is no longer its own field:
lines are Brand options such as "S.H.Figuarts (Bandai)". Existing values are mapped
onto the lists; a value outside a list moves to the closest option, else "Other".
A value we simply don't know stays EMPTY (the item page shows "Add →" so collectors
can contribute it). The lists live in app/data/catalogue_fields.json, shared with the
frontend (src/lib/catalogue_fields.json — a test keeps the copies identical).

`map_entry()` is pure: it reads a row's title / brand / scale / ingest attributes and
returns {"brand": the Brand option, "maker": the name to keep on the row, "fields": {...}}.
`upgrade_fields()` carries values saved under the v9 lists over to the current ones.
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
        return []  # data-driven (GET /catalogue/facets) — any stored set name is valid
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
    return OTHER


def _kw(text: str, table: list[tuple[tuple[str, ...], str]]) -> str | None:
    """First table entry whose keyword appears in `text` (word-ish match)."""
    t = f" {text.lower()} "
    for kws, val in table:
        if any(k in t for k in kws):
            return val
    return None


_SKIP_AUTO = {OTHER, "Original character", "Sports", "Military", "Mythology & history", "Mini", "Standard", "Space"}


@lru_cache
def _auto_table(category: str, field_id: str) -> tuple:
    """Keyword patterns built from the option names themselves, for the long lists
    (franchises, makes, characters): "Lord of the Rings & The Hobbit" matches either
    name, "Sanrio (Hello Kitty, Kuromi…)" matches Sanrio, Hello Kitty or Kuromi.
    Whole words only, so "Halo" never matches "halogen"."""
    out = []
    for o in options(category, field_id):
        if o in _SKIP_AUTO:
            continue
        names = re.split(r"\s*(?:&|/|,|\(|\)|…)\s*", o)
        names = [n.strip().lower() for n in names if len(n.strip()) >= 3 and n.strip().lower() not in ("the", "and", "series", "other")]
        if names:
            out.append((re.compile(r"(?<![a-z0-9])(?:" + "|".join(re.escape(n) for n in names) + r")(?![a-z0-9])"), o))
    return tuple(out)


def _auto(text: str, category: str, field_id: str) -> str | None:
    t = (text or "").lower().replace("é", "e")
    for rx, val in _auto_table(category, field_id):
        if rx.search(t) or rx.search((text or "").lower()):
            return val
    return None


# ── alias tables (keys normalised with _n) ──────────────────────────────────────

# Figures: lines are Brand options now. (maker, line option) for stored brand/line names.
FIG_LINES = {
    _n("S.H.Figuarts"): "S.H.Figuarts (Bandai)", _n("Figuarts"): "S.H.Figuarts (Bandai)",
    _n("Figuarts ZERO"): "Figuarts ZERO (Bandai)",
    _n("MAFEX"): "Mafex (Medicom)",
    _n("Marvel Legends"): "Marvel Legends (Hasbro)",
    _n("Revoltech"): "Revoltech (Kaiyodo)", _n("Amazing Yamaguchi"): "Revoltech (Kaiyodo)",
    _n("One:12 Collective"): "One:12 Collective (Mezco)",
    _n("DC Multiverse"): "DC Multiverse (McFarlane)",
    _n("Premium Format"): "Premium Format (Sideshow)",
    _n("Nendoroid"): "Nendoroid (Good Smile)", _n("Figma"): "Figma (Good Smile)", _n("Pop Up Parade"): "Pop Up Parade (Good Smile)",
    _n("Star Wars: The Black Series"): "Star Wars Black Series (Hasbro)",
    _n("Movie Masterpiece (MMS)"): "Movie Masterpiece MMS (Hot Toys)",
    _n("Art Scale"): "Art Scale (Iron Studios)", _n("Play Arts Kai"): "Play Arts Kai (Square Enix)",
}
# The maker behind each line option — the name kept on the row (cards show it).
LINE_MAKER = {
    "S.H.Figuarts (Bandai)": "Bandai", "Figuarts ZERO (Bandai)": "Bandai", "Mafex (Medicom)": "Medicom Toy",
    "Marvel Legends (Hasbro)": "Hasbro", "Revoltech (Kaiyodo)": "Kaiyodo", "One:12 Collective (Mezco)": "Mezco",
    "DC Multiverse (McFarlane)": "McFarlane Toys", "Premium Format (Sideshow)": "Sideshow",
    "Nendoroid (Good Smile)": "Good Smile Company", "Figma (Good Smile)": "Good Smile Company",
    "Pop Up Parade (Good Smile)": "Good Smile Company", "Star Wars Black Series (Hasbro)": "Hasbro",
    "Movie Masterpiece MMS (Hot Toys)": "Hot Toys", "Art Scale (Iron Studios)": "Iron Studios",
    "Play Arts Kai (Square Enix)": "Square Enix",
    "Tomica Limited Vintage (TLV)": "Tomytec", "Tomica Premium": "Tomica", "Hot Wheels Car Culture": "Hot Wheels",
    "Hot Wheels Premium": "Hot Wheels", "Red Line Club (RLC)": "Hot Wheels", "Matchbox Collectors": "Matchbox",
}
FIG_MAKERS = {
    _n("Mezco Toyz"): "Mezco", _n("Mezco Toys"): "Mezco", _n("INART"): "Inart", _n("INART / Queen Studios"): "Inart",
    _n("JADA Toys"): "Jada Toys", _n("Bandai Spirits"): "Bandai", _n("Tamashii Nations"): "Bandai",
    _n("Good Smile"): "Good Smile Company", _n("Medicom"): "Medicom Toy", _n("Diamond Select"): "Diamond Select Toys",
    _n("LPZZ"): "LPZZ (U-P-Finegures)", _n("LPZZ/UPF"): "LPZZ (U-P-Finegures)", _n("U-P-Finegures"): "LPZZ (U-P-Finegures)",
    _n("NW Toys"): "NWToys", _n("101 Toys"): "101 Toys",
}
FIG_TITLE_LINES = [
    (("movie masterpiece", " mms"), "Movie Masterpiece MMS (Hot Toys)"),
    (("premium format",), "Premium Format (Sideshow)"),
    (("nendoroid",), "Nendoroid (Good Smile)"),
    (("figma",), "Figma (Good Smile)"),
    (("pop up parade",), "Pop Up Parade (Good Smile)"),
    (("one:12", "one 12 collective"), "One:12 Collective (Mezco)"),
    (("black series",), "Star Wars Black Series (Hasbro)"),
    (("marvel legends",), "Marvel Legends (Hasbro)"),
    (("dc multiverse",), "DC Multiverse (McFarlane)"),
    (("figuarts zero",), "Figuarts ZERO (Bandai)"),
    (("s.h.figuarts", "sh figuarts", "s.h. figuarts", "shf "), "S.H.Figuarts (Bandai)"),
    (("mafex",), "Mafex (Medicom)"),
    (("revoltech",), "Revoltech (Kaiyodo)"),
    (("art scale",), "Art Scale (Iron Studios)"),
    (("play arts",), "Play Arts Kai (Square Enix)"),
]
FIG_TYPES = [
    (("statue", "diorama", "bust", "scale figure", "pvc", "prize figure"), "Statue / Bust"),
    (("funko", " pop!", "vinyl figure"), "Funko / Vinyl"),
]
# Curated first (several names per franchise); the rest come from the option names.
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
    (("godzilla", "monsterverse", "king kong"), "Godzilla & Monsterverse"),
    (("alien", "predator"), "Alien & Predator"),
    (("pokemon", "pokémon"), "Pokémon"),
    (("lord of the rings", "hobbit"), "Lord of the Rings & The Hobbit"),
    (("kamen rider", "masked rider"), "Kamen Rider"),
    (("ultraman",), "Ultraman"),
    (("power rangers", "super sentai"), "Super Sentai & Power Rangers"),
    (("freddy", "jason voorhees", "michael myers", "friday the 13th", "nightmare on elm", "halloween", "chucky", "leatherface"), "Horror (Freddy, Jason, Michael Myers…)"),
    (("wwe", "wrestl"), "WWE & wrestling"),
    (("jojo",), "JoJo’s Bizarre Adventure"),
    (("zelda",), "The Legend of Zelda"),
    (("mario",), "Super Mario"),
    (("sonic",), "Sonic the Hedgehog"),
    (("dan dadan", "dandadan"), "Dandadan"),
    (("kaiju no. 8", "kaiju no 8", "kaiju 8"), "Kaiju No. 8"),
    (("spy x family", "spy family"), "Spy x Family"),
    (("hunter x hunter", "hunter hunter"), "Hunter x Hunter"),
]

DIECAST_MAKERS = {_n("PopRace"): "Pop Race", _n("AUTOart"): "AutoArt", _n("Tomytec"): "Tomytec"}
DIECAST_LINES = [
    (("tomica limited vintage", "tomica vintage", "tlv", " lv-", "lv-n"), "Tomica Limited Vintage (TLV)"),
    (("tomica premium",), "Tomica Premium"),
    (("car culture",), "Hot Wheels Car Culture"),
    (("red line club", " rlc"), "Red Line Club (RLC)"),
    (("boulevard", "team transport", "hot wheels premium"), "Hot Wheels Premium"),
    (("matchbox collectors",), "Matchbox Collectors"),
]
DIECAST_VEHICLES = [
    (("police", "fire engine", "fire truck", "ambulance", "patrol", "rescue"), "Emergency (police, fire, ambulance)"),
    (("motorcycle", "motorbike", " bike", "scooter"), "Motorcycle"),
    ((" bus", "bus "), "Bus"),
    (("tractor", "combine harvester", "farm"), "Agricultural & tractor"),
    (("helicopter",), "Helicopter"),
    (("aircraft", "airplane", "airliner", "jet ", "boeing", "airbus"), "Aircraft"),
    (("tank", "military", "humvee"), "Military"),
    (("excavator", "bulldozer", "crane", "dump truck", "forklift"), "Construction"),
    (("train", "locomotive", "shinkansen", "tram"), "Train"),
    (("ship", "boat", "yacht"), "Ship & boat"),
    (("space shuttle", "rocket", "spacecraft"), "Space"),
    (("batmobile", "ghostbusters", "ecto-1", "delorean", "knight rider", "kitt "), "Movie & TV vehicle"),
    (("land cruiser", "pickup", "pick-up", "hilux", "jeep", "suv", "4x4", "defender", "g-class", "bronco", "pajero", "jimny"), "SUV & pickup"),
    (("truck", " van", "lorry", "trailer", "hiace", "kei truck"), "Truck & van"),
    (("gt3", "gt500", "racing", "race car", "le mans", "formula", "#"), "Race car"),
]
MAKES = [
    (("nissan", "skyline", "gt-r", "gtr", "fairlady", "silvia", "cedric", "gloria", "laurel", "bluebird", "180sx", "prince "), "Nissan"),
    (("datsun",), "Datsun"),
    (("toyota", "supra", "corolla", "crown", "land cruiser", "ae86", "celica", "hiace", "2000gt", "sprinter"), "Toyota"),
    (("lexus",), "Lexus"),
    (("honda", "nsx", "civic", "integra", "s2000", "t360", "n360"), "Honda"),
    (("mazda", "rx-7", "rx7", "miata", "savanna", "cosmo"), "Mazda"),
    (("mitsubishi", "lancer", "evo ", "pajero", "galant"), "Mitsubishi"),
    (("subaru", "impreza", "wrx", "brz", "sambar"), "Subaru"),
    (("mercedes", "amg"), "Mercedes-Benz"),
    (("volkswagen", " vw "), "Volkswagen"),
    (("ford", "mustang"), "Ford"),
    (("chevrolet", "chevy", "corvette", "camaro"), "Chevrolet"),
    (("dodge", "charger", "challenger"), "Dodge"),
    (("maruti",), "Maruti Suzuki"),
    (("tata ",), "Tata"),
]
DIECAST_RELEASES = [(("treasure hunt", "chase"), "Chase"), (("limited edition",), "Limited edition")]

KIT_GRADES = {
    _n("High Grade (HG)"): "HG", _n("Master Grade (MG)"): "MG", _n("Real Grade (RG)"): "RG",
    _n("Perfect Grade (PG)"): "PG", _n("Entry Grade (EG)"): "EG",
}
KIT_TITLE_GRADES = [(("mgex",), "MGEX"), (("re/100",), "RE/100"), (("full mechanics",), "Full Mechanics"), (("hi-resolution", "hirm"), "Hi-Resolution"), ((" sd ", "sdcs", "sd gundam"), "SD")]
KIT_MAKERS = {_n("SNAA"): "SNAA (Super Nova)", _n("Super Nova"): "SNAA (Super Nova)", _n("IN ERA+"): "Infinite Dimension / IN ERA+", _n("Plum"): "Plum (PLAMAX)", _n("PLAMAX"): "Plum (PLAMAX)"}
BRICK_MAKERS = {_n(b) for b in ("LEGO", "Blokees", "ModoKing", "Cada", "Mould King", "Bluebrixx", "Nanoblock", "Keeppley", "Pantasy", "Cobi", "Mega", "Sembo", "Wange", "Funwhole", "JMBricklayer", "Reobrix", "Xingbao", "Sluban")}
KIT_TYPES = [
    (("tank", "panzer", "armour", "armor", "sherman", "tiger i", "halftrack", "artillery"), "Military & armour kit"),
    (("aircraft", "fighter", "bomber", "spitfire", "zero fighter", "messerschmitt", "f-14", "f-16", "mig-"), "Aircraft kit"),
    (("battleship", "destroyer", "aircraft carrier", "cruiser", "submarine", "yamato", "ship"), "Ship kit"),
    (("motorcycle", "porsche", "ferrari", "nissan", "toyota", "honda", " car "), "Car & motorcycle kit"),
    (("star wars", "spaceship", "space ship", "starship", "macross", "space"), "Space & sci-fi kit"),
    (("diorama",), "Diorama kit"),
    (("figure", "girl", "frame arms girl", "megami"), "Figure / character kit"),
    (("mecha", "robot", "frame arms", "zoids", "evangelion", "mazinger", "getter"), "Mecha / robot kit"),
]
MECHA_MAKERS = {_n(b) for b in ("Motor Nuclear", "HeMoXian", "Moshow Toys", "SNAA (Super Nova)", "Infinite Dimension / IN ERA+", "Eastern Model", "Progenitor Effect", "Zero Gravity", "Ming Jiang Legend", "EDDAS", "ZZA Model", "CangDao Model", "Animester", "Earnestcore Craft", "Snail Shell", "MechaniCore", "Ardentis", "Daban", "E-Model", "Dream Model", "Magic Factory")}

DESIGNER_MAKERS = {_n("POP MART"): "Pop Mart", _n("Popmart"): "Pop Mart", _n("MINISO"): "Miniso", _n("Bearbrick"): "Medicom Toy", _n("Medicom"): "Medicom Toy"}
DESIGNER_IP = {
    _n("THE MONSTERS"): "Labubu (The Monsters)", _n("LABUBU"): "Labubu (The Monsters)",
    _n("Be@rbrick"): "Be@rbrick", _n("Bearbrick"): "Be@rbrick",
}
DESIGNER_TITLE_IP = [(("labubu", "the monsters"), "Labubu (The Monsters)"), (("bearbrick", "be@rbrick"), "Be@rbrick"),
                     (("hello kitty", "kuromi", "my melody", "cinnamoroll", "pompompurin", "sanrio"), "Sanrio (Hello Kitty, Kuromi…)"),
                     (("snoopy", "peanuts"), "Snoopy & Peanuts"), (("shin-chan", "shinchan", "crayon shin"), "Crayon Shin-chan")]
DESIGNER_FORMATS = [
    (("mega",), "Large / Mega"),
    (("keychain", "key chain", "bag charm"), "Keychain & bag charm"),
    (("plush", "pendant"), "Vinyl plush"),
    (("gashapon", "capsule"), "Gashapon / capsule"),
    (("resin",), "Resin art toy"),
    (("blind box", "series", "figures"), "Blind box"),
    ((" pop!", "funko pop"), "Funko Pop"),
]
DESIGNER_SIZES = [(("1000%",), "1000%"), (("400%",), "400%"), (("200%",), "200%"), (("100%",), "100%"), (("mega",), "Mega")]

TCG_GAMES = {_n("One Piece Card Game"): "One Piece", _n("One Piece TCG"): "One Piece", _n("Lorcana"): "Disney Lorcana",
             _n("Riftbound"): "Riftbound (League of Legends)", _n("Vanguard"): "Cardfight!! Vanguard"}
TCG_PRODUCTS = [
    (("psa ", "bgs ", "cgc ", "graded", "slab"), "Graded card (slab)"),
    (("sleeve", "binder", "playmat", "deck box", "toploader", "portfolio"), "Accessory (sleeves, binder…)"),
    (("elite trainer box", " etb", "fat pack"), "Elite Trainer Box"),
    (("booster box", "booster display", "box display", "display box", " display "), "Booster box"),
    (("case",), "Sealed case"),
    (("booster bundle", "bundle"), "Booster bundle"),
    (("blister",), "Blister pack"),
    (("booster pack", "single pack", "3 pack", "tournament pack", "prerelease pack", "prerelease kit",
      "intro pack", "participation pack", "booster", " pack "), "Booster pack"),
    (("starter deck", "structure deck", "starter set"), "Starter / structure deck"),
    (("deck", "commander kit", "commander collection"), "Pre-built deck"),
    (("secret lair",), "Premium / special set"),
    (("premium collection", "special set", "special collection", "premium set"), "Premium / special set"),
    (("collection", " tin", "premium box", "gift box", "trainer kit", "build & battle", "battle box", " box"), "Collection box / tin"),
    (("promo",), "Promo"),
]
# "Ninetales — Base #12": a named card with a set number is a single.
_SINGLE_RE = re.compile(r"#\s*\d+\s*$")
# Plain "zh"/"Chinese" doesn't say which script, so it stays empty for a collector to fill.
TCG_LANG = {"en": "English", "jp": "Japanese", "ja": "Japanese", "kr": "Korean", "ko": "Korean",
            "zh-cn": "Simplified Chinese", "cn": "Simplified Chinese", "sc": "Simplified Chinese", "s-chinese": "Simplified Chinese",
            "zh-tw": "Traditional Chinese", "tw": "Traditional Chinese", "tc": "Traditional Chinese", "t-chinese": "Traditional Chinese",
            "th": "Thai", "id": "Indonesian", "fr": "French", "de": "German", "it": "Italian", "es": "Spanish", "pt": "Portuguese"}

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


def _brand_option(category: str, *names: str | None) -> str | None:
    for nm in names:
        hit = _exact(category, "brand", nm)
        if hit:
            return hit
    return None


def map_entry(category: str, title: str | None, brand: str | None, scale: str | None, attributes: dict | None) -> dict:
    """→ {"brand": Brand option|None, "maker": row brand|None, "fields": {...}}.
    Canonical values only; unknowns are omitted (the item page asks collectors)."""
    a = attributes or {}
    t = f"{title or ''}"
    f: dict[str, str] = {}
    opt: str | None = None      # the Brand option (filters, fields.brand)
    maker: str | None = None    # the name kept on the row (cards show it)

    if category == "figures":
        m = FIG_MAKERS.get(_n(brand)) or FIG_MAKERS.get(_n(a.get("manufacturer")))
        line = FIG_LINES.get(_n(brand)) or FIG_LINES.get(_n(a.get("line"))) or FIG_LINES.get(_n(a.get("item_type")))
        if not line:
            # A line named only in the title counts for its own maker (or no maker):
            # a third-party "Mafex-style" figure is not Medicom's.
            tl = _kw(t, FIG_TITLE_LINES)
            if tl and (not brand or _n(m or brand) == _n(LINE_MAKER[tl])):
                line = tl
        if line:
            opt, maker = line, LINE_MAKER[line]
        else:
            opt = _brand_option("figures", m, brand, a.get("manufacturer")) or (OTHER if (brand or a.get("manufacturer")) else None)
            maker = m or (opt if opt and opt != OTHER else None)
        typ = _kw(t, FIG_TYPES) or ("Action figure" if (a.get("item_type") in ("Action Figures", "Figuarts", "Revoltech") or line) else None)
        if typ:
            f["type"] = typ
        src = f"{a.get('series') or ''} {t}"
        fr = _kw(src, FRANCHISES) or _auto(src, "figures", "franchise")
        if fr:
            f["franchise"] = fr
        elif a.get("series"):
            f["franchise"] = OTHER
        sc = _scale("figures", scale)
        if sc:
            f["scale"] = sc

    elif category == "diecast":
        b = brand or a.get("manufacturer")
        m = DIECAST_MAKERS.get(_n(b))
        line = _kw(f" {a.get('series') or ''} {t} ", DIECAST_LINES)
        if line and b and _n(m or b) != _n(LINE_MAKER[line]):
            line = None  # another maker's model of e.g. an RLC car is not an RLC release
        if line:
            opt, maker = line, (m or LINE_MAKER.get(line))
        else:
            opt = _brand_option("diecast", m, b) or (OTHER if b else None)
            maker = m or (opt if opt and opt != OTHER else None)
        sc = _scale("diecast", scale)
        if sc:
            f["scale"] = sc
        if a.get("item_type") in ("Completed Models", "Toys") or not a.get("item_type"):
            veh = _kw(t, DIECAST_VEHICLES) or ("Car" if a.get("item_type") == "Completed Models" else None)
        else:
            veh = OTHER  # tyre/wheel sets, accessories, figures
        if veh:
            f["vehicle"] = veh
        mk = _kw(f" {t} ", MAKES) or _auto(t, "diecast", "make")
        if mk:
            f["make"] = mk
        rel = _kw(t, DIECAST_RELEASES)
        if rel:
            f["release"] = rel

    elif category == "kits":
        m = KIT_MAKERS.get(_n(brand))
        opt = _brand_option("kits", m, brand) or (OTHER if brand else None)
        maker = m or (opt if opt and opt != OTHER else None)
        grade = KIT_GRADES.get(_n(a.get("grade"))) or _kw(f" {t} ", KIT_TITLE_GRADES)
        tl = t.lower()
        if grade or "gundam" in (a.get("series") or "").lower() or "gundam" in tl or "gunpla" in tl:
            f["kitType"] = "Gunpla"
            if grade:
                f["grade"] = grade
        elif _n(brand) in BRICK_MAKERS:
            f["kitType"] = "Brick building set"
            if opt == "LEGO":
                th = _auto(t, "kits", "theme")
                if th:
                    f["theme"] = th
        elif _n(opt) in MECHA_MAKERS:
            f["kitType"] = "Mecha / robot kit"
        else:
            kt = _kw(f" {t} ", KIT_TYPES)
            if kt:
                f["kitType"] = kt
        sc = _scale("kits", scale)
        if sc:
            f["scale"] = sc

    elif category == "designer":
        m = DESIGNER_MAKERS.get(_n(brand))
        opt = _brand_option("designer", m, brand) or (OTHER if brand else None)
        maker = m or (opt if opt and opt != OTHER else None)
        ip = a.get("ip")
        series = DESIGNER_IP.get(_n(ip)) or _exact("designer", "series", ip) or _kw(t, DESIGNER_TITLE_IP) \
            or _auto(f"{ip or ''} {t}", "designer", "series")
        if series:
            f["series"] = series
        elif ip and _n(ip) != _n(brand):
            f["series"] = OTHER
        fmt = "Funko Pop" if opt == "Funko" else _kw(f" {t} ", DESIGNER_FORMATS)
        if fmt:
            f["format"] = fmt
        size = _kw(t, DESIGNER_SIZES)
        if size:
            f["size"] = size

    elif category == "tcg":
        game = TCG_GAMES.get(_n(a.get("game"))) or _exact("tcg", "game", a.get("game"))
        if game:
            f["game"] = game
            # Founder 2026-12-17: TCG sets are data-driven — keep the stored set name.
            st = (a.get("set") or "").strip()
            if st:
                f["set"] = st
        elif a.get("game"):
            f["game"] = OTHER
        prod = "Single card" if _SINGLE_RE.search(t) else _kw(f" {t.lower()} ", TCG_PRODUCTS)
        f["product"] = prod or OTHER
        lang = TCG_LANG.get((a.get("language") or "").strip().lower())
        if lang:
            f["language"] = lang
        maker = brand  # TCG has no Brand field; the publisher stays as stored

    if opt and category != "tcg":
        f["brand"] = opt
    return {"brand": opt, "maker": maker, "fields": f}


# ── v9 → current lists (values saved before 2026-12-21) ────────────────────────
_V9_FIG_TYPE = {"Statue": "Statue / Bust", "Bust": "Statue / Bust", "Scale figure (PVC)": "Statue / Bust",
                "Prize figure": "Statue / Bust", "Chibi / Nendoroid": "Action figure", "Vinyl figure": "Funko / Vinyl"}
_V9_FRANCHISE = {"Godzilla": "Godzilla & Monsterverse", "Lord of the Rings": "Lord of the Rings & The Hobbit", "Original / Other": OTHER}
_V9_DIECAST_LINE = {"Tomica Limited Vintage": "Tomica Limited Vintage (TLV)", "Tomica Regular": "Tomica", "Tomica Premium": "Tomica Premium",
                    "Hot Wheels Car Culture": "Hot Wheels Car Culture", "Hot Wheels Boulevard": "Hot Wheels Premium",
                    "Hot Wheels Team Transport": "Hot Wheels Premium", "Hot Wheels Mainline": "Hot Wheels", "Hot Wheels Pop Culture": "Hot Wheels",
                    "Hot Wheels Fast & Furious": "Hot Wheels", "Red Line Club (RLC)": "Red Line Club (RLC)", "Matchbox Mainline": "Matchbox",
                    "Matchbox Collectors": "Matchbox Collectors", "Tarmac Works Global64": "Tarmac Works", "Tarmac Works Hobby64": "Tarmac Works"}
_V9_SUBJECT = {"Mecha": "Mecha / robot kit", "Car": "Car & motorcycle kit", "Motorcycle": "Car & motorcycle kit", "Aircraft": "Aircraft kit",
               "Military vehicle": "Military & armour kit", "Ship": "Ship kit", "Space": "Space & sci-fi kit", "Character": "Figure / character kit"}


def upgrade_fields(category: str, fields: dict | None) -> dict:
    """Carry values saved under the v9 lists over to the current lists: a line becomes
    its Brand option, merged/renamed options move, and anything no longer on a list is
    dropped (Set excepted: it is data-driven)."""
    f = dict(fields or {})
    line = f.pop("line", None)
    subject = f.pop("subject", None)
    if category == "figures":
        if line and line != OTHER:
            f["brand"] = FIG_LINES.get(_n(line)) or f.get("brand")
        if f.get("type") in _V9_FIG_TYPE:
            f["type"] = _V9_FIG_TYPE[f["type"]]
        if f.get("franchise") in _V9_FRANCHISE:
            f["franchise"] = _V9_FRANCHISE[f["franchise"]]
    elif category == "diecast":
        if line in _V9_DIECAST_LINE:
            f["brand"] = _V9_DIECAST_LINE[line]
        if f.get("release") in ("Treasure Hunt", "Super Treasure Hunt"):
            f["release"] = "Chase"
    elif category == "kits":
        if subject in _V9_SUBJECT and f.get("kitType") in (None, "Plastic model kit"):
            f["kitType"] = _V9_SUBJECT[subject]
    elif category == "tcg":
        if f.get("product") == "Starter deck":
            f["product"] = "Starter / structure deck"
    return {k: v for k, v in f.items() if v and (k == "set" and category == "tcg" or v in options(category, k))}


def display_brand(stored: str | None, maker: str | None) -> str | None:
    """The brand to keep on the row: the maker when we know it, otherwise as stored
    (an unlisted brand is 'Other' in filters, not on the entry)."""
    if maker and maker != OTHER:
        return maker
    return stored
