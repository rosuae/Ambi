import type { Stage } from "./types";

// Smooth, stage-based height profile for the 3D map. The raw radar index is noisy month to month;
// the 3D preview must not wobble, so the height follows detected stages, not the raw curve.

export const FALLBACK_HEIGHT_M = 12; // ~4 storeys, used when the footprint has no known height
const RUBBLE = 0.1; // share of the height left standing after a detected destruction
const CAP = 0.95; // not rebuilt yet: never shown at full height
const SMOOTH = 3; // ± months of the centred moving average

type Stages = Partial<Record<Stage, string>>;
type Index = { month: string; index: number | null }[];

const ORDER: Stage[] = ["before", "destroyed", "construction", "rebuilt"];
const n = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));

/** Latest detected stage on or before `month` ("YYYY-MM" strings compare correctly). */
export function stageAt(stages: Stages, month: string): Stage {
  return ORDER.filter((s) => stages[s] && stages[s]! <= month).pop() ?? "before";
}

/** 0..1 share of the building height to draw at `month`. */
export function heightFactor(stages: Stages, index: Index, month: string): number {
  const { destroyed, construction, rebuilt } = stages;
  // No detected destruction: keep full height, progress is shown by colour only.
  if (!destroyed || month < destroyed) return 1;
  if (!construction || month < construction) return RUBBLE;
  if (rebuilt) {
    if (month >= rebuilt) return 1;
    const t = (n(month) - n(construction)) / Math.max(1, n(rebuilt) - n(construction));
    return RUBBLE + (1 - RUBBLE) * t;
  }
  // Not rebuilt yet: running max (monotone) of the heavily smoothed index since construction.
  let env = RUBBLE;
  index.forEach((p, i) => {
    if (p.month < construction || p.month > month) return;
    const win = index.slice(Math.max(0, i - SMOOTH), i + SMOOTH + 1).flatMap((q) => (q.index == null ? [] : [q.index]));
    if (win.length) env = Math.max(env, win.reduce((a, b) => a + b, 0) / win.length);
  });
  return Math.min(CAP, env);
}
