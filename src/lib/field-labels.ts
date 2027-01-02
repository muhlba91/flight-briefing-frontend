// the labels of the value paths and field names of the contract, as the forms name them
const LABELS: Record<string, string> = {
  // identity of an aircraft
  code: "Type code",
  name: "Display name",
  registration: "Registration",
  type_code: "Aircraft type",
  type_id: "Aircraft type",
  active: "Active",

  // pilot profile, personal minima and fuel margins
  home_base: "Home base (ICAO)",
  night_vfr_privilege: "Night VFR privilege",
  personal_minima: "Personal minima",
  "personal_minima.ceiling_aal_green_min_ft": "Ceiling minimum (ft AAL)",
  "personal_minima.visibility_green_min_km": "Visibility minimum (km)",
  "personal_minima.crosswind_green_max_kt": "Crosswind max (kt)",
  "personal_minima.tailwind_green_max_kt": "Tailwind max (kt)",
  "personal_minima.surface_wind_green_max_kt": "Surface wind max (kt)",
  "personal_minima.gust_spread_green_max_kt": "Gust spread max (kt)",
  "personal_minima.temp_dewpoint_spread_green_min_c": "Temp/dewpoint spread min (°C)",
  "personal_minima.headwind_enroute_green_max_kt": "Enroute headwind max (kt)",
  "personal_minima.cloud_clearance_margin_ft": "Cloud clearance margin (ft)",
  fuel_margins: "Fuel margins",
  "fuel_margins.contingency_pct": "Contingency (%)",
  "fuel_margins.extra_margin_min": "Extra margin (min)",
  "fuel_margins.final_reserve_min": "Final reserve (min)",

  // aircraft type
  verification_caveat: "Verification caveat",
  identity: "Identity",
  "identity.code": "Type code",
  "identity.name": "Display name",
  "identity.icao_type_designator": "ICAO type designator",
  "identity.wtc": "Wake turbulence category",
  "identity.engine_model": "Engine model",
  "identity.propeller_model": "Propeller model",
  "identity.carburetted": "Carburetted",
  "identity.fiki": "Approved for flight into icing",
  "identity.icao_type_note": "ICAO type note",
  "identity.carburetted_note": "Carburetted note",
  "identity.variants_note": "Variants note",
  "identity.variant_cruise_verified": "Variant cruise verified",
  "identity.poh_ref": "POH reference",
  limitations: "Limitations",
  "limitations.max_demonstrated_crosswind_kt": "Max crosswind (kt)",
  "limitations.mtow_kg": "MTOW (kg)",
  "limitations.mtow_native_lb": "MTOW as in the POH (lb)",
  "limitations.mtow_native_kg": "MTOW as in the POH (kg)",
  "limitations.max_ramp_kg": "Max ramp mass (kg)",
  "limitations.max_ramp_native_lb": "Max ramp mass as in the POH (lb)",
  "limitations.max_landing_kg": "Max landing mass (kg)",
  "limitations.max_baggage_kg": "Max baggage (kg)",
  "limitations.max_baggage_native_lb": "Max baggage as in the POH (lb)",
  "limitations.service_ceiling_ft": "Service ceiling (ft)",
  "limitations.absolute_ceiling_ft": "Absolute ceiling (ft)",
  "limitations.max_operating_altitude_ft": "Max operating altitude (ft)",
  "limitations.max_operating_altitude_note": "Max operating altitude note",
  "limitations.v_speeds": "V-speeds",
  "limitations.v_speeds.vso_kias": "Vso (KIAS)",
  "limitations.v_speeds.vs1_kias": "Vs1 (KIAS)",
  "limitations.v_speeds.vno_kias": "Vno (KIAS)",
  "limitations.v_speeds.vne_kias": "Vne (KIAS)",
  fuel: "Fuel",
  "fuel.total_l": "Total fuel (l)",
  "fuel.unusable_l": "Unusable fuel (l)",
  "fuel.usable_l": "Usable fuel (l)",
  "fuel.total_native_gal": "Total fuel as in the POH (gal)",
  "fuel.total_per_tank_l": "Total fuel per tank (l)",
  "fuel.unusable_native_gal": "Unusable fuel as in the POH (gal)",
  "fuel.unusable_per_tank_l": "Unusable fuel per tank (l)",
  "fuel.usable_native_gal": "Usable fuel as in the POH (gal)",
  "fuel.usable_per_tank_l": "Usable fuel per tank (l)",
  "fuel.primary_fuel": "Primary fuel",
  "fuel.primary_fuel_note": "Primary fuel note",
  "fuel.alternate_fuel": "Alternate fuel",
  "fuel.alternate_fuel_note": "Alternate fuel note",
  "fuel.fuel_density_kg_per_l": "Fuel density (kg/l)",
  "fuel.fuel_density_note": "Fuel density note",
  "fuel.taxi_fuel_l": "Taxi fuel (l)",
  "fuel.poh_taxi_fuel_l": "POH taxi fuel (l)",
  "fuel.taxi_fuel_native_lb": "Taxi fuel as in the POH (lb)",
  "fuel.taxi_fuel_note": "Taxi fuel note",
  "fuel.landing_allowance_l": "Landing allowance (l)",
  "fuel.poh_landing_allowance_l": "POH landing allowance (l)",
  "fuel.landing_allowance_note": "Landing allowance note",
  cruise_default: "Default cruise",
  "cruise_default.tas_kt": "Cruise TAS (kt)",
  "cruise_default.fuel_flow_l_h": "Cruise fuel flow (l/h)",
  "cruise_default.profile": "Default cruise setting",
  "cruise_default.reference_pressure_alt_ft": "Cruise pressure altitude (ft)",
  "cruise_default.wheel_fairings_installed": "Wheel fairings installed",
  "cruise_default.tas_note": "Cruise TAS note",
  "cruise_default.fuel_flow_gph": "Cruise fuel flow (gal/h)",
  "cruise_default.rpm": "Cruise RPM",
  "cruise_default.mp_in_hg": "Cruise manifold pressure (inHg)",
  cruise_profiles: "Cruise settings",
  "cruise_profiles.notes": "Cruise notes",
  "cruise_profiles.wheel_fairings_adjustment_kt": "Wheel fairings adjustment (kt)",
  "cruise_profiles.non_isa_correction": "Non-ISA correction",
  "cruise_profiles.profiles": "Cruise settings",
  sources: "Sources",

  // registration
  variant: "Variant",
  serial_number: "Serial number",
  operator: "Operator",
  fuel_flow_factor_pct: "Fuel-flow factor (%)",
  type_poh_applicability_note: "POH applicability note",
  weight_and_balance: "Weight and balance",
  "weight_and_balance.empty_mass_kg": "Empty mass (kg)",
  "weight_and_balance.empty_arm_m": "Empty arm (m)",
  "weight_and_balance.empty_mass_lb": "Empty mass (lb)",
  "weight_and_balance.empty_arm_in": "Empty arm (in)",
  "weight_and_balance.empty_arm_computed_m": "Computed empty arm (m)",
  "weight_and_balance.empty_arm_computed_in": "Computed empty arm (in)",
  "weight_and_balance.empty_moment_kg_m": "Empty moment (kg m)",
  "weight_and_balance.empty_moment_in_lb": "Empty moment (in lb)",
  "weight_and_balance.weighing_date": "Weighing date",
  "weight_and_balance.weighing_report_in_inputs": "Weighing report in inputs",
  "weight_and_balance.weighing_doc": "Weighing document",
  "weight_and_balance.wb_excel_crosscheck": "Spreadsheet cross-check",
  "weight_and_balance.skydemon_crosscheck": "SkyDemon cross-check",
  fpl_fields: "Flight plan fields",
  installed_avionics_notes: "Installed avionics",

  // settings
  display_name: "Display name",
  theme: "Theme",
  time_display: "Time display",
  units: "Units",
  "units.distance": "Distance unit",
  "units.altitude": "Altitude unit",
  "units.wind": "Wind unit",
  "units.mass": "Mass unit",
  "units.fuel": "Fuel unit",
  "units.temperature": "Temperature unit",
  etd_default_rule: "Default departure time",
  "etd_default_rule.kind": "Default departure time: rule",
  "etd_default_rule.offset_min": "Default departure time: offset (min)",
  "etd_default_rule.time_local": "Default departure time: local time",
  preferred_registration_id: "Preferred aircraft",
  etd_before_min_default: "Window before ETD (minutes)",
  etd_after_min_default: "Window after ETD (minutes)",
  official_briefing_url: "Official briefing link",

  // flights
  title: "Name",
  format_version: "Format version",
  last_point: "Last point",
  missing_altitude_ft: "Altitude (ft)",
  description: "Description",
  etd_utc: "Departure time",
  etd_before_min: "Window before ETD (minutes)",
  etd_after_min: "Window after ETD (minutes)",
  registration_id: "Aircraft",
  target_aerodrome: "Aerodrome",
  alternate_icao: "Alternate",
  perf_options: "Cruise settings",
};

// fields of a cruise setting and of its table
const CRUISE_LABELS: Record<string, string> = {
  label: "name",
  power_pct: "power (%)",
  mixture: "mixture",
  fuel_flow_gph: "fuel flow (gal/h)",
  fuel_flow_l_h: "fuel flow (l/h)",
  fuel_flow_skydemon_l_h: "SkyDemon fuel flow (l/h)",
  note: "note",
  points: "table",
  pressure_alt_ft: "pressure altitude (ft)",
  tas_kt: "TAS (kt)",
};

// a name of a cruise setting can have dots, so the known fields end it
const KNOWN = Object.keys(CRUISE_LABELS).join("|");
const CRUISE_PATH = new RegExp(
  `^cruise_profiles\\.profiles\\.(.+?)(?:\\.points\\[(\\d+)\\](?:\\.(.+))?|\\.(${KNOWN}))?$`,
);

// words of messages for which the label of a path does not read well
const POINT_WORDS: Record<string, string> = {
  tas_kt: "TAS",
  fuel_flow_l_h: "fuel flow",
  pressure_alt_ft: "pressure altitude",
};
const VALUE_WORDS: Record<string, string> = {
  next_hour: "next hour",
  plus_30m: "plus 30 min",
  plus_1h: "plus 1 h",
  plus_2h: "plus 2 h",
  aircraft_type: "aircraft type",
};
const PHRASES: [RegExp, string][] = [
  [/^cruise point (?=with |contains )/, "a point "],
  [/^cruise (?:profile label |profile power_pct |profile |point )/, ""],
  // the unit of the numbers which follow is only in the key
  [/needs pressure_alt_ft from/, "needs pressure altitude (ft) from"],
  [/^cruise_profiles\.profiles has no /, "there is no cruise setting "],
  [/reference seed/g, "reference data"],
  // the label of the key would say "aircraft" twice
  [/aircraft type_code/g, "aircraft type"],
];

// objects whose keys the contract leaves open
const OPEN_PATHS = [
  "identity.variant_cruise_verified",
  "identity.poh_ref",
  "limitations.v_speeds",
  "fuel.alternate_fuel",
  "cruise_profiles.notes",
  "cruise_profiles.wheel_fairings_adjustment_kt",
  "cruise_profiles.non_isa_correction",
  "sources",
  "weight_and_balance.weighing_doc",
  "weight_and_balance.wb_excel_crosscheck",
  "weight_and_balance.skydemon_crosscheck",
  "fpl_fields",
];

const UNITS = new Set(["l", "kg", "lb", "kt", "ft", "m"]);

// a free key in words, its unit in brackets
function words(key: string): string {
  const parts = key.split(/[_.]/).filter(Boolean);
  const last = parts.at(-1) ?? "";
  const unit = parts.length > 1 && UNITS.has(last) ? last : undefined;
  const text = (unit ? parts.slice(0, -1) : parts)
    .map((part) => (part === "poh" ? "POH" : part))
    .join(" ");
  return unit ? `${text} (${unit})` : text;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// null for a field which the contract does not know
export function labelOf(path: string): string | null {
  const known = LABELS[path];
  if (known) {
    return known;
  }
  const cruise = CRUISE_PATH.exec(path);
  if (cruise) {
    const [, setting, point, ofPoint, ofSetting] = cruise;
    const field = ofPoint ?? ofSetting;
    const name = `Cruise setting ${setting}`;
    const at = point === undefined ? name : `${name}, point ${Number(point) + 1}`;
    return field ? `${at}: ${CRUISE_LABELS[field] ?? words(field)}` : at;
  }
  const open = OPEN_PATHS.find((prefix) => path.startsWith(`${prefix}.`));
  return open ? `${LABELS[open]}: ${words(path.slice(open.length + 1))}` : null;
}

// a value is always shown with a name, also one which the contract does not know
export function valueLabel(path: string): string {
  return labelOf(path) ?? capitalize(path.split(".").map(words).join(": "));
}

// the labels of the keys which are unique, as messages name them without their path
const KEY_LABELS = new Map<string, string>();
const ambiguous = new Set<string>();
for (const [path, label] of Object.entries(LABELS)) {
  const key = path.slice(path.lastIndexOf(".") + 1);
  if ((KEY_LABELS.get(key) ?? label) !== label) {
    ambiguous.add(key);
  }
  KEY_LABELS.set(key, label);
}
for (const key of ambiguous) {
  KEY_LABELS.delete(key);
}

// within a sentence: without the unit, and in lower case unless it starts with an abbreviation
function inline(label: string): string {
  const text = label.replace(/ \([^)]*\)$/, "");
  // Vs, Vno and Vne are symbols
  return /^[A-Z][a-z]/.test(text) && !/^V[sn]/.test(text)
    ? text.charAt(0).toLowerCase() + text.slice(1)
    : text;
}

// a message of the server, the label of its field in front and no key of the contract in it
export function describeMessage({
  field,
  message,
}: {
  field?: string | null;
  message: string;
}): string {
  const label = field ? labelOf(field) : null;
  const key = field?.slice(field.lastIndexOf(".") + 1);
  // a message can also name the field as the form does
  const own = [field, key, label?.toLowerCase()].find(
    (name) => name && message.startsWith(`${name} `),
  );
  const rest = label && own ? message.slice(own.length + 1) : message;
  const isCruise = field ? CRUISE_PATH.test(field) : false;
  const phrased = PHRASES.reduce((text, [pattern, words]) => text.replace(pattern, words), rest);
  // a quoted name is the pilot's own, and stays as it is
  const text = phrased.replace(/"[^"]*"|[a-z][a-z0-9]*(?:[._][a-z0-9]+)+/g, (token) => {
    const word = VALUE_WORDS[token] ?? (isCruise ? POINT_WORDS[token] : undefined);
    const named = labelOf(token) ?? KEY_LABELS.get(token);
    return word ?? (named ? inline(named) : token);
  });
  return label ? `${label}: ${text}` : text;
}
