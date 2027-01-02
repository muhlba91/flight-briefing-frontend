import { test as base, expect, type Page } from "@playwright/test";

import type {
  About,
  AerodromeDetail,
  AerodromeList,
  AircraftTypeDetail,
  AircraftTypeList,
  BriefingJob,
  BriefingJobList,
  BriefingJobListItem,
  BriefingJobState,
  BriefingRunAccepted,
  BriefingSnapshotDetail,
  BriefingStationStatus,
  BriefingStatus,
  DataSource,
  Finding,
  FlightDetail,
  FlightList,
  FlightSummary,
  Health,
  ImportResponse,
  MeResponse,
  PersonalMinimaResponse,
  PilotProfileResponse,
  QuickCheckDefaults,
  RegistrationDetail,
  RegistrationList,
  Settings,
  StationPinList,
  Theme,
  TimeDisplay,
} from "../src/api/types.gen.ts";

// also with the limit of the list in the query
export const FLIGHTS_URL = /\/api\/flights(\?.*)?$/;

export type Findings = {
  violations: string[];
  styles: string[];
  errors: string[];
  // thrown and not caught, which no test may expect
  pageErrors: string[];
};

export const STUB_CSRF_TOKEN = "stub-e2e-csrf-token";

// set for a spec with a fixed browser clock, so that times made in Node agree with it
let stubNowMs: number | null = null;

function nowMs() {
  return stubNowMs ?? Date.now();
}

// minutes from the time of the stubs, on a full minute
function stubTime(minutes: number) {
  const minute = Math.floor(nowMs() / 60_000) + minutes;
  return new Date(minute * 60_000).toISOString().replace(".000Z", "Z");
}

// as in a report and in a sentence of the backend, such as 0900Z
function zulu(time: string) {
  return `${time.slice(11, 13)}${time.slice(14, 16)}Z`;
}

// the backend's end of the weather data of a briefing: its earliest rated check but daylight
export function earliestStaleAt(findings: Finding[]) {
  const ends = findings.flatMap((finding) =>
    finding.kind === "check" &&
    finding.check_code !== "daylight" &&
    finding.rating !== "unknown" &&
    finding.stale_at
      ? [finding.stale_at]
      : [],
  );
  return ends.sort()[0] ?? null;
}

const UPCOMING_ETD_AHEAD_MS = 3 * 3_600_000;

// for stubs on the real clock: a departure which is still ahead
export function upcomingEtd() {
  return new Date(nowMs() + UPCOMING_ETD_AHEAD_MS).toISOString();
}

// the first chip of the summary is the rating of the flight, the others count findings
export function summaryRating(page: Page) {
  return page.getByRole("region", { name: "Briefing summary" }).locator("[data-rating]").first();
}

export const STUB_SETTINGS: Settings = {
  display_name: "Test Pilot",
  units: {
    distance: "nm",
    altitude: "ft",
    wind: "kt",
    mass: "kg",
    fuel: "l",
    temperature: "degC",
  },
  time_display: "utc",
  theme: "system",
  preferred_registration_id: "00000000-0000-4000-8000-000000000010",
  etd_before_min_default: 60,
  etd_after_min_default: 120,
  official_briefing_url: "https://briefing.example.org",
};

export const STUB_ME = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: STUB_CSRF_TOKEN,
  settings: STUB_SETTINGS,
  preferred_registration_id: STUB_SETTINGS.preferred_registration_id,
  has_unverified_aircraft: true,
  default_seed_edition: "2026-12-01-stub",
  default_seed_valid_from: "2026-12-01",
  default_seed_valid_to: "2999-12-31",
  default_seed_status: "ok",
} satisfies MeResponse;

export const STUB_AIRCRAFT_TYPES = {
  items: [
    {
      id: "00000000-0000-4000-8000-000000000100",
      code: "PA-28-TST",
      name: "PA-28 Test Trainer",
      current_revision: {
        id: "00000000-0000-4000-8000-000000000101",
        rev_no: 1,
        data: {
          limitations: { max_demonstrated_crosswind_kt: 17, mtow_kg: 1150 },
          fuel: { total_l: 180, unusable_l: 8, usable_l: 172 },
          cruise_default: { tas_kt: 112, fuel_flow_l_h: 34 },
        },
        data_hash: "type-stub-hash-1",
        status: "confirmed",
        confirmed_at: "2026-12-18T10:00:00Z",
        created_at: "2026-12-18T09:00:00Z",
      },
      diff_from_previous: [],
      diff_from_last_confirmed: [],
      messages: [],
    },
  ],
} satisfies AircraftTypeList;

export function makeStubRegistrations(status: "unverified" | "confirmed" = "unverified") {
  return {
    items: [
      {
        id: "00000000-0000-4000-8000-000000000010",
        registration: "OE-TST1",
        type_id: "00000000-0000-4000-8000-000000000100",
        type_code: "PA-28-TST",
        type_name: "PA-28 Test Trainer",
        active: true,
        is_preferred: true,
        current_revision: {
          id: "00000000-0000-4000-8000-000000000201",
          rev_no: 1,
          data: {
            fuel_flow_factor_pct: 5,
            weight_and_balance: { empty_mass_kg: 725, empty_arm_m: 2.21 },
          },
          data_hash: "reg-stub-hash-1",
          status,
          confirmed_at: status === "confirmed" ? "2026-12-19T12:00:00Z" : null,
          created_at: "2026-12-18T09:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
        preferred_perf_options: null,
      },
      {
        id: "00000000-0000-4000-8000-000000000011",
        registration: "ZZ-TST1",
        type_id: "00000000-0000-4000-8000-000000000100",
        type_code: "PA-28-TST",
        type_name: "PA-28 Test Trainer",
        active: true,
        is_preferred: false,
        current_revision: {
          id: "00000000-0000-4000-8000-000000000202",
          rev_no: 1,
          data: {
            fuel_flow_factor_pct: 0,
            weight_and_balance: { empty_mass_kg: 720, empty_arm_m: 2.2 },
          },
          data_hash: "reg-stub-hash-2",
          status: "confirmed",
          confirmed_at: "2026-12-19T12:00:00Z",
          created_at: "2026-12-18T09:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
        preferred_perf_options: null,
      },
    ],
    preferred_registration_id: "00000000-0000-4000-8000-000000000010",
    resolved_registration_id: "00000000-0000-4000-8000-000000000010",
    resolution_source: "preferred",
    preferred_inactive: false,
  } satisfies RegistrationList;
}

export const STUB_MINIMA = {
  current: {
    id: "00000000-0000-4000-8000-000000000301",
    rev_no: 1,
    data: {
      personal_minima: {
        ceiling_aal_green_min_ft: 2500,
        visibility_green_min_km: 8,
        crosswind_green_max_kt: 10,
        tailwind_green_max_kt: 5,
        surface_wind_green_max_kt: 15,
        gust_spread_green_max_kt: 10,
        temp_dewpoint_spread_green_min_c: 3,
      },
      fuel_margins: {
        contingency_pct: 5,
        extra_margin_min: 0,
        final_reserve_min: 30,
      },
    },
    data_hash: "minima-stub-hash-1",
    created_at: "2026-12-18T09:00:00Z",
  },
  diff_from_previous: [],
  messages: [],
} satisfies PersonalMinimaResponse;

export const STUB_PILOT = {
  id: "00000000-0000-4000-8000-000000000401",
  rev_no: 1,
  data: { home_base: "LZZ1", night_vfr_privilege: false },
  data_hash: "pilot-stub-hash-1",
  created_at: "2026-12-18T09:00:00Z",
  messages: [],
} satisfies PilotProfileResponse;

export const STUB_STATION_PINS = {
  items: [
    {
      id: "00000000-0000-4000-8000-000000000501",
      aerodrome_icao: "LZZ1",
      station_icao: "LZZ2",
      role: "reference",
      note: "Valley reference station",
    },
  ],
} satisfies StationPinList;

export const STUB_FLIGHT_ID = "00000000-0000-4000-8000-000000000701";

export const STUB_AERODROMES = {
  items: [
    {
      icao: "LZZ1",
      name: "Alpha Test Field",
      country: "ZZ",
      ad_category: "PRI",
      lat: 47.9,
      lon: 16.2,
      elevation_ft: 900,
      primary_freq_mhz: "122.700",
      primary_ats_callsign: "Alpha Info",
      own_metar: false,
      own_taf: false,
    },
    {
      icao: "LZA1",
      name: "Synthetic Alpha Airfield",
      country: "ZZ",
      ad_category: "PRI",
      lat: 47.95,
      lon: 16.25,
      elevation_ft: 860,
      primary_freq_mhz: "123.500",
      primary_ats_callsign: "Synthetic Info",
      own_metar: false,
      own_taf: false,
    },
  ],
  reference: {
    source: "stub-seed",
    edition: "2026-12-01-stub",
    valid_from: "2026-12-01",
    valid_to: "2999-12-31",
    expired: false,
    default_seed_status: "ok",
  },
} satisfies AerodromeList;

// computed per request, so that no run of the tests passes the hour of its departure
export function makeStubQuickCheckDefaults() {
  return {
    ...QUICK_CHECK_DEFAULTS,
    // the next full hour, as from the backend: a departure which is over cannot be created
    etd_utc: new Date(Math.ceil(nowMs() / 3_600_000) * 3_600_000).toISOString(),
  } satisfies QuickCheckDefaults;
}

const QUICK_CHECK_DEFAULTS = {
  etd_before_min: 15,
  etd_after_min: 60,
  recent_aerodromes: ["LZA1"],
  home_base: "LZA1",
  resolved_registration_id: "00000000-0000-4000-8000-000000000011",
  resolution_source: "last_used",
  preferred_registration_id: "00000000-0000-4000-8000-000000000010",
  preferred_inactive: false,
} satisfies Omit<QuickCheckDefaults, "etd_utc">;

let stubRunSeq = 0;

export function makeStubRun(
  state: BriefingJobState,
  stations: Array<{ icao: string; status: BriefingStationStatus }> = [],
): BriefingJob {
  // the clock of the stubs, so that the run is new and ends in 6 min
  const now = new Date(nowMs()).toISOString();
  return {
    id: `00000000-0000-4000-8000-000000000a${String(stubRunSeq++).padStart(2, "0")}`,
    trigger: "refresh",
    state,
    error_code: null,
    enqueued_at: now,
    started_at: null,
    finished_at: state === "queued" || state === "running" ? null : now,
    expires_at: new Date(Date.parse(now) + 360_000).toISOString(),
    progress: { stage: stations.length > 0 ? "fetching" : "queued", stations },
  };
}

export function makeStubStatus(
  job: BriefingJob,
  latestSnapshotId: string | null,
  refreshFailed = false,
  sequence = 1,
): BriefingStatus {
  return {
    flight_id: STUB_FLIGHT_ID,
    latest_snapshot_id: latestSnapshotId,
    refreshing: false,
    refresh_failed: refreshFailed,
    refresh_failure: refreshFailed
      ? { failed_at: new Date(nowMs()).toISOString(), error_code: "weather_unavailable" }
      : null,
    briefing_sequence: sequence,
    version_floor: 0,
    briefing_job: job,
  };
}

// invented runs, newest first, with a title long enough to be cut
export function makeStubActivity() {
  const stations = [
    { icao: "LZA1", status: "done" as const },
    { icao: "LZA2", status: "failed" as const },
  ];
  const item = (
    state: Parameters<typeof makeStubRun>[0],
    title: string,
    index: number,
    job?: Partial<BriefingJob>,
  ): BriefingJobListItem => ({
    flight: {
      id: `00000000-0000-4000-8000-00000000071${index}`,
      title,
      target_aerodrome: "LZA1",
      departure: null,
      destination: null,
      etd_utc: stubTime(45),
      version_floor: 0,
    },
    job: { ...makeStubRun(state), ...job },
    attempt: state === "failed" ? 2 : 1,
    retain_until: state === "succeeded" ? new Date(nowMs() + 3_600_000).toISOString() : null,
  });
  return [
    item("running", "Quick check: LZA1", 1, {
      progress: { stage: "fetching", stations: [stations[0], { icao: "LZA2", status: "pending" }] },
    }),
    item("queued", "Christmas flight to the synthetic alpha airfield with a long title", 2, {
      trigger: "create",
    }),
    item("failed", "Quick check: LZA2", 3, {
      error_code: "internal_error",
      progress: { stage: "fetching", stations },
    }),
    item("expired", "Quick check: LZA3", 4, { trigger: "create" }),
    item("canceled", "Quick check: LZA4", 5),
    // an earlier day, so that the queued time comes with its date
    item("succeeded", "Quick check: LZA5", 6, {
      enqueued_at: "2026-09-27T12:30:00Z",
      finished_at: "2026-09-27T13:35:00Z",
      progress: { stage: "evaluating", stations: [stations[0]] },
    }),
  ];
}

type StubFlight = FlightDetail & { title: string; latest_snapshot: BriefingSnapshotDetail };

export function makeStubFlightDetail(options?: {
  id?: string;
  icao?: string;
  registration?: string | null;
  registrationId?: string | null;
  unverified?: boolean;
  rating?: "green" | "amber" | "unknown";
  staleAt?: string;
}): StubFlight {
  const id = options?.id ?? STUB_FLIGHT_ID;
  const icao = options?.icao ?? "LZA1";
  const registration = options?.registration === undefined ? "ZZ-TST1" : options.registration;
  const registrationId =
    options?.registrationId === undefined
      ? "00000000-0000-4000-8000-000000000011"
      : options.registrationId;
  const rating = options?.rating ?? "amber";
  const unverified = options?.unverified ?? false;
  const staleAt = options?.staleAt ?? stubTime(30);
  const fetchedAt = stubTime(-10);
  const issuedAt = stubTime(-15);

  return {
    id,
    title: `Quick check: ${icao}`,
    description: null,
    route_id: null,
    target_aerodrome: icao,
    etd_utc: stubTime(45),
    etd_before_min: 15,
    etd_after_min: 60,
    alternate_icao: null,
    registration_id: registrationId,
    registration,
    keep: false,
    keep_until: null,
    briefed_snapshot_id: null,
    briefed_at: null,
    created_at: stubTime(-5),
    updated_at: stubTime(-5),
    briefing_job: null,
    refreshing: false,
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: [],
    briefing_sequence: 1,
    version_floor: 0,
    change_since_mark: [],
    latest_snapshot: {
      id: "00000000-0000-4000-8000-000000000801",
      created_at: stubTime(-5),
      trigger: "create",
      checked_in_time: false,
      overall: { rating },
      auto_direction: { rating },
      inputs_status: {
        degraded_checks: rating === "unknown" ? 1 : 0,
        missing_inputs:
          rating === "unknown" ? [{ subject: icao, source: "metar", status: "failed" }] : [],
        later_phase_count: 6,
        summary:
          rating === "unknown"
            ? "LZA2 METAR unavailable due to upstream timeout."
            : "LZA2 reference METAR/TAF current; 6 planned items not checked yet.",
      },
      flight_params: {
        target_aerodrome_name: "Synthetic Alpha Airfield",
      },
      computed: {
        seed_edition: "2026-12-01-stub",
        seed_valid_from: "2026-12-01",
        seed_valid_to: "2999-12-31",
      },
      oldest_input_at: fetchedAt,
      inputs: [
        {
          id: "in-metar-lza2",
          source: "metar",
          subject: icao,
          station_icao: "LZA2",
          station_category: "reference",
          status: rating === "unknown" ? "failed" : "ok",
          issued_at: issuedAt,
          fetched_at: fetchedAt,
          distance_nm: 6.8,
          bearing_deg: 62,
          elev_diff_ft: -63,
          payload:
            rating === "unknown"
              ? null
              : `METAR LZA2 ${issuedAt.slice(8, 10)}${zulu(issuedAt)} 04011G18KT 9999 BKN020 04/M02 Q1022`,
        },
      ],
      findings:
        rating === "unknown"
          ? [
              {
                id: "f-xw",
                kind: "check",
                check_code: "crosswind",
                subject: icao,
                subject_role: "quick_check",
                rating: "unknown",
                basis: "aircraft",
                exceeds_red: false,
                reason: "Weather unavailable for crosswind check",
                stale_at: staleAt,
                input_ids: ["in-metar-lza2"],
              },
            ]
          : [
              {
                id: "f-xw",
                kind: "check",
                check_code: "crosswind",
                subject: icao,
                subject_role: "quick_check",
                rating,
                basis: rating === "green" ? "aircraft" : "personal",
                exceeds_red: false,
                reason:
                  rating === "green"
                    ? "Steady crosswind 4 kt within limits on RWY 31L"
                    : "Steady crosswind 11 kt exceeds 10 kt personal limit on RWY 31L",
                stale_at: staleAt,
                input_ids: ["in-metar-lza2"],
                values: {
                  chosen_designator: "31L",
                  reciprocal_designator: "13R",
                  heading_true_deg: 310,
                  heading_source: "estimated",
                  surface: "Bitumen",
                  length_m: 950,
                  steady_crosswind_kt: rating === "green" ? 3.4 : 10.4,
                  steady_crosswind_display_kt: rating === "green" ? 4 : 11,
                  gust_crosswind_kt: rating === "green" ? 5.2 : 13.4,
                  gust_crosswind_display_kt: rating === "green" ? 6 : 14,
                  crosswind_side: "R",
                  wind_dir_true_deg: 40,
                  wind_speed_kt: rating === "green" ? 6 : 11,
                  personal_limit_kt: 10,
                  red_limit_kt: 14,
                  poh_limit_kt: 17,
                  via_station: "LZE5",
                  distance_nm: 37,
                  elev_diff_ft: 1500,
                  runway_ends: [
                    {
                      designator: "31L",
                      reciprocal: "13R",
                      heading_true_deg: 310,
                      heading_source: "estimated",
                      steady_crosswind_kt: rating === "green" ? 3.4 : 10.4,
                      steady_crosswind_display_kt: rating === "green" ? 4 : 11,
                      gust_crosswind_kt: rating === "green" ? 5.2 : 13.4,
                      gust_crosswind_display_kt: rating === "green" ? 6 : 14,
                      surface: "Bitumen",
                      length_m: 950,
                    },
                    {
                      designator: "13R",
                      reciprocal: "31L",
                      heading_true_deg: 130,
                      heading_source: "estimated",
                      steady_crosswind_kt: rating === "green" ? 3.4 : 10.4,
                      steady_crosswind_display_kt: rating === "green" ? 4 : 11,
                      gust_crosswind_kt: rating === "green" ? 5.2 : 13.4,
                      gust_crosswind_display_kt: rating === "green" ? 6 : 14,
                      surface: "Bitumen",
                      length_m: 950,
                    },
                  ],
                },
              },
              {
                id: "f-cig",
                kind: "check",
                check_code: "ceiling",
                subject: icao,
                subject_role: "quick_check",
                rating,
                basis: "personal",
                exceeds_red: false,
                reason:
                  rating === "green"
                    ? "Ceiling 4,500 ft AAL above 2,500 ft personal limit"
                    : "BKN020 at 2,000 ft AAL below 2,500 ft personal limit",
                stale_at: staleAt,
                input_ids: ["in-metar-lza2"],
                values: {
                  ceiling_state: "measured",
                  ceiling_at_field_ft: rating === "green" ? 4500 : 2000,
                  base_at_station_ft: rating === "green" ? 4500 : 2000,
                  cloud_label: rating === "green" ? "FEW045" : "BKN020",
                  personal_limit_ft: 2500,
                  red_limit_ft: 1500,
                },
              },
              {
                id: "f-day",
                kind: "check",
                check_code: "daylight",
                subject: icao,
                subject_role: "quick_check",
                rating: "green",
                basis: "legal",
                exceeds_red: false,
                reason: "4 h before sunset",
                stale_at: staleAt,
                input_ids: [],
                values: {
                  bcmt_utc: stubTime(-187),
                  sunrise_utc: stubTime(-151),
                  sunset_utc: stubTime(352),
                  ecet_utc: stubTime(388),
                  margin_before_sunset_min: 240,
                },
              },
              {
                id: "note-estimated-heading",
                kind: "note",
                note_id: "estimated_runway_heading",
                subject: icao,
                subject_role: "quick_check",
                exceeds_red: false,
                reason: "Runway heading estimated with ±7 deg band",
                input_ids: [],
              },
              {
                id: "note-other-station",
                kind: "note",
                note_id: "other_station_report",
                subject: icao,
                subject_role: "quick_check",
                exceeds_red: false,
                reason: `Report of LZB2 (8 NM), ${zulu(stubTime(-25))}: fog, ceiling 600 ft, temp/dewpoint spread 0.0 C, surface wind over your limit. Not part of the rating.`,
                values: {
                  station_icao: "LZB2",
                  distance_nm: 8,
                  issued_at_utc: stubTime(-25),
                  closing: "not_rated",
                  conditions: [
                    "Fog",
                    "Ceiling 600 ft",
                    "Temp/dewpoint spread 0.0 C",
                    "Surface wind over your limit",
                  ],
                },
                input_ids: [],
              },
              {
                id: "note-latest-report",
                kind: "note",
                note_id: "latest_report",
                subject: icao,
                subject_role: "quick_check",
                exceeds_red: false,
                reason: `Latest report from LZD4 (12 NM), ${zulu(stubTime(-85))}. Thunderstorm, +TSRA, BKN030CB. Not part of the rating.`,
                values: {
                  station_icao: "LZD4",
                  distance_nm: 12,
                  issued_at_utc: stubTime(-85),
                },
                input_ids: [],
              },
            ],
      not_checked: [
        {
          item: "NOTAMs, AUP/UUP, GAFOR and Low-Level SWC",
          reason: "later_phase",
        },
      ],
      references: [
        {
          kind: "reference",
          edition: "2026-12-01-stub",
          valid_from: "2026-12-01",
          valid_to: "2999-12-31",
          unverified: false,
        },
        ...(registration
          ? [
              {
                kind: "profile",
                label: `registration:${registration}`,
                unverified,
              },
            ]
          : []),
      ],
      sources: [
        ...(rating === "unknown"
          ? []
          : [
              {
                kind: "weather",
                name: "NOAA Aviation Weather Center",
                url: "https://aviationweather.gov/",
                products: ["metar"],
                fetched_at: fetchedAt,
                edition: null,
              } satisfies DataSource,
            ]),
        {
          kind: "aerodromes",
          name: "Austrian eAIP",
          url: "https://eaip.austrocontrol.at/",
          products: [],
          fetched_at: null,
          edition: "2026-12-01-stub",
        },
      ],
    },
  };
}

export async function installDefaultApiStubs(page: Page) {
  const activity = makeStubActivity();
  let settings: Settings = structuredClone(STUB_SETTINGS);
  let regStatus: "unverified" | "confirmed" = "unverified";
  const flightStore = new Map<string, StubFlight>([[STUB_FLIGHT_ID, makeStubFlightDetail()]]);
  let nextFlightSeq = 2;
  // results which the next status poll publishes
  const pending = new Map<string, StubFlight>();

  const toSummary = (detail: StubFlight): FlightSummary => ({
    id: detail.id,
    title: detail.title,
    route_id: detail.route_id,
    target_aerodrome: detail.target_aerodrome,
    etd_utc: detail.etd_utc,
    etd_before_min: detail.etd_before_min,
    etd_after_min: detail.etd_after_min,
    alternate_icao: detail.alternate_icao,
    registration_id: detail.registration_id,
    registration: detail.registration,
    keep: detail.keep,
    keep_until: detail.keep_until,
    briefed_snapshot_id: detail.briefed_snapshot_id,
    briefed_at: detail.briefed_at,
    created_at: detail.created_at,
    updated_at: detail.updated_at,
    briefing_job: detail.briefing_job,
    refreshing: detail.refreshing,
    refresh_failed: detail.refresh_failed,
    refresh_failure: detail.refresh_failure,
    changed_profiles: detail.changed_profiles,
    briefing_sequence: detail.briefing_sequence,
    version_floor: detail.version_floor,
    latest_snapshot_id: detail.latest_snapshot?.id ?? null,
    latest_snapshot_created_at: detail.latest_snapshot?.created_at ?? null,
    overall: detail.latest_snapshot?.overall,
    auto_direction: detail.latest_snapshot?.auto_direction,
    oldest_input_at: detail.latest_snapshot?.oldest_input_at ?? null,
    earliest_stale_at: earliestStaleAt(detail.latest_snapshot?.findings ?? []),
    checked_in_time: detail.latest_snapshot?.checked_in_time ?? false,
    has_exceeds_red:
      detail.latest_snapshot?.findings.some((finding) => finding.exceeds_red) ?? false,
  });

  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { status: "ok" } satisfies Health }),
  );
  await page.route("**/api/about", (route) =>
    route.fulfill({ json: { operator_text: null } satisfies About }),
  );
  await page.route("**/api/me", (route) =>
    route.fulfill({
      json: {
        ...STUB_ME,
        settings,
        preferred_registration_id: settings.preferred_registration_id,
        has_unverified_aircraft: regStatus === "unverified",
      } satisfies MeResponse,
    }),
  );
  await page.route("**/api/settings", async (route) => {
    const req = route.request();
    if (req.method() === "PATCH") {
      const raw: unknown = req.postDataJSON();
      const patch = typeof raw === "object" && raw !== null ? raw : {};
      const next = { ...settings };
      if (
        "display_name" in patch &&
        (typeof patch.display_name === "string" || patch.display_name === null)
      ) {
        next.display_name = patch.display_name === "" ? null : patch.display_name;
      }
      if ("theme" in patch && typeof patch.theme === "string") {
        next.theme = patch.theme as Theme;
      }
      if ("time_display" in patch && typeof patch.time_display === "string") {
        next.time_display = patch.time_display as TimeDisplay;
      }
      if (
        "preferred_registration_id" in patch &&
        (typeof patch.preferred_registration_id === "string" ||
          patch.preferred_registration_id === null)
      ) {
        next.preferred_registration_id = patch.preferred_registration_id;
      }
      if (
        "official_briefing_url" in patch &&
        (typeof patch.official_briefing_url === "string" || patch.official_briefing_url === null)
      ) {
        next.official_briefing_url = patch.official_briefing_url || null;
      }
      settings = next;
      await route.fulfill({ json: settings });
      return;
    }
    await route.fulfill({ json: settings });
  });
  await page.route("**/api/station-pins**", (route) => route.fulfill({ json: STUB_STATION_PINS }));
  await page.route("**/api/aerodromes/*", (route) => {
    const icao = route.request().url().split("/").pop()?.toUpperCase() ?? "LZA1";
    const summary =
      STUB_AERODROMES.items.find((item) => item.icao === icao) ?? STUB_AERODROMES.items[0];
    return route.fulfill({
      json: {
        ...summary,
        runways: [
          {
            designator: "31L",
            status: "open",
            usage: "normal",
            eligible_for_powered: true,
            true_heading: 310,
            heading_source: "estimated",
            heading_band_deg: 7,
            length_m: 950,
            surface: "Bitumen",
            has_declared_distances: false,
          },
        ],
        stations: [],
        reference: STUB_AERODROMES.reference,
      } satisfies AerodromeDetail,
    });
  });
  await page.route("**/api/aerodromes", (route) => route.fulfill({ json: STUB_AERODROMES }));
  await page.route("**/api/aerodromes?*", (route) => route.fulfill({ json: STUB_AERODROMES }));
  await page.route("**/api/quick-check/defaults", (route) =>
    route.fulfill({ json: makeStubQuickCheckDefaults() }),
  );
  await page.route("**/api/flights/*/refresh", (route) => {
    const parts = route.request().url().split("/");
    const id = parts[parts.length - 2] ?? "";
    const existing = flightStore.get(id);
    if (!existing) {
      return route.fulfill({ status: 404, json: { message: "flight not found" } });
    }
    const nextSnap: BriefingSnapshotDetail = {
      ...existing.latest_snapshot,
      id: `00000000-0000-4000-8000-0000000008${String(nextFlightSeq++).padStart(2, "0")}`,
      trigger: "refresh",
    };
    const updated = {
      ...existing,
      latest_snapshot: nextSnap,
      briefing_sequence: existing.briefing_sequence + 2,
      change_since_mark: existing.briefed_snapshot_id
        ? [
            {
              subject: existing.target_aerodrome ?? "LZA1",
              check_code: "crosswind",
              label: `${existing.target_aerodrome ?? "LZA1"} crosswind`,
              from: "GREEN",
              to: "AMBER",
            },
          ]
        : [],
    };
    const queued = {
      ...existing,
      briefing_sequence: existing.briefing_sequence + 1,
      briefing_job: makeStubRun("queued"),
    };
    flightStore.set(id, queued);
    pending.set(id, updated);
    return route.fulfill({
      status: 202,
      json: { flight: queued, already_running: false } satisfies BriefingRunAccepted,
    });
  });
  await page.route("**/api/flights/*/briefing-status", (route) => {
    const parts = route.request().url().split("/");
    const id = parts[parts.length - 2] ?? "";
    const current = flightStore.get(id);
    const result = pending.get(id) ?? current;
    if (!current || !result) {
      return route.fulfill({ status: 404, json: { message: "flight not found" } });
    }
    const succeeded = makeStubRun("succeeded");
    const job = { ...succeeded, id: current.briefing_job?.id ?? succeeded.id };
    pending.delete(id);
    flightStore.set(id, { ...result, briefing_job: job });
    return route.fulfill({
      headers: { ETag: '"2"' },
      json: {
        ...makeStubStatus(job, result.latest_snapshot?.id ?? null),
        briefing_sequence: result.briefing_sequence,
        flight_id: id,
      } satisfies BriefingStatus,
    });
  });
  await page.route("**/api/flights/*/mark", (route) => {
    const parts = route.request().url().split("/");
    const id = parts[parts.length - 2] ?? "";
    const existing = flightStore.get(id);
    if (!existing) {
      return route.fulfill({ status: 404, json: { message: "flight not found" } });
    }
    if (route.request().method() === "DELETE") {
      const updated = {
        ...existing,
        briefed_snapshot_id: null,
        briefed_at: null,
        change_since_mark: [],
      };
      flightStore.set(id, updated);
      return route.fulfill({ json: updated });
    }
    const updated = {
      ...existing,
      briefed_snapshot_id: existing.latest_snapshot?.id ?? null,
      briefed_at: new Date(nowMs()).toISOString(),
      change_since_mark: [],
    };
    flightStore.set(id, updated);
    return route.fulfill({ json: updated });
  });
  await page.route("**/api/flights/*", (route) => {
    const id = route.request().url().split("/").pop() ?? "";
    const existing = flightStore.get(id);
    if (!existing) {
      return route.fulfill({ status: 404, json: { message: "flight not found" } });
    }
    if (route.request().method() === "DELETE") {
      flightStore.delete(id);
      return route.fulfill({ status: 204 });
    }
    if (route.request().method() === "PATCH") {
      const updated = { ...existing, ...route.request().postDataJSON() };
      flightStore.set(id, updated);
      return route.fulfill({ json: updated });
    }
    return route.fulfill({ json: existing });
  });
  await page.route(FLIGHTS_URL, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      const id = `00000000-0000-4000-8000-0000000007${String(nextFlightSeq++).padStart(2, "0")}`;
      const regItem = makeStubRegistrations(regStatus).items.find(
        (item) => item.id === body.registration_id,
      );
      const created = makeStubFlightDetail({
        id,
        icao: body.target_aerodrome ?? "LZA1",
        registration: regItem ? regItem.registration : null,
        registrationId: body.registration_id ?? null,
        unverified: regItem ? regItem.current_revision.status !== "confirmed" : false,
      });
      const queued = {
        ...created,
        latest_snapshot: undefined,
        briefing_job: { ...makeStubRun("queued"), trigger: "create" },
      } as unknown as typeof created;
      flightStore.set(id, queued);
      // past the sequences of the run, as the backend raises it on every change
      pending.set(id, { ...created, briefing_sequence: created.briefing_sequence + 2 });
      await route.fulfill({
        status: 202,
        json: { flight: queued, already_running: false } satisfies BriefingRunAccepted,
      });
      return;
    }
    await route.fulfill({
      json: {
        items: Array.from(flightStore.values()).map(toSummary),
        has_more: false,
      } satisfies FlightList,
    });
  });
  await page.route("**/api/profiles/pilot", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      await route.fulfill({
        json: {
          ...STUB_PILOT,
          rev_no: 2,
          data: { home_base: body.home_base, night_vfr_privilege: body.night_vfr_privilege },
        } satisfies PilotProfileResponse,
      });
      return;
    }
    await route.fulfill({ json: STUB_PILOT });
  });
  await page.route("**/api/profiles/minima", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      await route.fulfill({
        json: {
          current: {
            ...STUB_MINIMA.current,
            rev_no: 2,
            data: { personal_minima: body.personal_minima, fuel_margins: body.fuel_margins },
          },
          previous: STUB_MINIMA.current,
          diff_from_previous: [],
          messages: [],
        } satisfies PersonalMinimaResponse,
      });
      return;
    }
    await route.fulfill({ json: STUB_MINIMA });
  });
  await page.route("**/api/aircraft/types", (route) =>
    route.fulfill({ json: STUB_AIRCRAFT_TYPES }),
  );
  await page.route("**/api/aircraft/types/*/revisions/*/confirm", (route) =>
    route.fulfill({ json: STUB_AIRCRAFT_TYPES.items[0] satisfies AircraftTypeDetail }),
  );
  await page.route("**/api/aircraft/registrations", (route) =>
    route.fulfill({ json: makeStubRegistrations(regStatus) }),
  );
  await page.route("**/api/aircraft/registrations/*/revisions/*/confirm", (route) => {
    regStatus = "confirmed";
    return route.fulfill({
      json: makeStubRegistrations("confirmed").items[0] satisfies RegistrationDetail,
    });
  });
  await page.route("**/api/imports", (route) =>
    route.fulfill({
      json: {
        import_id: "00000000-0000-4000-8000-000000000901",
        kind: "aircraft_type",
        result: "ok",
        file_sha256: "abcdef0123456789abcdef0123456789",
        messages: [],
        revision: {
          id: "00000000-0000-4000-8000-000000000902",
          rev_no: 2,
          data_hash: "import-stub-hash",
          status: "unverified",
          confirmed_at: null,
        },
        diff_from_previous: [
          {
            path: "limitations.max_demonstrated_crosswind_kt",
            old_value: 17,
            new_value: 18,
          },
        ],
      } satisfies ImportResponse,
    }),
  );
  await page.route("**/api/briefing-jobs**", (route) =>
    route.fulfill({ json: { items: activity, has_more: false } satisfies BriefingJobList }),
  );
  await page.route("**/api/auth/logout", (route) => route.fulfill({ status: 204 }));
}

export const test = base.extend<{
  findings: Findings;
  expectedErrors: RegExp[];
  stubNow: string | null;
}>({
  stubNow: [null, { option: true }],
  // a test which provokes errors names them here
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured first parameter
  expectedErrors: async ({}, use) => use([]),
  findings: [
    async ({ context, page, stubNow, expectedErrors }, use) => {
      stubNowMs = stubNow === null ? null : Date.parse(stubNow);
      const findings: Findings = { violations: [], styles: [], errors: [], pageErrors: [] };
      await context.exposeFunction("reportViolation", (text: string) =>
        findings.violations.push(text),
      );
      await context.exposeFunction("reportStyle", (text: string) => findings.styles.push(text));
      const listen = (opened: Page) => {
        opened.on("pageerror", (error) => findings.pageErrors.push(error.message));
        opened.on("console", (message) => {
          if (message.type() === "error") findings.errors.push(message.text());
        });
      };
      listen(page);
      context.on("page", listen);
      await context.addInitScript(() => {
        const report = window as unknown as {
          reportViolation: (text: string) => void;
          reportStyle: (text: string) => void;
        };
        document.addEventListener("securitypolicyviolation", (event) => {
          report.reportViolation(`${event.violatedDirective} ${event.blockedURI} ${event.sample}`);
        });
        // records every <style> element ever inserted, also one that is removed again
        new MutationObserver((mutations) => {
          for (const node of mutations.flatMap((mutation) => [...mutation.addedNodes])) {
            if (!(node instanceof Element)) continue;
            const styles = node.matches("style") ? [node] : [...node.querySelectorAll("style")];
            for (const style of styles) report.reportStyle(style.textContent?.slice(0, 120) ?? "");
          }
        }).observe(document, { childList: true, subtree: true });
      });
      await installDefaultApiStubs(page);
      await use(findings);
      // Chromium logs requests of a test which takes the browser offline, depending on their timing
      const allowed = [/net::ERR_INTERNET_DISCONNECTED/, ...expectedErrors];
      const errors = findings.errors.filter(
        (text) => !allowed.some((expected) => expected.test(text)),
      );
      expect({ ...findings, errors }, "policy findings and errors of the test").toEqual({
        violations: [],
        styles: [],
        errors: [],
        pageErrors: [],
      });
    },
    // every test gets the mocked api and these checks, also one that reads no findings
    { auto: true },
  ],
});

export { expect };
