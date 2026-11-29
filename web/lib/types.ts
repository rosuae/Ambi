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
  registered: boolean; // false: reference row, not in a funding register
  name: string;
  country: string;
  city: string;
  category: "school" | "hospital" | "housing" | "admin" | "bridge" | "dam" | "other";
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
  /** Sentinel-1 orbit the verdict came from; absent when the orbits were averaged. */
  orbit?: "asc" | "desc";
  clarity?: Clarity;
  /** Why the pipeline exports this project, e.g. "destroyed 2022-03 (radar)" (pipeline/README.md "Showcase rule"). */
  showcaseReason?: string;
};

/** 0..1 how clearly the satellites show the key change; `month` = the month it was measured at
 *  (pipeline/README.md "Clarity score"). */
export type Clarity = { radar: number; optical: number; overall: number; month: string | null };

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

// ---------- Registry (read contract, docs/ARCHITECTURE.md "Registry") ----------
// One small index for lists/maps/globe + one detail file per project, loaded on demand.
// `assets` says which optional per-project files exist, so readers never probe for 404s.

export type RegistryAssets = { series: boolean; grid: boolean; s2: boolean; radar: boolean; cells: boolean };

/** Optional `/data/cells/<id>.json` (pipeline/ambi/cell_heights.py): the 3D building as one column per 10 m radar
 *  cell: columns with their own clear loss have their own smoothed, stage-like 0..1 height, the others follow the
 *  building (heightProfile). Absent without a 'destroyed' stage. */
export type CellHeights = {
  id: string;
  cellSizeM: number;
  months: string[];
  stages: Stage[]; // [monthIndex] the building's stage, taken by columns with own = false
  followBlock?: false; // bridges/dams: columns with own = false stay standing ('before') instead
  // same squares and ids as Grid; parts = the cell clipped to the footprint (GeoJSON MultiPolygon coordinates,
  // holes kept); share = part of the cell inside it (cells under 2 % are left out)
  cells: { id: string; parts: [number, number][][][]; share: number; own: boolean }[];
  h: number[][]; // [monthIndex][cellIndex], 0..1
};

export type RegistryEntry = {
  id: string;
  name: string;
  shortName: string;          // <= 24 chars, for markers and compact lists
  source: string;             // register / origin, e.g. "DREAM", "Public reporting (not in a register)"
  registered: boolean;        // false: reference row, not in a funding register (plan, paid, risk do not apply)
  country: string;
  city: string;
  lon: number;                // representative point inside the footprint
  lat: number;
  state: State;
  riskScore: number;
  confidence: "high" | "low";
  keyStages: Partial<Record<Stage, string>>;
  budget: number;             // in `currency`; 0 when unknown
  currency: string;
  paidShare: number | null;   // 0..1, null when budget is 0
  extentShare: number | null; // share of the footprint that lost structure (partial collapse), if known
  heightM: number | null;           // from Project.heightM (null if unknown)
  paid: number;                     // Project.paidEur, in `currency`
  expectedProgress: number | null;  // Project.expectedProgress, null when the project has no plan dates
  observedProgress: number;         // Project.observedProgress (0 | 0.5 | 1)
  daysNoActivity: number;           // Project.daysNoActivity
  confidenceReason: string | null;  // Project.confidenceReason or null
  /** 0..1 how clearly the satellites show the key change (pipeline/README.md "Clarity score"). */
  clarity?: Clarity;
  /** Project.showcaseReason. */
  showcaseReason?: string;
  assets: RegistryAssets;
};

export type RegistryIndex = {
  version: string;            // changes on every export (e.g. snapshot date + content hash)
  snapshotDate: string;       // ISO date
  count: number;
  projects: RegistryEntry[];
};

/** One month of the 3D building view: smooth, stage-based height (no radar wobble) + the stage in force. */
export type HeightPoint = { month: string; h: number; stage: Stage };

/** registry/projects/<id>.json: everything the case file needs, without the heavy time series. */
export type RegistryProject = {
  entry: RegistryEntry;
  project: Project;           // full properties (evidence, payments, plan, notes)
  footprint: ProjectFeature["geometry"];
  /** Monthly 0..1 height (× entry.heightM or a fallback) for every month of the radar series; [] when no series.
   *  Rule (single source of truth, pipeline/ambi/height.py): full height until 'destroyed' (only if detected),
   *  then 1 − extentShare (min 0.1) until construction, then a monotone ramp (trailing smoothing, never above 0.95
   *  until 'rebuilt'), 1.0 from 'rebuilt'. Never collapses without a detected destruction. */
  heightProfile: HeightPoint[];
};
