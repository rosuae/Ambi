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

// s > 1 = phone: own layout (legend row + stage-label lane above the plot, every-2-dB grid, yearly ticks)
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

  const ph = s > 1;
  const fs = 14, cw = fs * 0.6; // phone text size (viewBox units) and mono char width estimate
  const yStep = ph ? 2 : 1;
  const yTicks = [];
  for (let v = Math.ceil(ymin / yStep) * yStep; v <= Math.floor(ymax); v += yStep) yTicks.push(v);

  const L = ph ? Math.max(...yTicks.map(v => String(v).length)) * cw + 10 : 42 * s;
  const R = ph ? 6 : 10;
  const B = ph ? fs + 12 : 26 * s;
  const PW = W - L - R;
  const sx = m => L + ((monthIndex(m) - x0) / (x1 - x0 || 1)) * PW; // single-month series: avoid /0

  const stageList = Object.entries(stages)
    .filter(([k, m]) => k !== 'before' && m && monthIndex(m) >= x0 && monthIndex(m) <= x1);
  // phone: stage labels in their own lane above the plot, anchored at their line, greedy rows on collision
  const rows = [];
  const lane = ph ? [...stageList].sort((a, b) => a[1].localeCompare(b[1])).map(([k, m]) => {
    const x = sx(m), t = `${k.toUpperCase()} ${m.slice(2)}`, w = t.length * cw;
    const a = x + 4 + w <= W - 2 ? x + 4 : Math.max(2, x - 4 - w);
    let r = rows.findIndex(e => a >= e + 8);
    if (r < 0) r = rows.push(0) - 1;
    rows[r] = a + w;
    return { k, x, t, a, y: fs + 8 + (r + 1) * (fs + 6) - 4 };
  }) : [];
  const T = ph ? fs + 8 + rows.length * (fs + 6) + 6 : 20 * s;
  const PH = H - T - B;
  const sy = v => T + ((ymax - v) / (ymax - ymin)) * PH;

  const path = pts => segments(pts)
    .map(seg => 'M ' + seg.map(p => `${sx(p.month).toFixed(1)} ${sy(p.contrastDb).toFixed(1)}`).join(' L '))
    .join(' ');

  const grid = [];
  for (const v of yTicks) {
    grid.push(`<line x1="${L}" y1="${sy(v).toFixed(1)}" x2="${L + PW}" y2="${sy(v).toFixed(1)}" stroke="#588CE6" stroke-opacity=".15"/>`);
    grid.push(`<text x="${L - (ph ? 6 : 8)}" y="${(sy(v) + (ph ? fs * 0.35 : 3.5 * s)).toFixed(1)}" fill="#55698C" font-size="${ph ? fs : 9 * s}" text-anchor="end" font-family="IBM Plex Mono, monospace">${v}</text>`);
  }

  const ticks = [];
  for (let y = 2020; y <= 2026; y += ph ? 1 : 2) {
    const m = `${y}-01`;
    if (monthIndex(m) < x0 || monthIndex(m) > x1) continue;
    ticks.push(`<line x1="${sx(m).toFixed(1)}" y1="${T}" x2="${sx(m).toFixed(1)}" y2="${T + PH}" stroke="#588CE6" stroke-opacity=".12"/>`);
    ticks.push(`<text x="${sx(m).toFixed(1)}" y="${ph ? H - 7 : H - 8 * s}" fill="#55698C" font-size="${ph ? fs : 9 * s}" text-anchor="middle" font-family="IBM Plex Mono, monospace">${y}</text>`);
  }

  const base = series.baseline;
  const end = sx(months[months.length - 1]);
  // a stage label that would run past the right edge goes on the left of its line (mono ~0.65em per char)
  const flip = (k, m) => sx(m) + 7 + (k.length + 10) * 8 * s * 0.65 > W;
  const marks = ph
    ? lane.map(({ k, x, t, a, y }) => `<line x1="${x.toFixed(1)}" y1="${(y - fs + 3).toFixed(1)}" x2="${x.toFixed(1)}" y2="${T + PH}" stroke="${STAGE_COLOR[k]}" stroke-dasharray="4 4" opacity=".8"/>
  <text x="${a.toFixed(1)}" y="${y}" fill="${STAGE_COLOR[k]}" font-size="${fs}" font-family="IBM Plex Mono, monospace">${t}</text>`)
    : stageList.map(([k, m], i) => `<line x1="${sx(m).toFixed(1)}" y1="${T}" x2="${sx(m).toFixed(1)}" y2="${T + PH}" stroke="${STAGE_COLOR[k]}" stroke-dasharray="4 4" opacity=".8"/>
  <text ${flip(k, m) ? `x="${(sx(m) - 7).toFixed(1)}" text-anchor="end"` : `x="${(sx(m) + 7).toFixed(1)}"`} y="${T + PH - (7 + i * 11) * s}" fill="${STAGE_COLOR[k]}" font-size="${8 * s}" letter-spacing=".8" font-family="IBM Plex Mono, monospace">${k.toUpperCase()} / ${m}</text>`);
  const lost = stages.destroyed ? sx(stages.destroyed) : null;

  const hasBase = base?.start && base?.end;
  // phone: BASELINE sits in its band only if it fits there, otherwise in the legend row
  const baseIn = hasBase && (!ph || sx(base.end) - sx(base.start) >= 8 * cw + 8);
  const ly = fs / 2 + 3; // phone legend row centre
  const legend = ph
    ? (() => {
      const item = (x, mark, label) => [x + 20 + label.length * cw + 14, `${mark(x)}<text x="${x + 20}" y="${ly + fs * 0.35}">${label}</text>`];
      let x = L, out = '', h;
      [x, h] = item(x, x => `<line x1="${x}" y1="${ly}" x2="${x + 16}" y2="${ly}" stroke="#7DBBFF" stroke-width="2"/>`, 'ASCENDING'); out += h;
      [x, h] = item(x, x => `<line x1="${x}" y1="${ly}" x2="${x + 16}" y2="${ly}" stroke="#2F8BFF" stroke-width="1.3" stroke-dasharray="4 3"/>`, 'DESCENDING'); out += h;
      if (hasBase && !baseIn) out += item(x, x => `<rect x="${x + 2}" y="${ly - 6}" width="12" height="12" fill="#2F8BFF" opacity=".3"/>`, 'BASELINE')[1];
      return `<g font-family="IBM Plex Mono, monospace" font-size="${fs}" fill="#8FA3C4">${out}</g>`;
    })()
    : `<g font-family="IBM Plex Mono, monospace" font-size="${8 * s}" fill="#8FA3C4">
    <line x1="${L + PW - 190 * s}" y1="${T + 7 * s}" x2="${L + PW - 174 * s}" y2="${T + 7 * s}" stroke="#7DBBFF" stroke-width="2"/><text x="${L + PW - 168 * s}" y="${T + 10 * s}">ASCENDING</text>
    <line x1="${L + PW - 92 * s}" y1="${T + 7 * s}" x2="${L + PW - 76 * s}" y2="${T + 7 * s}" stroke="#2F8BFF" stroke-width="1.3" stroke-dasharray="4 3"/><text x="${L + PW - 70 * s}" y="${T + 10 * s}">DESCENDING</text>
  </g>`;
  const cur = ph ? { w: 7 * cw + 10, h: fs + 5, fs, dy: fs + 1 } : { w: 52, h: 13, fs: 9, dy: 9.5 };

  // data-* = the x scale, read back by setChartCursor / chartMonthAt
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Monthly radar contrast with the key stages marked; click or drag to pick a month"
    data-w="${W}" data-l="${L}" data-pw="${PW}" data-x0="${x0}" data-x1="${x1}">
  ${lost != null ? `<rect x="${lost.toFixed(1)}" y="${T}" width="${Math.max(0, end - lost).toFixed(1)}" height="${PH}" fill="#FF5C7A" opacity=".035"/>` : ''}
  ${hasBase ? `<rect x="${sx(base.start).toFixed(1)}" y="${T}" width="${(sx(base.end) - sx(base.start)).toFixed(1)}" height="${PH}" fill="#2F8BFF" opacity=".07"/>` : ''}
  ${baseIn ? `<text x="${((sx(base.start) + sx(base.end)) / 2).toFixed(1)}" y="${ph ? T + fs + 2 : T + 13 * s}" fill="#7C90B0" font-size="${ph ? fs : 8 * s}" text-anchor="middle" letter-spacing="${ph ? 0 : 1.2}" font-family="IBM Plex Mono, monospace">BASELINE</text>` : ''}
  ${ticks.join('')}
  ${grid.join('')}
  ${marks.join('')}
  <path d="${path(desc)}" fill="none" stroke="#2F8BFF" stroke-width="1.3" stroke-dasharray="5 4" opacity=".55" stroke-linejoin="round"/>
  <path class="chart-path" pathLength="1" d="${path(asc)}" fill="none" stroke="#7DBBFF" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" style="filter:drop-shadow(0 0 4px rgba(76,155,255,.55))"/>
  ${legend}
  <g class="chart-cursor" visibility="hidden"><line y1="${T - 4}" y2="${T + PH}" stroke="#E6EEFF" stroke-width="1.5"/>
    <rect y="${T + PH + 2}" width="${cur.w}" height="${cur.h}" rx="2" fill="#E6EEFF"/>
    <text y="${T + PH + 2 + cur.dy}" fill="#02060F" font-size="${cur.fs}" text-anchor="middle" font-family="IBM Plex Mono, monospace"></text></g>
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
  const rect = g.querySelector('rect'), w = Number(rect.getAttribute('width'));
  rect.setAttribute('x', Math.min(L + PW - w, Math.max(L, x - w / 2)));
  const t = g.querySelector('text');
  t.setAttribute('x', Math.min(L + PW - w / 2, Math.max(L + w / 2, x)));
  t.textContent = month;
  g.setAttribute('visibility', 'visible');
}

// The series month under a client x (clamped to the series), or null without a chart.
export function chartMonthAt(svg, clientX) {
  if (!svg?.dataset.w) return null;
  const [, L, PW, x0, x1] = scale(svg);
  // screen -> viewBox via the CTM, so a letterboxed svg (max-height in landscape) still maps right
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  const vx = pt.matrixTransform(svg.getScreenCTM().inverse()).x;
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
