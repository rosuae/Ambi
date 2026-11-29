# Project Context & Rules
Ambi: satellite check of whether publicly funded reconstruction projects (after war or disasters) are actually being rebuilt. CASSINI Hackathon, Challenge #2. The hackathon demo uses Ukraine as the first case, with the DREAM registry as just one data source — keep the code and copy registry-agnostic.
Read `docs/PRD.md` and `docs/ARCHITECTURE.md` before proposing any major changes.
Work on one task from `docs/TASKS.md` at a time and tick it off when done.
Full PRD (team doc): https://claude.ai/artifact/WtntunVL6TBD4dtqbXPNhM

## Tech Stack
- Frontend: Next.js only serves the static `/orbit` page (`web/public/orbit`: vanilla JS + Three.js, MapLibre GL for the city map); no Tailwind, Lucide or Recharts.
- Data: static files precomputed offline, served from `web/public/data/` (GeoJSON + JSON + PNG). No database, no backend server in the MVP.
- Pipeline: Python 3.12 in `pipeline/` — openEO on Copernicus Data Space Ecosystem, geopandas, rasterio. Runs offline, writes into `web/public/data/`.
- AI/APIs: none required at demo time. Copernicus Data Space (openEO / Sentinel Hub) only in the pipeline.

## Hackathon Guardrails
1. **Speed over perfection:** a working end-to-end demo flow beats edge-case handling.
2. **No unrequested features:** respect the Non-Goals in `docs/PRD.md`. No auth unless asked.
3. **Demo runs offline:** the web app must never call an external API at runtime; everything reads from `public/data/`.
4. **Small components:** keep UI components small and self-contained.
5. **Verify:** after changing code, run the build/linter (`npm run build` in `web/`) and fix type errors before the next task.
6. **Secrets:** API keys (CDSE credentials) live only in `.env`, never in frontend code or git.
7. **Tone:** UI never says "fraud"; red means "stalled — needs an inspector", not "guilty".
