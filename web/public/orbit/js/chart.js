const monthIndex = m => {
  const [y, mo] = m.split('-').map(Number);
  return y * 12 + (mo - 1);
};

function segments(pts) {
  if (!pts.length) return [];
  const out = [];
  let cur = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (monthIndex(pts[i].month) - monthIndex(pts[i - 1].month) > 1) {
      out.push(cur);
      cur = [pts[i]];
    } else {
      cur.push(pts[i]);
    }
  }
  out.push(cur);
  return out.filter(s => s.length > 1);
}

export function buildChart(series, W = 1000, H = 220) {
  const asc = series.orbits.asc || [];
  const desc = series.orbits.desc || [];
  const all = [...asc, ...desc];
  if (!all.length) return '';

  const months = [...new Set(all.map(p => p.month))].sort();
  const x0 = monthIndex(months[0]);
  const x1 = monthIndex(months[months.length - 1]);
  const vals = all.map(p => p.contrastDb);
  const ymin = Math.min(...vals) - 0.4;
  const ymax = Math.max(...vals) + 0.4;

  const L = 42, R = 10, T = 20, B = 26;
  const PW = W - L - R;
  const PH = H - T - B;
  const sx = m => L + ((monthIndex(m) - x0) / (x1 - x0)) * PW;
  const sy = v => T + ((ymax - v) / (ymax - ymin)) * PH;

  const path = pts => segments(pts)
    .map(seg => 'M ' + seg.map(p => `${sx(p.month).toFixed(1)} ${sy(p.contrastDb).toFixed(1)}`).join(' L '))
    .join(' ');

  const grid = [];
  for (let v = Math.ceil(ymin); v <= Math.floor(ymax); v++) {
    grid.push(`<line x1="${L}" y1="${sy(v).toFixed(1)}" x2="${L + PW}" y2="${sy(v).toFixed(1)}" stroke="#588CE6" stroke-opacity=".15"/>`);
    grid.push(`<text x="${L - 8}" y="${(sy(v) + 3.5).toFixed(1)}" fill="#55698C" font-size="9" text-anchor="end" font-family="IBM Plex Mono, monospace">${v}</text>`);
  }

  const ticks = [];
  for (let y = 2020; y <= 2026; y += 2) {
    const m = `${y}-01`;
    if (monthIndex(m) < x0 || monthIndex(m) > x1) continue;
    ticks.push(`<line x1="${sx(m).toFixed(1)}" y1="${T}" x2="${sx(m).toFixed(1)}" y2="${T + PH}" stroke="#588CE6" stroke-opacity=".12"/>`);
    ticks.push(`<text x="${sx(m).toFixed(1)}" y="${H - 8}" fill="#55698C" font-size="9" text-anchor="middle" font-family="IBM Plex Mono, monospace">${y}</text>`);
  }

  const bx0 = sx(series.baseline.start);
  const bx1 = sx(series.baseline.end);
  const event = sx('2022-02');
  const end = sx(months[months.length - 1]);
  const notRecoveryX = (event + end) / 2;

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Monthly radar contrast, flat after the 2022 invasion">
  <rect x="${event.toFixed(1)}" y="${T}" width="${(end - event).toFixed(1)}" height="${PH}" fill="#FF5C7A" opacity=".035"/>
  <rect x="${bx0.toFixed(1)}" y="${T}" width="${(bx1 - bx0).toFixed(1)}" height="${PH}" fill="#2F8BFF" opacity=".07"/>
  <text x="${((bx0 + bx1) / 2).toFixed(1)}" y="${T + 13}" fill="#7C90B0" font-size="8" text-anchor="middle" letter-spacing="1.2" font-family="IBM Plex Mono, monospace">PRE-WAR BASELINE</text>
  <text x="${notRecoveryX.toFixed(1)}" y="${T + 13}" fill="#FF8A9B" font-size="8" text-anchor="middle" letter-spacing="1.2" font-family="IBM Plex Mono, monospace">NO RECOVERY SIGNAL</text>
  ${ticks.join('')}
  ${grid.join('')}
  <line x1="${event.toFixed(1)}" y1="${T}" x2="${event.toFixed(1)}" y2="${T + PH}" stroke="#FF5C7A" stroke-width="1" stroke-dasharray="4 4" opacity=".8"/>
  <text x="${(event + 7).toFixed(1)}" y="${T + PH - 7}" fill="#FF5C7A" font-size="8" letter-spacing=".8" font-family="IBM Plex Mono, monospace">INVASION / FEB 2022</text>
  <path d="${path(desc)}" fill="none" stroke="#2F8BFF" stroke-width="1.3" stroke-dasharray="5 4" opacity=".55" stroke-linejoin="round"/>
  <path class="chart-path" pathLength="1" d="${path(asc)}" fill="none" stroke="#7DBBFF" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" style="filter:drop-shadow(0 0 4px rgba(76,155,255,.55))"/>
  <g font-family="IBM Plex Mono, monospace" font-size="8" fill="#8FA3C4">
    <line x1="${L + PW - 190}" y1="${T + 7}" x2="${L + PW - 174}" y2="${T + 7}" stroke="#7DBBFF" stroke-width="2"/><text x="${L + PW - 168}" y="${T + 10}">ASCENDING</text>
    <line x1="${L + PW - 92}" y1="${T + 7}" x2="${L + PW - 76}" y2="${T + 7}" stroke="#2F8BFF" stroke-width="1.3" stroke-dasharray="4 3"/><text x="${L + PW - 70}" y="${T + 10}">DESCENDING</text>
  </g>
  </svg>`;
}

export function buildSparkline(series, W = 320, H = 54) {
  const asc = series.orbits.asc || [];
  if (asc.length < 2) return '';
  const vals = asc.map(p => p.contrastDb);
  const min = Math.min(...vals), max = Math.max(...vals);
  const sx = i => 4 + (i / (asc.length - 1)) * (W - 8);
  const sy = v => 6 + ((max - v) / (max - min || 1)) * (H - 12);
  const d = asc.map((p, i) => `${i ? 'L' : 'M'} ${sx(i).toFixed(1)} ${sy(p.contrastDb).toFixed(1)}`).join(' ');
  const baseY = sy(series.referenceDb ?? vals[vals.length - 1]);
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none" aria-hidden="true">
    <line x1="0" y1="${baseY.toFixed(1)}" x2="${W}" y2="${baseY.toFixed(1)}" stroke="#588CE6" stroke-opacity=".25" stroke-dasharray="3 4"/>
    <path d="${d}" fill="none" stroke="#5B9BFF" stroke-width="1.4" stroke-linejoin="round" style="filter:drop-shadow(0 0 3px rgba(47,139,255,.45))"/>
  </svg>`;
}
