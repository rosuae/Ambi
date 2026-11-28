// The one read module for registry data (docs/ARCHITECTURE.md "Registry (read contract)").
// Index once per page load; detail by id + version; optional assets only when entry.assets says they exist.
import { getJson } from "./data";
import type { Composite, Grid, RegistryEntry, RegistryIndex, RegistryProject, S2Timeline, Series } from "./types";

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

function once<T>(key: string, path: string): Promise<T> {
  if (!cache.has(key)) cache.set(key, getJson<T>(path).catch((e) => (cache.delete(key), Promise.reject(e))));
  return cache.get(key) as Promise<T>;
}

/** null when the id is not in the index (no request is made). */
export const getProject = async (id: string) => {
  const { version, projects } = await loadIndex();
  if (!projects.some((p) => p.id === id)) return null;
  return once<RegistryProject>(`${id}@${version}`, `/data/registry/projects/${encodeURIComponent(id)}.json`);
};

const asset = <T>(e: RegistryEntry, kind: keyof RegistryEntry["assets"], path: string) =>
  e.assets[kind] ? getJson<T>(path) : Promise.resolve(null);

export const getSeries = (e: RegistryEntry) => asset<Series>(e, "series", `/data/series/${e.id}.json`);
export const getGrid = (e: RegistryEntry) => asset<Grid>(e, "grid", `/data/grid/${e.id}.json`);
export const getS2 = (e: RegistryEntry) => asset<S2Timeline>(e, "s2", `/data/s2/${e.id}.json`);
export const getComposite = (e: RegistryEntry) => asset<Composite>(e, "radar", `/data/radar/${e.id}_composite.json`);
