import type {
  BriefingSnapshotDetail,
  Finding,
  FlightDetail,
  FlightRoute,
  MeResponse,
  RoutePreview,
  SnapshotAerodrome,
  SubjectRole,
} from "../api/types.gen.ts";
import type { EndedPreview } from "../lib/route-preview.ts";

export const ROUTE_FLIGHT_ID = "00000000-0000-4000-8000-000000000701";

export const ME: MeResponse = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "route-csrf-token",
  settings: {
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
    official_briefing_url: "https://briefing.example.org",
  },
  has_unverified_aircraft: false,
  default_seed_status: "ok",
  default_seed_valid_to: "2999-12-31",
};

// invented route: LZA1 to LZB2 with the alternate LZC3
export function makeRoute(overrides?: Partial<FlightRoute>): FlightRoute {
  const point = (seq: number, name: string, icao: string | null) => ({
    seq,
    name,
    icao,
    lat: 48 + seq / 10,
    lon: 17,
    kind: icao ? ("aerodrome" as const) : ("town" as const),
    reference_data: Boolean(icao),
  });
  return {
    name: "Alpha - Bravo",
    perf_options: null,
    warnings: [],
    points: [point(0, "Alpha", "LZA1"), point(1, "Midtown", null), point(2, "Bravo", "LZB2")],
    legs: [
      {
        seq: 1,
        altitude_ft: 2500,
        altitude_typed: false,
        altitude_ref: "amsl",
        distance_nm: 3.46,
        course_deg: 10,
        ete_min: 1.8,
      },
      {
        seq: 2,
        altitude_ft: 9500,
        altitude_typed: false,
        altitude_ref: "fl",
        distance_nm: 105.5,
        course_deg: 10,
        ete_min: 52.2,
      },
    ],
    totals: {
      distance_nm: 108.96,
      ete_min: 54,
      eta_utc: "2026-12-26T10:54:00Z",
      eta_basis: "still_air",
      alternate_distance_nm: 6.8,
      alternate_ete_min: 4,
      alternate_eta_utc: "2026-12-26T10:58:00Z",
    },
    alternate: {
      name: "Charlie",
      icao: "LZC3",
      lat: 48.3,
      lon: 17.1,
      reference_data: true,
    },
    ...overrides,
  };
}

// the answer of the preview for the invented route, with its ETD and aircraft from the file
export function makePreview(overrides?: Partial<RoutePreview>): EndedPreview {
  const route = makeRoute();
  const preview: RoutePreview = {
    ...route,
    name: "Alpha - Bravo",
    name_from_file: true,
    last_point_required: false,
    departure: route.points[0] as RoutePreview["departure"],
    destination: route.points[2] as RoutePreview["destination"],
    etd_utc: "2026-12-26T10:00:00Z",
    file_etd_utc: "2026-12-26T10:00:00Z",
    aircraft: {
      registration_id: "00000000-0000-4000-8000-000000000010",
      registration: "ZZ-TST1",
      type_code: "TST1",
      source: "flightplan",
      unverified: false,
    },
    warnings: [],
    ...overrides,
  };
  return preview as EndedPreview;
}

export function makeAerodrome(
  role: SubjectRole,
  overrides?: Partial<SnapshotAerodrome>,
): SnapshotAerodrome {
  const [subject, name, time] = {
    quick_check: ["LZA1", "Alpha", "10:00"],
    departure: ["LZA1", "Alpha", "10:00"],
    destination: ["LZB2", "Bravo", "10:54"],
    alternate: ["LZC3", "Charlie", "10:58"],
  }[role];
  return {
    role,
    subject,
    name,
    reference_data: true,
    time_utc: `2026-12-26T${time}:00Z`,
    window_start: "2026-12-26T09:45:00Z",
    window_end: "2026-12-26T11:00:00Z",
    rating: { rating: "green" },
    ...overrides,
  };
}

export function makeRouteFinding(
  role: SubjectRole,
  subject: string,
  overrides?: Partial<Finding>,
): Finding {
  return {
    id: `f-${role}-${overrides?.check_code ?? "visibility"}`,
    kind: "check",
    check_code: "visibility",
    subject,
    subject_role: role,
    rating: "green",
    basis: "personal",
    exceeds_red: false,
    reason: `Visibility fine at the ${role}`,
    stale_at: "2026-12-26T10:20:00Z",
    input_ids: [],
    ...overrides,
  };
}

export function makeRouteSnapshot(
  overrides?: Partial<BriefingSnapshotDetail>,
): BriefingSnapshotDetail {
  return {
    id: "00000000-0000-4000-8000-000000000801",
    created_at: "2026-12-26T09:05:00Z",
    trigger: "create",
    checked_in_time: false,
    overall: { rating: "green" },
    auto_direction: { rating: "green" },
    aerodromes: [
      makeAerodrome("departure"),
      makeAerodrome("destination"),
      makeAerodrome("alternate"),
    ],
    deciding: { role: "departure", subject: "LZA1" },
    inputs_status: { degraded_checks: 0, missing_inputs: [], later_phase_count: 1, summary: "" },
    flight_params: {},
    computed: {},
    oldest_input_at: "2026-12-26T09:00:00Z",
    inputs: [],
    findings: [
      makeRouteFinding("departure", "LZA1"),
      makeRouteFinding("destination", "LZB2"),
      makeRouteFinding("alternate", "LZC3"),
    ],
    not_checked: [{ item: "Weather between the aerodromes", reason: "later_phase" }],
    references: [],
    sources: [],
    ...overrides,
  };
}

export function makeRouteFlight(overrides?: Partial<FlightDetail>): FlightDetail {
  return {
    id: ROUTE_FLIGHT_ID,
    title: "Alpha - Bravo",
    target_aerodrome: null,
    departure: { icao: "LZA1", name: "Alpha", lat: 48, lon: 17 },
    destination: { icao: "LZB2", name: "Bravo", lat: 48.2, lon: 17 },
    route: makeRoute(),
    etd_utc: "2026-12-26T10:00:00Z",
    etd_before_min: 15,
    etd_after_min: 60,
    registration_id: "00000000-0000-4000-8000-000000000010",
    registration: "ZZ-TST1",
    keep: false,
    briefing_job: null,
    refreshing: false,
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: [],
    briefing_sequence: 1,
    version_floor: 0,
    briefed_snapshot_id: null,
    briefed_at: null,
    created_at: "2026-12-26T09:05:00Z",
    updated_at: "2026-12-26T09:05:00Z",
    latest_snapshot: makeRouteSnapshot(),
    change_since_mark: [],
    ...overrides,
  };
}
