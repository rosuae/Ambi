import { loadIndex, loadCase, loadFootprints, fmtMoney, STAGE_COLOR } from './data.js';
import { createBuildingView, releaseRenderer, centroid, projector } from './building.js';
import { createGlobe } from './globe.js';
import { buildChart, buildStages } from './chart.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const canvas = $('#scene');
const boot = $('#boot');
const bootStatus = $('#boot-status');
const markerLayer = $('#marker-layer');
const projectList = $('#project-list');
const queueList = $('#queue-list');
const transition = $('#transition');
const views = $$('.view');
const navBtns = $$('.mission-nav button');

let projects = [];
let registry = [];   // registry order: prev / next in the case file
let cities = [];
let city = null;        // city shown in the left panel
let queueCity = null;   // null = whole portfolio
let snapshotMonth = '';
let selected = null;
let globe = null;
let markers = [];
let currentView = 'orbit';
let busy = false;
let caseToken = 0;
const preloaded = new Set();

let frames = [];
let stageIndex = 0;
let stageSide = 'a';
let stageMode = 'photo'; // 'photo' | '3d', kept across case files
let building = null;      // live 3D view, disposed whenever it leaves the screen
let caseData = null;

/* ---------------- helpers ---------------- */
const pad = n => String(n).padStart(2, '0');
// same rule as the Next case page: send an inspector when state is none AND risk > 0.5
const needsVisit = p => p.state === 'none' && p.riskScore > 0.5;
const riskCls = p => (needsVisit(p) ? 'bad' : 'info');
const statusHTML = s => `<i></i>${s.label}`;
const orDash = (v, suffix = '') => (v == null ? '—' : `${v}${suffix}`);
const obsCls = v => v == null ? '' : v >= 80 ? 'green' : v >= 30 ? 'amber' : 'red';
const latLon = c => `${Math.abs(c.lat).toFixed(4)}${c.lat < 0 ? 'S' : 'N'} ${Math.abs(c.lon).toFixed(4)}${c.lon < 0 ? 'W' : 'E'}`;
const coords = c => latLon(c).replace(' ', ' / ');
const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

function animateNumber(el, to, suffix = '', decimals = 0, duration = 800) {
  cancelAnimationFrame(el._raf);
  if (to == null) { el.textContent = '—'; return; }
  const start = performance.now();
  function tick(t) {
    const p = Math.min(1, (t - start) / duration);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = (to * e).toFixed(decimals) + suffix;
    if (p < 1) el._raf = requestAnimationFrame(tick);
  }
  el._raf = requestAnimationFrame(tick);
}

/* ---------------- boot ---------------- */
async function init() {
  try {
    const data = await loadIndex();
    projects = data.projects;
    registry = data.registry;
    cities = data.cities;
    snapshotMonth = data.snapshotDate.slice(0, 7);
    $$('.snapshot').forEach(el => { el.textContent = data.snapshotDate; });
  } catch (err) {
    console.error(err);
    bootStatus.textContent = 'LINK FAILED — REGISTRY NOT FOUND';
    return;
  }
  if (!projects.length) { bootStatus.textContent = 'REGISTRY IS EMPTY'; return; }

  const [hash, hashId] = location.hash.slice(1).split('/'); // #detail/<id> deep link
  selected = projects.find(p => p.id === hashId) || projects[0];
  city = cities.find(c => c.name === selected.city);
  cities = [city, ...cities.filter(c => c !== city)]; // globe opens on the top-risk city
  renderMarkers();
  renderCity();
  updateTelemetry(selected);

  globe = createGlobe(canvas, cities, onFrame);
  bindEvents();

  try { await document.fonts.ready; } catch { /* fonts optional */ }
  bootStatus.textContent = 'SATELLITE LINK ESTABLISHED';

  if (hash === 'queue' || hash === 'detail') setView(hash);

  setTimeout(() => {
    boot.classList.add('is-done');
    document.body.classList.add('ready');
  }, 520);
}

function onFrame(points) {
  points.forEach(({ visible, x, y }, i) => {
    markers[i].style.transform = `translate3d(${x}px, ${y}px, 0)`;
    markers[i].classList.toggle('is-hidden', !visible);
  });
}

/* ---------------- globe markers: one per city ---------------- */
function renderMarkers() {
  // cities sit a few degrees apart: label the southmost below, western ones to the left
  const south = Math.min(...cities.map(c => c.lat));
  const midLon = cities.reduce((s, c) => s + c.lon, 0) / cities.length;
  const side = c => cities.length < 2 ? '' : cities.length > 2 && c.lat === south ? ' below' : c.lon < midLon ? ' flip' : '';
  markerLayer.innerHTML = cities.map(c => {
    const n = s => c.projects.filter(p => p.state === s).length;
    const mix = [['none', 'bad'], ['construction', 'warn'], ['stabilised', 'ok']]
      .filter(([s]) => n(s))
      .map(([s]) => `<span><i style="background:${c.projects.find(p => p.state === s).stateInfo.color}"></i>${n(s)}</span>`).join('');
    return `<button class="city-marker${side(c)}" type="button" data-city="${esc(c.name)}" aria-label="Open project queue for ${esc(c.name)}">
      <span class="ring r1"></span><span class="ring r2"></span><span class="dot"></span>
      <span class="city-label"><b>${esc(c.name.toUpperCase())}</b><small>${pad(c.projects.length)} PROJECTS</small><small class="mix">${mix}</small></span>
    </button>`;
  }).join('');
  markers = [...markerLayer.children];
}

/* ---------------- left panel: projects of one city ---------------- */
function renderCity() {
  $('#city-head').textContent = city.name.toUpperCase();
  $('#project-count').textContent = pad(city.projects.length);
  $('#city-name').textContent = `${city.name.toUpperCase()}, ${city.projects[0].country}`;
  $('#city-meta').textContent = coords(city);
  $('#city-sources').textContent = [...new Set(city.projects.map(p => p.source.split(' (')[0]))].join(' / ').toUpperCase();
  projectList.innerHTML = city.projects.map((p, i) => `
    <button class="project-row${p.id === selected.id ? ' is-active' : ''}" data-id="${p.id}">
      <span class="rank">${pad(i + 1)}</span>
      <span>
        <span class="name">${esc(p.shortName)}</span>
        <span class="sub">${esc(p.source)}</span>
      </span>
      <span class="side">
        <span class="status ${p.stateInfo.cls}">${statusHTML(p.stateInfo)}</span>
        <span class="risk">${p.risk}</span>
      </span>
    </button>`).join('');
}

function selectProject(p, focus = true) {
  selected = p;
  if (city.name !== p.city) { city = cities.find(c => c.name === p.city); renderCity(); }
  projectList.querySelectorAll('.project-row').forEach(row => {
    row.classList.toggle('is-active', row.dataset.id === p.id);
  });
  updateTelemetry(p);
  if (globe && focus) globe.focusCity(p);
  document.title = `Ambi — ${p.shortName}`;
}

function updateTelemetry(p) {
  $('#hud-coords').textContent = `${p.city.toUpperCase()} ${latLon(p)}`;
  $('#tele-name').textContent = p.shortName;
  $('#tele-address').textContent = `${p.city}, ${p.country} / ${p.source}`;
  const st = $('#tele-state');
  st.className = `status ${p.stateInfo.cls}`;
  st.innerHTML = statusHTML(p.stateInfo);
  $('#tele-risk').textContent = p.risk;
  $('#tele-paid').textContent = orDash(p.paidPct, '%');
  $('#tele-plan').textContent = orDash(p.planPct, '%');
  const teleObs = $('#tele-obs');
  teleObs.className = `v ${obsCls(p.observedPct)}`;
  teleObs.textContent = orDash(p.observedPct, '%');
  $('#tele-days').textContent = orDash(p.daysNoActivity, ' D');
  $('#tele-conf').textContent = String(p.confidence || '—').toUpperCase();
  $('#risk-fill').style.width = `${Math.round(p.riskScore * 100)}%`;
  $('#tele-spark').innerHTML = buildStages(p.keyStages, snapshotMonth);
  const a = p.assets || {};
  $('#tele-source').textContent = [p.source.split(' (')[0], (a.series || a.radar) && 'S1', a.s2 && 'S2'].filter(Boolean).join(' / ').toUpperCase();
}

/* ---------------- queue ---------------- */
function renderQueue() {
  const list = queueCity ? projects.filter(p => p.city === queueCity) : projects;
  $('#queue-city').textContent = queueCity ? queueCity.toUpperCase() : `${cities.length} CITIES`;
  queueList.innerHTML = list.map((p, i) => `
    <button class="queue-row" style="--i:${i}" data-id="${p.id}">
      <span class="qrank">#${pad(i + 1)}</span>
      <span>
        <span class="qname">${esc(p.shortName)}</span>
        <span class="qaddr">${esc(p.city)} / ${esc(p.source)}</span>
      </span>
      <span class="status ${p.stateInfo.cls}">${statusHTML(p.stateInfo)}</span>
      <span class="qmetric"><b>${orDash(p.daysNoActivity)}</b><small>DAYS</small></span>
      <span class="qmetric"><b>${p.risk}</b><small>RISK</small></span>
      <span class="qbar"><i style="width:${Math.round(p.riskScore * 100)}%"></i></span>
      <span class="qopen">→</span>
    </button>`).join('');

  const priority = list.filter(needsVisit).length;
  $('#sum-count').textContent = pad(list.length);
  $('#sum-priority').textContent = pad(priority);
  $('#sum-watch').textContent = pad(list.filter(p => p.state === 'construction').length);
  $('#sum-risk').textContent = Math.max(0, ...list.map(p => p.riskScore)).toFixed(2);
  $('#sum-visit').textContent = pad(priority);
}

/* ---------------- detail ---------------- */
const VERDICT = {
  none: ['', 'var(--red)', 'NO REBUILD SIGNAL', 'The satellite record shows no rebuilding activity. This is a reason for a visit, not a finding of guilt.'],
  construction: ['is-amber', 'var(--amber)', 'WATCH THE NEXT PASS', 'The satellite record shows work underway. Keep this project in the monthly cycle and revisit the evidence.'],
  stabilised: ['is-green', 'var(--green)', 'REBUILT', 'Physical recovery is visible in the satellite record. Keep monitoring for new damage.']
};

function renderDetail(entry) {
  // header + verdict from the index entry right away; numbers and imagery once the case file loads
  $('#detail-id').textContent = entry.id.toUpperCase();
  $('#detail-name').textContent = entry.shortName;
  $('#detail-fullname').textContent = entry.name;
  $('#detail-why').textContent = entry.showcaseReason ? `SATELLITE SAW: ${entry.showcaseReason}` : '';
  $('#detail-link').href = `/project/${encodeURIComponent(entry.id)}`;
  $('#send-inspector').href = `/inspect/${encodeURIComponent(entry.id)}`;
  $('#detail-status').innerHTML = `<span class="status ${entry.stateInfo.cls}">${statusHTML(entry.stateInfo)}</span>`;
  for (const id of ['#detail-risk', '#verdict-risk']) {
    $(id).className = `status ${riskCls(entry)}`;
    $(id).innerHTML = `<i></i>RISK ${entry.risk}`;
  }

  const [cls, color, title, copy] = VERDICT[entry.state] || VERDICT.none;
  const verdict = $('.verdict-panel');
  const action = $('#send-inspector');
  verdict.classList.remove('is-amber', 'is-green');
  action.classList.remove('is-amber', 'is-green');
  if (cls) { verdict.classList.add(cls); action.classList.add(cls); }
  const h3 = verdict.querySelector('h3');
  h3.textContent = needsVisit(entry) ? 'SEND AN INSPECTOR' : title;
  h3.style.color = color;
  verdict.querySelector('.verdict-copy p').textContent = copy;

  const n = registry.indexOf(entry);
  $('#case-pos').textContent = `${pad(n + 1)} / ${pad(registry.length)}`;
  closeBuilding();
  caseData = null;
  $('#stage-card').innerHTML = '';
  $('.mode-toggle [data-mode="3d"]').disabled = true;

  document.body.classList.remove('detail-open');
  void document.body.offsetWidth;
  document.body.classList.add('detail-open');

  // blank the previous case right away so B's header never sits over A's evidence
  for (const id of ['#m-plan', '#m-obs']) animateNumber($(id), null);
  for (const id of ['#m-budget', '#m-paid', '#m-days', '#m-conf']) $(id).textContent = '—';
  $('#confidence-note').textContent = '';
  $('#chart').innerHTML = '<div class="chart-empty">LOADING</div>';
  frames = [];
  renderFilmstrip();
  $('.imagery-panel').classList.remove('is-empty');
  for (const id of ['#stage-a', '#stage-b']) { $(id).onload = null; $(id).removeAttribute('src'); $(id).classList.remove('show'); }
  $('#stage-date').textContent = '—';

  const token = ++caseToken;
  loadCase(entry)
    .then(p => { if (token === caseToken) renderCase(p); })
    .catch(err => { console.error(err); $('#chart').innerHTML = '<div class="chart-empty">CASE FILE UNAVAILABLE</div>'; });
}

// phones get a narrow viewBox with bigger type; redrawn when the width crosses 600px
const phone = matchMedia('(max-width:600px)');
phone.addEventListener('change', () => { if (caseData) renderChart(caseData); });
function renderChart(p) {
  let chart = '';
  try { chart = buildChart(p.series, ...(phone.matches ? [400, 250] : [1800, 190]), p.keyStages, phone.matches ? 1.6 : 1); } catch (err) { console.warn(err); }
  $('#chart').innerHTML = chart || '<div class="chart-empty">NO SENTINEL-1 SERIES FOR THIS PROJECT</div>';
}

function renderCase(p) {
  animateNumber($('#m-plan'), p.planPct, '%');
  const mObs = $('#m-obs');
  mObs.className = `v ${obsCls(p.observedPct)}`;
  animateNumber(mObs, p.observedPct, '%');
  $('#m-budget').textContent = fmtMoney(p.budget, p.currency);
  $('#m-paid').textContent = p.paid ? `${fmtMoney(p.paid, p.currency)} / ${orDash(p.paidPct, '%')}` : '—';
  $('#m-days').textContent = orDash(p.daysNoActivity);
  $('#m-conf').textContent = String(p.confidence || '—').toUpperCase();
  $('#confidence-note').textContent = p.confidenceReason || '';

  renderChart(p);

  frames = pickFrames(p.frames, p.keyStages, 12);
  $('.imagery-panel').classList.toggle('is-empty', !frames.length);
  $('#imagery-tag').textContent = `10 M / ${p.boxM} M BOX`;
  // open on the first frame after the destruction when there is one, else the latest
  const after = p.keyStages?.destroyed ? frames.findIndex(f => f.month > p.keyStages.destroyed) : -1;
  stageIndex = after >= 0 ? after : frames.length - 1;
  caseData = p;
  renderStageCard(p);
  const no3d = !p.footprint || !p.heightProfile?.length || !frames.length;
  $('.mode-toggle [data-mode="3d"]').disabled = no3d;
  if (no3d && stageMode === '3d') setStageMode('photo');
  renderFilmstrip();
  const range = $('#stage-range');
  range.max = String(Math.max(0, frames.length - 1));
  range.value = String(stageIndex);
  setStage(stageIndex, false);
  if (stageMode === '3d') openBuilding();
  frames.forEach(f => { if (!preloaded.has(f.src)) { preloaded.add(f.src); new Image().src = f.src; } });
}

// Up to n frames: the first frame at/after each key stage, the latest, then evenly spaced.
function pickFrames(list, stages = {}, n = 12) {
  const tagged = list.map(f => ({ ...f, stage: null }));
  const idx = new Set(tagged.length ? [tagged.length - 1] : []);
  for (const [k, m] of Object.entries(stages)) {
    const i = tagged.findIndex(f => f.month >= m);
    if (i >= 0) { tagged[i].stage = k; idx.add(i); }
  }
  for (let k = 0; idx.size < n && k < n; k++) idx.add(Math.round(k * (tagged.length - 1) / (n - 1)));
  return [...idx].filter(i => i >= 0 && i < tagged.length).sort((a, b) => a - b).slice(-n).map(i => tagged[i]);
}

function renderFilmstrip() {
  $('#filmstrip').innerHTML = frames.map((f, i) => `
    <button type="button" data-i="${i}" class="${i === stageIndex ? 'on' : ''}" aria-label="${f.date}${f.stage ? ' ' + f.stage : ''}"
      ${f.stage ? `data-stage="${f.stage}" style="--stage:${STAGE_COLOR[f.stage]}"` : ''}>
      <img src="${f.src}" alt="">
    </button>`).join('');
}

function setStage(i, animate = true) {
  stageIndex = Math.max(0, Math.min(frames.length - 1, i));
  const frame = frames[stageIndex];
  if (!frame) return;
  $('#stage-date').textContent = `${frame.date || frame.month}${frame.stage ? ' / ' + frame.stage.toUpperCase() : ''}`;
  $('#filmstrip').querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', j === stageIndex));
  building?.setFrame(frame);

  const a = $('#stage-a');
  const b = $('#stage-b');
  const current = stageSide === 'a' ? a : b;
  const next = stageSide === 'a' ? b : a;

  const swap = () => {
    next.classList.add('show');
    current.classList.remove('show');
    stageSide = stageSide === 'a' ? 'b' : 'a';
  };

  if (!animate) {
    current.src = frame.src;
    current.classList.add('show');
    next.classList.remove('show');
    return;
  }

  next.onload = null;
  next.src = frame.src;
  if (next.complete) swap();
  else next.onload = () => { next.onload = null; swap(); };
}

function renderStageCard(p) {
  const list = Object.entries(p.keyStages || {}).filter(([, m]) => m).sort((a, b) => a[1].localeCompare(b[1]));
  $('#stage-card').innerHTML = list.map(([k, m]) =>
    `<button type="button" data-month="${m}" style="--stage:${STAGE_COLOR[k]}"><i></i>${k.toUpperCase()} <b>${m}</b></button>`).join('');
}

/* ---------------- 3D stage view ---------------- */
function setStageMode(mode) {
  stageMode = mode;
  $$('.mode-toggle button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  if (mode === '3d') openBuilding(); else closeBuilding();
}

async function openBuilding() {
  const p = caseData;
  if (!p?.footprint || !p.heightProfile?.length || !frames.length || building) return;
  let neighbours = [];
  try {
    const half = p.boxM / 2, proj = projector(...centroid(p.footprint));
    const inBox = pt => { const v = proj(pt); return Math.abs(v.x) < half && Math.abs(v.y) < half; };
    const points = g => (g.type === 'MultiPolygon' ? g.coordinates.flat(2) : g.coordinates.flat());
    neighbours = (await loadFootprints()).features
      .filter(f => f.properties.id !== p.id && points(f.geometry).some(inBox))
      .map(f => f.geometry);
  } catch (err) { console.warn(err); }
  if (caseData !== p || stageMode !== '3d' || building) return; // case or mode changed while loading
  building = createBuildingView($('#imagery'), { entry: p, footprint: p.footprint, profile: p.heightProfile, cells: p.cells, boxM: p.boxM, neighbours });
  $('.imagery-panel').classList.add('is-3d');
  building.setFrame(frames[stageIndex]);
}

function closeBuilding() {
  building?.dispose();
  building = null;
  $('.imagery-panel').classList.remove('is-3d');
}

function goCase(step) {
  const p = registry[(registry.indexOf(selected) + step + registry.length) % registry.length];
  selectProject(p, false);
  renderDetail(p);
  history.replaceState(null, '', '#detail/' + p.id);
}

/* ---------------- transitions ---------------- */
function transitionTo(name, origin) {
  if (busy) return;
  if (name === currentView) return;
  busy = true;
  const x = origin?.x ?? window.innerWidth / 2;
  const y = origin?.y ?? window.innerHeight / 2;
  transition.style.setProperty('--x', `${x}px`);
  transition.style.setProperty('--y', `${y}px`);
  // into the case file: the globe dives at the project first, the iris follows
  const lead = name === 'detail' && globe ? globe.focusCity(selected, 1.75) * (currentView === 'orbit' ? 0.45 : 0) : 0;
  setTimeout(() => transition.classList.add('on'), lead);

  setTimeout(() => {
    setView(name);
    setTimeout(() => {
      transition.classList.remove('on');
      busy = false;
    }, 80);
  }, 440 + lead);
}

function setView(name) {
  currentView = name;
  views.forEach(v => v.classList.toggle('is-active', v.dataset.view === name));
  navBtns.forEach(b => b.classList.toggle('on', b.dataset.nav === name));
  document.body.classList.toggle('mode-queue', name === 'queue');
  document.body.classList.toggle('mode-detail', name === 'detail');

  if (name === 'queue') renderQueue();
  if (name === 'detail' && selected) renderDetail(selected);
  if (name === 'orbit' && globe) globe.resumeOrbit();
  if (name !== 'detail') { document.body.classList.remove('detail-open'); closeBuilding(); releaseRenderer(); }
  history.replaceState(null, '', '#' + name + (name === 'detail' ? '/' + selected.id : ''));
}

function openDetail(p, originEl) {
  selectProject(p, true);
  const r = originEl?.getBoundingClientRect();
  transitionTo('detail', r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
}

/* ---------------- events ---------------- */
function bindEvents() {
  projectList.addEventListener('click', e => {
    const row = e.target.closest('.project-row');
    if (!row) return;
    const p = projects.find(x => x.id === row.dataset.id);
    if (p) selectProject(p);
  });

  $('#open-file').addEventListener('click', e => {
    openDetail(selected, e.currentTarget);
  });

  markerLayer.addEventListener('click', e => {
    const m = e.target.closest('.city-marker');
    if (!m) return;
    queueCity = m.dataset.city;
    const c = cities.find(x => x.name === queueCity);
    if (c !== city) selectProject(c.projects[0]);
    transitionTo('queue', { x: e.clientX, y: e.clientY });
  });

  queueList.addEventListener('click', e => {
    const row = e.target.closest('.queue-row');
    if (!row) return;
    const p = projects.find(x => x.id === row.dataset.id);
    if (p) openDetail(p, row);
  });

  $('#detail-back').addEventListener('click', e => {
    transitionTo('orbit', {
      x: e.currentTarget.getBoundingClientRect().left + 30,
      y: e.currentTarget.getBoundingClientRect().top + 15
    });
  });

  navBtns.forEach(btn => btn.addEventListener('click', () => {
    if (btn.dataset.nav === 'queue') queueCity = null;
    transitionTo(btn.dataset.nav, {
      x: window.innerWidth / 2,
      y: window.innerHeight - 40
    });
  }));

  $('.mode-toggle').addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (b && b.dataset.mode !== stageMode) setStageMode(b.dataset.mode);
  });
  $('#case-prev').addEventListener('click', () => goCase(-1));
  $('#case-next').addEventListener('click', () => goCase(1));
  $('#stage-card').addEventListener('click', e => {
    const b = e.target.closest('button[data-month]');
    if (!b) return;
    const i = frames.findIndex(f => f.month >= b.dataset.month);
    if (i < 0) return;
    setStage(i);
    $('#stage-range').value = String(i);
  });

  $('#stage-range').addEventListener('input', e => setStage(Number(e.target.value)));
  $('#filmstrip').addEventListener('click', e => {
    const btn = e.target.closest('button[data-i]');
    if (!btn) return;
    setStage(Number(btn.dataset.i));
    $('#stage-range').value = btn.dataset.i;
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && currentView !== 'orbit') transitionTo('orbit');
    if (e.key === '1') transitionTo('orbit');
    if (e.key === '2') { queueCity = null; transitionTo('queue'); }
    if (e.key === '3') transitionTo('detail');
  });
}

init();
