import type { AircraftTypeDetail, RegistrationDetail } from "../api/types.gen.ts";

export const TYPE_ID = "00000000-0000-4000-8000-000000000100";
export const OTHER_TYPE_ID = "00000000-0000-4000-8000-000000000200";

const points = (...speeds: number[]) =>
  speeds.map((tas_kt, index) => ({ pressure_alt_ft: index * 4000, tas_kt }));

const PROFILES = {
  normal: { label: "Normal 65 %", points: points(105, 114) },
  eco: { label: "Economy 55 %", points: points(95, 104) },
  long: { label: "Long range 45 %" },
  fast: { points: points(114) },
};

export function makeCruiseType({
  id = TYPE_ID,
  code = "TST1",
  defaultProfile,
  profiles = PROFILES,
}: {
  id?: string;
  code?: string;
  defaultProfile?: string;
  profiles?: Record<string, { label?: string; points?: Record<string, unknown>[] }> | null;
} = {}): AircraftTypeDetail {
  return {
    id,
    code,
    name: `${code} Testplane`,
    current_revision: {
      id: `${id}-rev`,
      rev_no: 1,
      data: {
        limitations: {} as never,
        fuel: {} as never,
        cruise_default: { tas_kt: 75, fuel_flow_l_h: 20, profile: defaultProfile ?? null },
        ...(profiles ? { cruise_profiles: { profiles } } : {}),
      },
      data_hash: "hash",
      status: "confirmed",
      created_at: "2026-12-18T09:00:00Z",
    },
    diff_from_previous: [],
    diff_from_last_confirmed: [],
    messages: [],
  };
}

export function makeRegistration(overrides?: Partial<RegistrationDetail>): RegistrationDetail {
  return {
    id: "00000000-0000-4000-8000-000000000010",
    registration: "ZZ-TST1",
    type_id: TYPE_ID,
    type_code: "TST1",
    type_name: "TST1 Testplane",
    active: true,
    is_preferred: false,
    current_revision: {
      id: "00000000-0000-4000-8000-000000000201",
      rev_no: 1,
      data: {
        fuel_flow_factor_pct: 0,
        weight_and_balance: { empty_mass_kg: 720, empty_arm_m: 2.2 },
      },
      data_hash: "hash",
      status: "confirmed",
      created_at: "2026-12-18T09:00:00Z",
    },
    diff_from_previous: [],
    diff_from_last_confirmed: [],
    messages: [],
    preferred_perf_options: null,
    ...overrides,
  };
}
