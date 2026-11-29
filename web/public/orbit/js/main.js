import { loadIndex, loadCase, loadFootprints, fmtMoney, needsVisit, esc, photoView, STAGE_COLOR, PHONE_MQ } from './data.js';
import { createBuildingView, releaseRenderer, centroid, projector } from './building.js';
import { createGlobe } from './globe.js';
import { createCityMap } from './citymap.js';
import { createMarkers } from './markers.js';
import { buildChart, buildStages, chartMonthAt, setChartCursor } from './chart.js';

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
let snapshotMonth = '';
let selected = null;
let globe = null;
let cityMap = null;
let mapTimer = 0;
let mapWanted = false; // orbit shows the city map at `selected` (else the globe overview); syncMap() applies it
let markers = null;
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
const statusHTML = s => `<i></i>${s.label}`;
const NOT_REG = 'REFERENCE · NOT IN A REGISTER';
const riskText = p => (p.registered ? `RISK ${p.risk}` : NOT_REG);
// key/value cells that apply to this project (data.js display rules); null values are left out
const cells = (list, cls = '') => list.filter(([, v]) => v != null)
  .map(([k, v, vc = '']) => `<div class="${cls}"><span class="k">${k}</span><span class="v ${vc}">${esc(v)}</span></div>`).join('');
const paidText = p => (p.paid == null ? null : p.paid === 0 ? 'NOTHING PAID' : `${fmtMoney(p.paid, p.currency)}${p.paidPct != null ? ` / ${p.paidPct}%` : ''}`);
// the first frame at or after month m (the last frame past the end): one rule for stage card and chart
const frameAt = m => { const i = frames.findIndex(f => f.month >= m); return i < 0 ? frames.length - 1 : i; };
const obsCls = v => v == null ? '' : v >= 80 ? 'green' : v >= 30 ? 'amber' : 'red';
const latLon = c => `${Math.abs(c.lat).toFixed(4)}${c.lat < 0 ? 'S' : 'N'} ${Math.abs(c.lon).toFixed(4)}${c.lon < 0 ? 'W' : 'E'}`;
const coords = c => latLon(c).replace(' ', ' / ');
// display only, the data keeps the full text: source without its note, long name without the short name or a trailing note
const srcName = p => p.source.split(' (')[0];
const fullName = p => {
  const n = p.name.replace(/\s*\([^)]*\)$/, '');
  const rest = n.slice(p.shortName.length);
  const strip = n.toUpperCase().startsWith(p.shortName.toUpperCase()) && /^($|[\s,—-])/.test(rest);
  return (strip ? rest.replace(/^[\s,—-]+/, '') : n) || p.name;
};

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
    bootStatus.textContent = 'REGISTRY NOT FOUND';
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
  cityMap = createCityMap($('#citymap'), projects, { onSelect: p => selectProject(p) });
  bindEvents();

  try { await document.fonts.ready; } catch { /* fonts optional */ }
  bootStatus.textContent = 'READY';

  if (hash === 'queue' || hash === 'detail') setView(hash);

  setTimeout(() => {
    boot.classList.add('is-done');
    document.body.classList.add('ready');
  }, 520);
}

const onFrame = (points, radius) => markers.update(points, radius);

/* ---------------- globe markers: one per city (js/markers.js) ---------------- */
function renderMarkers() {
  markers = createMarkers(markerLayer, cities, { surface: canvas, onPick: c => selectProject(c === city ? selected : c.projects[0]) });
  markers.setSelected(city.name);
}

/* ---------------- left panel: projects of one city ---------------- */
function renderCity() {
  $('#project-count').textContent = pad(city.projects.length);
  $('#city-name').textContent = `${city.name.toUpperCase()}, ${city.projects[0].country}`;
  $('#city-meta').textContent = coords(city);
  projectList.innerHTML = city.projects.map((p, i) => `
    <button class="project-row${p.id === selected.id ? ' is-active' : ''}" data-id="${p.id}">
      <span class="rank">${pad(i + 1)}</span>
      <span class="name">${esc(p.shortName)}</span>
      <span class="side">
        <span class="status ${p.stateInfo.cls}">${statusHTML(p.stateInfo)}</span>
        <span class="risk${p.registered ? '' : ' na'}">${riskText(p)}</span>
      </span>
    </button>`).join('');
}

function selectProject(p, focus = true) {
  selected = p;
  document.body.classList.remove('sheet-open'); // mobile-polish
  if (city.name !== p.city) { city = cities.find(c => c.name === p.city); renderCity(); markers.setSelected(city.name); }
  projectList.querySelectorAll('.project-row').forEach(row => {
    row.classList.toggle('is-active', row.dataset.id === p.id);
  });
  updateTelemetry(p);
  if (focus) mapWanted = true;
  if (globe) syncMap();
  document.title = `${p.shortName} · Ambi`;
}

/* ---------------- city map: the globe dive ends on the map ---------------- */
// The one place that moves globe and map, from view + selected + mapWanted. Returns the globe move in ms.
function syncMap(view = currentView) {
  clearTimeout(mapTimer);
  if (view === 'orbit' && !mapWanted) {
    if (cityMap.active) { cityMap.hide(); globe.pause(false); }
    globe.resumeOrbit();
    return 0;
  }
  if (cityMap.shown || (view === 'orbit' && cityMap.active)) { showMap(); return 0; } // the map flies (dimmed behind queue and file)
  if (cityMap.active) cityMap.hide(); // still loading: never pops up behind the queue or case file
  if (view === 'queue') return 0;
  const ms = globe.focusCity(selected, view === 'detail' ? 1.75 : 2.3);
  if (view === 'orbit') {
    cityMap.preload();
    mapTimer = setTimeout(showMap, Math.max(0, ms - 350)); // cross-fade over the end of the dive
  }
  return ms;
}
function showMap() {
  cityMap.show(selected).then(on => {
    if (on) globe.pause(true);
    else if (cityMap.failed) { // no WebGL or no vendor file: the globe carries on alone
      mapWanted = false;
      $('#detail-back').textContent = '← ORBIT';
      syncMap();
    }
  });
}

function updateTelemetry(p) {
  $('#hud-coords').textContent = `${p.city.toUpperCase()} ${latLon(p)}`;
  $('#tele-name').textContent = p.shortName;
  $('#tele-address').textContent = `${p.city}, ${p.country}`;
  const st = $('#tele-state');
  st.className = `status ${p.stateInfo.cls}`;
  st.innerHTML = statusHTML(p.stateInfo);
  const pc = v => (v == null ? null : `${v}%`);
  $('.tele-grid').innerHTML = cells([
    ['RISK', p.risk], ['PAID', p.registered ? (p.paidPct != null ? `${p.paidPct}%` : null) : null],
    ['REGISTER', p.registered ? pc(p.planPct) : NOT_REG, p.registered ? '' : 'na'],
    ['SATELLITE', pc(p.observedPct), obsCls(p.observedPct)],
    ['DAYS NO ACTIVITY', p.daysNoActivity],
    ['FOOTPRINT LOST', pc(p.lostPct)],
    ['SIGNAL QUALITY', p.signal]
  ]);
  $('#risk-fill').style.width = `${p.registered ? Math.round(p.riskScore * 100) : 0}%`;
  $('#tele-spark').innerHTML = buildStages(p.keyStages, snapshotMonth);
  const a = p.assets || {};
  $('#tele-source').textContent = [srcName(p), (a.series || a.radar) && 'S1', a.s2 && 'S2'].filter(Boolean).join(' / ').toUpperCase();
}

/* ---------------- queue ---------------- */
function renderQueue() {
  queueList.innerHTML = projects.map((p, i) => `
    <button class="queue-row" style="--i:${i}" data-id="${p.id}">
      <span class="qrank">#${pad(i + 1)}</span>
      <span>
        <span class="qname">${esc(p.shortName)}</span>
        <span class="qaddr">${esc(p.city)} / ${esc(srcName(p))}</span>
      </span>
      <span class="status ${p.stateInfo.cls}">${statusHTML(p.stateInfo)}</span>
      <span class="qmetric">${p.daysNoActivity == null ? '' : `<b>${p.daysNoActivity}</b><small>DAYS</small>`}</span>
      <span class="qmetric">${p.registered ? `<b>${p.risk}</b><small>RISK</small>` : `<small>${riskText(p)}</small>`}</span>
      <span class="qbar"><i style="width:${Math.round((p.registered ? p.riskScore : 0) * 100)}%"></i></span>
      <span class="qopen">→</span>
    </button>`).join('');

  const priority = projects.filter(needsVisit).length;
  $('#sum-count').textContent = pad(projects.length);
  $('#sum-priority').textContent = pad(priority);
  $('#sum-watch').textContent = pad(projects.filter(p => p.state === 'construction').length);
  $('#sum-risk').textContent = Math.max(0, ...projects.map(p => (p.registered ? p.riskScore : 0))).toFixed(2);
}

/* ---------------- detail ---------------- */
const VERDICT = {
  none: ['', 'var(--red)', 'NO REBUILDING SEEN', 'The satellite sees no rebuilding.'],
  construction: ['is-amber', 'var(--amber)', 'KEEP WATCHING', 'The satellite sees work underway. Check again after the next monthly pass.'],
  stabilised: ['is-green', 'var(--green)', 'REBUILT', 'The satellite sees the site rebuilt. No visit needed.'],
  disagree: ['is-amber', 'var(--amber)', 'SENSORS DISAGREE', 'Radar sees no rebuilding.'] // copy gets the photo month
};

function renderDetail(entry) {
  // header + verdict from the index entry right away; numbers and imagery once the case file loads
  $('#detail-id').textContent = entry.id.toUpperCase() + (entry.registered ? '' : ` · ${NOT_REG}`);
  $('#detail-name').textContent = entry.shortName;
  $('#detail-fullname').textContent = fullName(entry);
  $('#detail-fullname').title = entry.name;
  $('#detail-orig').textContent = entry.nameOriginal ? `${entry.country}: ${entry.nameOriginal}` : '';
  $('#detail-orig').title = entry.nameOriginal || '';
  $('#detail-why').textContent = entry.showcaseReason ? `RADAR: ${entry.showcaseReason.replace(/\s*\(radar\)$/, '')}` : '';
  $('#detail-status').innerHTML = `<span class="status ${entry.stateInfo.cls}">${statusHTML(entry.stateInfo)}</span>`;
  $('#detail-risk').className = `status ${entry.riskCls}`;
  $('#detail-risk').innerHTML = `<i></i>${riskText(entry)}`;

  const [cls, color, title, base] = VERDICT[entry.verdict] || VERDICT.none;
  const copy = entry.verdict === 'disagree' ? `${base} Photos show a new structure from ${entry.photoRebuilt}.` : base;
  const verdict = $('.verdict-panel');
  const action = $('#send-inspector');
  verdict.classList.remove('is-amber', 'is-green');
  action.classList.remove('is-amber', 'is-green');
  if (cls) { verdict.classList.add(cls); action.classList.add(cls); }
  const h3 = verdict.querySelector('h3');
  h3.textContent = needsVisit(entry) && entry.verdict !== 'disagree' ? 'SEND AN INSPECTOR' : title;
  h3.style.color = color;
  // the inspector line only where the risk rule asks for a visit (needsVisit), the reference note only off-register
  verdict.querySelector('.verdict-copy p').textContent = needsVisit(entry) ? `${copy} An inspector should check the site.`
    : !entry.registered && entry.state === 'none' ? `${copy} This is a reference case, not a register project.` : copy;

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
  $('#m-plan').closest('.metric-big').hidden = entry.planPct == null;
  // radar's number is not the final word when the photos disagree
  $('#m-obs').previousElementSibling.textContent = entry.photoFrom ? 'RADAR SEES' : 'SATELLITE SEES';
  $('.metric-rows').innerHTML = '';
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

// phones get a narrow viewBox with bigger type; redrawn when the phone layout switches
// (portrait ~4:3, landscape wide and short so it fits under the 70svh cap)
const phone = matchMedia(PHONE_MQ), land = matchMedia('(orientation:landscape)');
[phone, land].forEach(q => q.addEventListener('change', () => { if (caseData) { renderChart(caseData); setChartCursor($('#chart svg'), frames[stageIndex]?.month); } }));
function renderChart(p) {
  let chart = '';
  const size = !phone.matches ? [1800, 190] : land.matches ? [800, 280] : [400, 300];
  try { chart = buildChart(p.series, ...size, p.keyStages, phone.matches ? 1.6 : 1); } catch (err) { console.warn(err); }
  $('#chart').innerHTML = chart || '<div class="chart-empty">NO SENTINEL-1 SERIES FOR THIS PROJECT</div>';
}

function renderCase(p) {
  animateNumber($('#m-plan'), p.planPct, '%');
  const mObs = $('#m-obs');
  mObs.className = `v ${p.photoFrom ? 'amber' : obsCls(p.observedPct)}`;
  animateNumber(mObs, p.observedPct, '%');
  $('.metric-rows').innerHTML = cells([
    ['REGISTER', p.registered ? null : NOT_REG, 'na'],
    ['CONTRACT', p.budget ? fmtMoney(p.budget, p.currency) : null],
    ['PAID', p.registered ? paidText(p) : null],
    ['DAYS NO ACTIVITY', p.daysNoActivity],
    ['FOOTPRINT LOST', p.lostPct == null ? null : `${p.lostPct}%`],
    ['SIGNAL QUALITY', p.signal]
  ]);
  $('#confidence-note').textContent = p.confidenceReason ? `Signal quality: ${p.confidenceReason}` : '';

  renderChart(p);

  frames = pickFrames(p.frames, p.photoRebuilt ? { ...p.keyStages, photo: p.photoRebuilt } : p.keyStages, 12);
  $('.imagery-panel').classList.toggle('is-empty', !frames.length);
  $('#imagery-tag').textContent = `10 M / ${p.boxM} M BOX`;
  // open on the last frame before the disaster (the story then runs forward with the slider), else the first one
  const cut = p.keyStages?.destroyed;
  const before = cut ? frames.reduce((k, f, i) => (f.month < cut ? i : k), -1) : -1;
  stageIndex = Math.max(0, before);
  caseData = p;
  renderStageCard(p);
  const no3d = !p.footprint || !p.heightProfile?.length || !frames.length;
  $('.mode-toggle [data-mode="3d"]').disabled = no3d;
  if (no3d && stageMode === '3d') setStageMode('photo');
  renderFilmstrip();
  const range = $('#stage-range');
  range.max = String(Math.max(0, frames.length - 1));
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
  const photo = caseData?.photoRebuilt && frame.month >= caseData.photoRebuilt; // from the photo-rebuild frame on
  const tag = photo ? 'REBUILT (PHOTOS)' : frame.stage && frame.stage !== 'photo' ? frame.stage.toUpperCase() : '';
  $('#stage-date').textContent = `${frame.date || frame.month}${tag ? ' / ' + tag : ''}`;
  $('#stage-date').classList.toggle('photo', !!photo);
  const fs = $('#filmstrip');
  fs.querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', j === stageIndex));
  // mobile-polish: keep the active thumb in the sideways-scrolling strip; horizontal only, so scrubbing the chart never scrolls the page
  const on = fs.children[stageIndex];
  if (on && fs.scrollWidth > fs.clientWidth) fs.scrollLeft = on.offsetLeft - fs.offsetLeft - (fs.clientWidth - on.offsetWidth) / 2;
  $('#stage-range').value = String(stageIndex);
  setChartCursor($('#chart svg'), frame.month);
  const lost = $('#stage-card .lost');
  if (lost) lost.hidden = !(caseData?.keyStages?.destroyed && frame.month >= caseData.keyStages.destroyed) || photoView(caseData, frame.month);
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
    `<button type="button" data-month="${m}" style="--stage:${STAGE_COLOR[k]}"><i></i>${k.toUpperCase()} <b>${m}</b></button>`).join('') +
    (p.photoRebuilt ? `<button type="button" class="photo" data-month="${esc(p.photoRebuilt)}"><i></i>PHOTOS: REBUILT <b>${esc(p.photoRebuilt)}</b></button>` : '') +
    (p.lostPct != null && p.keyStages?.destroyed ? `<span class="lost" hidden><b>${p.lostPct}%</b> OF THE FOOTPRINT LOST</span>` : '');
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
  if (name === currentView) { if (globe) syncMap(); return; }
  busy = true;
  const x = origin?.x ?? window.innerWidth / 2;
  const y = origin?.y ?? window.innerHeight / 2;
  transition.style.setProperty('--x', `${x}px`);
  transition.style.setProperty('--y', `${y}px`);
  // into the case file: the globe dives at the project first, the iris follows
  const ms = globe ? syncMap(name) : 0; // sync now, so a dive timer never fires during the iris
  const lead = name === 'detail' && currentView === 'orbit' ? ms * 0.45 : 0;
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
  document.body.classList.remove('sheet-open'); // mobile-polish
  views.forEach(v => v.classList.toggle('is-active', v.dataset.view === name));
  navBtns.forEach(b => b.classList.toggle('on', b.dataset.nav === name));
  document.body.classList.toggle('mode-queue', name === 'queue');
  document.body.classList.toggle('mode-detail', name === 'detail');

  if (name === 'queue') renderQueue();
  if (name === 'detail' && selected) renderDetail(selected);
  if (name === 'detail') mapWanted = !cityMap.failed; // back from the case file lands on the city map
  if (globe) syncMap();
  if (name !== 'detail') { document.body.classList.remove('detail-open'); closeBuilding(); releaseRenderer(); }
  history.replaceState(null, '', '#' + name + (name === 'detail' ? '/' + selected.id : ''));
}

function openDetail(p, originEl) {
  selectProject(p, false);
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
  const toGlobe = () => { mapWanted = false; transitionTo('orbit'); };
  $('#map-back').addEventListener('click', toGlobe);
  // mobile-polish: on the phone city map the selected-project panel is a bottom sheet; its head expands / collapses it
  $('#telemetry .panel-head').addEventListener('click', () => {
    if (document.body.classList.contains('map-on') && phone.matches) document.body.classList.toggle('sheet-open');
  });

  $('#send-inspector').addEventListener('click', e => { e.preventDefault(); transitionTo('queue'); });

  navBtns.forEach(btn => btn.addEventListener('click', () => {
    if (btn.dataset.nav === 'orbit') mapWanted = false;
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
    if (frames.length) setStage(frameAt(b.dataset.month));
  });

  $('#stage-range').addEventListener('input', e => setStage(Number(e.target.value)));
  $('#filmstrip').addEventListener('click', e => {
    const btn = e.target.closest('button[data-i]');
    if (!btn) return;
    setStage(Number(btn.dataset.i));
  });
  // radar chart: click or drag picks the nearest frame month (same state as slider and filmstrip)
  const chartPick = e => {
    const m = chartMonthAt($('#chart svg'), e.clientX);
    if (m && frames.length && frameAt(m) !== stageIndex) setStage(frameAt(m));
  };
  $('#chart').addEventListener('pointerdown', e => { if (e.button !== 0 || !$('#chart svg')) return; e.currentTarget.setPointerCapture(e.pointerId); chartPick(e); });
  $('#chart').addEventListener('pointermove', e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) chartPick(e); });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if (currentView !== 'detail') mapWanted = false; transitionTo('orbit'); }
    if (e.key === '1') toGlobe();
    if (e.key === '2') transitionTo('queue');
    if (e.key === '3') transitionTo('detail');
    const arrow = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!arrow || e.target.closest('input, textarea, select')) return;
    // case file: ← → step the month, Shift+← → step the project; queue: ↑ ↓ move focus between rows (Enter opens)
    if (currentView === 'detail' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      if (e.shiftKey) goCase(arrow); else if (frames.length) setStage(stageIndex + arrow);
    } else if (currentView === 'queue' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const rows = [...queueList.children];
      rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(document.activeElement) + arrow))]?.focus();
    }
  });
}

init();
