"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import StageSlider, { STAGE_COLOR, STAGE_LABEL } from "@/components/StageSlider";
import { loadSeries, useData } from "@/lib/data";
import { FALLBACK_HEIGHT_M, heightFactor, stageAt } from "@/lib/height";
import type { ProjectCollection, Stage } from "@/lib/types";

const ProjectMap = dynamic(() => import("@/components/ProjectMap"), { ssr: false });

/** City map with a 2D/3D switch; in 3D buildings rise and recolour by stage as the month slider moves. */
export default function CityMap({ projects }: { projects: ProjectCollection }) {
  const [is3d, setIs3d] = useState(false);
  const [mi, setMi] = useState<number | null>(null);
  const { data: series } = useData(
    () => Promise.all(projects.features.map((f) => loadSeries(f.properties.id).catch(() => null))),
    [projects],
  );

  const months = series?.find(Boolean)?.monthlyIndex.map((p) => p.month) ?? [];
  const idx = mi ?? months.length - 1;
  const month = months[idx];

  const extrude = useMemo(() => {
    if (!is3d || !month) return null;
    return Object.fromEntries(
      projects.features.map(({ properties: p }, i) => [
        p.id,
        {
          h: (p.heightM ?? FALLBACK_HEIGHT_M) * heightFactor(p.keyStages, series?.[i]?.monthlyIndex ?? [], month),
          color: STAGE_COLOR[stageAt(p.keyStages, month)],
        },
      ]),
    );
  }, [is3d, month, projects, series]);

  return (
    <>
      <ProjectMap projects={projects} extrude={extrude} />
      <div className="absolute right-3 top-3 flex overflow-hidden rounded-md border border-border bg-panel text-sm">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            onClick={() => setIs3d(v)}
            aria-pressed={is3d === v}
            disabled={v && !months.length}
            className={`px-3 py-1.5 disabled:opacity-40 ${is3d === v ? "bg-white/15 text-white" : "text-muted hover:text-foreground"}`}
          >
            {v ? "3D" : "2D"}
          </button>
        ))}
      </div>
      {is3d && month && (
        <div className="absolute inset-x-3 bottom-8 space-y-3 rounded-md border border-border bg-panel/95 p-3">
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
        </div>
      )}
    </>
  );
}
