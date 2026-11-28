// Mirrors docs/ARCHITECTURE.md — the contract with pipeline/ambi/export.py.

export type Stage = "before" | "destroyed" | "construction" | "rebuilt";
export type State = "none" | "construction" | "stabilised";

export type Evidence = {
  check: "s1_asc" | "s1_desc" | "s2_site" | "s2_roof" | "field";
  result: "confirms" | "contradicts" | "inconclusive";
  detail?: string;
};

export type Project = {
  id: string;
  source: string;
  name: string;
  country: string;
  city: string;
  category: "school" | "hospital" | "housing" | "admin" | "other";
  budgetEur: number;
  paidEur: number;
  paidDate?: string;
  paidNote?: string;
  currency?: string;
  plannedStart?: string | null; // null/absent: no register plan (reference buildings)
  plannedEnd?: string | null;
  declaredStatus: string;
  heightM?: number;
  keyStages: Partial<Record<Stage, string>>;
  destroyedWindow?: [string, string];
  state: State;
  observedProgress: number;
  expectedProgress: number;
  daysNoActivity: number;
  riskScore: number;
  confidence: "high" | "low";
  confidenceReason?: string;
  evidence: Evidence[];
  damage?: { extentShare?: number; dropDb: number; bothOrbits: boolean };
  images?: Partial<Record<Stage, string>>;
};

export type ProjectFeature = {
  type: "Feature";
  geometry: { type: "Polygon"; coordinates: number[][][] };
  properties: Project;
};

export type ProjectCollection = { type: "FeatureCollection"; features: ProjectFeature[] };

export type SeriesPoint = { month: string; contrastDb: number | null; vvDb?: number | null };

export type Series = {
  id: string;
  baseline: { start: string; end: string };
  referenceDb: number;
  orbits: Partial<Record<"asc" | "desc", SeriesPoint[]>>;
  monthlyIndex: { month: string; index: number | null }[];
};

export type Grid = {
  id: string;
  orbit: "asc" | "desc";
  cellSizeM: number;
  cells: { id: string; polygon: [number, number][] }[];
  months: string[];
  z: (number | null)[][]; // [monthIndex][cellIndex]
  inFootprint: boolean[];
};

export type Meta = {
  mock?: boolean;
  note?: string;
  snapshotDate: string;
  context: { name: string; eventDate: string; baselineMonths: number };
  city: string;
  validation: { finished: number; confirmed: number; knownDestroyed?: number; knownDestroyedConfirmed?: number; knownRebuilt?: number; knownRebuiltConfirmed?: number };
};

export type S2Frame = { month: string; date: string; clear: number; src: string };
export type S2Timeline = { id: string; boxM: number; frames: S2Frame[] };

/** Optional, from the radar-composite pipeline step: `/data/radar/<id>_composite.{json,png}`. */
export type Composite = {
  id: string;
  months: { r: string; g: string; b: string };
  boundsLonLat: [[number, number], [number, number]];
  note: string;
};

// District scan (/district): written by `python -m ambi.cli district-export`.
export type DistrictCluster = {
  id: number;
  n_px: number;
  lon: number;
  lat: number;
  loss_month: string;         // "YYYY-MM"
  loss_depth_z: number;
  recovered_share: number;    // 0..1 of the cluster's pixels
  recovery_month: string | null;
  fill: number;               // share of the bounding box covered by the cluster's pixels
  confidence: "high" | "low";
};

export type DistrictCollection = {
  type: "FeatureCollection";
  features: { type: "Feature"; geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon; properties: DistrictCluster }[];
};

export type DistrictSummary = {
  name: string;
  orbit: "asc" | "desc";
  bbox: [number, number, number, number];
  months: [string, string];
  nMonths: number;
  eventDate: string;
  baselineMonths: number;
  clusters: number;
  highConfidence: number;
  recovered: number;
  rule: { months: number; depthZ: number; fill: number };
};
