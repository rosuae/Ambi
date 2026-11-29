// Globe city markers: owns the marker DOM, the per-frame layout and the hover label.
// - Dots closer than MIN px are pushed apart every frame (a thin line marks the true spot), so each has its own hit area.
// - Overview: one label per country ("UKRAINE · 10 PROJECTS"); a city name shows only on hover or focus.
// - Close camera: one-line city labels, selected city first, then nearest to the camera; a label that would
//   overlap a placed label or another dot is hidden.
const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const WORST = ['none', 'construction', 'stabilised']; // dot colour: the city's least advanced project
const CLOSE_RADIUS = 3.3;  // camera distance (globe radii) below which city labels show
const CHAR_W = 7.4;        // .city-label: 10px mono + .16em tracking
const LABEL_H = 18;

export function createMarkers(layer, cities, { onPick }) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const MIN = coarse ? 36 : 26; // dot spacing = hit area diameter

  const region = new Intl.DisplayNames(['en'], { type: 'region' });
  const countryName = code => { try { return region.of(code) || code; } catch { return code; } }; // 'UA' -> 'Ukraine'
  const countries = [...new Set(cities.map(c => c.projects[0].country))].map(name => {
    const n = cities.filter(c => c.projects[0].country === name).reduce((s, c) => s + c.projects.length, 0);
    return { name, text: `${countryName(name)} · ${n} ${n === 1 ? 'PROJECT' : 'PROJECTS'}`.toUpperCase() };
  });

  layer.style.setProperty('--hit', `${MIN}px`);
  layer.innerHTML = countries.map(c => `<span class="cluster-label">${esc(c.text)}</span>`).join('') + cities.map(c => {
    const worst = WORST.find(s => c.projects.some(p => p.state === s));
    const color = c.projects.find(p => p.state === worst)?.stateInfo.color || '#DFEAFF';
    const n = c.projects.length;
    const text = (n > 1 ? `${c.name} · ${n}` : c.name).toUpperCase();
    return `<button class="city-marker" type="button" data-city="${esc(c.name)}" style="--c:${color}"
      aria-label="${esc(c.name)}, ${n} ${n === 1 ? 'project' : 'projects'}">
      <span class="leader"></span><span class="ring"></span><span class="dot"></span><span class="city-label">${esc(text)}</span>
    </button>`;
  }).join('');

  const clusterEls = [...layer.querySelectorAll('.cluster-label')];
  const els = [...layer.querySelectorAll('.city-marker')];
  const widths = els.map(el => el.querySelector('.city-label').textContent.length * CHAR_W + 14);

  layer.addEventListener('click', e => {
    const m = e.target.closest('.city-marker');
    if (m) onPick(cities.find(c => c.name === m.dataset.city));
  });

  let selectedName = '';
  function setSelected(name) {
    selectedName = name;
    els.forEach((el, i) => el.classList.toggle('is-selected', cities[i].name === name));
  }

  // points: [{ visible, x, y, depth }] in canvas px, same order as cities; radius: camera distance
  function update(points, radius) {
    const close = radius < CLOSE_RADIUS;
    layer.classList.toggle('is-close', close);

    // push overlapping dots apart (deterministic, so nothing jitters between frames)
    const q = points.map(p => ({ x: p.x, y: p.y }));
    const live = points.map((p, i) => (p.visible ? i : -1)).filter(i => i >= 0);
    for (let iter = 0; iter < 24; iter++) {
      let moved = false;
      for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++) {
        const A = q[live[a]], B = q[live[b]];
        let dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
        if (d >= MIN) continue;
        if (d < 0.01) { const t = live[b] * 2.4; dx = Math.cos(t); dy = Math.sin(t); d = 1; } // same spot: split by index
        const push = (MIN - d) / 2 + 0.01;
        A.x -= dx / d * push; A.y -= dy / d * push;
        B.x += dx / d * push; B.y += dy / d * push;
        moved = true;
      }
      if (!moved) break;
    }

    // close camera: place labels, selected first, then nearest first
    const placed = [];
    const hits = (r, list) => list.some(o => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y);
    const dotBoxes = live.map(i => ({ i, x: q[i].x - 6, y: q[i].y - 6, w: 12, h: 12 }));
    const side = new Array(cities.length).fill('');
    if (close) {
      const order = [...live].sort((a, b) => (cities[b].name === selectedName) - (cities[a].name === selectedName) || points[a].depth - points[b].depth);
      for (const i of order) {
        const { x, y } = q[i], w = widths[i];
        const tries = [['r', x + 12, y - LABEL_H / 2], ['l', x - 12 - w, y - LABEL_H / 2], ['b', x - w / 2, y + 10], ['t', x - w / 2, y - 10 - LABEL_H]];
        for (const [s, rx, ry] of tries) {
          const r = { x: rx, y: ry, w, h: LABEL_H };
          if (hits(r, placed) || hits(r, dotBoxes.filter(o => o.i !== i))) continue;
          placed.push(r); side[i] = s; break;
        }
      }
    }

    els.forEach((el, i) => {
      const p = points[i];
      el.style.transform = `translate3d(${q[i].x}px, ${q[i].y}px, 0)`;
      el.classList.toggle('is-hidden', !p.visible);
      if (el.dataset.side !== side[i]) el.dataset.side = side[i];
      // thin line back to the true spot when the dot was pushed away
      const lx = p.x - q[i].x, ly = p.y - q[i].y, len = Math.hypot(lx, ly);
      el.style.setProperty('--len', `${len > 3 ? len : 0}px`);
      el.style.setProperty('--ang', `${Math.atan2(ly, lx)}rad`);
    });

    // overview: one label per country, centred above its visible dots
    countries.forEach((c, k) => {
      const idx = live.filter(i => cities[i].projects[0].country === c.name);
      const el = clusterEls[k];
      el.classList.toggle('is-hidden', close || !idx.length);
      if (!idx.length) return;
      const cx = idx.reduce((s, i) => s + q[i].x, 0) / idx.length;
      const top = Math.min(...idx.map(i => q[i].y));
      el.style.transform = `translate3d(${cx}px, ${top - MIN / 2 - 8}px, 0) translate(-50%, -100%)`;
    });
  }

  return { update, setSelected };
}
