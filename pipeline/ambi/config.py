"""Load the context config (YAML) and CDSE credentials (.env)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import yaml

PIPELINE_DIR = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Thresholds:
    step_window_months: int = 4
    min_shift_db: float = 3.0
    rebuilt_min_shift_db: float = 5.0
    rebuilt_frac: float = 0.6
    stable_months: int = 6
    stable_mad_db: float = 1.5
    activity_db: float = 3.0
    activity_persist_months: int = 3
    full_shift_db: float = 8.0
    min_std_db: float = 1.0
    z_damage: float = -2.0
    min_footprint_pixels: int = 20
    min_coverage: float = 0.6
    no_activity_cap_days: int = 90
    showcase_min_optical: float = 0.5
    optical_rebuild_z: float = 7.0
    optical_rebuild_frames: int = 6


@dataclass(frozen=True)
class Config:
    context: str
    event_date: date
    baseline_months: int = 12
    date_start: date = date(2020, 1, 1)
    date_end: date | None = None
    chip_size_m: int = 100
    ring_m: int = 30
    city: str | None = None
    thresholds: Thresholds = field(default_factory=Thresholds)
    showcase_exclude: frozenset[str] = frozenset()  # project ids kept out of the export by hand


def load_config(name_or_path: str = "ukraine") -> Config:
    path = Path(name_or_path)
    if not path.suffix:
        path = PIPELINE_DIR / "config" / f"{name_or_path}.yaml"
    raw = yaml.safe_load(path.read_text())
    start, end = raw.get("date_range", [None, None])
    return Config(
        context=raw["context"],
        event_date=_as_date(raw["event_date"]),
        baseline_months=int(raw.get("baseline_months", 12)),
        date_start=_as_date(start) if start else date(2020, 1, 1),
        date_end=_as_date(end) if end else None,
        chip_size_m=int(raw.get("chip_size_m", 100)),
        ring_m=int(raw.get("ring_m", 30)),
        city=raw.get("city"),
        thresholds=Thresholds(**(raw.get("thresholds") or {})),
        showcase_exclude=frozenset(raw.get("showcase_exclude") or []),
    )


def cdse_credentials() -> tuple[str, str]:
    """Client id/secret for the Copernicus Data Space Ecosystem, from pipeline/.env."""
    from dotenv import load_dotenv

    load_dotenv(PIPELINE_DIR / ".env")
    cid, secret = os.getenv("COPERNICUS_CLIENT_ID"), os.getenv("COPERNICUS_CLIENT_SECRET")
    if not cid or not secret:
        raise RuntimeError("Set COPERNICUS_CLIENT_ID and COPERNICUS_CLIENT_SECRET in pipeline/.env")
    return cid, secret


def _as_date(value) -> date:
    return value if isinstance(value, date) else date.fromisoformat(str(value))
