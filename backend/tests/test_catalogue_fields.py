"""v9 canonical database fields — the mapper from stored data (founder 2026-12-17:
v9 lists are canonical; outside values move to the closest option or Other; unknown
stays empty)."""
import json
from pathlib import Path

from app.services.catalogue_fields import display_brand, map_entry, options


def test_brand_that_is_really_a_line_maps_to_maker_plus_line():
    m = map_entry("figures", "S.H.Figuarts Son Goku", "S.H.Figuarts", "1/12", {"series": "Dragon Ball", "item_type": "Action Figures"})
    assert m["brand"] == "Bandai"
    assert m["fields"] == {"line": "S.H.Figuarts", "type": "Action figure", "franchise": "Dragon Ball", "scale": "1/12"}


def test_unlisted_brand_filters_as_other_but_keeps_its_name():
    m = map_entry("figures", "Some Figure", "CT Toys", "1/12", {})
    assert m["brand"] == "Other"
    assert display_brand("CT Toys", m["brand"]) == "CT Toys"


def test_hot_toys_mms_line_from_title_and_franchise_folding():
    m = map_entry("figures", "Hot Toys MMS Spider-Man", "Hot Toys", "1/6", {"series": "Spider-Man"})
    assert m["fields"]["line"] == "Movie Masterpiece (MMS)"
    assert m["fields"]["franchise"] == "Marvel"


def test_unlisted_franchise_is_original_other_and_missing_stays_empty():
    assert map_entry("figures", "Kamen Rider Zero-One", "Bandai", None, {"series": "Kamen Rider"})["fields"]["franchise"] == "Original / Other"
    assert "franchise" not in map_entry("figures", "Untitled", "Bandai", None, {})["fields"]


def test_scales_normalise():
    assert map_entry("figures", "x", "Bandai", "non sacle", {})["fields"]["scale"] == "Non-scale"
    assert map_entry("figures", "x", "Bandai", "22 cm", {})["fields"]["scale"] == "Non-scale"
    assert map_entry("figures", "x", "Bandai", "1/9", {})["fields"]["scale"] == "Other"


def test_diecast_tomytec_is_tomica_limited_vintage_and_make_from_title():
    m = map_entry("diecast", "TLV-N Nissan Skyline 2000GT-R", "Tomytec", "1/64", {"series": "Tomica Vintage NEO", "item_type": "Completed Models"})
    assert m["brand"] == "Tomica"
    assert m["fields"]["line"] == "Tomica Limited Vintage"
    assert m["fields"]["make"] == "Nissan"
    assert m["fields"]["vehicle"] == "Car"


def test_gunpla_grade_and_tcg_product_language():
    k = map_entry("kits", "HG 1/144 Gundam Aerial", "Bandai", "1/144", {"grade": "High Grade (HG)"})
    assert k["fields"]["kitType"] == "Gunpla" and k["fields"]["grade"] == "HG" and k["fields"]["subject"] == "Mecha"
    t = map_entry("tcg", "Pokémon — Silver Tempest Single Pack Blister [Cranidos]", "The Pokémon Company",
                  None, {"game": "Pokémon", "language": "EN", "set": "SV: Prismatic Evolutions"})
    assert t["fields"] == {"game": "Pokémon", "set": "Prismatic Evolutions", "product": "Booster pack", "language": "English"}
    assert map_entry("tcg", "Ninetales — Base #12", "x", None, {})["fields"]["product"] == "Single card"


def test_every_mapped_value_is_in_its_list():
    m = map_entry("designer", "THE MONSTERS Big into Energy Series Vinyl Plush", "POP MART", None, {"ip": "THE MONSTERS"})
    assert m["brand"] == "Pop Mart"
    for k, v in m["fields"].items():
        assert v in options("designer", k)


def test_frontend_copy_matches_backend():
    root = Path(__file__).resolve().parents[2]
    be = json.loads((root / "backend/app/data/catalogue_fields.json").read_text())
    fe = json.loads((root / "frontend/src/lib/catalogue_fields.json").read_text())
    assert be == fe
