import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { AlertCircle, RefreshCw, WifiOff } from "lucide-react";
import { type ChangeEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import type {
  AircraftTypeDetail,
  ErrorCode,
  PerfOptions,
  RegistrationDetail,
  RouteAlternate,
  RouteLastPoint,
  RoutePreview,
  RoutePreviewRequest,
} from "@/api";
import { useDeviceClock } from "@/components/aviation/staleness";
import { DepartureFields } from "@/components/departure-fields";
import { LockedFields } from "@/components/locked-fields";
import { ReadFailedNotice } from "@/components/read-failed-notice";
import { RetryButton } from "@/components/retry-button";
import { AltitudeField, parseAltitudeFt } from "@/components/route/altitude-field";
import { CruiseField } from "@/components/route/cruise-field";
import { LastPointAnswer, LastPointQuestion, RoutePoints } from "@/components/route/last-point";
import { NoAircraftNote } from "@/components/route/no-aircraft-note";
import { flatCruiseKt, RouteLegs } from "@/components/route/route-legs";
import { RouteNote } from "@/components/route/route-note";
import { RoutePreviewNotes } from "@/components/route/route-preview-notes";
import { RouteSelect } from "@/components/route/route-select";
import { SkyDemonFiles } from "@/components/route/sky-demon-files";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  extractValidationMessages,
  isApiErrorCode,
  isApiErrorStatus,
  serverNowMs,
} from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import { isolate } from "@/lib/bidi";
import {
  cruiseOptions,
  isSamePerfOptions,
  pruneOptions,
  resolvePerfOptions,
} from "@/lib/cruise-settings";
import { closeErrorToast, showErrorToast } from "@/lib/error-toast";
import {
  describeAerodromeOption,
  describeAircraftOption,
  describeAlternateOption,
  ETD_PAST,
  ETD_PAST_NOTE,
  ETD_PAST_WINDOW,
} from "@/lib/flight-fields";
import { routeSubmit, SESSION_ENDED_REFUSAL, useRouteSubmitState } from "@/lib/flight-submit";
import { focusAlertIfSafe } from "@/lib/focus";
import { useIsOffline } from "@/lib/online";
import { aerodromesQueryOptions, registrationsQueryOptions } from "@/lib/queries";
import {
  AERODROMES_QUERY_KEY,
  AIRCRAFT_TYPES_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
} from "@/lib/query-keys";
import {
  canRetryHelp,
  describePreviewFailure,
  describeRefusedRoute,
  GPX_REQUIRED_TEXT,
  isGpxRefusal,
  isPlanRefusal,
  type RouteFile,
  type RouteFiles,
  type RouteProblem,
  readRouteFiles,
} from "@/lib/route-import";
import { type EndedPreview, isEndedPreview } from "@/lib/route-preview";
import { describeLimit, MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from "@/lib/text-limit";
import {
  combineUtcDateAndTime,
  splitIsoToUtcDateAndTime,
  type TimeDisplay,
  tryFormatAviationDateTime,
} from "@/lib/time";
import { useAircraftCruise } from "@/lib/use-aircraft-cruise";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useRoutePreview } from "@/lib/use-route-preview";
import { useShownLoadError } from "@/lib/use-shown-load-error";

const ROUTE_TOAST_ID = "route-import";

// how long after the last digit the times are asked for again
const ALTITUDE_DELAY_MS = 500;

interface Entries {
  // null while the pilot has typed none, so that the preview can name the route
  name: string | null;
  description: string;
  date: string;
  time: string;
  isEtdEntered: boolean;
  // null for the aircraft the preview picks
  registrationId: string | null;
  // null for the alternate of the files, "none" for no alternate
  alternate: string | null;
  // null for those of the aircraft
  cruise: PerfOptions | null;
  // the aircraft which the choice was made with, which the pilot need not have picked
  cruiseAircraft: string | null;
  // the answer on the last point, null while there is none
  lastPoint: RouteLastPoint | null;
  // of the legs for which the .gpx file has none
  altitude: string;
}

const NO_ENTRIES: Entries = {
  name: null,
  description: "",
  date: "",
  time: "",
  isEtdEntered: false,
  registrationId: null,
  alternate: null,
  cruise: null,
  cruiseAircraft: null,
  lastPoint: null,
  altitude: "",
};

// files of which the route can be read
type GpxFiles = RouteFiles & Required<Pick<RouteFiles, "gpx">>;

function hasGpx(files: RouteFiles): files is GpxFiles {
  return files.gpx !== undefined;
}

function buildPreviewBody(
  files: GpxFiles,
  entries: Entries,
  // the aircraft which stands in, which the pilot has not picked
  standIn: string | null = null,
): RoutePreviewRequest {
  const etd = entries.isEtdEntered ? combineUtcDateAndTime(entries.date, entries.time) : null;
  const altitude = parseAltitudeFt(entries.altitude);
  return {
    gpx_xml: files.gpx.xml,
    ...(files.plan ? { flightplan_xml: files.plan.xml } : {}),
    // sent with a .flightplan file too, so that a contradiction is said
    ...(entries.lastPoint ? { last_point: entries.lastPoint } : {}),
    ...(altitude === null ? {} : { missing_altitude_ft: altitude }),
    ...(entries.registrationId
      ? { registration_id: entries.registrationId }
      : entries.cruise && entries.cruiseAircraft
        ? { registration_id: entries.cruiseAircraft }
        : standIn
          ? { registration_id: standIn }
          : {}),
    ...(etd ? { etd_utc: etd.toISOString() } : {}),
    ...(entries.cruise ? { perf_options: entries.cruise } : {}),
    // left out while unchanged, as then the one of the files counts
    ...(entries.alternate === null
      ? {}
      : { alternate_icao: entries.alternate === "none" ? null : entries.alternate }),
  };
}

// what other files are read with again; the alternate is the one of the new files
type KeptEntry = "registration_id" | "etd_utc" | "perf_options";

const ENTRY_NAMES: Record<KeptEntry, string> = {
  registration_id: "aircraft",
  etd_utc: "ETD",
  perf_options: "cruise settings",
};

const ENTRY_DEFAULTS: Record<KeptEntry, Partial<Entries>> = {
  registration_id: { registrationId: null, cruise: null },
  etd_utc: { isEtdEntered: false, date: "", time: "" },
  perf_options: { cruise: null },
};

function findRefusedEntry(error: unknown, body: RoutePreviewRequest): KeptEntry | undefined {
  const fields: unknown[] = extractValidationMessages(error).map(({ field }) => field);
  if (isApiErrorCode(error, "registration_not_found")) {
    fields.push("registration_id");
  }
  return (Object.keys(ENTRY_NAMES) as KeptEntry[]).find(
    (entry) => body[entry] !== undefined && fields.includes(entry),
  );
}

function hasCode(error: unknown, code: string): boolean {
  return (
    isApiErrorCode(error, code as ErrorCode) ||
    extractValidationMessages(error).some((message) => message.code === code)
  );
}

function describeEtdNote({
  preview,
  isEtdEntered,
  isEtdOver,
  isCurrent,
  hasPlan,
}: {
  preview: RoutePreview | null;
  // whether a .flightplan file was chosen, which could have an ETD
  hasPlan: boolean;
  isEtdEntered: boolean;
  // by the clock
  isEtdOver: boolean;
  // whether the preview is the one of the entries
  isCurrent: boolean;
}): string | null {
  if (!preview) {
    return null;
  }
  if (!isEtdEntered) {
    return preview.file_etd_utc || !hasPlan ? null : "The .flightplan file has no ETD.";
  }
  const isPastByPreview = isCurrent && preview.warnings.some(({ code }) => code === "etd_in_past");
  if (isPastByPreview) {
    return `${ETD_PAST}, so the preview has no arrival times. ${ETD_PAST_WINDOW}`;
  }
  return isEtdOver ? ETD_PAST_NOTE : null;
}

// what the preview says of the aircraft of the file, which a request for one aircraft does not repeat
interface FileAnswer {
  source: NonNullable<RoutePreview["aircraft"]>["source"] | undefined;
  unmatched: RoutePreview["warnings"];
}

function withFileAnswer(preview: RoutePreview, file: FileAnswer | null): RoutePreview {
  const { aircraft, warnings } = preview;
  if (!file?.source || !aircraft) {
    return preview;
  }
  const isSaid = warnings.some(({ code }) => code === "unmatched_registration");
  return {
    ...preview,
    aircraft: { ...aircraft, source: file.source },
    warnings: isSaid ? warnings : [...file.unmatched, ...warnings],
  };
}

function describeCruiseHint({
  choice,
  settings,
  registration,
  type,
  kept,
}: {
  choice: PerfOptions | null;
  // those which are shown
  settings: PerfOptions | null;
  registration: RegistrationDetail | undefined;
  type: AircraftTypeDetail | undefined;
  // the aircraft was changed to one of the same type, with a choice of the pilot
  kept: boolean;
}): string | undefined {
  if (!registration || !type) {
    return undefined;
  }
  const name = isolate(registration.registration);
  if (cruiseOptions(type).length === 0) {
    return "This type has no cruise tables.";
  }
  if (choice) {
    return kept
      ? `Kept, as ${name} is the same type as before.`
      : "The default sets the times. The others are kept for fuel planning, which comes later.";
  }
  if (!settings) {
    return "The type has no default cruise setting. Choose one, or the default cruise speed is used.";
  }
  return isSamePerfOptions(settings, registration.preferred_perf_options)
    ? `Preferred settings of ${name}.`
    : `Default of the type ${isolate(type.code)}, as ${name} has no preferred settings.`;
}

function sameRegistration(one: string, other: string): boolean {
  const plain = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return plain(one) === plain(other);
}

// a .flightplan file which was added to a shown route
interface Added {
  entries: Entries;
  // the preview which was shown when the file was added
  before: RoutePreview;
  answer: RoutePreview | null;
  // of an accepted .flightplan file
  isReplacement: boolean;
}

function isSamePlace(one: RouteAlternate, other: RouteAlternate | null | undefined): boolean {
  return one.icao === other?.icao && one.lat === other?.lat && one.lon === other?.lon;
}

// what a .flightplan file which was added later has done to the form
function describeAdded(
  { entries, before }: Added,
  answer: RoutePreview,
  chosen: string | undefined,
): string {
  const kept = [
    entries.name === null ? null : "name",
    entries.description ? "description" : null,
    entries.isEtdEntered && combineUtcDateAndTime(entries.date, entries.time) ? "ETD" : null,
    entries.registrationId ? "aircraft" : null,
    entries.cruise ? "cruise settings" : null,
    entries.alternate === null ? null : "alternate",
    parseAltitudeFt(entries.altitude) !== null && answer.legs.some((leg) => leg.altitude_typed)
      ? "altitude"
      : null,
  ].filter((part) => part !== null);
  const isEtdPast = answer.warnings.some(({ code }) => code === "etd_in_past");
  const filled = [
    !entries.isEtdEntered && answer.file_etd_utc && !isEtdPast && answer.etd_utc !== before.etd_utc
      ? "ETD"
      : null,
    !entries.registrationId && !entries.cruise && answer.aircraft?.source === "flightplan"
      ? `aircraft ${isolate(answer.aircraft.registration)}`
      : null,
    entries.alternate === null &&
    answer.alternate &&
    !isSamePlace(answer.alternate, before.alternate)
      ? `alternate ${describeAlternateOption(answer.alternate)}`
      : null,
  ].filter((part) => part !== null);
  const named = answer.file_registration;
  const text = [
    kept.length > 0 ? `Your entries are kept: ${kept.join(", ")}.` : null,
    filled.length > 0 ? `Filled from the .flightplan file: ${filled.join(", ")}.` : null,
    named && chosen && !sameRegistration(named, chosen)
      ? `The .flightplan file names ${isolate(named)}, you chose ${isolate(chosen)}, which stays.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  return text || "It filled in no new values.";
}

function describeNoTimes({
  isPreviewed,
  isAltitudeMissing,
  hasNoAircraft,
}: {
  // whether the preview names an aircraft
  isPreviewed: boolean;
  isAltitudeMissing: boolean;
  // whether the list is there and has no active one
  hasNoAircraft: boolean;
}): string | undefined {
  if (isPreviewed) {
    return isAltitudeMissing ? "No times: enter the altitude for the legs without one." : undefined;
  }
  return hasNoAircraft
    ? "No times: you have no active aircraft."
    : "No times: no aircraft is chosen.";
}

function describeBlocked({
  isOffline,
  isSessionExpired,
  isReading,
  isUpdating,
  failure,
  isAsking,
  altitude,
  hasNoAircraft,
  missing,
  passedFileEtd,
  hasNoTimes,
  isTextTooLong,
}: {
  isOffline: boolean;
  isSessionExpired: boolean;
  isReading: boolean;
  isUpdating: boolean;
  failure: string | null;
  isAsking: boolean;
  altitude: "missing" | "invalid" | null;
  // no active aircraft in the list
  hasNoAircraft: boolean;
  missing: string[];
  passedFileEtd: string | null;
  hasNoTimes: boolean;
  isTextTooLong: boolean;
}): string | null {
  if (isOffline) {
    return "Offline: a briefing can be created once you are online again.";
  }
  if (isSessionExpired) {
    return "Sign in again to create the briefing.";
  }
  if (isReading) {
    return "The files are being read.";
  }
  if (isUpdating) {
    return "The times are being updated.";
  }
  if (failure) {
    return failure;
  }
  if (hasNoAircraft) {
    return "Add an aircraft to create the briefing.";
  }
  if (isAsking) {
    return "Still missing: what the last point is.";
  }
  if (altitude) {
    return altitude === "missing" ? "Still missing: the altitude." : "Correct the altitude.";
  }
  if (missing.length > 0) {
    return `Still missing: ${missing.join(", ")}.`;
  }
  if (passedFileEtd) {
    return passedFileEtd;
  }
  if (hasNoTimes) {
    return "The aircraft has no usable cruise speed. Set one in Aircraft & Profiles or choose another aircraft.";
  }
  return isTextTooLong ? "Shorten the name or the description." : null;
}

// the arrival times of an ETD which is being entered are not those of the entry
function withoutArrivals(preview: EndedPreview): EndedPreview {
  return { ...preview, totals: { ...preview.totals, eta_utc: null, alternate_eta_utc: null } };
}

function describeCreateRefusal(error: unknown): string | null {
  if (isApiErrorStatus(error, 401)) {
    return SESSION_ENDED_REFUSAL;
  }
  const problem = describeRefusedRoute(error);
  return problem && `No flight was created. ${problem.title}. ${problem.text}`;
}

function ProblemCard({
  problem,
  onRetry,
  isRetrying = false,
}: {
  problem: RouteProblem;
  onRetry?: () => void;
  isRetrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
    >
      <div className="flex min-w-0 items-start gap-2">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-bold">{problem.title}</p>
          <p className="text-foreground">{problem.text}</p>
        </div>
      </div>
      {onRetry ? <RetryButton label="Try again" isRetrying={isRetrying} onClick={onRetry} /> : null}
    </div>
  );
}

function LeaveDialog({
  isOpen,
  onStay,
  onLeave,
}: {
  isOpen: boolean;
  onStay: () => void;
  onLeave: () => void;
}) {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => (open ? undefined : onStay())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Leave New Route?</DialogTitle>
          <DialogDescription>The loaded file and your entries are lost.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onStay} className="min-h-11">
            Stay
          </Button>
          <Button type="button" variant="destructive" onClick={onLeave} className="min-h-11">
            Leave
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NewRoutePage() {
  useDocumentTitle("New Route");
  const auth = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const deviceNow = useDeviceClock(30_000);
  const timeDisplay: TimeDisplay = auth.settings?.time_display ?? "utc";
  const isSessionExpired = auth.status === "session-expired";

  const [files, setFiles] = useState<RouteFiles>({});
  const [fileProblem, setFileProblem] = useState<RouteProblem | null>(null);
  // why a .flightplan file was left out, until files are chosen again
  const [planProblem, setPlanProblem] = useState<RouteProblem | null>(null);
  // the chosen files as of now, and the .flightplan file with which a preview came
  const filesRef = useRef<RouteFiles>({});
  const acceptedPlanRef = useRef<RouteFile | undefined>(undefined);
  const [isReading, setIsReading] = useState(false);
  const [entries, setEntries] = useState(NO_ENTRIES);
  const [fileAlternate, setFileAlternate] = useState<RouteAlternate | null>(null);
  const selectionRef = useRef(0);
  const statusRef = useRef<HTMLDivElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const wasPendingRef = useRef(false);
  const isCreatedRef = useRef(false);

  const submit = useRouteSubmitState();
  const isPending = submit.status === "pending";
  // what a change of the aircraft did to the choice of cruise settings
  const [cruiseChange, setCruiseChange] = useState<"kept" | "replaced" | "dropped" | null>(null);
  const [fileAnswer, setFileAnswer] = useState<FileAnswer | null>(null);
  // what the last preview was asked with, to tell whose settings it holds
  const [answered, setAnswered] = useState<RoutePreviewRequest | null>(null);
  // the entries which were left out because the route could not be read with them
  const [dropped, setDropped] = useState<string[]>([]);
  // the preview which asked for the last point, whose points the question names
  const [asked, setAsked] = useState<RoutePreview | null>(null);
  const [isQuestionOpen, setIsQuestionOpen] = useState(false);
  const [added, setAdded] = useState<Added | null>(null);
  const [isAnswerFocusDue, setIsAnswerFocusDue] = useState(false);
  // an alternate which was picked before the answer made the last point the alternate
  const [isPickKept, setIsPickKept] = useState(false);
  // a typed altitude which is not asked for yet
  const [isAltitudeDue, setIsAltitudeDue] = useState(false);
  const altitudeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dropAltitudeTimer = () => {
    clearTimeout(altitudeTimerRef.current);
    setIsAltitudeDue(false);
  };
  useEffect(() => () => clearTimeout(altitudeTimerRef.current), []);

  // whether the list of aircraft may be read again: once for each preview, or a list which stays the
  // same would be read without end
  const isListReadDueRef = useRef(false);
  // nothing is sent again for an aircraft which is gone or inactive
  const [refusedAircraft, setRefusedAircraft] = useState<{ id: string; listedAt: number }[]>([]);
  const readListedAt = () => queryClient.getQueryState(REGISTRATIONS_QUERY_KEY)?.dataUpdatedAt ?? 0;
  // the aircraft which stands in, none after it was given up; set while rendering, a new object for
  // each time, so that each one is previewed
  const [standIn, setStandIn] = useState<{ id: string | null; gone?: string } | null>(null);
  const dropRefusedAircraft = (failure: unknown, id: string | null | undefined): boolean => {
    const isRefused =
      hasCode(failure, "registration_not_found") || hasCode(failure, "inactive_registration");
    if (isRefused) {
      // the refusal has the list read already
      isListReadDueRef.current = false;
      setCruiseChange(entries.cruise ? "dropped" : null);
      setEntries((current) => ({
        ...current,
        registrationId: null,
        cruise: null,
        cruiseAircraft: null,
      }));
      setStandIn((current) => (current?.id === id ? null : current));
      if (id) {
        setRefusedAircraft((current) => [...current, { id, listedAt: readListedAt() }]);
      }
    }
    return isRefused;
  };
  // the failure after which another try helps, as it goes without the pick
  const [droppedPickBy, setDroppedPickBy] = useState<unknown>(null);
  // the ref is read by answers which come before the next render
  const changeFiles = (next: RouteFiles) => {
    setFiles(next);
    filesRef.current = next;
  };
  const onPreviewError = (failure: unknown, body: RoutePreviewRequest, hadPreview: boolean) => {
    // the route is read without a .flightplan file which is refused
    if (body.flightplan_xml !== undefined && isPlanRefusal(failure)) {
      const accepted = acceptedPlanRef.current;
      const earlier = accepted?.xml === body.flightplan_xml ? undefined : accepted;
      const problem = describePreviewFailure(failure);
      changeFiles({ gpx: filesRef.current.gpx, plan: earlier });
      setPlanProblem(
        earlier
          ? {
              title: problem.title,
              text: `The new .flightplan file was refused, the earlier one stays. ${problem.text}`,
            }
          : problem,
      );
      setAdded(null);
      const { flightplan_xml: _refused, ...next } = body;
      return earlier ? { ...next, flightplan_xml: earlier.xml } : next;
    }
    // its field is empty again
    if (!hadPreview && isGpxRefusal(failure)) {
      changeFiles({ plan: filesRef.current.plan });
    }
    // the next request leaves the choice to the server
    if (dropRefusedAircraft(failure, body.registration_id)) {
      setDroppedPickBy(body.registration_id ? failure : null);
      void queryClient.invalidateQueries({ queryKey: REGISTRATIONS_QUERY_KEY });
    }
    if (hasCode(failure, "aerodrome_not_found")) {
      void queryClient.invalidateQueries({ queryKey: AERODROMES_QUERY_KEY });
    }
    const isCruiseGone = hasCode(failure, "unknown_cruise_setting");
    if (isCruiseGone) {
      void queryClient.invalidateQueries({ queryKey: AIRCRAFT_TYPES_QUERY_KEY });
    }
    // without a preview there is no form which could change the entry, nor with one a box to untick
    // a setting which the type lost
    const entry = hadPreview && !isCruiseGone ? undefined : findRefusedEntry(failure, body);
    if (!entry) {
      return undefined;
    }
    const next = { ...body };
    delete next[entry];
    const problem = describePreviewFailure(failure);
    setEntries((current) => ({ ...current, ...ENTRY_DEFAULTS[entry] }));
    const names = [`${ENTRY_NAMES[entry]} (${problem.title})`];
    // settings which were chosen with a refused aircraft go with it
    if (entry === "registration_id" && next.perf_options) {
      delete next.perf_options;
      names.push(ENTRY_NAMES.perf_options);
      setCruiseChange(null);
    }
    setDropped((current) => [...current, ...names]);
    return next;
  };
  const onPreview = (answer: RoutePreview, body: RoutePreviewRequest) => {
    isListReadDueRef.current = true;
    setAnswered(body);
    if (answer.last_point_required) {
      setAsked(answer);
    }
    if (body.flightplan_xml !== undefined) {
      const { plan } = filesRef.current;
      if (plan?.xml === body.flightplan_xml) {
        // a pick keeps the answer from naming the alternate of a new file, so none is offered
        const isNewPlan = acceptedPlanRef.current?.xml !== plan.xml;
        if (isNewPlan && body.alternate_icao !== undefined) {
          setFileAlternate(null);
        }
        acceptedPlanRef.current = plan;
      }
      setAdded((current) => current && { ...current, answer: current.answer ?? answer });
    }
    if (body.registration_id === undefined) {
      setFileAnswer({
        source: answer.aircraft?.source,
        unmatched: answer.warnings.filter(({ code }) => code === "unmatched_registration"),
      });
    }
    if (body.alternate_icao === undefined) {
      setFileAlternate(answer.alternate ?? null);
    }
    // without an entry of the pilot the fields are those of the answer, also when it has none
    const split = (answer.etd_utc && splitIsoToUtcDateAndTime(answer.etd_utc)) || {
      date: "",
      time: "",
    };
    const named = answer.aircraft?.registration_id;
    setEntries((current) => ({
      ...current,
      ...(current.isEtdEntered ? {} : split),
      // picked settings which lost their aircraft hold for the one which the server takes
      ...(current.cruise && !current.cruiseAircraft && named ? { cruiseAircraft: named } : {}),
    }));
  };
  const { preview, isUpdating, error, request, reset, hasAnswer } = useRoutePreview(
    onPreview,
    onPreviewError,
  );

  const registrationsQuery = useQuery(registrationsQueryOptions);
  const aerodromesQuery = useQuery(aerodromesQueryOptions());
  const cruise = useAircraftCruise();
  const typesError = useShownLoadError(cruise.typesQuery);
  const registrationsError = useShownLoadError(registrationsQuery);
  const aerodromesError = useShownLoadError(aerodromesQuery);

  // the list does not offer what the preview names, so it may have changed since it was read
  const listed = registrationsQuery.data?.items;
  useEffect(() => {
    const named = preview?.aircraft?.registration_id;
    const isOffered = listed?.some(({ id, active }) => id === named && active);
    if (named && listed && !isOffered && isListReadDueRef.current) {
      isListReadDueRef.current = false;
      void queryClient.invalidateQueries({ queryKey: REGISTRATIONS_QUERY_KEY });
    }
  }, [preview, listed, queryClient]);

  // the preview with times and entries; null while the last point is asked for
  const ended = preview && isEndedPreview(preview) ? preview : null;
  // the button which had the focus is gone with the first preview, and with the answer on the last
  // point
  const step = ended ? "ended" : preview ? "asked" : null;
  useEffect(() => {
    if (step) {
      focusAlertIfSafe(headingRef.current);
    }
  }, [step]);

  // files which are still being read when the page is left are not sent
  useEffect(
    () => () => {
      selectionRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    // a failure said as a toast belongs to files which are gone
    routeSubmit.clearError();
    return routeSubmit.registerView((flightId) => {
      isCreatedRef.current = true;
      return navigate({ to: "/flights/$flightId", params: { flightId } });
    });
  }, [navigate]);

  useEffect(() => {
    if (isPending) {
      wasPendingRef.current = true;
      focusAlertIfSafe(statusRef.current);
    } else if (wasPendingRef.current) {
      wasPendingRef.current = false;
      focusAlertIfSafe(errorRef.current);
    }
  }, [isPending]);

  const change = (patch: Partial<Entries>) => {
    // the name and the description change nothing of the route
    const isForPreview = !("name" in patch) && !("description" in patch);
    // that a flight may have been created stays true while it is only named anew
    const isResultUnknown = ["timed_out", "unanswered", "offline_aborted"].includes(submit.status);
    if (isForPreview || !isResultUnknown) {
      routeSubmit.clearError();
    }
    setFileProblem(null);
    const next = { ...entries, ...patch };
    setEntries(next);
    // the answer on the last point opens the form, which has to say what was left out before
    if (isForPreview && !("lastPoint" in patch)) {
      setDropped([]);
    }
    // the note of an added file stays until its answer has been shown, and counts what was typed
    // since
    setAdded((current) => {
      if (!current) {
        return null;
      }
      if (current.answer) {
        return isForPreview ? null : current;
      }
      return { ...current, entries: { ...current.entries, ...patch } };
    });
    if ("alternate" in patch) {
      setIsPickKept(false);
    }
    const isEtdIncomplete =
      ("date" in patch || "time" in patch) && !combineUtcDateAndTime(next.date, next.time);
    if (!hasGpx(files) || !isForPreview || isEtdIncomplete) {
      return;
    }
    dropAltitudeTimer();
    if (!("altitude" in patch)) {
      void request(buildPreviewBody(files, next, standIn?.id));
    } else if (!next.altitude.trim() || parseAltitudeFt(next.altitude) !== null) {
      // not for each digit
      setIsAltitudeDue(true);
      altitudeTimerRef.current = setTimeout(() => {
        setIsAltitudeDue(false);
        void request(buildPreviewBody(files, next, standIn?.id));
      }, ALTITUDE_DELAY_MS);
    }
  };

  const chooseFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    // the same file can be chosen again
    event.target.value = "";
    if (chosen.length === 0) {
      return;
    }
    selectionRef.current += 1;
    const selection = selectionRef.current;
    setFileProblem(null);
    setPlanProblem(null);
    setIsReading(true);
    const result = await readRouteFiles(chosen);
    if (selectionRef.current !== selection) {
      return;
    }
    setIsReading(false);
    if ("title" in result) {
      setFileProblem(result);
      // a loaded route stays, also one which is still awaited; without one nothing of earlier files
      // is worth keeping
      if (!hasAnswer() && !isUpdating) {
        reset();
        if (filesRef.current.gpx) {
          changeFiles({});
        }
      }
      return;
    }
    routeSubmit.clearError();
    closeErrorToast(ROUTE_TOAST_ID);
    dropAltitudeTimer();
    setDropped([]);
    // a new .gpx file replaces the route, so a .flightplan file is held only while there was none
    const chosenFiles: RouteFiles = files.gpx && result.gpx ? result : { ...files, ...result };
    changeFiles(chosenFiles);
    // settings which were chosen for the aircraft which stands in must not make it that of the files
    const isStandInCruise =
      !entries.registrationId && standIn?.id && entries.cruiseAircraft === standIn.id;
    const held: Entries = isStandInCruise
      ? { ...entries, cruise: null, cruiseAircraft: null }
      : entries;
    setStandIn(null);
    // the .flightplan file of a route which is shown: typed entries stay
    // also while the route is still read
    if (!result.gpx && hasGpx(chosenFiles)) {
      setFileAnswer(null);
      setIsQuestionOpen(false);
      const isReplacement = acceptedPlanRef.current !== undefined;
      setEntries(held);
      if (isStandInCruise) {
        setCruiseChange("dropped");
      }
      setAdded(preview && { entries: held, before: preview, answer: null, isReplacement });
      void request(buildPreviewBody(chosenFiles, held));
      return;
    }
    reset();
    setFileAlternate(null);
    setFileAnswer(null);
    setAnswered(null);
    setCruiseChange(null);
    setAsked(null);
    setIsQuestionOpen(false);
    setIsAnswerFocusDue(false);
    setIsPickKept(false);
    setAdded(null);
    // that of another route
    acceptedPlanRef.current = undefined;
    const next: Entries = {
      ...held,
      alternate: null,
      // those of the route before
      lastPoint: null,
      altitude: "",
      // the new files may name another aircraft, unless one was picked
      ...(entries.registrationId ? {} : { cruise: null }),
      ...(entries.isEtdEntered ? {} : { date: "", time: "" }),
    };
    setEntries(next);
    if (hasGpx(chosenFiles)) {
      void request(buildPreviewBody(chosenFiles, next));
    }
  };

  // the route is read anew from the .gpx file alone, so that nothing of the other one stays
  const removePlan = () => {
    const remaining: RouteFiles = { gpx: files.gpx };
    setStandIn(null);
    routeSubmit.clearError();
    closeErrorToast(ROUTE_TOAST_ID);
    dropAltitudeTimer();
    reset();
    changeFiles(remaining);
    acceptedPlanRef.current = undefined;
    setFileProblem(null);
    setPlanProblem(null);
    setDropped([]);
    setAdded(null);
    setFileAlternate(null);
    setFileAnswer(null);
    setAnswered(null);
    setAsked(null);
    setIsQuestionOpen(false);
    setIsAnswerFocusDue(false);
    setIsPickKept(false);
    setCruiseChange(null);
    // what was picked or typed stays; the last point is asked for anew
    const next: Entries = {
      ...entries,
      lastPoint: null,
      // the aircraft of the .flightplan file goes with it
      ...(entries.registrationId ? {} : { cruiseAircraft: null }),
      ...(entries.isEtdEntered ? {} : { date: "", time: "" }),
    };
    setEntries(next);
    if (hasGpx(remaining)) {
      void request(buildPreviewBody(remaining, next));
    }
    // the button is gone with the file
    headingRef.current?.focus();
  };

  const activeRegistrations = (registrationsQuery.data?.items ?? []).filter((reg) => reg.active);
  const aircraftOptions = activeRegistrations.map((reg) => ({
    value: reg.id,
    label: describeAircraftOption(reg),
  }));
  const previewed = preview?.aircraft;
  // the preview names its aircraft before the list is there, or when the list failed
  if (previewed && !registrationsQuery.data) {
    aircraftOptions.push({
      value: previewed.registration_id,
      label: describeAircraftOption(previewed),
    });
  }
  // after a refused pick the preview still names the aircraft of before; none is selected, so that
  // every one can be picked, that one too
  const isPickDropped = error !== null && droppedPickBy === error;
  // a preview can still name an aircraft which stood in and was given up since
  const isGivenUp =
    standIn?.gone !== undefined &&
    answered?.registration_id === standIn.gone &&
    !entries.registrationId;
  const wantedRegistrationId =
    entries.registrationId ??
    (isPickDropped || isGivenUp ? null : previewed?.registration_id) ??
    standIn?.id ??
    null;
  // the list which offered a refused aircraft still does until it is read again
  const isRefusedAircraft = (id: string) =>
    refusedAircraft.some((refused) => refused.id === id && refused.listedAt === readListedAt());
  const offeredAircraft = aircraftOptions.filter(({ value }) => !isRefusedAircraft(value));
  const registrationId = offeredAircraft.some(({ value }) => value === wantedRegistrationId)
    ? wantedRegistrationId
    : null;
  const shownPreview =
    preview && !entries.registrationId && entries.cruise
      ? withFileAnswer(preview, fileAnswer)
      : preview;
  const aircraftSource = shownPreview?.aircraft?.source;
  // what is said of the files follows the preview, not the chosen file
  const isPlanAnswered = answered?.flightplan_xml !== undefined;
  const namedByFile = isPlanAnswered ? preview?.file_registration : undefined;
  const chosenName = activeRegistrations.find(({ id }) => id === registrationId)?.registration;
  const otherNamedHint =
    entries.registrationId &&
    namedByFile &&
    chosenName &&
    !sameRegistration(namedByFile, chosenName)
      ? `The .flightplan file names ${isolate(namedByFile)}.`
      : undefined;
  const aircraftHint =
    entries.registrationId || !aircraftSource || registrationId !== previewed?.registration_id
      ? otherNamedHint
      : {
          flightplan: "From the .flightplan file.",
          preferred: "Your preferred aircraft.",
          last_used: "Your last used aircraft.",
          requested: undefined,
        }[aircraftSource];

  // the files and entries are not saved, so leaving the page is asked about, unless they are on
  // their way to a flight
  const isLoaded = Boolean(files.gpx || files.plan) && !isPending;
  const leaving = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      isLoaded && !isCreatedRef.current && next.pathname !== current.pathname,
    enableBeforeUnload: false,
    withResolver: true,
  });
  useEffect(() => {
    if (!isLoaded) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [isLoaded]);

  // the only active aircraft stands in when the files and the preferences choose none, not for
  // another one which the file names, nor from a list which is being read again
  const [firstActive, ...otherActive] = activeRegistrations;
  const fileName = preview?.file_registration;
  // it stands in only as long as it is the only one
  if (
    standIn?.id &&
    registrationsQuery.data &&
    (firstActive?.id !== standIn.id || otherActive.length > 0)
  ) {
    setStandIn({ id: null, gone: standIn.id });
    // settings which were chosen for it go with it
    if (!entries.registrationId && entries.cruiseAircraft === standIn.id) {
      setEntries({ ...entries, cruise: null, cruiseAircraft: null });
      setCruiseChange("dropped");
    }
  }
  if (
    firstActive &&
    otherActive.length === 0 &&
    ended &&
    !previewed &&
    !entries.registrationId &&
    !standIn?.id &&
    !isUpdating &&
    !error &&
    !registrationsQuery.isFetching &&
    !isRefusedAircraft(firstActive.id) &&
    (!fileName || sameRegistration(fileName, firstActive.registration))
  ) {
    setStandIn({ id: firstActive.id });
  }
  const previewStandIn = useEffectEvent((id: string | null) => {
    // a pick of the pilot has its own preview
    if (hasGpx(files) && (id || !entries.registrationId)) {
      void request(buildPreviewBody(files, entries, id));
    }
  });
  useEffect(() => {
    if (standIn) {
      previewStandIn(standIn.id);
    }
  }, [standIn]);

  const chosenCruise = cruise.of(registrationId);
  // the preview holds the settings of the entries only when it was asked for this aircraft without a
  // choice, else those of the aircraft stand
  const isPreviewOfAircraft =
    previewed?.registration_id === registrationId && answered?.perf_options === undefined;
  const cruiseValue =
    entries.cruise ??
    (isPreviewOfAircraft
      ? (preview?.perf_options ?? null)
      : resolvePerfOptions(chosenCruise.registration, chosenCruise.type));
  const flatKt = preview && isPreviewOfAircraft ? flatCruiseKt(preview) : null;
  const changeAircraft = (value: string) => {
    // by the registrations, as the list of types may not be there
    const nextType = cruise.of(value).registration?.type_id;
    const isSameType =
      value === registrationId ||
      (nextType !== undefined && nextType === chosenCruise.registration?.type_id);
    if (value !== registrationId) {
      setCruiseChange(entries.cruise ? (isSameType ? "kept" : "replaced") : null);
    }
    change({ registrationId: value, ...(isSameType ? {} : { cruise: null }) });
  };

  const alternateOptions = [
    { value: "none", label: "None" },
    ...(fileAlternate ? [{ value: "file", label: describeAlternateOption(fileAlternate) }] : []),
    ...(aerodromesQuery.data?.items ?? [])
      .filter(({ icao }) => icao !== fileAlternate?.icao)
      .map((item) => ({ value: item.icao, label: describeAerodromeOption(item) })),
  ];
  // a pick which is the alternate of the files has no option of its own
  const isFilePick = entries.alternate === null || entries.alternate === fileAlternate?.icao;
  const alternateValue = fileAlternate && isFilePick ? "file" : (entries.alternate ?? "none");
  const pickedLabel = alternateOptions.find(({ value }) => value === entries.alternate)?.label;

  const name = entries.name ?? preview?.name ?? "";
  const nameLimit = describeLimit(name.trim(), MAX_TITLE_LENGTH);
  const descriptionLimit = describeLimit(entries.description.trim(), MAX_DESCRIPTION_LENGTH);
  const etd = combineUtcDateAndTime(entries.date, entries.time);
  const fileEtd = preview?.file_etd_utc;
  // the preview says so for when it was made, the clock for afterwards
  const isEtdOver = etd !== null && etd.getTime() < serverNowMs(deviceNow.getTime());
  const isEtdPast = preview?.warnings.some(({ code }) => code === "etd_in_past") ?? false;
  // the pilot did not choose the ETD of the file, so a passed one needs a new entry; a typed one stands
  const passedFileEtd =
    !entries.isEtdEntered && (isEtdPast || isEtdOver) && fileEtd
      ? `The ETD in the .flightplan file, ${tryFormatAviationDateTime(fileEtd, timeDisplay)}, has passed. Enter a new one.`
      : null;
  const etdNote = describeEtdNote({
    preview,
    isEtdEntered: entries.isEtdEntered,
    isEtdOver,
    isCurrent: !isUpdating && !error,
    hasPlan: isPlanAnswered,
  });
  const previewProblem = error
    ? describePreviewFailure(error, { isSignedIn: !isSessionExpired, isOnline: !isOffline })
    : null;
  const advice = hasCode(error, "aerodrome_not_found") ? " Choose another alternate or none." : "";
  const legs = ended?.legs ?? [];
  const isAltitudeMissing = legs.some((leg) => leg.altitude_ft === null);
  const isAltitudeAsked = isAltitudeMissing || legs.some((leg) => leg.altitude_typed);
  const isAltitudeInvalid =
    isAltitudeAsked && entries.altitude.trim() !== "" && parseAltitudeFt(entries.altitude) === null;
  const hasNoTimes = ended !== null && ended.totals.ete_min == null && !isAltitudeMissing;
  // the chosen aircraft keeps the flight from being created, which its field says too
  const aircraftError =
    hasNoTimes && registrationId && !isUpdating && !error
      ? "This aircraft has no usable cruise speed. Set one in Aircraft & Profiles or choose another one."
      : undefined;

  const missing = [
    registrationId ? null : "the aircraft",
    entries.date ? null : "the departure date",
    entries.time ? null : "the ETD",
    entries.date && entries.time && !etd ? "a valid departure date" : null,
  ].filter((part) => part !== null);
  const blockedReason = describeBlocked({
    isOffline,
    isSessionExpired,
    isReading,
    isUpdating: isUpdating || isAltitudeDue,
    failure: previewProblem && `${previewProblem.title}. ${previewProblem.text}${advice}`,
    isAsking: preview !== null && !ended,
    altitude: isAltitudeInvalid ? "invalid" : isAltitudeMissing ? "missing" : null,
    hasNoAircraft: Boolean(registrationsQuery.data) && activeRegistrations.length === 0,
    missing,
    passedFileEtd,
    hasNoTimes,
    isTextTooLong: nameLimit.isTooLong || descriptionLimit.isTooLong,
  });

  // a failure which stands now, not one behind another reason
  const isFailure = error !== null && !isOffline && !isSessionExpired && !isReading && !isUpdating;

  const create = () => {
    if (!hasGpx(files) || !etd || !registrationId || blockedReason || isPending) {
      return;
    }
    closeErrorToast(ROUTE_TOAST_ID);
    setFileProblem(null);
    const { alternate_icao, last_point, missing_altitude_ft } = buildPreviewBody(files, entries);
    // what was shown, so that the flight does not take another setting than the one read
    const perf_options =
      pruneOptions(entries.cruise, chosenCruise.type ? chosenCruise.options : undefined) ??
      preview?.perf_options;
    const selection = selectionRef.current;
    const title = entries.name?.trim();
    const description = entries.description.trim();
    routeSubmit.start({
      icao: null,
      etdUtc: etd.toISOString(),
      noun: "flight",
      body: {
        gpx_xml: files.gpx.xml,
        ...(files.plan ? { flightplan_xml: files.plan.xml } : {}),
        // a .flightplan file decides where the route ends
        ...(last_point && !files.plan ? { last_point } : {}),
        ...(isAltitudeAsked && missing_altitude_ft !== undefined ? { missing_altitude_ft } : {}),
        registration_id: registrationId,
        etd_utc: etd.toISOString(),
        ...(alternate_icao === undefined ? {} : { alternate_icao }),
        ...(perf_options ? { perf_options } : {}),
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
      },
      queryClient,
      describeRefusal: (refusal) => {
        dropRefusedAircraft(refusal, registrationId);
        if (hasCode(refusal, "unknown_cruise_setting")) {
          const next = { ...entries, cruise: null };
          setEntries(next);
          void queryClient.invalidateQueries({ queryKey: AIRCRAFT_TYPES_QUERY_KEY });
          // nothing is created before a preview without the choice; none once the page was left
          if (selectionRef.current === selection) {
            void request(buildPreviewBody(files, next, standIn?.id));
          }
        }
        return describeCreateRefusal(refusal);
      },
      onLateFailure: (message) => showErrorToast(ROUTE_TOAST_ID, message),
    });
  };

  const canRetry =
    hasGpx(files) &&
    !isOffline &&
    !isSessionExpired &&
    (canRetryHelp(error) || droppedPickBy === error);
  const retry = () => {
    setFileProblem(null);
    if (hasGpx(files)) {
      dropAltitudeTimer();
      void request(buildPreviewBody(files, entries, standIn?.id), { isRetry: true });
    }
  };
  const isPickerDisabled = isOffline || isSessionExpired || isPending;
  const describeName = () => {
    if (entries.name === null) {
      return preview?.name_from_file
        ? "From the .gpx file."
        : "Built from departure and destination.";
    }
    return name.trim() ? nameLimit.hint : "Left empty, the name of the route is used.";
  };
  const closeQuestion = () => {
    setIsAnswerFocusDue(isQuestionOpen);
    setIsQuestionOpen(false);
  };
  const chooseAnswer = (lastPoint: RouteLastPoint) => {
    closeQuestion();
    const last = asked?.points.at(-1);
    if (lastPoint !== entries.lastPoint) {
      const isOtherPick = entries.alternate !== null && entries.alternate !== last?.icao;
      setIsPickKept(lastPoint === "alternate" && isOtherPick);
      // no longer an alternate
      if (lastPoint === "destination") {
        setFileAlternate(null);
      }
      // the last point stays selectable beside a picked alternate
      if (lastPoint === "alternate" && last) {
        const { name: pointName, icao, lat, lon, reference_data } = last;
        setFileAlternate({ name: pointName, icao, lat, lon, reference_data });
      }
    }
    change({ lastPoint });
  };
  const filesCard = (
    <SkyDemonFiles
      files={files}
      isLoaded={preview !== null}
      isDisabled={isPickerDisabled}
      onChoose={(event) => void chooseFiles(event)}
      onRemovePlan={removePlan}
      isReading={isReading}
    />
  );
  const question = asked ? (
    <LastPointQuestion
      points={asked.points}
      hint={asked.last_point_hint}
      value={entries.lastPoint}
      isDisabled={isPickerDisabled || isReading}
      onConfirm={chooseAnswer}
      onCancel={isQuestionOpen ? closeQuestion : undefined}
    />
  ) : null;
  const actions = (
    <>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => void navigate({ to: "/" })}
          className="min-h-11"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={Boolean(blockedReason) || isPending}
          aria-describedby={blockedReason && !isPending ? "route-blocked" : undefined}
          className="min-h-11 px-4 font-semibold"
        >
          {isUpdating ? "Updating times" : "Create briefing"}
        </Button>
      </div>
      {blockedReason && !isPending ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p
            // a new element for a failure, so that screen readers say it
            key={isFailure ? "failed" : "blocked"}
            id="route-blocked"
            role={isFailure ? "alert" : undefined}
            className={cn(
              "text-right text-xs",
              isFailure ? "font-semibold text-destructive" : "text-muted-foreground",
            )}
          >
            {blockedReason}
          </p>
          {error && canRetry ? (
            <RetryButton label="Try again" isRetrying={isUpdating} onClick={retry} />
          ) : null}
        </div>
      ) : null}
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold tracking-tight">
        New Route
      </h1>

      {isOffline ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-dashed border-info-border bg-info-bg px-4 py-3 text-sm font-semibold text-foreground"
        >
          <WifiOff className="size-4 shrink-0 text-info-icon" aria-hidden="true" />
          <span>Offline. A route can be imported once you are online again.</span>
        </div>
      ) : null}
      {isSessionExpired ? (
        <p className="text-sm text-foreground">Sign in again to import a route.</p>
      ) : null}

      {fileProblem ? <ProblemCard problem={fileProblem} /> : null}
      {planProblem ? <ProblemCard problem={planProblem} /> : null}
      {preview && dropped.length > 0 ? (
        <p
          role="status"
          className="rounded-xl border border-info-border bg-info-bg px-4 py-3 text-sm text-foreground"
        >
          {`The route was read without your earlier ${dropped.join(" and ")}.`}
        </p>
      ) : null}
      {/* with a preview the failure is said at the button, where the entries are changed */}
      {previewProblem && !preview ? (
        <ProblemCard
          problem={previewProblem}
          onRetry={canRetry ? retry : undefined}
          isRetrying={isUpdating}
        />
      ) : null}

      {isReading || (isUpdating && !preview && !previewProblem) ? (
        <p role="status" className="text-sm text-muted-foreground">
          Reading the route...
        </p>
      ) : null}

      {files.plan && !files.gpx && !previewProblem ? (
        <p role="alert" className="text-sm font-semibold text-destructive">
          {GPX_REQUIRED_TEXT}
        </p>
      ) : null}
      {preview ? null : filesCard}

      {preview && !ended ? (
        // on a phone the question stands between the files and the points
        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">
          <div className="contents lg:col-start-2 lg:row-start-1 lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
            <div className="order-1 min-w-0">{filesCard}</div>
            <div className="order-3 min-w-0">
              <RoutePoints preview={preview} />
            </div>
          </div>
          <div className="contents lg:col-start-1 lg:row-start-1 lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
            <div className="order-2 min-w-0">{question}</div>
            <div className="order-4 flex min-w-0 flex-col gap-4">{actions}</div>
          </div>
        </div>
      ) : null}

      <div className={cn("flex flex-col gap-4", ended && "lg:grid lg:grid-cols-2 lg:items-start")}>
        {ended ? (
          <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-start-1">
            {filesCard}
            <div role="status" className="empty:-mt-4">
              {added?.answer ? (
                <RouteNote
                  title={`The .flightplan file was ${added.isReplacement ? "replaced" : "added"}`}
                  // only an aircraft which the pilot chose is said to stay
                  text={describeAdded(
                    added,
                    added.answer,
                    added.entries.registrationId || added.entries.cruise ? chosenName : undefined,
                  )}
                />
              ) : null}
              {isPickKept && !isPlanAnswered ? (
                <RouteNote
                  title="Your alternate stays"
                  text={
                    entries.alternate === "none"
                      ? "You chose no alternate before, so the flight keeps none."
                      : `You chose ${pickedLabel ?? entries.alternate} before, which stays the alternate.`
                  }
                />
              ) : null}
            </div>
            {entries.lastPoint && !isPlanAnswered ? (
              isQuestionOpen ? (
                question
              ) : (
                <LastPointAnswer
                  value={entries.lastPoint}
                  isDisabled={isPickerDisabled || isReading}
                  takesFocus={isAnswerFocusDue}
                  onEdit={() => {
                    setIsAnswerFocusDue(false);
                    setIsQuestionOpen(true);
                  }}
                />
              )
            ) : null}
            {/* old times stay readable while new ones are asked for, or after that failed */}
            <RouteLegs
              route={entries.isEtdEntered && !etd ? withoutArrivals(ended) : ended}
              timeDisplay={timeDisplay}
              etdUtc={ended.etd_utc}
              noArrival={hasNoTimes || (entries.isEtdEntered && etd) ? "–" : "set the ETD"}
              noTimes={describeNoTimes({
                isPreviewed: Boolean(previewed),
                isAltitudeMissing,
                hasNoAircraft: Boolean(registrationsQuery.data) && activeRegistrations.length === 0,
              })}
              cruiseOptions={cruise.of(previewed?.registration_id).options}
              isDimmed={isUpdating || error !== null}
              isBusy={isUpdating}
            />
            <RoutePreviewNotes
              preview={shownPreview && isEndedPreview(shownPreview) ? shownPreview : ended}
            />
          </div>
        ) : null}

        {ended ? (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              create();
            }}
            className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1"
          >
            <LockedFields isLocked={isPending || isReading}>
              <section
                aria-label="Flight"
                className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
              >
                <h2 className="text-sm font-bold">Flight</h2>
                <Field data-invalid={nameLimit.isTooLong}>
                  <FieldLabel htmlFor="route-name">Name</FieldLabel>
                  <Input
                    id="route-name"
                    dir="auto"
                    value={name}
                    onChange={(event) => change({ name: event.target.value })}
                    aria-invalid={nameLimit.isTooLong}
                    aria-describedby="route-name-hint"
                    className="min-h-11"
                  />
                  {nameLimit.isTooLong ? (
                    <FieldError id="route-name-hint">{nameLimit.hint}</FieldError>
                  ) : (
                    <FieldDescription id="route-name-hint">{describeName()}</FieldDescription>
                  )}
                </Field>
                <Field data-invalid={descriptionLimit.isTooLong}>
                  <FieldLabel htmlFor="route-description">Description (optional)</FieldLabel>
                  <Textarea
                    id="route-description"
                    dir="auto"
                    value={entries.description}
                    onChange={(event) => change({ description: event.target.value })}
                    aria-invalid={descriptionLimit.isTooLong}
                    aria-describedby={
                      descriptionLimit.isTooLong ? "route-description-error" : undefined
                    }
                  />
                  {descriptionLimit.isTooLong ? (
                    <FieldError id="route-description-error">{descriptionLimit.hint}</FieldError>
                  ) : null}
                </Field>

                {isAltitudeAsked ? (
                  <AltitudeField
                    legs={legs}
                    value={entries.altitude}
                    onChange={(value) => change({ altitude: value })}
                  />
                ) : null}

                <DepartureFields
                  date={{
                    value: entries.date,
                    onChange: (event) => change({ date: event.target.value, isEtdEntered: true }),
                  }}
                  time={{
                    value: entries.time,
                    onChange: (event) => change({ time: event.target.value, isEtdEntered: true }),
                  }}
                  onPickDate={(date) => change({ date, isEtdEntered: true })}
                  deviceNow={deviceNow}
                  timeDisplay={timeDisplay}
                  dateError={passedFileEtd ? {} : undefined}
                  timeError={passedFileEtd ? { message: passedFileEtd } : undefined}
                  note={etdNote}
                />

                {registrationsError !== null ? (
                  <ReadFailedNotice
                    isOfflineSaid
                    subject="aircraft registrations"
                    hasData={Boolean(registrationsQuery.data)}
                    error={registrationsError}
                    isRetrying={registrationsQuery.isFetching}
                    onRetry={() => void registrationsQuery.refetch()}
                  />
                ) : null}
                <RouteSelect
                  id="route-aircraft"
                  label="Aircraft"
                  value={registrationId}
                  options={offeredAircraft}
                  placeholder="Choose an aircraft"
                  hint={aircraftHint}
                  error={aircraftError}
                  onChange={changeAircraft}
                />
                {registrationsQuery.data && activeRegistrations.length === 0 ? (
                  <NoAircraftNote />
                ) : null}

                {typesError !== null ? (
                  <ReadFailedNotice
                    isOfflineSaid
                    subject="aircraft types"
                    hasData={Boolean(cruise.typesQuery.data)}
                    error={typesError}
                    isRetrying={cruise.typesQuery.isFetching}
                    onRetry={() => void cruise.typesQuery.refetch()}
                  />
                ) : null}
                <div role="status" className="empty:-mt-4">
                  {cruiseChange === "replaced" ? (
                    <RouteNote
                      title="Cruise settings replaced"
                      text="The aircraft is of another type, so its preferred or default settings are used instead of your choice."
                    />
                  ) : cruiseChange === "dropped" ? (
                    <RouteNote
                      title="Cruise settings replaced"
                      text="Your cruise settings were dropped with the aircraft."
                    />
                  ) : null}
                </div>
                {registrationId ? (
                  <CruiseField
                    options={chosenCruise.options}
                    value={cruiseValue}
                    flatKt={flatKt}
                    hint={describeCruiseHint({
                      choice: entries.cruise,
                      settings: cruiseValue,
                      registration: chosenCruise.registration,
                      type: chosenCruise.type,
                      kept: cruiseChange === "kept",
                    })}
                    onChange={(value) => {
                      setCruiseChange(null);
                      // a choice holds for the aircraft it was made with
                      change({ cruise: value, cruiseAircraft: registrationId });
                    }}
                  />
                ) : null}

                {aerodromesError !== null ? (
                  <ReadFailedNotice
                    isOfflineSaid
                    subject="aerodromes"
                    hasData={Boolean(aerodromesQuery.data)}
                    error={aerodromesError}
                    isRetrying={aerodromesQuery.isFetching}
                    onRetry={() => void aerodromesQuery.refetch()}
                  />
                ) : null}
                <RouteSelect
                  id="route-alternate"
                  label="Alternate (optional)"
                  value={alternateValue}
                  options={alternateOptions}
                  hint={
                    entries.alternate !== null || !fileAlternate
                      ? undefined
                      : isPlanAnswered
                        ? "From the .flightplan file."
                        : "The last point of the .gpx file, as you answered."
                  }
                  onChange={(value) => change({ alternate: value === "file" ? null : value })}
                />
              </section>
            </LockedFields>

            {actions}
          </form>
        ) : null}
      </div>

      <LeaveDialog
        isOpen={leaving.status === "blocked"}
        onStay={() => leaving.reset?.()}
        onLeave={() => leaving.proceed?.()}
      />

      {/* outside the form, which is gone when the page was left and opened again meanwhile */}
      {submit.errorMessage ? (
        <div
          ref={errorRef}
          tabIndex={-1}
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs font-semibold text-destructive focus:outline-2 focus:outline-ring"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{submit.errorMessage}</span>
        </div>
      ) : null}

      {isPending ? (
        <div
          ref={statusRef}
          tabIndex={-1}
          role="status"
          className="flex items-center gap-2 text-xs font-semibold text-foreground focus:outline-2 focus:outline-ring"
        >
          <RefreshCw
            className="size-3.5 shrink-0 animate-spin text-info-icon motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span>Creating the briefing...</span>
        </div>
      ) : null}
    </div>
  );
}
