# Ambi pipeline

Offline pipeline: project register → building footprints → Sentinel-1 chips → features → classification → static files for the web app (`web/public/data/`). See `../docs/ARCHITECTURE.md`.

## Setup

```bash
cd pipeline
$(brew --prefix python@3.12)/bin/python3.12 -m venv .venv   # Python 3.12: pandas segfaults on 3.15
.venv/bin/pip install -r requirements.txt
cp .env.example .env   # fill in COPERNICUS_CLIENT_ID / COPERNICUS_CLIENT_SECRET
.venv/bin/python -m pytest -q
```

## Layout

| Path | What |
|---|---|
| `config/ukraine.yaml` | Context: event date, baseline, chip size, all thresholds |
| `ambi/config.py` | Loads the config and CDSE credentials |
| `ambi/models.py` | Shapes shared with the web app (`Project.to_dict()` = JSON schema) |
| `ambi/features.py` | Chip → monthly composite, building-vs-surroundings contrast, per-pixel z-scores, damage extent |
| `ambi/classify.py` | Contrast → key stages, state, plan vs. observed, risk, confidence, evidence |
| `tests/synthetic.py` | Synthetic chips for the test scenarios |

Not yet: `sources/`, `footprints.py`, `s1_chips.py`, `export.py`, `run.py` (stage 2).

## Signal and rules (first version, thresholds in config)

- **Signal:** monthly mean backscatter on the footprint minus mean on a ring around it (dB), per orbit, averaged in linear power. Removes seasonal and sensor-wide variations.
- **Baseline:** `baseline_months` before `event_date`; moved earlier if a strong drop is detected before the event.
- **Destroyed (optional):** a negative step ≥ `min_shift_db` after the baseline that lands well below it. Not every destruction is visible in radar.
- **Reference level:** median of the first months after the destruction (or after the event if no destruction is seen).
- **Rebuilt:** the last `stable_months` are stable (MAD ≤ `stable_mad_db`) and ≥ `rebuilt_min_shift_db` above the reference. A rebuilt building does **not** need to return to its pre-war level — a new metal roof can be +15 dB above it.
- **Construction:** `activity_persist_months` consecutive months more than `activity_db` above the reference.
- **Risk:** `(paid / budget) × (1 − observed) × min(1, days without activity / 90)`.
- **Confidence low** if the footprint is small, radar coverage is thin, or the two orbits disagree.

## Lessons from the team's first real curves (Nov 2026)

- Building 1 (reconstruction completed): no visible drop at the invasion, then a +15 dB jump in Sep 2023 that stays → new roof, dated to the month.
- Building 2 (active): flat 2022–2024, rising through 2025, ~+4 dB in 2026 and still noisy → construction, not yet stable.
