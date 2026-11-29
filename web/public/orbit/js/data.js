// Reads the registry (docs/ARCHITECTURE.md "Registry (read contract)").
// Boot reads only index.json; a case file adds projects/<id>.json + the assets `entry.assets` lists.

const STATE = {
  stabilised:   { label: 'REBUILT',            color: '#7DFFB2', cls: 'ok'   },
  construction: { label: 'UNDER CONSTRUCTION', color: '#FFC46B', cls: 'warn' },
  none:         { label: 'NO ACTIVITY',        color: '#FF5C7A', cls: 'bad'  },
  disagree:     { label: 'SENSORS DISAGREE',   color: '#FFC46B', cls: 'warn' }
};
export const STAGE_COLOR = { before: '#8FA3C4', destroyed: '#FF5C7A', construction: '#FFC46B', rebuilt: '#7DFFB2', photo: '#FFC46B' }; // photo: the photo-rebuild frame, not a radar stage
// phone layout condition, same string as the phone @media in css/style.css
export const PHONE_MQ = '(max-width:860px),(max-height:500px) and (orientation:landscape) and (pointer:coarse)';
const BASE = '/data/registry';
let version = '';
const cases = new Map();

export const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const pct = v => (v == null ? null : Math.round(v * 100));
export const getJSON = url => fetch(url).then(r => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); });

// Display rules, one place for the globe panel, queue and case file.
// A value that does not apply is null and its field is hidden, never shown as '—' or 0.
// - registered: from the pipeline (projects.csv `registered`). Reference rows (e.g. public reporting) say NOT IN A REGISTER instead of
//   plan, paid, risk and days (risk is 0 by construction without payments).
// - risk is red only when an inspector visit is due (same rule as the Next case page), else neutral.
// - days without activity only while the satellite sees no activity (state none).
// - lostPct: share of the footprint lost in the destruction, only when measured and > 0.
// - photoRebuilt: month the photos show a new structure (pipeline `optical`), a marker next to the radar stages, never one of them.
// - photoFrom: photoRebuilt only when the sensors disagree; from that month the case file shows the photo view of the site
//   (3D columns back up in amber, no "footprint lost", the big number labelled RADAR SEES).
// - verdict: 'disagree' when radar sees no rebuilding (state none) but the photos do (optical), else the radar state.
//   Status pills, globe dots and the case-file recommendation all follow it; radar stages and risk stay radar's.
export const needsVisit = p => p.state === 'none' && p.riskScore > 0.5;
// true when month m is at/after the photo-rebuild month of a project whose sensors disagree
export const photoView = (p, m) => !!(p?.photoFrom && m >= p.photoFrom);
function fromEntry(e) {
  const registered = !!e.registered;
  const lost = pct(e.extentShare);
  const verdict = e.state === 'none' && e.optical ? 'disagree' : e.state;
  return {
    ...e,
    // English display text when the pipeline exported it (translations.csv); the original stays in nameOriginal
    shortName: e.shortNameEn ?? e.shortName,
    name: e.nameEn ?? e.name,
    nameOriginal: e.nameEn ? e.name : null,
    verdict,
    stateInfo: STATE[verdict] || { label: String(e.state).toUpperCase(), color: '#8FA3C4', cls: 'info' },
    registered,
    risk: registered ? Number(e.riskScore || 0).toFixed(2) : null,
    riskCls: needsVisit(e) ? 'bad' : 'info',
    paidPct: pct(e.paidShare),
    planPct: pct(e.expectedProgress),
    observedPct: pct(e.observedProgress),
    daysNoActivity: registered && e.state === 'none' ? e.daysNoActivity ?? null : null,
    lostPct: lost > 0 ? lost : null,
    photoRebuilt: e.optical?.rebuiltFrom ?? null,
    photoFrom: verdict === 'disagree' ? e.optical.rebuiltFrom : null,
    signal: e.confidence ? e.confidence.toUpperCase() : null
  };
}

export async function loadIndex() {
  const index = await getJSON(`${BASE}/index.json`);
  const registry = index.projects.map(fromEntry); // registry order, for prev / next in the case file
  const projects = [...registry].sort((a, b) => b.riskScore - a.riskScore);
  const byCity = new Map();
  for (const p of projects) {
    if (!byCity.has(p.city)) byCity.set(p.city, []);
    byCity.get(p.city).push(p);
  }
  const cities = [...byCity].map(([name, list]) => ({
    name,
    projects: list,
    lat: list.reduce((s, p) => s + p.lat, 0) / list.length,
    lon: list.reduce((s, p) => s + p.lon, 0) / list.length
  }));
  version = index.version;
  return { projects, registry, cities, snapshotDate: index.snapshotDate };
}

// Readers cache by id + version (ARCHITECTURE "Registry"); a failed load is not cached.
export function loadCase(p) {
  const key = `${p.id}@${version}`;
  if (!cases.has(key)) cases.set(key, fetchCase(p).catch(err => { cases.delete(key); throw err; }));
  return cases.get(key);
}

// Never throws for a missing optional asset: series comes back null, frames [].
async function fetchCase(p) {
  const opt = (flag, url) => (flag ? getJSON(url).catch(err => { console.warn(err); return null; }) : null);
  const [detail, series, s2, cells] = await Promise.all([
    opt(true, `${BASE}/projects/${p.id}.json`),
    opt(p.assets?.series, `/data/series/${p.id}.json`),
    opt(p.assets?.s2, `/data/s2/${p.id}.json`),
    opt(p.assets?.cells, `/data/cells/${p.id}.json`)
  ]);
  const d = detail?.project || {};
  return {
    ...p,
    category: d.category,
    series,
    footprint: detail?.footprint || null,
    heightProfile: detail?.heightProfile || null,
    cells: cells?.cells?.length ? cells : null,
    boxM: s2?.boxM || 320,
    frames: s2?.frames || []
  };
}

export function fmtMoney(v, currency) {
  if (!v) return '—';
  return `${(v / 1e6).toFixed(1)}M ${currency || ''}`.trim();
}

// All registry footprints, once (neighbour ghosts in the 3D view).
let footprints = null;
export const loadFootprints = () => (footprints ||= getJSON(`${BASE}/footprints.geojson`).catch(err => { footprints = null; throw err; }));
