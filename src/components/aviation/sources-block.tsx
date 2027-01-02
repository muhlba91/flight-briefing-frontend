import type { ReactNode } from "react";

import type { DataSource } from "@/api";
import { ExternalLink } from "@/components/external-link";
import { isHttpsUrl } from "@/components/official-briefing-link";
import { type TimeDisplay, tryFormatSinceToday } from "@/lib/time";

const KIND_LABELS: Record<DataSource["kind"], string> = {
  weather: "Weather",
  aerodromes: "Aerodromes",
};

function describeSource(
  source: DataSource,
  nowMs: number,
  timeDisplay: TimeDisplay,
  etdUtc: string | null | undefined,
): ReactNode {
  if (source.kind === "aerodromes") {
    return source.edition ? (
      <>
        , edition <bdi>{source.edition}</bdi>
      </>
    ) : null;
  }
  const parts = source.products.map((product) => product.toUpperCase());
  if (source.fetched_at) {
    parts.push(`fetched ${tryFormatSinceToday(source.fetched_at, nowMs, timeDisplay, etdUtc)}`);
  }
  return parts.length > 0 ? `: ${parts.join(", ")}` : null;
}

export function SourcesBlock({
  sources,
  nowMs,
  timeDisplay,
  etdUtc,
}: {
  sources: readonly DataSource[];
  // on the server's clock
  nowMs: number;
  timeDisplay: TimeDisplay;
  etdUtc?: string | null;
}) {
  if (sources.length === 0) {
    return null;
  }
  const kinds = [...new Set(sources.map((source) => source.kind))];
  return (
    <section
      aria-label="Sources"
      className="flex flex-col gap-2 border-t border-dashed border-border-strong pt-3 text-xs leading-relaxed text-muted-foreground"
    >
      <h2 className="font-bold text-foreground">Sources</h2>
      <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 wrap-anywhere">
        {kinds.map((kind) => (
          <div key={kind} className="contents">
            <dt className="font-bold text-foreground">{KIND_LABELS[kind]}</dt>
            <dd>
              {sources
                .filter((source) => source.kind === kind)
                .map((source) => (
                  <div key={`${source.name}-${source.url}-${source.edition}`}>
                    <ExternalLink href={source.url}>
                      <bdi>{source.name}</bdi>
                    </ExternalLink>
                    {describeSource(source, nowMs, timeDisplay, etdUtc)}
                  </div>
                ))}
            </dd>
          </div>
        ))}
      </dl>
      {/* a source without a page is the operator's own data, no provider */}
      {sources.some((source) => isHttpsUrl(source.url)) ? (
        <p>Not affiliated with these providers.</p>
      ) : null}
    </section>
  );
}
