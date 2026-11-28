import type { Stage } from "./types";

// Smooth, stage-based height profile for the 3D map. The raw radar index is noisy month to month;
// the 3D preview must not wobble, so the height follows detected stages, not the raw curve.

export const FALLBACK_HEIGHT_M = 12; // ~4 storeys, used when the footprint has no known height
const RUBBLE = 0.1; // share left standing after a destruction of unknown extent (and the minimum)
const CAP = 0.95; // not rebuilt yet: never shown at full height
const WINDOW = 6; // months in the trailing moving average (past only: no rise before the signal)

type Stages = Partial<Record<Stage, string>>;
type Index = { month: string; index: number | null }[];

const ORDER: Stage[] = ["before", "destroyed", "construction", "rebuilt"];
const n = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));

/** Latest detected stage on or before `month` ("YYYY-MM" strings compare correctly). */
export function stageAt(stages: Stages, month: string): Stage {
  return ORDER.filter((s) => stages[s] && stages[s]! <= month).pop() ?? "before";
}

/** Mean of the non-null index values in the WINDOW months up to and including `month`. */
function trailing(index: Index, month: string): number | null {
  const v = index.filter((p) => p.index != null && p.month <= month && n(month) - n(p.month) < WINDOW).map((p) => p.index!);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** 0..1 share of the building height for each of the sorted `months` (computed once per project). */
export function heightCurve(stages: Stages, index: Index, months: string[], extentShare?: number): number[] {
  const { destroyed, construction, rebuilt } = stages;
  // Partial destruction (e.g. one wing lost) keeps the rest standing.
  const low = extentShare == null ? RUBBLE : Math.min(1, Math.max(RUBBLE, 1 - extentShare));
  // Rebuilding starts at construction; if only the rebuilt month is known, ramp from destruction.
  const start = construction ?? (rebuilt ? destroyed : undefined);
  const base = start ? (trailing(index, start) ?? 0) : 0;
  let env = 0; // monotone progress since start, 0..1
  return months.map((month) => {
    // No detected destruction: keep full height, progress is shown by colour only.
    if (!destroyed || month < destroyed) return 1;
    if (rebuilt && month >= rebuilt) return 1;
    if (!start || month < start) return low;
    if (rebuilt) return low + (1 - low) * ((n(month) - n(start)) / Math.max(1, n(rebuilt) - n(start)));
    // Not rebuilt yet: running max of the smoothed index, rescaled so the start month sits at `low`.
    const s = trailing(index, month);
    if (s != null && base < 1) env = Math.max(env, Math.min(1, (s - base) / (1 - base)));
    return low + Math.max(0, CAP - low) * env;
  });
}
