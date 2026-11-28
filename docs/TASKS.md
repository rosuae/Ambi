# Tasks

Small vertical slices, ~30 min each. One task per session, then /clear.
Gates: P0 done by Saturday 20:00 (else cut P1), code freeze Sunday 09:00, video by 11:00, TAIKAI by 14:30.

## Validation
- [x] 1. Sentinel-1 feasibility test on one building: drop and recovery visible. → GO.
- [ ] 2. Inspect the demo data source (Ukraine's DREAM API): which fields exist (coords, address, paid, dates, status)? Write findings at the top of `pipeline/README.md`.
- [ ] 3. Build `pipeline/data/projects.csv` (normalised columns) with 10–15 projects from one city; pick the 3 demo projects (green / amber / red).

## Pipeline — P0 (owner: backend)
- [x] 4. Scaffold `pipeline/`: Python 3.12 venv, `requirements.txt`, `.env.example` (CDSE creds), `config/ukraine.yaml`, `cache/` git-ignored.
- [x] 5. `classify.py` + `features.py` on synthetic chips/series with unit tests (no network): baseline from config + automatic drop detection, z-scores, monthly index, key stages, state, risk, confidence, evidence.
- [x] 6. `sources/dream.py` / `sources/manual.py` → `data/projects.csv`.
- [ ] 7. `footprints.py`: Overture footprints + manual overrides → `data/footprints.geojson` with ring and height.
- [x] 8. `s1_chips.py`: openEO monthly VV/VH chips, ascending + descending, cached per building.
- [x] 9. `export.py` + `run.py`: write `web/public/data/` per `docs/ARCHITECTURE.md`; `--only classify` re-runs logic only.
- [ ] 10. Validation numbers into `meta.json` (projects marked finished vs. confirmed by satellite).

## Pipeline — P1
- [ ] 25. District scan (`pipeline/ambi/area.py`): per-pixel structure loss/recovery over one S1 area chip, clusters ~ buildings. Done: algorithm + tests + first real scan (NE Kharkiv); open: noise normalisation (seasonal profile, PWTT-style t-test, single relative orbit) — too many false clusters today.
- [x] 11. `s2_scenes.py`: nearest cloud-free Sentinel-2 true colour per key stage for the 3 demo projects → PNG.
- [ ] 12. Radar colour composite (R = before, G = destroyed, B = now) PNG for the 3 demo projects.

## Web app — P0 (owner: frontend; start now on mock data)
- [x] 13. Scaffold `web/`: Next.js App Router + Tailwind + Lucide + MapLibre; typed loaders; mock files in `public/data/` matching the schema.
- [x] 14. Map `/`: footprints coloured by state, legend, click → project page.
- [x] 15. Queue `/queue`: table sorted by risk score (paid %, state, days without activity).
- [x] 16. Project page: spatial pixel heatmap (grid cells coloured by z-score) over the footprint.
- [x] 17. Project page: stage slider (before / destroyed / construction / rebuilt) driving the heatmap + Sentinel-1 curve with plan vs. observed band.

## Web app — P1 (only if P0 done by Saturday 20:00)
- [ ] 18. 3D map: `fill-extrusion` height = `monthlyIndex` × `heightM`, month slider.
- [ ] 19. Project page: Sentinel-2 image per stage + radar colour composite toggle. (Partial: Sentinel-2 timeline done — frame per month beside the heatmap, same slider; composite toggle done in the UI, shown only when `data/radar/<id>_composite.json` exists; waiting for the composite PNG/JSON from task 12.)
- [x] 20. Evidence panel ("3/4 checks confirm") + confidence badge.
- [x] 21. PDF export of the project page.
- [ ] 22. `/inspect/[id]`: photo + geolocation + Galileo badge (simulated if unavailable).

## P2 — slide only
Portfolio heatmap (buildings × months), S1 coherence, OSNMA, funding-gap map, connectors for other registers.

## Ship (Sunday)
- [ ] 23. Offline check: production build with network off; whole Golden Path works.
- [ ] 24. Record the demo video by 11:00; submit on TAIKAI by 14:30.
