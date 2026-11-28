"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { IMAGERY_STYLE, maplibregl } from "@/lib/maplibre";
import { useEffect, useRef, useState } from "react";
import type { DistrictCollection } from "@/lib/types";

// Loss year, ordinal one-hue ramp (validated on the dimmed imagery): event year brightest.
export const LOSS_BINS = [
  { label: "2022", color: "#cde2fb" },
  { label: "2023", color: "#86b6ef" },
  { label: "2024", color: "#3987e5" },
  { label: "2025–26", color: "#256abf" },
];
export const RECOVERED_COLOR = "#16a34a"; // same green as "Rebuilt" elsewhere in the app

export const lossColor = (month: string) =>
  LOSS_BINS[Math.min(Number(month.slice(0, 4)) - 2022, LOSS_BINS.length - 1)]?.color ?? LOSS_BINS[0].color;

const LOSS_COLOR: maplibregl.ExpressionSpecification = [
  "step", ["to-number", ["slice", ["get", "loss_month"], 0, 4]],
  LOSS_BINS[0].color, 2023, LOSS_BINS[1].color, 2024, LOSS_BINS[2].color, 2025, LOSS_BINS[3].color,
];

type Props = {
  clusters: DistrictCollection;
  bbox: [number, number, number, number];
  highOnly: boolean;
  selected: { id: number; click: number } | null; // `click` changes on every click, so re-clicking zooms again
  onSelect: (id: number) => void;
};

export function clusterBounds(geom: GeoJSON.Polygon | GeoJSON.MultiPolygon) {
  const b = new maplibregl.LngLatBounds();
  const rings = geom.type === "Polygon" ? geom.coordinates : geom.coordinates.flat();
  rings.flat().forEach((c) => b.extend(c as [number, number]));
  return b;
}

export default function DistrictMap({ clusters, bbox, highOnly, selected, onSelect }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const selectRef = useRef(onSelect);
  useEffect(() => {
    selectRef.current = onSelect;
  });

  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({ container: ref.current, style: IMAGERY_STYLE, bounds: bbox, fitBoundsOptions: { padding: 30 } });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.on("load", () => {
      map.addSource("clusters", { type: "geojson", data: clusters as unknown as GeoJSON.FeatureCollection, promoteId: "id" });
      map.addSource("scan", {
        type: "geojson",
        data: { type: "Polygon", coordinates: [[[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]]] },
      });
      map.addLayer({ id: "scan", type: "line", source: "scan", paint: { "line-color": "#e6edf3", "line-width": 1, "line-dasharray": [3, 3], "line-opacity": 0.6 } });
      map.addLayer({
        id: "fill", type: "fill", source: "clusters",
// fade on close-up so the buildings underneath stay visible
        paint: {
          "fill-color": LOSS_COLOR,
          "fill-opacity": ["interpolate", ["linear"], ["zoom"],
            16, ["match", ["get", "confidence"], "high", 0.8, 0.35],
            18, ["match", ["get", "confidence"], "high", 0.35, 0.15]],
        },
      });
      map.addLayer({
        id: "recovered", type: "line", source: "clusters", filter: ["!=", ["get", "recovery_month"], null],
        paint: { "line-color": RECOVERED_COLOR, "line-width": 2.5 },
      });
      map.addLayer({
        id: "selected", type: "line", source: "clusters", filter: ["==", ["get", "id"], -1],
        paint: { "line-color": "#ffffff", "line-width": 3 },
      });
      map.on("click", "fill", (e) => {
        const id = e.features?.[0]?.properties?.id;
        if (id != null) selectRef.current(Number(id));
      });
      map.on("mouseenter", "fill", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "fill", () => (map.getCanvas().style.cursor = ""));
      mapRef.current = map;
      setReady(true);
    });
    return () => {
      mapRef.current = null;
      setReady(false);
      map.remove();
    };
  }, [clusters, bbox]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const conf: maplibregl.FilterSpecification = highOnly ? ["==", ["get", "confidence"], "high"] : ["boolean", true];
    map.setFilter("fill", conf);
    map.setFilter("recovered", ["all", conf, ["!=", ["get", "recovery_month"], null]]);
    map.setFilter("selected", ["==", ["get", "id"], selected?.id ?? -1]);
  }, [ready, highOnly, selected?.id]);

  // zoom only when a cluster is clicked, never on filter changes
  useEffect(() => {
    const map = mapRef.current;
    const f = clusters.features.find((x) => x.properties.id === selected?.id);
    if (ready && map && f) map.fitBounds(clusterBounds(f.geometry), { padding: 120, maxZoom: 18 });
  }, [ready, selected, clusters]);

  return <div ref={ref} className="h-full w-full" />;
}
