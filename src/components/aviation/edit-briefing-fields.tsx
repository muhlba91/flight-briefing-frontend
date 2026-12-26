// The fields of the edit dialog whose change starts a new briefing.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  type AerodromeList,
  type FlightDetail,
  type FlightPatch,
  listAerodromes,
  listRegistrations,
  type RegistrationDetail,
  type RegistrationList,
} from "@/api";
import { useDeviceClock } from "@/components/aviation/staleness";
import { DepartureFields } from "@/components/departure-fields";
import { ReadFailedNotice } from "@/components/read-failed-notice";
import { NoAircraftNote } from "@/components/route/no-aircraft-note";
import { RouteSelect } from "@/components/route/route-select";
import { toServerTimeMs, unwrapApiResult } from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import {
  DEFAULT_AFTER_MIN,
  describeAircraftOption,
  describeAlternateOption,
  describeEtdRefusal,
  ETD_PAST_NOTE,
} from "@/lib/flight-fields";
import { aerodromesQueryKey, REGISTRATIONS_QUERY_KEY } from "@/lib/query-keys";
import { combineUtcDateAndTime, splitIsoToUtcDateAndTime } from "@/lib/time";

const NONE = "none";
// the alternate of the flight, which may have no code to name it by
const CURRENT = "current";

function describeListHint(subject: string, hasData: boolean, isError: boolean) {
  if (hasData) {
    return undefined;
  }
  return isError
    ? `The ${subject} cannot be changed until the list is loaded. Other fields can still be saved.`
    : "Loading the list...";
}

// `unsure` holds what was sent without an answer, so it is sent again also when set back
export function useBriefingFields(flight: FlightDetail, unsure: FlightPatch) {
  const { settings } = useAuth();
  const deviceNow = useDeviceClock(30_000);
  // compared with the values from when the dialog was opened, as the texts are
  const [initial] = useState(() => ({
    etdUtc: flight.etd_utc,
    ...(splitIsoToUtcDateAndTime(flight.etd_utc) ?? { date: "", time: "" }),
    registrationId: flight.registration_id ?? null,
    registration: flight.registration,
    alternate: flight.route?.alternate ?? null,
    isRoute: Boolean(flight.route),
    afterMin: flight.etd_after_min,
  }));
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [aircraft, setAircraft] = useState(initial.registrationId ?? NONE);
  // to name it when it is deleted meanwhile
  const [chosen, setChosen] = useState<RegistrationDetail>();
  const initialAlternate = initial.alternate ? CURRENT : NONE;
  const [alternate, setAlternate] = useState(initialAlternate);

  const registrationsQuery = useQuery<RegistrationList>({
    queryKey: REGISTRATIONS_QUERY_KEY,
    networkMode: "always",
    queryFn: async ({ signal }) => unwrapApiResult(await listRegistrations({ signal })),
  });
  const aerodromesQuery = useQuery<AerodromeList>({
    queryKey: aerodromesQueryKey(""),
    enabled: initial.isRoute,
    networkMode: "always",
    queryFn: async ({ signal }) => unwrapApiResult(await listAerodromes({ signal })),
  });

  const afterMin = initial.afterMin ?? settings?.etd_after_min_default ?? DEFAULT_AFTER_MIN;
  const nowMs = toServerTimeMs(deviceNow.getTime());
  const etd = combineUtcDateAndTime(date, time);
  const isEtdChanged = date !== initial.date || time !== initial.time;
  // the backend refuses any change to a departure whose window has ended, so there nothing can be
  // restored and the name stays editable
  const sentEtdMs = isEtdChanged && etd ? etd.getTime() : Date.parse(initial.etdUtc);
  const resent: FlightPatch = describeEtdRefusal(sentEtdMs, afterMin, nowMs) === null ? unsure : {};
  const listed = registrationsQuery.data?.items;
  const current = listed?.find(({ id }) => id === initial.registrationId);
  const currentState = !listed ? null : !current ? "deleted" : current.active ? null : "inactive";

  const patch: FlightPatch = {};
  if (etd && isEtdChanged) {
    patch.etd_utc = etd.toISOString();
  } else if (etd && "etd_utc" in resent) {
    patch.etd_utc = initial.etdUtc;
  }
  const registrationId = aircraft === NONE ? null : aircraft;
  // the server would refuse the aircraft of the flight once it is deleted or inactive
  const isAircraftLost =
    "registration_id" in resent &&
    initial.registrationId !== null &&
    registrationId === initial.registrationId &&
    currentState !== null;
  if (
    !isAircraftLost &&
    (registrationId !== initial.registrationId || "registration_id" in resent)
  ) {
    patch.registration_id = registrationId;
  }
  // an alternate without a code cannot be named in a request
  const isAlternateLost =
    "alternate_icao" in resent && alternate === CURRENT && !initial.alternate?.icao;
  if (
    initial.isRoute &&
    !isAlternateLost &&
    (alternate !== initialAlternate || "alternate_icao" in resent)
  ) {
    const code = alternate === CURRENT ? (initial.alternate?.icao ?? null) : alternate;
    patch.alternate_icao = code === NONE ? null : code;
  }
  const startsBriefing = Object.keys(patch).length > 0;

  const etdProblem = !etd
    ? "Enter the departure date and ETD."
    : startsBriefing
      ? describeEtdRefusal(etd.getTime(), afterMin, nowMs)
      : null;

  const currentName = current
    ? describeAircraftOption(current)
    : (initial.registration ?? "Aircraft of this flight");
  const isChosenOther = registrationId !== null && registrationId !== initial.registrationId;
  const picked = listed?.find(({ id }) => id === aircraft);
  const isChosenDeleted = isChosenOther && listed !== undefined && !picked;
  const aircraftOptions = [
    ...(initial.isRoute ? [] : [{ value: NONE, label: "No aircraft" }]),
    ...(initial.registrationId
      ? [
          {
            value: initial.registrationId,
            label: currentState ? `${currentName} (${currentState})` : currentName,
          },
        ]
      : []),
    ...(listed ?? [])
      // the chosen one stays named when it was set inactive meanwhile
      .filter(({ id, active }) => (active || id === aircraft) && id !== initial.registrationId)
      .map((reg) => ({
        value: reg.id,
        label: reg.active
          ? describeAircraftOption(reg)
          : `${describeAircraftOption(reg)} (inactive)`,
      })),
    ...(isChosenDeleted
      ? [
          {
            value: aircraft,
            label: `${chosen ? describeAircraftOption(chosen) : "Chosen aircraft"} (deleted)`,
          },
        ]
      : []),
  ];
  // the name and the description need no aircraft
  const isAircraftMissing = initial.isRoute && startsBriefing && registrationId === null;
  let aircraftError: string | undefined;
  if (isChosenDeleted) {
    aircraftError = "This aircraft was deleted. Choose another one.";
  } else if (isChosenOther && picked && !picked.active) {
    aircraftError = "This aircraft is inactive. Choose another one.";
  } else if (isAircraftMissing && listed) {
    // without the list none can be chosen, which its hint says
    aircraftError = "A route needs an aircraft. Choose one.";
  }
  let aircraftHint = describeListHint("aircraft", Boolean(listed), registrationsQuery.isError);
  if (isAircraftLost) {
    aircraftHint = `This aircraft is ${currentState}, so it cannot be sent again. If the earlier save arrived, choose another one.`;
  } else if (currentState && registrationId === initial.registrationId && registrationId) {
    aircraftHint = `This aircraft is ${currentState}. It stays until you choose another one.`;
  }

  const alternateOptions = [
    { value: NONE, label: "None" },
    ...(initial.alternate
      ? [{ value: CURRENT, label: describeAlternateOption(initial.alternate) }]
      : []),
    ...(aerodromesQuery.data?.items ?? [])
      .filter(({ icao }) => icao !== initial.alternate?.icao)
      .map(({ icao, name }) => ({ value: icao, label: `${icao} ${name}` })),
  ];
  let alternateHint = describeListHint(
    "alternate",
    Boolean(aerodromesQuery.data),
    aerodromesQuery.isError,
  );
  if (isAlternateLost) {
    alternateHint =
      "An alternate without a code cannot be sent again. If the earlier save arrived, it is gone: choose another one.";
  } else if (
    aerodromesQuery.data &&
    alternate === CURRENT &&
    initial.alternate &&
    !initial.alternate.reference_data
  ) {
    alternateHint =
      "There is no aerodrome data for this alternate. It stays until you choose another one.";
  }

  const fields = (
    <>
      <DepartureFields
        date={{ value: date, onChange: (event) => setDate(event.target.value) }}
        time={{ value: time, onChange: (event) => setTime(event.target.value) }}
        onPickDate={setDate}
        deviceNow={deviceNow}
        timeDisplay={settings?.time_display ?? "utc"}
        dateError={etdProblem ? {} : undefined}
        timeError={etdProblem ? { message: etdProblem } : undefined}
        note={patch.etd_utc && etd && !etdProblem && etd.getTime() < nowMs ? ETD_PAST_NOTE : null}
      />
      {registrationsQuery.isError ? (
        <ReadFailedNotice
          subject="aircraft registrations"
          hasData={Boolean(listed)}
          isRetrying={registrationsQuery.isFetching}
          onRetry={() => void registrationsQuery.refetch()}
        />
      ) : null}
      <RouteSelect
        id="flight-aircraft"
        label="Aircraft"
        value={initial.isRoute && aircraft === NONE ? null : aircraft}
        options={aircraftOptions}
        placeholder="Choose an aircraft"
        disabled={!listed}
        hint={aircraftHint}
        error={aircraftError}
        onChange={(value) => {
          setAircraft(value);
          setChosen(listed?.find(({ id }) => id === value));
        }}
      />
      {initial.isRoute && listed && !listed.some(({ active }) => active) ? (
        <NoAircraftNote />
      ) : null}
      {initial.isRoute ? (
        <>
          {aerodromesQuery.isError ? (
            <ReadFailedNotice
              subject="aerodromes"
              hasData={Boolean(aerodromesQuery.data)}
              isRetrying={aerodromesQuery.isFetching}
              onRetry={() => void aerodromesQuery.refetch()}
            />
          ) : null}
          <RouteSelect
            id="flight-alternate"
            label="Alternate (optional)"
            value={alternate}
            options={alternateOptions}
            disabled={!aerodromesQuery.data}
            hint={alternateHint}
            onChange={setAlternate}
          />
        </>
      ) : null}
    </>
  );

  return {
    patch,
    startsBriefing,
    isInvalid: etdProblem !== null || isAircraftMissing || aircraftError !== undefined,
    fields,
  };
}
