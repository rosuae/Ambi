"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { STATE_COLOR } from "@/lib/format";
import type { ProjectCollection } from "@/lib/types";

// Dark vector basemap. TODO before the pitch: an offline fallback (the demo must not depend on the network).
const BASEMAP = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

export default function ProjectMap({ projects }: { projects: ProjectCollection }) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({ container: ref.current, style: BASEMAP, center: [36.25, 50.0], zoom: 11 });

    map.on("load", () => {
      map.addSource("projects", { type: "geojson", data: projects as unknown as GeoJSON.FeatureCollection });
      const color: maplibregl.ExpressionSpecification = [
        "match", ["get", "state"],
        "stabilised", STATE_COLOR.stabilised,
        "construction", STATE_COLOR.construction,
        STATE_COLOR.none,
      ];
      map.addLayer({ id: "fill", type: "fill", source: "projects", paint: { "fill-color": color, "fill-opacity": 0.75 } });
      map.addLayer({ id: "outline", type: "line", source: "projects", paint: { "line-color": color, "line-width": 2 } });
      // Footprints are tiny at city zoom: a dot per project keeps them findable.
      map.addLayer({
        id: "dots", type: "circle", source: "projects", maxzoom: 15,
        paint: { "circle-color": color, "circle-radius": 6, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 },
      });

      for (const layer of ["fill", "dots"]) {
        map.on("click", layer, (e) => {
          const id = e.features?.[0]?.properties?.id;
          if (id) router.push(`/project/${id}`);
        });
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }

      const bounds = new maplibregl.LngLatBounds();
      projects.features.forEach((f) => f.geometry.coordinates[0].forEach((c) => bounds.extend(c as [number, number])));
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 80, maxZoom: 14 });
    });

    return () => map.remove();
  }, [projects, router]);

  return <div ref={ref} className="h-full w-full" />;
}
