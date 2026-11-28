# Ambi pipeline

## DREAM API findings (demo data source, checked Nov 2026)

- **Base:** `https://public-api.dream.gov.ua/marketplace/public/dream` (public, no key). Adapter: `ambi/sources/dream.py`.
- **Lists:** `/ideas`, `/publicprojects` return ids + `external.updated`, 1000 per page; paginate with `?from=<last updated>&order=asc`.
- **Details:** `/ideas/{id}`, `/publicprojects/{id}`, `/objects/{id}` (body under `cdu_response`). The related
  *object* (`relatedProcesses[relationship=object]`) carries the street address, the CATOTTG territory code
  (Kharkiv city `UA6312027…`, oblast `UA63…`) and a COFOG class.
- **No server-side filter** by city or region: we scan details (cached in `cache/dream/`) and match title/CATOTTG.
- **Status:** `internal.status` is an *approval* stage (`pending:defined`, `active:approved`, `cancelled:*`, …),
  not construction progress. Kharkiv-oblast scan: 288 matches (111 in the city), only 1 `complete`
  (a heating system in a village school). So the register cannot tell us what is built — that is the gap Ambi fills.
- **Dates:** `date` (record date, used as planned start) and `period.durationInMonth` (planned duration).
- **Money:** budgets in UAH. **Payments are published for some records** (contrary to our first read):
  `contractingProcesses[].summary.contracts[].implementation.financialProgress.breakdown[]` has monthly
  `measures.paid` / `signed` (≈12 % of cached ideas; e.g. ЖК Флора-13: 124.9 M of 125.7 M UAH paid 2025-05…2025-12).
  Entries repeat across contracts: dedupe by entry id (`real.dream_payments`). Where none are published, approved
  projects are *assumed* paid on schedule and pending ones get 0; the UI shows which (`paidNote`).
- **War damage:** requirement `ORPF0006001000000000000000-2` = "destroyed by hostilities" (used in `sources/damage.py`).
- **No coordinates:** we geocode the object address (Nominatim) and take the OSM building footprint.
- **Personal data:** records contain persons, e-mails, phones; the adapter strips them before caching.

## Project list

`data/projects.csv` = the normalised, source-agnostic project list (columns = `models.ProjectMeta` + `key`, the
footprint/cache file name). `python -m ambi.cli projects <keys>` upserts DREAM candidates; rows from other
sources can be added by hand. `python -m ambi.cli export-real` exports every row that has real Sentinel-1 chips.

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
- **Orbits:** each orbit is classified on its own. If one sees a destruction, the verdict follows the orbit that sees it first (largest drop if both in the same month) (the average of opposite-moving orbits can cancel it, e.g. Borodianka); construction may then come from the other orbit. Otherwise the orbit average is classified.
- **Destroyed, gradual:** no single step, but the first post-event year sits ≥ `min_shift_db` below the baseline (collapse, then demolition).
- **Reference level:** median of the first months after the destruction (or after the event if no destruction is seen), or the lowest 6-month level after it if lower (cleared lot after demolition).
- **Rebuilt:** the last `stable_months` are stable (MAD ≤ `stable_mad_db`) and ≥ `rebuilt_min_shift_db` above the reference. A rebuilt building does **not** need to return to its pre-war level — a new metal roof can be +15 dB above it.
- **Construction:** `activity_persist_months` consecutive months more than `activity_db` above the reference.
- **Risk:** `(paid / budget) × (1 − observed) × min(1, days without activity / 90)`.
- **Confidence low** if the footprint is small, radar coverage is thin, or the two orbits disagree.

## TODO

- `paid_eur` is frozen when `projects` runs (assumed-on-schedule amounts age); recompute at export time.
- One `min_shift_db` (2.0) serves both the step rule and the gradual-loss rule; give each its own threshold once
  more validated buildings exist.

## Lessons from the team's first real curves (Nov 2026)

- Building 1 (reconstruction completed): no visible drop at the invasion, then a +15 dB jump in Sep 2023 that stays → new roof, dated to the month.
- Building 2 (active): flat 2022–2024, rising through 2025, ~+4 dB in 2026 and still noisy → construction, not yet stable.
