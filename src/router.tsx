import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  lazyRouteComponent,
  Outlet,
} from "@tanstack/react-router";

import { HomePage } from "@/routes/home";

const links = [
  { to: "/", label: "Components" },
  { to: "/map", label: "Map" },
  { to: "/form", label: "Form" },
] as const;

const rootRoute = createRootRoute({
  component: () => (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-4 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">Flight Briefing</h1>
        <nav className="flex gap-3 text-sm">
          {links.map((link) => (
            <Link key={link.to} to={link.to} activeProps={{ className: "underline" }}>
              {link.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="flex flex-1 flex-col gap-4">
        <Outlet />
      </main>
      <footer className="text-sm text-muted-foreground">
        Advisory only. Official briefing sources remain mandatory.
      </footer>
    </div>
  ),
});

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomePage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/map",
    component: lazyRouteComponent(() => import("@/routes/map"), "MapPage"),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/form",
    component: lazyRouteComponent(() => import("@/routes/form"), "FormPage"),
  }),
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
