import * as maplibregl from "maplibre-gl";

// MapLibre v6 no longer inlines its web worker: it must be served as a file.
// `npm install` copies it to public/ (see "postinstall" in package.json).
maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";

// Inline styles: the map always loads, even offline. Base tiles are an optional raster layer;
// if they fail, buildings and heatmaps still render on the dark background.
function rasterStyle(tiles: string, attribution: string, opacity = 1, maxzoom = 19): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: { base: { type: "raster", tiles: [tiles], tileSize: 256, attribution, maxzoom } },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#0b0f14" } },
      { id: "base", type: "raster", source: "base", paint: { "raster-opacity": opacity } },
    ],
  };
}

/** City overview: dark grey streets. */
export const BASE_STYLE = rasterStyle(
  `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`,
  "Esri, HERE, Garmin, © OpenStreetMap contributors",
  1,
  15, // past z15 Esri serves "Map data not yet available" tiles outside big cities; MapLibre overzooms instead
);

/** Building close-up: very-high-resolution imagery, dimmed so the radar pixels stay readable. */
export const IMAGERY_STYLE = rasterStyle(
  `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
  "Esri, Maxar, Earthstar Geographics (imagery date unknown — context only)",
  0.55,
);

export { maplibregl };
