import { Info } from "lucide-react";

import type { RoutePreview, RouteWarningCode } from "@/api";
import { isolate } from "@/lib/bidi";
import { placeLabel } from "@/lib/flights";

interface Note {
  title: string;
  text: string;
}

const TITLES: Partial<Record<RouteWarningCode, string>> = {
  unmatched_registration: "Aircraft not found",
  no_aircraft: "No aircraft",
  aircraft_unverified: "Aircraft not verified",
  cruise_profile_fallback: "Cruise setting not found",
  altitude_outside_cruise_table: "Altitude outside the cruise table",
  no_cruise_speed: "No cruise speed",
  unknown_aerodrome: "Aerodrome without data",
  aerodrome_code_mismatch: "Aerodrome code differs",
  invalid_name: "Name not used",
  reference_data_not_current: "Aerodrome data not current",
  ambiguous_aerodrome: "Aerodrome not certain",
};

function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1).replace(/[.!?]$/, "")}.`;
}

function label(place: Parameters<typeof placeLabel>[0]): string {
  return isolate(placeLabel(place) ?? "The aerodrome");
}

function missingData(preview: RoutePreview): Note[] {
  const notes = [
    ["departure", preview.departure],
    ["destination", preview.destination],
  ] as const;
  const ends = notes
    .filter(([, point]) => !point.reference_data)
    .map(([role, point]) => ({
      title: `No data for the ${role}`,
      text: `${label(point)} is not in the aerodrome data. Its runways, weather and daylight cannot be checked.`,
    }));
  const { alternate } = preview;
  return alternate && !alternate.reference_data
    ? [
        ...ends,
        {
          title: "No data for the alternate",
          text: `${label(alternate)} is not in the aerodrome data and cannot be checked.`,
        },
      ]
    : ends;
}

// the departure time is not among them, as its field says what is wrong with it
function describeNotes(preview: RoutePreview): Note[] {
  const missing = missingData(preview);
  let isMissingSaid = false;
  return preview.warnings.flatMap(({ code, message }): Note[] => {
    const own = {
      title: (Object.hasOwn(TITLES, code) && TITLES[code]) || "Note",
      text: sentence(message),
    };
    if (code === "missing_etd" || code === "etd_in_past") {
      return [];
    }
    if (code === "unknown_aerodrome" && missing.length > 0) {
      const notes = isMissingSaid ? [] : missing;
      isMissingSaid = true;
      return notes;
    }
    if (code === "alternate_equals_destination") {
      return [
        {
          title: "The alternate is the destination",
          text: `${label(preview.destination)} is set for both. Choose another alternate or none.`,
        },
      ];
    }
    const { aircraft, file_registration: registration, file_cruise_setting: setting } = preview;
    if (code === "unmatched_registration" && registration) {
      const selected =
        aircraft?.source === "preferred"
          ? `${isolate(aircraft.registration)}, your preferred one, is selected.`
          : aircraft?.source === "last_used"
            ? `${isolate(aircraft.registration)}, your last used one, is selected.`
            : aircraft
              ? `${isolate(aircraft.registration)} is selected.`
              : "Choose one.";
      return [
        {
          title: own.title,
          text: `${isolate(registration)} from the file is not one of your active aircraft. ${selected}`,
        },
      ];
    }
    const tas = preview.legs[0]?.tas_kt;
    if (code === "cruise_profile_fallback" && setting && tas != null) {
      return [
        {
          title: own.title,
          text: `The file says ${isolate(setting)}. The times use the default cruise speed of the aircraft, ${Math.round(tas)} kt.`,
        },
      ];
    }
    return [own];
  });
}

export function RoutePreviewNotes({ preview }: { preview: RoutePreview }) {
  // by what they say, so that the same note twice is shown once
  const notes = new Map(describeNotes(preview).map((note) => [`${note.title}:${note.text}`, note]));
  return [...notes].map(([key, note]) => (
    <div
      key={key}
      data-slot="route-note"
      className="flex items-start gap-2 rounded-xl border border-info-border/60 bg-info-bg px-3.5 py-2.5 text-xs text-foreground"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
      <div className="min-w-0 wrap-anywhere">
        <p className="font-bold">{note.title}</p>
        <p>{note.text}</p>
      </div>
    </div>
  ));
}
