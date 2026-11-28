"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { BASE_STYLE, maplibregl } from "@/lib/maplibre";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { STATE_COLOR } from "@/lib/format";
import type { Footprints } from "@/lib/registry";
import type { RegistryEntry } from "@/lib/types";

/** 3D mode: per project id, extrusion height in metres and stage colour. null = 2D. */
export type Extrude = Record<string, { h: number; color: string }> | null;

/** focus: ids the 3D view fits to (one city), so buildings are big enough to see. */
/** selected/onSelect: 3D only; a map click selects (the parent shows a card), in 2D it opens the case file. */
type Props = {
  projects: RegistryEntry[]; footprints: Footprints | null; focus: string[]; extrude?: Extrude;
  selected?: string | null; onSelect?: (id: string) => void;
};

/** Dots and colours come from the registry index; `footprints` (optional) only adds polygons. */
export default function ProjectMap({ projects, footprints, focus, extrude = null, selected = null, onSelect }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const extrudeRef = useRef<Extrude>(extrude);
  const focusRef = useRef(focus);
  const selectedRef = useRef(selected);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const saved = useRef<Saved>({}).current; // pre-3D camera, restored on exit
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
          if (extrudeRef.current && onSelectRef.current) onSelectRef.current(String(id));
          else router.push(`/project/${id}`);
        });
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }

      const bounds = boundsOf(projects);
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 80, maxZoom: 14, duration: 0 });
      mapRef.current = map;
      apply(map, projects, footprints, focusRef.current, extrudeRef.current, extrudeRef.current !== null, saved);
    });

    return () => {
      mapRef.current = null;
      map.remove();
    };
  }, [projects, footprints, router, saved]);

  useEffect(() => {
    const modeChanged = (extrudeRef.current === null) !== (extrude === null);
    extrudeRef.current = extrude;
    if (mapRef.current) apply(mapRef.current, projects, footprints, focusRef.current, extrude, modeChanged, saved);
  }, [extrude, projects, footprints, saved]);

  useEffect(() => {
    focusRef.current = focus;
    // A selection that moved the focus to its city is framed by the fly below, not by a city fit.
    if (selectedRef.current && focus.includes(selectedRef.current)) return;
    if (mapRef.current && extrudeRef.current) fit3d(mapRef.current, projects, footprints, focus);
  }, [focus, projects, footprints]);

  // Declared after the focus effect so the fly wins when both run in one commit.
  useEffect(() => {
    selectedRef.current = selected;
    const p = projects.find((q) => q.id === selected);
    if (p && mapRef.current && extrudeRef.current) {
      mapRef.current.flyTo({ center: [p.lon, p.lat], zoom: 17.5, pitch: 60, duration: 1600 });
    }
  }, [selected, projects]);

  return <div ref={ref} className="h-full w-full" />;
}

type Saved = { camera?: maplibregl.CameraOptions };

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

function apply(map: maplibregl.Map, projects: RegistryEntry[], footprints: Footprints | null, focus: string[], extrude: Extrude, modeChanged: boolean, saved: Saved) {
  for (const p of projects) {
    const target = { source: "projects", id: p.id };
    const e = extrude?.[p.id];
    if (e) map.setFeatureState(target, e);
    else map.removeFeatureState(target);
  }
  if (!modeChanged) return;
  map.setLayoutProperty("extrude", "visibility", extrude ? "visible" : "none");
  // Dots would hide the buildings in 3D; fit the footprints tilted instead, so they are big enough.
  // Without footprints there is nothing to extrude: keep the dots.
  for (const l of footprints ? ["fill", "dots"] : ["fill"]) map.setLayoutProperty(l, "visibility", extrude ? "none" : "visible");
  if (!extrude) {
    if (saved.camera) map.easeTo(saved.camera);
    return;
  }
  saved.camera = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
  fit3d(map, projects, footprints, focus);
}
