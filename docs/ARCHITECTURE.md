# Architecture

Everything satellite-related is precomputed offline by a Python pipeline. At demo time only a static Next.js app runs, reading files from `web/public/data/`. No database, no backend server.

The project register is pluggable: the pipeline normalises any source into `pipeline/data/projects.csv`. For the hackathon the only source is Ukraine's DREAM registry. Nothing is hardcoded to Ukraine: the context (event date, baseline) comes from a config file.

```
Project register (demo: DREAM) + Overture footprints + Sentinel-1 (+ Sentinel-2)
        │
        ▼
pipeline/ (Python 3.12, openEO on CDSE)
  1 projects → 2 footprints → 3 S1 chips ─┐
                              4 S2 scenes ┼→ 5 features → 6 classify → 7 export
        │  writes
        ▼
web/public/data/  (projects.geojson, series/*.json, grid/*.json, img/*.png, meta.json)
        │  fetch (same origin, offline)
        ▼
web/ (Next.js serving the static /orbit page): globe → city map → case file (stage slider, PHOTO | 3D)
```

## Key decisions
- **One openEO request per building:** download a small Sentinel-1 raster chip (~100 × 100 m around the footprint, monthly composites, ascending AND descending). Everything else (footprint mean, per-pixel z-score, monthly index) is computed locally from that chip.
- **Chips cover a ring around the footprint**, not only the footprint: radar layover shifts tall buildings 1–2 pixels towards the sensor.
- **Baseline is not hardcoded:** `event_date` + `baseline_months` from config; per building, the drop is detected automatically and the stable window before it becomes the baseline. S1 data starts 2014–2015, so baselines cannot be older.
- **Monthly composites** (mean of 2–5 scenes) to tame speckle; z-score per pixel against the baseline mean and std.
- **Network is separated from logic:** steps 1–4 fetch and cache to disk; steps 5–7 never touch the network and can run on mock data.

## Components
- Frontend: `web/` — Next.js serving the static `/orbit` page (`web/public/orbit`, vanilla JS + Three.js, MapLibre GL). The app is `/orbit` only: `/` and the old routes (`/map`, `/queue`, `/district`, `/project/*`, `/inspect/*`) redirect there.
- Backend: none at runtime. The pipeline is the backend.
- Database: none — static files in `web/public/data/`.
- ML model: none. Rule-based classification on Sentinel-1 time series.

## Pipeline modules (`pipeline/`)

| # | Module | Input | Output | Network? | Priority |
|---|---|---|---|---|---|
| 1 | `sources/dream.py` (+ `sources/manual.py`) | DREAM API or hand-made CSV | `data/projects.csv` (normalised columns) | once | P0 |
| 2 | `footprints.py` | `projects.csv`, Overture buildings, `data/footprints_manual.geojson` (overrides) | `data/footprints.geojson` (footprint + ring + height/levels if known) | once | P0 |
| 3 | `s1_chips.py` | footprints, config | `cache/s1/<id>_<asc|desc>.nc` (monthly VV/VH chips) | yes, cached | P0 |
| 4 | `s2_scenes.py` | footprints, key-stage dates | `cache/s2/<id>_<stage>.png` (nearest cloud-free true colour) | yes, cached | P1 |
| 5 | `features.py` | S1 chips | per building: footprint-mean series, per-pixel z-scores, monthly structure index (0..1 vs baseline) | no | P0 |
| 6 | `classify.py` | features + `projects.csv` | `Project` objects: key stages, state, plan vs observed, evidence, risk, confidence | no | P0 |
| 7 | `export.py` | `Project` objects + features | `web/public/data/*` per schema below | no | P0 |
| 8 | `run.py` | config | runs 1→7, skips cached steps; `--only classify` re-runs 5–7 in seconds | — | P0 |
| — | `coherence.py` | footprints | S1 coherence per building | yes | P2 (slide only) |

Config (`pipeline/config/<context>.yaml`), e.g. `ukraine.yaml`:

```yaml
context: ukraine
event_date: 2022-02-24
baseline_months: 12
date_range: [2021-01-01, today]
chip_size_m: 100
city: Irpin
```

## Data schema
The contract between `pipeline/` and `web/`. The frontend can build against mock files with this exact shape.

`web/public/data/projects.geojson` — FeatureCollection, one Feature per project, geometry = building footprint (Polygon), properties:

```ts
type Stage = "before" | "destroyed" | "construction" | "rebuilt";

type Evidence = {
  check: "s1_asc" | "s1_desc" | "s2_site" | "s2_roof" | "field";
  result: "confirms" | "contradicts" | "inconclusive";
  detail?: string;
};

type Project = {
  id: string;                 // project id in the source register
  source: string;             // register name, e.g. "DREAM"
  registered: boolean;        // false: reference row, not in a funding register (projects.csv `registered`)
  name: string;               // e.g. "School No. 3, Irpin"
  country: string;
  city: string;
  category: "school" | "hospital" | "housing" | "admin" | "other";
  budgetEur: number;
  paidEur: number;
  paidDate?: string;          // ISO date of last payment, if known
  plannedStart: string;       // ISO date
  plannedEnd: string;         // ISO date
  declaredStatus: string;     // as declared in the source register
  heightM?: number;           // pre-event height from Overture/OSM, for 3D
  keyStages: Partial<Record<Stage, string>>; // ISO month "YYYY-MM" detected per building
  destroyedWindow: [string, string] | null;   // ISO dates between two S1 passes
  state: "none" | "construction" | "stabilised";
  observedProgress: 0 | 0.5 | 1;
  expectedProgress: number;   // 0..1, linear between plannedStart and plannedEnd, as of snapshot date
  daysNoActivity: number;
  riskScore: number;          // (paid/budget) * (1 - observed) * min(1, daysNoActivity/90)
  confidence: "high" | "low";
  confidenceReason?: string;  // e.g. "footprint < 20 px", "interior works"
  evidence: Evidence[];
  images?: Partial<Record<Stage, string>>;    // P1: /data/img/<id>_<stage>.png
  orbit?: "asc" | "desc";   // S1 orbit the verdict came from; absent when the orbits were averaged
  optical?: { rebuiltFrom: string; score: number } | null; // photo rebuild check (clarity.optical_rebuild); absent in older exports
};
```

`web/public/data/series/<id>.json` — for the curve, 3D height and portfolio views:

```ts
type Series = {
  id: string;
  baseline: { start: string; end: string };   // ISO months
  orbits: {
    asc?:  { month: string; vvDb: number; vhDb: number; scenes: number }[];
    desc?: { month: string; vvDb: number; vhDb: number; scenes: number }[];
  };
  monthlyIndex: { month: string; index: number }[]; // 0 = structure gone, 1 = as baseline
};
```

`web/public/data/grid/<id>.json` — for the spatial pixel heatmap:

```ts
type Grid = {
  id: string;
  orbit: "asc" | "desc";
  cellSizeM: 10;
  cells: { id: string; polygon: [number, number][] }[]; // lon/lat ring, ready for MapLibre
  months: string[];           // "YYYY-MM"
  z: number[][];              // [monthIndex][cellIndex], z-score vs baseline; <0 = signal lost, >0 = new structure
  inFootprint: boolean[];     // per cell: inside footprint (true) or in the ring (false)
};
```

`web/public/data/meta.json`:

```ts
type Meta = {
  snapshotDate: string;
  context: { name: string; eventDate: string; baselineMonths: number };
  city: string;
  validation: { finished: number; confirmed: number };
};
```

## Registry (read contract)

Readers (the Next app and the `/orbit` intro) never read `projects.geojson` or probe for optional files directly. They read the registry:

| File | Size | Read by | Content |
|---|---|---|---|
| `/data/registry/index.json` | small (one entry per project, no geometry) | lists, queue, maps, globe | `RegistryIndex` (read by `web/public/orbit/js/data.js`): `version`, `snapshotDate`, `count`, `projects[]` of `RegistryEntry` incl. `assets` and `registered` (false: a reference row, not in a funding register; readers show "not in a register" instead of plan, paid, risk) |
| `/data/registry/footprints.geojson` | one file, geometry only | 2D fill, 3D extrusion | FeatureCollection, properties `{id}` |
| `/data/registry/projects/<id>.json` | one per project | case file | `RegistryProject`: `entry` + full `Project` + `footprint` + `heightProfile` (monthly 0..1 height + stage for the 3D view, computed once in the pipeline) |
| `/data/series|grid|s2|radar/<id>…` | heavy, optional | case file, 3D | unchanged; fetched **only** when `entry.assets.<kind>` is true |
| `/data/cells/<id>.json` | optional, ~5–30 KB | 3D stage view | `CellHeights`: one column per 10 m Sentinel-1 cell on the footprint (same squares/ids as `Grid`; `parts` = the cell clipped to the footprint, holes kept; `share` inside, cells under 2 % left out), `h[month][cell]` 0..1, `stages[month]` (the building's). A column with its own clear loss (`own`: ≥ 3 months below z −2 on a smoothed signal, 3×3 spatial mean + trailing 4-month median) has its own curve and rises monotonically from construction; every other column follows `heightProfile` (same h, same stage). Missing without a 'destroyed' stage: the view keeps the block. `assets.cells` |

Rules:
- `assets` is computed from the files actually present after the whole pipeline ran (`python -m ambi.cli registry-index`, idempotent, run last).
- `version` changes on every export; readers cache by `id` + `version`.
- Source-agnostic: entries come from `pipeline/data/projects.csv` whatever the register (DREAM, public reporting, later manual entry). Adding projects later = a new source adapter writing `projects.csv` rows; the read contract does not change.
- Showcase rule: only projects where the satellite shows something are exported — a radar stage in or after the event month, or a Sentinel-2 photo change (`clarity.optical` ≥ `thresholds.showcase_min_optical`, `clarity.month` strictly after the event month; without a post-event radar stage `clarity` is measured at radar's biggest step on or after the event month). Each kept entry carries `showcaseReason` (what the satellite saw); every analysed project, kept or dropped, is listed in `pipeline/data/showcase.csv`.
- Photo rebuild check (`pipeline/ambi/clarity.py`): only after a radar `destroyed` stage on or after the event month. Wreck = median footprint colour (footprint minus box, B04/B03/B02) of the clean S2 frames in the 6 months after the destroyed month (fewer than 2: null). `optical.rebuiltFrom` = the first of `thresholds.optical_rebuild_frames` (6) consecutive frames, starting ≥ 6 months after the destroyed month, that all sit ≥ `thresholds.optical_rebuild_z` (7) × frame-to-frame noise from the wreck; `score` = 1 − exp(−lowest z / 4). It never changes `keyStages` or `state`. Readers derive the verdict in one place (`data.js` `fromEntry()`): state `none` + `optical` set = "SENSORS DISAGREE" (amber) on the globe dot, status pills and case file, plus a "PHOTOS: REBUILT <month>" marker beside the radar stages. `optical` is in `projects.geojson` and every `RegistryEntry` (optional: the example files predate it).
- English names: optional `nameEn` and `shortNameEn` in `projects.geojson` properties and every `RegistryEntry`, joined by project `id` from `pipeline/data/translations.csv` in `real.py` (no row or an empty cell: no field). `name` and `shortName` keep the register's original text. Readers show `nameEn ?? name` and `shortNameEn ?? shortName` (`data.js` `fromEntry()`), and the case file shows the original name once, small, under the subtitle.
- Example files: `docs/registry-example/` (real values from the 2026-11-28 export, 3 projects).

## Static files served (no server API)

| Method | Path | Response |
|---|---|---|
| GET | `/data/projects.geojson` | FeatureCollection of `Project` |
| GET | `/data/series/<id>.json` | `Series` |
| GET | `/data/grid/<id>.json` | `Grid` |
| GET | `/data/meta.json` | `Meta` |
| GET | `/data/img/<id>_<stage>.png` | Sentinel-2 image (P1) |
