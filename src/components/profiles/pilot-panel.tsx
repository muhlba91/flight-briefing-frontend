import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw, Save } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";

import {
  getPilotProfile,
  type PilotProfileResponse,
  type PilotProfileUpdate,
  putPilotProfile,
} from "@/api";
import { formatRevisionTime } from "@/components/profiles/aircraft-status";
import {
  MessageList,
  PlausibilityWarningsBanner,
} from "@/components/profiles/plausibility-messages";
import { ReadFailedNotice } from "@/components/read-failed-notice";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import {
  ApiRequestError,
  extractErrorMessage,
  extractValidationMessages,
  unwrapApiResult,
} from "@/lib/api-client";
import { PILOT_PROFILE_QUERY_KEY } from "@/lib/query-keys";
import { useSessionMutation } from "@/lib/use-session-mutation";

export function PilotProfilePanel({ timeDisplay }: { timeDisplay: "utc" | "local" }) {
  const queryClient = useQueryClient();
  const pilotQuery = useQuery<PilotProfileResponse>({
    queryKey: PILOT_PROFILE_QUERY_KEY,
    queryFn: async ({ signal }) => unwrapApiResult(await getPilotProfile({ signal })),
  });

  const [editedPilot, setEditedPilot] = useState<{
    homeBase: string;
    nightVfr: boolean;
    baseRevNo: number;
  } | null>(null);
  const latestEdits = useRef(editedPilot);
  useEffect(() => {
    latestEdits.current = editedPilot;
  }, [editedPilot]);
  const [savedNotice, setSavedNotice] = useState(false);
  const [dismissedWarningsFor, setDismissedWarningsFor] = useState<PilotProfileResponse | null>(
    null,
  );

  const saveMutation = useSessionMutation<PilotProfileResponse, PilotProfileUpdate>({
    mutationFn: async (body) => unwrapApiResult(await putPilotProfile({ body })),
    onSuccess: (updated) => {
      queryClient.setQueryData(PILOT_PROFILE_QUERY_KEY, updated);
      setEditedPilot(null);
      setSavedNotice(true);
      setDismissedWarningsFor(null);
      toast.add({ title: "Pilot profile saved" });
    },
    onError: () => {
      setSavedNotice(false);
    },
  });

  if (pilotQuery.isPending) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading pilot profile...
      </p>
    );
  }

  if (!pilotQuery.data) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
      >
        <span>{extractErrorMessage(pilotQuery.error, "Could not load pilot profile.")}</span>
        <Button
          type="button"
          variant="outline"
          onClick={() => void pilotQuery.refetch()}
          className="min-h-11"
        >
          Retry
        </Button>
      </div>
    );
  }

  const profile = pilotQuery.data;
  const basePilot = {
    homeBase: profile.data.home_base ?? "",
    nightVfr: profile.data.night_vfr_privilege,
  };
  const currentPilot = editedPilot ?? basePilot;
  const validationMessages = extractValidationMessages(saveMutation.error);
  const isConflict =
    saveMutation.error instanceof ApiRequestError && saveMutation.error.status === 409;
  const rawWarnings = profile.messages ?? [];
  const activeWarnings = dismissedWarningsFor === profile ? [] : rawWarnings;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavedNotice(false);
    const trimmed = currentPilot.homeBase.trim().toUpperCase();
    saveMutation.mutate({
      base_rev_no: editedPilot?.baseRevNo ?? profile.rev_no,
      home_base: trimmed.length > 0 ? trimmed : null,
      night_vfr_privilege: currentPilot.nightVfr,
    });
  };

  // drops the edits only when the read succeeded and nothing was typed meanwhile; otherwise edits and conflict stay
  const handleReloadLatest = () => {
    const edits = editedPilot;
    void pilotQuery.refetch().then(({ isError }) => {
      if (!isError && latestEdits.current === edits) {
        saveMutation.reset();
        setEditedPilot(null);
        setDismissedWarningsFor(null);
      }
    });
  };

  return (
    <section
      aria-label="Pilot profile"
      className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold tracking-tight">Pilot Profile</h2>
          <p className="text-sm text-muted-foreground">
            Home aerodrome and night-VFR privilege used during briefing preparation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
          <span className="rounded-full border border-border bg-surface-subtle px-2 py-0.5 font-semibold text-foreground">
            rev {profile.rev_no}
          </span>
          <span>{formatRevisionTime(profile.created_at, timeDisplay)}</span>
        </div>
      </div>

      {pilotQuery.isError ? (
        <div className="mb-4">
          <ReadFailedNotice
            isRetrying={pilotQuery.isFetching}
            subject="pilot profile"
            onRetry={() => void pilotQuery.refetch()}
          />
        </div>
      ) : null}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="pilot-home-base">Home base (ICAO)</FieldLabel>
            <Input
              id="pilot-home-base"
              type="text"
              maxLength={4}
              value={currentPilot.homeBase}
              onChange={(event) => {
                setSavedNotice(false);
                const nextHomeBase = event.target.value.toUpperCase();
                setEditedPilot((prev) =>
                  prev
                    ? { ...prev, homeBase: nextHomeBase }
                    : { ...basePilot, homeBase: nextHomeBase, baseRevNo: profile.rev_no },
                );
              }}
              placeholder="e.g. LZZ1"
              className="min-h-11 max-w-xs font-mono uppercase"
            />
            <FieldDescription>4-character uppercase ICAO code, or leave blank.</FieldDescription>
          </Field>

          <Field orientation="horizontal">
            <input
              id="pilot-night-vfr"
              type="checkbox"
              checked={currentPilot.nightVfr}
              onChange={(event) => {
                setSavedNotice(false);
                const nextNightVfr = event.target.checked;
                setEditedPilot((prev) =>
                  prev
                    ? { ...prev, nightVfr: nextNightVfr }
                    : { ...basePilot, nightVfr: nextNightVfr, baseRevNo: profile.rev_no },
                );
              }}
              className="size-5 rounded border border-input accent-primary"
            />
            <FieldLabel htmlFor="pilot-night-vfr" className="min-h-11 items-center">
              Night VFR privilege held
            </FieldLabel>
          </Field>
        </FieldGroup>

        <PlausibilityWarningsBanner
          title="Pilot profile warnings"
          messages={activeWarnings}
          onDismiss={activeWarnings.length > 0 ? () => setDismissedWarningsFor(profile) : undefined}
        />

        {saveMutation.isError ? (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <p className="font-semibold">
              {isConflict
                ? "Pilot profile was updated elsewhere. Reload the latest revision before saving again."
                : extractErrorMessage(saveMutation.error, "Could not save pilot profile.")}
            </p>
            <MessageList messages={validationMessages} />
            {isConflict ? (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleReloadLatest}
                  className="min-h-11 gap-1.5"
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  <span>Reload latest</span>
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            disabled={saveMutation.isPending}
            className="min-h-11 gap-2 px-5 font-semibold"
          >
            <Save className="size-4" aria-hidden="true" />
            <span>{saveMutation.isPending ? "Saving..." : "Save pilot profile"}</span>
          </Button>
          {savedNotice ? (
            <span role="status" className="inline-flex items-center gap-1.5 text-sm font-medium">
              <Check className="size-4 text-primary" aria-hidden="true" />
              <span>Saved rev {profile.rev_no}</span>
            </span>
          ) : null}
        </div>
      </form>
    </section>
  );
}
