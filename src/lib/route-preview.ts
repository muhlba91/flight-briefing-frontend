// relative, as the end-to-end tests read this file too, through their fixtures
import type { RoutePreview } from "../api/types.gen.ts";

// a preview which knows where the route ends, so that it has a destination, legs and totals
export type EndedPreview = RoutePreview & {
  destination: NonNullable<RoutePreview["destination"]>;
  totals: NonNullable<RoutePreview["totals"]>;
};

export function isEndedPreview(preview: RoutePreview): preview is EndedPreview {
  return !preview.last_point_required && Boolean(preview.destination && preview.totals);
}
