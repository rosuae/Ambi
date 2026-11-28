"""Monthly 0..1 building height for the 3D views (registry `heightProfile`, the single source of truth).

The raw radar index is noisy month to month; the 3D preview must not wobble, so the height follows detected
stages, not the raw curve. Port of web/lib/height.ts (heightCurve, stageAt); keep the two identical."""
from __future__ import annotations

RUBBLE = 0.1  # share left standing after a destruction of unknown extent (and the minimum)
CAP = 0.95  # not rebuilt yet: never shown at full height
WINDOW = 6  # months in the trailing moving average (past only: no rise before the signal)
ORDER = ("before", "destroyed", "construction", "rebuilt")


def _n(m: str) -> int:
    return int(m[:4]) * 12 + int(m[5:7])


def stage_at(stages: dict, month: str) -> str:
    """Latest detected stage on or before `month` ("YYYY-MM" strings compare correctly)."""
    return ([s for s in ORDER if stages.get(s) and stages[s] <= month] or ["before"])[-1]


def _trailing(index: list[dict], month: str) -> float | None:
    """Mean of the non-null index values in the WINDOW months up to and including `month`."""
    v = [p["index"] for p in index if p.get("index") is not None and p["month"] <= month and _n(month) - _n(p["month"]) < WINDOW]
    return sum(v) / len(v) if v else None


def height_curve(stages: dict, index: list[dict], months: list[str], extent_share: float | None = None) -> list[float]:
    """0..1 share of the building height for each of the sorted `months`."""
    destroyed, construction, rebuilt = stages.get("destroyed"), stages.get("construction"), stages.get("rebuilt")
    # Partial destruction (e.g. one wing lost) keeps the rest standing.
    low = RUBBLE if extent_share is None else min(1, max(RUBBLE, 1 - extent_share))
    # Rebuilding starts at construction; if only the rebuilt month is known, ramp from destruction.
    start = construction if construction is not None else (destroyed if rebuilt else None)
    t = _trailing(index, start) if start else None
    base = t if t is not None else 0
    env, out = 0.0, []  # env: monotone progress since start, 0..1
    for month in months:
        if not destroyed or month < destroyed:
            h = 1  # no detected destruction: keep full height, progress is shown by colour only
        elif rebuilt and month >= rebuilt:
            h = 1
        elif not start or month < start:
            h = low
        elif rebuilt:
            h = low + (1 - low) * ((_n(month) - _n(start)) / max(1, _n(rebuilt) - _n(start)))
        else:
            # Not rebuilt yet: running max of the smoothed index, rescaled so the start month sits at `low`.
            s = _trailing(index, month)
            if s is not None and base < 1:
                env = max(env, min(1, (s - base) / (1 - base)))
            h = low + max(0, CAP - low) * env
        out.append(h)
    return out


def height_profile(stages: dict, index: list[dict], extent_share: float | None = None) -> list[dict]:
    """[{month, h, stage}] for every month of the project's series ([] without a series)."""
    months = sorted({p["month"] for p in index})
    return [{"month": m, "h": round(float(h), 3), "stage": stage_at(stages, m)}
            for m, h in zip(months, height_curve(stages, index, months, extent_share))]
