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
  const saved = useRef<Saved>({}).current; // pre-3D camera, restored on exit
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
      // Footprints are tiny at city zoom: a dot per project keeps them findable. Dots come from a point
      // per project: tiny polygons are simplified away at country zoom, and their vertices with them.
      const centers = projects.features.map((f) => {
        const ring = f.geometry.coordinates[0] as [number, number][];
        const c = ring.reduce(([x, y], [a, b]) => [x + a / ring.length, y + b / ring.length], [0, 0]);
        return { type: "Feature" as const, properties: f.properties, geometry: { type: "Point" as const, coordinates: c } };
      });
      map.addSource("centers", { type: "geojson", data: { type: "FeatureCollection", features: centers } });
      map.addLayer({
        id: "dots", type: "circle", source: "centers", maxzoom: 15,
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

      const bounds = boundsOf(projects);
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 80, maxZoom: 14, duration: 0 });
      mapRef.current = map;
      apply(map, projects, extrudeRef.current, extrudeRef.current !== null, saved);
    });

    return () => {
      mapRef.current = null;
      map.remove();
    };
  }, [projects, router, saved]);

  useEffect(() => {
    const modeChanged = (extrudeRef.current === null) !== (extrude === null);
    extrudeRef.current = extrude;
    if (mapRef.current) apply(mapRef.current, projects, extrude, modeChanged, saved);
  }, [extrude, projects, saved]);

  return <div ref={ref} className="h-full w-full" />;
}

type Saved = { camera?: maplibregl.CameraOptions };

function boundsOf(projects: ProjectCollection) {
  const bounds = new maplibregl.LngLatBounds();
  projects.features.forEach((f) => f.geometry.coordinates[0].forEach((c) => bounds.extend(c as [number, number])));
  return bounds;
}

function apply(map: maplibregl.Map, projects: ProjectCollection, extrude: Extrude, modeChanged: boolean, saved: Saved) {
  for (const f of projects.features) {
    const target = { source: "projects", id: f.properties.id };
    const e = extrude?.[f.properties.id];
    if (e) map.setFeatureState(target, e);
    else map.removeFeatureState(target);
  }
  if (!modeChanged) return;
  map.setLayoutProperty("extrude", "visibility", extrude ? "visible" : "none");
  // Dots would hide the buildings in 3D; fit the footprints tilted instead, so they are big enough.
  for (const l of ["fill", "dots"]) map.setLayoutProperty(l, "visibility", extrude ? "none" : "visible");
  if (!extrude) {
    if (saved.camera) map.easeTo(saved.camera);
    return;
  }
  saved.camera = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
  const bounds = boundsOf(projects);
  if (!bounds.isEmpty()) map.fitBounds(bounds, { pitch: 60, bearing: -20, padding: { top: 60, bottom: 180, left: 60, right: 60 }, maxZoom: 17 });
}
