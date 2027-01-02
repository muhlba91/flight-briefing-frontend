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
  useSearch,
} from "@tanstack/react-router";
import { AlertCircle, Plane, WifiOff, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";

import { DEFAULT_LATER_NOT_CHECKED, NotCheckedCard } from "@/components/aviation/not-checked-card";
import type { AppNotCheckedItem } from "@/components/aviation/types";
import { ErrorPage } from "@/components/error-page";
import { FlightSubmitBanner } from "@/components/flight-submit-banner";
import { ADVISORY_NOTICE, AppShell } from "@/components/layout/app-shell";
import { RetryButton } from "@/components/retry-button";
import { SessionStatus } from "@/components/session-status";
import { Button } from "@/components/ui/button";
import { SessionExpiredBanner, sanitizeNextPath, useAuth } from "@/lib/auth";
import { loadFlightPage } from "@/lib/flight-page";
import { useIsOffline } from "@/lib/online";
import type { ThemePreference } from "@/lib/theme";
import { saveTheme } from "@/lib/theme-save";
import { useDocumentTitle } from "@/lib/use-document-title";
import { AboutPage } from "@/routes/about";
import { HomePage } from "@/routes/home";
import { LoginPage } from "@/routes/login";

export function NotFoundPage() {
  useDocumentTitle("Page not found");
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
      <main className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-card focus:outline-none">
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

function SignedInShell({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isOffline = useIsOffline();

  const handleThemeChange = useCallback(
    (next: ThemePreference) => {
      void saveTheme(next, queryClient, auth.status === "session-expired");
    },
    [auth.status, queryClient],
  );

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
      {children}
    </AppShell>
  );
}

// outside the signed-in layout, so that it is readable without a session
function AboutLayout() {
  const auth = useAuth();
  // the page which the sign-in was for
  const { next } = useSearch({ strict: false });
  const navigate = useNavigate();
  const isSignedIn = auth.status === "authenticated" || auth.status === "session-expired";
  const [hadSession, setHadSession] = useState(false);
  // a sign-out which the start finishes ends a session too
  if ((isSignedIn || auth.isSigningOut) && !hadSession) {
    setHadSession(true);
  }

  // a session which ends here goes to where an unfinished sign-out is told, and another user starts
  // at the flight list, as on the signed-in routes
  useEffect(() => {
    if (auth.switchedTo) {
      void navigate({ to: "/", replace: true });
    } else if (hadSession && auth.status === "unauthenticated") {
      void navigate({
        to: "/login",
        search: auth.logoutFailed ? { error: "logout_failed" } : {},
        replace: true,
      });
    }
  }, [auth.logoutFailed, auth.status, auth.switchedTo, hadSession, navigate]);

  if (auth.isSigningOut) {
    return <SessionStatus>Signing out...</SessionStatus>;
  }
  if (isSignedIn) {
    return (
      <SignedInShell>
        <AboutPage />
      </SignedInShell>
    );
  }
  return (
    <div className="flex min-h-dvh flex-col items-center bg-background px-4 py-4 text-foreground">
      <div className="flex w-full max-w-xl flex-col gap-4">
        <div className="flex min-h-11 items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-bold">
            <Plane className="size-5 shrink-0 text-primary" aria-hidden="true" />
            Flight Briefing
          </span>
          {auth.status === "loading" ? null : (
            <Link
              to="/login"
              search={{ next }}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-primary"
            >
              Back to sign in
            </Link>
          )}
        </div>
        <main className="focus:outline-none">
          <AboutPage />
        </main>
      </div>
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
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  const hash = useRouterState({ select: (state) => state.location.hash });
  const safeNext = sanitizeNextPath(`${pathname}${searchStr}${hash}`);
  const isOffline = useIsOffline();

  // after a sign-out the next one to sign in does not land on a page of the previous user
  const keptNext = auth.isSignedOutElsewhere || auth.signOutState ? null : safeNext;

  useEffect(() => {
    if (auth.status === "unauthenticated" && pathname !== "/login") {
      const search: { error?: string; next?: string } = {};
      if (auth.logoutFailed) {
        search.error = "logout_failed";
      } else if (keptNext) {
        search.next = keptNext;
      }
      void navigate({
        to: "/login",
        search,
        replace: true,
      });
    }
  }, [auth.logoutFailed, auth.status, keptNext, navigate, pathname]);

  // another user starts at the flight list, told who is signed in now
  const { switchedTo, dismissSwitch } = auth;
  const [arrivedFor, setArrivedFor] = useState<string | null>(null);
  if (switchedTo && pathname === "/" && arrivedFor !== switchedTo) {
    setArrivedFor(switchedTo);
  }
  const isArriving = Boolean(switchedTo) && arrivedFor !== switchedTo && pathname !== "/";
  useEffect(() => {
    if (!switchedTo) {
      setArrivedFor(null);
    } else if (arrivedFor !== switchedTo) {
      if (pathname !== "/") {
        void navigate({ to: "/", replace: true });
      }
    } else if (pathname !== "/") {
      dismissSwitch();
    }
  }, [arrivedFor, dismissSwitch, navigate, pathname, switchedTo]);

  if (auth.status === "loading") {
    return (
      <SessionStatus>{auth.isSigningOut ? "Signing out..." : "Checking session..."}</SessionStatus>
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
    const unavailableNotChecked: AppNotCheckedItem[] = [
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
        <main className="flex w-full max-w-xl flex-col gap-4 focus:outline-none">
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
              <RetryButton
                variant="default"
                isRetrying={auth.isChecking}
                onClick={() => {
                  setHasRechecked(true);
                  void auth.refresh();
                }}
                className="px-4 font-semibold"
              />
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
        nextPath={auth.logoutFailed ? undefined : (keptNext ?? undefined)}
      />
    );
  }

  return (
    <SignedInShell>
      {/* there from the start, so that what is put in is announced */}
      <div aria-live="polite" className="empty:sr-only">
        {switchedTo && !isArriving ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-info-border/60 bg-info-bg px-4 py-2.5 text-sm text-foreground">
            <p className="min-w-0 font-semibold wrap-anywhere">
              You are now signed in as <bdi>{switchedTo}</bdi>.
            </p>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Dismiss sign-in notice"
              onClick={dismissSwitch}
              className="min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>
      {/* another user starts with fresh pages: no draft or open dialog of the previous one */}
      {isArriving ? null : <Outlet key={auth.user?.id} />}
    </SignedInShell>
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
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/about",
    validateSearch: (search: Record<string, unknown>): { next?: string } => ({
      next:
        typeof search.next === "string" ? (sanitizeNextPath(search.next) ?? undefined) : undefined,
    }),
    component: AboutLayout,
  }),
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
      // the aircraft which a Review button means
      validateSearch: (search: Record<string, unknown>): { review?: string } => ({
        review: typeof search.review === "string" ? search.review : undefined,
      }),
      component: lazyRouteComponent(() => import("@/routes/profiles"), "ProfilesRoutePage"),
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
