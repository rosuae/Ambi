// 3D stage view of one building: real footprint extruded to h × height, Sentinel-2 frame of the month as ground.
// Driven by the case-file month slider: view.setFrame(frame). Every change tweens; nothing jumps.
import * as THREE from 'three';
import { STAGE_COLOR } from './data.js';

export const FALLBACK_HEIGHT_M = 12; // same as web/lib/height.ts
const STAGES = ['before', 'destroyed', 'construction', 'rebuilt'];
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
 * host: positioned element to fill. opts: { entry, footprint, profile (registry heightProfile), boxM, neighbours: [geometry] }
 */
export function createBuildingView(host, { entry, footprint, profile, boxM = 320, neighbours = [] }) {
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

  // the building: unit prism scaled to the current height
  const shapes = shapesOf(footprint, proj);
  const geo = prism(shapes);
  const edgesGeo = new THREE.EdgesGeometry(geo);
  const capMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide });
  const sideMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide });
  const edgeMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.95 });
  const building = new THREE.Group();
  building.add(new THREE.Mesh(geo, [capMat, sideMat]), new THREE.LineSegments(edgesGeo, edgeMat));
  scene.add(building);

  // pre-event volume as a dashed ghost: what was there
  const tall = geo.clone().scale(1, heightM, 1);
  const ghost = new THREE.LineSegments(new THREE.EdgesGeometry(tall), new THREE.LineDashedMaterial({ color: 0x8cc2ff, dashSize: 1.6, gapSize: 1.4, transparent: true, opacity: 0 }));
  tall.dispose();
  ghost.computeLineDistances(); // at real height, so dashes keep their length on vertical edges
  scene.add(ghost);

  // rise glow: top outline that pulses when construction starts
  const topLoop = new THREE.Group();
  for (const s of shapes) {
    const pts = s.getPoints().map(p => new THREE.Vector3(p.x, 0, -p.y));
    topLoop.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: STAGE_COLOR.construction, transparent: true, opacity: 0, blending: THREE.AdditiveBlending })));
  }
  scene.add(topLoop);

  // shock ring + dust for the destroyed month
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 96).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: STAGE_COLOR.destroyed, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  ring.position.y = 0.2;
  scene.add(ring);

  const box = new THREE.Box3().setFromObject(new THREE.Mesh(geo));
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
    <ul class="b3d-legend">${STAGES.map(s => `<li data-stage="${s}"><i style="background:${STAGE_COLOR[s]};color:${STAGE_COLOR[s]}"></i>${s.toUpperCase()}</li>`).join('')}</ul>
    <div class="b3d-readout"><b>—</b><small>${entry.heightM != null ? `OF ${heightM} M ON RECORD` : `${FALLBACK_HEIGHT_M} M ASSUMED (NO HEIGHT ON RECORD)`}</small></div>
    <div class="b3d-event" aria-live="polite"></div>`;
  host.append(hud);
  const readout = hud.querySelector('.b3d-readout b');
  const eventEl = hud.querySelector('.b3d-event');

  // state + tweens
  const cur = { h: null, color: new THREE.Color(STAGE_COLOR.before), stage: null };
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

  function burst() {
    shock = { t0: performance.now() };
    const H = heightM * (cur.h ?? 1);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * span * 0.5;
      dustPos.set([Math.cos(a) * r, Math.random() * H, Math.sin(a) * r], i * 3);
      const v = 6 + Math.random() * 16;
      dustVel.set([Math.cos(a) * v, 4 + Math.random() * 10, Math.sin(a) * v], i * 3);
    }
    dustGeo.attributes.position.needsUpdate = true;
  }

  function setFrame(frame) {
    if (!frame) return;
    const p = pointAt(profile, frame.month);
    const first = cur.h == null;
    const prev = cur.stage;
    tw = { t0: performance.now(), ms: first ? 0 : reduced ? 220 : TWEEN_MS, h0: cur.h ?? p.h, h1: p.h, c0: cur.color.clone(), c1: new THREE.Color(STAGE_COLOR[p.stage]) };
    cur.stage = p.stage;
    hud.querySelectorAll('li').forEach(li => li.classList.toggle('on', li.dataset.stage === p.stage));

    if (!first && prev !== p.stage) {
      const month = entry.keyStages?.[p.stage] || frame.month;
      if (p.stage === 'destroyed' && prev === 'before') { if (!reduced) burst(); showEvent(`DESTROYED · ${month}`, 'destroyed'); }
      if (p.stage === 'construction' && prev === 'destroyed') { if (!reduced) rise = { t0: performance.now() }; showEvent(`CONSTRUCTION STARTS · ${month}`, 'construction'); }
      if (p.stage === 'rebuilt') showEvent(`REBUILT · ${month}`, 'rebuilt');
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
      if (k >= 1) tw = null;
      const H = Math.max(0.3, heightM * cur.h);
      building.scale.y = H;
      topLoop.position.y = H + 0.1;
      capMat.color.copy(cur.color);
      sideMat.color.copy(cur.color);
      edgeMat.color.copy(cur.color);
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
      ring.scale.setScalar(span * 0.6 + ease(Math.min(1, k)) * boxM * 0.42);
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
