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
import { AlertCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { type MeResponse, patchSettings } from "@/api";
import { ADVISORY_NOTICE, AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { unwrapApiResult } from "@/lib/api-client";
import { SessionExpiredBanner, sanitizeNextPath, useAuth } from "@/lib/auth";
import { ME_QUERY_KEY, SETTINGS_QUERY_KEY } from "@/lib/query-keys";
import type { ThemePreference } from "@/lib/theme";
import { HomePage } from "@/routes/home";
import { LoginPage } from "@/routes/login";

function useIsOffline(): boolean {
  const [offline, setOffline] = useState(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );

  useEffect(() => {
    const handleOnline = () => setOffline(false);
    const handleOffline = () => setOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  return offline;
}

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
      void patchSettings({ body: { theme: next } })
        .then((result) => unwrapApiResult(result))
        .then((updated) => {
          queryClient.setQueryData(SETTINGS_QUERY_KEY, updated);
          queryClient.setQueryData<MeResponse | undefined>(ME_QUERY_KEY, (prev) =>
            prev ? { ...prev, settings: updated } : prev,
          );
        })
        .catch(() => {
          // keep local theme preference even if the background save fails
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
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
        <main className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-card">
          <div className="flex items-center gap-2 text-destructive">
            <AlertCircle className="size-5 shrink-0" aria-hidden="true" />
            <h1 className="text-lg font-bold tracking-tight">Unable to verify session</h1>
          </div>
          <p role="alert" className="text-sm text-muted-foreground">
            {auth.errorMessage ?? "Could not reach the briefing server."}
          </p>
          <Button
            type="button"
            onClick={() => {
              void auth.refresh();
            }}
            className="min-h-11 w-full font-semibold"
          >
            Retry
          </Button>
          <p className="border-t border-dashed border-border-strong pt-4 text-xs leading-relaxed text-muted-foreground">
            {ADVISORY_NOTICE}
          </p>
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
      onLogout={() => {
        void auth.logout();
      }}
      onThemeChange={handleThemeChange}
      sessionExpiredBanner={
        auth.status === "session-expired" ? (
          <SessionExpiredBanner onSignIn={() => auth.login()} />
        ) : undefined
      }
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
      <Outlet />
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
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
