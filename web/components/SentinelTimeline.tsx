"use client";

/* eslint-disable @next/next/no-img-element -- static PNGs from the pipeline, no optimisation needed */
import type { S2Timeline } from "@/lib/types";

type Props = { timeline: S2Timeline; month: string; onPick: (month: string) => void };

/** Last clear frame at or before `month` (or the first one if the month is earlier than all frames). */
export function frameFor(timeline: S2Timeline, month: string) {
  let pick = timeline.frames[0];
  for (const f of timeline.frames) {
    if (f.month <= month) pick = f;
    else break;
  }
  return pick;
}

export default function SentinelTimeline({ timeline, month, onPick }: Props) {
  if (!timeline.frames.length) return <p className="p-6 text-sm text-muted">No cloud-free Sentinel-2 image.</p>;
  const current = frameFor(timeline, month);
  return (
    <div className="flex h-full flex-col">
      <div className="relative min-h-0 flex-1 bg-black">
        <img src={current.src} alt={`Sentinel-2 ${current.date}`} className="h-full w-full object-contain" />
        <span className="absolute left-2 top-2 rounded bg-black/70 px-2 py-0.5 font-mono text-xs">
          Sentinel-2 · {current.date}
        </span>
        <span className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-0.5 text-xs text-muted">
          {timeline.boxM} m × {timeline.boxM} m · 10 m pixels
        </span>
      </div>
      <div className="flex gap-1 overflow-x-auto border-t border-border bg-panel p-1.5">
        {timeline.frames.map((f) => (
          <button
            key={f.month}
            onClick={() => onPick(f.month)}
            title={f.date}
            className={`shrink-0 rounded border-2 ${f === current ? "border-white" : "border-transparent opacity-60 hover:opacity-100"}`}
          >
            <img src={f.src} alt={f.date} className="h-10 w-10 rounded-sm" />
          </button>
        ))}
      </div>
    </div>
  );
}
