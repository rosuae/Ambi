"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { IMAGERY_STYLE, maplibregl } from "@/lib/maplibre";
import { useEffect, useRef } from "react";
import type { ProjectFeature } from "@/lib/types";

/** Written by the radar-composite pipeline step next to `/data/radar/<id>_composite.png`. */
export type Composite = {
  id: string;
  months: { r: string; g: string; b: string };
  boundsLonLat: [[number, number], [number, number]];
  note: string;
};

export const loadComposite = (id: string) =>
  fetch(`/data/radar/${id}_composite.json`)
    .then((r) => (r.ok ? (r.json() as Promise<Composite>) : null))
    .catch(() => null);

export default function RadarComposite({ composite, feature }: { composite: Composite; feature: ProjectFeature }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const [[w, s], [e, n]] = composite.boundsLonLat;
    const map = new maplibregl.Map({
      container: ref.current,
      style: IMAGERY_STYLE,
      bounds: [w, s, e, n],
      fitBoundsOptions: { padding: 20 },
      canvasContextAttributes: { preserveDrawingBuffer: true }, // so the PDF export can print the canvas
    });
    map.on("load", () => {
      map.addSource("composite", {
        type: "image",
        url: `/data/radar/${composite.id}_composite.png`,
        coordinates: [[w, n], [e, n], [e, s], [w, s]],
      });
      map.addLayer({ id: "composite", type: "raster", source: "composite", paint: { "raster-resampling": "nearest" } });
      map.addSource("footprint", { type: "geojson", data: feature });
      map.addLayer({ id: "footprint", type: "line", source: "footprint", paint: { "line-color": "#ffffff", "line-width": 2.5 } });
    });
    return () => map.remove();
  }, [composite, feature]);

  return <div ref={ref} className="h-full w-full" />;
}
