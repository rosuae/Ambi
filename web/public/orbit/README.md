# Ambi orbital intro (`/orbit`)

Static, no-build 3D intro served by the Next app at `/orbit` (rewrite to `/orbit/index.html` in `web/next.config.ts`).
Vanilla ES modules, Three.js r160 and IBM Plex fonts vendored in `vendor/`, so it runs offline.

- Data: the registry read contract (`docs/ARCHITECTURE.md`). Boot reads only `/data/registry/index.json`
  (globe markers grouped per city, queue). Opening a case file reads `/data/registry/projects/<id>.json`
  plus `/data/series|s2/<id>.json` only when `entry.assets` says they exist.
- Links: "Full case file" → `/project/<id>`, "Queue inspection" → `/inspect/<id>`, "Enter app" → `/`.
- City map (`js/citymap.js`): picking a project or a city ends the globe dive in a MapLibre map (zoom 17, pitch 60) with Esri imagery
  and every registry footprint extruded to its last `heightProfile` point, coloured by stage. MapLibre is vendored by `npm install`
  (postinstall copies it to `vendor/`, worker to `/maplibre-gl-worker.mjs`) and loaded on first use. Offline, the tiles fail and the
  footprints stay on the dark background. `← ORBIT` / `01 ORBIT` return to the globe; the case file's `← CITY MAP` lands on the project.
- Deep links: `#orbit`, `#queue`, `#detail`, `#detail/<id>`. Keys: `1` `2` `3`, `Esc`.
- `prefers-reduced-motion` pauses the globe auto-orbit, satellite and CSS motion.
- Case file: `PHOTO | 3D` toggle on the Sentinel-2 panel (`js/building.js`): footprint extruded to `heightProfile.h × entry.heightM`
  (15 m when unknown, stated in the view), S2 frame of the month as ground; the same slider drives both. With `assets.cells` the building is one column per 10 m radar cell
  (`/data/cells/<id>.json`, clipped to the footprint), each at its own height and stage colour; legend counts columns per stage. `‹ PREV · n/N · NEXT ›` walks the registry order.
