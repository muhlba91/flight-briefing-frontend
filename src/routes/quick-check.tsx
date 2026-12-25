import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { AlertCircle, Compass, Radio, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  type AerodromeList,
  type AerodromeSummary,
  type AircraftTypeDetail,
  type AircraftTypeList,
  deleteFlight,
  type FlightDetail,
  type FlightList,
  type FlightSummary,
  getQuickCheckDefaults,
  listAerodromes,
  listAircraftTypes,
  listFlights,
  listRegistrations,
  type QuickCheckDefaults,
  type RegistrationList,
} from "@/api";
import {
  DeleteFlightDialog,
  deleteFailureMessage,
  lateDeleteFailureMessage,
} from "@/components/aviation/delete-flight-dialog";
import { useDeviceClock } from "@/components/aviation/staleness";
import {
  QuickCheckForm,
  type QuickCheckFormHandle,
} from "@/components/quick-check/quick-check-form";
import { RecentQuickChecks } from "@/components/quick-check/recent-quick-checks";
import { ReadFailedNotice } from "@/components/read-failed-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isApiErrorStatus, isUnanswered, unwrapApiResult } from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import {
  forgetFlight,
  inSession,
  nextReadNumber,
  readFlightLists,
  receiveFlightList,
  SessionEndedError,
} from "@/lib/briefing-runs";
import {
  clearListFailure,
  isOfflineNetworkFailure,
  markListRetrying,
  recordListOnlineFailure,
  stopListRetrying,
  useListFailureState,
} from "@/lib/briefing-trust";
import { closeErrorToast, deleteFlightToastId } from "@/lib/error-toast";
import { formatFlightTitle } from "@/lib/flights";
import { useIsOffline } from "@/lib/online";
import {
  AIRCRAFT_TYPES_QUERY_KEY,
  aerodromesQueryKey,
  FLIGHTS_QUERY_KEY,
  flightDetailQueryKey,
  QUICK_CHECK_DEFAULTS_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
} from "@/lib/query-keys";
import { formatSeedDate, resolveSeedStatus, seedStatusBadgeLabel } from "@/lib/seed-status";
import type { TimeDisplay } from "@/lib/time";
import { useLateFailure } from "@/lib/use-dialog-request";

const SEARCH_DEBOUNCE_MS = 200;

export function QuickCheckPage() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const deviceNow = useDeviceClock(30_000);
  const listFailure = useListFailureState();
  const formHandleRef = useRef<QuickCheckFormHandle>(null);

  const timeDisplay: TimeDisplay = auth.settings?.time_display ?? "utc";
  const isSessionExpired = auth.status === "session-expired";
  const mutationsBlocked = isOffline || isSessionExpired;

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedIcao, setSelectedIcao] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<FlightSummary | null>(null);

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
    networkMode: "always",
    queryFn: async ({ signal }) => {
      try {
        return unwrapApiResult(
          await listAerodromes(
            debouncedSearch ? { query: { q: debouncedSearch }, signal } : { signal },
          ),
        );
      } catch (error) {
        if (!signal.aborted) {
          console.error("Failed to load aerodromes:", error);
        }
        throw error;
      }
    },
  });

  const defaultsQuery = useQuery<QuickCheckDefaults>({
    queryKey: QUICK_CHECK_DEFAULTS_QUERY_KEY,
    networkMode: "always",
    queryFn: async ({ signal }) => unwrapApiResult(await getQuickCheckDefaults({ signal })),
  });

  const registrationsQuery = useQuery<RegistrationList>({
    queryKey: REGISTRATIONS_QUERY_KEY,
    networkMode: "always",
    queryFn: async ({ signal }) => unwrapApiResult(await listRegistrations({ signal })),
  });

  const typesQuery = useQuery<AircraftTypeList>({
    queryKey: AIRCRAFT_TYPES_QUERY_KEY,
    networkMode: "always",
    queryFn: async ({ signal }) => unwrapApiResult(await listAircraftTypes({ signal })),
  });

  const flightsQuery = useQuery<FlightList>({
    queryKey: FLIGHTS_QUERY_KEY,
    networkMode: "always",
    retry: false,
    queryFn: async ({ signal }) => {
      const readNumber = nextReadNumber();
      try {
        const data = unwrapApiResult(await listFlights({ signal }));
        clearListFailure();
        return receiveFlightList(queryClient, data, readNumber);
      } catch (error) {
        if (!signal.aborted) {
          console.error("Failed to load recent quick checks:", error);
        }
        if (!signal.aborted && !isOfflineNetworkFailure(error)) {
          recordListOnlineFailure(
            "Could not load recent quick checks.",
            isApiErrorStatus(error, 401) ? "unauthorized" : "error",
          );
        } else {
          stopListRetrying();
        }
        throw error;
      }
    },
  });

  const reportLateFailure = useLateFailure();
  const deleteMutation = useMutation({
    mutationFn: async (flightId: string) => {
      const result = await inSession(deleteFlight({ path: { id: flightId } }));
      if (result.error !== undefined || !result.response?.ok) {
        unwrapApiResult(result);
      }
      return flightId;
    },
    onMutate: (flightId) => closeErrorToast(deleteFlightToastId(flightId)),
    onSuccess: (deletedId) => {
      setDeleteTarget(null);
      forgetFlight(deletedId, queryClient);
      void queryClient.invalidateQueries({ queryKey: QUICK_CHECK_DEFAULTS_QUERY_KEY });
    },
    onError: (error, flightId) => {
      if (error instanceof SessionEndedError) {
        setDeleteTarget(null);
        return;
      }
      console.error("Failed to delete flight:", error);
      // the dialog holds its flight apart from the list, so the message stays
      if (isApiErrorStatus(error, 404)) {
        forgetFlight(flightId, queryClient);
      } else if (isUnanswered(error)) {
        readFlightLists(queryClient);
      }
      const name = deleteTarget ? formatFlightTitle(deleteTarget) : "The flight";
      reportLateFailure(deleteFlightToastId(flightId), error, () =>
        lateDeleteFailureMessage(error, name),
      );
    },
  });

  const reference = aerodromesQuery.data?.reference;
  const items = aerodromesQuery.data?.items ?? [];
  const unfilteredAerodromes =
    queryClient.getQueryData<AerodromeList>(aerodromesQueryKey(""))?.items ?? items;

  const knownAerodromesByIcao = new Map<string, AerodromeSummary>();
  for (const item of unfilteredAerodromes) {
    knownAerodromesByIcao.set(item.icao.toUpperCase(), item);
  }
  for (const item of items) {
    knownAerodromesByIcao.set(item.icao.toUpperCase(), item);
  }

  const isTypesUnreadable = typesQuery.isError && !typesQuery.data;
  const typeById = new Map<string, AircraftTypeDetail>();
  for (const aircraftType of typesQuery.data?.items ?? []) {
    typeById.set(aircraftType.id, aircraftType);
  }

  const seedStatus = reference
    ? resolveSeedStatus(reference.default_seed_status, reference.valid_from, reference.valid_to)
    : null;
  const seedStatusLabel = seedStatus ? seedStatusBadgeLabel(seedStatus) : null;

  const recentQuickChecks = (flightsQuery.data?.items ?? []).filter(
    (flight) => flight.target_aerodrome !== null && flight.target_aerodrome !== undefined,
  );
  const getCachedDetail = (flightId: string) =>
    queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(flightId));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">Quick Check</h1>
          <span className="rounded-full border border-border-strong bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
            Single-aerodrome briefing
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Run a weather, runway wind and daylight check for one aerodrome from the active reference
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

      {typesQuery.isError ? (
        <ReadFailedNotice
          subject="aircraft types"
          hasData={Boolean(typesQuery.data)}
          isRetrying={typesQuery.isFetching}
          onRetry={() => void typesQuery.refetch()}
        />
      ) : null}

      <QuickCheckForm
        isTypesUnreadable={isTypesUnreadable}
        formRef={formHandleRef}
        deviceNow={deviceNow}
        timeDisplay={timeDisplay}
        isOffline={isOffline}
        isSessionExpired={isSessionExpired}
        defaults={defaultsQuery.data}
        defaultsPending={defaultsQuery.isPending}
        defaultsFetchStatus={defaultsQuery.fetchStatus}
        defaultsError={defaultsQuery.isError ? defaultsQuery.error : null}
        onRetryDefaults={() => {
          void queryClient
            .cancelQueries({ queryKey: QUICK_CHECK_DEFAULTS_QUERY_KEY })
            .then(() => defaultsQuery.refetch());
        }}
        registrations={registrationsQuery.data}
        registrationsPending={registrationsQuery.isPending}
        registrationsFetchStatus={registrationsQuery.fetchStatus}
        registrationsError={registrationsQuery.isError ? registrationsQuery.error : null}
        onRetryRegistrations={() => {
          void queryClient
            .cancelQueries({ queryKey: REGISTRATIONS_QUERY_KEY })
            .then(() => registrationsQuery.refetch());
        }}
        typeById={typeById}
        knownAerodromesByIcao={knownAerodromesByIcao}
        onSelectedIcaoChange={setSelectedIcao}
      />

      <RecentQuickChecks
        flights={recentQuickChecks}
        hasMore={Boolean(flightsQuery.data?.has_more)}
        deviceNow={deviceNow}
        timeDisplay={timeDisplay}
        getCachedDetail={getCachedDetail}
        deleteDisabled={mutationsBlocked}
        onDelete={setDeleteTarget}
        listFailure={listFailure}
        isOffline={isOffline}
        isSessionExpired={isSessionExpired}
        isRefetching={flightsQuery.isRefetching}
        lastUpdatedAt={flightsQuery.dataUpdatedAt}
        onRetry={() => {
          markListRetrying();
          void flightsQuery.refetch({ cancelRefetch: true });
        }}
      />

      <section aria-label="Aerodrome browser" className="flex flex-col gap-3">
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

        {aerodromesQuery.isError && items.length > 0 ? (
          <ReadFailedNotice
            subject="aerodromes"
            isRetrying={aerodromesQuery.isFetching}
            onRetry={() => void aerodromesQuery.refetch()}
          />
        ) : null}

        {items.length > 0 ? (
          <ul aria-label="Reference aerodromes" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {items.map((aerodrome) => {
              const selected = selectedIcao === aerodrome.icao.toUpperCase();
              return (
                <li key={aerodrome.icao}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => formHandleRef.current?.selectAerodrome(aerodrome.icao)}
                    className={cn(
                      "flex min-h-11 w-full cursor-pointer flex-col gap-2 rounded-xl border bg-card p-4 text-left text-card-foreground shadow-card transition-colors hover:border-primary/50 hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring",
                      selected ? "border-primary bg-accent-soft" : "border-border",
                    )}
                  >
                    <div className="flex w-full items-start justify-between gap-2">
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
                          {aerodrome.primary_ats_callsign
                            ? `${aerodrome.primary_ats_callsign} `
                            : ""}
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
                  </button>
                </li>
              );
            })}
          </ul>
        ) : isOffline ? (
          <p className="text-xs text-muted-foreground">
            Aerodrome list is unavailable while offline.
          </p>
        ) : aerodromesQuery.isPending ? (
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
              <span>Could not load aerodromes. Please try again.</span>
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
        ) : (
          <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground shadow-card">
            <Compass className="mx-auto mb-2 size-5 text-muted-foreground" aria-hidden="true" />
            <p>
              {debouncedSearch
                ? `No aerodromes matched "${debouncedSearch}".`
                : "No aerodromes are loaded in the current reference seed."}
            </p>
          </div>
        )}
      </section>

      <DeleteFlightDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            deleteMutation.reset();
          }
        }}
        flightLabel={deleteTarget ? formatFlightTitle(deleteTarget) : ""}
        isPending={deleteMutation.isPending}
        errorMessage={
          deleteMutation.isError && !(deleteMutation.error instanceof SessionEndedError)
            ? deleteFailureMessage(deleteMutation.error)
            : null
        }
        isAlreadyDeleted={isApiErrorStatus(deleteMutation.error, 404)}
        isSessionExpired={isSessionExpired}
        onConfirm={() => {
          if (deleteTarget) {
            deleteMutation.mutate(deleteTarget.id);
          }
        }}
      />
    </div>
  );
}
