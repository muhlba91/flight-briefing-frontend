import type { SubjectRole } from "@/api";
import { formatSubject } from "@/lib/flights";
import { ROLE_LABELS } from "@/lib/route-briefing";
import { type TimeDisplay, tryFormatSinceToday } from "@/lib/time";

import { formatWholeNm } from "./finding-detail-values";
import { type Finding, readNumber, readString } from "./types";

export const LATEST_REPORT_NOTE_ID = "latest_report";

// the sentence which the line above and the one of the other station replace
const LEAD = /^Latest report from \S+(?: \(\d+ NM\))?, \d{4}Z(?: \(\d{4} LT\))?\. /;

interface LatestReportsCardProps {
  findings: readonly Finding[];
  // by the subject of a finding
  aerodromeNames: ReadonlyMap<string, string>;
  // the aerodromes of a route, of which one can have two roles
  aerodromes?: ReadonlyArray<{ subject: string; role: SubjectRole }>;
  // on the clock of the server, which tells the day of today
  nowMs: number;
  timeDisplay?: TimeDisplay;
}

export function LatestReportsCard({
  findings,
  aerodromeNames,
  aerodromes = [],
  nowMs,
  timeDisplay = "utc",
}: LatestReportsCardProps) {
  // both ends of a round trip have the same report
  const notes = new Map<string, { note: Finding; roles: Set<string> }>();
  for (const note of findings.filter((finding) => finding.note_id === LATEST_REPORT_NOTE_ID)) {
    const key = `${note.subject} ${note.reason}`;
    const roles = notes.get(key)?.roles ?? new Set<string>();
    if (note.subject_role) {
      roles.add(note.subject_role);
    }
    notes.set(key, { note, roles });
  }
  if (notes.size === 0) {
    return null;
  }

  return (
    <section
      aria-label="Latest reports"
      data-slot="latest-reports-card"
      className="overflow-hidden rounded-xl border border-l-4 border-border-soft border-l-info-border bg-card shadow-card"
    >
      <div className="flex items-center justify-between bg-info-bg px-3.5 py-2">
        <h2 className="text-[11px] font-bold tracking-[0.08em] text-note-heading uppercase">
          Latest reports
        </h2>
        <span className="text-[11px] font-semibold text-muted-foreground">Awareness only</span>
      </div>
      <ul className="divide-y divide-border-soft">
        {[...notes].map(([key, { note, roles }]) => {
          const station = readString(note.values, "station_icao");
          const distance = readNumber(note.values, "distance_nm");
          const issuedAt = readString(note.values, "issued_at_utc");
          // the sentence stays unless the lines above it can say all of it
          const lead = LEAD.exec(note.reason)?.[0];
          const isShortened = Boolean(
            lead &&
              station &&
              issuedAt &&
              !Number.isNaN(Date.parse(issuedAt)) &&
              (distance !== undefined || !lead.includes(" NM)")),
          );
          // for a role without this note the report is part of the rating
          const isForSomeRoles = aerodromes.some(
            ({ subject, role }) => subject === note.subject && !roles.has(role),
          );
          const roleLabels = isForSomeRoles
            ? aerodromes
                .filter(({ role }) => roles.has(role))
                .map(({ role }) => ROLE_LABELS[role])
                .join(", ")
            : "";
          const name = aerodromeNames.get(note.subject);
          return (
            <li key={key} className="flex items-start gap-2.5 px-3.5 py-2.5">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-note text-xs font-bold text-note-foreground"
              >
                i
              </span>
              <div className="min-w-0 flex-1 text-sm text-foreground">
                <p className="text-xs font-semibold wrap-anywhere text-muted-foreground">
                  {roleLabels ? `${roleLabels} ` : null}
                  <bdi>{formatSubject(note.subject)}</bdi>
                  {name ? (
                    <>
                      {" "}
                      <bdi>{name}</bdi>
                    </>
                  ) : null}
                  {isShortened && issuedAt
                    ? ` · ${tryFormatSinceToday(issuedAt, nowMs, timeDisplay)}`
                    : null}
                </p>
                {isShortened && station && station !== note.subject ? (
                  <p className="font-bold">
                    {distance === undefined
                      ? `From ${station}`
                      : `From ${station} (${formatWholeNm(distance)})`}
                  </p>
                ) : null}
                <p className="wrap-anywhere">
                  {isShortened ? note.reason.replace(LEAD, "") : note.reason}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
