"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { IMAGERY_STYLE, maplibregl } from "@/lib/maplibre";
import { useEffect, useRef } from "react";
import type { Composite, ProjectFeature } from "@/lib/types";

type Props = { composite: Composite; feature: ProjectFeature; fitKey?: unknown };

export default function RadarComposite({ composite, feature, fitKey }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const bounds = composite.boundsLonLat;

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
    mapRef.current = map;
    map.on("load", () => {
      map.addSource("composite", {
        type: "image",
        url: `/data/radar/${encodeURIComponent(composite.id)}_composite.png`,
        coordinates: [[w, n], [e, n], [e, s], [w, s]],
      });
      map.addLayer({ id: "composite", type: "raster", source: "composite", paint: { "raster-resampling": "nearest" } });
      map.addSource("footprint", { type: "geojson", data: feature });
      map.addLayer({ id: "footprint", type: "line", source: "footprint", paint: { "line-color": "#ffffff", "line-width": 2.5 } });
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [composite, feature]);

  // Print layout changes the panel size: re-fit so the whole grid stays in view (redraw = paint before the snapshot).
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    m.resize();
    m.fitBounds(bounds, { padding: 20, animate: false });
    m.redraw();
  }, [fitKey, bounds]);

  return <div ref={ref} className="h-full w-full" />;
}
