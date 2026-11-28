// Flat local projection around the footprint: fine for distances of a few km.
export type XY = [number, number];
const M_PER_DEG = (Math.PI / 180) * 6371000;

export function projector(ring: number[][]) {
  const open = ring.slice(0, -1); // GeoJSON rings repeat the first vertex at the end
  const lon0 = open.reduce((s, c) => s + c[0], 0) / open.length;
  const lat0 = open.reduce((s, c) => s + c[1], 0) / open.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  return {
    toXY: (lon: number, lat: number): XY => [(lon - lon0) * k * M_PER_DEG, (lat - lat0) * M_PER_DEG],
    toLonLat: ([x, y]: XY): XY => [lon0 + x / (k * M_PER_DEG), lat0 + y / M_PER_DEG],
  };
}

export const FAR_M = 500; // beyond this the plan keeps the footprint view and points an arrow at the fix

export const fmtDist = (m: number) =>
  m === 0 ? "inside the footprint" : `${m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`} from the footprint`;

function inside([x, y]: XY, poly: XY[]) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function segDist([px, py]: XY, [ax, ay]: XY, [bx, by]: XY) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Metres from the footprint edge; 0 when the point is inside. */
export function distanceToFootprint(p: XY, poly: XY[]) {
  if (inside(p, poly)) return 0;
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
}

/** A point guaranteed inside the polygon: the vertex mean if inside, else the middle of the first span on the mid-height scanline. */
export function insidePoint(poly: XY[]): XY {
  const c: XY = [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
  if (inside(c, poly)) return c;
  const ys = poly.map((p) => p[1]);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2 + 1e-6; // nudge off vertices
  const xs: number[] = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
  }
  xs.sort((a, b) => a - b);
  return [(xs[0] + xs[1]) / 2, y];
}
