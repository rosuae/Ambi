// Flat local projection around the footprint: fine for distances of a few km.
export type XY = [number, number];
const M_PER_DEG = (Math.PI / 180) * 6371000;

export function projector(ring: number[][]) {
  const lon0 = ring.reduce((s, c) => s + c[0], 0) / ring.length;
  const lat0 = ring.reduce((s, c) => s + c[1], 0) / ring.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  return {
    center: [lon0, lat0] as XY,
    toXY: (lon: number, lat: number): XY => [(lon - lon0) * k * M_PER_DEG, (lat - lat0) * M_PER_DEG],
  };
}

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
