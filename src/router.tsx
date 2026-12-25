import { useQueryClient } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  lazyRouteComponent,
  Outlet,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { AlertCircle, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { type MeResponse, type NotCheckedItem, patchSettings } from "@/api";
import { DEFAULT_LATER_NOT_CHECKED, NotCheckedCard } from "@/components/aviation/not-checked-card";
import { ErrorPage } from "@/components/error-page";
import { FlightSubmitBanner } from "@/components/flight-submit-banner";
import { ADVISORY_NOTICE, AppShell } from "@/components/layout/app-shell";
import { OfficialBriefingLink } from "@/components/official-briefing-link";
import { Button } from "@/components/ui/button";
import {
  explainErrorCode,
  isApiErrorStatus,
  isUnanswered,
  unwrapApiResult,
} from "@/lib/api-client";
import { SessionExpiredBanner, sanitizeNextPath, useAuth } from "@/lib/auth";
import { inSession, SessionEndedError } from "@/lib/briefing-runs";
import { closeErrorToast, showErrorToast } from "@/lib/error-toast";
import { loadFlightPage } from "@/lib/flight-page";
import { useIsOffline } from "@/lib/online";
import { ME_QUERY_KEY, SETTINGS_QUERY_KEY } from "@/lib/query-keys";
import type { ThemePreference } from "@/lib/theme";
import { HomePage } from "@/routes/home";
import { LoginPage } from "@/routes/login";

const THEME_TOAST_ID = "theme";

export function NotFoundPage() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
      <main className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-card">
        <h1 className="text-xl font-bold tracking-tight">Page not found</h1>
        <p className="text-sm text-muted-foreground">
          The requested page does not exist or has moved.
        </p>
        <Link
          to="/"
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Back to Flights
        </Link>
        <p className="border-t border-dashed border-border-strong pt-4 text-xs leading-relaxed text-muted-foreground">
          {ADVISORY_NOTICE}
        </p>
      </main>
    </div>
  );
}

function AuthenticatedLayout() {
  const auth = useAuth();
  const [hasRechecked, setHasRechecked] = useState(false);
  // a later refusal has not been checked again yet
  if (hasRechecked && !auth.isAccountRefused) {
    setHasRechecked(false);
  }
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  const hash = useRouterState({ select: (state) => state.location.hash });
  const safeNext = sanitizeNextPath(`${pathname}${searchStr}${hash}`);
  const isOffline = useIsOffline();

  useEffect(() => {
    if (auth.status === "unauthenticated" && pathname !== "/login") {
      const search: { error?: string; next?: string } = {};
      if (auth.logoutFailed) {
        search.error = "logout_failed";
      } else if (safeNext) {
        search.next = safeNext;
      }
      void navigate({
        to: "/login",
        search,
        replace: true,
      });
    }
  }, [auth.logoutFailed, auth.status, navigate, pathname, safeNext]);

  const handleThemeChange = useCallback(
    (next: ThemePreference) => {
      if (auth.status !== "authenticated") {
        return;
      }
      closeErrorToast(THEME_TOAST_ID);
      void inSession(patchSettings({ body: { theme: next } }))
        .then((result) => unwrapApiResult(result))
        .then((updated) => {
          queryClient.setQueryData(SETTINGS_QUERY_KEY, updated);
          queryClient.setQueryData<MeResponse | undefined>(ME_QUERY_KEY, (prev) =>
            prev ? { ...prev, settings: updated } : prev,
          );
        })
        .catch((error) => {
          // the banner of the expired session covers a 401
          if (!(error instanceof SessionEndedError) && !isApiErrorStatus(error, 401)) {
            const reason = explainErrorCode(error);
            showErrorToast(
              THEME_TOAST_ID,
              isUnanswered(error)
                ? "The server did not answer, so the theme may not be saved to your account. Reload the page to check."
                : `The theme was not saved to your account, so a reload brings back the previous one.${
                    reason ? ` ${reason}` : ""
                  }`,
            );
          }
        });
    },
    [auth.status, queryClient],
  );

  if (auth.status === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background p-6 text-foreground">
        <p role="status" className="text-sm text-muted-foreground">
          Checking session...
        </p>
      </div>
    );
  }

  if (auth.status === "error") {
    const detail =
      isOffline && !auth.isAccountRefused
        ? "Device is offline. Could not reach the briefing server to verify your session."
        : auth.errorMessage;
    let recheck = "";
    if (auth.isAccountRefused && auth.isChecking) {
      recheck = "Checking again...";
    } else if (auth.isAccountRefused && hasRechecked) {
      recheck = `Checked again. ${auth.recheckFailure ?? "The account is still not allowed."}`;
    }
    const unavailableNotChecked: NotCheckedItem[] = [
      {
        scope: "Briefing",
        item: "Live weather, aerodrome data, and all automated briefing checks",
        reason: "missing",
        detail: isOffline
          ? "Could not be verified while offline."
          : auth.isAnswered
            ? "Could not be verified, as the briefing server did not confirm your session."
            : "Could not be verified while the briefing server is unreachable.",
      },
      ...DEFAULT_LATER_NOT_CHECKED,
    ];

    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
        <main className="flex w-full max-w-xl flex-col gap-4">
          <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-card">
            <div className="flex items-center gap-2 text-destructive">
              {isOffline ? (
                <WifiOff className="size-5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="size-5 shrink-0" aria-hidden="true" />
              )}
              <h1 className="text-lg font-bold tracking-tight">Unable to verify session</h1>
            </div>
            <p role="alert" className="text-sm text-muted-foreground">
              {detail}
            </p>
            {/* there from the start, so that what is put in is announced */}
            <p role="status" className="text-sm text-muted-foreground empty:sr-only">
              {recheck}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={() => {
                  setHasRechecked(true);
                  void auth.refresh();
                }}
                className="min-h-11 px-4 font-semibold"
              >
                Retry
              </Button>
              {auth.isAccountRefused ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => auth.login()}
                  className="min-h-11 px-4 font-semibold"
                >
                  Sign in again
                </Button>
              ) : null}
              <OfficialBriefingLink />
            </div>
          </section>

          <NotCheckedCard items={unavailableNotChecked} />

          <footer className="border-t border-dashed border-border-strong pt-3 text-xs leading-relaxed text-muted-foreground">
            {ADVISORY_NOTICE}
          </footer>
        </main>
      </div>
    );
  }

  if (auth.status === "unauthenticated") {
    return (
      <LoginPage
        errorCode={auth.logoutFailed ? "logout_failed" : undefined}
        nextPath={auth.logoutFailed ? undefined : (safeNext ?? undefined)}
      />
    );
  }

  return (
    <AppShell
      activePath={pathname}
      user={auth.user}
      onLogout={() => void auth.logout()}
      onThemeChange={handleThemeChange}
      sessionExpiredBanner={
        auth.status === "session-expired" ? (
          <SessionExpiredBanner onSignIn={() => auth.login()} />
        ) : undefined
      }
      submitBanner={<FlightSubmitBanner activePath={pathname} />}
      offlineIndicator={
        isOffline ? (
          <span className="rounded-full border border-border-strong bg-surface-subtle px-2 py-0.5 text-xs font-semibold text-foreground">
            Offline
          </span>
        ) : undefined
      }
      renderNavLink={(item, props) => (
        <Link
          to={item.href}
          className={props.className}
          aria-current={props["aria-current"]}
          aria-label={props["aria-label"]}
          title={props.title}
        >
          {props.children}
        </Link>
      )}
    >
      {/* another user starts with fresh pages: no draft or open dialog of the previous one */}
      <Outlet key={auth.user?.id} />
    </AppShell>
  );
}

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: (search: Record<string, unknown>): { error?: string; next?: string } => ({
    error: typeof search.error === "string" ? search.error : undefined,
    next:
      typeof search.next === "string" ? (sanitizeNextPath(search.next) ?? undefined) : undefined,
  }),
  component: function LoginRouteComponent() {
    const { error, next } = loginRoute.useSearch();
    return <LoginPage errorCode={error} nextPath={next} />;
  },
});

const authenticatedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "_authenticated",
  component: AuthenticatedLayout,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  authenticatedRoute.addChildren([
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/",
      component: HomePage,
    }),
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/quick-check",
      component: lazyRouteComponent(() => import("@/routes/quick-check"), "QuickCheckPage"),
    }),
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/new-route",
      component: lazyRouteComponent(() => import("@/routes/new-route"), "NewRoutePage"),
    }),
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/activity",
      component: lazyRouteComponent(() => import("@/routes/activity"), "ActivityPage"),
    }),
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/flights/$flightId",
      component: lazyRouteComponent(loadFlightPage, "FlightBriefingPage"),
    }),
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/profiles",
      component: lazyRouteComponent(() => import("@/routes/profiles"), "ProfilesPage"),
    }),
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/settings",
      component: lazyRouteComponent(() => import("@/routes/settings"), "SettingsPage"),
    }),
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/map",
      component: lazyRouteComponent(() => import("@/routes/map"), "MapPage"),
    }),
    createRoute({
      getParentRoute: () => authenticatedRoute,
      path: "/form",
      component: lazyRouteComponent(() => import("@/routes/form"), "FormPage"),
    }),
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultNotFoundComponent: NotFoundPage,
  defaultErrorComponent: ErrorPage,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
