import type { StyleSpecification } from "maplibre-gl";

// invented shapes: the style needs no tiles, glyphs or sprites from anywhere
const area = [
  [13.0, 47.2],
  [14.6, 47.0],
  [15.4, 47.9],
  [13.8, 48.3],
  [13.0, 47.2],
];

export function mapStyle(token: (name: string) => string): StyleSpecification {
  return {
    version: 8,
    sources: {
      area: {
        type: "geojson",
        data: {
          type: "Feature",
          properties: {},
          geometry: { type: "Polygon", coordinates: [area] },
        },
      },
    },
    layers: [
      { id: "land", type: "background", paint: { "background-color": token("--map-land") } },
      { id: "area", type: "fill", source: "area", paint: { "fill-color": token("--map-area") } },
      {
        id: "outline",
        type: "line",
        source: "area",
        paint: { "line-color": token("--map-line"), "line-width": 2 },
      },
    ],
  };
}
