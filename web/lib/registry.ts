// The one read module for registry data (docs/ARCHITECTURE.md "Registry (read contract)").
// Index once per page load; everything else cached by id + version and fetched with ?v=version,
// optional assets only when entry.assets says they exist (never probe for 404s).
import { getJson } from "./data";
import type { Composite, Grid, RegistryEntry, RegistryIndex, RegistryProject, S2Timeline, Series } from "./types";

/** registry/footprints.geojson: geometry for the map, properties carry only the id. */
export type Footprints = {
  type: "FeatureCollection";
  features: { type: "Feature"; geometry: RegistryProject["footprint"]; properties: { id: string } }[];
};

let index: Promise<RegistryIndex> | null = null;
const cache = new Map<string, Promise<unknown>>();

export function loadIndex() {
  index ??= getJson<RegistryIndex>("/data/registry/index.json").catch((e) => {
    index = null; // let a later call retry
    throw e;
  });
  return index;
}

export const listProjects = () => loadIndex().then((i) => i.projects);

async function once<T>(path: string): Promise<T> {
  const url = `${path}?v=${encodeURIComponent((await loadIndex()).version)}`;
  if (!cache.has(url)) cache.set(url, getJson<T>(url).catch((e) => (cache.delete(url), Promise.reject(e))));
  return cache.get(url) as Promise<T>;
}

const enc = encodeURIComponent;

export const getFootprints = () => once<Footprints>("/data/registry/footprints.geojson");

/** null when the id is not in the index (no request is made). */
export const getProject = async (id: string) =>
  (await listProjects()).some((p) => p.id === id) ? once<RegistryProject>(`/data/registry/projects/${enc(id)}.json`) : null;

const asset = <T>(e: RegistryEntry, kind: keyof RegistryEntry["assets"], path: string) =>
  e.assets[kind] ? once<T>(path) : Promise.resolve(null);

export const getSeries = (e: RegistryEntry) => asset<Series>(e, "series", `/data/series/${enc(e.id)}.json`);
export const getGrid = (e: RegistryEntry) => asset<Grid>(e, "grid", `/data/grid/${enc(e.id)}.json`);
export const getS2 = (e: RegistryEntry) => asset<S2Timeline>(e, "s2", `/data/s2/${enc(e.id)}.json`);
export const getComposite = (e: RegistryEntry) => asset<Composite>(e, "radar", `/data/radar/${enc(e.id)}_composite.json`);
