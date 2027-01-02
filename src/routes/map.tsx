import { Map as MapLibreMap, NavigationControl, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useCallback, useState } from "react";

import { useDocumentTitle } from "@/lib/use-document-title";
import { mapStyle } from "@/map/style";

import "maplibre-gl/dist/maplibre-gl.css";

setWorkerUrl(workerUrl);

// null without webgl, where the constructor throws
function createMap(container: HTMLElement): MapLibreMap | null {
  const styles = getComputedStyle(document.documentElement);
  try {
    const map = new MapLibreMap({
      container,
      style: mapStyle((name) => styles.getPropertyValue(name).trim()),
      center: [14.2, 47.6],
      zoom: 6,
    });
    map.addControl(new NavigationControl());
    return map;
  } catch {
    return null;
  }
}

export function MapPage() {
  useDocumentTitle("Map");
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  const attach = useCallback((container: HTMLDivElement) => {
    const map = createMap(container);
    if (!map) {
      setState("failed");
      return;
    }
    // only an error before the first load fails the map; listening replaces maplibre's own log
    map.on("error", ({ error }) => {
      console.error(error);
      setState((current) => (current === "loading" ? "failed" : current));
    });
    map.once("load", () => setState((current) => (current === "loading" ? "ready" : current)));
    return () => map.remove();
  }, []);

  return (
    <>
      <p className="text-sm">
        Map: <span className="font-mono">{state}</span>
      </p>
      <div ref={attach} className="h-[60dvh] w-full overflow-hidden rounded-xl border" />
    </>
  );
}
