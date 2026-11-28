import type { State } from "./types";

export const STATE_LABEL: Record<State, string> = {
  stabilised: "Rebuilt",
  construction: "Under construction",
  none: "No activity — send inspector",
};

// Same hues are used on the map, in badges and in the queue.
export const STATE_COLOR: Record<State, string> = {
  stabilised: "#16a34a",
  construction: "#f59e0b",
  none: "#dc2626",
};

export const money = (v: number, currency = "EUR") =>
  `${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v)} ${currency}`;

export const pct = (v: number) => `${Math.round(v * 100)}%`;
