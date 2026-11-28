"use client";

import { useState } from "react";
import DistrictMap, { LOSS_BINS, RECOVERED_COLOR, lossColor } from "@/components/DistrictMap";
import { loadDistrict, useData } from "@/lib/data";

export default function DistrictPage() {
  const { data, error } = useData(loadDistrict);
  const [highOnly, setHighOnly] = useState(true);
  const [selected, setSelected] = useState<{ id: number; click: number } | null>(null);
  const select = (id: number) => setSelected((s) => ({ id, click: (s?.click ?? 0) + 1 }));
  if (error) return <p className="p-6 text-red-400">Could not load the district scan: {error}. Run `python -m ambi.cli district-export`.</p>;
  if (!data) return <p className="p-6 text-muted">Loading…</p>;

  const [s, clusters] = data;
  const toggleHighOnly = (on: boolean) => {
    setHighOnly(on);
    const sel = clusters.features.find((f) => f.properties.id === selected?.id);
    if (on && sel?.properties.confidence !== "high") setSelected(null); // filter hides it
  };
  const rows = clusters.features
    .map((f) => f.properties)
    .filter((c) => !highOnly || c.confidence === "high")
    .sort((a, b) => a.loss_month.localeCompare(b.loss_month) || b.n_px - a.n_px);

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="order-2 flex min-h-0 flex-col gap-4 overflow-y-auto border-border p-5 md:order-1 md:w-[400px] md:border-r">
        <div>
          <h1 className="text-lg font-semibold leading-snug">{s.name}</h1>
          <p className="mt-1 text-sm text-muted">
            District scan: every 10 m Sentinel-1 pixel compared with its own pre-war year. Neighbouring pixels that lost
            their radar signal are grouped into clusters, roughly one building or yard each.
          </p>
        </div>

        <p role="note" className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          Research view, not validated. One {s.orbit === "asc" ? "ascending" : "descending"} orbit only, {s.months[0]} to {s.months[1]}. Most clusters are
          probably noise (seasons, vegetation, orbit mix); none of them has been checked on the ground.
        </p>

        <p className="text-sm">
          <strong>{s.clusters}</strong> clusters found, <strong>{s.highConfidence}</strong> high confidence,{" "}
          <strong>{s.recovered}</strong> with signal back.
        </p>

        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={highOnly} onChange={(e) => toggleHighOnly(e.target.checked)} className="accent-sky-400" />
          High confidence only
        </label>
        <p className="-mt-2 text-xs text-muted">
          High = signal lost within {s.rule.months} months of the event ({s.eventDate}), median drop of at least{" "}
          {Math.abs(s.rule.depthZ).toFixed(1)}σ below the pre-war mean, and compact (pixels fill at least{" "}
          {Math.round(s.rule.fill * 100)}% of their box). Everything else is low and drawn faint.
        </p>

        <div className="text-xs text-muted">
          <p className="mb-1.5">Year the signal was lost</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {LOSS_BINS.map((b) => (
              <span key={b.label} className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm" style={{ background: b.color }} /> {b.label}
              </span>
            ))}
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm border-2" style={{ borderColor: RECOVERED_COLOR }} /> signal back
            </span>
          </div>
        </div>

        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-border">
              <th className="py-2 pr-2 font-normal">Lost</th>
              <th className="py-2 pr-2 text-right font-normal">Drop (σ)</th>
              <th className="py-2 pr-2 text-right font-normal">Pixels</th>
              <th className="py-2 pr-2 font-normal">Signal back</th>
              <th className="py-2 font-normal">Confidence</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr
                key={c.id}
                onClick={() => select(c.id)}
                className={`cursor-pointer border-b border-border hover:bg-white/5 ${selected?.id === c.id ? "bg-white/10" : ""}`}
              >
                <td className="py-2 pr-2">
                  <button type="button" className="flex items-center gap-2 focus-visible:outline focus-visible:outline-sky-400">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: lossColor(c.loss_month) }} />
                    {c.loss_month}
                  </button>
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{(-c.loss_depth_z).toFixed(1)}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{c.n_px}</td>
                <td className="py-2 pr-2">{c.recovery_month ?? <span className="text-muted">no</span>}</td>
                <td className={`py-2 ${c.confidence === "high" ? "" : "text-muted"}`}>{c.confidence}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted">Click a row or a cluster on the map to zoom in. Imagery is context only; its date is unknown.</p>
      </aside>
      <div className="order-1 h-[50vh] min-h-0 md:order-2 md:h-auto md:flex-1">
        <DistrictMap clusters={clusters} bbox={s.bbox} highOnly={highOnly} selected={selected} onSelect={select} />
      </div>
    </div>
  );
}
