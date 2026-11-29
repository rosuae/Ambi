"""Data shapes shared with the web app (see docs/ARCHITECTURE.md). to_dict() emits the JSON schema."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal

Stage = Literal["before", "destroyed", "construction", "rebuilt"]
State = Literal["none", "construction", "stabilised"]
EvidenceCheck = Literal["s1_asc", "s1_desc", "s2_site", "s2_roof", "field"]
EvidenceResult = Literal["confirms", "contradicts", "inconclusive"]


@dataclass
class ProjectMeta:
    """One row of pipeline/data/projects.csv (source-agnostic)."""

    id: str
    source: str
    name: str
    country: str
    city: str
    category: str
    budget_eur: float
    paid_eur: float
    planned_start: str | None   # None: no register plan
    planned_end: str | None
    declared_status: str
    paid_date: str | None = None
    height_m: float | None = None
    paid_note: str | None = None      # e.g. "assumed on schedule" when the register has no payment data
    currency: str = "EUR"
    ground_truth: str | None = None   # independent evidence, e.g. "rebuilt" from public reporting (validation only)
    registered: bool = True           # source is a funding register; False: reference row (e.g. public reporting)


@dataclass
class Evidence:
    check: EvidenceCheck
    result: EvidenceResult
    detail: str | None = None


@dataclass
class Damage:
    extent_share: float | None   # share of footprint pixels below z_damage at their worst post-event month
    drop_db: float               # deepest post-event level minus baseline median (dB)
    both_orbits: bool            # destruction step seen on both orbits


@dataclass
class Project:
    meta: ProjectMeta
    key_stages: dict[str, str]
    destroyed_window: tuple[str, str] | None
    state: State
    observed_progress: float
    expected_progress: float
    days_no_activity: int
    risk_score: float
    confidence: Literal["high", "low"]
    evidence: list[Evidence] = field(default_factory=list)
    confidence_reason: str | None = None
    damage: Damage | None = None
    images: dict[str, str] = field(default_factory=dict)
    orbit: str | None = None  # orbit the verdict came from; None when the orbits were averaged

    def to_dict(self) -> dict:
        m = self.meta
        out = {
            "id": m.id,
            "source": m.source,
            "registered": m.registered,
            "name": m.name,
            "country": m.country,
            "city": m.city,
            "category": m.category,
            "budgetEur": m.budget_eur,
            "paidEur": m.paid_eur,
            "paidDate": m.paid_date,
            "paidNote": m.paid_note,
            "currency": m.currency,
            "plannedStart": m.planned_start,
            "plannedEnd": m.planned_end,
            "declaredStatus": m.declared_status,
            "heightM": m.height_m,
            "keyStages": self.key_stages,
            "destroyedWindow": list(self.destroyed_window) if self.destroyed_window else None,
            "state": self.state,
            "observedProgress": self.observed_progress,
            "expectedProgress": round(self.expected_progress, 3),
            "daysNoActivity": self.days_no_activity,
            "riskScore": round(self.risk_score, 3),
            "confidence": self.confidence,
            "confidenceReason": self.confidence_reason,
            "evidence": [{k: v for k, v in asdict(e).items() if v is not None} for e in self.evidence],
            "damage": None
            if self.damage is None
            else {
                "extentShare": self.damage.extent_share,
                "dropDb": round(self.damage.drop_db, 2),
                "bothOrbits": self.damage.both_orbits,
            },
            "images": self.images or None,
            "orbit": self.orbit,
        }
        return {k: v for k, v in out.items() if v is not None}
