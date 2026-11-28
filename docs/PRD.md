# PRD: Ambi

> Hackathon PRD. Full version: https://claude.ai/artifact/WtntunVL6TBD4dtqbXPNhM

## The Hook & Problem
After a war or a major disaster, reconstruction money is paid in milestone-based tranches, but confirming that a damaged school or hospital is actually being rebuilt needs inspectors on the ground — slow, costly, sometimes impossible. Ambi checks physical progress from space (Sentinel-1/2) for any public register of reconstruction projects, so money flows faster where work is real and help arrives early where projects stall. First case, for this hackathon: Ukraine — the largest and most urgent reconstruction effort today.

## Golden Path (90-second demo)
1. Open the city map: 10–15 real reconstruction projects from one Ukrainian city, coloured green (rebuilt), amber (construction), red (stalled). (P1: buildings in 3D, rising back as the month slider moves.)
2. Open the Inspector Queue: projects ranked by risk score; #1 is "paid, no activity for 4 months".
3. Click a green project: the 10 m pixel heatmap over the building; drag the stage slider before → destroyed → construction → rebuilt and watch the pixels turn red, then back. Sentinel-1 curve with plan vs. observed band underneath.
4. Click the red one: pixels stay red after the payment date → "Send inspector".
5. (P1) Evidence panel: ascending + descending orbits agree; Sentinel-2 image per stage.
6. (P1) Export the project PDF.

## P0 Features (must-have MVP)
- Map of projects coloured by state (nothing / construction / stabilised), from precomputed data.
- Inspector Queue sorted by risk score.
- Project page: spatial pixel heatmap (z-score per 10 m cell vs. baseline) + stage slider + Sentinel-1 curve with plan vs. observed.

P1 (only if P0 is done by Saturday 20:00): 3D map with month slider, Sentinel-2 image per stage + radar colour composite, evidence panel with both orbits, confidence badge, PDF export, mobile inspection page with Galileo badge.

P2 (slide only): portfolio heatmap (buildings × months), S1 coherence, OSNMA, funding-gap map.

## Non-Goals (out of scope)
- User auth / login screens
- Settings pages, password resets
- Admin dashboards
- Fraud verdicts or "fraud" labels — we flag risk, a human confirms
- Exact % completion or interior works
- Live satellite processing during the demo; more than one city
- Real OSNMA authentication on the phone (roadmap slide only)
- Funding-gap map, re-strike alerts, connectors for other registers / countries (P2, slide only)

## Mock vs. Real Data
| Part | Live or mock | Notes |
|---|---|---|
| Project register (name, budget, paid, dates, status) | Real, snapshot | Demo source: Ukraine's DREAM registry (API or manual CSV of 15–30 projects); coordinates TO VERIFY |
| Building footprints | Real, snapshot | OpenStreetMap |
| Sentinel-1 time series per building | Real, precomputed | openEO on CDSE, 2021–now, same orbit |
| Sentinel-2 before/after images | Real, precomputed | Clear days picked by hand |
| State + risk score | Real, computed offline | Thresholds are assumptions, calibrated on validation set |
| Inspection photo + Galileo badge | Mock / simulated | Browser geolocation; Galileo flag only if the device exposes it |
| Alerts | Mock | Shown in the UI, not sent |
