"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useState } from "react";
import type { Stage } from "@/lib/types";

export const STAGE_LABEL: Record<Stage, string> = {
  before: "Before",
  destroyed: "Destroyed",
  construction: "Construction",
  rebuilt: "Rebuilt",
};
export const STAGE_COLOR: Record<Stage, string> = {
  before: "#94a3b8",
  destroyed: "#dc2626",
  construction: "#f59e0b",
  rebuilt: "#16a34a",
};

type Props = {
  months: string[];
  value: number;
  onChange: (i: number) => void;
  stages: Partial<Record<Stage, string>>;
};

export default function StageSlider({ months, value, onChange, stages }: Props) {
  const [playing, setPlaying] = useState(false);
  const last = months.length - 1;

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => onChange(value >= last ? 0 : value + 1), 140);
    return () => clearInterval(t);
  }, [playing, value, last, onChange]);

  const marks = (Object.keys(STAGE_LABEL) as Stage[])
    .filter((s) => stages[s] && months.includes(stages[s]!))
    .map((s) => ({ stage: s, idx: months.indexOf(stages[s]!) }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {marks.map(({ stage, idx }) => (
          <button
            key={stage}
            onClick={() => {
              setPlaying(false);
              onChange(idx);
            }}
            className={`rounded-full border px-3 py-1 text-xs ${value === idx ? "border-white text-white" : "border-border text-muted hover:text-foreground"}`}
          >
            <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: STAGE_COLOR[stage] }} />
            {STAGE_LABEL[stage]} · {months[idx]}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button
          onClick={() => setPlaying((p) => !p)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border hover:bg-white/10"
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <div className="relative flex-1">
          <input
            type="range"
            min={0}
            max={last}
            value={value}
            onChange={(e) => {
              setPlaying(false);
              onChange(Number(e.target.value));
            }}
            className="w-full accent-white"
          />
          {marks.map(({ stage, idx }) => (
            <span
              key={stage}
              className="pointer-events-none absolute -bottom-1.5 h-2 w-2 -translate-x-1/2 rounded-full"
              style={{ left: `${(idx / last) * 100}%`, background: STAGE_COLOR[stage] }}
            />
          ))}
        </div>
        <span className="w-20 text-right font-mono text-sm">{months[value]}</span>
      </div>
    </div>
  );
}
