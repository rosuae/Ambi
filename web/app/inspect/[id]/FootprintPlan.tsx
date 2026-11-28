import { FAR_M, fmtDist, type XY } from "./geo";

const ASPECT = 4 / 3; // matches the aspect-[4/3] wrapper on the page

// Offline "mini map": the footprint drawn to scale in metres, plus the inspector's fix and its accuracy circle.
export default function FootprintPlan({ poly, fix, accuracyM, distanceM }: { poly: XY[]; fix?: XY; accuracyM?: number; distanceM?: number | null }) {
  const far = fix && distanceM != null && distanceM > FAR_M;
  const pts = fix && !far ? [...poly, fix] : poly;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = Math.max(15, Math.min(far ? 0 : accuracyM ?? 0, 80));
  let minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  let maxY = Math.max(...ys) + pad;
  let minY = Math.min(...ys) - pad - 0.12 * Math.max(maxX - minX, maxY - Math.min(...ys)); // free strip for the scale bar
  // Match the 4:3 box so corners (N, scale bar, arrow) sit at the visible edges.
  const grow = (maxY - minY) * ASPECT - (maxX - minX);
  if (grow > 0) [minX, maxX] = [minX - grow / 2, maxX + grow / 2];
  else [minY, maxY] = [minY + grow / ASPECT / 2, maxY - grow / ASPECT / 2];
  const w = maxX - minX, h = maxY - minY;
  const s = Math.max(w, h) / 100; // stroke unit: 1% of the view
  const bar = [10, 20, 50, 100, 200, 500].find((m) => m > w / 5) ?? 1000;
  const flip = (p: XY) => `${p[0]},${-p[1]}`; // SVG y grows down, north up
  // Off-screen fix: arrow from the view centre towards it (screen coordinates, so y flipped).
  const cx = (minX + maxX) / 2, cy = -(minY + maxY) / 2;
  const deg = fix ? (Math.atan2(-fix[1] - cy, fix[0] - cx) * 180) / Math.PI : 0;
  const rArrow = h / 2 - s * 8;

  return (
    <svg viewBox={`${minX} ${-maxY} ${w} ${h}`} className="h-full w-full" role="img"
        aria-label={fix && distanceM != null ? `Building footprint; you are ${fmtDist(distanceM)}` : "Building footprint"}>
        <polygon points={poly.map(flip).join(" ")} fill="#e6edf31a" stroke="#e6edf3" strokeWidth={s * 0.8} strokeLinejoin="round" />
        {fix && !far && accuracyM != null && (
          <circle cx={fix[0]} cy={-fix[1]} r={accuracyM} fill="#60a5fa22" stroke="#60a5fa" strokeWidth={s * 0.4} strokeDasharray={`${s * 1.5} ${s}`} />
        )}
        {fix && !far && <circle cx={fix[0]} cy={-fix[1]} r={s * 2} fill="#60a5fa" stroke="#0b0f14" strokeWidth={s * 0.8} />}
        {far && (
          <polygon transform={`translate(${cx} ${cy}) rotate(${deg}) translate(${rArrow} 0)`}
            points={`${s * 4},0 ${-s * 2},${-s * 3} ${-s * 2},${s * 3}`} fill="#60a5fa" />
        )}
        <g transform={`translate(${minX + s * 4} ${-minY - s * 5})`}>
          <line x1={0} x2={bar} stroke="#8b9bb0" strokeWidth={s * 0.6} />
          <text y={-s * 2} fontSize={s * 4.5} fill="#8b9bb0">{bar} m</text>
        </g>
        <text x={maxX - s * 4} y={-maxY + s * 7} fontSize={s * 4.5} fill="#8b9bb0" textAnchor="end">N ↑</text>
      </svg>
  );
}
