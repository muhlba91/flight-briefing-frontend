import type {
  AircraftTypeDeleteConflict,
  ImportKind,
  ImportResponse,
  ImportRevisionSummary,
  PlausibilityMessage,
  RevisionDiffItem,
  ValidationError,
} from "@/api";
import { client } from "@/api/client.gen";
import { CSRF_HEADER_NAME, isMutatingMethod } from "@/lib/csrf";

let activeCsrfToken: string | null = null;
let configured = false;
const unauthorizedListeners = new Set<() => void>();

const VALID_IMPORT_KINDS = new Set<ImportKind>([
  "pilot",
  "minima",
  "aircraft_type",
  "registration",
]);

export class ApiRequestError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.payload = payload;
  }
}

const NON_BROWSER_BASE_ORIGIN = "http://localhost";

export function resolveSameOriginApiUrl(url: string): URL | null {
  let baseOrigin: string;
  if (typeof window !== "undefined") {
    const origin = window.location?.origin;
    if (typeof origin !== "string" || origin === "" || origin === "null") {
      return null;
    }
    baseOrigin = origin;
  } else {
    baseOrigin = NON_BROWSER_BASE_ORIGIN;
  }
  try {
    const resolved = new URL(url, baseOrigin);
    if (resolved.origin !== baseOrigin) {
      return null;
    }
    if (!resolved.pathname.startsWith("/api/")) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

export function setCsrfToken(token: string | null): void {
  const trimmed = token?.trim() ?? "";
  activeCsrfToken = trimmed.length > 0 ? trimmed : null;
}

export function getCsrfToken(): string | null {
  return activeCsrfToken;
}

export function subscribeUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function configureApiClient(): void {
  if (configured) {
    return;
  }
  configured = true;

  client.setConfig({
    credentials: "same-origin",
  });

  client.interceptors.request.use((request) => {
    if (
      isMutatingMethod(request.method) &&
      activeCsrfToken &&
      resolveSameOriginApiUrl(request.url)
    ) {
      if (!request.headers.has(CSRF_HEADER_NAME)) {
        request.headers.set(CSRF_HEADER_NAME, activeCsrfToken);
      }
    }
    return request;
  });

  client.interceptors.response.use((response, request) => {
    if (response.status === 401) {
      const resolved = resolveSameOriginApiUrl(request.url);
      if (resolved && resolved.pathname !== "/api/auth/logout") {
        for (const listener of unauthorizedListeners) {
          listener();
        }
      }
    }
    return response;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isOptionalStringOrNull(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isPlausibilityMessage(value: unknown): value is PlausibilityMessage {
  return (
    isRecord(value) &&
    (value.severity === "error" || value.severity === "warning") &&
    typeof value.code === "string" &&
    isOptionalStringOrNull(value.field) &&
    typeof value.message === "string"
  );
}

function isRevisionDiffItem(value: unknown): value is RevisionDiffItem {
  return isRecord(value) && typeof value.path === "string";
}

function isImportRevisionSummary(value: unknown): value is ImportRevisionSummary {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isOptionalStringOrNull(value.entity_id) &&
    typeof value.rev_no === "number" &&
    Number.isFinite(value.rev_no) &&
    typeof value.data_hash === "string" &&
    (value.status === undefined || value.status === "unverified" || value.status === "confirmed") &&
    isOptionalStringOrNull(value.confirmed_at)
  );
}

export function isImportResponse(value: unknown): value is ImportResponse {
  return (
    isRecord(value) &&
    typeof value.import_id === "string" &&
    typeof value.kind === "string" &&
    VALID_IMPORT_KINDS.has(value.kind as ImportKind) &&
    (value.result === "ok" || value.result === "rejected") &&
    typeof value.file_sha256 === "string" &&
    Array.isArray(value.messages) &&
    value.messages.every(isPlausibilityMessage) &&
    (value.revision === undefined ||
      value.revision === null ||
      isImportRevisionSummary(value.revision)) &&
    Array.isArray(value.diff_from_previous) &&
    value.diff_from_previous.every(isRevisionDiffItem)
  );
}

export function isValidationError(value: unknown): value is ValidationError {
  return (
    isRecord(value) &&
    typeof value.message === "string" &&
    Array.isArray(value.messages) &&
    value.messages.every(isPlausibilityMessage)
  );
}

export function isAircraftTypeDeleteConflict(value: unknown): value is AircraftTypeDeleteConflict {
  return (
    isRecord(value) &&
    typeof value.message === "string" &&
    Array.isArray(value.registrations) &&
    value.registrations.every((item) => typeof item === "string")
  );
}

export function extractValidationMessages(error: unknown): PlausibilityMessage[] {
  if (error instanceof ApiRequestError) {
    if (isValidationError(error.payload)) {
      return error.payload.messages;
    }
    if (isImportResponse(error.payload)) {
      return error.payload.messages;
    }
  }
  return [];
}

export function extractErrorMessage(error: unknown, fallback = "Request failed."): string {
  if (error instanceof ApiRequestError) {
    return error.message || fallback;
  }
  if (error instanceof Error) {
    return error.message || fallback;
  }
  return fallback;
}

export function unwrapApiResult<TData>(result: {
  data?: TData;
  error?: unknown;
  response?: Response;
}): TData {
  if (result.error !== undefined || !result.response?.ok) {
    const status = result.response?.status ?? 0;
    let message = result.response?.statusText || "request failed";
    if (
      isRecord(result.error) &&
      typeof result.error.message === "string" &&
      result.error.message.trim().length > 0
    ) {
      message = result.error.message;
    }
    throw new ApiRequestError(message, status, result.error);
  }
  if (result.data === undefined) {
    throw new ApiRequestError("empty response body", result.response.status);
  }
  return result.data;
}

configureApiClient();
