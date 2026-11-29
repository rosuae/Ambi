"""Real export: DREAM project + OSM footprint + downloaded Sentinel-1 chips (+ Sentinel-2 timeline if cached)."""
from __future__ import annotations

import csv
import json
from dataclasses import asdict, fields
from datetime import date

import pandas as pd

from .cdse import chip_path, s2_path
from .cell_heights import cells_json
from .chips import load_chip, masks
from .clarity import clarity, footprint_colour, optical_clarity, optical_rebuild, radar_clarity
from .classify import build_project, expected_progress, monthly_index
from .config import PIPELINE_DIR, Config
from .export import grid_json, project_feature, series_json, write_all
from .features import baseline_window, change_onset, contrast_series, damage_extent, pixel_zscores
from .footprints import load_footprint
from .mock import _category
from .models import ProjectMeta
from .s2_scenes import build_timeline, load_s2, pick_frames


def clean_id(pid: str) -> str:
    return pid.replace("dream-DREAM-UA-", "dream-")


def _dream_raw(row: dict) -> dict:
    p = PIPELINE_DIR / "cache" / "dream" / row["kind"] / f"{row['dream_id']}.json"
    return json.loads(p.read_text()) if p.exists() else {}


def dream_payments(raw: dict) -> tuple[float, str | None]:
    """Sum of `paid` over contract financial-progress entries and the last paid month. The same entry is
    repeated under several contracts: dedupe on (id, period, paid); entries without an id are all counted."""
    seen, total, last = set(), 0.0, None
    for cp in raw.get("cdu_response", {}).get("contractingProcesses", []):
        for c in (cp.get("summary") or {}).get("contracts", []):
            for b in ((c.get("implementation") or {}).get("financialProgress") or {}).get("breakdown", []):
                paid = (b.get("measures") or {}).get("paid")
                month = (b.get("period") or {}).get("endDate")
                key = (b.get("id"), month, paid)
                if paid is None or key in seen:
                    continue
                if b.get("id") is not None:
                    seen.add(key)
                total += float(paid)
                last = max(last or month, month) if month else last
    return round(total, 2), last


def _meta(pid: str, row: dict, props: dict, snapshot: date) -> ProjectMeta:
    raw = _dream_raw(row)
    c = raw.get("cdu_response", {})
    start = (c.get("date") or "2024-01-01")[:10]
    months = (c.get("period") or {}).get("durationInMonth") or 18
    end = str((pd.Timestamp(start) + pd.DateOffset(months=int(months))).date())
    budget = float(row["budget"]) if row.get("budget") else 0.0
    paid, paid_month = dream_payments(raw)
    note = "from contract payments in DREAM"
    if not paid and not row["status"].startswith(("active", "complete")):
        note = "none published; not yet approved in DREAM, so none assumed"
    elif not paid:
        # Most DREAM records publish no payments: assume payments follow the plan, and say so in the UI.
        paid, paid_month = round(budget * expected_progress(start, end, snapshot), 2), None
        note = "assumed on schedule (no payments published in DREAM)"
    levels = str(props.get("levels", ""))
    return ProjectMeta(
        id=clean_id(pid), source="DREAM", name=row["title"][:160], country="UA", city="Kharkiv",
        category=_category(row["title"]), budget_eur=budget, paid_eur=paid, planned_start=start, planned_end=end,
        declared_status=row["status"], height_m=float(levels) * 3.0 if levels.isdigit() else None,
        paid_date=paid_month, paid_note=note, currency=row.get("currency") or "UAH",
    )


PROJECTS_CSV = PIPELINE_DIR / "data" / "projects.csv"
CSV_FIELDS = ["key"] + [f.name for f in fields(ProjectMeta)]  # key = footprint/cache file name


def write_projects_csv(keys: list[str], snapshot: date, path=PROJECTS_CSV) -> list[ProjectMeta]:
    """Upsert DREAM candidates as normalised, source-agnostic rows; other rows (e.g. hand-made) are kept."""
    rows = {r["id"]: r for r in csv.DictReader(open(PIPELINE_DIR / "data" / "candidates.csv"))}
    keep = [r for r in read_projects(path) if r[0] not in keys]
    metas = [(k, _meta(k, rows[k], load_footprint(k)[1], snapshot)) for k in keys] + keep
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=CSV_FIELDS)
        w.writeheader()
        w.writerows({"key": k, **asdict(m)} for k, m in metas)
    return [m for _, m in metas]


def read_projects(path=PROJECTS_CSV) -> list[tuple[str, ProjectMeta]]:
    if not path.exists():
        return []
    out = []
    for r in csv.DictReader(open(path)):
        key = r.pop("key")
        r = {k: (v if v != "" else None) for k, v in r.items()}
        for k in ("budget_eur", "paid_eur", "height_m"):
            r[k] = float(r[k]) if r[k] is not None else None
        r["registered"] = r.get("registered") != "False"  # column absent or empty: a register row
        out.append((key, ProjectMeta(**r)))
    return out


TRANSLATIONS_CSV = PIPELINE_DIR / "data" / "translations.csv"


def read_translations(path=TRANSLATIONS_CSV) -> dict[str, dict]:
    """id -> {nameEn, shortNameEn}, only the non-empty cells; a project with no row gets no fields."""
    if not path.exists():
        return {}
    cols = {"name_en": "nameEn", "short_name_en": "shortNameEn"}
    return {r["id"]: {cols[k]: v.strip() for k, v in r.items() if k in cols and v and v.strip()}
            for r in csv.DictReader(open(path, encoding="utf-8"))}


OVER_WATER = ("bridge", "dam")  # destruction may brighten the radar: dated by change_onset if no drop is seen


def ch_months(chip) -> pd.PeriodIndex:
    return pd.DatetimeIndex(chip["time"].values).to_period("M")

SHOWCASE_STAGES = ("destroyed", "construction", "rebuilt")
SHOWCASE_CSV = PIPELINE_DIR / "data" / "showcase.csv"


def post_event_stages(key_stages: dict, event_month: str) -> list[str]:
    # monthly data: a stage in the event month itself counts (it cannot be placed before/after the event day)
    return [f"{st} {m}" for st, m in key_stages.items() if st in SHOWCASE_STAGES and m >= event_month]


def showcase_reason(key_stages: dict, clarity: dict, event_month: str, min_optical: float) -> str | None:
    """Why the project is worth showing (README "Showcase rule"), or None: a radar stage dated on/after the event
    month, else a clear photo change (optical clarity >= min_optical) dated strictly after the event month."""
    if radar := post_event_stages(key_stages, event_month):
        return ", ".join(radar) + " (radar)"
    month = clarity.get("month")
    # strictly after: frames around the event month cannot tell a pre-invasion change from a post-invasion one
    if clarity.get("optical", 0) >= min_optical and month and month > event_month:
        return f"photo change {month} (inspector case)"
    return None


def build_real(cfg: Config, ids: list[str], snapshot: date) -> None:
    """Export the given keys from data/projects.csv (all rows if ids is empty)."""
    metas = dict(read_projects())
    translations = read_translations()
    features, series, grids, cells, done, states, report = [], [], [], [], [], {}, []
    event_month = cfg.event_date.strftime("%Y-%m")
    for pid in ids or list(metas):
        poly, props = load_footprint(pid)
        contrasts, chips = {}, {}
        for orbit in ("asc", "desc"):
            if chip_path(pid, orbit).exists():
                chip, crs = load_chip(chip_path(pid, orbit))
                inside, ring = masks(chip, poly, crs, cfg.ring_m)
                contrasts[orbit] = contrast_series(chip, inside, ring)
                chips[orbit] = (chip, crs, inside, ring)
        if not contrasts:
            print(f"{pid}: no radar chips, skipped")
            report.append({"key": pid, "id": clean_id(pid), "name": metas[pid].name, "shown": False,
                           "reason": "no radar chips"})
            continue
        meta = metas[pid]
        # same box and grid for both orbits, so the footprint pixel count does not depend on the orbit
        over_water = meta.category in OVER_WATER
        onsets = {o: change_onset(pixel_zscores(ch, baseline_window(ch_months(ch), cfg.event_date, cfg.baseline_months),
                                                cfg.thresholds.min_std_db), ins, pd.Period(event_month, "M"),
                                  persist=cfg.thresholds.step_window_months)
                  for o, (ch, _, ins, _) in chips.items()} if over_water else None
        project, c, overall = build_project(meta, contrasts, int(next(iter(chips.values()))[2].sum()), cfg, snapshot,
                                            onsets=onsets)
        # pixels, heatmap and damage extent from the orbit the verdict came from (asc when orbits were averaged)
        main = project.orbit or ("asc" if "asc" in chips else "desc")
        chip, crs, inside, ring = chips[main]
        z = pixel_zscores(chip, c.baseline, cfg.thresholds.min_std_db)
        if c.destroyed and project.damage:
            project.damage.extent_share = damage_extent(z, inside, c.destroyed.month, cfg.thresholds.z_damage,
                                                        any_sign=over_water)
        feature = project_feature(project, poly)
        feature["properties"].update(translations.get(meta.id, {}))  # English display text; name stays original
        k = 2 * cfg.thresholds.step_window_months
        radar, m = radar_clarity(contrasts, project.key_stages, k)
        s2, colour = None, pd.DataFrame()
        if s2_path(pid).exists():
            ds = load_s2(pid)
            s2 = (ds, *pick_frames(ds))
            colour = footprint_colour(ds, s2[1], poly)
        if not post_event_stages(project.key_stages, event_month):
            # no radar stage after the event: look at the photos at radar's biggest post-event step (one month, so
            # no max-over-months inflation); radar 0 since it dated nothing there, and the exported clarity is the
            # one the showcase rule used
            radar, m = 0.0, radar_clarity(contrasts, {}, k, since=pd.Period(event_month, "M"))[1]
        cl = clarity(radar, optical_clarity(colour, m), m)
        feature["properties"]["clarity"] = cl
        # photos as a second opinion after a radar destruction; radar's own stages and state stay untouched
        feature["properties"]["optical"] = optical_rebuild(colour, project.key_stages.get("destroyed"), event_month,
                                                           cfg.thresholds.optical_rebuild_z,
                                                           cfg.thresholds.optical_rebuild_frames)
        states[pid] = (meta, project.state, "destroyed" in project.key_stages)  # validation counts every analysed project
        excluded = meta.id in cfg.showcase_exclude
        reason = None if excluded else showcase_reason(project.key_stages, cl, event_month,
                                                       cfg.thresholds.showcase_min_optical)
        report.append({"key": pid, "id": meta.id, "name": meta.name, "shown": bool(reason),
                       "reason": reason or ("excluded by hand (showcase_exclude in config)" if excluded else
                                            f"nothing seen after {event_month}: stages {project.key_stages}, "
                                            f"photo clarity {cl['optical']} at {cl['month']}")})
        print(f"{meta.id:24} {'SHOW' if reason else 'drop':4} {report[-1]['reason']}")
        if not reason:
            continue
        feature["properties"]["showcaseReason"] = reason
        features.append(feature)
        index = monthly_index(overall, c, cfg.thresholds)
        series.append(series_json(meta.id, c, contrasts, None, index))
        grids.append(grid_json(meta.id, main, z, crs, inside, ring))
        extent = project.damage.extent_share if project.damage else None  # same inputs as the heightProfile
        if cj := cells_json(meta.id, z, poly, crs, project.key_stages, index, extent,
                            not over_water):
            cells.append(cj)
        done.append((pid, meta.id, poly, s2))
        print(f"{meta.id:24} {project.state:12} clarity {feature['properties']['clarity']} stages {project.key_stages}")

    def timelines(out):
        for pid, cid, poly, s2 in done:
            if s2:
                ds, picks, dropped = s2
                print(f"{cid}: dropped {dropped['hazy']} hazy and {dropped['snowy']} snowy candidate frames")
                tl = build_timeline(pid, ds, picks, poly, out / "img" / cid, f"/data/img/{cid}")
                tl["id"] = cid
                print(f"{cid}: {len(tl['frames'])} clear Sentinel-2 frames")
                yield tl

    out = write_all(features, series, grids, {
        "mock": False,
        "note": "Real data. Projects: " + "; ".join(dict.fromkeys(m.source for m, *_ in states.values())) + ". "
                "OSM footprints, Copernicus Sentinel-1 (monthly) and Sentinel-2. Payments from the register's "
                "contract records where published, else assumed on schedule for approved projects and 0 for "
                "not-yet-approved ones (see each project's paidNote). "
                + validation_note(states),
        "snapshotDate": snapshot.isoformat(),
        "context": {"name": cfg.context, "eventDate": cfg.event_date.isoformat(), "baselineMonths": cfg.baseline_months},
        "city": ", ".join(dict.fromkeys(f["properties"]["city"] for f in features)),
        "validation": validation(states),
    }, timelines=timelines, cells=cells)
    write_showcase_report(report, metas)
    print(f"written to {out}; {len(features)} of {len(report)} analysed projects shown, report in {SHOWCASE_CSV}")


def write_showcase_report(rows: list[dict], keys, path=SHOWCASE_CSV) -> None:
    """Upsert by key, so a subset run (export-real <ids>) keeps the other projects' rows; rows whose key is no
    longer in `keys` (the projects.csv keys) are dropped."""
    old = {r["key"]: r for r in csv.DictReader(open(path))} if path.exists() else {}
    rows = [r for k, r in (old | {r["key"]: r for r in rows}).items() if k in keys]
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["key", "id", "name", "shown", "reason"])
        w.writeheader()
        w.writerows(rows)


FINISHED = ("complete",)  # DREAM internal.status values meaning the register calls the project finished


def validation(states: dict) -> dict:
    """Register says finished vs satellite sees a stable new structure; plus known-rebuilt reference buildings."""
    fin = [st for m, st, _ in states.values() if m.declared_status in FINISHED]
    known = [st for m, st, _ in states.values() if m.ground_truth == "rebuilt"]
    hit = [seen for m, _, seen in states.values() if (m.ground_truth or "").startswith("destroyed")]
    out = {"finished": len(fin), "confirmed": sum(st == "stabilised" for st in fin)}
    if hit:
        out |= {"knownDestroyed": len(hit), "knownDestroyedConfirmed": sum(hit)}
    if known:
        out |= {"knownRebuilt": len(known), "knownRebuiltConfirmed": sum(st == "stabilised" for st in known)}
    return out


def validation_note(states: dict) -> str:
    v = validation(states)
    s = (f"Validation: {v['finished']} of {len(states)} analysed projects are declared finished in the register "
         f"({v['confirmed']} confirmed by satellite).")
    scan_path = PIPELINE_DIR / "data" / "dream_kharkiv.json"
    if scan_path.exists():
        scan = json.loads(scan_path.read_text())
        done = sum(r["status"] in FINISHED for r in scan)
        s += (f" In the whole DREAM Kharkiv-oblast scan {done} of {len(scan)} records are 'complete' (DREAM's "
              "status is an approval stage, not construction progress).")
    if "knownDestroyed" in v:
        s += (f" Destruction check: Sentinel-1 dates a destruction for {v['knownDestroyedConfirmed']} of "
              f"{v['knownDestroyed']} structures known (public reporting) to have been destroyed.")
    if "knownRebuilt" not in v:
        s += (" No large reconstruction in this set is complete yet (completions of big structures are only starting"
              " now), so 'rebuilt' detection is not yet validated on a real completed structure.")
    else:
        s += (f" Independent check: {v['knownRebuiltConfirmed']} of {v['knownRebuilt']} structures known to be "
              "rebuilt (from public reporting) are seen as stabilised by Sentinel-1.")
    return s
