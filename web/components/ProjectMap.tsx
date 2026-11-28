"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { BASE_STYLE, maplibregl } from "@/lib/maplibre";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { STATE_COLOR } from "@/lib/format";
import type { ProjectCollection } from "@/lib/types";

/** 3D mode: per project id, extrusion height in metres and stage colour. null = 2D. */
export type Extrude = Record<string, { h: number; color: string }> | null;

export default function ProjectMap({ projects, extrude = null }: { projects: ProjectCollection; extrude?: Extrude }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const extrudeRef = useRef<Extrude>(extrude);
  const router = useRouter();

  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({ container: ref.current, style: BASE_STYLE, center: [36.25, 50.0], zoom: 11 });

    map.on("load", () => {
      map.addSource("projects", { type: "geojson", data: projects as unknown as GeoJSON.FeatureCollection, promoteId: "id" });
      // In 3D the stage colour (feature-state) overrides the 2D state colour.
      const color: maplibregl.ExpressionSpecification = [
        "coalesce", ["feature-state", "color"],
        ["match", ["get", "state"], "stabilised", STATE_COLOR.stabilised, "construction", STATE_COLOR.construction, STATE_COLOR.none],
      ];
      map.addLayer({ id: "fill", type: "fill", source: "projects", paint: { "fill-color": color, "fill-opacity": 0.75 } });
      map.addLayer({ id: "outline", type: "line", source: "projects", paint: { "line-color": color, "line-width": 2 } });
      map.addLayer({
        id: "extrude", type: "fill-extrusion", source: "projects", layout: { visibility: "none" },
        paint: { "fill-extrusion-color": color, "fill-extrusion-height": ["coalesce", ["feature-state", "h"], 0], "fill-extrusion-opacity": 0.9 },
      });
      // Footprints are tiny at city zoom: a dot per project keeps them findable.
      map.addLayer({
        id: "dots", type: "circle", source: "projects", maxzoom: 15,
        paint: { "circle-color": color, "circle-radius": 6, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 },
      });

      for (const layer of ["fill", "extrude", "dots"]) {
        map.on("click", layer, (e) => {
          const id = e.features?.[0]?.properties?.id;
          if (id) router.push(`/project/${id}`);
        });
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }

      const bounds = new maplibregl.LngLatBounds();
      projects.features.forEach((f) => f.geometry.coordinates[0].forEach((c) => bounds.extend(c as [number, number])));
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 80, maxZoom: 14, duration: 0 });
      mapRef.current = map;
      apply(map, projects, extrudeRef.current, extrudeRef.current !== null);
    });

    return () => {
      mapRef.current = null;
      map.remove();
    };
  }, [projects, router]);

  useEffect(() => {
    const modeChanged = (extrudeRef.current === null) !== (extrude === null);
    extrudeRef.current = extrude;
    if (mapRef.current) apply(mapRef.current, projects, extrude, modeChanged);
  }, [extrude, projects]);

  return <div ref={ref} className="h-full w-full" />;
}

function apply(map: maplibregl.Map, projects: ProjectCollection, extrude: Extrude, modeChanged: boolean) {
  for (const f of projects.features) {
    const target = { source: "projects", id: f.properties.id };
    const e = extrude?.[f.properties.id];
    if (e) map.setFeatureState(target, e);
    else map.removeFeatureState(target);
  }
  if (!modeChanged) return;
  map.setLayoutProperty("extrude", "visibility", extrude ? "visible" : "none");
  // Dots would hide the buildings in 3D; zoom in instead so the footprints are big enough.
  for (const l of ["fill", "dots"]) map.setLayoutProperty(l, "visibility", extrude ? "none" : "visible");
  map.easeTo({ pitch: extrude ? 60 : 0, bearing: extrude ? -20 : 0, zoom: extrude ? Math.max(map.getZoom(), 15) : map.getZoom() });
}
