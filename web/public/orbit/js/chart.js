import { STAGE_COLOR } from './data.js';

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

// s scales text and label offsets (phones draw a narrow viewBox with bigger type)
export function buildChart(series, W = 1000, H = 220, stages = {}, s = 1) {
  const ok = pts => (pts || []).filter(p => p.contrastDb != null);
  const asc = ok(series?.orbits?.asc);
  const desc = ok(series?.orbits?.desc);
  const all = [...asc, ...desc];
  if (!all.length) return '';

  const months = [...new Set(all.map(p => p.month))].sort();
  const x0 = monthIndex(months[0]);
  const x1 = monthIndex(months[months.length - 1]);
  const vals = all.map(p => p.contrastDb);
  const ymin = Math.min(...vals) - 0.4;
  const ymax = Math.max(...vals) + 0.4;

  const L = 42 * s, R = 10, T = 20 * s, B = 26 * s;
  const PW = W - L - R;
  const PH = H - T - B;
  const sx = m => L + ((monthIndex(m) - x0) / (x1 - x0 || 1)) * PW; // single-month series: avoid /0
  const sy = v => T + ((ymax - v) / (ymax - ymin)) * PH;

  const path = pts => segments(pts)
    .map(seg => 'M ' + seg.map(p => `${sx(p.month).toFixed(1)} ${sy(p.contrastDb).toFixed(1)}`).join(' L '))
    .join(' ');

  const grid = [];
  for (let v = Math.ceil(ymin); v <= Math.floor(ymax); v++) {
    grid.push(`<line x1="${L}" y1="${sy(v).toFixed(1)}" x2="${L + PW}" y2="${sy(v).toFixed(1)}" stroke="#588CE6" stroke-opacity=".15"/>`);
    grid.push(`<text x="${L - 8}" y="${(sy(v) + 3.5 * s).toFixed(1)}" fill="#55698C" font-size="${9 * s}" text-anchor="end" font-family="IBM Plex Mono, monospace">${v}</text>`);
  }

  const ticks = [];
  for (let y = 2020; y <= 2026; y += 2) {
    const m = `${y}-01`;
    if (monthIndex(m) < x0 || monthIndex(m) > x1) continue;
    ticks.push(`<line x1="${sx(m).toFixed(1)}" y1="${T}" x2="${sx(m).toFixed(1)}" y2="${T + PH}" stroke="#588CE6" stroke-opacity=".12"/>`);
    ticks.push(`<text x="${sx(m).toFixed(1)}" y="${H - 8 * s}" fill="#55698C" font-size="${9 * s}" text-anchor="middle" font-family="IBM Plex Mono, monospace">${y}</text>`);
  }

  const base = series.baseline;
  const end = sx(months[months.length - 1]);
  // a stage label that would run past the right edge goes on the left of its line (mono ~0.65em per char)
  const flip = (k, m) => sx(m) + 7 + (k.length + 10) * 8 * s * 0.65 > W;
  const marks = Object.entries(stages)
    .filter(([k, m]) => k !== 'before' && monthIndex(m) >= x0 && monthIndex(m) <= x1)
    .map(([k, m], i) => `<line x1="${sx(m).toFixed(1)}" y1="${T}" x2="${sx(m).toFixed(1)}" y2="${T + PH}" stroke="${STAGE_COLOR[k]}" stroke-dasharray="4 4" opacity=".8"/>
  <text ${flip(k, m) ? `x="${(sx(m) - 7).toFixed(1)}" text-anchor="end"` : `x="${(sx(m) + 7).toFixed(1)}"`} y="${T + PH - (7 + i * 11) * s}" fill="${STAGE_COLOR[k]}" font-size="${8 * s}" letter-spacing=".8" font-family="IBM Plex Mono, monospace">${k.toUpperCase()} / ${m}</text>`);
  const lost = stages.destroyed ? sx(stages.destroyed) : null;

  // data-* = the x scale, read back by setChartCursor / chartMonthAt
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Monthly radar contrast with the key stages marked; click or drag to pick a month"
    data-w="${W}" data-l="${L}" data-pw="${PW}" data-x0="${x0}" data-x1="${x1}">
  ${lost != null ? `<rect x="${lost.toFixed(1)}" y="${T}" width="${Math.max(0, end - lost).toFixed(1)}" height="${PH}" fill="#FF5C7A" opacity=".035"/>` : ''}
  ${base?.start && base?.end ? `<rect x="${sx(base.start).toFixed(1)}" y="${T}" width="${(sx(base.end) - sx(base.start)).toFixed(1)}" height="${PH}" fill="#2F8BFF" opacity=".07"/>
  <text x="${((sx(base.start) + sx(base.end)) / 2).toFixed(1)}" y="${T + (s > 1 ? 26 : 13) * s}" fill="#7C90B0" font-size="${8 * s}" text-anchor="middle" letter-spacing="1.2" font-family="IBM Plex Mono, monospace">BASELINE</text>` : ''}
  ${ticks.join('')}
  ${grid.join('')}
  ${marks.join('')}
  <path d="${path(desc)}" fill="none" stroke="#2F8BFF" stroke-width="1.3" stroke-dasharray="5 4" opacity=".55" stroke-linejoin="round"/>
  <path class="chart-path" pathLength="1" d="${path(asc)}" fill="none" stroke="#7DBBFF" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" style="filter:drop-shadow(0 0 4px rgba(76,155,255,.55))"/>
  <g font-family="IBM Plex Mono, monospace" font-size="${8 * s}" fill="#8FA3C4">
    <line x1="${L + PW - 190 * s}" y1="${T + 7 * s}" x2="${L + PW - 174 * s}" y2="${T + 7 * s}" stroke="#7DBBFF" stroke-width="2"/><text x="${L + PW - 168 * s}" y="${T + 10 * s}">ASCENDING</text>
    <line x1="${L + PW - 92 * s}" y1="${T + 7 * s}" x2="${L + PW - 76 * s}" y2="${T + 7 * s}" stroke="#2F8BFF" stroke-width="1.3" stroke-dasharray="4 3"/><text x="${L + PW - 70 * s}" y="${T + 10 * s}">DESCENDING</text>
  </g>
  <g class="chart-cursor" visibility="hidden"><line y1="${T - 4}" y2="${T + PH}" stroke="#E6EEFF" stroke-width="1.5"/>
    <rect y="${T + PH + 2}" width="52" height="13" rx="2" fill="#E6EEFF"/>
    <text y="${T + PH + 11.5}" fill="#02060F" font-size="9" text-anchor="middle" font-family="IBM Plex Mono, monospace"></text></g>
  </svg>`;
}

const scale = svg => ['w', 'l', 'pw', 'x0', 'x1'].map(k => Number(svg.dataset[k]));

// Moves the month cursor (the case file's current month) to `month`; hidden outside the series.
export function setChartCursor(svg, month) {
  const g = svg?.querySelector('.chart-cursor');
  if (!g) return;
  const [, L, PW, x0, x1] = scale(svg);
  const mi = month ? monthIndex(month) : NaN;
  if (!(mi >= x0 && mi <= x1)) { g.setAttribute('visibility', 'hidden'); return; }
  const x = (L + ((mi - x0) / (x1 - x0 || 1)) * PW).toFixed(1);
  g.querySelectorAll('line').forEach(l => { l.setAttribute('x1', x); l.setAttribute('x2', x); });
  g.querySelector('rect').setAttribute('x', Math.min(L + PW - 52, Math.max(L, x - 26)));
  const t = g.querySelector('text');
  t.setAttribute('x', Math.min(L + PW - 26, Math.max(L + 26, x)));
  t.textContent = month;
  g.setAttribute('visibility', 'visible');
}

// The series month under a client x (clamped to the series), or null without a chart.
export function chartMonthAt(svg, clientX) {
  if (!svg?.dataset.w) return null;
  const [W, L, PW, x0, x1] = scale(svg);
  const r = svg.getBoundingClientRect();
  const vx = ((clientX - r.left) / r.width) * W;
  const mi = Math.round(x0 + Math.min(1, Math.max(0, (vx - L) / PW)) * (x1 - x0));
  return `${Math.floor(mi / 12)}-${String((mi % 12) + 1).padStart(2, '0')}`;
}

// Key-stage strip for the telemetry panel: built from index keyStages, no fetch.
export function buildStages(stages = {}, lastMonth, W = 320, H = 54) {
  const list = Object.entries(stages).filter(([, m]) => m).sort((a, b) => a[1].localeCompare(b[1]));
  if (!list.length || !lastMonth) return '';
  const x0 = monthIndex('2020-01'), x1 = monthIndex(lastMonth);
  const sx = m => 4 + ((monthIndex(m) - x0) / (x1 - x0 || 1)) * (W - 8);
  const y = 30;
  const segs = list.map(([k, m], i) => {
    const to = i + 1 < list.length ? sx(list[i + 1][1]) : W - 4;
    return `<line x1="${sx(m).toFixed(1)}" y1="${y}" x2="${to.toFixed(1)}" y2="${y}" stroke="${STAGE_COLOR[k]}" stroke-width="2" stroke-linecap="round"/>
    <line x1="${sx(m).toFixed(1)}" y1="${y - 6}" x2="${sx(m).toFixed(1)}" y2="${y + 6}" stroke="${STAGE_COLOR[k]}" stroke-width="1.4"/>
    <text x="${sx(m).toFixed(1)}" y="${i % 2 ? y + 18 : y - 11}" fill="#8FA3C4" font-size="7" letter-spacing=".8" text-anchor="${i === 0 ? 'start' : 'middle'}" font-family="IBM Plex Mono, monospace">${k.toUpperCase()} ${m}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-label="Key stages">
    <line x1="4" y1="${y}" x2="${W - 4}" y2="${y}" stroke="#588CE6" stroke-opacity=".25" stroke-dasharray="3 4"/>
    ${segs.join('')}
  </svg>`;
}
