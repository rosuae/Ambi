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

`data/translations.csv` (`id,short_name_en,name_en`, `id` as in `projects.csv`) holds English display names,
translated by hand. `export-real` adds them as `nameEn` / `shortNameEn`; an empty cell or a missing row adds nothing,
and `name` keeps the original. Street names use the official Ukrainian national transliteration.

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
- **Destroyed, bridges and dams** (`category` bridge/dam, `real.OVER_WATER`): when the contrast shows no drop, the destruction
  is dated by `features.change_onset`. That is the first month after the baseline where ≥ 20 % of the footprint pixels sit beyond ±2σ
  of their baseline for `step_window_months` months in a row. The test does not care about the sign, because spans that fall into the water
  usually make the radar *brighter* (the wreckage forms corner reflectors). Antonivskyi bridge: contrast +1…+2 dB, change onset 2022-11 asc.
- **Long structures:** `footprint --osm-ways <ids> --width <m> --gap <m>` makes the footprint from OSM ways. Open ways are buffered to
  `width` and closed ways are used as outlines. Gaps up to `gap` m are spanned, because a collapsed span is often deleted from OSM. The
  S1 chip is already square around the full extent. The S2 box is max(300 m, 1.3 × extent), see `cdse.S2_PAD`. Grid and cells scale with
  the footprint (Antonivskyi bridge, 1.36 km: 472 footprint cells, 0.8 MB grid JSON). There is no hard limit, but past roughly 5 km a
  structure should be split into sections.
- **Reference level:** median of the first months after the destruction (or after the event if no destruction is seen), or the lowest 6-month level after it if lower (cleared lot after demolition).
- **Rebuilt:** the last `stable_months` are stable (MAD ≤ `stable_mad_db`) and ≥ `rebuilt_min_shift_db` above the reference. A rebuilt building does **not** need to return to its pre-war level — a new metal roof can be +15 dB above it.
- **Construction:** `activity_persist_months` consecutive months more than `activity_db` above the reference.
- **Risk:** `(paid / budget) × (1 − observed) × min(1, days without activity / 90)`.
- **Confidence low** if the footprint is small, radar coverage is thin, or the two orbits disagree.

## Sentinel-2 frames (`s2_scenes.pick_frames`)

- Candidate = ≥ 90 % of the 300 m box clear in SCL (vegetation / soil / water / unclassified) and ≤ 0.5 % snow (SCL 11).
- Haze = mean B02 (blue) over the whole box, cloudy pixels included: a veil or a small bright cloud raises it.
- A candidate is hazy if its haze is > 1.3 × the median haze of the candidates in the 6 months before it AND of
  those in the 6 months after it (local in time: a lasting change such as a new roof keeps its frames). Frames
  with no valid blue pixels are dropped. Per month the lowest-haze frame is kept (by position, so duplicate
  timestamps are harmless).
- One 2–98 % stretch over all kept frames, so brightness stays comparable between dates.

## Clarity score (`ambi/clarity.py`, `clarity` in the project properties and the registry entry)

How clearly the satellites show the building's key change, 0..1 each. `score(x) = 1 − exp(−x / 4)` (x = 4 → 0.63).

- **Month m** (exported as `clarity.month`): the change stage (`destroyed` / `construction` / `rebuilt`) with the
  highest radar score. If the classifier found no change, radar = 0 (the biggest step over ~80 tested months is
  inflated by multiple testing) and m = the month of that biggest step, only so optical has somewhere to look.
- **radar** = mean over orbits of `score(|step| / noise)` × agreement. `step` = median of the 8 months from m minus
  the 8 months before (each side needs ≥ 4 months); `noise` = 1.4826 · median |month-to-month difference| / √2
  (floor 0.3 dB). Agreement: 1 if both orbits step the same way above their noise, 0.5 if not (opposite or one
  weak), 0.75 if only one orbit covers m. Empty series give 0.
- **optical** = `score(d / noise)`. Per clean S2 frame: footprint mean minus box mean of B04/B03/B02 reflectance
  (a 3-vector, so seasonal light cancels). `d` = distance between the median of the 3 frames before m and the 3
  after (within 12 months, month m skipped); `noise` = frame-to-frame noise: 1.4826 · median |difference between
  consecutive frames| / √2 (norm over bands,
  floor 0.005), so the real change, which happens once, does not count as noise.
  0 if there is no S2 cube or no frames on one side.
- **overall** = 0.6 · radar + 0.4 · optical (radar is the primary sensor; S2 only confirms what a person can see).

## Photo rebuild check (`clarity.optical_rebuild`, `optical` in the project properties and the registry entry)

Radar over water or next to a new outline can miss a rebuild (Desna bridge: the footprint is the new bridge, the old one
stood slightly east). After a radar `destroyed` stage the photos get a second opinion:

- Only for a destroyed stage on or after the event month. Footprint colour per clean frame as in the clarity score.
  Wreck = median of the frames in the 6 months after the destroyed month (fewer than 2: none).
- Rebuilt from month M if the 6 consecutive frames from M (`optical_rebuild_frames`) all sit ≥ 7 × noise
  (`optical_rebuild_z`) from the wreck, and M is ≥ 6 months after the destroyed month (so the collapse and the
  clearing do not count). The new look need not match the old one. `score` = 1 − exp(−lowest z / 4).
- Calibration (Nov 2026, 9 exported projects): best 6-frame minimum z is 8.5 for Desna and ≤ 5.5 for the rest
  (Hotel Ukraine 5.5, Kharkiv ODA 2.5, FLORA-13 2, Borodianka / Antonivskyi 1.5, Uman / Lesia Serdiuka 56 1, Kakhovka 0.5).
- Radar keeps its verdict. The web reader shows "SENSORS DISAGREE" when radar state is `none` and `optical` is set.

## Showcase rule (`real.showcase_reason`, `showcaseReason` in the project properties and the registry entry)

Register records are repair/reconstruction projects, not damage reports: many buildings stayed standing and show
nothing at 10 m. `export-real` analyses every row of `data/projects.csv` but exports to `web/public/data/` only:

- a radar key stage `destroyed`, `construction` or `rebuilt` dated in or after the context's event month
  (`event_date`, 2022-02 for Ukraine) — e.g. "destroyed 2022-03, construction 2025-10 (radar)"; earlier stages are
  pre-event artefacts; or
- a clear photo change: `clarity.optical` ≥ `thresholds.showcase_min_optical` (0.5) with `clarity.month` strictly
  after the event month (frames around the event month cannot separate a pre- from a post-event change) — "photo
  change 2025-10 (inspector case)": radar sees nothing, the photos do. Without a
  post-event radar stage, `clarity` is measured at radar's biggest level step on or after the event month (radar
  score 0), not at a pre-event wiggle or artefact stage. One month is tested, not the best of all post-event months:
  that max lets 16 of 19 flat buildings pass on noise.
- Months, not days: a radar stage in the event month itself counts (monthly composites cannot place it before/after
  the event day); a photo change in the event month does not.
- Manual exclusions: ids listed under `showcase_exclude` in the context config are never exported, whatever they
  show (weak or single-sensor cases kept out of the demo); `showcase.csv` lists them as "excluded by hand".

Everything else is dropped from the web data (its series/grid/s2/img/radar/registry files are removed) but stays in
`data/projects.csv`; `data/showcase.csv` lists every analysed project with `shown` and the reason (upserted by key, so a
`export-real <ids>` run keeps the other rows). Validation
counts in `meta.json` are over all analysed projects.

## TODO

- `paid_eur` is frozen when `projects` runs (assumed-on-schedule amounts age); recompute at export time.
- One `min_shift_db` (2.0) serves both the step rule and the gradual-loss rule; give each its own threshold once
  more validated buildings exist.

## Lessons from the team's first real curves (Nov 2026)

- Building 1 (reconstruction completed): no visible drop at the invasion, then a +15 dB jump in Sep 2023 that stays → new roof, dated to the month.
- Building 2 (active): flat 2022–2024, rising through 2025, ~+4 dB in 2026 and still noisy → construction, not yet stable.
