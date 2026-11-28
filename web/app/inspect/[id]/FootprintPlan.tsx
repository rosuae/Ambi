import type { XY } from "./geo";

// Offline "mini map": the footprint drawn to scale in metres, plus the inspector's fix and its accuracy circle.
export default function FootprintPlan({ poly, fix, accuracyM }: { poly: XY[]; fix?: XY; accuracyM?: number }) {
  const pts = fix ? [...poly, fix] : poly;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = Math.max(15, Math.min(accuracyM ?? 0, 80));
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  const maxY = Math.max(...ys) + pad;
  const w = maxX - minX;
  const minY = Math.min(...ys) - pad - 0.12 * Math.max(w, maxY - Math.min(...ys)); // free strip for the scale bar
  const h = maxY - minY;
  const s = Math.max(w, h) / 100; // stroke unit: 1% of the view
  const bar = [10, 20, 50, 100, 200, 500].find((m) => m > w / 5) ?? 1000;
  const flip = (p: XY) => `${p[0]},${-p[1]}`; // SVG y grows down, north up

  return (
    <svg viewBox={`${minX} ${-maxY} ${w} ${h}`} className="h-full w-full" role="img"
      aria-label={fix ? "Building footprint and your position" : "Building footprint"}>
      <polygon points={poly.map(flip).join(" ")} fill="#e6edf31a" stroke="#e6edf3" strokeWidth={s * 0.8} strokeLinejoin="round" />
      {fix && accuracyM != null && (
        <circle cx={fix[0]} cy={-fix[1]} r={accuracyM} fill="#60a5fa22" stroke="#60a5fa" strokeWidth={s * 0.4} strokeDasharray={`${s * 1.5} ${s}`} />
      )}
      {fix && <circle cx={fix[0]} cy={-fix[1]} r={s * 2} fill="#60a5fa" stroke="#0b0f14" strokeWidth={s * 0.8} />}
      <g transform={`translate(${minX + s * 4} ${-minY - s * 5})`}>
        <line x1={0} x2={bar} stroke="#8b9bb0" strokeWidth={s * 0.6} />
        <text y={-s * 2} fontSize={s * 4.5} fill="#8b9bb0">{bar} m</text>
      </g>
      <text x={maxX - s * 4} y={-maxY + s * 7} fontSize={s * 4.5} fill="#8b9bb0" textAnchor="end">N ↑</text>
    </svg>
  );
}
