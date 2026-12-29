// The files of a route import and what is said when they or a request about them are refused. Nothing
// of the files is stored, logged or put into a message.
import {
  ApiRequestError,
  describeQueueFull,
  explainErrorCode,
  extractValidationMessages,
  getApiErrorStatus,
  isApiErrorStatus,
  isNotSentError,
  isOfflineAbortError,
  isTimeoutError,
  isUnanswered,
} from "@/lib/api-client";

export const MAX_ROUTE_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_ALTITUDE_FT = 60_000;
export const GPX_REQUIRED_TEXT =
  "Choose the .gpx file of this route. The .flightplan file alone is not enough.";

export interface RouteProblem {
  title: string;
  text: string;
}

export interface RouteFile {
  name: string;
  xml: string;
}

// the .gpx file carries the route, the .flightplan file only pre-fills
export interface RouteFiles {
  gpx?: RouteFile;
  plan?: RouteFile;
}

const TOO_LARGE: RouteProblem = {
  title: "The file is too large",
  text: "The limit is 2 MiB per file.",
};

export async function readRouteFiles(files: File[]): Promise<RouteFiles | RouteProblem> {
  const ofType = (extension: string) =>
    files.filter((file) => file.name.toLowerCase().endsWith(extension));
  const gpxFiles = ofType(".gpx");
  const plans = ofType(".flightplan");
  if (plans.length + gpxFiles.length < files.length) {
    return {
      title: "Not a SkyDemon route file",
      text: "Choose the .gpx file of the route and, if you like, its .flightplan file.",
    };
  }
  if (gpxFiles.length > 1) {
    return {
      title: "More than one .gpx file",
      text: "Choose only the one of the route you want to brief.",
    };
  }
  if (plans.length > 1) {
    return {
      title: "More than one .flightplan file",
      text: "Choose at most one, the one of the same route as the .gpx file.",
    };
  }
  if (files.some((file) => file.size > MAX_ROUTE_FILE_BYTES)) {
    return TOO_LARGE;
  }
  if (files.some((file) => file.size === 0)) {
    return { title: "A file is empty", text: "Export the route from SkyDemon again." };
  }
  const read = async (file: File) => ({ name: file.name, xml: await file.text() });
  const [gpx] = gpxFiles;
  const [plan] = plans;
  try {
    return {
      ...(gpx ? { gpx: await read(gpx) } : {}),
      ...(plan ? { plan: await read(plan) } : {}),
    };
  } catch {
    return { title: "The files could not be read", text: "Choose them again." };
  }
}

// a refusal which only the .flightplan file has caused, so that the route can be read without it
export function isPlanRefusal(error: unknown): boolean {
  const messages = extractValidationMessages(error);
  return (
    messages.length > 0 &&
    messages.every(
      ({ code, field }) => field === "flightplan_xml" || code === "gpx_flightplan_mismatch",
    )
  );
}

export function isGpxRefusal(error: unknown): boolean {
  return extractValidationMessages(error).some(
    ({ code, field }) => field === "gpx_xml" && code !== "gpx_flightplan_mismatch",
  );
}

// the codes of the preview and of the creation; `file` names the refused one
// `at` is the point of the route which the server names, or empty; nothing else of its message is
// shown
const CODE_PROBLEMS: Record<string, (file: string, at: string) => RouteProblem> = {
  file_too_large: () => TOO_LARGE,
  invalid_route_xml: (file) => ({
    title: "This file cannot be read",
    text: `It is not a SkyDemon ${file} file, or it is damaged.`,
  }),
  wrong_root_element: (file) => ({
    title: "Another kind of file",
    text: `The ${file} file holds something else than a route. Export it from SkyDemon again.`,
  }),
  dtd_not_allowed: (file) => ({
    title: "The file is not accepted",
    text: `The ${file} file holds a document type definition. Export it from SkyDemon again.`,
  }),
  too_many_elements: (file) => ({
    title: "The file holds too much",
    text: `The ${file} file holds far more than a route. Export only the route from SkyDemon.`,
  }),
  missing_route: (file) => ({
    title: "No route in the file",
    text: `The ${file} file holds no route. Export the route from SkyDemon again.`,
  }),
  duplicate_element: (file) => ({
    title: "The file is ambiguous",
    text: `The ${file} file holds a part of the route twice. Export it from SkyDemon again.`,
  }),
  empty_route: () => ({
    title: "The route has no leg",
    text: "Add a destination in SkyDemon and export the route again.",
  }),
  too_many_legs: () => ({
    title: "Too many legs",
    text: "A route can have at most 500 legs. Split it in SkyDemon.",
  }),
  unsupported_leg: () => ({
    title: "A leg is not supported",
    text: "Replace the unsupported leg with a straight one in SkyDemon and export the route again.",
  }),
  missing_coordinates: (_file, at) => ({
    title: "A point has no position",
    text: `Set the point without a position${at} in SkyDemon and export the route again.`,
  }),
  invalid_coordinates: (_file, at) => ({
    title: "A position cannot be read",
    text: `A point of the route${at} has no valid position. Set it again in SkyDemon.`,
  }),
  unknown_altitude_type: (file, at) => ({
    title: "An altitude type is not known",
    text: `The ${file} file has an altitude${at} which is not in feet. Only type “A” can be read. Change it to an altitude in SkyDemon and export the route again.`,
  }),
  invalid_altitude: (file, at) => ({
    title: "An altitude is out of range",
    text: `The ${file} file has an altitude outside 0 to ${MAX_ALTITUDE_FT} ft${at}. Correct it in SkyDemon and export the route again.`,
  }),
  altitude_required: () => ({
    title: "An altitude is missing",
    text: "Enter the altitude for the legs without one.",
  }),
  last_point_required: () => ({
    title: "The last point is open",
    text: "Say whether it is the alternate or the destination.",
  }),
  invalid_last_point: () => ({
    title: "The answer on the last point is not valid",
    text: "Reload the page and answer it again.",
  }),
  unsupported_flight_rules: () => ({
    title: "Only VFR routes",
    text: "The route in the .flightplan file is planned under IFR. Plan it as VFR, or go on without this file.",
  }),
  invalid_etd_filetime: () => ({
    title: "The ETD of the .flightplan file cannot be read",
    text: "Set the departure time in SkyDemon and export the route again, or go on without this file.",
  }),
  gpx_flightplan_mismatch: () => ({
    title: "The files do not match",
    text: "The .flightplan file belongs to another route. Choose the one of this .gpx file, or go on without it.",
  }),
  gpx_required: () => ({
    title: "The .gpx file is missing",
    text: GPX_REQUIRED_TEXT,
  }),
  etd_out_of_range: () => ({
    title: "The departure date is out of range",
    text: "Enter a departure date near today.",
  }),
  departure_window_ended: () => ({
    title: "The departure window has ended",
    text: "Enter a later departure date and ETD.",
  }),
  invalid_aerodrome_icao: () => ({
    title: "The alternate is not valid",
    text: "Choose another alternate or none.",
  }),
  inactive_registration: () => ({
    title: "The aircraft is not active",
    text: "Choose another aircraft.",
  }),
  no_aircraft: () => ({
    title: "No aircraft",
    text: "Choose an aircraft. A route needs one for its arrival times.",
  }),
  invalid_perf_options: () => ({
    title: "The cruise settings are not valid",
    text: "Choose 1 to 3 cruise settings, one of them the default.",
  }),
  unknown_cruise_setting: () => ({
    title: "A cruise setting is not in the type",
    text: "Choose the cruise settings again.",
  }),
  no_cruise_speed: () => ({
    title: "No cruise speed",
    text: "The route has no arrival time. Set a cruise speed in Aircraft & Profiles or choose another aircraft.",
  }),
  invalid_characters: () => ({
    title: "Characters which are not allowed",
    text: "Remove them from the name and the description.",
  }),
  text_too_long: () => ({
    title: "The name or description is too long",
    text: "Shorten the name or the description.",
  }),
  required: () => ({
    title: "No departure time",
    text: "Enter the departure date and ETD.",
  }),
  invalid_nul_byte: () => ({
    title: "A character is not allowed",
    text: "Remove special characters from the name and the description, or export the route from SkyDemon again.",
  }),
  invalid_utf8: () => ({
    title: "A text cannot be read",
    text: "Type the name and the description again, or export the route from SkyDemon again.",
  }),
  target_and_route: () => ({
    title: "The request was mixed up",
    text: "Reload the page and import the route again.",
  }),
  invalid_field_type: () => ({
    title: "An entry has the wrong form",
    text: "Check your entries and reload the page if that does not help.",
  }),
  unknown_field: () => ({
    title: "The app and the server do not match",
    text: "The server does not know an entry of this page. Reload the page.",
  }),
  missing_required_field: () => ({
    title: "An entry is missing",
    text: "The server did not get an entry which it needs. Check your entries and reload the page if that does not help.",
  }),
};

const REFUSED: RouteProblem = {
  title: "The route was refused",
  text: "Check the files and your entries.",
};

export function describeRouteCode(code: "etd_out_of_range" | "departure_window_ended"): string {
  const { title, text } = CODE_PROBLEMS[code]?.(".flightplan", "") ?? REFUSED;
  return `${title}. ${text}`;
}

// the titles of refusals which are not about the route as a whole
const OTHER_TITLES: Partial<Record<string, string>> = {
  account_not_allowed: "Your account is not allowed",
  aerodrome_not_found: "The aerodrome is no longer listed",
  csrf_rejected: "The security token was not accepted",
  reference_data_missing: "No aerodrome data",
  registration_not_found: "The aircraft no longer exists",
  request_timeout: "The request took too long",
};

// texts of the app which would repeat their title here
const OTHER_TEXTS: Partial<Record<string, string>> = {
  registration_not_found: "Choose another one from the list.",
};

// refusals which the same request gets again
const LASTING_CODES = new Set([
  "account_not_allowed",
  "aerodrome_not_found",
  "reference_data_missing",
]);
const LASTING_STATUSES = new Set([413, 422]);

// whether sending the same again can bring another answer
export function canRetryHelp(error: unknown): boolean {
  return !(
    error instanceof ApiRequestError &&
    (LASTING_STATUSES.has(error.status ?? 0) || LASTING_CODES.has(error.code ?? ""))
  );
}

// why the server refused the route; null when it did not say so, or did not answer
export function describeRefusedRoute(error: unknown): RouteProblem | null {
  if (!(error instanceof ApiRequestError) || isUnanswered(error) || isNotSentError(error)) {
    return null;
  }
  const messages = extractValidationMessages(error);
  const problems = messages.map(({ code, field, message }) => {
    // the same code as of the files, for a value which the pilot typed
    if (field === "missing_altitude_ft" && code === "invalid_altitude") {
      return {
        title: "The altitude is out of range",
        text: `Enter an altitude from 0 to ${MAX_ALTITUDE_FT} ft.`,
      };
    }
    const file = field === "flightplan_xml" ? ".flightplan" : ".gpx";
    const point = /\bat point (\d+)/.exec(message ?? "")?.[1];
    const at = point ? ` at point ${point}` : "";
    return Object.hasOwn(CODE_PROBLEMS, code)
      ? (CODE_PROBLEMS[code]?.(file, at) ?? REFUSED)
      : REFUSED;
  });
  const [first] = problems;
  if (first) {
    return problems.length === 1
      ? first
      : { title: REFUSED.title, text: [...new Set(problems.map((item) => item.text))].join(" ") };
  }
  // the limit of the whole request, which a gateway can set too
  if (error.status === 413) {
    return TOO_LARGE;
  }
  if (error.status === 401) {
    return { title: "Your session expired", text: "Sign in again." };
  }
  const explained = explainErrorCode(error);
  if (!explained) {
    return error.status === 422 ? REFUSED : null;
  }
  const code = error.code ?? "";
  return {
    title: (Object.hasOwn(OTHER_TITLES, code) && OTHER_TITLES[code]) || REFUSED.title,
    text: (Object.hasOwn(OTHER_TEXTS, code) && OTHER_TEXTS[code]) || explained,
  };
}

// why no preview came
export function describePreviewFailure(
  error: unknown,
  // whether what stopped the request is over, so that the text does not ask for it
  { isSignedIn = false, isOnline = false } = {},
): RouteProblem {
  const title = "The route could not be read";
  if (isSignedIn && isApiErrorStatus(error, 401)) {
    return { title, text: "You are signed in again. Try again." };
  }
  if (isOnline && isNotSentError(error)) {
    return { title, text: "You are online again. Try again." };
  }
  const refused = describeRefusedRoute(error);
  if (refused) {
    return refused;
  }
  if (isNotSentError(error)) {
    return { title, text: "The app is offline. Try again once you are online." };
  }
  if (isTimeoutError(error)) {
    return {
      title,
      text: "The server did not answer in time. Check your connection and try again.",
    };
  }
  // no status: the request or its answer was lost on the way
  const status = getApiErrorStatus(error);
  if (isOfflineAbortError(error) || (isUnanswered(error) && !status)) {
    return { title, text: "The connection dropped. Check it and try again." };
  }
  return {
    title,
    text: describeQueueFull(error, "the route was not read") ?? "Please try again.",
  };
}
