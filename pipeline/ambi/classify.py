"""Turn contrast series into key stages, state, risk, confidence and evidence. No network, pure logic.

Lessons from the team's first real curves (see README):
- a rebuilt building does NOT return to its pre-war level: a new metal roof can sit +15 dB above it,
  so we detect sustained shifts relative to the post-event level, not a return to baseline;
- destruction is not always visible in radar, so the "destroyed" stage is optional.
"""
from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import date

import numpy as np
import pandas as pd

from .config import Config, Thresholds
from .models import Damage, Evidence, Project, ProjectMeta

OBSERVED = {"none": 0.0, "construction": 0.5, "stabilised": 1.0}


@dataclass
class Step:
    month: pd.Period
    shift_db: float
    gradual: bool = False  # gradual-loss fallback, dated to the first month below: weaker than a real step


@dataclass
class SeriesClass:
    baseline: tuple[pd.Period, pd.Period]
    baseline_median: float
    baseline_std: float
    ref_from: pd.Period
    ref_level: float
    destroyed: Step | None
    construction: pd.Period | None
    rebuilt: pd.Period | None
    rebuilt_level: float | None
    state: str
    last_activity: pd.Period | None
    steps: list[Step] = field(default_factory=list)
    low_from: pd.Period | None = None  # start of the cleared-lot low (demolition after destruction)


# ---------- series helpers ----------

def to_monthly(s: pd.Series) -> pd.Series:
    """Monthly PeriodIndex, sorted, gaps of up to 2 months interpolated."""
    s = s.copy()
    if not isinstance(s.index, pd.PeriodIndex):
        s.index = pd.DatetimeIndex(s.index).to_period("M")
    s = s.groupby(level=0).mean().sort_index()
    full = pd.period_range(s.index.min(), s.index.max(), freq="M")
    return s.reindex(full).interpolate(limit=2, limit_area="inside").dropna()


def detect_steps(s: pd.Series, k: int, min_shift: float) -> list[Step]:
    """Abrupt, persistent shifts: median of the next k months vs the previous k, non-max suppressed."""
    v = s.to_numpy(float)
    n = len(v)
    if n < 2 * k:
        return []
    shift = np.full(n, np.nan)
    score = np.full(n, np.nan)
    for i in range(k, n - k + 1):
        shift[i] = np.median(v[i : i + k]) - np.median(v[i - k : i])
        score[i] = abs(np.mean(v[i : i + k]) - np.mean(v[i - k : i]))  # peaks exactly at the jump
    cand = [i for i in range(n) if not np.isnan(shift[i]) and abs(shift[i]) >= min_shift]
    cand.sort(key=lambda i: -score[i])
    taken: list[int] = []
    for i in cand:
        if all(abs(i - j) >= k for j in taken):
            taken.append(i)
    return [Step(s.index[i], float(shift[i])) for i in sorted(taken)]


def _baseline(index: pd.PeriodIndex, event: date, months: int) -> tuple[pd.Period, pd.Period]:
    from .features import baseline_window

    return baseline_window(index, event, months)


# ---------- core classification ----------

def classify_series(s: pd.Series, event_date: date, baseline_months: int, th: Thresholds,
                    destroyed_elsewhere: bool = False, onset: pd.Period | None = None) -> SeriesClass:
    """destroyed_elsewhere: another orbit saw this building destroyed, so a cleared-lot low applies here too.
    onset: per-pixel change onset (features.change_onset, bridges/dams), the destruction when no drop is seen."""
    v = to_monthly(s)
    k = th.step_window_months
    steps = detect_steps(v, k, th.min_shift_db)
    b0, b1 = _baseline(v.index, event_date, baseline_months)

    # A strong drop before the configured event (e.g. Donbas 2014) moves the baseline earlier.
    early = [st for st in steps if st.shift_db < 0 and st.month <= b1 and st.month.ordinal - v.index[0].ordinal >= 3]
    if early:
        b1 = early[0].month - 1
        b0 = max(v.index[0], b1 - (baseline_months - 1))

    base = v.loc[b0:b1]
    base_med = float(base.median())
    base_std = max(float(base.std(ddof=1)) if len(base) > 1 else 0.0, th.min_std_db)
    post_start = b1 + 1

    destroyed = None
    for st in steps:
        if st.shift_db < 0 and st.month >= post_start:
            after_level = float(v.loc[st.month : st.month + (k - 1)].median())
            if after_level <= base_med - th.min_shift_db / 2:
                destroyed = st
                break

    if destroyed is None:
        # Gradual loss (collapse, then demolition over months): no single step, but the first post-event
        # year sits well below the baseline. Dated to the first month clearly below it.
        year = v.loc[post_start : post_start + 11]
        if len(year) >= 6 and float(year.median()) <= base_med - th.min_shift_db:
            below = v.loc[post_start:] <= base_med - th.min_shift_db / 2
            destroyed = Step(below.idxmax(), float(year.median()) - base_med, gradual=True)

    if destroyed is None and onset is not None and onset >= post_start:
        destroyed = Step(onset, float(v.loc[onset : onset + (k - 1)].median()) - base_med)

    ref_from = destroyed.month if destroyed else post_start
    ref = float(v.loc[ref_from : ref_from + (k - 1)].median())
    post = v.loc[ref_from:]
    # Demolition after the event can push the level lower still: the lowest sustained level (cleared lot)
    # is the reference that construction must rise above.
    thr = max(th.activity_db, 2 * base_std)
    low_from = ref_from
    if destroyed is not None or destroyed_elsewhere:
        # Demolition after a destruction can push the level lower still: the lowest sustained level before
        # any rise (the cleared lot) is the reference that construction must rise above.
        rise = post[post - ref > thr]
        ruin = post.loc[: rise.index[0] - 1] if len(rise) else post
        if len(ruin) >= 6:
            roll = ruin.rolling(6).median()
            end = roll.index.get_loc(roll.idxmin())
            if float(roll.iloc[end]) < ref:
                ref, low_from = float(roll.iloc[end]), ruin.index[end - 5]  # positional: months may be missing
    smooth = post.rolling(3, center=True, min_periods=1).median()

    # Rebuilt: the last `stable_months` are stable and well above the post-event level.
    rebuilt, rebuilt_level = None, None
    tail = post.iloc[-th.stable_months :]
    if len(post) > th.stable_months and len(tail) == th.stable_months:
        lvl = float(tail.median())
        mad = float((tail - lvl).abs().median())
        if mad <= th.stable_mad_db and lvl - ref >= th.rebuilt_min_shift_db:
            above = smooth >= ref + th.rebuilt_frac * (lvl - ref)
            # first month after which the smoothed curve never falls back below the threshold
            run_start = None
            for m in reversed(above.index):
                if not above[m]:
                    break
                run_start = m
            if run_start is not None:
                rebuilt, rebuilt_level = run_start, lvl

    # Construction: sustained rise above the post-event level.
    construction = None
    elevated = (post - ref) > thr
    run = 0
    for m, flag in elevated.loc[low_from:].items():
        if destroyed is not None and m == ref_from:
            continue
        run = run + 1 if flag else 0
        if run >= th.activity_persist_months:
            construction = m - (th.activity_persist_months - 1)
            break
    if rebuilt is not None and (construction is None or construction > rebuilt):
        construction = rebuilt

    state = "stabilised" if rebuilt else "construction" if construction else "none"

    last_activity = rebuilt
    if construction is not None and rebuilt is None:
        last_activity = construction
        change = smooth.diff(3).abs()
        moving = change[(change.index >= construction) & (change > thr / 2)]
        if len(moving):
            last_activity = moving.index[-1]

    return SeriesClass(
        baseline=(b0, b1),
        baseline_median=base_med,
        baseline_std=base_std,
        ref_from=ref_from,
        ref_level=ref,
        low_from=low_from,
        destroyed=destroyed,
        construction=construction,
        rebuilt=rebuilt,
        rebuilt_level=rebuilt_level,
        state=state,
        last_activity=last_activity,
        steps=steps,
    )


def monthly_index(s: pd.Series, c: SeriesClass, th: Thresholds) -> list[dict]:
    """Reconstruction progress per month, 0..1. Before the post-event reference: 1 if a destruction
    was seen (the building stood), otherwise unknown (None)."""
    v = to_monthly(s)
    smooth = v.rolling(3, center=True, min_periods=1).median()
    top = c.rebuilt_level if c.rebuilt_level is not None else c.ref_level + th.full_shift_db
    span = max(top - c.ref_level, 1e-6)
    out = []
    for m, val in smooth.items():
        if m < c.ref_from:
            idx = 1.0 if c.destroyed else None
        elif c.low_from is not None and m < c.low_from:
            idx = 0.0  # ruin, before the cleared-lot low: not progress
        else:
            idx = round(float(np.clip((val - c.ref_level) / span, 0.0, 1.0)), 3)
        out.append({"month": str(m), "index": idx})
    return out


# ---------- project assembly ----------

def combine_orbits(contrasts: dict[str, pd.Series]) -> pd.Series:
    frames = {o: to_monthly(s) for o, s in contrasts.items() if s is not None and len(s)}
    return pd.DataFrame(frames).mean(axis=1, skipna=True).dropna()


def expected_progress(start: str | None, end: str | None, snapshot: date) -> float:
    if not start or not end:  # no register plan (e.g. a reference building from public reporting)
        return 0.0
    s, e, now = pd.Timestamp(start), pd.Timestamp(end), pd.Timestamp(snapshot)
    if e <= s:
        return 1.0 if now >= e else 0.0
    return float(np.clip((now - s) / (e - s), 0.0, 1.0))


def risk_score(paid: float, budget: float, observed: float, days_no_activity: int, cap: int) -> float:
    paid_share = min(paid / budget, 1.0) if budget > 0 else 0.0
    return paid_share * (1.0 - observed) * min(1.0, days_no_activity / cap)


def classify_orbits(contrasts: dict[str, pd.Series], cfg: Config, onsets: dict | None = None):
    """-> (verdict, the series it came from, each orbit's own verdict, the verdict's orbit or None when the
    orbits were averaged, orbits the construction was borrowed from). onsets: {orbit: change onset} (bridges/dams)."""
    th = cfg.thresholds
    overall = combine_orbits(contrasts)
    c = classify_series(overall, cfg.event_date, cfg.baseline_months, th)
    per_orbit = {
        o: classify_series(s, cfg.event_date, cfg.baseline_months, th, onset=(onsets or {}).get(o))
        for o, s in contrasts.items()
        if s is not None and len(to_monthly(s)) >= 3 * th.step_window_months
    }
    # Orbits can move in opposite directions (layover, viewing side), so their average can cancel a real
    # destruction. If an orbit sees a destruction, the verdict follows a real step over a gradual-loss fallback,
    # then the orbit that sees it first (a later drop on the other orbit is the follow-up, e.g. demolition of the
    # ruin), then the largest drop.
    seen = [o for o, oc in per_orbit.items() if oc.destroyed is not None]
    main, helpers = None, []
    if seen:
        main = min(seen, key=lambda o: (per_orbit[o].destroyed.gradual, per_orbit[o].destroyed.month,
                                         per_orbit[o].destroyed.shift_db))
        c, overall = per_orbit[main], to_monthly(contrasts[main])
        # New structure can show on one viewing side only: take construction from another orbit if this
        # one sees none after the destruction (state stays "construction": one orbit cannot prove a rebuild).
        for o in per_orbit:
            if o != main and per_orbit[o].destroyed is None:
                per_orbit[o] = classify_series(contrasts[o], cfg.event_date, cfg.baseline_months, th, True)
        helpers = [o for o, oc in per_orbit.items()
                   if o != main and oc.construction is not None and oc.construction > c.destroyed.month]
        if c.construction is None and helpers:
            c = replace(c, construction=min(per_orbit[o].construction for o in helpers), state="construction",
                        last_activity=max(per_orbit[o].last_activity for o in helpers))
        else:
            helpers = []

    return c, overall, per_orbit, main, helpers


def _same_window(a: Step, b: Step, th: Thresholds) -> bool:
    return abs(a.month.ordinal - b.month.ordinal) <= th.step_window_months


def build_project(
    meta: ProjectMeta,
    contrasts: dict[str, pd.Series],
    footprint_pixels: int,
    cfg: Config,
    snapshot: date,
    extent_share: float | None = None,
    onsets: dict | None = None,
) -> tuple[Project, SeriesClass, pd.Series]:
    """contrasts: {"asc": Series, "desc": Series} of monthly building-vs-surroundings dB."""
    th = cfg.thresholds
    c, overall, per_orbit, main, helpers = classify_orbits(contrasts, cfg, onsets)

    # Evidence: each orbit's own verdict vs the overall one.
    evidence = []
    for orbit, check in (("asc", "s1_asc"), ("desc", "s1_desc")):
        if orbit not in per_orbit:
            evidence.append(Evidence(check, "inconclusive", "not enough radar data on this orbit"))
            continue
        oc = per_orbit[orbit]
        if helpers and orbit == main:  # stages split across orbits: each confirms its own part
            evidence.append(Evidence(check, "confirms", f"destruction {oc.destroyed.month} seen on this orbit"))
        elif orbit in helpers:
            evidence.append(Evidence(check, "confirms", f"new structure from {oc.construction} seen on this orbit"))
        else:
            result = "confirms" if oc.state == c.state else "contradicts"
            detail = f"this orbit says: {oc.state}"
            if orbit != main and oc.destroyed and c.destroyed and not _same_window(oc.destroyed, c.destroyed, th):
                detail += f"; this orbit dates a drop to {oc.destroyed.month}"
            evidence.append(Evidence(check, result, detail))

    # Confidence
    reasons = []
    if footprint_pixels < th.min_footprint_pixels:
        reasons.append(f"footprint has {footprint_pixels} px (< {th.min_footprint_pixels})")
    months_total = pd.Period(snapshot, "M").ordinal - pd.Period(cfg.date_start, "M").ordinal + 1
    coverage = len(overall) / months_total if months_total > 0 else 0.0
    if coverage < th.min_coverage:
        reasons.append(f"only {coverage:.0%} of months have radar data")
    if any(e.result == "contradicts" for e in evidence):
        reasons.append("orbits disagree")

    # Days without activity
    snap = pd.Timestamp(snapshot)
    if c.last_activity is not None:
        since = c.last_activity.end_time
    else:
        since = max(c.ref_from.start_time, pd.Timestamp(meta.planned_start or c.ref_from.start_time))
    days = max(0, int((snap - since).days))

    observed = OBSERVED[c.state]
    stages = {"before": str(c.baseline[1])}
    if c.destroyed:
        stages["destroyed"] = str(c.destroyed.month)
    if c.construction:
        stages["construction"] = str(c.construction)
    if c.rebuilt:
        stages["rebuilt"] = str(c.rebuilt)

    window = None
    if c.destroyed:
        m = c.destroyed.month
        window = (str((m - 1).start_time.date()), str(m.end_time.date()))

    post = overall.loc[c.ref_from :] if len(overall) else overall
    drop = float(post.min() - c.baseline_median) if len(post) else 0.0
    damage = Damage(
        extent_share=extent_share,
        drop_db=drop,
        both_orbits=len(per_orbit) == 2 and all(o.destroyed is not None for o in per_orbit.values())
        and _same_window(*(o.destroyed for o in per_orbit.values()), th),
    )

    project = Project(
        meta=meta,
        key_stages=stages,
        destroyed_window=window,
        state=c.state,
        observed_progress=observed,
        expected_progress=expected_progress(meta.planned_start, meta.planned_end, snapshot),
        days_no_activity=days,
        risk_score=risk_score(meta.paid_eur, meta.budget_eur, observed, days, th.no_activity_cap_days),
        confidence="low" if reasons else "high",
        confidence_reason="; ".join(reasons) or None,
        evidence=evidence,
        damage=damage,
        orbit=main,
    )
    return project, c, overall
