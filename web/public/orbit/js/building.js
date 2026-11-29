// 3D stage view of one building: real footprint extruded to h × height, Sentinel-2 frame of the month as ground.
// Driven by the case-file month slider: view.setFrame(frame). Every change tweens; nothing jumps.
import * as THREE from 'three';
import { STAGE_COLOR, photoView } from './data.js';

export const FALLBACK_HEIGHT_M = 12; // same as web/lib/height.ts
const STAGES = ['before', 'destroyed', 'construction', 'rebuilt', 'photo']; // photo: rebuilt per the photos, radar disagrees
const LABEL = s => (s === 'photo' ? 'REBUILT (PHOTOS)' : s.toUpperCase());
const TWEEN_MS = 600;
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2); // ease-in-out cubic

// Height at a month: last profile point at/before it (profile is monthly, sorted).
function pointAt(profile, month) {
  let p = profile[0];
  for (const q of profile) { if (q.month <= month) p = q; else break; }
  return p || { h: 1, stage: 'before' };
}

// lon/lat → local metres around (lon0, lat0): x east, y north (same scale as pipeline cdse.chip_bbox)
export const projector = (lon0, lat0) => {
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 111320;
  return ([lon, lat]) => new THREE.Vector2((lon - lon0) * kx, (lat - lat0) * ky);
};

function shapesOf(geom, proj) {
  const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
  return polys.map(([outer, ...holes]) => {
    const shape = new THREE.Shape(outer.map(proj));
    shape.holes = holes.map(h => new THREE.Path(h.map(proj)));
    return shape;
  });
}

// unit-height prism (y up, -z north) from footprint shapes
function prism(shapes) {
  const g = new THREE.ExtrudeGeometry(shapes, { depth: 1, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}

// One buffer for all columns: every vertex knows its cell and whether it is on the top (y = 1) of the unit prism,
// so per-column height + colour is a cheap attribute update and the whole building stays one draw call per material.
function cellBuffer(xyz, cellOf, groups) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(xyz), col = new Float32Array(xyz.length);
  const top = Uint8Array.from({ length: cellOf.length }, (_, v) => xyz[v * 3 + 1] > 0.5);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  for (const [s, n, m] of groups || []) geo.addGroup(s, n, m);
  geo.computeBoundingSphere();
  return {
    geo,
    // hs: metres per cell; rgb: 3 floats per cell; lift: y offset of the top vertices (glow outline)
    update(hs, rgb, lift = 0) {
      for (let v = 0; v < cellOf.length; v++) {
        const c = cellOf[v];
        pos[v * 3 + 1] = top[v] ? hs[c] + lift : 0;
        col[v * 3] = rgb[c * 3]; col[v * 3 + 1] = rgb[c * 3 + 1]; col[v * 3 + 2] = rgb[c * 3 + 2];
      }
      geo.attributes.position.needsUpdate = geo.attributes.color.needsUpdate = true;
    }
  };
}

// Clipped 10 m columns (registry cells asset): faces (caps group 0, sides group 1), all edges, top outlines.
function columnBuffers(cells, proj) {
  const cap = [], side = [], capOf = [], sideOf = [], edge = [], edgeOf = [], rim = [], rimOf = [];
  const centres = [];
  cells.forEach((c, i) => {
    const g = prism(shapesOf({ type: 'MultiPolygon', coordinates: c.parts }, proj));
    const a = g.attributes.position.array;
    for (const gr of g.groups) {
      const [dst, of] = gr.materialIndex ? [side, sideOf] : [cap, capOf];
      for (let v = gr.start; v < gr.start + gr.count; v++) { dst.push(a[v * 3], a[v * 3 + 1], a[v * 3 + 2]); of.push(i); }
    }
    g.dispose();
    for (const ring of c.parts.flat()) {
      const pts = ring.map(proj);
      for (let k = 0; k < pts.length - 1; k++) {
        const p = pts[k], q = pts[k + 1];
        edge.push(p.x, 0, -p.y, q.x, 0, -q.y, p.x, 1, -p.y, q.x, 1, -q.y, p.x, 0, -p.y, p.x, 1, -p.y);
        rim.push(p.x, 1, -p.y, q.x, 1, -q.y);
        for (let j = 0; j < 6; j++) edgeOf.push(i);
        rimOf.push(i, i);
      }
    }
    const ctr = proj(centroid({ type: 'MultiPolygon', coordinates: c.parts }));
    centres.push([ctr.x, -ctr.y]); // x, z
  });
  const nCap = capOf.length;
  return {
    faces: cellBuffer([...cap, ...side], [...capOf, ...sideOf], [[0, nCap, 0], [nCap, sideOf.length, 1]]),
    edges: cellBuffer(edge, edgeOf),
    rims: cellBuffer(rim, rimOf),
    centres
  };
}

// Stage of every column at every cell month, once. Columns without their own loss follow the building, so they
// take its stage (cells.stages); own-loss columns: not dropped yet the building's stage, at their low
// 'destroyed', above it 'construction'; back at full height after a drop 'rebuilt'.
function columnStages(cells) {
  const low = cells.cells.map(() => 1);
  return cells.h.map((row, t) => row.map((h, c) => {
    const building = cells.stages?.[t] ?? 'before';
    if (cells.cells[c].own === false) return cells.followBlock === false ? 'before' : building; // bridges/dams: standing
    low[c] = Math.min(low[c], h);
    return low[c] >= 1 ? (cells.followBlock === false ? 'before' : building) : h >= 1 ? 'rebuilt' : h > low[c] + 0.01 ? 'construction' : 'destroyed';
  }));
}

// Area centroid in lon/lat of the whole geometry (holes subtract, all parts of a MultiPolygon count),
// like shapely footprint.centroid, which centres the S2 chip in the pipeline.
export function centroid(geom) {
  const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
  let A = 0, cx = 0, cy = 0;
  for (const rings of polys) {
    rings.forEach((ring, k) => {
      let a = 0, x = 0, y = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
        const f = x0 * y1 - x1 * y0;
        a += f; x += (x0 + x1) * f; y += (y0 + y1) * f;
      }
      const s = (k ? -1 : 1) * Math.sign(a); // outer adds, holes subtract, whatever the winding
      A += s * a; cx += s * x; cy += s * y;
    });
  }
  return A ? [cx / (3 * A), cy / (3 * A)] : polys[0][0][0];
}

// One renderer (one extra WebGL context) for every stage view; released when the case file closes.
let renderer = null;
const loader = new THREE.TextureLoader();
export function releaseRenderer() {
  if (!renderer) return;
  renderer.forceContextLoss();
  renderer.dispose();
  renderer.domElement.remove();
  renderer = null;
}

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/**
 * host: positioned element to fill. opts: { entry, footprint, profile (registry heightProfile), cells (optional
 * CellHeights: one column per radar cell, each with its own height), boxM, neighbours: [geometry] }
 */
export function createBuildingView(host, { entry, footprint, profile, cells = null, boxM = 320, neighbours = [] }) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const heightM = entry.heightM ?? FALLBACK_HEIGHT_M;
  const [lon0, lat0] = centroid(footprint);
  const proj = projector(lon0, lat0);

  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x02060f, 1);
  }
  host.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x02060f, boxM * 0.6, boxM * 1.5);
  const camera = new THREE.PerspectiveCamera(30, 1, 1, boxM * 6);

  // ground: two S2 planes cross-fading (top one fades in, then they swap roles)
  const groundGeo = new THREE.PlaneGeometry(boxM, boxM).rotateX(-Math.PI / 2);
  const ground = [0, 1].map(i => {
    const m = new THREE.Mesh(groundGeo, new THREE.MeshBasicMaterial({ color: 0xc4d2ee, transparent: true, opacity: 0, depthWrite: false }));
    m.renderOrder = i;
    scene.add(m);
    return m;
  });

  const grid = new THREE.GridHelper(boxM * 4, 40, 0x2f8bff, 0x2f8bff);
  grid.material.transparent = true;
  grid.material.opacity = 0.16;
  grid.position.y = 0.05;
  scene.add(grid);
  const frameBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(boxM, boxM).rotateX(-Math.PI / 2)),
    new THREE.LineBasicMaterial({ color: 0x5b9bff, transparent: true, opacity: 0.55 }));
  frameBox.position.y = 0.1;
  scene.add(frameBox);

  // neighbour footprints: faint wireframe ghosts at a nominal 12 m
  for (const g of neighbours) {
    const geo = prism(shapesOf(g, proj));
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x5b9bff, transparent: true, opacity: 0.18 }));
    geo.dispose();
    lines.scale.y = 12;
    scene.add(lines);
  }

  // the building: unit prism scaled to the current height, or one column per radar cell (own height each)
  const shapes = shapesOf(footprint, proj);
  const geo = prism(shapes);
  const capMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide });
  const sideMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide });
  const edgeMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.95 });
  const building = new THREE.Group();
  const cols = cells && columnBuffers(cells.cells, proj);
  if (cols) {
    // colours per vertex; the shared walls of neighbouring columns draw the 10 m cell grid
    for (const m of [capMat, sideMat, edgeMat]) m.vertexColors = true;
    edgeMat.opacity = 0.6;
    building.add(new THREE.Mesh(cols.faces.geo, [capMat, sideMat]), new THREE.LineSegments(cols.edges.geo, edgeMat));
    building.children.forEach(o => { o.frustumCulled = false; }); // bounds change with every height update
  } else {
    building.add(new THREE.Mesh(geo, [capMat, sideMat]), new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
  }
  scene.add(building);

  // pre-event volume as a dashed ghost: what was there
  const tall = geo.clone().scale(1, heightM, 1);
  const ghost = new THREE.LineSegments(new THREE.EdgesGeometry(tall), new THREE.LineDashedMaterial({ color: 0x8cc2ff, dashSize: 1.6, gapSize: 1.4, transparent: true, opacity: 0 }));
  tall.dispose();
  ghost.computeLineDistances(); // at real height, so dashes keep their length on vertical edges
  scene.add(ghost);

  // rise glow: top outline that pulses when construction starts (columns: only the rims of the rising ones)
  const topLoop = new THREE.Group();
  if (cols) {
    topLoop.add(new THREE.LineSegments(cols.rims.geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending })));
    topLoop.children[0].frustumCulled = false;
  } else {
    for (const s of shapes) {
      const pts = s.getPoints().map(p => new THREE.Vector3(p.x, 0, -p.y));
      topLoop.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: STAGE_COLOR.construction, transparent: true, opacity: 0, blending: THREE.AdditiveBlending })));
    }
  }
  scene.add(topLoop);

  // shock ring + dust for the destroyed month (columns: centred on the columns that drop)
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 96).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: STAGE_COLOR.destroyed, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  ring.position.y = 0.2;
  scene.add(ring);

  geo.computeBoundingBox();
  const box = geo.boundingBox;
  if (cols) geo.dispose(); // only the ghost and the box needed it
  const span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z, 10);
  const N = reduced ? 0 : 420;
  const dustPos = new Float32Array(N * 3), dustVel = new Float32Array(N * 3);
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustTex = dotTexture();
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0xc8bcae, size: span * 0.06, map: dustTex, transparent: true, opacity: 0, depthWrite: false }));
  dust.frustumCulled = false;
  scene.add(dust);

  // transparent objects draw by renderOrder: everything sits above the two ground planes (0..2)
  scene.children.forEach(o => { if (!ground.includes(o)) o.traverse(c => { c.renderOrder = 3; }); });

  // HUD overlay: legend (colour always paired with its name), height readout, event label
  const hud = document.createElement('div');
  hud.className = 'b3d-hud';
  hud.innerHTML = `
    <ul class="b3d-legend">${STAGES.filter(s => s !== 'photo' || entry.photoFrom).map(s => `<li data-stage="${s}"><i style="background:${STAGE_COLOR[s]};color:${STAGE_COLOR[s]}"></i>${LABEL(s)}<em></em></li>`).join('')}</ul>
    <div class="b3d-readout"><b>—</b><small>${cols ? 'FOOTPRINT MEAN, ' : ''}${entry.heightM != null ? `OF ${heightM} M ON RECORD` : `${FALLBACK_HEIGHT_M} M ASSUMED, NO HEIGHT ON RECORD`}</small></div>
    <div class="b3d-event" aria-live="polite"></div>`;
  host.append(hud);
  const readout = hud.querySelector('.b3d-readout b');
  const eventEl = hud.querySelector('.b3d-event');

  // state + tweens
  const cur = { h: null, color: new THREE.Color(STAGE_COLOR.before), stage: null };
  // columns: per-cell 0..1 height, rgb, stage; glow = rgb of the rims (construction for rising columns, else 0)
  const C = cols ? cells.cells.length : 0;
  const share = cols ? cells.cells.map(c => c.share || 1) : [];
  const shareSum = share.reduce((a, b) => a + b, 0) || 1;
  const col = { h: new Float32Array(C), rgb: new Float32Array(C * 3), H: new Float32Array(C), glow: new Float32Array(C * 3), stages: null };
  const stagesAt = cols ? columnStages(cells) : null;
  const rgbOf = Object.fromEntries(STAGES.map(s => [s, new THREE.Color(STAGE_COLOR[s]).toArray()]));
  let shockSpan = span * 0.6;
  let tw = null;               // { t0, ms, h0, h1, c0, c1 }
  let fade = null;             // ground cross-fade { t0, top }
  let shock = null, rise = null;
  let groundTop = 0;
  let groundSrc = '';
  let eventTimer = 0;
  const textures = new Map();

  function texture(src) {
    if (!textures.has(src)) {
      const t = loader.load(src, () => { if (src === groundSrc) startFade(); kick(); });
      t.colorSpace = THREE.SRGBColorSpace;
      textures.set(src, t);
    }
    return textures.get(src);
  }

  function startFade() {
    const tex = textures.get(groundSrc);
    // mid-fade: retarget the rising plane and let it keep fading; the opaque base plane is never dropped
    if (fade) { ground[groundTop].material.map = tex; return; }
    const next = 1 - groundTop;
    ground[next].material.map = tex;
    ground[next].material.needsUpdate = true;
    ground[next].renderOrder = 2;
    ground[groundTop].renderOrder = 1;
    fade = { t0: performance.now(), top: next };
    groundTop = next;
  }

  function showEvent(text, stage) {
    eventEl.textContent = text;
    eventEl.style.setProperty('--stage', STAGE_COLOR[stage]);
    eventEl.classList.remove('on');
    void eventEl.offsetWidth;
    eventEl.classList.add('on');
    clearTimeout(eventTimer);
    eventTimer = setTimeout(() => eventEl.classList.remove('on'), 2200);
  }

  // which: indices of the columns that drop (columns mode); the ring and the dust start from them
  function burst(which) {
    shock = { t0: performance.now() };
    let H = heightM * (cur.h ?? 1), ox = 0, oz = 0;
    shockSpan = span * 0.6;
    if (which) {
      const pts = which.map(c => cols.centres[c]);
      ox = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      oz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      shockSpan = Math.max(10, ...pts.map(p => Math.hypot(p[0] - ox, p[1] - oz) * 2 + cells.cellSizeM));
      H = heightM * Math.max(...which.map(c => col.h[c]));
    }
    ring.position.set(ox, 0.2, oz);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2;
      let r = Math.random() * span * 0.5, x0 = 0, z0 = 0;
      if (which) { [x0, z0] = cols.centres[which[i % which.length]]; r = Math.random() * cells.cellSizeM * 0.5; }
      dustPos.set([x0 + Math.cos(a) * r, Math.random() * H, z0 + Math.sin(a) * r], i * 3);
      const v = 6 + Math.random() * 16;
      dustVel.set([Math.cos(a) * v, 4 + Math.random() * 10, Math.sin(a) * v], i * 3);
    }
    dustGeo.attributes.position.needsUpdate = true;
  }

  function setFrame(frame) {
    if (!frame) return;
    // from entry.photoFrom on the photos show a new structure: whatever radar saw drop stands again, in the photo colour
    const photo = photoView(entry, frame.month);
    const p = photo ? { h: 1, stage: 'photo' } : pointAt(profile, frame.month);
    const first = cur.h == null;
    const prev = cur.stage;
    tw = { t0: performance.now(), ms: first ? 0 : reduced ? 220 : TWEEN_MS, h0: cur.h ?? p.h, h1: p.h, c0: cur.color.clone(), c1: new THREE.Color(STAGE_COLOR[p.stage]) };
    cur.stage = p.stage;
    const month = entry.keyStages?.[p.stage] || frame.month;
    if (cols) {
      let mi = 0; // nearest cell month at or before the frame (the first one for earlier frames)
      for (let i = 1; i < cells.months.length && cells.months[i] <= frame.month; i++) mi = i;
      const stages = photo ? stagesAt[mi].map(s => (s === 'before' ? s : 'photo')) : stagesAt[mi];
      const h1 = Float32Array.from(cells.h[mi], (h, c) => (stages[c] === 'photo' ? 1 : h));
      tw.cols = { h0: first ? h1 : col.h.slice(), h1, c0: first ? null : col.rgb.slice(), c1: Float32Array.from(stages.flatMap(s => rgbOf[s])) };
      if (first) tw.cols.c0 = tw.cols.c1;
      const was = col.stages;
      col.stages = stages;
      // legend: every stage present among the columns, as % of the footprint area (cells weighted by their share inside it)
      const pctOf = idx => Math.round((100 * idx.reduce((a, c) => a + share[c], 0)) / shareSum);
      hud.querySelectorAll('li').forEach(li => {
        const idx = stages.flatMap((s, c) => (s === li.dataset.stage ? [c] : []));
        li.classList.toggle('on', idx.length > 0);
        li.querySelector('em').textContent = idx.length ? `${Math.max(1, pctOf(idx))}%` : '';
      });
      if (!first) {
        const dropped = stages.flatMap((s, c) => (s === 'destroyed' && was[c] === 'before' ? [c] : []));
        const rising = stages.flatMap((s, c) => (s === 'construction' && was[c] === 'destroyed' ? [c] : []));
        if (dropped.length) {
          if (!reduced) burst(dropped);
          showEvent(`DESTROYED · ${frame.month} · ${Math.max(1, pctOf(dropped))}% OF THE FOOTPRINT`, 'destroyed');
        }
        if (rising.length) {
          showEvent(`RISING · ${frame.month} · ${Math.max(1, pctOf(rising))}% OF THE FOOTPRINT`, 'construction');
          if (!reduced) {
            col.glow.fill(0);
            for (const c of rising) col.glow.set(rgbOf.construction, c * 3);
            rise = { t0: performance.now() };
          }
        }
        if (stages.includes('rebuilt') && !was.includes('rebuilt')) showEvent(`REBUILT · ${frame.month}`, 'rebuilt');
        if (stages.includes('photo') && !was.includes('photo')) showEvent(`REBUILT (PHOTOS) · ${entry.photoFrom}`, 'photo');
      }
    } else {
      hud.querySelectorAll('li').forEach(li => li.classList.toggle('on', li.dataset.stage === p.stage));
      if (!first && prev !== p.stage) {
        if (p.stage === 'destroyed' && prev === 'before') { if (!reduced) burst(); showEvent(`DESTROYED · ${month}`, 'destroyed'); }
        if (p.stage === 'construction' && prev === 'destroyed') { if (!reduced) rise = { t0: performance.now() }; showEvent(`CONSTRUCTION STARTS · ${month}`, 'construction'); }
        if (p.stage === 'rebuilt') showEvent(`REBUILT · ${month}`, 'rebuilt');
        if (photo) showEvent(`REBUILT (PHOTOS) · ${entry.photoFrom}`, 'photo');
      }
    }

    if (frame.src && frame.src !== groundSrc) {
      groundSrc = frame.src;
      const t = texture(frame.src);
      if (t.image) startFade();
    }
    kick();
  }

  // render loop
  let raf = 0, last = performance.now(), angle = -0.7, alive = true;
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(() => { resize(); kick(); });
  ro.observe(host);
  resize();

  // render on demand: the loop runs only while something moves (always, with the orbit, unless reduced motion)
  function kick() {
    if (!raf && alive) { last = performance.now(); raf = requestAnimationFrame(tick); }
  }

  function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (tw) {
      const k = tw.ms ? Math.min(1, (now - tw.t0) / tw.ms) : 1;
      const e = ease(k);
      cur.h = tw.h0 + (tw.h1 - tw.h0) * e;
      cur.color.lerpColors(tw.c0, tw.c1, e);
      if (tw.cols) {
        const { h0, h1, c0, c1 } = tw.cols;
        let sum = 0;
        for (let c = 0; c < C; c++) {
          col.h[c] = h0[c] + (h1[c] - h0[c]) * e;
          col.H[c] = Math.max(0.3, heightM * col.h[c]);
          sum += col.h[c] * share[c];
        }
        for (let j = 0; j < C * 3; j++) col.rgb[j] = c0[j] + (c1[j] - c0[j]) * e;
        cur.h = sum / shareSum; // area-weighted: readout, ghost
        cols.faces.update(col.H, col.rgb);
        cols.edges.update(col.H, col.rgb);
      } else {
        const H = Math.max(0.3, heightM * cur.h);
        building.scale.y = H;
        topLoop.position.y = H + 0.1;
        capMat.color.copy(cur.color);
        sideMat.color.copy(cur.color);
        edgeMat.color.copy(cur.color);
      }
      if (k >= 1) tw = null;
      ghost.material.opacity = Math.min(0.5, (1 - cur.h) * 1.2);
      readout.textContent = `${(heightM * cur.h).toFixed(1)} M`;
    }

    if (fade) {
      const k = Math.min(1, (now - fade.t0) / (reduced ? 250 : 500));
      ground[fade.top].material.opacity = k;
      if (k >= 1) { ground[1 - fade.top].material.opacity = 0; fade = null; }
    }

    if (shock) {
      const k = (now - shock.t0) / 1400;
      ring.scale.setScalar(shockSpan + ease(Math.min(1, k)) * boxM * 0.42);
      ring.material.opacity = Math.max(0, 0.7 * (1 - k));
      dust.material.opacity = Math.max(0, 0.75 * (1 - k * 0.8));
      for (let i = 0; i < N; i++) {
        const j = i * 3;
        dustVel[j + 1] -= 9.8 * dt;
        dustVel[j] *= 0.97; dustVel[j + 2] *= 0.97;
        dustPos[j] += dustVel[j] * dt;
        dustPos[j + 1] = Math.max(0.2, dustPos[j + 1] + dustVel[j + 1] * dt);
        dustPos[j + 2] += dustVel[j + 2] * dt;
      }
      dustGeo.attributes.position.needsUpdate = true;
      if (k >= 1.25) { shock = null; ring.material.opacity = 0; dust.material.opacity = 0; }
    }

    if (rise) {
      const k = (now - rise.t0) / 1800;
      const o = k >= 1 ? 0 : Math.sin(Math.PI * k) * (0.6 + 0.4 * Math.sin(k * Math.PI * 4));
      topLoop.children.forEach(l => { l.material.opacity = o; });
      if (cols) cols.rims.update(col.H, col.glow, 0.1);
      if (k >= 1) rise = null;
    }

    if (!reduced) angle += dt * 0.1;
    const r = boxM * 0.48;
    camera.position.set(Math.cos(angle) * r, boxM * 0.3, Math.sin(angle) * r);
    camera.lookAt(0, heightM * 0.35, 0);
    renderer.render(scene, camera);
    raf = tw || fade || shock || rise || !reduced ? requestAnimationFrame(tick) : 0;
  }
  kick();

  function dispose() {
    alive = false;
    cancelAnimationFrame(raf);
    clearTimeout(eventTimer);
    ro.disconnect();
    scene.traverse(o => {
      o.geometry?.dispose();
      [o.material].flat().forEach(m => m?.dispose());
    });
    textures.forEach(t => t.dispose());
    dustTex.dispose();
    renderer.renderLists.dispose();
    renderer.domElement.remove(); // the renderer itself is reused by the next case
    hud.remove();
  }

  return { setFrame, dispose };
}
