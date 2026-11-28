"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import SentinelTimeline from "@/components/SentinelTimeline";
import SeriesChart from "@/components/SeriesChart";
import StageSlider from "@/components/StageSlider";
import StateBadge from "@/components/StateBadge";
import { loadGrid, loadMeta, loadProjects, loadS2, loadSeries, useData } from "@/lib/data";
import { money, pct } from "@/lib/format";

const PixelHeatmap = dynamic(() => import("@/components/PixelHeatmap"), { ssr: false });

const LEGEND = [
  { color: "#b91c1c", label: "structure lost" },
  { color: "#3f4a5a", label: "as before" },
  { color: "#1d4ed8", label: "new structure" },
];

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const { data: projects, error } = useData(loadProjects);
  const { data: meta } = useData(loadMeta);
  const { data: grid } = useData(() => loadGrid(id), [id]);
  const { data: series } = useData(() => loadSeries(id), [id]);
  const { data: s2 } = useData(() => loadS2(id), [id]);
  const [monthIdx, setMonthIdx] = useState(0);
  const onChange = useCallback((i: number) => setMonthIdx(i), []);

  // Open on the most telling stage: rebuilt > construction > destroyed > last month.
  const feature = projects?.features.find((f) => f.properties.id === id);
  useEffect(() => {
    if (!grid || !feature) return;
    const ks = feature.properties.keyStages;
    const pick = ks.rebuilt ?? ks.construction ?? ks.destroyed;
    const idx = pick ? grid.months.indexOf(pick) : -1;
    setMonthIdx(idx >= 0 ? idx : grid.months.length - 1);
  }, [grid, feature]);

  if (error) return <p className="p-6 text-red-400">Could not load data: {error}</p>;
  if (!projects) return <p className="p-6 text-muted">Loading…</p>;
  if (!feature) return <p className="p-6">Project {id} not found. <Link href="/" className="underline">Back to map</Link></p>;
  const p = feature.properties;
  const eventMonth = meta?.context.eventDate.slice(0, 7) ?? "2022-02";

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl p-6">
        <Link href="/" className="text-sm text-muted hover:text-foreground">← Map</Link>
        <h1 className="mt-2 text-lg font-semibold leading-snug">{p.name}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted">
          <StateBadge state={p.state} />
          <span>{p.source} · {p.declaredStatus}</span>
          <span>risk {p.riskScore.toFixed(2)}</span>
          {meta?.mock ? <span className="text-amber-400">mock radar data</span> : <span className="text-emerald-400">real Copernicus data</span>}
        </div>

        <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_300px]">
          <section className="space-y-4">
            <div className={`grid gap-3 ${s2 ? "md:grid-cols-2" : ""}`}>
              {s2 && grid && (
                <div className="h-[420px] overflow-hidden rounded-lg border border-border">
                  <SentinelTimeline
                    timeline={s2}
                    month={grid.months[monthIdx]}
                    onPick={(m) => {
                      const i = grid.months.indexOf(m);
                      if (i >= 0) setMonthIdx(i);
                    }}
                  />
                </div>
              )}
              <div className="relative h-[420px] overflow-hidden rounded-lg border border-border">
                {grid ? <PixelHeatmap grid={grid} feature={feature} monthIdx={monthIdx} /> : <p className="p-6 text-muted">Loading radar grid…</p>}
                <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-2 py-0.5 font-mono text-xs">
                  Sentinel-1 radar · {grid?.months[monthIdx]}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
              <span>10 m Sentinel-1 pixels, change vs. pre-event baseline:</span>
              {LEGEND.map((l) => (
                <span key={l.label} className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm" style={{ background: l.color }} />
                  {l.label}
                </span>
              ))}
              <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border-2 border-white" /> building footprint</span>
            </div>
            {grid && <StageSlider months={grid.months} value={monthIdx} onChange={onChange} stages={p.keyStages} />}
          </section>

          <aside className="space-y-5 text-sm">
            <dl className="grid grid-cols-2 gap-4">
              <div><dt className="text-muted">Budget</dt><dd className="text-base">{money(p.budgetEur, p.currency)}</dd></div>
              <div><dt className="text-muted">Paid</dt><dd className="text-base">{money(p.paidEur, p.currency)}</dd>{p.paidNote && <dd className="text-xs text-muted">{p.paidNote}</dd>}</div>
              <div><dt className="text-muted">Plan says</dt><dd className="text-base">{pct(p.expectedProgress)}</dd></div>
              <div><dt className="text-muted">Satellite sees</dt><dd className="text-base">{pct(p.observedProgress)}</dd></div>
              <div><dt className="text-muted">Days w/o activity</dt><dd className="text-base">{p.state === "stabilised" ? "—" : p.daysNoActivity}</dd></div>
              <div><dt className="text-muted">Confidence</dt><dd className="text-base">{p.confidence}</dd></div>
            </dl>
            {p.confidenceReason && <p className="text-xs text-amber-400">{p.confidenceReason}</p>}
            <div>
              <h2 className="font-semibold">Evidence</h2>
              <ul className="mt-2 space-y-1">
                {p.evidence.map((e) => (
                  <li key={e.check} className="flex gap-2">
                    <span>{e.result === "confirms" ? "✅" : e.result === "contradicts" ? "⚠️" : "⬜"}</span>
                    <span>{e.check.replace("s1_asc", "Radar, ascending orbit").replace("s1_desc", "Radar, descending orbit")}
                      <span className="block text-xs text-muted">{e.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            {p.state === "none" && p.riskScore > 0.5 && (
              <Link href={`/inspect/${p.id}`} className="block w-full rounded-md bg-red-600 px-4 py-2 text-center font-medium text-white hover:bg-red-500">Send inspector</Link>
            )}
          </aside>
        </div>

        <section className="mt-8">
          <h2 className="text-sm font-semibold">Sentinel-1: building vs. surroundings (dB, monthly)</h2>
          {series && grid ? <SeriesChart series={series} currentMonth={grid.months[monthIdx]} eventMonth={eventMonth} /> : <p className="text-muted">Loading…</p>}
        </section>
      </div>
    </div>
  );
}
