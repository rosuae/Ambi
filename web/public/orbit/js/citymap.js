// City map under the orbit panels: MapLibre (vendored, loaded on first use), satellite basemap, every registry
// footprint extruded and coloured by its latest stage. The map owns its camera; main.js only says show / hide.
import { loadCase, loadFootprints, STAGE_COLOR } from './data.js';
import { FALLBACK_HEIGHT_M } from './building.js';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const STAGES = ['before', 'destroyed', 'construction', 'rebuilt'];
const FADE_MS = 700; // matches #citymap opacity transition in style.css
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Inline style: the background layer always draws, so footprints stay visible when the Esri tiles fail (offline).
// Dark grey streets at city zoom, imagery takes over for the close-up.
const STYLE = {
  version: 8,
  sources: {
    dark: { type: 'raster', tiles: [`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom: 15,
      attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors' },
    imagery: { type: 'raster', tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom: 19,
      attribution: 'Esri, Maxar, Earthstar Geographics (imagery date unknown, context only)' }
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#040B18' } },
    { id: 'dark', type: 'raster', source: 'dark', maxzoom: 14 },
    { id: 'imagery', type: 'raster', source: 'imagery', minzoom: 12,
      paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0, 14, 0.85], 'raster-saturation': -0.35 } }
  ]
};

// latest stage reached by the snapshot: last heightProfile point, else the latest key stage
const latest = (p, profile) => profile?.at(-1) ?? { h: 1, stage: STAGES.filter(s => p.keyStages?.[s]).pop() || 'before' };

export function createCityMap(el, projects, { onSelect }) {
  let map = null;
  let loading = null;
  let active = false;   // wanted on screen (set before the library has loaded)
  let target = null;    // project the camera is heading to
  let failed = false;   // no WebGL or no vendor file: not retried

  // one attempt per page: the promise (and a failure) is kept
  const load = () => (loading ||= (async () => {
    document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/orbit/vendor/maplibre-gl.css' }));
    const [ml, fp, cases] = await Promise.all([
      import('/orbit/vendor/maplibre-gl.mjs'),
      loadFootprints().catch(err => { console.warn(err); return { features: [] }; }),
      Promise.all(projects.map(p => loadCase(p).catch(() => null)))
    ]);
    ml.setWorkerUrl('/maplibre-gl-worker.mjs'); // v6 does not inline its worker (copied by npm postinstall)
    const props = new Map(projects.map((p, i) => {
      const q = latest(p, cases[i]?.heightProfile);
      return [p.id, { id: p.id, color: STAGE_COLOR[q.stage] || STAGE_COLOR.before, h: q.h * (p.heightM ?? FALLBACK_HEIGHT_M) }];
    }));
    const features = fp.features.filter(f => props.has(f.properties.id)).map(f => ({ ...f, properties: props.get(f.properties.id) }));
    const dots = projects.map(p => ({ type: 'Feature', properties: props.get(p.id), geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }));

    const m = new ml.Map({ container: el, style: STYLE, center: [projects[0].lon, projects[0].lat], zoom: 9, attributionControl: { compact: true } });
    // tile failures (offline) are expected: the dark background carries the footprints. If tiles fail before any
    // loaded, drop the basemap so the browser stops retrying. shortcut: a flaky first tile also drops it, until reload
    let tilesOk = false;
    m.on('data', e => { if (e.tile && STYLE.sources[e.sourceId]) tilesOk = true; });
    m.on('error', e => {
      if (!STYLE.sources[e.sourceId]) console.warn(e.error || e);
      else if (!tilesOk) for (const id of ['dark', 'imagery']) m.setLayoutProperty(id, 'visibility', 'none');
    });
    await new Promise(r => m.on('load', r));
    const attrib = el.querySelector('.maplibregl-ctrl-attrib'); // compact starts expanded: start as the (i) button
    attrib?.removeAttribute('open'); attrib?.classList.remove('maplibregl-compact-show');
    m.addSource('fp', { type: 'geojson', data: { type: 'FeatureCollection', features } });
    m.addSource('dots', { type: 'geojson', data: { type: 'FeatureCollection', features: dots } });
    m.addLayer({ id: 'halo', type: 'line', source: 'fp', filter: ['==', ['get', 'id'], ''],
      paint: { 'line-color': '#8CC2FF', 'line-width': 6, 'line-blur': 4 } });
    m.addLayer({ id: 'extrude', type: 'fill-extrusion', source: 'fp',
      paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.9 } });
    // footprints are specks at city zoom: a dot per project keeps them findable
    m.addLayer({ id: 'dots', type: 'circle', source: 'dots', maxzoom: 15,
      paint: { 'circle-color': ['get', 'color'], 'circle-radius': 6, 'circle-stroke-color': '#E8F0FF', 'circle-stroke-width': 1.5 } });
    const hit = ['extrude', 'dots']; // one listener on both layers: overlapping hits select once
    m.on('click', hit, e => { const p = projects.find(q => q.id === e.features[0]?.properties.id); if (p) onSelect(p); });
    m.on('mouseenter', hit, () => { m.getCanvas().style.cursor = 'pointer'; });
    m.on('mouseleave', hit, () => { m.getCanvas().style.cursor = ''; });
    map = m;
  })().catch(err => { failed = true; throw err; }));

  const flyTo = p => {
    map.setFilter('halo', ['==', ['get', 'id'], p.id]);
    // flyTo jumps by itself under prefers-reduced-motion; a far city gets MapLibre's zoom-out arc
    map.flyTo({ center: [p.lon, p.lat], zoom: 17, pitch: 60, bearing: -20, duration: 1600 });
  };

  return {
    get active() { return active; },              // wanted: on screen or loading
    get shown() { return el.classList.contains('on'); },
    get failed() { return failed; },
    preload() { load().catch(() => {}); }, // start fetching during the globe dive
    // resolves true once the map is on screen (false if hide() came first or loading failed)
    async show(p) {
      target = p;
      active = true;
      try { await load(); } catch (err) { console.warn('city map unavailable, staying on the globe:', err); active = false; return false; }
      if (!active || target !== p) return false;
      if (!el.classList.contains('on')) { // coming from the globe: start at city scale, then dive
        map.jumpTo({ center: [p.lon, p.lat], zoom: 12.5, pitch: 0, bearing: 0 });
        map.resize();
        el.classList.add('on');
        document.body.classList.add('map-on');
      }
      flyTo(p);
      await new Promise(r => setTimeout(r, reduceMotion ? 0 : FADE_MS));
      return active && target === p;
    },
    hide() {
      active = false;
      el.classList.remove('on');
      document.body.classList.remove('map-on', 'sheet-open');
      map?.easeTo({ zoom: 12, pitch: 0, bearing: 0, duration: FADE_MS });
    }
  };
}
