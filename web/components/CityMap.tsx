"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import ProjectCard from "@/components/ProjectCard";
import StageSlider from "@/components/StageSlider";
import { useData } from "@/lib/data";
import { STAGE_COLOR, STAGE_LABEL } from "@/lib/format";
import { FALLBACK_HEIGHT_M, stageAt } from "@/lib/height";
import { getFootprints, getProject } from "@/lib/registry";
import type { HeightPoint, RegistryEntry, Stage } from "@/lib/types";

const ProjectMap = dynamic(() => import("@/components/ProjectMap"), { ssr: false });

/** City map with a 2D/3D switch; in 3D buildings rise and recolour by stage as the month slider moves. */
type Props = {
  projects: RegistryEntry[];
  is3d: boolean;
  onMode: (is3d: boolean) => void;
  selected: string | null; // 3D only: the building the camera flies to and the card shows
  onSelect: (id: string | null) => void;
};

export default function CityMap({ projects, is3d, onMode, selected, onSelect }: Props) {
  // Polygons are optional: if the file fails or lacks an id, the map still draws dots from the index.
  const { data: footprints, error: fpError } = useData(getFootprints);
  const missing = footprints ? projects.filter((p) => !footprints.features.some((f) => f.properties.id === p.id)).length : 0;
  const [pickedCity, setCity] = useState<string | null>(null);
  const [wanted, setWanted] = useState(false); // height profiles load lazily, on the first switch to 3D
  const [mi, setMi] = useState<number | null>(null);
  const { data: profiles } = useData(
    () => (wanted ? Promise.all(projects.map((p) => getProject(p.id).then((d) => d?.heightProfile ?? [], () => []))) : Promise.resolve(null)),
    [projects, wanted],
  );

  // The pipeline's heightProfile (registry detail) on the union month axis; months outside a
  // project's profile hold its first/last value. No profile: full height, colour from keyStages.
  const { months, curves } = useMemo(() => {
    const months = [...new Set(profiles?.flatMap((hp) => hp.map((p) => p.month)))].sort();
    const curves = projects.map((p, i) => {
      const hp = profiles?.[i] ?? [];
      const byMonth = new Map(hp.map((q) => [q.month, q]));
      return months.map((m): HeightPoint | null =>
        !hp.length ? null : (byMonth.get(m) ?? (m < hp[0].month ? hp[0] : m > hp.at(-1)!.month ? hp.at(-1)! : null)));
    });
    return { months, curves };
  }, [projects, profiles]);

  // 3D fits one city (the projects span several, so an all-cities fit makes buildings invisible).
  // Default: a city with a destroyed-then-rebuilding project (the demo story), fewest projects and
  // smallest extent first so the buildings fill the view; else the most compact city.
  const { cities, defaultCity } = useMemo(() => {
    const byCity = Map.groupBy(projects, (p) => p.city);
    const cities = [...byCity.keys()].sort((a, b) => byCity.get(b)!.length - byCity.get(a)!.length);
    const span = (ps: RegistryEntry[]) =>
      Math.max(...ps.map((p) => p.lon)) - Math.min(...ps.map((p) => p.lon)) + Math.max(...ps.map((p) => p.lat)) - Math.min(...ps.map((p) => p.lat));
    const compact = [...cities].sort((a, b) => byCity.get(a)!.length - byCity.get(b)!.length || span(byCity.get(a)!) - span(byCity.get(b)!));
    const story = (c: string) => byCity.get(c)!.some((p) => p.keyStages.destroyed && (p.keyStages.construction || p.keyStages.rebuilt));
    return { cities, defaultCity: compact.find(story) ?? compact[0] };
  }, [projects]);
  const sel = projects.find((p) => p.id === selected) ?? null;
  // A newly picked building takes the city tabs to its city and reopens the slider on its month.
  // Adjusted during render (not in an effect), so the map never draws the in-between state.
  // Closing the card keeps city and month.
  const [prevSel, setPrevSel] = useState(selected);
  if (selected !== prevSel) {
    setPrevSel(selected);
    if (sel) {
      setCity(sel.city);
      setMi(null);
    }
  }
  const city = pickedCity ?? defaultCity;
  const focus = useMemo(() => projects.filter((p) => p.city === city).map((p) => p.id), [projects, city]);

  // Open on the month after the selected project's destruction, else the city's earliest destruction, else the latest month.
  const hit = sel ? sel.keyStages.destroyed : projects.filter((p) => p.city === city).map((p) => p.keyStages.destroyed).filter(Boolean).sort()[0];
  const after = hit ? months.findIndex((m) => m > hit) : -1;
  const initial = after >= 0 ? after : months.length - 1;

  const idx = Math.min(mi ?? initial, months.length - 1);
  const month = months[idx];

  const extrude = useMemo(() => {
    if (!is3d || !month) return null;
    return Object.fromEntries(
      projects.map((p, i) => {
        const q = curves[i][idx];
        return [p.id, { h: (q?.h ?? 1) * (p.heightM ?? FALLBACK_HEIGHT_M), color: STAGE_COLOR[q?.stage ?? stageAt(p.keyStages, month)] }];
      }),
    );
  }, [is3d, month, idx, projects, curves]);

  return (
    <>
      {(footprints !== undefined || fpError) && <ProjectMap projects={projects} footprints={footprints ?? null} focus={focus} extrude={extrude} is3d={is3d} selected={sel?.id ?? null} onSelect={onSelect} />}
      <div className="absolute left-3 top-3 space-y-2">
        {(fpError || missing > 0) && (
          <p className="rounded-md border border-border bg-panel px-3 py-1.5 text-xs text-muted">
            {fpError ? "Building outlines unavailable: showing points only." : `${missing} of ${projects.length} buildings have no outline yet.`}
          </p>
        )}
        {is3d && sel && <ProjectCard project={sel} onClose={() => onSelect(null)} />}
      </div>
      {is3d && cities.length > 1 && (
        <div className="absolute right-3 top-14 flex overflow-hidden rounded-md border border-border bg-panel text-sm">
          {cities.map((c) => (
            <button
              key={c}
              onClick={() => (setCity(c), setMi(null), onSelect(null))}
              aria-pressed={city === c}
              className={`px-3 py-1.5 ${city === c ? "bg-white/15 text-white" : "text-muted hover:text-foreground"}`}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="absolute right-3 top-3 flex overflow-hidden rounded-md border border-border bg-panel text-sm">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            onClick={() => {
              onMode(v);
              if (v) setWanted(true);
            }}
            aria-pressed={is3d === v}
            className={`px-3 py-1.5 ${is3d === v ? "bg-white/15 text-white" : "text-muted hover:text-foreground"}`}
          >
            {v ? "3D" : "2D"}
          </button>
        ))}
      </div>
      {is3d && (
        <div className="absolute inset-x-3 bottom-8 space-y-3 rounded-md border border-border bg-panel/95 p-3">
          {!profiles ? (
            <p className="text-sm text-muted">Loading building heights…</p>
          ) : !month ? (
            <p className="text-sm text-muted">No monthly radar series available for these projects.</p>
          ) : (
            <>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                {(Object.keys(STAGE_LABEL) as Stage[]).map((s) => (
                  <li key={s} className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: STAGE_COLOR[s] }} />
                    {STAGE_LABEL[s]}
                  </li>
                ))}
                <li className="ml-auto">Height follows detected stages, smoothed; no collapse is drawn unless destruction was detected</li>
              </ul>
              <StageSlider months={months} value={idx} onChange={setMi} stages={sel?.keyStages ?? {}} />
            </>
          )}
        </div>
      )}
    </>
  );
}
