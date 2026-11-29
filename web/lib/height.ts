type Stage = "before" | "destroyed" | "construction" | "rebuilt";

// The 3D height itself comes from the pipeline (registry detail `heightProfile`, pipeline/ambi/height.py).

export const FALLBACK_HEIGHT_M = 12; // ~4 storeys, used when the footprint has no known height

type Stages = Partial<Record<Stage, string>>;

const ORDER: Stage[] = ["before", "destroyed", "construction", "rebuilt"];

/** Latest detected stage on or before `month` ("YYYY-MM" strings compare correctly). */
export function stageAt(stages: Stages, month: string): Stage {
  return ORDER.filter((s) => stages[s] && stages[s]! <= month).pop() ?? "before";
}
