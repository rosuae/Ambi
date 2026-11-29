// Globe city markers: owns the marker DOM, the per-frame layout, picking and the hover label.
// - Every dot sits exactly at its city's projected spot; nothing is pushed around.
// - Pointer: the dots take no pointer events (drag and wheel reach the globe). A click or tap on the globe picks
//   the nearest visible city within HIT px; mouse hover shows that city's name. Tab / Enter use the dot buttons.
// - Labels: overview shows one label per country ("UKRAINE · 10 PROJECTS") plus the selected city's name; a close
//   camera shows every city name. Placement: selected city first, then nearest to the camera; each label tries
//   right, left, below, above and is hidden when no side fits in the layer without overlapping a label or dot.
import { esc } from './data.js';

const WORST = ['none', 'disagree', 'construction', 'stabilised']; // dot colour: the city's least advanced project
const CLOSE_RADIUS = 3.3;  // camera distance (globe radii) below which every city label shows
const HIT = { mouse: 22, pen: 22, touch: 32 };
const TAP_SLOP = 6;        // px of movement after which a press is a drag, not a pick
const GAP = 12;            // dot centre to label edge (matches .city-label offsets in style.css)
const DOT = 6;             // half size of a dot's collision box

export function createMarkers(layer, cities, { surface, onPick }) {
  const region = new Intl.DisplayNames(['en'], { type: 'region' });
  const countryName = code => { try { return region.of(code) || code; } catch { return code; } }; // 'UA' -> 'Ukraine'
  const countries = [...new Set(cities.map(c => c.projects[0].country))].map(name => {
    const n = cities.filter(c => c.projects[0].country === name).reduce((s, c) => s + c.projects.length, 0);
    return { name, text: `${countryName(name)} · ${n} ${n === 1 ? 'PROJECT' : 'PROJECTS'}`.toUpperCase() };
  });

  layer.innerHTML = countries.map(c => `<span class="cluster-label">${esc(c.text)}</span>`).join('') + cities.map(c => {
    const worst = WORST.find(s => c.projects.some(p => p.verdict === s));
    const color = c.projects.find(p => p.verdict === worst)?.stateInfo.color || '#DFEAFF';
    const n = c.projects.length;
    const text = (n > 1 ? `${c.name} · ${n}` : c.name).toUpperCase();
    return `<button class="city-marker" type="button" data-city="${esc(c.name)}" data-side="" style="--c:${color}"
      aria-label="${esc(c.name)}, ${n} ${n === 1 ? 'project' : 'projects'}">
      <span class="ring"></span><span class="dot"></span><span class="city-label">${esc(text)}</span>
    </button>`;
  }).join('');

  const clusterEls = [...layer.querySelectorAll('.cluster-label')];
  const els = [...layer.querySelectorAll('.city-marker')];
  const n = cities.length;

  // label boxes, measured from the DOM once per text (labels are display:none until placed)
  const sizeCache = new Map();
  const sizes = new Array(n).fill(null);
  function measure() {
    layer.classList.add('is-measuring');
    els.forEach((el, i) => {
      const lab = el.querySelector('.city-label');
      if (!sizeCache.has(lab.textContent) && lab.offsetWidth) sizeCache.set(lab.textContent, { w: lab.offsetWidth, h: lab.offsetHeight });
      sizes[i] = sizeCache.get(lab.textContent) || null;
    });
    layer.classList.remove('is-measuring');
  }

  let last = []; // latest projected points, in surface px

  // nearest visible city to a client point, within the hit radius of the pointer type
  const nearest = (cx, cy, type) => {
    const r = surface.getBoundingClientRect();
    const x = cx - r.left, y = cy - r.top;
    let best = -1, bd = HIT[type] ?? HIT.mouse;
    for (let i = 0; i < last.length; i++) {
      const p = last[i];
      if (!p.visible) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= bd) { bd = d; best = i; }
    }
    return best;
  };

  // keyboard: the dot buttons (Enter / Space fire click)
  layer.addEventListener('click', e => {
    const m = e.target.closest('.city-marker');
    if (m) onPick(cities.find(c => c.name === m.dataset.city));
  });
  // pointer: one handler on the globe surface; a drag never picks
  let down = null;
  surface.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, type: e.pointerType }; });
  surface.addEventListener('click', e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > TAP_SLOP) return;
    const i = nearest(e.clientX, e.clientY, down.type);
    if (i >= 0) onPick(cities[i]);
  });
  let hover = -1;
  const setHover = i => {
    if (i === hover) return;
    els[hover]?.classList.remove('is-hover');
    els[i]?.classList.add('is-hover');
    hover = i;
    surface.style.cursor = i >= 0 ? 'pointer' : '';
  };
  surface.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !e.buttons) setHover(nearest(e.clientX, e.clientY, 'mouse')); });
  surface.addEventListener('pointerleave', () => setHover(-1));

  let selected = -1;
  let dirty = true;
  function setSelected(name) {
    selected = cities.findIndex(c => c.name === name);
    els.forEach((el, i) => el.classList.toggle('is-selected', i === selected));
    dirty = true;
  }

  // per-element state, so styles are written only when they change
  const shownT = new Array(n).fill(''), shownHidden = new Array(n).fill(null), shownSide = new Array(n).fill('');
  const clusterT = clusterEls.map(() => ''), clusterHidden = clusterEls.map(() => null);
  const prevX = new Float32Array(n), prevY = new Float32Array(n), prevV = new Uint8Array(n);
  let prevR = -1, prevW = 0, prevH = 0;
  const order = cities.map((_, i) => i);
  const side = new Array(n).fill('');
  const placed = []; // {x, y, w, h}, reused

  const free = (x, y, w, h, self, count) => {
    for (let k = 0; k < count; k++) { const o = placed[k]; if (x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y) return false; }
    for (let j = 0; j < n; j++) {
      if (j === self || !last[j].visible) continue;
      const { x: dx, y: dy } = last[j];
      if (x < dx + DOT && x + w > dx - DOT && y < dy + DOT && y + h > dy - DOT) return false;
    }
    return true;
  };

  // points: [{ visible, x, y, depth }] in surface px, same order as cities; radius: camera distance
  function update(points, radius) {
    last = points;
    const W = surface.clientWidth, H = surface.clientHeight;
    let moved = dirty || radius !== prevR || W !== prevW || H !== prevH;
    for (let i = 0; i < n && !moved; i++) {
      const p = points[i];
      if (Math.abs(p.x - prevX[i]) > 0.05 || Math.abs(p.y - prevY[i]) > 0.05 || +p.visible !== prevV[i]) moved = true;
    }
    if (!moved) return; // camera and selection unchanged: keep the last layout
    dirty = false; prevR = radius; prevW = W; prevH = H;
    for (let i = 0; i < n; i++) { prevX[i] = points[i].x; prevY[i] = points[i].y; prevV[i] = +points[i].visible; }

    const close = radius < CLOSE_RADIUS;
    layer.classList.toggle('is-close', close);
    if (sizes.some(s => !s)) measure();

    // labels: close camera places all, overview only the selected city; selected first, then nearest first
    order.sort((a, b) => (b === selected) - (a === selected) || points[a].depth - points[b].depth);
    let count = 0;
    for (const i of order) {
      side[i] = '';
      const p = points[i], s = sizes[i];
      if (!p.visible || !s || !(close || i === selected)) continue;
      const { w, h } = s;
      for (let t = 0; t < 4; t++) {
        const x = t === 0 ? p.x + GAP : t === 1 ? p.x - GAP - w : p.x - w / 2;
        const y = t < 2 ? p.y - h / 2 : t === 2 ? p.y + GAP - 2 : p.y - GAP + 2 - h;
        if (x < 0 || y < 0 || x + w > W || y + h > H || !free(x, y, w, h, i, count)) continue;
        const r = placed[count] || (placed[count] = {});
        r.x = x; r.y = y; r.w = w; r.h = h; count++;
        side[i] = 'rlbt'[t];
        break;
      }
    }

    for (let i = 0; i < n; i++) {
      const el = els[i], p = points[i];
      const tr = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      if (tr !== shownT[i]) { el.style.transform = tr; shownT[i] = tr; }
      if (shownHidden[i] !== !p.visible) { el.classList.toggle('is-hidden', !p.visible); shownHidden[i] = !p.visible; }
      if (shownSide[i] !== side[i]) { el.dataset.side = side[i]; shownSide[i] = side[i]; }
    }
    if (hover >= 0 && !points[hover].visible) setHover(-1);

    // overview: one label per country, centred above its visible dots
    countries.forEach((c, k) => {
      let sx = 0, cnt = 0, top = Infinity;
      for (let i = 0; i < n; i++) {
        if (!points[i].visible || cities[i].projects[0].country !== c.name) continue;
        sx += points[i].x; cnt++; top = Math.min(top, points[i].y);
      }
      const hidden = close || !cnt;
      if (clusterHidden[k] !== hidden) { clusterEls[k].classList.toggle('is-hidden', hidden); clusterHidden[k] = hidden; }
      if (!cnt) return;
      const tr = `translate3d(${(sx / cnt).toFixed(1)}px, ${(top - 22).toFixed(1)}px, 0) translate(-50%, -100%)`;
      if (tr !== clusterT[k]) { clusterEls[k].style.transform = tr; clusterT[k] = tr; }
    });
  }

  return { update, setSelected };
}
