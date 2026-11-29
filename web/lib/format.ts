import type { RegistryEntry, Stage, State } from "./types";

export const STATE_LABEL: Record<State, string> = {
  stabilised: "Rebuilt",
  construction: "Under construction",
  none: "No activity", // "send inspector" only where needsVisit says so
};

// Same hues are used on the map, in badges and in the queue.
export const STATE_COLOR: Record<State, string> = {
  stabilised: "#16a34a",
  construction: "#f59e0b",
  none: "#dc2626",
};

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

export const money = (v: number, currency = "EUR") =>
  `${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v)} ${currency}`;

export const pct = (v: number) => `${Math.round(v * 100)}%`;

// Display rules shared by every view (the /orbit console has the same in public/orbit/js/data.js).
// A value that does not apply is null and its field is hidden, never shown as "—" or 0.
/** A budget or a plan; reference rows (e.g. public reporting) show "not in a register" instead of plan, paid, risk, days. */
export const inRegister = (e: RegistryEntry) => e.budget > 0 || e.expectedProgress !== null;
/** Same rule as the console: an inspector visit is due. Risk is shown neutral otherwise. */
export const needsVisit = (e: RegistryEntry) => e.state === "none" && e.riskScore > 0.5;
/** Days without activity only mean something for a registered project the satellite sees no activity on. */
export const daysNoActivity = (e: RegistryEntry) => (inRegister(e) && e.state === "none" ? e.daysNoActivity : null);
/** Share of the footprint lost in the destruction, only when measured and > 0. */
export const lostShare = (e: RegistryEntry) => (e.extentShare ? e.extentShare : null);
export const NOT_IN_REGISTER = "Not in a register";
