"use client";

import { useEffect, useState } from "react";
import type { DistrictCollection, DistrictSummary, Meta } from "./types";

// Everything is a static file under /public/data, written by the pipeline. No server, works offline.
export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

export const loadMeta = () => getJson<Meta>("/data/meta.json");
export const loadDistrict = () =>
  Promise.all([getJson<DistrictSummary>("/data/district/summary.json"), getJson<DistrictCollection>("/data/district/clusters.geojson")]);

/** data is undefined while loading (and after an error); a loader may resolve to null for "absent". */
export function useData<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setData(undefined); // deps changed: never show the previous result
    setError(null);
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
