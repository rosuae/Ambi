const STATE = {
  stabilised:   { label: 'REBUILT',            color: '#7DFFB2', cls: 'ok'   },
  construction: { label: 'UNDER CONSTRUCTION', color: '#FFC46B', cls: 'warn' },
  none:         { label: 'NO ACTIVITY',        color: '#FF5C7A', cls: 'bad'  }
};

const SHORT = {
  'dream-170524-41B97AB3': 'BUCHMY 36',
  'dream-080424-4E6DC47A': 'FLORA-13'
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function centroid(ring) {
  let lon = 0, lat = 0, n = 0;
  for (const [x, y] of ring.slice(0, -1)) { lon += x; lat += y; n++; }
  return n ? { lon: lon / n, lat: lat / n } : { lon: 0, lat: 0 };
}

function shortAddress(name) {
  const m = name.match(/вул\.[^,]+,\s*\d+/);
  return (m ? m[0] : name.slice(0, 54)).trim();
}

function asset(src) {
  return src;
}

export async function loadData() {
  const [geo, meta] = await Promise.all([
    fetch('/data/projects.geojson').then(r => r.json()),
    fetch('/data/meta.json').then(r => r.json())
  ]);

  const projects = await Promise.all(geo.features.map(async f => {
    const p = f.properties;
    const [s2, series] = await Promise.all([
      fetch(`/data/s2/${p.id}.json`).then(r => r.json()),
      fetch(`/data/series/${p.id}.json`).then(r => r.json())
    ]);
    const c = centroid(f.geometry.coordinates[0]);
    const frames = s2.frames.map(fr => ({ ...fr, src: asset(fr.src) }));
    const paidPct = p.budgetEur > 0 ? clamp((p.paidEur / p.budgetEur) * 100, 0, 100) : 0;
    return {
      ...p,
      id: p.id,
      lat: c.lat,
      lon: c.lon,
      shortName: SHORT[p.id] || p.name.slice(0, 22).toUpperCase(),
      address: shortAddress(p.name),
      stateInfo: STATE[p.state] || { label: String(p.state).toUpperCase(), color: '#8FA3C4', cls: 'info' },
      planPct: Math.round(p.expectedProgress * 100),
      observedPct: Math.round(p.observedProgress * 100),
      paidPct: Math.round(paidPct),
      risk: Number(p.riskScore || 0).toFixed(2),
      frames,
      series
    };
  }));

  projects.sort((a, b) => b.riskScore - a.riskScore);
  return { projects, meta };
}

export function fmtMoney(v, currency = 'UAH') {
  if (v == null) return '—';
  return `${(v / 1e6).toFixed(1)}M ${currency}`;
}

export function stateOf(p) {
  return p.stateInfo;
}

export const clampNum = clamp;
