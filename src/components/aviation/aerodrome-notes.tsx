import { type TimeDisplay, tryFormatFlightTime } from "@/lib/time";

import { formatWholeNm } from "./finding-detail-values";
import { type Finding, readNumber, readString } from "./types";

// the closing sentences of a note on another station, by `values.closing`
const CLOSINGS: Readonly<Record<string, string>> = {
  not_rated: "Not part of the rating",
  hazards_only: "Only hazards count",
};

const AFTER_WINDOW = "after the window: ";

const DISTANT_FORECAST = /^Forecast from \S+, \d+ NM away\.(?: (No report from \S+ or nearby\.))?$/;

// in the order of the lines of a station; `timed` is the label in front of an issue time
const KINDS: Readonly<Record<string, { order: number; label: string; timed: string }>> = {
  other_station_report: { order: 0, label: "Report", timed: "Report" },
  other_station_forecast: { order: 1, label: "Forecast", timed: "Forecast issued" },
  distant_forecast: {
    order: 2,
    label: "Forecast from this station.",
    timed: "Forecast from this station.",
  },
};

interface StationEntry {
  id: string;
  station: string;
  distanceNm: number;
  order: number;
  label: string;
  timed: string;
  issuedAt?: string;
  conditions: string[];
  after: string[];
  closing?: string;
  // what the server says beside a distant forecast
  addition?: string;
}

// null for a note which has to be shown as the server words it
function toStationEntry(note: Finding): StationEntry | null {
  const kind = KINDS[note.note_id ?? ""];
  const station = readString(note.values, "station_icao");
  const distanceNm = readNumber(note.values, "distance_nm");
  if (!kind || !station || distanceNm === undefined) {
    return null;
  }
  const entry = {
    ...kind,
    id: note.id,
    station,
    distanceNm,
    conditions: [],
    after: [],
  };
  if (note.note_id === "distant_forecast") {
    // only a sentence which is read in full is replaced
    const sentence = DISTANT_FORECAST.exec(note.reason);
    return sentence ? { ...entry, addition: sentence[1] } : null;
  }

  const conditions = note.values?.conditions;
  if (
    !Array.isArray(conditions) ||
    conditions.length === 0 ||
    !conditions.every((item): item is string => typeof item === "string" && item.length > 0)
  ) {
    return null;
  }
  const closing = readString(note.values, "closing");
  // a sentence which no value names would be lost
  const isClosingKnown = closing
    ? note.reason.endsWith(`${CLOSINGS[closing]}.`)
    : !Object.values(CLOSINGS).some((sentence) => note.reason.endsWith(`${sentence}.`));
  const time = readString(note.values, "issued_at_utc");
  const issuedAt = time && !Number.isNaN(Date.parse(time)) ? time : undefined;
  // a time which the sentence names in front of its conditions would be lost
  const losesTime = !issuedAt && /\d{4}Z/.test(note.reason.split(": ")[0] ?? "");
  if (!isClosingKnown || losesTime) {
    return null;
  }
  return {
    ...entry,
    issuedAt,
    conditions: conditions.filter((item) => !item.startsWith(AFTER_WINDOW)),
    after: conditions
      .filter((item) => item.startsWith(AFTER_WINDOW))
      .map((item) => item.slice(AFTER_WINDOW.length)),
    closing,
  };
}

// as the server lists them, only the first word keeps its capital; report groups stay as they are
function joinConditions(words: readonly string[]): string {
  return words
    .map((word, index) =>
      index > 0 && /^\p{Lu}\p{Ll}/u.test(word)
        ? `${word.charAt(0).toLowerCase()}${word.slice(1)}`
        : word,
    )
    .join(", ");
}

function Closing({ closing }: { closing?: string }) {
  return closing ? (
    <span className="ml-auto shrink-0 text-[11px] font-semibold text-muted-foreground">
      {CLOSINGS[closing]}
    </span>
  ) : null;
}

function StationLine({
  entry,
  timeDisplay,
  etdUtc,
  showClosing,
}: {
  entry: StationEntry;
  timeDisplay: TimeDisplay;
  etdUtc?: string | null;
  showClosing: boolean;
}) {
  const time = entry.issuedAt ? tryFormatFlightTime(entry.issuedAt, etdUtc, timeDisplay) : null;
  const label = time ? `${entry.timed} ${time}` : entry.label;
  // without a condition within the window, the line of the report itself says when they apply
  const text =
    entry.conditions.length > 0
      ? joinConditions(entry.conditions)
      : entry.after.length > 0
        ? `After the window: ${joinConditions(entry.after)}`
        : entry.addition;

  const hasAfterLine = entry.conditions.length > 0 && entry.after.length > 0;
  // within the text, so that it is read with the line which it closes
  const closing =
    showClosing && entry.closing ? (
      <span className="text-[11px] font-semibold text-foreground">
        {` · ${CLOSINGS[entry.closing]}`}
      </span>
    ) : null;

  return (
    <div data-slot="note-line" className="flex flex-col text-xs">
      <p className="wrap-anywhere">
        <span className="font-semibold text-foreground">{label}</span>
        {text ? <span className="text-muted-foreground">{` ${text}`}</span> : null}
        {hasAfterLine ? null : closing}
      </p>
      {hasAfterLine ? (
        <p className="wrap-anywhere">
          <span className="font-semibold text-foreground">After the window</span>
          <span className="text-muted-foreground">{` ${joinConditions(entry.after)}`}</span>
          {closing}
        </p>
      ) : null}
    </div>
  );
}

interface AerodromeNotesProps {
  aerodrome: string;
  notes: readonly Finding[];
  timeDisplay?: TimeDisplay;
  etdUtc?: string | null;
}

export function AerodromeNotes({
  aerodrome,
  notes,
  timeDisplay = "utc",
  etdUtc,
}: AerodromeNotesProps) {
  if (notes.length === 0) {
    return null;
  }
  const stations = new Map<string, StationEntry[]>();
  const others: Finding[] = [];
  for (const note of notes) {
    const entry = toStationEntry(note);
    if (entry) {
      stations.set(entry.station, [...(stations.get(entry.station) ?? []), entry]);
    } else {
      others.push(note);
    }
  }

  return (
    <section
      data-slot="keep-in-mind-card"
      aria-label={`Keep in mind, ${aerodrome}`}
      className="border-t border-border-soft"
    >
      <div className="bg-info-bg px-3.5 py-1.5 text-[11px] font-bold tracking-[0.08em] text-note-heading uppercase">
        Keep in mind
      </div>
      <ul className="divide-y divide-border-soft">
        {[...stations].map(([station, entries]) => {
          const sorted = [...entries].sort((a, b) => a.order - b.order);
          const [first] = sorted;
          const isShared = sorted.every((entry) => entry.closing === first?.closing);
          return (
            <li
              key={station}
              data-slot="note-station"
              className="flex flex-col gap-0.5 px-3.5 py-2"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-xs font-semibold text-foreground">
                  {first ? `${station} · ${formatWholeNm(first.distanceNm)}` : station}
                </span>
                {isShared ? <Closing closing={first?.closing} /> : null}
              </div>
              {sorted.map((entry) => (
                <StationLine
                  key={entry.id}
                  entry={entry}
                  timeDisplay={timeDisplay}
                  etdUtc={etdUtc}
                  showClosing={!isShared}
                />
              ))}
            </li>
          );
        })}
        {others.map((note) => (
          <li key={note.id} className="px-3.5 py-2 text-xs wrap-anywhere text-foreground">
            {note.reason}
          </li>
        ))}
      </ul>
    </section>
  );
}
