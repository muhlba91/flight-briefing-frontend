import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { type DefaultSeedStatus, getMe, type MeResponse, type Settings } from "@/api";
import { Button } from "@/components/ui/button";
import {
  ApiRequestError,
  configureApiClient,
  currentSession,
  endSession,
  extractErrorMessage,
  isApiErrorCode,
  isApiErrorStatus,
  isUnanswered,
  setCsrfToken,
  subscribeSessionRecheck,
  subscribeUnauthorized,
  unwrapApiResult,
} from "@/lib/api-client";
import {
  pauseSignedOutRuns,
  readFlightsAgain,
  recordUnreadFlights,
  resetBriefingRuns,
  resumeSignedOutRuns,
} from "@/lib/briefing-runs";
import { isOfflineNetworkFailure, resetBriefingTrustStore } from "@/lib/briefing-trust";
import { closeSessionToasts } from "@/lib/error-toast";
import { quickCheckSubmit, routeSubmit } from "@/lib/flight-submit";
import { useReconnectRefetch } from "@/lib/query";
import { FLIGHTS_QUERY_KEY, ME_QUERY_KEY } from "@/lib/query-keys";
import {
  dropSignOut,
  finishSignOut,
  keepSignOut,
  listenToSignOut,
  pendingSignOut,
  revokeServerSession,
  type SignOutResult,
} from "@/lib/sign-out";
import { listenToOtherTabs, tellOtherTabs } from "@/lib/tab-messages";
import { isThemePreference, useOptionalTheme } from "@/lib/theme";
import { hasChosenTheme, resetThemeChoice } from "@/lib/theme-save";
import { useLoadError } from "@/lib/use-load-error";

const LOGIN_URL = "/api/auth/login";
const NEXT_PATH_SENTINEL_ORIGIN = "https://app.invalid";
// how often getting the focus checks the session, unless it has expired or the tab was left
const FOCUS_CHECK_INTERVAL_MS = 30_000;

type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "session-expired" | "error";

interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
}

interface SeedEditionInfo {
  edition: string | null;
  validFrom: string | null;
  validTo: string | null;
  status: DefaultSeedStatus;
}

interface LogoutOutcome {
  serverRevoked: boolean;
  // the sign-out is kept and finished later
  isPending: boolean;
}

// `failed`: the server was not told, and no flag keeps the sign-out; `other`: the server's session
// is of another user, and stays
type SignOutEnd = "revoked" | "pending" | "failed" | "other";

// `outdated`: a session has arrived since the attempt began
type FinishOutcome = SignOutResult | "outdated";

type FinishAttempt = { request: Promise<SignOutResult>; outcome: Promise<FinishOutcome> };

// `checking`: the start finishes a kept sign-out; `pending`: the server could not be told yet
type SignOutState = "checking" | "pending" | "done" | null;

interface AuthContextValue {
  status: AuthStatus;
  errorMessage: string | null;
  // whether the server answered the failed session check
  isAnswered: boolean;
  isAccountRefused: boolean;
  isChecking: boolean;
  isSigningOut: boolean;
  // why the last check of a refused account did not get an answer about it
  recheckFailure: string | null;
  logoutFailed: boolean;
  // cleared by a sign-out in another tab, until a session is there again
  isSignedOutElsewhere: boolean;
  // a kept sign-out which waits for the server (pending), or any other one (done)
  signOutState: "pending" | "done" | null;
  isRetryingSignOut: boolean;
  // signing in found that the sign-out cannot be finished
  isSignInBlocked: boolean;
  retrySignOut: () => void;
  // the name of another user who signed in in place of the previous one, until the notice is dismissed
  switchedTo: string | null;
  dismissSwitch: () => void;
  user: AuthUser | null;
  csrfToken: string | null;
  settings: Settings | null;
  preferredRegistrationId: string | null;
  hasUnverifiedAircraft: boolean;
  seed: SeedEditionInfo;
  me: MeResponse | null;
  login: (nextPath?: string) => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
  enabled?: boolean;
  onRedirect?: (url: string) => void;
  onLogoutComplete?: (outcome: LogoutOutcome) => void;
}

function defaultRedirect(url: string): void {
  window.location.assign(url);
}

function hasUnsafeNextPathChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (!raw?.startsWith("/") || raw.startsWith("//") || hasUnsafeNextPathChars(raw)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw, NEXT_PATH_SENTINEL_ORIGIN);
  } catch {
    return null;
  }
  if (parsed.origin !== NEXT_PATH_SENTINEL_ORIGIN) {
    return null;
  }
  const { pathname } = parsed;
  if (
    !pathname.startsWith("/") ||
    pathname.startsWith("//") ||
    pathname === "/" ||
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/api" ||
    pathname.startsWith("/api/")
  ) {
    return null;
  }
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function buildLoginUrl(currentPath?: string): string {
  const raw =
    currentPath ??
    (typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}${window.location.hash}`
      : "/");
  const safeNext = sanitizeNextPath(raw);
  if (!safeNext) {
    return LOGIN_URL;
  }
  return `${LOGIN_URL}?next=${encodeURIComponent(safeNext)}`;
}

// everything a session keeps outside the query cache
export function resetSessionStores(): void {
  quickCheckSubmit.reset();
  routeSubmit.reset();
  resetBriefingRuns();
  resetBriefingTrustStore();
  closeSessionToasts();
  resetThemeChoice();
}

export function SessionExpiredBanner({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-info-border bg-info-bg px-4 py-3 text-sm text-foreground">
      <div className="flex items-center gap-2.5">
        <AlertCircle className="size-4 shrink-0 text-info-icon" aria-hidden="true" />
        <p className="font-semibold">
          Your session expired. Current screen data stays visible; sign in again to refresh or save
          changes.
        </p>
      </div>
      <Button type="button" onClick={() => onSignIn()} className="min-h-11 shrink-0 px-4">
        Sign in
      </Button>
    </div>
  );
}

export function AuthProvider({
  children,
  enabled = true,
  onRedirect = defaultRedirect,
  onLogoutComplete,
}: AuthProviderProps) {
  configureApiClient();

  const queryClient = useQueryClient();
  useReconnectRefetch(queryClient);
  const theme = useOptionalTheme();

  const [sessionExpired, setSessionExpired] = useState(false);
  const [loggedOut, setLoggedOut] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [isSignedOutElsewhere, setSignedOutElsewhere] = useState(false);
  const [signOutState, setSignOutState] = useState<SignOutState>(() =>
    pendingSignOut() ? "checking" : null,
  );
  const [isRetryingSignOut, setRetryingSignOut] = useState(false);
  const [isSignInBlocked, setSignInBlocked] = useState(false);
  const [switchedTo, setSwitchedTo] = useState<string | null>(null);

  // why the account was refused, and how often the data had been set then: only newer data, as a
  // success brings also for another user, or a sign-out ends that
  const [refusal, setRefusal] = useState<{ message: string; dataCount: number } | null>(null);

  const hadSessionRef = useRef(false);
  const loggingOutRef = useRef(false);
  // the session expired and has not been confirmed again
  const isExpiredRef = useRef(false);
  const syncedServerThemeRef = useRef<string | null>(null);
  const lastAuthenticatedUserIdRef = useRef<string | null>(null);
  const lastFocusCheckRef = useRef(Number.NEGATIVE_INFINITY);
  // a sign-in is a full page load, so a page tells the others once, after its first session
  const hasToldTabsRef = useRef(false);
  const finishingRef = useRef<FinishAttempt | null>(null);
  // set while this tab ends its session for a sign-out which it did not make itself
  const followedRef = useRef<Promise<unknown> | null>(null);

  // clears everything of the session from this tab, also after a sign-out in another one
  const signOutHere = useCallback(
    async (revoke: () => Promise<SignOutEnd>): Promise<SignOutEnd> => {
      loggingOutRef.current = true;
      setLoggingOut(true);
      resetSessionStores();
      // neither the revocation nor the cache rejects, so the tab cannot stay in signing out
      const end = await revoke();
      setCsrfToken(null);
      resetSessionStores();
      await queryClient.cancelQueries();
      queryClient.clear();
      hadSessionRef.current = false;
      isExpiredRef.current = false;
      lastAuthenticatedUserIdRef.current = null;
      syncedServerThemeRef.current = null;
      setRefusal(null);
      setSwitchedTo(null);
      setLogoutFailed(end === "failed");
      if (end === "pending") {
        setSignOutState("pending");
      }
      setSessionExpired(false);
      // the session of another user is read again
      setLoggedOut(end !== "other");
      loggingOutRef.current = false;
      setLoggingOut(false);
      return end;
    },
    [queryClient],
  );

  const endFollowedSession = useCallback(() => {
    followedRef.current = signOutHere(async () => "revoked").finally(() => {
      followedRef.current = null;
    });
  }, [signOutHere]);

  // a kept sign-out which this tab did not make itself
  const followSignOut = useCallback(
    (hasSession: boolean, state: "done" | "pending") => {
      setSignOutState((known) => (known === "pending" || known === "checking" ? known : state));
      setSignInBlocked(false);
      setLoggedOut(true);
      if (!hasSession) {
        return;
      }
      // also when this is heard before the message of that tab
      setSignedOutElsewhere(true);
      if (!loggingOutRef.current) {
        endFollowedSession();
      }
    },
    [endFollowedSession],
  );

  // after a session has arrived, an earlier attempt says nothing
  const outdateSignOutAttempt = useCallback(() => {
    finishingRef.current = null;
    setRetryingSignOut(false);
  }, []);

  // one attempt at a time, which everyone who asks meanwhile shares
  const finishPending = useCallback((): Promise<FinishOutcome> => {
    if (finishingRef.current !== null) {
      return finishingRef.current.outcome;
    }
    setRetryingSignOut(true);
    const request = finishSignOut();
    const outcome = request.then((result): FinishOutcome => {
      if (finishingRef.current?.request !== request) {
        return "outdated";
      }
      finishingRef.current = null;
      setRetryingSignOut(false);
      setSignOutState(result === "other" ? null : result === "done" ? "done" : "pending");
      setLoggedOut(result !== "other");
      if (result === "failed") {
        tellOtherTabs("sign_out_failed");
      }
      return result;
    });
    finishingRef.current = { request, outcome };
    return outcome;
  }, []);

  const meQuery = useQuery<MeResponse>({
    queryKey: ME_QUERY_KEY,
    enabled:
      enabled &&
      !loggedOut &&
      !loggingOut &&
      signOutState !== "checking" &&
      signOutState !== "pending",
    networkMode: "always",
    queryFn: async ({ signal }) => {
      let data: MeResponse;
      try {
        data = unwrapApiResult(await getMe({ signal }));
      } catch (error) {
        if (!signal.aborted && isApiErrorCode(error, "account_not_allowed")) {
          setRefusal({
            message: extractErrorMessage(error),
            dataCount: queryClient.getQueryState(ME_QUERY_KEY)?.dataUpdateCount ?? 0,
          });
        }
        throw error;
      }
      if (signal.aborted || loggingOutRef.current) {
        return data;
      }
      const signedOut = pendingSignOut();
      if (signedOut === data.user_id) {
        followSignOut(true, "pending");
        // the server has just answered, so it is told as soon as this tab is cleared
        void followedRef.current?.then(finishPending);
        return data;
      }
      if (signedOut) {
        // of a user who has no session here anymore
        dropSignOut(signedOut);
      }
      if (
        lastAuthenticatedUserIdRef.current !== null &&
        lastAuthenticatedUserIdRef.current !== data.user_id
      ) {
        // nothing of the previous user may stay, and nothing is sent with the new one's token before
        // that: an aborted check leaves it to a later one
        setCsrfToken(null);
        const isTheirs = (query: { queryKey: readonly unknown[] }) =>
          query.queryKey[0] !== ME_QUERY_KEY[0];
        await queryClient.cancelQueries({ predicate: isTheirs });
        // a later check does it again
        if (signal.aborted || loggingOutRef.current) {
          return data;
        }
        resetSessionStores();
        queryClient.removeQueries({ predicate: isTheirs });
        setSwitchedTo(data.settings.display_name || data.email);
      } else if (isExpiredRef.current) {
        // only a read may end the failures which the expired session left
        void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, refetchType: "all" });
        void queryClient.invalidateQueries({
          predicate: (query) =>
            query.state.status === "error" &&
            query.queryKey[0] !== ME_QUERY_KEY[0] &&
            query.queryKey[0] !== FLIGHTS_QUERY_KEY[0],
        });
      }
      isExpiredRef.current = false;
      lastAuthenticatedUserIdRef.current = data.user_id;
      setCsrfToken(data.csrf_token);
      hadSessionRef.current = true;
      setSessionExpired(false);
      setLogoutFailed(false);
      setSignedOutElsewhere(false);
      setSignOutState(null);
      setSignInBlocked(false);
      outdateSignOutAttempt();
      resumeSignedOutRuns();
      if (!hasToldTabsRef.current) {
        hasToldTabsRef.current = true;
        tellOtherTabs("session_changed");
      }
      return data;
    },
    retry: (failureCount, error) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return false;
      }
      if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403)) {
        return false;
      }
      return failureCount < 1;
    },
  });

  // kept while it is tried again, so that the page which offers that stays
  const meError = useLoadError(meQuery);

  // the theme of another user counts also when it is the one of the previous account
  useEffect(() => {
    const serverTheme = meQuery.data?.settings.theme;
    const synced = `${meQuery.data?.user_id} ${serverTheme}`;
    if (
      theme &&
      !hasChosenTheme() &&
      isThemePreference(serverTheme) &&
      syncedServerThemeRef.current !== synced
    ) {
      syncedServerThemeRef.current = synced;
      theme.setPreference(serverTheme);
    }
  }, [meQuery.data?.user_id, meQuery.data?.settings.theme, theme]);

  // a refused request makes the session check say why, once for all refused at a time
  useEffect(() => {
    return subscribeSessionRecheck(() => {
      if (!loggingOutRef.current && hadSessionRef.current) {
        void queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }, { cancelRefetch: false });
      }
    });
  }, [queryClient]);

  useEffect(() => {
    return subscribeUnauthorized(() => {
      if (loggingOutRef.current) {
        return;
      }
      if (hadSessionRef.current) {
        isExpiredRef.current = true;
        setSessionExpired(true);
        pauseSignedOutRuns();
      } else {
        setCsrfToken(null);
      }
    });
  }, []);

  // what another tab did is also noticed by asking, without a message from it. A return to the tab
  // also reads the flights again, once, as they may have changed elsewhere
  useEffect(() => {
    // a return fires several events, of which only the first counts as one
    let isAway = document.visibilityState !== "visible";
    const leave = () => {
      isAway = true;
    };
    const check = async () => {
      if (document.visibilityState !== "visible") {
        leave();
        return;
      }
      // a return while offline still counts once the check runs
      if (!hadSessionRef.current || !navigator.onLine) {
        return;
      }
      const isReturn = isAway;
      isAway = false;
      // the device clock, as the elapsed time may stand still while it sleeps
      const now = Date.now();
      const wasExpired = isExpiredRef.current;
      if (
        !isReturn &&
        !wasExpired &&
        Math.abs(now - lastFocusCheckRef.current) < FOCUS_CHECK_INTERVAL_MS
      ) {
        return;
      }
      lastFocusCheckRef.current = now;
      const started = currentSession();
      const meState = () => queryClient.getQueryState(ME_QUERY_KEY);
      const checks = meState()?.dataUpdateCount ?? 0;
      const failures = meState()?.errorUpdateCount ?? 0;
      // a pending check may be from before the return
      await queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }, { cancelRefetch: isReturn });
      // after an expired session the check itself reads them
      if (!isReturn || wasExpired || isExpiredRef.current || started !== currentSession()) {
        return;
      }
      const me = meState();
      // only once the server has confirmed the same user
      if ((me?.dataUpdateCount ?? 0) > checks) {
        readFlightsAgain(queryClient);
      } else if (
        (me?.errorUpdateCount ?? 0) > failures &&
        !isApiErrorStatus(me?.error, 401) &&
        !isApiErrorCode(me?.error, "account_not_allowed") &&
        !isOfflineNetworkFailure(me?.error)
      ) {
        recordUnreadFlights(queryClient);
      }
    };
    window.addEventListener("blur", leave);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [queryClient]);

  const login = useCallback(
    (nextPath?: string) => {
      const url = buildLoginUrl(typeof nextPath === "string" ? nextPath : undefined);
      if (!pendingSignOut()) {
        onRedirect(url);
        return;
      }
      setSignInBlocked(false);
      void finishPending().then((result) => {
        if (result === "failed") {
          setSignInBlocked(true);
        } else if (result !== "outdated") {
          onRedirect(url);
        }
      });
    },
    [finishPending, onRedirect],
  );

  const logout = useCallback(async () => {
    if (loggingOutRef.current) {
      return;
    }
    // before the request, so that a reload in between finishes it
    const userId = lastAuthenticatedUserIdRef.current;
    const isKept = userId !== null && keepSignOut(userId);
    tellOtherTabs("signed_out");
    const end = await signOutHere(async () => {
      const revoked = await revokeServerSession();
      if (!isKept) {
        return revoked ? "revoked" : "failed";
      }
      if (revoked) {
        dropSignOut(userId);
        return "revoked";
      }
      // asks whose session it is, and tries once more
      const result = await finishSignOut();
      return result === "failed" ? "pending" : result === "done" ? "revoked" : "other";
    });
    if (end === "other") {
      // so that the check says who is signed in now
      lastAuthenticatedUserIdRef.current = userId;
      tellOtherTabs("session_changed");
      return;
    }
    if (end === "pending") {
      tellOtherTabs("sign_out_failed");
    }
    onLogoutComplete?.({ serverRevoked: end === "revoked", isPending: end === "pending" });
  }, [onLogoutComplete, signOutHere]);

  const retrySignOut = useCallback(() => {
    setSignInBlocked(false);
    void finishPending();
  }, [finishPending]);

  useEffect(() => {
    if (enabled && signOutState === "checking") {
      void finishPending();
    }
    if (signOutState !== "pending") {
      return;
    }
    window.addEventListener("online", retrySignOut);
    return () => window.removeEventListener("online", retrySignOut);
  }, [enabled, finishPending, retrySignOut, signOutState]);

  // the check which is pending may still bring a session from before the sign-out
  const hasSessionToEnd = useCallback(
    () =>
      hadSessionRef.current ||
      refusal !== null ||
      queryClient.getQueryState(ME_QUERY_KEY)?.fetchStatus === "fetching",
    [queryClient, refusal],
  );

  useEffect(() => {
    return listenToSignOut(() => {
      if (pendingSignOut()) {
        followSignOut(hasSessionToEnd(), "done");
      } else {
        setSignOutState((state) => (state === "pending" ? "done" : state));
      }
    });
  }, [followSignOut, hasSessionToEnd]);

  useEffect(() => {
    return listenToOtherTabs(function receive(message) {
      if (loggingOutRef.current) {
        const followed = followedRef.current;
        // this tab's own logout says for itself how it went
        if (!followed || message === "signed_out") {
          return;
        }
        if (message === "session_changed") {
          void followed.then(() => receive(message));
          return;
        }
      }
      if (message === "sign_out_failed") {
        if (pendingSignOut()) {
          followSignOut(hasSessionToEnd(), "pending");
        }
        return;
      }
      if (message === "signed_out") {
        // without a session, expired and refused ones included, there is nothing to end
        if (!hasSessionToEnd()) {
          return;
        }
        setSignedOutElsewhere(true);
        endFollowedSession();
        return;
      }
      if (pendingSignOut() && !hadSessionRef.current) {
        void finishPending();
        return;
      }
      outdateSignOutAttempt();
      setSignOutState(null);
      setLoggedOut(false);
      void queryClient.refetchQueries({ queryKey: ME_QUERY_KEY });
    });
  }, [
    endFollowedSession,
    finishPending,
    followSignOut,
    hasSessionToEnd,
    outdateSignOutAttempt,
    queryClient,
  ]);

  const refresh = useCallback(async () => {
    setLoggedOut(false);
    setLogoutFailed(false);
    await queryClient.refetchQueries({ queryKey: ME_QUERY_KEY });
  }, [queryClient]);

  const dismissSwitch = useCallback(() => setSwitchedTo(null), []);

  const activeMe = loggedOut ? null : (meQuery.data ?? null);
  const isPausedWithoutSession =
    enabled && !loggedOut && !loggingOut && !activeMe && meQuery.fetchStatus === "paused";
  const isAuthError =
    enabled &&
    !loggedOut &&
    !loggingOut &&
    (isPausedWithoutSession || (meError !== null && !isApiErrorStatus(meError, 401)));

  // a refused account ends the session, also when data is cached
  const isRefused =
    enabled &&
    !loggedOut &&
    !loggingOut &&
    refusal?.dataCount === (queryClient.getQueryState(ME_QUERY_KEY)?.dataUpdateCount ?? 0);

  const isFinishingAtStart = signOutState === "checking";

  let status: AuthStatus;
  if (loggingOut || isFinishingAtStart) {
    status = "loading";
  } else if (isRefused) {
    status = "error";
  } else if (sessionExpired && activeMe) {
    status = "session-expired";
  } else if (activeMe) {
    status = "authenticated";
  } else if (isAuthError) {
    status = "error";
  } else if (enabled && !loggedOut && meQuery.isPending) {
    status = "loading";
  } else {
    status = "unauthenticated";
  }

  useEffect(() => {
    if (status === "unauthenticated") {
      lastAuthenticatedUserIdRef.current = null;
      resetSessionStores();
    }
  }, [status]);

  // they name flights and aircraft, which the refused page does not show
  useEffect(() => {
    if (isRefused) {
      closeSessionToasts();
      // nor does a creation which still waits say there how it went
      quickCheckSubmit.reset();
      routeSubmit.reset();
      // and no other answer to a request sent so far says anything
      endSession();
      pauseSignedOutRuns();
    }
  }, [isRefused]);

  // a gateway which got no answer from the server did not answer for it
  const isAnswered =
    isRefused || (isAuthError && !isPausedWithoutSession && !isUnanswered(meError));
  let recheckFailure: string | null = null;
  if (isRefused && meError !== null && !isApiErrorCode(meError, "account_not_allowed")) {
    if (isApiErrorStatus(meError, 401)) {
      recheckFailure = "Your session has ended. Sign in again.";
    } else {
      recheckFailure = isUnanswered(meError)
        ? "Could not reach the briefing server."
        : extractErrorMessage(meError, "The briefing server could not verify your session.");
    }
  }
  let errorMessage: string | null = null;
  if (isRefused) {
    errorMessage = refusal.message;
  } else if (isPausedWithoutSession && isAuthError) {
    errorMessage = "Device is offline. Could not reach the briefing server.";
  } else if (isAuthError) {
    errorMessage = isAnswered
      ? extractErrorMessage(meError, "The briefing server could not verify your session.")
      : "Could not reach the briefing server.";
  }

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      errorMessage,
      isAnswered,
      isAccountRefused: isRefused,
      isChecking: meQuery.isFetching,
      isSigningOut: loggingOut || isFinishingAtStart,
      recheckFailure,
      logoutFailed,
      isSignedOutElsewhere,
      signOutState: signOutState === "checking" ? null : signOutState,
      isRetryingSignOut,
      isSignInBlocked,
      retrySignOut,
      switchedTo,
      dismissSwitch,
      user: activeMe
        ? {
            id: activeMe.user_id,
            email: activeMe.email,
            displayName: activeMe.settings.display_name ?? null,
          }
        : null,
      csrfToken: activeMe?.csrf_token ?? null,
      settings: activeMe?.settings ?? null,
      preferredRegistrationId:
        activeMe?.preferred_registration_id ?? activeMe?.settings.preferred_registration_id ?? null,
      hasUnverifiedAircraft: activeMe?.has_unverified_aircraft ?? false,
      seed: {
        edition: activeMe?.default_seed_edition ?? null,
        validFrom: activeMe?.default_seed_valid_from ?? null,
        validTo: activeMe?.default_seed_valid_to ?? null,
        status: activeMe?.default_seed_status ?? "missing",
      },
      me: activeMe,
      login,
      logout,
      refresh,
    }),
    [
      activeMe,
      errorMessage,
      isAnswered,
      isRefused,
      login,
      logout,
      logoutFailed,
      loggingOut,
      isFinishingAtStart,
      isSignedOutElsewhere,
      signOutState,
      isRetryingSignOut,
      isSignInBlocked,
      retrySignOut,
      switchedTo,
      dismissSwitch,
      meQuery.isFetching,
      recheckFailure,
      refresh,
      status,
    ],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

// also for parts which render outside the app, where there is no session to expire
export function useIsSessionExpired(): boolean {
  return useContext(AuthContext)?.status === "session-expired";
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
