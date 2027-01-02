import { Upload } from "lucide-react";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";

import { createImport, type ImportKind, type ImportResponse } from "@/api";
import { LockedFields } from "@/components/locked-fields";
import { MessageList } from "@/components/profiles/plausibility-messages";
import { diffEntriesFromItems, RevisionDiff } from "@/components/profiles/revision-diff";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogError,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { WriteBlockReason } from "@/components/write-block-reason";
import {
  ApiRequestError,
  explainErrorCode,
  isApiErrorStatus,
  isImportResponse,
  isUnanswered,
  rejectionReason,
  saveFailureMessage,
  sessionExpiredFailure,
  unwrapApiResult,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import { closeErrorToast } from "@/lib/error-toast";
import { useLateFailure, useReportPending } from "@/lib/use-dialog-request";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useWriteBlock } from "@/lib/use-write-block";

export const MAX_IMPORT_BYTES = 1024 * 1024;

const IMPORT_KINDS: ReadonlyArray<{ value: ImportKind; label: string }> = [
  { value: "pilot", label: "Pilot profile" },
  { value: "minima", label: "Personal minima" },
  { value: "aircraft_type", label: "Aircraft type" },
  { value: "registration", label: "Aircraft registration" },
];

async function readFileAsBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("Unexpected file reader result"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("File read failed"));
    reader.readAsArrayBuffer(file);
  });
}

// for a failure which comes when the page is gone, with its dialog
function lateFailureMessage(error: unknown, name: string): string {
  if (isUnanswered(error)) {
    return `The import of ${name} may have been done. Check your profiles before you import it again.`;
  }
  if (error instanceof ApiRequestError && isImportResponse(error.payload)) {
    return lateRejectionMessage(name);
  }
  if (isApiErrorStatus(error, 401)) {
    return sessionExpiredFailure(`The import of ${name}`, "done", "import");
  }
  const rejected = rejectionReason(error);
  if (rejected) {
    return `The import of ${name} was rejected, so nothing was imported. ${rejected} Correct it and import it again.`;
  }
  return isApiErrorStatus(error, 409)
    ? `Your profiles changed during the import of ${name}, so nothing was imported. Import it again.`
    : `Could not import ${name}. ${explainErrorCode(error) ?? "Import it again."}`;
}

function importName(fileName: string | null): string {
  return fileName === null ? "the pasted document" : isolate(fileName);
}

function lateRejectionMessage(name: string): string {
  return `The import of ${name} was rejected, so nothing was imported. Correct it and import it again.`;
}

function describeRejection({ messages }: ImportResponse): string {
  const count = messages.filter(({ severity }) => severity === "error").length;
  return count === 0
    ? "Import rejected, nothing was saved."
    : `Import rejected: ${count} ${count === 1 ? "error" : "errors"}, nothing was saved.`;
}

function ImportProfileDialogBody({
  onClose,
  onImported,
  onReload,
  onPendingChange,
}: {
  onClose: () => void;
  onImported: (response: ImportResponse) => void;
  onReload: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const readTokenRef = useRef(0);
  const [kind, setKind] = useState<ImportKind>("aircraft_type");
  const [documentText, setDocumentText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [importOutcome, setImportOutcome] = useState<ImportResponse | null>(null);
  const [genericError, setGenericError] = useState<string | null>(null);
  const [areErrorsShown, setAreErrorsShown] = useState(false);
  const outcomeRef = useRef<HTMLDivElement | null>(null);

  const clearLoadedDocument = () => {
    setIsReading(false);
    setDocumentText("");
    setFileName(null);
    setImportOutcome(null);
    setGenericError(null);
  };

  const reportLateFailure = useLateFailure();
  const toastId = "import";
  const writeBlock = useWriteBlock("import");
  const importMutation = useSessionMutation<
    ImportResponse,
    { kind: ImportKind; document: string; fileName: string | null }
  >({
    changesBriefings: true,
    mutationFn: async ({ kind, document }) =>
      unwrapApiResult(await createImport({ body: { kind, document } })),
    onMutate: () => {
      setAreErrorsShown(false);
      closeErrorToast(toastId);
    },
    onSuccess: (response, { fileName }) => {
      setGenericError(null);
      if (response.result === "ok") {
        setImportOutcome(null);
        onImported(response);
        const imported = IMPORT_KINDS.find((item) => item.value === response.kind);
        toast.add({
          title: imported ? `Imported ${imported.label.toLowerCase()}` : "Imported revision",
        });
        onClose();
        return;
      }
      if (!reportLateFailure(toastId, null, () => lateRejectionMessage(importName(fileName)))) {
        setImportOutcome(response);
      }
    },
    onError: (error, { fileName }) => {
      if (isUnanswered(error)) {
        onReload();
      }
      if (
        reportLateFailure(toastId, error, () => lateFailureMessage(error, importName(fileName)))
      ) {
        return;
      }
      if (error instanceof ApiRequestError && isImportResponse(error.payload)) {
        setImportOutcome(error.payload);
        setGenericError(null);
        return;
      }
      setImportOutcome(null);
      setGenericError(
        isApiErrorStatus(error, 409)
          ? "Your profiles changed during the import, so nothing was imported. Try again."
          : saveFailureMessage(error, "Import failed."),
      );
    },
  });

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }

    const token = readTokenRef.current + 1;
    readTokenRef.current = token;

    if (file.size > MAX_IMPORT_BYTES) {
      clearLoadedDocument();
      setFileError("File exceeds the 1 MiB import limit.");
      return;
    }

    clearLoadedDocument();
    setFileError(null);
    setIsReading(true);

    void readFileAsBuffer(file)
      .then((buffer) => {
        if (readTokenRef.current !== token) {
          return;
        }
        if (buffer.byteLength > MAX_IMPORT_BYTES) {
          clearLoadedDocument();
          setFileError("File exceeds the 1 MiB import limit.");
          return;
        }
        let decoded: string;
        try {
          decoded = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
        } catch {
          clearLoadedDocument();
          setFileError("File is not valid UTF-8 text.");
          return;
        }
        setIsReading(false);
        setFileName(file.name);
        setDocumentText(decoded);
      })
      .catch(() => {
        if (readTokenRef.current !== token) {
          return;
        }
        clearLoadedDocument();
        setFileError("Could not read the selected file.");
      });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (documentText.trim().length === 0) {
      setFileError("Paste YAML or JSON content, or select a file to import.");
      return;
    }
    if (new TextEncoder().encode(documentText).byteLength > MAX_IMPORT_BYTES) {
      setFileError("Document exceeds the 1 MiB import limit.");
      return;
    }
    setFileError(null);
    setGenericError(null);
    importMutation.mutate({ kind, document: documentText, fileName });
  };

  const diffEntries = importOutcome ? diffEntriesFromItems(importOutcome.diff_from_previous) : [];

  useReportPending(importMutation.isPending, onPendingChange);

  return (
    <DialogContent
      className="max-h-[90dvh] sm:max-w-2xl"
      showCloseButton={!importMutation.isPending}
    >
      <DialogHeader>
        <DialogTitle>Import Profile YAML / JSON</DialogTitle>
        <DialogDescription>
          Validate and import a format_version 1 profile file. Aircraft imports always start as
          unverified until confirmed against the POH or weighing report.
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit} noValidate className="contents">
        <LockedFields isLocked={importMutation.isPending}>
          <DialogBody className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="import-kind">Import kind</FieldLabel>
                <Select
                  items={IMPORT_KINDS}
                  value={kind}
                  onValueChange={(value) => {
                    const match = IMPORT_KINDS.find((item) => item.value === value);
                    if (match && match.value !== kind) {
                      setKind(match.value);
                      // they are about the other kind
                      setImportOutcome(null);
                      setGenericError(null);
                    }
                  }}
                >
                  <SelectTrigger id="import-kind" className="min-h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {IMPORT_KINDS.map((option) => (
                      <SelectItem key={option.value} value={option.value} className="min-h-11">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="import-file">Upload YAML / JSON file</FieldLabel>
                <Input
                  id="import-file"
                  type="file"
                  accept=".yaml,.yml,.json,text/yaml,application/json"
                  onChange={handleFileChange}
                  className="min-h-11 py-2"
                />
                <FieldDescription role="status" className="wrap-anywhere">
                  {isReading
                    ? "Reading file..."
                    : fileName
                      ? `Loaded ${isolate(fileName)}`
                      : "UTF-8 YAML or JSON, max 1 MiB."}
                </FieldDescription>
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="import-document">Document text</FieldLabel>
              <Textarea
                id="import-document"
                rows={8}
                value={documentText}
                onChange={(e) => {
                  readTokenRef.current += 1;
                  setIsReading(false);
                  setFileError(null);
                  setGenericError(null);
                  setImportOutcome(null);
                  setDocumentText(e.target.value);
                }}
                placeholder={"format_version: 1\nkind: aircraft_type\n..."}
                className="font-mono text-xs"
              />
            </Field>

            {fileError ? (
              <p role="alert" className="text-sm text-destructive">
                {fileError}
              </p>
            ) : null}

            {importOutcome ? (
              <div
                ref={outcomeRef}
                tabIndex={-1}
                className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle p-3 focus:outline-2 focus:outline-ring"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={
                        importOutcome.result === "ok"
                          ? "rounded-full border border-primary/40 bg-accent px-2.5 py-0.5 text-xs font-semibold text-accent-foreground"
                          : "rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive"
                      }
                    >
                      {importOutcome.result === "ok" ? "Import accepted" : "Import rejected"}
                    </span>
                    {importOutcome.revision ? (
                      <span className="font-mono text-xs font-semibold">
                        rev {importOutcome.revision.rev_no}
                      </span>
                    ) : null}
                    {importOutcome.revision?.status ? (
                      <span className="rounded-full border border-dashed border-muted-foreground bg-card px-2 py-0.5 text-xs font-semibold">
                        {importOutcome.revision.status}
                      </span>
                    ) : null}
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">
                    sha256: {importOutcome.file_sha256.slice(0, 12)}
                  </span>
                </div>

                <MessageList messages={importOutcome.messages} />

                {diffEntries.length > 0 ? (
                  <RevisionDiff entries={diffEntries} title="Imported changes" />
                ) : null}
              </div>
            ) : null}
          </DialogBody>

          {genericError ? (
            <DialogError>
              <p className="font-semibold">{genericError}</p>
            </DialogError>
          ) : null}

          {importOutcome && importOutcome.result !== "ok" ? (
            <DialogError>
              <p className="font-semibold">{describeRejection(importOutcome)}</p>
              {areErrorsShown ? null : (
                <Button
                  type="button"
                  variant="link"
                  onClick={() => {
                    // the button goes with the click, so the errors take the focus
                    outcomeRef.current?.focus({ preventScroll: true });
                    outcomeRef.current?.scrollIntoView?.({ block: "start" });
                    setAreErrorsShown(true);
                  }}
                  className="min-h-11 self-start p-0 text-xs text-destructive underline"
                >
                  Show the errors
                </Button>
              )}
            </DialogError>
          ) : null}

          <WriteBlockReason id="import-block" reason={writeBlock} inDialog />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={importMutation.isPending}
              onClick={onClose}
              className="min-h-11"
            >
              Close
            </Button>
            <Button
              type="submit"
              aria-describedby={writeBlock ? "import-block" : undefined}
              disabled={
                writeBlock !== null ||
                importMutation.isPending ||
                documentText.trim().length === 0 ||
                Boolean(fileError)
              }
              className="min-h-11 gap-2 font-semibold"
            >
              <Upload className="size-4" aria-hidden="true" />
              <span>{importMutation.isPending ? "Importing..." : "Validate and import"}</span>
            </Button>
          </DialogFooter>
        </LockedFields>
      </form>
    </DialogContent>
  );
}

export function ImportProfileDialog({
  open,
  onClose,
  onImported,
  onReload,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (response: ImportResponse) => void;
  onReload: () => void;
}) {
  const [isPending, setIsPending] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen && !isPending) {
          onClose();
        }
      }}
    >
      {open ? (
        <ImportProfileDialogBody
          onClose={onClose}
          onImported={onImported}
          onReload={onReload}
          onPendingChange={setIsPending}
        />
      ) : null}
    </Dialog>
  );
}
