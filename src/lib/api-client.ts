import type {
  AircraftTypeDeleteConflict,
  ErrorCode,
  ImportKind,
  ImportResponse,
  ImportRevisionSummary,
  PlausibilityMessage,
  RevisionDiffItem,
  ValidationError,
} from "@/api";
import { client } from "@/api/client.gen";
import { CSRF_HEADER_NAME, isMutatingMethod } from "@/lib/csrf";
import { describeMessage } from "@/lib/field-labels";
import { CLOCK_SKEW_TOLERANCE_MS } from "@/lib/time";

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const SLOW_REQUEST_NOTICE_MS = 10_000;

let activeCsrfToken: string | null = null;
let activeRequestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS;
let configured = false;
let serverOffsetMs = 0;
// the server's time at its last answer, and both clocks of the device then: the elapsed one is not
// moved by setting the device time
let serverClock: {
  timeMs: number;
  elapsedMs: number;
  deviceMs: number;
  isAskedAgain: boolean;
} | null = null;
// the latest time which expiry checks have seen, and the elapsed clock then
let latestSeen: { timeMs: number; elapsedMs: number } | null = null;
// raised when a session ends, so that nothing of it is written afterwards
let session = 0;
const requestSessions = new WeakMap<Request, number>();
const unauthorizedListeners = new Set<() => void>();
const recheckListeners = new Set<() => void>();

const VALID_IMPORT_KINDS = new Set<ImportKind>([
  "pilot",
  "minima",
  "aircraft_type",
  "registration",
]);

export class ApiRequestError extends Error {
  readonly status: number;
  readonly payload: unknown;
  readonly retryAfterSeconds: number | null;
  // null when the answer names no reason, as one of a gateway
  readonly code: ErrorCode | null;

  constructor(
    message: string,
    status: number,
    payload?: unknown,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.payload = payload;
    this.retryAfterSeconds = retryAfterSeconds;
    this.code =
      isRecord(payload) && typeof payload.code === "string" ? (payload.code as ErrorCode) : null;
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

export function currentSession(): number {
  return session;
}

export function endSession(): void {
  session += 1;
}

export function subscribeUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

// for what only the session check can explain or end, and for a new reading of the server's clock
export function subscribeSessionRecheck(listener: () => void): () => void {
  recheckListeners.add(listener);
  return () => {
    recheckListeners.delete(listener);
  };
}

export function setRequestTimeoutMs(timeoutMs: number): void {
  activeRequestTimeoutMs = timeoutMs;
}

export function getRequestTimeoutMs(): number {
  return activeRequestTimeoutMs;
}

export function resetRequestTimeoutMs(): void {
  activeRequestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS;
}

// a past instant of the device clock on the server's clock
export function toServerTimeMs(deviceMs: number): number {
  return deviceMs + serverOffsetMs;
}

// a reading later than the device clock now is from before the clock was set back, and does not count
function readingUpToNow(deviceMs: number): number {
  return Math.min(deviceMs, Date.now());
}

// the time now on the server's clock, for a reading of the device clock which is now or a little old.
// The time passed since the last answer holds when the device clock was set back; it may stand still
// while the device sleeps, where the device clock counts
export function serverNowMs(deviceMs = Date.now()): number {
  const passed = serverClock
    ? serverClock.timeMs + Math.max(0, performance.now() - serverClock.elapsedMs)
    : Number.NEGATIVE_INFINITY;
  return Math.max(toServerTimeMs(readingUpToNow(deviceMs)), passed);
}

export function serverNow(deviceNow: Date): Date {
  return new Date(serverNowMs(deviceNow.getTime()));
}

// the latest seen time, moved on by the time passed since it was seen
function movedLatestMs(elapsedMs: number): number {
  return latestSeen
    ? latestSeen.timeMs + Math.max(0, elapsedMs - latestSeen.elapsedMs)
    : Number.NEGATIVE_INFINITY;
}

// the latest time which is known, for expiry checks: no wrong clock may keep anything valid for
// longer. Only an answer of the server which proves it too late takes it back, so it also holds and
// goes on when a sleep stopped the elapsed clock and the device clock is set back afterwards
export function latestNowMs(deviceMs: number): number {
  const elapsedMs = performance.now();
  const timeMs = Math.max(
    movedLatestMs(elapsedMs),
    readingUpToNow(deviceMs),
    serverNowMs(deviceMs),
  );
  latestSeen = { timeMs, elapsedMs };
  return timeMs;
}

// measured against the device clock as it is now, so that an old reading of it does not count
export function deviceClockLagMs(): number {
  const now = Date.now();
  return Math.max(serverNowMs(now), movedLatestMs(performance.now())) - now;
}

// a device clock which was corrected, forward or back, leaves the offset of the last answer and the
// latest seen time wrong until the next answer, which is asked for once. A sleep which stopped the
// elapsed clock looks like a correction forward
export function recheckCorrectedClock(): void {
  if (!serverClock || serverClock.isAskedAgain || globalThis.navigator?.onLine === false) {
    return;
  }
  const gainedMs = Date.now() - serverClock.deviceMs - (performance.now() - serverClock.elapsedMs);
  if (Math.abs(gainedMs) > CLOCK_SKEW_TOLERANCE_MS) {
    serverClock.isAskedAgain = true;
    for (const listener of recheckListeners) {
      listener();
    }
  }
}

export function resetServerTime(): void {
  serverOffsetMs = 0;
  serverClock = null;
  latestSeen = null;
}

export function isTimeoutError(error: unknown): boolean {
  if (error instanceof ApiRequestError) {
    return error.payload instanceof Error && error.payload.name === "TimeoutError";
  }
  return error instanceof Error && error.name === "TimeoutError";
}

// a save which never left the device, unlike one which the network dropped on the way
export class NotSentError extends Error {
  constructor() {
    super("The app is offline, so nothing was changed.");
    this.name = "OfflineError";
  }
}

export function isNotSentError(error: unknown): boolean {
  return (error instanceof ApiRequestError ? error.payload : error) instanceof NotSentError;
}

export function isOfflineAbortError(error: unknown): boolean {
  if (error instanceof ApiRequestError) {
    return error.payload instanceof Error && error.payload.name === "OfflineError";
  }
  return error instanceof Error && error.name === "OfflineError";
}

// an answer proves a range for the server's time now: at least its `Date`, which has whole seconds,
// and at most that second and the time since the request was sent later. The known time moves no
// further than into that range, so that an answer which comes late does not put it back.
// Measured as soon as the headers are there, so that a slow body does not shift it
function measureServerTime(response: Response, sinceSentMs: number): Response {
  const dateMs = Date.parse(response.headers.get("Date") ?? "");
  if (Number.isNaN(dateMs)) {
    return response;
  }
  const elapsedMs = performance.now();
  const latestMs = dateMs + 1_000 + sinceSentMs;
  const withinRange = (ms: number) => Math.min(Math.max(ms, dateMs), latestMs);
  const deviceMs = Date.now();
  const timeMs = withinRange(serverClock ? serverNowMs(deviceMs) : dateMs);
  serverOffsetMs = timeMs - deviceMs;
  serverClock = { timeMs, elapsedMs, deviceMs, isAskedAgain: false };
  latestSeen = { timeMs: withinRange(movedLatestMs(elapsedMs)), elapsedMs };
  return response;
}

// the body counts as part of the answer, so the limit and the aborts apply until it has been read
async function readWhole(response: Response): Promise<Response> {
  if (!response.body) {
    return response;
  }
  const { status, statusText, headers } = response;
  const body = await response.arrayBuffer();
  // a browser may give a 204 an empty stream, which the constructor refuses as a body
  return new Response(body.byteLength > 0 ? body : null, { status, statusText, headers });
}

export function configureApiClient(): void {
  if (configured) {
    return;
  }
  configured = true;

  client.setConfig({
    credentials: "same-origin",
  });

  client.interceptors.request.use((request, opts) => {
    if (
      isMutatingMethod(request.method) &&
      activeCsrfToken &&
      resolveSameOriginApiUrl(request.url)
    ) {
      if (!request.headers.has(CSRF_HEADER_NAME)) {
        request.headers.set(CSRF_HEADER_NAME, activeCsrfToken);
      }
    }

    const timeoutMs = activeRequestTimeoutMs;
    const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;

    const controller = new AbortController();
    const callerSignal = request.signal;
    const onCallerAbort = () => {
      controller.abort(callerSignal.reason ?? new DOMException("Aborted", "AbortError"));
    };

    if (callerSignal) {
      if (callerSignal.aborted) {
        onCallerAbort();
      } else {
        callerSignal.addEventListener("abort", onCallerAbort, { once: true });
      }
    }

    const baseFetch = opts.fetch ?? globalThis.fetch;
    opts.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const timeoutError = new Error("Request timed out.");
      timeoutError.name = "TimeoutError";
      const offlineError = new Error("Network connection lost.");
      offlineError.name = "OfflineError";
      let timerId: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      let wentOffline = false;
      let onOffline: (() => void) | undefined;

      const racers: Array<Promise<Response>> = [];

      try {
        if (controller.signal.aborted) {
          throw controller.signal.reason ?? new DOMException("Aborted", "AbortError");
        }
        // a save which was never sent is certain to have changed nothing
        if (isMutatingMethod(request.method) && globalThis.navigator?.onLine === false) {
          throw new NotSentError();
        }

        const sentAtMs = Date.now();
        const sentAt = performance.now();
        // either clock can be the only one to show it: the elapsed one may stand still while the
        // device sleeps, and the device clock can be set back
        const sinceSentMs = () => Math.max(Date.now() - sentAtMs, performance.now() - sentAt);
        const isLate = () => hasTimeout && sinceSentMs() > timeoutMs;
        const giveUp = (): never => {
          timedOut = true;
          // also ends the stream of the body
          controller.abort(timeoutError);
          throw timeoutError;
        };
        // after a sleep an old answer can win the race against the late timer, and its `Date` would
        // set the server's clock back
        const takeHeaders = (response: Response) => {
          if (!isLate()) {
            return measureServerTime(response, sinceSentMs());
          }
          // a read is out of date by now, while a save has its result, however late
          if (isMutatingMethod(request.method)) {
            return response;
          }
          return giveUp();
        };
        const fetchPromise = Promise.resolve()
          .then(() => baseFetch(input, init))
          .then(takeHeaders)
          .then(readWhole)
          .then((response) =>
            isLate() && !isMutatingMethod(request.method) ? giveUp() : response,
          );
        fetchPromise.catch(() => {
          // prevent unhandled rejection if timeout or offline abort wins the race
        });
        racers.push(fetchPromise);

        if (hasTimeout) {
          racers.push(
            new Promise<never>((_, reject) => {
              timerId = setTimeout(() => {
                timedOut = true;
                controller.abort(timeoutError);
                reject(timeoutError);
              }, timeoutMs);
            }),
          );
        }

        if (typeof window !== "undefined") {
          racers.push(
            new Promise<never>((_, reject) => {
              onOffline = () => {
                wentOffline = true;
                controller.abort(offlineError);
                reject(offlineError);
              };
              window.addEventListener("offline", onOffline, { once: true });
            }),
          );
        }

        return await Promise.race(racers);
      } catch (err) {
        if (wentOffline) {
          throw offlineError;
        }
        if (timedOut) {
          throw timeoutError;
        }
        throw err;
      } finally {
        if (timerId !== undefined) {
          clearTimeout(timerId);
        }
        if (onOffline && typeof window !== "undefined") {
          window.removeEventListener("offline", onOffline);
        }
        if (callerSignal) {
          callerSignal.removeEventListener("abort", onCallerAbort);
        }
      }
    };

    const sent = new Request(request, { signal: controller.signal });
    requestSessions.set(sent, session);
    return sent;
  });

  client.interceptors.response.use((response, request) => {
    // a late 401 of an earlier session says nothing about the present one
    if (response.status === 401 && requestSessions.get(request) === session) {
      const resolved = resolveSameOriginApiUrl(request.url);
      if (resolved && resolved.pathname !== "/api/auth/logout") {
        for (const listener of unauthorizedListeners) {
          listener();
        }
      }
    }
    return response;
  });

  // the error one, as it gets the body already read
  client.interceptors.error.use((error, response, request) => {
    if (
      response?.status === 403 &&
      isRecord(error) &&
      (error.code === "account_not_allowed" || error.code === "csrf_rejected") &&
      request &&
      requestSessions.get(request) === session
    ) {
      const resolved = resolveSameOriginApiUrl(request.url);
      // the answer about the session itself is read where it was asked for
      if (resolved && resolved.pathname !== "/api/me" && resolved.pathname !== "/api/auth/logout") {
        for (const listener of recheckListeners) {
          listener();
        }
      }
    }
    return error;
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

function isOptionalImportKind(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && VALID_IMPORT_KINDS.has(value as ImportKind))
  );
}

export function isImportResponse(value: unknown): value is ImportResponse {
  if (
    !isRecord(value) ||
    (value.result !== "ok" && value.result !== "rejected") ||
    typeof value.file_sha256 !== "string" ||
    !Array.isArray(value.messages) ||
    !value.messages.every(isPlausibilityMessage) ||
    (value.revision !== undefined &&
      value.revision !== null &&
      !isImportRevisionSummary(value.revision)) ||
    !Array.isArray(value.diff_from_previous) ||
    !value.diff_from_previous.every(isRevisionDiffItem)
  ) {
    return false;
  }
  if (value.result === "ok") {
    return (
      typeof value.import_id === "string" &&
      typeof value.kind === "string" &&
      VALID_IMPORT_KINDS.has(value.kind as ImportKind)
    );
  }
  return isOptionalStringOrNull(value.import_id) && isOptionalImportKind(value.kind);
}

function isValidationError(value: unknown): value is ValidationError {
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

export function getApiErrorStatus(error: unknown): number | null {
  if (error instanceof ApiRequestError) {
    return error.status;
  }
  return null;
}

export function isApiErrorStatus(error: unknown, status: number): boolean {
  return getApiErrorStatus(error) === status;
}

export function isApiErrorCode(error: unknown, code: ErrorCode): boolean {
  return error instanceof ApiRequestError && error.code === code;
}

// sent, but dropped, timed out, given up by a gateway or answered in an unexpected way: whether the
// server did what was asked is unknown. A 408 or 503 without a code comes from a gateway, or as a 503
// from the backend when a request passes its limit of 10 s. The backend's other ones have a code
export function isUnanswered(error: unknown): boolean {
  if (isNotSentError(error)) {
    return false;
  }
  const status = getApiErrorStatus(error);
  if (status === 408 || status === 503) {
    return error instanceof ApiRequestError && error.code === null;
  }
  return status === null || [0, 502, 504].includes(status) || (status >= 200 && status < 300);
}

// a 404 without a code: what was asked for is gone, not something which it refers to
export function isGone(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404 && error.code === null;
}

export function noLongerExists(subject: string, consequence?: string): string {
  return consequence
    ? `${subject} no longer exists, so ${consequence}.`
    : `${subject} no longer exists.`;
}

export function sessionExpiredFailure(subject: string, done: string, redo: string): string {
  return `${subject} was not ${done}, as your session expired. Sign in again and ${redo} it again.`;
}

// why the server rejected what was entered, as a sentence; null for any other failure
export function rejectionReason(error: unknown): string | null {
  if (!isApiErrorStatus(error, 422)) {
    return null;
  }
  const reason =
    extractValidationMessages(error).map(describeMessage).join(" ") ||
    extractErrorMessage(error, "The server rejected it.");
  return /[.!?]$/.test(reason) ? reason : `${reason}.`;
}

// one wording for every request which would queue a run; null for any other failure
export function describeQueueFull(error: unknown, consequence: string): string | null {
  if (!(error instanceof ApiRequestError) || error.code !== "briefing_queue_full") {
    return null;
  }
  const wait = error.retryAfterSeconds ? `in ${error.retryAfterSeconds} s` : "later";
  return `The briefing queue is full, so ${consequence}. Try again ${wait}.`;
}

// reasons and remedies, whatever was asked for: the caller says what did not happen
const CODE_MESSAGES: Partial<Record<ErrorCode, string>> = {
  account_not_allowed:
    "Your account is no longer allowed to use this app. Contact the administrator.",
  csrf_rejected:
    "The security token of this page was no longer valid, so nothing was changed. Try again once your session is confirmed.",
  request_timeout: "Sending the request took too long. Check your connection and try again.",
  reference_data_missing: "The server has no aerodrome reference data. Contact the administrator.",
  aerodrome_not_found: "The aerodrome is no longer in the reference data.",
  registration_not_found: "The aircraft no longer exists. Choose another one.",
  aircraft_type_not_found: "The aircraft type no longer exists. Choose another one.",
  snapshot_not_found: "This briefing no longer exists.",
};

export function explainErrorCode(error: unknown): string | null {
  return error instanceof ApiRequestError && error.code
    ? (CODE_MESSAGES[error.code] ?? null)
    : null;
}

// a 401 which is read again with a session is a load which runs, not one which failed
export function isReadAgain(error: unknown, isReadingWithSession: boolean): boolean {
  return isReadingWithSession && isApiErrorStatus(error, 401);
}

// why a first load failed, and whether trying again can help; `what` as in "your flights"
export function describeLoadFailure(
  error: unknown,
  what: string,
  isSessionExpired: boolean,
): { text: string; canRetry: boolean } {
  const failure = `Could not load ${what}`;
  if (isSessionExpired || isApiErrorStatus(error, 401)) {
    return { text: `${failure}, as your session expired.`, canRetry: false };
  }
  return {
    text: `${failure}. ${explainErrorCode(error) ?? "Please try again."}`,
    canRetry: !isApiErrorCode(error, "account_not_allowed"),
  };
}

// the backend and gateways send these where they have no sentence
const STATUS_TEXTS = new Set([
  "Bad Request",
  "Unauthorized",
  "Forbidden",
  "Not Found",
  "Method Not Allowed",
  "Request Timeout",
  "Conflict",
  "Request Entity Too Large",
  "Unsupported Media Type",
  "Unprocessable Entity",
  "Too Many Requests",
  "Internal Server Error",
  "Not Implemented",
  "Bad Gateway",
  "Service Unavailable",
  "Gateway Timeout",
]);

export function saveFailureMessage(error: unknown, fallback: string): string {
  if (isUnanswered(error)) {
    return "The server did not answer, so the change may have been made. Reload the page to check before you try again.";
  }
  if (isApiErrorStatus(error, 401)) {
    return "Your session expired, so nothing was changed. Sign in again, then try again.";
  }
  const explained = explainErrorCode(error);
  return explained ? `${fallback} ${explained}` : extractErrorMessage(error, fallback);
}

// only a sentence of the app or of the backend is shown, never a status text or a browser's error
export function extractErrorMessage(error: unknown, fallback = "Request failed."): string {
  const cause = error instanceof ApiRequestError ? error.payload : error;
  if (cause instanceof NotSentError) {
    return cause.message;
  }
  const explained = explainErrorCode(error);
  if (explained) {
    return explained;
  }
  if (!(error instanceof ApiRequestError) || cause instanceof Error || !isRecord(cause)) {
    return fallback;
  }
  const { message } = cause;
  return typeof message === "string" && message.trim() && !STATUS_TEXTS.has(message)
    ? message
    : fallback;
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
    const retryAfter = Number(result.response?.headers.get("Retry-After"));
    throw new ApiRequestError(message, status, result.error, retryAfter > 0 ? retryAfter : null);
  }
  if (result.data === undefined) {
    throw new ApiRequestError("empty response body", result.response.status);
  }
  return result.data;
}

// create and refresh queue a run with 202 only; any other success leaves open what happened
export function unwrapAccepted<TData extends { flight: object }>(result: {
  data?: TData;
  error?: unknown;
  response?: Response;
}): TData {
  const data = unwrapApiResult(result);
  const status = result.response?.status ?? 0;
  if (status !== 202 || !isRecord(data) || !isRecord(data.flight)) {
    throw new ApiRequestError("unexpected answer", status);
  }
  return data;
}

configureApiClient();
