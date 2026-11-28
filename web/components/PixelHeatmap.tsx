"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { IMAGERY_STYLE, maplibregl } from "@/lib/maplibre";
import { useEffect, useMemo, useRef } from "react";
import type { Grid, ProjectFeature } from "@/lib/types";


// Diverging scale on the z-score vs the pre-event baseline: red = radar signal lost (structure gone),
// grey = as before, blue = more signal than before (new structure, scaffolding, new roof).
export const Z_STOPS: [number, string][] = [
  [-4, "#b91c1c"],
  [-2, "#f87171"],
  [-1.5, "#3f4a5a"],
  [1.5, "#3f4a5a"],
  [2, "#60a5fa"],
  [4, "#1d4ed8"],
];

function cellsGeoJSON(grid: Grid, monthIdx: number): GeoJSON.FeatureCollection {
  const row = grid.z[monthIdx] ?? [];
  return {
    type: "FeatureCollection",
    features: grid.cells.map((c, i) => ({
      type: "Feature",
      id: i,
      geometry: { type: "Polygon", coordinates: [c.polygon] },
      properties: { z: row[i] ?? 0, inside: grid.inFootprint[i] },
    })),
  };
}

type Props = { grid: Grid; feature: ProjectFeature; monthIdx: number; fitKey?: unknown };

export default function PixelHeatmap({ grid, feature, monthIdx, fitKey }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const initial = useMemo(() => cellsGeoJSON(grid, monthIdx), [grid]); // eslint-disable-line react-hooks/exhaustive-deps
  const bounds = useMemo(() => {
    const b = new maplibregl.LngLatBounds();
    grid.cells.forEach((c) => c.polygon.forEach((p) => b.extend(p)));
    return b;
  }, [grid]);

  useEffect(() => {
    if (!ref.current) return;
    const ring = feature.geometry.coordinates[0];
    const map = new maplibregl.Map({
      container: ref.current,
      style: IMAGERY_STYLE,
      bounds,
      fitBoundsOptions: { padding: 20 },
      canvasContextAttributes: { preserveDrawingBuffer: true }, // so the PDF export can print the canvas
    });
    mapRef.current = map;
    map.on("load", () => {
      map.addSource("cells", { type: "geojson", data: initial });
      map.addLayer({
        id: "cells",
        type: "fill",
        source: "cells",
        paint: {
          "fill-color": ["interpolate", ["linear"], ["get", "z"], ...Z_STOPS.flat()] as maplibregl.ExpressionSpecification,
          "fill-opacity": ["case", ["get", "inside"], 0.9, 0.55],
        },
      });
      map.addLayer({ id: "grid", type: "line", source: "cells", paint: { "line-color": "#0b0f14", "line-width": 0.6 } });
      map.addSource("footprint", { type: "geojson", data: { type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: {} } });
      map.addLayer({ id: "footprint", type: "line", source: "footprint", paint: { "line-color": "#ffffff", "line-width": 2.5 } });
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [grid, feature, initial, bounds]);

  // Print layout changes the panel size: re-fit so the whole grid stays in view (redraw = paint before the snapshot).
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    m.resize();
    m.fitBounds(bounds, { padding: 20, animate: false });
    m.redraw();
  }, [fitKey, bounds]);

  // Month change: only swap the data, no map rebuild.
  useEffect(() => {
    const src = mapRef.current?.getSource("cells") as maplibregl.GeoJSONSource | undefined;
    src?.setData(cellsGeoJSON(grid, monthIdx));
  }, [grid, monthIdx]);

  return <div ref={ref} className="h-full w-full rounded-lg" />;
}
