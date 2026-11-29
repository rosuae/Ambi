"""Step-by-step commands for testing one building on real data.

  python -m ambi.cli check                                  # login + what the S1 collection offers
  python -m ambi.cli footprint --id kh-001 --lat 49.99 --lon 36.23   # OSM footprint (or draw data/footprints/kh-001.geojson)
  python -m ambi.cli footprint --id br-1 --osm-ways 1,2 --width 25    # bridge/dam: OSM ways, centre lines buffered
  python -m ambi.cli chips --id kh-001 [--orbit asc|desc|both]       # download monthly S1 chips (batch job, cached)
  python -m ambi.cli analyze --id kh-001                    # contrast curves, key stages, plot -> cache/plots/kh-001.png
  python -m ambi.cli radar-composite [ids...]               # R/G/B = before/destroyed/now PNG -> web/public/data/radar/
  python -m ambi.cli registry-index                         # registry/index.json + projects/<id>.json (run last)
  python -m ambi.cli district-export                        # cached area chip -> web/public/data/district/
"""
from __future__ import annotations

import argparse
import json

from .config import PIPELINE_DIR, load_config


def cmd_check(args, cfg):
    from .cdse import connect, describe_s1

    con = connect()
    print("Logged in to CDSE openEO.")
    print(json.dumps(describe_s1(con), indent=2, default=str))


def cmd_footprint(args, cfg):
    from .footprints import footprint_path, osm_building_at, osm_ways_footprint, save_footprint

    if footprint_path(args.id).exists() and not args.force:
        print(f"Footprint already exists: {footprint_path(args.id)} (use --force to replace)")
        return
    if args.osm_ways:
        poly, props = osm_ways_footprint([int(w) for w in args.osm_ways.split(",")], args.width, args.gap)
    else:
        poly, props = osm_building_at(args.lat, args.lon)
    if args.name:
        props["name"] = args.name
    path = save_footprint(args.id, poly, props)
    print(f"Saved {path}  props={props}  area~{_area_m2(poly):.0f} m2")


def cmd_chips(args, cfg):
    from .cdse import connect, download_chip
    from .footprints import load_footprint

    poly, _ = load_footprint(args.id)
    con = connect()
    if args.job_id:
        from .cdse import attach_and_download

        path = attach_and_download(con, args.job_id, args.id, args.orbit)
        print(f"[{args.orbit}] saved {path}")
        return
    for orbit in (["asc", "desc"] if args.orbit == "both" else [args.orbit]):
        print(f"[{orbit}] starting batch job (a few minutes)...")
        path = download_chip(con, args.id, poly, cfg, orbit, force=args.force)
        print(f"[{orbit}] saved {path}")


def cmd_export_real(args, cfg):
    from datetime import date

    from .real import build_real

    build_real(cfg, args.ids, date.today())


def cmd_projects(args, cfg):
    from datetime import date

    from .real import PROJECTS_CSV, write_projects_csv

    for m in write_projects_csv(args.ids, date.today()):
        print(f"{m.id:24} {m.declared_status:18} paid {m.paid_eur:>14,.0f}/{m.budget_eur:,.0f} {m.currency}  {m.name[:60]}")
    print(f"-> {PROJECTS_CSV}")


def cmd_s2(args, cfg):
    from .cdse import connect, download_s2
    from .footprints import load_footprint

    con = connect()
    for pid in args.ids:
        poly, _ = load_footprint(pid)
        print(f"[{pid}] Sentinel-2 batch job (a few minutes)...", flush=True)
        print(f"[{pid}] saved {download_s2(con, pid, poly, cfg, force=args.force)}", flush=True)


def cmd_radar_composite(args, cfg):
    from .cdse import CACHE_S1, chip_path
    from .chips import load_chip
    from .export import WEB_DATA, remove_stale_composites
    from .radar_composite import write_composite
    from .real import clean_id

    out = WEB_DATA / "radar"
    feats = {f["properties"]["id"]: f["properties"] for f in json.loads((WEB_DATA / "projects.geojson").read_text())["features"]}
    stages = {pid: p.get("keyStages") or {} for pid, p in feats.items()}
    chips = {clean_id(pid): pid for pid in sorted({p.stem.rsplit("_", 1)[0] for p in CACHE_S1.glob("*.nc")})}
    for wid, pid in chips.items():
        if wid not in stages:
            print(f"skip {pid}: not in projects.geojson")
    remove_stale_composites(out, set(stages))
    for wid, st in stages.items():
        if args.ids and wid not in args.ids and chips.get(wid) not in args.ids:
            continue
        pid = chips.get(wid)
        # the orbit the verdict came from first (e.g. Uman: desc only)
        orbit = next((o for o in (feats[wid].get("orbit"), "asc", "desc") if o and pid and chip_path(pid, o).exists()), None)
        if not orbit:
            print(f"skip {wid}: no chip")
            continue
        db, crs = load_chip(chip_path(pid, orbit))
        db = db.load()
        db.close()
        meta = write_composite(wid, db, crs, st, out)
        if meta:
            print(f"{wid} [{orbit}] {meta['g_stage']} {meta['windows']}")
    cmd_registry_index(args, cfg)


def cmd_registry_index(args, cfg):
    from .registry import build_index

    idx = build_index()
    print(f"registry {idx['version']}: {idx['count']} projects")


def cmd_analyze(args, cfg):
    from .cdse import chip_path
    from .chips import load_chip, masks
    from .classify import classify_orbits
    from .features import contrast_series
    from .footprints import load_footprint

    poly, props = load_footprint(args.id)
    contrasts = {}
    for orbit in ("asc", "desc"):
        path = chip_path(args.id, orbit)
        if not path.exists():
            continue
        chip, crs = load_chip(path)
        inside, ring = masks(chip, poly, crs, cfg.ring_m)
        print(f"[{orbit}] {chip.sizes['time']} months, chip {chip.sizes['y']}x{chip.sizes['x']} px, "
              f"footprint {int(inside.sum())} px, ring {int(ring.sum())} px, crs {crs.to_epsg()}")
        contrasts[orbit] = contrast_series(chip, inside, ring)
    if not contrasts:
        print("No chips yet: run `chips` first.")
        return
    c, overall, *_ = classify_orbits(contrasts, cfg)
    print(f"baseline {c.baseline[0]}..{c.baseline[1]}  median {c.baseline_median:.1f} dB  std {c.baseline_std:.1f}")
    print(f"destroyed:    {c.destroyed.month if c.destroyed else '-'}"
          f"{f'  ({c.destroyed.shift_db:+.1f} dB)' if c.destroyed else ''}")
    print(f"reference:    {c.ref_level:.1f} dB from {c.ref_from}")
    print(f"construction: {c.construction or '-'}")
    print(f"rebuilt:      {c.rebuilt or '-'}"
          f"{f'  (level {c.rebuilt_level:.1f} dB)' if c.rebuilt_level is not None else ''}")
    print(f"state:        {c.state}")
    print("steps:        " + (", ".join(f"{s.month} {s.shift_db:+.1f}" for s in c.steps) or "-"))
    out = _plot(args.id, props.get("name") or args.id, contrasts, overall, c, cfg)
    print(f"plot: {out}")


KHARKIV = {
    "title_re": r"Харк",                                   # Kharkiv city or oblast in the title
    "city_re": r"(м\.?\s*Харків|місто Харків|Харківськ\w* міськ\w* рад|Харків,|, Харків\b)",
    "catottg": ["UA63"],                                   # Kharkiv oblast
    "city_catottg": ["UA6312027"],                         # Kharkiv city territorial community
    "geocode_city": "Харків, Україна",
}
DATA = PIPELINE_DIR / "data"


def cmd_dream_scan(args, cfg):
    from collections import Counter

    from .sources.dream import save_matches, scan

    rows = scan(KHARKIV["title_re"], KHARKIV["city_re"], KHARKIV["catottg"],
                max_details=args.max, want=args.want, workers=args.workers,
                city_catottg=KHARKIV["city_catottg"])
    path = save_matches(rows, DATA / "dream_kharkiv.json")
    print(f"saved {len(rows)} region matches -> {path}")
    print("in city:", sum(r["in_city"] for r in rows))
    print("status:", Counter(r["status"] for r in rows).most_common())
    print("type:", Counter(r["type"] for r in rows).most_common())
    print("COFOG:", Counter(r.get("cofog") for r in rows).most_common(10))


def cmd_locate(args, cfg):
    """Geocode in-city DREAM matches and attach the OSM building footprint -> data/candidates.csv."""
    import csv
    import json as _json

    from .footprints import footprint_path, osm_building_at, save_footprint
    from .sources.geocode import address_candidates, geocode

    rows = _json.loads((DATA / "dream_kharkiv.json").read_text())
    rows = [r for r in rows if r["in_city"] and not (r["status"] or "").startswith("cancelled")]
    out = []
    for r in rows[: args.limit]:
        pid = f"dream-{r['code']}"
        hit, query = None, None
        for q in address_candidates(r, KHARKIV["geocode_city"]):
            hit = geocode(q, offline=args.offline)
            if hit:
                query = q
                break
        fp_ok = footprint_path(pid).exists()
        if hit and not fp_ok and not args.offline:
            try:
                poly, props = osm_building_at(hit["lat"], hit["lon"])
                save_footprint(pid, poly, {**props, "source": "osm", "query": query})
                fp_ok = True
            except Exception as e:  # noqa: BLE001
                print(f"  {pid}: no footprint ({e})")
        out.append({
            "id": pid, "dream_id": r["id"], "kind": r["kind"], "status": r["status"], "type": r["type"],
            "cofog": r.get("cofog"), "budget": r.get("budget_amount"), "currency": r.get("budget_currency"),
            "title": (r["title"] or "")[:160], "query": query, "lat": hit and hit["lat"], "lon": hit and hit["lon"],
            "footprint": fp_ok,
        })
        print(f"{pid:28} {r['status']:24} {'OK ' if hit else '-- '} {'FP' if fp_ok else '--'}  {(r['title'] or '')[:70]}")
    path = DATA / "candidates.csv"
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(out[0].keys()) if out else ["id"])
        w.writeheader()
        w.writerows(out)
    print(f"\n{sum(1 for o in out if o['lat'])}/{len(out)} geocoded, {sum(o['footprint'] for o in out)} with footprint -> {path}")


# file names of cached area chips are historical: name the place honestly here
AREA_NAMES = {"saltivka_north": "North-east Kharkiv (Velyka Danylivka, mostly private houses)"}


def cmd_district_export(args, cfg):
    from .cdse import CACHE_S1
    from .chips import load_chip
    from .district_export import export

    chip, crs = load_chip(CACHE_S1 / f"area_{args.area}_{args.orbit}.nc")
    out = PIPELINE_DIR.parent / "web" / "public" / "data" / "district"
    name = args.name or AREA_NAMES.get(args.area, args.area)
    export(chip, crs, cfg.event_date, cfg.baseline_months, out, name, args.orbit)
    print(f"district scan written to {out}")


def cmd_mock_export(args, cfg):
    from .mock import build_mock

    out = build_mock(cfg, n=args.n)
    print(f"mock data written to {out}")


def _plot(pid, title, contrasts, overall, c, cfg):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import pandas as pd

    out = PIPELINE_DIR / "cache" / "plots" / f"{pid}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    fig, ax = plt.subplots(figsize=(11, 4.5))
    for orbit, s in contrasts.items():
        ax.plot(s.index.to_timestamp(), s.values, lw=1, alpha=0.5, label=f"{orbit}")
    ax.plot(overall.index.to_timestamp(), overall.values, lw=2, color="black", label="verdict series")
    ax.axvline(pd.Timestamp(cfg.event_date), ls="--", color="grey")
    ax.axvspan(c.baseline[0].start_time, c.baseline[1].end_time, color="grey", alpha=0.1, label="baseline")
    marks = {"destroyed": c.destroyed.month if c.destroyed else None, "construction": c.construction, "rebuilt": c.rebuilt}
    colors = {"destroyed": "red", "construction": "orange", "rebuilt": "green"}
    for name, m in marks.items():
        if m is not None:
            ax.axvline(m.start_time, color=colors[name], lw=1.5, label=f"{name} {m}")
    ax.set_title(f"{title} — building vs. surroundings (dB, monthly)  state: {c.state}")
    ax.set_ylabel("dB")
    ax.legend(loc="upper left", fontsize=8)
    fig.tight_layout()
    fig.savefig(out, dpi=120)
    return out


def _area_m2(poly):
    from pyproj import Geod

    return abs(Geod(ellps="WGS84").geometry_area_perimeter(poly)[0])


def main():
    p = argparse.ArgumentParser(prog="ambi.cli")
    p.add_argument("--config", default="ukraine")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check")
    f = sub.add_parser("footprint")
    f.add_argument("--id", required=True)
    f.add_argument("--lat", type=float)
    f.add_argument("--lon", type=float)
    f.add_argument("--osm-ways", help="comma-separated OSM way ids (bridges, dams) instead of --lat/--lon")
    f.add_argument("--width", type=float, default=20.0, help="deck width (m) for open ways in --osm-ways")
    f.add_argument("--gap", type=float, default=0, help="close gaps up to this many metres between the ways")
    f.add_argument("--name")
    f.add_argument("--force", action="store_true")
    ch = sub.add_parser("chips")
    ch.add_argument("--id", required=True)
    ch.add_argument("--orbit", choices=["asc", "desc", "both"], default="both")
    ch.add_argument("--force", action="store_true")
    ch.add_argument("--job-id", help="re-attach to an already running batch job (needs a single --orbit)")
    a = sub.add_parser("analyze")
    a.add_argument("--id", required=True)
    ds = sub.add_parser("dream-scan")
    ds.add_argument("--max", type=int, default=4000, help="max detail records to fetch per list")
    ds.add_argument("--want", type=int, default=150, help="stop after this many region matches")
    ds.add_argument("--workers", type=int, default=4)
    lo = sub.add_parser("locate")
    lo.add_argument("--limit", type=int, default=60)
    lo.add_argument("--offline", action="store_true", help="use only cached geocodes/footprints (no network)")
    s2 = sub.add_parser("s2")
    s2.add_argument("ids", nargs="+")
    s2.add_argument("--force", action="store_true")
    pr = sub.add_parser("projects", help="upsert DREAM candidates into data/projects.csv")
    pr.add_argument("ids", nargs="+")
    er = sub.add_parser("export-real", help="export rows of data/projects.csv (all if no ids)")
    er.add_argument("ids", nargs="*")
    rc = sub.add_parser("radar-composite", help="R/G/B = before/destroyed/now VV PNG per building in projects.geojson")
    rc.add_argument("ids", nargs="*", help="limit to these ids (default: every building with a cached chip)")
    sub.add_parser("registry-index", help="web/public/data/registry/ from the exported files (run last)")
    de = sub.add_parser("district-export")
    de.add_argument("--area", default="saltivka_north", help="cached chip cache/s1/area_<area>_<orbit>.nc")
    de.add_argument("--orbit", choices=["asc", "desc"], default="asc")
    de.add_argument("--name", help="place name shown in the UI (default: known name for --area, else the area id)")
    me = sub.add_parser("mock-export")
    me.add_argument("--n", type=int, default=5)
    args = p.parse_args()
    if args.cmd == "footprint" and not args.osm_ways and (args.lat is None or args.lon is None):
        p.error("footprint needs --osm-ways or both --lat and --lon")
    cfg = load_config(args.config)
    {"check": cmd_check, "footprint": cmd_footprint, "chips": cmd_chips, "analyze": cmd_analyze,
     "dream-scan": cmd_dream_scan, "locate": cmd_locate,
     "mock-export": cmd_mock_export, "s2": cmd_s2,
     "export-real": cmd_export_real, "projects": cmd_projects,
     "radar-composite": cmd_radar_composite, "registry-index": cmd_registry_index,
     "district-export": cmd_district_export}[args.cmd](args, cfg)


if __name__ == "__main__":
    main()
