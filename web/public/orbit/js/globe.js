import * as THREE from 'three';
import { getJSON } from './data.js';

const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function latLonToVec3(lat, lon, r = 1) {
  const phi = (90 - lat) * D2R;
  const theta = lon * D2R;
  return new THREE.Vector3(
    r * Math.sin(phi) * Math.sin(theta),
    r * Math.cos(phi),
    r * Math.sin(phi) * Math.cos(theta)
  );
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(190,220,255,.85)');
  g.addColorStop(0.55, 'rgba(90,155,255,.28)');
  g.addColorStop(1, 'rgba(47,139,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function dotPoints(radius = 1, step = 1.3) {
  const pos = [];
  for (let lat = -90; lat <= 90; lat += step) {
    const phi = (90 - lat) * D2R;
    const n = Math.max(3, Math.round((360 / step) * Math.sin(phi)));
    for (let i = 0; i < n; i++) {
      const theta = (i / n) * Math.PI * 2;
      pos.push(
        radius * Math.sin(phi) * Math.sin(theta),
        radius * Math.cos(phi),
        radius * Math.sin(phi) * Math.cos(theta)
      );
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  return geo;
}

export function createGlobe(canvas, cities, onFrame) {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, alpha: true, powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120);
  const clock = new THREE.Clock();
  const tex = glowTexture();

  /* ---------- stars ---------- */
  const starCount = 2600;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const r = 9 + Math.random() * 22;
    const t = Math.random() * Math.PI * 2;
    const p = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = r * Math.sin(p) * Math.cos(t);
    starPos[i * 3 + 1] = r * Math.cos(p);
    starPos[i * 3 + 2] = r * Math.sin(p) * Math.sin(t);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
    color: 0xC6DCFF, size: 0.035, transparent: true, opacity: 0.65,
    sizeAttenuation: true, depthWrite: false
  }));
  scene.add(stars);

  /* ---------- globe ---------- */
  const globe = new THREE.Group();
  scene.add(globe);

  const body = new THREE.Mesh(
    new THREE.SphereGeometry(0.985, 64, 64),
    new THREE.MeshBasicMaterial({ color: 0x061020 })
  );
  globe.add(body);

  const pointsMat = new THREE.ShaderMaterial({
    uniforms: {
      uPixel: { value: Math.min(window.devicePixelRatio || 1, 2) }
    },
    vertexShader: `
      uniform float uPixel;
      varying float vLit;
      void main() {
        vec3 n = normalize(position);
        float lit = smoothstep(-0.35, 0.82, dot(n, normalize(vec3(-0.55, 0.68, 0.92))));
        vLit = lit;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = (1.1 + lit * 2.4) * uPixel * (250.0 / max(0.001, -mv.z)) * 0.016;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float vLit;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c);
        if (d > 0.5) discard;
        float soft = smoothstep(0.5, 0.1, d);
        vec3 col = mix(vec3(0.12, 0.28, 0.58), vec3(0.45, 0.68, 1.0), vLit);
        gl_FragColor = vec4(col, (0.18 + vLit * 0.9) * soft);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  globe.add(new THREE.Points(dotPoints(1.0, 1.3), pointsMat));

  /* a faint uniform fill closes the polar caps and any seams in the grid */
  const fillCount = 2200;
  const fillPos = new Float32Array(fillCount * 3);
  for (let i = 0; i < fillCount; i++) {
    const u = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - u * u));
    fillPos[i * 3] = Math.cos(a) * r * 1.001;
    fillPos[i * 3 + 1] = u * 1.001;
    fillPos[i * 3 + 2] = Math.sin(a) * r * 1.001;
  }
  const fillGeo = new THREE.BufferGeometry();
  fillGeo.setAttribute('position', new THREE.BufferAttribute(fillPos, 3));
  globe.add(new THREE.Points(fillGeo, new THREE.PointsMaterial({
    color: 0x4C8FE8, size: 0.006, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true
  })));

  /* country outlines (Natural Earth 1:110m, local file); Ukraine a touch brighter */
  const borderLines = (rings, r, color, opacity) => {
    const pos = [];
    const index = [];
    for (const c of rings) {
      const first = pos.length / 3;
      for (let i = 0; i < c.length; i += 2) {
        const v = latLonToVec3(c[i + 1], c[i], r);
        pos.push(v.x, v.y, v.z);
        if (i) index.push(first + i / 2 - 1, first + i / 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setIndex(index);
    globe.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      color, transparent: true, opacity, depthWrite: false
    })));
  };
  // GL lines are always 1 device px, so the highlight is a ribbon with a real width on the sphere
  const borderRibbon = (rings, r, w, color, opacity) => {
    const pos = [];
    for (const c of rings) {
      for (let i = 2; i < c.length; i += 2) {
        const a = latLonToVec3(c[i - 1], c[i - 2], r), b = latLonToVec3(c[i + 1], c[i], r);
        const side = b.clone().sub(a).cross(a).normalize().multiplyScalar(w / 2);
        const [a1, a2, b1, b2] = [a.clone().add(side), a.clone().sub(side), b.clone().add(side), b.clone().sub(side)];
        for (const v of [a1, a2, b1, b1, a2, b2]) pos.push(v.x, v.y, v.z);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide
    }));
    mesh.renderOrder = 2; // above the additive dots
    globe.add(mesh);
  };
  const small = window.matchMedia('(max-width:600px)').matches;
  getJSON('/data/geo/borders.json').then(d => {
    // phones: 1 device px lines vanish between the dots, so the borders get a width too
    if (small) borderRibbon(d.lines, 1.002, 0.0035, 0x6FA6F0, 0.55);
    else borderLines(d.lines, 1.002, 0x4C8FE8, 0.32);
    borderRibbon(d.ukraine, 1.003, small ? 0.009 : 0.0055, 0xD6E8FF, 0.95);
  }).catch(err => console.warn('country outlines not loaded:', err)); // decoration: the dotted globe still works

  /* atmosphere rim */
  const atmo = new THREE.Mesh(
    new THREE.SphereGeometry(1.028, 64, 64),
    new THREE.ShaderMaterial({
      vertexShader: `
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vN = normalize(normalMatrix * normal);
          vV = normalize(-(modelViewMatrix * vec4(position, 1.0)).xyz);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          float rim = pow(1.0 - max(dot(vN, vV), 0.0), 3.0);
          gl_FragColor = vec4(0.18, 0.55, 1.0, rim * 0.5);
        }`,
      transparent: true,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  scene.add(atmo);

  /* halo */
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, color: 0x2F8BFF, transparent: true, opacity: 0.34,
    blending: THREE.AdditiveBlending, depthWrite: false
  }));
  halo.scale.set(3.6, 3.6, 1);
  halo.position.set(0, 0, -0.9);
  scene.add(halo);

  /* ---------- orbits ---------- */
  function ellipseRing(rx, ry, tilt, opacity, from = 0, to = Math.PI * 2) {
    const curve = new THREE.EllipseCurve(0, 0, rx, ry, from, to, false, 0);
    const pts = curve.getPoints(260).map(p => new THREE.Vector3(p.x, 0, p.y));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color: 0x2F8BFF, transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    line.rotation.x = tilt;
    scene.add(line);
    return line;
  }

  ellipseRing(1.52, 1.0, -0.36, 0.30);
  ellipseRing(1.28, 0.84, 0.55, 0.16);
  ellipseRing(1.52, 1.0, -0.36, 0.85, 0.9, 2.15);

  const sat = new THREE.Mesh(
    new THREE.SphereGeometry(0.014, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xDFEAFF })
  );
  const satGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, color: 0x8CC2FF, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, depthWrite: false
  }));
  satGlow.scale.set(0.16, 0.16, 1);
  scene.add(sat, satGlow);

  /* ---------- city markers ---------- */
  const cityPos = cities.map(c => latLonToVec3(c.lat, c.lon, 1.012));
  const cityRings = cityPos.map(pos => {
    const dot = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, color: 0xBFE0FF, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    dot.scale.set(0.11, 0.11, 1);
    dot.position.copy(pos);
    globe.add(dot);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.030, 0.035, 48),
      new THREE.MeshBasicMaterial({
        color: 0x8CC2FF, transparent: true, opacity: 0.75,
        side: THREE.DoubleSide, depthWrite: false
      })
    );
    ring.position.copy(pos);
    ring.lookAt(0, 0, 0);
    globe.add(ring);
    return ring;
  });
  const city = cities[0];

  /* ---------- camera orbit ---------- */
  const view = {
    theta: city.lon * D2R, phi: (90 - city.lat) * D2R, radius: 4.8,
    tTheta: city.lon * D2R, tPhi: (90 - city.lat) * D2R, tRadius: 3.95
  };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let auto = !reduceMotion;
  let idle = 0;
  let dragging = false;
  let lastX = 0, lastY = 0;
  let resumeTimer = 0;
  // one cancellable auto-resume; never auto-orbit under prefers-reduced-motion
  const resumeAuto = (ms = 0) => {
    clearTimeout(resumeTimer);
    if (!reduceMotion) resumeTimer = setTimeout(() => { auto = true; }, ms);
  };

  // one eased camera move (like a map flyTo); the render loop below plays it, reduced motion jumps
  let tween = null;
  const ease = u => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  function flyTo(to, ms = 1400) {
    clearTimeout(resumeTimer);
    auto = false;
    idle = 0;
    if (reduceMotion) {
      Object.assign(view, to, { tTheta: to.theta, tPhi: to.phi, tRadius: to.radius });
      tween = null;
      return 0;
    }
    // the same move asked again (e.g. once per view sync) keeps playing instead of restarting
    if (tween && ['theta', 'phi', 'radius'].every(k => Math.abs(tween.to[k] - to[k]) < 1e-6)) return Math.max(0, tween.t0 + tween.ms - performance.now());
    tween = { from: { theta: view.theta, phi: view.phi, radius: view.radius }, to, t0: performance.now(), ms };
    return ms;
  }

  // returns the move's duration in ms (0 under reduced motion)
  function focusCity(c = city, radius = 2.92) {
    return flyTo({
      theta: view.theta + (((c.lon * D2R - view.theta) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI,
      phi: (90 - c.lat) * D2R,
      radius
    });
  }

  // one pointer drags, two pointers pinch-zoom (touch)
  const pts = new Map();
  let pinch = 0;
  const spread = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  canvas.addEventListener('pointerdown', e => {
    tween = null;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragging = true;
    clearTimeout(resumeTimer);
    auto = false;
    idle = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    pinch = pts.size === 2 ? spread() : 0;
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging || !pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2) {
      const d = spread();
      if (pinch && d) view.tRadius = clamp(view.tRadius * pinch / d, 2.25, 4.8);
      pinch = d;
      return;
    }
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    view.tTheta -= dx * 0.0045;
    view.tPhi = clamp(view.tPhi - dy * 0.004, 0.26, 2.56);
  });
  const release = e => {
    pts.delete(e.pointerId);
    pinch = pts.size === 2 ? spread() : 0;
    if (pts.size === 1) { const p = [...pts.values()][0]; lastX = p.x; lastY = p.y; }
    if (!dragging || pts.size) return;
    dragging = false;
    idle = 0;
    resumeAuto(5000);
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    tween = null;
    view.tRadius = clamp(view.tRadius + e.deltaY * 0.0016, 2.25, 4.8);
  }, { passive: false });

  /* ---------- loop ---------- */
  let raf = 0;
  function animate() {
    raf = requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    idle += dt;

    if (!dragging && auto && idle > 2.6) view.tTheta += dt * 0.013;

    if (tween) {
      const u = Math.min(1, (performance.now() - tween.t0) / tween.ms);
      const e = ease(u);
      for (const key of ['theta', 'phi', 'radius']) {
        view[key] = tween.from[key] + (tween.to[key] - tween.from[key]) * e;
      }
      view.tTheta = view.theta; view.tPhi = view.phi; view.tRadius = view.radius;
      if (u === 1) tween = null;
    } else {
      const k = 1 - Math.pow(0.001, dt);
      view.theta += (view.tTheta - view.theta) * k;
      view.phi += (view.tPhi - view.phi) * k;
      view.radius += (view.tRadius - view.radius) * k;
    }

    camera.position.set(
      view.radius * Math.sin(view.phi) * Math.sin(view.theta),
      view.radius * Math.cos(view.phi),
      view.radius * Math.sin(view.phi) * Math.cos(view.theta)
    );
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    pointsMat.uniforms.uPixel.value = renderer.getPixelRatio();

    const t = reduceMotion ? 0 : performance.now() / 1000;
    const a = t * 0.16;
    const ex = Math.cos(a) * 1.52;
    const ez = Math.sin(a) * 1.0;
    sat.position.set(ex, ez * Math.sin(-0.36), ez * Math.cos(-0.36));
    satGlow.position.copy(sat.position);

    const pulse = 1 + Math.sin(t * 2.2) * 0.16;
    for (const ring of cityRings) {
      ring.scale.setScalar(pulse);
      ring.material.opacity = 0.45 + (1 - Math.sin(t * 2.2)) * 0.18;
    }
    halo.material.opacity = 0.30 + Math.sin(t * 0.7) * 0.03;

    renderer.render(scene, camera);

    if (onFrame) {
      const camDir = camera.position.clone().normalize();
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      onFrame(cityPos.map(pos => {
        const p = pos.clone().project(camera);
        return {
          visible: pos.clone().normalize().dot(camDir) > 0.12,
          x: (p.x * 0.5 + 0.5) * w,
          y: (-p.y * 0.5 + 0.5) * h
        };
      }));
    }
  }

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();
  animate();

  return {
    focusCity,
    // the city map covers the globe: stop rendering instead of drawing frames nobody sees
    pause(on) {
      cancelAnimationFrame(raf);
      if (!on) { clock.getDelta(); animate(); }
    },
    resumeOrbit() {
      flyTo({ theta: view.theta, phi: view.phi, radius: 3.95 });
      resumeAuto(1400);
    },
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      renderer.dispose();
    }
  };
}
