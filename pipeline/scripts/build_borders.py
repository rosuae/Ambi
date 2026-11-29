"""One-off: country outlines for the /orbit globe -> web/public/data/geo/borders.json.

Source: Natural Earth 1:110m admin-0 countries (public domain), downloaded once by hand:
  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson
Usage: python pipeline/scripts/build_borders.py ne_110m_admin_0_countries.geojson web/public/data/geo/borders.json

Output: {"lines": [[lon,lat,lon,lat,...], ...], "ukraine": [[...]]}, 2 decimals.
"lines" holds every border/coastline once, without Ukraine's outline; "ukraine" is drawn highlighted.
Crimea: Natural Earth's default view files it under RUS; we draw Ukraine's internationally recognised
borders, so the Crimea polygon is moved from RUS to UKR.
"""
import json
import sys

from shapely.geometry import box, shape
from shapely.ops import linemerge, unary_union


def flat(geom):
    out = []
    for line in getattr(geom, "geoms", [geom]):
        coords = [round(v, 2) for xy in line.coords for v in xy]
        if len(coords) >= 4:
            out.append(coords)
    return out


def main(src, dst):
    countries = {}
    for f in json.load(open(src))["features"]:
        countries.setdefault(f["properties"]["ADM0_A3"], []).append(shape(f["geometry"]))
    countries = {k: unary_union(v) for k, v in countries.items()}

    crimea = [p for p in countries["RUS"].geoms if box(32, 44, 36.7, 46.3).contains(p)]
    assert len(crimea) == 1, crimea
    countries["RUS"] = countries["RUS"].difference(crimea[0])
    countries["UKR"] = unary_union([countries["UKR"], crimea[0]])

    ukraine = countries["UKR"].boundary
    lines = linemerge(unary_union([g.boundary for g in countries.values()]).difference(ukraine))
    json.dump({"source": "Natural Earth 1:110m admin-0 countries (public domain); Crimea shown as part of Ukraine",
               "lines": flat(lines), "ukraine": flat(ukraine)},
              open(dst, "w"), separators=(",", ":"))


if __name__ == "__main__":
    main(*sys.argv[1:3])
