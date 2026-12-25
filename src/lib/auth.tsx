import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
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

import { authLogout, type DefaultSeedStatus, getMe, type MeResponse, type Settings } from "@/api";
import { Button } from "@/components/ui/button";
import {
  ApiRequestError,
  configureApiClient,
  extractErrorMessage,
  isApiErrorCode,
  isApiErrorStatus,
  isUnanswered,
  setCsrfToken,
  subscribeAccountRefused,
  subscribeUnauthorized,
  unwrapApiResult,
} from "@/lib/api-client";
import { pauseSignedOutRuns, resetBriefingRuns, resumeSignedOutRuns } from "@/lib/briefing-runs";
import { resetBriefingTrustStore } from "@/lib/briefing-trust";
import { closeErrorToasts } from "@/lib/error-toast";
import { quickCheckSubmit, routeSubmit } from "@/lib/flight-submit";
import { useReconnectRefetch } from "@/lib/query";
import { FLIGHTS_QUERY_KEY, ME_QUERY_KEY } from "@/lib/query-keys";
import { isThemePreference, useOptionalTheme } from "@/lib/theme";

export const LOGIN_URL = "/api/auth/login";
const NEXT_PATH_SENTINEL_ORIGIN = "https://app.invalid";

export type AuthStatus =
  "loading" | "authenticated" | "unauthenticated" | "session-expired" | "error";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
}

export interface SeedEditionInfo {
  edition: string | null;
  validFrom: string | null;
  validTo: string | null;
  status: DefaultSeedStatus;
}

export interface LogoutOutcome {
  serverRevoked: boolean;
}

export interface AuthContextValue {
  status: AuthStatus;
  errorMessage: string | null;
  // whether the server answered the failed session check
  isAnswered: boolean;
  isAccountRefused: boolean;
  isChecking: boolean;
  // why the last check of a refused account did not get an answer about it
  recheckFailure: string | null;
  logoutFailed: boolean;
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

export interface AuthProviderProps {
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

async function revokeServerSession(): Promise<boolean> {
  try {
    const result = await authLogout();
    return Boolean(result.response?.ok || result.response?.status === 401);
  } catch {
    return false;
  }
}

async function clearLocalCache(): Promise<void> {
  try {
    const { db } = await import("@/lib/db");
    await db.plans.clear();
    const extraTables = db.tables.filter((table) => table.name !== "plans");
    await Promise.all(extraTables.map((table) => table.clear()));
  } catch {
    // indexedDB may be unavailable in private browsing or test environments
  }
}

// everything a session keeps outside the query cache
export function resetSessionStores(): void {
  quickCheckSubmit.reset();
  routeSubmit.reset();
  resetBriefingRuns();
  resetBriefingTrustStore();
  closeErrorToasts();
}

async function runLogoutCleanup(queryClient: QueryClient): Promise<boolean> {
  const serverRevoked = await revokeServerSession();
  setCsrfToken(null);
  resetSessionStores();
  await queryClient.cancelQueries();
  queryClient.clear();
  await clearLocalCache();
  return serverRevoked;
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

  // why the account was refused, and how often the data had been set then: only newer data, as a
  // success brings also for another user, or a sign-out ends that
  const [refusal, setRefusal] = useState<{ message: string; dataCount: number } | null>(null);

  const hadSessionRef = useRef(false);
  const loggingOutRef = useRef(false);
  // the session expired and has not been confirmed again
  const isExpiredRef = useRef(false);
  const syncedServerThemeRef = useRef<string | null>(null);
  const lastAuthenticatedUserIdRef = useRef<string | null>(null);

  const meQuery = useQuery<MeResponse>({
    queryKey: ME_QUERY_KEY,
    enabled: enabled && !loggedOut && !loggingOut,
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
      if (
        lastAuthenticatedUserIdRef.current !== null &&
        lastAuthenticatedUserIdRef.current !== data.user_id
      ) {
        resetSessionStores();
        void queryClient.resetQueries({
          predicate: (query) => query.queryKey[0] !== ME_QUERY_KEY[0],
        });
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
      resumeSignedOutRuns();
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

  useEffect(() => {
    const serverTheme = meQuery.data?.settings.theme;
    if (theme && isThemePreference(serverTheme) && syncedServerThemeRef.current !== serverTheme) {
      syncedServerThemeRef.current = serverTheme;
      theme.setPreference(serverTheme);
    }
  }, [meQuery.data?.settings.theme, theme]);

  // a refused request makes the session check say why, once for all refused at a time
  useEffect(() => {
    return subscribeAccountRefused(() => {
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

  // signing in again in another tab is only noticed by asking
  useEffect(() => {
    if (!sessionExpired) {
      return;
    }
    const check = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        void queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }, { cancelRefetch: false });
      }
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [queryClient, sessionExpired]);

  const login = useCallback(
    (nextPath?: string) => {
      onRedirect(buildLoginUrl(typeof nextPath === "string" ? nextPath : undefined));
    },
    [onRedirect],
  );

  const logout = useCallback(async () => {
    if (loggingOutRef.current) {
      return;
    }
    loggingOutRef.current = true;
    setLoggingOut(true);
    resetSessionStores();
    const cleanupPromise = runLogoutCleanup(queryClient);
    let serverRevoked = false;
    try {
      serverRevoked = await cleanupPromise;
      hadSessionRef.current = false;
      isExpiredRef.current = false;
      lastAuthenticatedUserIdRef.current = null;
      syncedServerThemeRef.current = null;
      setRefusal(null);
      setLogoutFailed(!serverRevoked);
      setSessionExpired(false);
      setLoggedOut(true);
    } finally {
      loggingOutRef.current = false;
      setLoggingOut(false);
    }
    if (onLogoutComplete) {
      onLogoutComplete({ serverRevoked });
    }
  }, [onLogoutComplete, queryClient]);

  const refresh = useCallback(async () => {
    setLoggedOut(false);
    setLogoutFailed(false);
    await queryClient.refetchQueries({ queryKey: ME_QUERY_KEY });
  }, [queryClient]);

  const activeMe = loggedOut ? null : (meQuery.data ?? null);
  const isPausedWithoutSession =
    enabled && !loggedOut && !loggingOut && !activeMe && meQuery.fetchStatus === "paused";
  const isAuthError =
    enabled &&
    !loggedOut &&
    !loggingOut &&
    (isPausedWithoutSession ||
      (meQuery.isError &&
        !(meQuery.error instanceof ApiRequestError && meQuery.error.status === 401)));

  // a refused account ends the session, also when data is cached
  const isRefused =
    enabled &&
    !loggedOut &&
    !loggingOut &&
    refusal?.dataCount === (queryClient.getQueryState(ME_QUERY_KEY)?.dataUpdateCount ?? 0);

  let status: AuthStatus;
  if (loggingOut) {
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
      closeErrorToasts();
      // nor does a creation which still waits say there how it went
      quickCheckSubmit.reset();
      routeSubmit.reset();
    }
  }, [isRefused]);

  // a gateway which got no answer from the server did not answer for it
  const isAnswered =
    isRefused || (isAuthError && !isPausedWithoutSession && !isUnanswered(meQuery.error));
  let recheckFailure: string | null = null;
  if (isRefused && meQuery.isError && !isApiErrorCode(meQuery.error, "account_not_allowed")) {
    if (isApiErrorStatus(meQuery.error, 401)) {
      recheckFailure = "Your session has ended. Sign in again.";
    } else {
      recheckFailure = isUnanswered(meQuery.error)
        ? "Could not reach the briefing server."
        : extractErrorMessage(meQuery.error, "The briefing server could not verify your session.");
    }
  }
  let errorMessage: string | null = null;
  if (isRefused) {
    errorMessage = refusal.message;
  } else if (isPausedWithoutSession && isAuthError) {
    errorMessage = "Device is offline. Could not reach the briefing server.";
  } else if (isAuthError) {
    errorMessage = isAnswered
      ? extractErrorMessage(meQuery.error, "The briefing server could not verify your session.")
      : "Could not reach the briefing server.";
  }

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      errorMessage,
      isAnswered,
      isAccountRefused: isRefused,
      isChecking: meQuery.isFetching,
      recheckFailure,
      logoutFailed,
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
      meQuery.isFetching,
      recheckFailure,
      refresh,
      status,
    ],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
