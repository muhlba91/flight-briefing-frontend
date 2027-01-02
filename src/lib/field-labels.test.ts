import ts from "typescript";
import { describe, expect, test } from "vitest";

import typesSource from "@/api/types.gen.ts?raw";
import { describeMessage, labelOf, valueLabel } from "@/lib/field-labels";

const source = ts.createSourceFile("types.gen.ts", typesSource, ts.ScriptTarget.Latest, true);
const aliases = new Map<string, ts.TypeNode>(
  source.statements.flatMap((statement) =>
    ts.isTypeAliasDeclaration(statement) ? [[statement.name.text, statement.type] as const] : [],
  ),
);

// the value paths of a type, as a revision names them; "x" stands for a free key
function pathsOf(type: ts.TypeNode, prefix: string): string[] {
  if (ts.isUnionTypeNode(type)) {
    const objects = type.types.filter(
      (item) => ts.isTypeLiteralNode(item) || ts.isTypeReferenceNode(item),
    );
    return objects.length === 0 ? [prefix] : objects.flatMap((item) => pathsOf(item, prefix));
  }
  if (ts.isTypeReferenceNode(type)) {
    const name = type.typeName.getText(source);
    const item = type.typeArguments?.[0];
    if (name === "Array" && item) {
      return ts.isTypeLiteralNode(item) ? pathsOf(item, `${prefix}[0]`) : [prefix];
    }
    const alias = aliases.get(name);
    return alias ? pathsOf(alias, prefix) : [prefix];
  }
  if (ts.isTypeLiteralNode(type)) {
    return type.members.flatMap((member) => {
      if (ts.isPropertySignature(member) && member.type) {
        const key = member.name.getText(source);
        return pathsOf(member.type, prefix ? `${prefix}.${key}` : key);
      }
      return ts.isIndexSignatureDeclaration(member) ? pathsOf(member.type, `${prefix}.x`) : [];
    });
  }
  return [prefix];
}

describe("labelOf", () => {
  test.each([
    "PilotProfileData",
    "PersonalMinimaData",
    "AircraftTypeData",
    "RegistrationData",
    "Settings",
  ])("names every value path of %s", (name) => {
    const alias = aliases.get(name);
    const paths = alias ? pathsOf(alias, "") : [];

    expect(paths.length).toBeGreaterThan(1);
    expect(paths.filter((path) => labelOf(path) === null)).toEqual([]);
    for (const path of paths) {
      expect(labelOf(path), path).not.toMatch(/_|\.[a-z]/);
    }
  });

  test.each([
    ["limitations.mtow_kg", "MTOW (kg)"],
    ["cruise_profiles.profiles.eco.fuel_flow_l_h", "Cruise setting eco: fuel flow (l/h)"],
    [
      "cruise_profiles.profiles.eco.points[1].pressure_alt_ft",
      "Cruise setting eco, point 2: pressure altitude (ft)",
    ],
    ["limitations.v_speeds.vso_kias", "Vso (KIAS)"],
    ["sources.poh_taxi_fuel_l", "Sources: POH taxi fuel (l)"],
    ["installed_avionics_notes", "Installed avionics"],
    ["cruise_profiles.profiles.65.5%.fuel_flow_l_h", "Cruise setting 65.5%: fuel flow (l/h)"],
    ["cruise_profiles.profiles.65.5%.points[0].tas_kt", "Cruise setting 65.5%, point 1: TAS (kt)"],
    ["cruise_profiles.profiles.65.5%", "Cruise setting 65.5%"],
  ])("names %s", (path, label) => {
    expect(labelOf(path)).toBe(label);
  });

  test("has no name for an unknown field, which a value shows in words", () => {
    expect(labelOf("new_thing.some_value")).toBeNull();
    expect(valueLabel("new_thing.some_value")).toBe("New thing: some value");
  });
});

describe("describeMessage", () => {
  test.each([
    [
      "limitations.max_ramp_kg",
      "max_ramp_kg must be at least mtow_kg",
      "Max ramp mass (kg): must be at least MTOW",
    ],
    [
      "fuel",
      "usable_l plus unusable_l must equal total_l within 0.5 l",
      "Fuel: usable fuel plus unusable fuel must equal total fuel within 0.5 l",
    ],
    ["limitations.mtow_kg", "limitations.mtow_kg is required", "MTOW (kg): is required"],
    [
      "etd_after_min_default",
      "must be at most 1440",
      "Window after ETD (minutes): must be at most 1440",
    ],
    [
      "home_base",
      "home_base is not in the active reference seed",
      "Home base (ICAO): is not in the active reference data",
    ],
    ["title", "name must be at most 200 characters", "Name: must be at most 200 characters"],
    ["some_new_field", "something is wrong", "something is wrong"],
    ["format_version", "format_version must be 1", "Format version: must be 1"],
    [
      "document",
      "aircraft_type document contains invalid or unknown fields",
      "aircraft type document contains invalid or unknown fields",
    ],
    [
      "type_code",
      "parent aircraft type_code was not found",
      "Aircraft type: parent aircraft type was not found",
    ],
    [
      "cruise_profiles.profiles.65.5%.points",
      "cruise point tas_kt must be greater than 0",
      "Cruise setting 65.5%: table: TAS must be greater than 0",
    ],
    [
      "cruise_profiles.profiles.eco.points",
      "cruise point with tas_kt needs pressure_alt_ft from 0 to 20000",
      "Cruise setting eco: table: a point with TAS needs pressure altitude (ft) from 0 to 20000",
    ],
    [
      "cruise_profiles.profiles.eco.points",
      "cruise point contains a non-finite number",
      "Cruise setting eco: table: a point contains a non-finite number",
    ],
    [
      "cruise_profiles.profiles.eco.points",
      "cruise profile must have at least one point with positive tas_kt and fuel_flow_l_h",
      "Cruise setting eco: table: must have at least one point with positive TAS and fuel flow",
    ],
    [
      "cruise_profiles.profiles.eco.label",
      "cruise profile label is required",
      "Cruise setting eco: name: is required",
    ],
    [
      "cruise_default.profile",
      'cruise_profiles.profiles has no "eco_65.tas_kt"',
      'Default cruise setting: there is no cruise setting "eco_65.tas_kt"',
    ],
    [
      "etd_default_rule",
      "etd_default_rule must be next_hour, plus_30m, plus_1h or plus_2h",
      "Default departure time: must be next hour, plus 30 min, plus 1 h or plus 2 h",
    ],
    [
      "limitations.v_speeds.vno_kias",
      "vno_kias must be less than vne_kias",
      "Vno (KIAS): must be less than Vne",
    ],
    [null, "the document is too large", "the document is too large"],
  ])("puts the label of %s in front", (field, message, text) => {
    expect(describeMessage({ field, message })).toBe(text);
  });
});
