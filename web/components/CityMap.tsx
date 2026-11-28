"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import StageSlider from "@/components/StageSlider";
import { loadFootprints, useData } from "@/lib/data";
import { STAGE_COLOR, STAGE_LABEL } from "@/lib/format";
import { FALLBACK_HEIGHT_M, heightCurve, stageAt } from "@/lib/height";
import { getSeries } from "@/lib/registry";
import type { RegistryEntry, Stage } from "@/lib/types";

const ProjectMap = dynamic(() => import("@/components/ProjectMap"), { ssr: false });

/** City map with a 2D/3D switch; in 3D buildings rise and recolour by stage as the month slider moves. */
export default function CityMap({ projects }: { projects: RegistryEntry[] }) {
  const { data: footprints } = useData(loadFootprints);
  const [is3d, setIs3d] = useState(false);
  const [wanted, setWanted] = useState(false); // series load lazily, on the first switch to 3D
  const [mi, setMi] = useState<number | null>(null);
  const { data: series } = useData(
    () => (wanted ? Promise.all(projects.map((p) => getSeries(p).catch(() => null))) : Promise.resolve(null)),
    [projects, wanted],
  );

  // Height per project per month, computed once per series load, not on every slider tick.
  const { months, curves, initial } = useMemo(() => {
    const months = [...new Set(series?.flatMap((s) => s?.monthlyIndex.map((p) => p.month) ?? []))].sort();
    const curves = projects.map((p, i) =>
      heightCurve(p.keyStages, series?.[i]?.monthlyIndex ?? [], months, p.extentShare ?? undefined).map((f) => f * (p.heightM ?? FALLBACK_HEIGHT_M)),
    );
    // Open on the most dramatic month: just after the earliest detected destruction, else the latest month.
    const hit = projects.map((p) => p.keyStages.destroyed).filter(Boolean).sort()[0];
    const first = hit ? months.findIndex((m) => m > hit!) : -1;
    return { months, curves, initial: first >= 0 ? first : months.length - 1 };
  }, [projects, series]);

  const idx = Math.min(mi ?? initial, months.length - 1);
  const month = months[idx];

  const extrude = useMemo(() => {
    if (!is3d || !month) return null;
    return Object.fromEntries(
      projects.map((p, i) => [p.id, { h: curves[i][idx], color: STAGE_COLOR[stageAt(p.keyStages, month)] }]),
    );
  }, [is3d, month, idx, projects, curves]);

  return (
    <>
      {footprints && <ProjectMap projects={projects} footprints={footprints} extrude={extrude} />}
      <div className="absolute right-3 top-3 flex overflow-hidden rounded-md border border-border bg-panel text-sm">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            onClick={() => {
              setIs3d(v);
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
          {!series ? (
            <p className="text-sm text-muted">Loading monthly radar series…</p>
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
              <StageSlider months={months} value={idx} onChange={setMi} stages={{}} />
            </>
          )}
        </div>
      )}
    </>
  );
}
