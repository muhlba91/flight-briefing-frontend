import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { FileUp, ShieldAlert } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import type { AircraftTypeDetail, PlausibilityMessage, RegistrationDetail } from "@/api";
import { OfflineNotice } from "@/components/offline-notice";
import {
  AircraftTypeEditorDialog,
  RegistrationEditorDialog,
} from "@/components/profiles/aircraft-forms";
import {
  type ConfirmTarget,
  type DeleteTarget,
  isRevisionUnverified,
  REVIEW_ANY,
} from "@/components/profiles/aircraft-status";
import { AircraftTypesPanel } from "@/components/profiles/aircraft-types-panel";
import { ConfirmAircraftDialog } from "@/components/profiles/confirm-dialog";
import { DeleteAircraftDialog } from "@/components/profiles/delete-dialog";
import { ImportProfileDialog } from "@/components/profiles/import-dialog";
import { PersonalMinimaPanel } from "@/components/profiles/minima-panel";
import { PilotProfilePanel } from "@/components/profiles/pilot-panel";
import { PlausibilityWarningsBanner } from "@/components/profiles/plausibility-messages";
import { RegistrationsPanel } from "@/components/profiles/registrations-panel";
import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { ReadFailedNotice } from "@/components/read-failed-notice";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { useAuth, useIsSessionExpired } from "@/lib/auth";
import { showSessionToast } from "@/lib/error-toast";
import { useIsOffline } from "@/lib/online";
import { aircraftTypesQueryOptions, registrationsQueryOptions } from "@/lib/queries";
import {
  AIRCRAFT_TYPES_QUERY_KEY,
  ME_QUERY_KEY,
  PERSONAL_MINIMA_QUERY_KEY,
  PILOT_PROFILE_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
  SETTINGS_QUERY_KEY,
} from "@/lib/query-keys";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useShownLoadError } from "@/lib/use-shown-load-error";
import { useWriteBlock } from "@/lib/use-write-block";

export function ProfilesRoutePage() {
  const { review } = useSearch({ from: "/_authenticated/profiles" });
  const navigate = useNavigate();
  return (
    <ProfilesPage
      review={review}
      onReviewHandled={() => void navigate({ to: "/profiles", search: {}, replace: true })}
    />
  );
}

// that of the registration, else that of its type
function findUnverifiedTarget(
  id: string,
  registrations: readonly RegistrationDetail[],
  types: readonly AircraftTypeDetail[],
): ConfirmTarget | null {
  const registration = registrations.find((item) => item.id === id);
  if (registration && isRevisionUnverified(registration.current_revision.status)) {
    return { kind: "registration", item: registration };
  }
  const typeId = registration?.type_id ?? id;
  const type = types.find((item) => item.id === typeId);
  return type && isRevisionUnverified(type.current_revision.status)
    ? { kind: "type", item: type }
    : null;
}

export function ProfilesPage({
  review,
  onReviewHandled,
}: {
  // the aircraft whose revision is to be confirmed
  review?: string;
  onReviewHandled?: () => void;
} = {}) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const isSessionExpired = useIsSessionExpired();
  const isBlocked = useWriteBlock("save") !== null;
  useDocumentTitle("Aircraft & Profiles");
  const timeDisplay = auth.settings?.time_display ?? "utc";

  const [activeTab, setActiveTab] = useState("aircraft");
  const [importOpen, setImportOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [typeEditorOpen, setTypeEditorOpen] = useState(false);
  const [editingType, setEditingType] = useState<AircraftTypeDetail | null>(null);
  const [regEditorOpen, setRegEditorOpen] = useState(false);
  const [editingReg, setEditingReg] = useState<RegistrationDetail | null>(null);
  const [aircraftWarnings, setAircraftWarnings] = useState<PlausibilityMessage[]>([]);
  const [importWarnings, setImportWarnings] = useState<PlausibilityMessage[]>([]);

  const typesQuery = useQuery(aircraftTypesQueryOptions);

  const registrationsQuery = useQuery(registrationsQueryOptions);

  const invalidateAllProfiles = () => {
    void queryClient.invalidateQueries({ queryKey: PILOT_PROFILE_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: PERSONAL_MINIMA_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: AIRCRAFT_TYPES_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: REGISTRATIONS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
  };

  const firstUnverifiedTarget: ConfirmTarget | null = (() => {
    const unverifiedReg = registrationsQuery.data?.items.find((item) =>
      isRevisionUnverified(item.current_revision.status),
    );
    if (unverifiedReg) {
      return { kind: "registration", item: unverifiedReg };
    }
    const unverifiedType = typesQuery.data?.items.find((item) =>
      isRevisionUnverified(item.current_revision.status),
    );
    if (unverifiedType) {
      return { kind: "type", item: unverifiedType };
    }
    return null;
  })();

  // resolved once, against lists which are not being read anew
  const areListsRead =
    Boolean(typesQuery.data && registrationsQuery.data) &&
    !typesQuery.isFetching &&
    !registrationsQuery.isFetching;
  // after a failed read nothing opens by itself, also not once a later read succeeds
  const isListReadFailed =
    (typesQuery.isError || registrationsQuery.isError) &&
    !typesQuery.isFetching &&
    !registrationsQuery.isFetching;
  const [openedReview, setOpenedReview] = useState<string | null>(null);
  if (review === undefined && openedReview !== null) {
    setOpenedReview(null);
  } else if (review !== undefined && review !== openedReview && isListReadFailed) {
    setOpenedReview(review);
  } else if (review !== undefined && review !== openedReview && areListsRead) {
    setOpenedReview(review);
    // a confirmed or unknown aircraft leaves the list
    setConfirmTarget(
      review === REVIEW_ANY
        ? firstUnverifiedTarget
        : findUnverifiedTarget(
            review,
            registrationsQuery.data?.items ?? [],
            typesQuery.data?.items ?? [],
          ),
    );
  }
  const isReviewOpened = review !== undefined && review === openedReview;
  const dropReview = useEffectEvent(() => onReviewHandled?.());
  useEffect(() => {
    if (isReviewOpened) {
      dropReview();
    }
  }, [isReviewOpened]);

  const typesError = useShownLoadError(typesQuery);
  const registrationsError = useShownLoadError(registrationsQuery);
  // a failed read which is tried again keeps its message instead
  const aircraftLoading =
    (typesQuery.isPending && typesError === null) ||
    (registrationsQuery.isPending && registrationsError === null);
  const aircraftError = typesError ?? registrationsError;
  const types = typesQuery.data?.items ?? [];
  const hasAircraftData = Boolean(typesQuery.data && registrationsQuery.data);
  const retryAircraft = () => {
    void typesQuery.refetch();
    void registrationsQuery.refetch();
  };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Aircraft & Profiles</h1>
          <p className="text-sm text-muted-foreground">
            Manage pilot profile, personal minima, aircraft POH data, and YAML/JSON imports.
          </p>
        </div>
        <Button
          type="button"
          disabled={isBlocked}
          onClick={() => setImportOpen(true)}
          className="min-h-11 gap-2 px-4 font-semibold"
        >
          <FileUp className="size-4" aria-hidden="true" />
          <span>Import YAML / JSON</span>
        </Button>
      </header>

      {isOffline && !isSessionExpired ? (
        <OfflineNotice
          title="Offline. Reconnect to change aircraft, minima or the pilot profile."
          detail={hasAircraftData ? "The data shown was loaded earlier." : undefined}
        />
      ) : null}

      {firstUnverifiedTarget ? (
        <UnverifiedBanner
          registration={
            firstUnverifiedTarget.kind === "registration"
              ? firstUnverifiedTarget.item.registration
              : firstUnverifiedTarget.item.code
          }
          onReview={() => setConfirmTarget(firstUnverifiedTarget)}
          reviewLabel="Review"
          isReviewDisabled={isBlocked}
        />
      ) : auth.hasUnverifiedAircraft && !(hasAircraftData && !aircraftError) ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-dashed border-muted-foreground bg-card px-3 py-2 text-sm"
        >
          <ShieldAlert className="size-4 text-note" aria-hidden="true" />
          <span>Unverified aircraft profile detected.</span>
        </div>
      ) : null}

      <PlausibilityWarningsBanner
        title="Import warnings"
        messages={importWarnings}
        onDismiss={() => setImportWarnings([])}
      />

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (typeof value === "string") {
            setActiveTab(value);
          }
        }}
        className="flex flex-col gap-4"
      >
        <TabsList className="w-full flex-wrap justify-start gap-1 p-1 group-data-horizontal/tabs:h-auto sm:w-fit">
          <TabsTrigger value="aircraft" className="min-h-11 px-4">
            Aircraft
          </TabsTrigger>
          <TabsTrigger value="minima" className="min-h-11 px-4">
            Personal Minima
          </TabsTrigger>
          <TabsTrigger value="pilot" className="min-h-11 px-4">
            Pilot Profile
          </TabsTrigger>
        </TabsList>

        <TabsContent value="aircraft" keepMounted>
          {aircraftLoading ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading aircraft data...
            </p>
          ) : aircraftError && !hasAircraftData ? (
            <ReadFailedNotice
              subject="aircraft data"
              hasData={false}
              error={aircraftError}
              isRetrying={typesQuery.isFetching || registrationsQuery.isFetching}
              onRetry={retryAircraft}
            />
          ) : (
            <div className="flex flex-col gap-6">
              {aircraftError ? (
                <ReadFailedNotice
                  error={aircraftError}
                  isRetrying={typesQuery.isFetching || registrationsQuery.isFetching}
                  subject="aircraft data"
                  onRetry={retryAircraft}
                />
              ) : null}
              <PlausibilityWarningsBanner
                title="Aircraft save warnings"
                messages={aircraftWarnings}
                onDismiss={() => setAircraftWarnings([])}
              />

              <RegistrationsPanel
                isHidden={activeTab !== "aircraft"}
                types={types}
                registrationsData={registrationsQuery.data}
                onReview={(target) => setConfirmTarget(target)}
                onEditRegistration={(reg) => {
                  setEditingReg(reg);
                  setRegEditorOpen(true);
                }}
                onCreateRegistration={() => {
                  setEditingReg(null);
                  setRegEditorOpen(true);
                }}
                onDeleteRegistration={(target) => setDeleteTarget(target)}
                onDataChanged={invalidateAllProfiles}
              />

              <AircraftTypesPanel
                types={types}
                onReview={(target) => setConfirmTarget(target)}
                onEditType={(type) => {
                  setEditingType(type);
                  setTypeEditorOpen(true);
                }}
                onCreateType={() => {
                  setEditingType(null);
                  setTypeEditorOpen(true);
                }}
                onDeleteType={(target) => setDeleteTarget(target)}
              />
            </div>
          )}
        </TabsContent>

        <TabsContent value="minima" keepMounted>
          <PersonalMinimaPanel timeDisplay={timeDisplay} isHidden={activeTab !== "minima"} />
        </TabsContent>

        <TabsContent value="pilot" keepMounted>
          <PilotProfilePanel timeDisplay={timeDisplay} isHidden={activeTab !== "pilot"} />
        </TabsContent>
      </Tabs>

      <ConfirmAircraftDialog
        target={confirmTarget}
        onClose={() => setConfirmTarget(null)}
        onReload={invalidateAllProfiles}
        onConfirmed={() => {
          invalidateAllProfiles();
          toast.add({ title: "Aircraft revision confirmed against POH" });
        }}
      />

      <DeleteAircraftDialog
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onReload={invalidateAllProfiles}
        onDeleted={(label) => {
          invalidateAllProfiles();
          showSessionToast(`Deleted ${label}`);
        }}
      />

      <AircraftTypeEditorDialog
        open={typeEditorOpen}
        editing={editingType}
        onClose={() => setTypeEditorOpen(false)}
        onReload={invalidateAllProfiles}
        onSaved={(saved) => {
          setAircraftWarnings(saved.messages ?? []);
          invalidateAllProfiles();
          toast.add({ title: "Aircraft type saved (unverified)" });
        }}
      />

      <RegistrationEditorDialog
        open={regEditorOpen}
        editing={editingReg}
        types={types}
        onClose={() => setRegEditorOpen(false)}
        onReload={invalidateAllProfiles}
        onSaved={(saved) => {
          setAircraftWarnings(saved.messages ?? []);
          invalidateAllProfiles();
          toast.add({ title: "Registration saved (unverified)" });
        }}
      />

      <ImportProfileDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onReload={invalidateAllProfiles}
        onImported={(response) => {
          setImportWarnings(response.messages ?? []);
          invalidateAllProfiles();
        }}
      />
    </div>
  );
}
