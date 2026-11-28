import { loadData, fmtMoney } from './data.js';
import { createGlobe } from './globe.js';
import { buildChart, buildSparkline } from './chart.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const canvas = $('#scene');
const boot = $('#boot');
const bootStatus = $('#boot-status');
const marker = $('#city-marker');
const projectList = $('#project-list');
const queueList = $('#queue-list');
const transition = $('#transition');
const toast = $('#toast');
const views = $$('.view');
const navBtns = $$('.mission-nav button');

let projects = [];
let meta = null;
let selected = null;
let globe = null;
let currentView = 'orbit';
let busy = false;

let frames = [];
let stageIndex = 0;
let stageSide = 'a';

/* ---------------- helpers ---------------- */
const pad = n => String(n).padStart(2, '0');
const riskCls = v => v >= 0.6 ? 'bad' : v >= 0.15 ? 'warn' : 'ok';
const statusHTML = s => `<i></i>${s.label}`;

function animateNumber(el, to, suffix = '', decimals = 0, duration = 800) {
  const start = performance.now();
  const from = 0;
  function tick(t) {
    const p = Math.min(1, (t - start) / duration);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = (from + (to - from) * e).toFixed(decimals) + suffix;
    if (p < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function showToast(msg) {
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(showToast.t);
  showToast.t = setTimeout(() => toast.classList.remove('show'), 3200);
}

/* ---------------- boot ---------------- */
async function init() {
  try {
    const data = await loadData();
    projects = data.projects;
    meta = data.meta;
    selected = projects[0];
  } catch (err) {
    console.error(err);
    bootStatus.textContent = 'LINK FAILED — SERVE OVER HTTP';
    return;
  }

  renderProjectList();
  updateTelemetry(selected);

  globe = createGlobe(canvas, { lat: 50.0041, lon: 36.2302 }, onFrame);
  bindEvents();

  $('#project-count').textContent = pad(projects.length);
  document.querySelector('.city-label small').textContent = `${pad(projects.length)} PROJECTS`;

  try { await document.fonts.ready; } catch (_) {}
  bootStatus.textContent = 'SATELLITE LINK ESTABLISHED';

  const hash = location.hash.replace('#', '');
  if (hash === 'queue' || hash === 'detail') setView(hash);

  setTimeout(() => {
    boot.classList.add('is-done');
    document.body.classList.add('ready');
  }, 520);
}

function onFrame({ visible, x, y }) {
  marker.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  marker.classList.toggle('is-hidden', !visible);
}

/* ---------------- project list ---------------- */
function renderProjectList() {
  projectList.innerHTML = projects.map((p, i) => `
    <button class="project-row${p.id === selected.id ? ' is-active' : ''}" data-id="${p.id}">
      <span class="rank">${pad(i + 1)}</span>
      <span>
        <span class="name">${p.shortName}</span>
        <span class="sub">${p.source} / ${p.category || 'PROJECT'}</span>
      </span>
      <span class="side">
        <span class="status ${p.stateInfo.cls}">${statusHTML(p.stateInfo)}</span>
        <span class="risk">${p.risk}</span>
      </span>
    </button>`).join('');
}

function selectProject(p, focus = true) {
  selected = p;
  projectList.querySelectorAll('.project-row').forEach(row => {
    row.classList.toggle('is-active', row.dataset.id === p.id);
  });
  updateTelemetry(p);
  if (globe && focus) globe.focusCity();
  $('#hud-coords').textContent = `${p.city.toUpperCase()} ${p.lat.toFixed(4)}N ${p.lon.toFixed(4)}E`;
  document.title = `Ambi — ${p.shortName}`;
  if (currentView === 'detail') renderDetail(p);
}

function updateTelemetry(p) {
  $('#tele-name').textContent = p.shortName;
  $('#tele-address').textContent = p.address;
  const st = $('#tele-state');
  st.className = `status ${p.stateInfo.cls}`;
  st.innerHTML = statusHTML(p.stateInfo);
  $('#tele-risk').textContent = p.risk;
  $('#tele-paid').textContent = `${p.paidPct}%`;
  $('#tele-plan').textContent = `${p.planPct}%`;
  const obsCls = p.observedPct >= 80 ? 'green' : p.observedPct >= 30 ? 'amber' : 'red';
  const teleObs = $('#tele-obs');
  teleObs.className = `v ${obsCls}`;
  teleObs.textContent = `${p.observedPct}%`;
  $('#tele-days').textContent = `${p.daysNoActivity} D`;
  $('#tele-conf').textContent = String(p.confidence || '—').toUpperCase();
  $('#risk-fill').style.width = `${Math.round(p.riskScore * 100)}%`;
  $('#tele-spark').innerHTML = buildSparkline(p.series);
  $('#tele-source').textContent = `${p.source} / S1 / S2`;
}

/* ---------------- queue ---------------- */
function renderQueue() {
  queueList.innerHTML = projects.map((p, i) => `
    <button class="queue-row" style="--i:${i}" data-id="${p.id}">
      <span class="qrank">#${pad(i + 1)}</span>
      <span>
        <span class="qname">${p.shortName}</span>
        <span class="qaddr">${p.address}</span>
      </span>
      <span class="status ${p.stateInfo.cls}">${statusHTML(p.stateInfo)}</span>
      <span class="qmetric"><b>${p.daysNoActivity}</b><small>DAYS</small></span>
      <span class="qmetric"><b>${p.risk}</b><small>RISK</small></span>
      <span class="qbar"><i style="width:${Math.round(p.riskScore * 100)}%"></i></span>
      <span class="qopen">→</span>
    </button>`).join('');

  const priority = projects.filter(p => p.riskScore >= 0.5).length;
  const watch = projects.length - priority;
  $('#sum-priority').textContent = pad(priority);
  $('#sum-watch').textContent = pad(watch);
  $('#sum-risk').textContent = Math.max(...projects.map(p => p.riskScore)).toFixed(2);
}

/* ---------------- detail ---------------- */
function renderDetail(p) {
  $('#detail-id').textContent = p.id.toUpperCase();
  $('#detail-name').textContent = p.shortName;
  $('#detail-fullname').textContent = p.name;

  const st = p.stateInfo;
  const detailStatus = $('#detail-status');
  detailStatus.innerHTML = `<span class="status ${st.cls}">${statusHTML(st)}</span>`;

  $('#detail-risk').className = `status ${riskCls(p.riskScore)}`;
  $('#detail-risk').innerHTML = `<i></i>RISK ${p.risk}`;

  animateNumber($('#m-plan'), p.planPct, '%');
  const obsCls = p.observedPct >= 80 ? 'green' : p.observedPct >= 30 ? 'amber' : 'red';
  const mObs = $('#m-obs');
  mObs.className = `v ${obsCls}`;
  animateNumber(mObs, p.observedPct, '%');
  $('#m-budget').textContent = fmtMoney(p.budgetEur, p.currency);
  $('#m-paid').textContent = `${fmtMoney(p.paidEur, p.currency)} / ${p.paidPct}%`;
  $('#m-days').textContent = p.daysNoActivity;
  $('#m-conf').textContent = String(p.confidence || '—').toUpperCase();
  $('#confidence-note').textContent = p.confidenceReason || 'No confidence note.';
  $('#verdict-risk').textContent = `RISK ${p.risk}`;

  const verdict = $('.verdict-panel');
  const h3 = verdict.querySelector('h3');
  const copy = verdict.querySelector('.verdict-copy p');
  const action = $('#send-inspector');
  verdict.classList.remove('is-amber', 'is-green');
  action.classList.remove('is-amber', 'is-green');
  action.disabled = false;

  if (p.riskScore >= 0.5) {
    h3.textContent = 'SEND AN INSPECTOR';
    h3.style.color = 'var(--red)';
    copy.textContent = 'The register reports progress. The radar does not. This is a reason for a visit, not a finding of guilt.';
    action.textContent = 'QUEUE INSPECTION';
  } else if (p.state === 'construction') {
    verdict.classList.add('is-amber');
    h3.textContent = 'WATCH THE NEXT PASS';
    h3.style.color = 'var(--amber)';
    copy.textContent = 'The register says work is underway. The radar is mixed, so keep this project in the monthly cycle and revisit the evidence.';
    action.textContent = 'SCHEDULE REVIEW';
    action.classList.add('is-amber');
  } else {
    verdict.classList.add('is-green');
    h3.textContent = 'CONFIRMED REBUILT';
    h3.style.color = 'var(--green)';
    copy.textContent = 'Physical recovery is visible in the satellite record. Keep monitoring for re-strike or new damage.';
    action.textContent = 'KEEP MONITORING';
    action.classList.add('is-green');
  }

  $('#chart').innerHTML = buildChart(p.series, 1800, 190);

  frames = sampleFrames(p.frames, 12);
  stageIndex = frames.length - 1;
  renderFilmstrip();
  const range = $('#stage-range');
  range.max = String(Math.max(0, frames.length - 1));
  range.value = String(stageIndex);
  setStage(stageIndex, false);
  frames.forEach(f => { const im = new Image(); im.src = f.src; });

  document.body.classList.remove('detail-open');
  void document.body.offsetWidth;
  document.body.classList.add('detail-open');
}

function sampleFrames(list, n) {
  if (!list.length) return [];
  if (list.length <= n) return list;
  const out = [];
  for (let i = 0; i < n; i++) out.push(list[Math.round(i * (list.length - 1) / (n - 1))]);
  return out;
}

function renderFilmstrip() {
  const strip = $('#filmstrip');
  strip.innerHTML = frames.map((f, i) => `
    <button type="button" data-i="${i}" class="${i === stageIndex ? 'on' : ''}" aria-label="${f.date}">
      <img src="${f.src}" alt="">
    </button>`).join('');
}

function setStage(i, animate = true) {
  stageIndex = Math.max(0, Math.min(frames.length - 1, i));
  const frame = frames[stageIndex];
  if (!frame) return;
  $('#stage-date').textContent = frame.date || frame.month;
  $('#filmstrip').querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', j === stageIndex));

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

  next.src = frame.src;
  if (next.complete) swap();
  else next.onload = swap;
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
  transition.classList.add('on');

  setTimeout(() => {
    setView(name);
    setTimeout(() => {
      transition.classList.remove('on');
      busy = false;
    }, 80);
  }, 440);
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
  if (name !== 'detail') document.body.classList.remove('detail-open');
  history.replaceState(null, '', '#' + name);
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

  $('#city-marker').addEventListener('click', e => {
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
    const name = btn.dataset.nav;
    if (name === 'detail' && !selected) selected = projects[0];
    transitionTo(name, {
      x: window.innerWidth / 2,
      y: window.innerHeight - 40
    });
  }));

  $('#stage-range').addEventListener('input', e => setStage(Number(e.target.value)));
  $('#filmstrip').addEventListener('click', e => {
    const btn = e.target.closest('button[data-i]');
    if (!btn) return;
    setStage(Number(btn.dataset.i));
    $('#stage-range').value = btn.dataset.i;
  });

  $('#send-inspector').addEventListener('click', e => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    const label = selected.riskScore >= 0.5 ? 'INSPECTION QUEUED — FIELD TEAM NOTIFIED (SIMULATED)' : 'REVIEW SCHEDULED FOR THE NEXT PASS';
    showToast(label);
    const old = btn.textContent;
    btn.textContent = '✓ QUEUED';
    setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 3400);
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && currentView !== 'orbit') transitionTo('orbit');
    if (e.key === '1') transitionTo('orbit');
    if (e.key === '2') transitionTo('queue');
    if (e.key === '3') transitionTo('detail');
  });
}

init();
