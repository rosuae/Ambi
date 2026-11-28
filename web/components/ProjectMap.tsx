"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { BASE_STYLE, maplibregl } from "@/lib/maplibre";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { STATE_COLOR } from "@/lib/format";
import type { Footprints } from "@/lib/registry";
import type { RegistryEntry } from "@/lib/types";

/** 3D mode: per project id, extrusion height in metres and stage colour. null = 2D. */
export type Extrude = Record<string, { h: number; color: string }> | null;

/** focus: ids the 3D view fits to (one city), so buildings are big enough to see. */
/** is3d drives camera and clicks (extrude may still be loading). In 3D a map click selects (the parent
 *  shows a card) and the camera flies to `selected`, else fits `focus`; in 2D a click opens the case file. */
type Props = {
  projects: RegistryEntry[]; footprints: Footprints | null; focus: string[]; extrude?: Extrude;
  is3d?: boolean; selected?: string | null; onSelect?: (id: string) => void;
};

/** Dots and colours come from the registry index; `footprints` (optional) only adds polygons. */
export default function ProjectMap({ projects, footprints, focus, extrude = null, is3d = false, selected = null, onSelect }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const extrudeRef = useRef<Extrude>(extrude);
  const clickRef = useRef({ is3d, onSelect });
  const [ready, setReady] = useState<maplibregl.Map | null>(null);
  const cam = useRef<Cam>({}).current;
  const router = useRouter();

  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({ container: ref.current, style: BASE_STYLE, center: [36.25, 50.0], zoom: 11 });

    map.on("load", () => {
      const byId = new Map(projects.map((p) => [p.id, p]));
      const shapes = (footprints?.features ?? []).filter((f) => byId.has(f.properties.id)).map((f) => ({ type: "Feature" as const, geometry: f.geometry, properties: byId.get(f.properties.id)! }));
      map.addSource("projects", { type: "geojson", data: { type: "FeatureCollection", features: shapes }, promoteId: "id" });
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
      const centers = projects.map((p) => ({ type: "Feature" as const, properties: p, geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] } }));
      map.addSource("centers", { type: "geojson", data: { type: "FeatureCollection", features: centers } });
      map.addLayer({
        id: "dots", type: "circle", source: "centers", maxzoom: footprints ? 15 : 24, // no polygons: dots at every zoom
        paint: { "circle-color": color, "circle-radius": 6, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 },
      });

      for (const layer of ["fill", "extrude", "dots"]) {
        map.on("click", layer, (e) => {
          const id = e.features?.[0]?.properties?.id;
          if (!id) return;
          const { is3d, onSelect } = clickRef.current;
          if (is3d && onSelect) onSelect(String(id));
          else router.push(`/project/${id}`);
        });
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }

      const bounds = boundsOf(projects);
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 80, maxZoom: 14, duration: 0 });
      mapRef.current = map;
      apply(map, projects, footprints, extrudeRef.current);
      setReady(map);
    });

    return () => {
      mapRef.current = null;
      setReady(null);
      map.remove();
    };
  }, [projects, footprints, router]);

  useEffect(() => {
    clickRef.current = { is3d, onSelect };
  }, [is3d, onSelect]);

  useEffect(() => {
    extrudeRef.current = extrude;
    if (mapRef.current) apply(mapRef.current, projects, footprints, extrude);
  }, [extrude, projects, footprints]);

  // The one place the camera moves: a selected building beats the city fit; closing the card keeps
  // the view; leaving 3D restores the 2D camera.
  useEffect(() => {
    const map = ready;
    if (!map) return;
    if (!is3d) {
      if (cam.saved) map.easeTo(cam.saved);
      cam.saved = cam.framed = undefined;
      return;
    }
    cam.saved ??= { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    const p = projects.find((q) => q.id === selected);
    if (p) map.flyTo({ center: [p.lon, p.lat], zoom: 17.5, pitch: 60, duration: 1600 });
    else if (cam.framed !== focus) fit3d(map, projects, footprints, focus);
    cam.framed = focus; // focus is memoised by the parent: same array = same city
  }, [ready, is3d, selected, focus, projects, footprints, cam]);

  return <div ref={ref} className="h-full w-full" />;
}

/** saved: the 2D camera to restore on leaving 3D; framed: the focus the 3D view last fitted. */
type Cam = { saved?: maplibregl.CameraOptions; framed?: string[] };

function boundsOf(projects: RegistryEntry[]) {
  const bounds = new maplibregl.LngLatBounds();
  projects.forEach((p) => bounds.extend([p.lon, p.lat]));
  return bounds;
}

// Footprint bounds when we have them (tight fit), else the representative points.
function fit3d(map: maplibregl.Map, projects: RegistryEntry[], footprints: Footprints | null, focus: string[]) {
  const ids = new Set(focus);
  const bounds = new maplibregl.LngLatBounds();
  footprints?.features.forEach((f) => ids.has(f.properties.id) && f.geometry.coordinates[0].forEach((c) => bounds.extend(c as [number, number])));
  if (bounds.isEmpty()) projects.forEach((p) => ids.has(p.id) && bounds.extend([p.lon, p.lat]));
  if (!bounds.isEmpty()) map.fitBounds(bounds, { pitch: 60, bearing: -20, padding: { top: 60, bottom: 180, left: 60, right: 60 }, maxZoom: 17 });
}

function apply(map: maplibregl.Map, projects: RegistryEntry[], footprints: Footprints | null, extrude: Extrude) {
  for (const p of projects) {
    const target = { source: "projects", id: p.id };
    const e = extrude?.[p.id];
    if (e) map.setFeatureState(target, e);
    else map.removeFeatureState(target);
  }
  map.setLayoutProperty("extrude", "visibility", extrude ? "visible" : "none");
  // Dots would hide the buildings in 3D. Without footprints there is nothing to extrude: keep the dots.
  for (const l of footprints ? ["fill", "dots"] : ["fill"]) map.setLayoutProperty(l, "visibility", extrude ? "none" : "visible");
}
