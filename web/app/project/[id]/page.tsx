"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { Printer } from "lucide-react";
import AuditDetails from "@/components/AuditDetails";
import EvidencePanel from "@/components/EvidencePanel";
import SentinelTimeline from "@/components/SentinelTimeline";
import SeriesChart from "@/components/SeriesChart";
import StageSlider from "@/components/StageSlider";
import StateBadge from "@/components/StateBadge";
import { loadMeta, useData } from "@/lib/data";
import { daysNoActivity, inRegister, lostShare, money, needsVisit, NOT_IN_REGISTER, pct } from "@/lib/format";
import { getComposite, getGrid, getProject, getS2, getSeries } from "@/lib/registry";
import type { ProjectFeature, RegistryEntry } from "@/lib/types";

const PixelHeatmap = dynamic(() => import("@/components/PixelHeatmap"), { ssr: false });
const RadarComposite = dynamic(() => import("@/components/RadarComposite"), { ssr: false });

const LEGEND = [
  { color: "#b91c1c", label: "structure lost" },
  { color: "#3f4a5a", label: "as before" },
  { color: "#1d4ed8", label: "new structure" },
];

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const { data: rp, error } = useData(() => getProject(id), [id]); // null: not in the registry
  const entry = rp?.entry;
  const asset = <T,>(get: (e: RegistryEntry) => Promise<T | null>) => () => (entry ? get(entry) : Promise.resolve(null));
  const { data: meta } = useData(loadMeta);
  const { data: grid } = useData(asset(getGrid), [entry]);
  const { data: series } = useData(asset(getSeries), [entry]);
  const { data: s2 } = useData(asset(getS2), [entry]);
  const { data: composite } = useData(asset(getComposite), [entry]);
  // Slider months: the radar grid's, else whatever monthly data exists.
  const months = useMemo(
    () => grid?.months ?? series?.monthlyIndex.map((m) => m.month) ?? s2?.frames.map((f) => f.month) ?? [],
    [grid, series, s2],
  );
  const [monthIdx, setMonthIdx] = useState(0);
  const onChange = useCallback((i: number) => setMonthIdx(i), []);
  const [compositeFor, setCompositeFor] = useState<string | null>(null);
  const showComposite = !!composite && compositeFor === id; // resets when the project changes

  // PDF export = browser print to PDF (offline, no dependency). The page switches to the A4 report
  // layout (930 px at 75% zoom); the button waits so MapLibre and Recharts re-fit before printing.
  const [printing, setPrinting] = useState(false);
  const [printReq, setPrintReq] = useState(0);
  useEffect(() => {
    // Cmd/Ctrl+P: apply the report layout synchronously before the browser lays out the print.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  useEffect(() => {
    if (!printReq) return;
    const t = setTimeout(() => {
      window.print();
      setPrinting(false); // also restores the layout if afterprint never fires
    }, 800);
    return () => clearTimeout(t);
  }, [printReq]);

  const feature = useMemo<ProjectFeature | undefined>(
    () => (rp ? { type: "Feature", geometry: rp.footprint, properties: rp.project } : undefined),
    [rp],
  );
  // Open on the most telling stage: rebuilt > construction > destroyed > last month.
  useEffect(() => {
    if (!months.length || !feature) return;
    const ks = feature.properties.keyStages;
    const pick = ks.rebuilt ?? ks.construction ?? ks.destroyed;
    const idx = pick ? months.indexOf(pick) : -1;
    setMonthIdx(idx >= 0 ? idx : months.length - 1);
  }, [months, feature]);

  if (error) return <p className="p-6 text-red-400">Could not load data: {error}</p>;
  if (rp === null) return <p className="p-6">Project {id} not found. <Link href="/map" className="underline">Back to map</Link></p>;
  if (!feature || !entry) return <p className="p-6 text-muted">Loading…</p>;
  const p = feature.properties;
  const eventMonth = meta?.context.eventDate.slice(0, 7) ?? "2022-02";
  const registered = inRegister(entry);
  const days = daysNoActivity(entry);
  const lost = lostShare(entry);
  const month = months[monthIdx];
  const lostNow = lost !== null && !!p.keyStages.destroyed && !!month && month >= p.keyStages.destroyed;

  return (
    <div className="h-full overflow-y-auto print:h-auto print:overflow-visible">
      <div className={`mx-auto ${printing ? "w-[930px] py-6 print:py-0 print:[zoom:0.75]" : "max-w-7xl p-6"}`}>
        <div className="flex items-center justify-between print:hidden">
          <Link href="/map" className="text-sm text-muted hover:text-foreground">← Map</Link>
          <button onClick={() => { setPrinting(true); setPrintReq((n) => n + 1); }} className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-muted hover:text-foreground">
            <Printer size={14} aria-hidden /> Export PDF
          </button>
        </div>
        <p className="hidden text-xs text-muted print:block">Ambi satellite verification report · generated {new Date().toLocaleDateString("en-CA")}</p>
        <h1 className="mt-2 text-lg font-semibold leading-snug">{p.name}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted">
          <StateBadge state={p.state} />
          <span>{p.source} · {p.declaredStatus}</span>
          {registered ? <span className={needsVisit(entry) ? "text-red-400" : undefined}>risk {p.riskScore.toFixed(2)}</span> : <span>{NOT_IN_REGISTER.toLowerCase()}</span>}
          {meta?.mock ? <span className="text-amber-400">mock radar data</span> : <span className="text-emerald-400">real Copernicus data</span>}
        </div>
        {p.showcaseReason && <p className="mt-1.5 text-sm text-muted">Satellite saw: <span className="text-foreground">{p.showcaseReason}</span></p>}

        <div className={`grid ${printing ? "mt-4 gap-4" : "mt-6 gap-6 xl:grid-cols-[1fr_300px]"}`}>
          <section className="space-y-4">
            <div className={`grid gap-3 ${s2 ? "md:grid-cols-2" : ""}`}>
              {s2 && (
                <div className={`${printing ? "h-[300px]" : "h-[420px]"} overflow-hidden rounded-lg border border-border print:text-white print:[&>div>div:last-child]:hidden`}>
                  <SentinelTimeline
                    timeline={s2}
                    month={months[monthIdx]}
                    onPick={(m) => {
                      const i = months.indexOf(m);
                      if (i >= 0) setMonthIdx(i);
                    }}
                  />
                </div>
              )}
              <div className={`relative ${printing ? "h-[300px]" : "h-[420px]"} overflow-hidden rounded-lg border border-border`}>
                {showComposite ? (
                  <RadarComposite composite={composite} feature={feature} fitKey={printing} />
                ) : grid ? (
                  <PixelHeatmap grid={grid} feature={feature} monthIdx={monthIdx} fitKey={printing} />
                ) : entry.assets.grid ? (
                  <p className="p-6 text-muted">Loading radar grid…</p>
                ) : (
                  <p className="p-6 text-muted">No radar data for this building.</p>
                )}
                <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-2 py-0.5 font-mono text-xs text-white">
                  Sentinel-1 radar · {showComposite ? "colour composite" : months[monthIdx]}
                </span>
                {lostNow && (
                  <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/70 px-2 py-0.5 font-mono text-xs text-white">
                    <b className="text-red-400">{pct(lost)}</b> of the footprint lost
                  </span>
                )}
                {composite && (
                  <div className="absolute left-2 top-9 flex rounded-md bg-black/70 p-0.5 text-xs print:hidden">
                    {[false, true].map((c) => (
                      <button
                        key={String(c)}
                        aria-pressed={showComposite === c}
                        onClick={() => setCompositeFor(c ? id : null)}
                        className={`rounded px-2 py-0.5 ${showComposite === c ? "bg-white text-black" : "text-white/80 hover:text-white"}`}
                      >
                        {c ? "Colour composite" : "Pixels"}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {showComposite ? (
              <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
                <span>Radar brightness per month, one month per colour channel:</span>
                {(["r", "g", "b"] as const).map((k) => (
                  <span key={k} className="flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded-sm" style={{ background: { r: "#ff0000", g: "#00ff00", b: "#0000ff" }[k] }} />
                    {composite.months[k]}
                  </span>
                ))}
                <span className="basis-full">{composite.note}</span>
              </div>
            ) : (
            <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
              <span>10 m Sentinel-1 pixels, change vs. pre-event baseline:</span>
              {LEGEND.map((l) => (
                <span key={l.label} className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm" style={{ background: l.color }} />
                  {l.label}
                </span>
              ))}
              <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border-2 border-white print:border-black" /> building footprint</span>
              {!entry.assets.s2 && <span className="basis-full">No Sentinel-2 frames for this building.</span>}
            </div>
            )}
            {months.length > 0 && !printing && <StageSlider months={months} value={monthIdx} onChange={onChange} stages={p.keyStages} />}
          </section>

          <aside className={`text-sm ${printing ? "grid grid-cols-2 gap-6" : "space-y-5"}`}>
            <div className="space-y-3">
            <dl className={`grid gap-4 ${printing ? "grid-cols-3" : "grid-cols-2"}`}>
              {registered ? (
                <>
                  {p.budgetEur > 0 && <div><dt className="text-muted">Budget</dt><dd className="text-base">{money(p.budgetEur, p.currency)}</dd></div>}
                  <div><dt className="text-muted">Paid</dt><dd className="text-base">{p.paidEur ? money(p.paidEur, p.currency) : "Nothing paid"}</dd>{p.paidNote && <dd className="text-xs text-muted">{p.paidNote}</dd>}</div>
                  {entry.expectedProgress !== null && <div><dt className="text-muted">Plan says</dt><dd className="text-base">{pct(entry.expectedProgress)}</dd></div>}
                </>
              ) : (
                <div className="col-span-2"><dt className="text-muted">Register</dt><dd className="text-base">{NOT_IN_REGISTER}</dd></div>
              )}
              <div><dt className="text-muted">Satellite sees</dt><dd className="text-base">{pct(p.observedProgress)}</dd></div>
              {days !== null && <div><dt className="text-muted">Days w/o activity</dt><dd className="text-base">{days}</dd></div>}
              {lost !== null && <div><dt className="text-muted">Footprint lost</dt><dd className="text-base">{pct(lost)}</dd></div>}
            </dl>
            {needsVisit(entry) && (
              <Link href={`/inspect/${p.id}`} className="block w-full rounded-md bg-red-600 px-4 py-2 text-center font-medium text-white hover:bg-red-500 print:hidden">Send inspector</Link>
            )}
            </div>
            <EvidencePanel project={p} s2Frames={s2?.frames.length} />
          </aside>
        </div>

        <section className={printing ? "mt-4 break-inside-avoid" : "mt-8"}>
          <h2 className="text-sm font-semibold">Sentinel-1: building vs. surroundings (dB, monthly)</h2>
          {series ? <SeriesChart series={series} currentMonth={months[monthIdx]} eventMonth={eventMonth} onPick={(m) => { const i = months.indexOf(m); if (i >= 0) setMonthIdx(i); }} /> : entry.assets.series ? <p className="text-muted">Loading…</p> : <p className="text-muted">No radar data for this building.</p>}
        </section>
        <div className={printing ? "mt-4" : "mt-8"}>
          <AuditDetails project={p} meta={meta ?? null} />
        </div>
      </div>
    </div>
  );
}
