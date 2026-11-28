# Ambi orbital frontend (3D prototype)

An isolated, animated 3D frontend for Ambi, inspired by the space-operations interface language: dotted globe, electric blue HUD, mission bars, iris transitions.

**Nothing in `web/` was modified.** This folder is self-contained; the data was copied read-only from `web/public/data/`.

## Run

```bash
cd frontend-3d
python3 -m http.server 4173
```

Open <http://127.0.0.1:4173/>.

There is no build step and no backend. Three.js and the fonts are vendored locally, so it runs offline once served.

## Screens

| View | What it does |
|---|---|
| **Orbit** | WebGL dotted globe, starfield, orbit rings and a moving satellite. Drag to rotate, scroll to zoom. The Kharkiv marker and the side panels are live HUD. |
| **Queue** | Projects sorted by risk, with days-without-activity, risk bars and a portfolio summary. Click a row to open its case file. |
| **File** | Project detail: real Sentinel-2 stage timeline (12 sampled frames), real Sentinel-1 chart, register-vs-satellite metrics, confidence note and an adaptive recommendation. |

Deep links: `/#orbit`, `/#queue`, `/#detail`.

Keyboard: `1` orbit, `2` queue, `3` file, `Esc` back to orbit. The bottom mission bar is clickable.

## Motion

- Boot sequence: link establishment, globe fade/scale-in, panels slide in.
- Iris transition from the clicked element when changing views.
- Camera fly-to the city when a project is selected; slow auto-orbit when idle.
- Marker pulse, orbit satellite, starfield.
- Staggered queue rows, staggered detail panels.
- Numbers count up; radar line draws itself; stage images crossfade.
- `prefers-reduced-motion` pauses the globe auto-orbit and CSS motion.

## Stack

- Vanilla ES modules, no framework, no bundler.
- **Three.js r160** vendored at `vendor/three.module.js`, loaded through an import map.
- **IBM Plex Sans / Mono** vendored in `vendor/fonts/` (Latin + Cyrillic subsets, so Ukrainian project names render properly offline).
- Real data copied to `data/` from `web/public/data/` (DREAM projects, Sentinel-1 series, Sentinel-2 frames).

## Files

```
index.html        three views + HUD shell
css/style.css     design tokens, layout, motion
css/fonts.css     vendored @font-face rules
js/main.js        data binding, views, transitions, interactions
js/globe.js       Three.js scene: dotted sphere, atmosphere, orbits, camera
js/chart.js       inline SVG radar chart + telemetry sparkline
js/data.js        loaders and formatting
vendor/           Three.js + fonts
data/             copied dataset
shots/            reference screenshots
```

## What is simulated

- The **QUEUE INSPECTION** action only shows a confirmation toast. There is no backend and no live satellite call.
- The case recommendation adapts to the project: red `SEND AN INSPECTOR` for the stalled site, amber `WATCH THE NEXT PASS` for the mixed radar, green `CONFIRMED REBUILT` if recovery is observed.
- The globe is a mission overview, not a map; both demo projects are in the same city, so one city marker opens the project queue.

## Notes

- Designed for a laptop/desktop WebGL browser; a basic responsive fallback exists below 860px.
- The three views are hash-addressable for screenshots and reviews.
- The existing Next.js app on `web/` (and the other session's work) is untouched.
