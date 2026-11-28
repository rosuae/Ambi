"use client";

import { useEffect, useState } from "react";
import type { DistrictCollection, DistrictSummary, Meta, ProjectCollection } from "./types";

// Everything is a static file under /public/data, written by the pipeline. No server, works offline.
export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

// Map footprints only (geometry); everything else comes from lib/registry.ts.
export const loadFootprints = () => getJson<ProjectCollection>("/data/projects.geojson");
export const loadMeta = () => getJson<Meta>("/data/meta.json");
export const loadDistrict = () =>
  Promise.all([getJson<DistrictSummary>("/data/district/summary.json"), getJson<DistrictCollection>("/data/district/clusters.geojson")]);

export function useData<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loader()
      .then((d) => alive && setData(d))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}
