import type { RouteWarning, RouteWarningCode } from "@/api";
import { RouteNote } from "@/components/route/route-note";
import { isolate } from "@/lib/bidi";
import { placeLabel } from "@/lib/flights";
import type { EndedPreview } from "@/lib/route-preview";

interface Note {
  title: string;
  text: string;
}

const TITLES: Partial<Record<RouteWarningCode, string>> = {
  unmatched_registration: "Aircraft not found",
  no_aircraft: "No aircraft",
  aircraft_unverified: "Aircraft not verified",
  cruise_profile_fallback: "Default cruise speed",
  cruise_setting_unavailable: "Cruise setting not in the type",
  cruise_settings_replaced: "Cruise settings replaced",
  altitude_outside_cruise_table: "Altitude outside the cruise table",
  no_cruise_speed: "No cruise speed",
  unknown_aerodrome: "Aerodrome without data",
  aerodrome_code_mismatch: "Aerodrome code differs",
  invalid_name: "Name not used",
  reference_data_not_current: "Aerodrome data not current",
  ambiguous_aerodrome: "Aerodrome not certain",
  last_point_replaced: "Your answer was not used",
};

function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1).replace(/[.!?]$/, "")}.`;
}

export function describeWarning({ code, message }: RouteWarning): Note {
  return {
    title: (Object.hasOwn(TITLES, code) && TITLES[code]) || "Note",
    text: sentence(message),
  };
}

function label(place: Parameters<typeof placeLabel>[0]): string {
  return isolate(placeLabel(place) ?? "The aerodrome");
}

function missingData(preview: EndedPreview): Note[] {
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

// the departure time and the altitudes are not among them, as their fields say what is wrong
function describeNotes(preview: EndedPreview): Note[] {
  const missing = missingData(preview);
  let isMissingSaid = false;
  return preview.warnings.flatMap((warning): Note[] => {
    const { code } = warning;
    const own = describeWarning(warning);
    if (code === "missing_etd" || code === "etd_in_past" || code === "missing_altitude") {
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
    const { aircraft, file_registration: registration } = preview;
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
          text: `${isolate(registration)} from the .flightplan file is not one of your active aircraft. ${selected}`,
        },
      ];
    }
    return [own];
  });
}

export function RoutePreviewNotes({ preview }: { preview: EndedPreview }) {
  // by what they say, so that the same note twice is shown once
  const notes = new Map(describeNotes(preview).map((note) => [`${note.title}:${note.text}`, note]));
  return [...notes].map(([key, note]) => <RouteNote key={key} {...note} />);
}
