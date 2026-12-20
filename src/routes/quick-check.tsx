import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Compass, Radio, Search } from "lucide-react";
import { useEffect, useState } from "react";

import { type AerodromeList, listAerodromes } from "@/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { extractErrorMessage, unwrapApiResult } from "@/lib/api-client";
import { aerodromesQueryKey } from "@/lib/query-keys";
import { formatSeedDate, resolveSeedStatus, seedStatusBadgeLabel } from "@/lib/seed-status";

const SEARCH_DEBOUNCE_MS = 200;

export function QuickCheckPage() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const trimmed = search.trim();
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [search]);

  const aerodromesQuery = useQuery<AerodromeList>({
    queryKey: aerodromesQueryKey(debouncedSearch),
    queryFn: async ({ signal }) =>
      unwrapApiResult(
        await listAerodromes(
          debouncedSearch ? { query: { q: debouncedSearch }, signal } : { signal },
        ),
      ),
  });

  const reference = aerodromesQuery.data?.reference;
  const items = aerodromesQuery.data?.items ?? [];
  const seedStatus = reference
    ? resolveSeedStatus(reference.default_seed_status, reference.valid_from, reference.valid_to)
    : null;
  const seedStatusLabel = seedStatus ? seedStatusBadgeLabel(seedStatus) : null;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">Quick Check</h1>
          <span className="rounded-full border border-border-strong bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
            Reference aerodromes
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Browse aerodromes, frequencies, and weather station coverage from the active reference
          seed.
        </p>
      </header>

      {reference ? (
        <section
          aria-label="Seed metadata"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm text-card-foreground shadow-card"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Seed:</span>
            <span className="font-mono text-xs font-semibold">{reference.edition}</span>
            <span className="text-xs text-muted-foreground">({reference.source})</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
            <span>
              Valid {formatSeedDate(reference.valid_from)} to {formatSeedDate(reference.valid_to)}{" "}
              UTC
            </span>
            {seedStatusLabel ? (
              <span className="rounded-full border border-dashed border-muted-foreground bg-surface-subtle px-2 py-0.5 font-semibold text-foreground">
                {seedStatusLabel}
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="aerodrome-search">Filter aerodromes by ICAO or name</Label>
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="aerodrome-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search ICAO code or aerodrome name"
            className="min-h-11 pl-9"
          />
        </div>
      </div>

      {aerodromesQuery.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading aerodromes...
        </p>
      ) : aerodromesQuery.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{extractErrorMessage(aerodromesQuery.error, "Could not load aerodromes.")}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void aerodromesQuery.refetch()}
            className="min-h-11"
          >
            Retry
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground shadow-card">
          <Compass className="mx-auto mb-2 size-5 text-muted-foreground" aria-hidden="true" />
          <p>
            {debouncedSearch
              ? `No aerodromes matched "${debouncedSearch}".`
              : "No aerodromes are loaded in the current reference seed."}
          </p>
        </div>
      ) : (
        <ul aria-label="Reference aerodromes" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {items.map((aerodrome) => (
            <li
              key={aerodrome.icao}
              className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold">{aerodrome.icao}</span>
                    <span className="rounded-full border border-border bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                      {aerodrome.ad_category}
                    </span>
                  </div>
                  <p className="truncate text-sm font-medium">{aerodrome.name}</p>
                </div>
                <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                  {aerodrome.elevation_ft} ft
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {aerodrome.primary_freq_mhz ? (
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Radio className="size-3.5" aria-hidden="true" />
                    {aerodrome.primary_ats_callsign ? `${aerodrome.primary_ats_callsign} ` : ""}
                    {aerodrome.primary_freq_mhz} MHz
                  </span>
                ) : null}
                <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-foreground">
                  {aerodrome.own_metar ? "Own METAR" : "Reference METAR"}
                </span>
                <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-foreground">
                  {aerodrome.own_taf ? "Own TAF" : "No own TAF"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
