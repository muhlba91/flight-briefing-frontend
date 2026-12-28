import { cn } from "cn";
import {
  Activity,
  Compass,
  Gauge,
  Info,
  LogOut,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plane,
  Route,
  Settings,
  Sun,
} from "lucide-react";
import { type ComponentType, type MouseEvent, type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { type ThemePreference, useOptionalTheme } from "@/lib/theme";

export const ADVISORY_NOTICE =
  "Advisory only. Does not replace the official, legally required briefing. Never a go/no-go decision; the pilot-in-command is responsible.";

type AppNavIconName =
  "flights" | "quick-check" | "new-route" | "activity" | "profiles" | "settings";

interface AppNavItem {
  id: string;
  label: string;
  shortLabel?: string;
  sidebarOnly?: boolean;
  href: string;
  icon: AppNavIconName | ComponentType<{ className?: string }>;
  group?: string;
}

interface AppShellUser {
  email: string;
  displayName?: string | null;
}

interface AppNavLinkRenderProps {
  className: string;
  isActive: boolean;
  "aria-current"?: "page";
  "aria-label"?: string;
  title?: string;
  children: ReactNode;
}

interface AppShellProps {
  navItems?: readonly AppNavItem[];
  activePath: string;
  user?: AppShellUser | null;
  onLogout?: () => void;
  onNavigate?: (href: string) => void;
  onThemeChange?: (next: ThemePreference) => void;
  renderNavLink?: (item: AppNavItem, props: AppNavLinkRenderProps) => ReactNode;
  sessionExpiredBanner?: ReactNode;
  submitBanner?: ReactNode;
  offlineIndicator?: ReactNode;
  title?: string;
  defaultCollapsed?: boolean;
  children: ReactNode;
}

const DEFAULT_NAV_ITEMS: readonly AppNavItem[] = [
  { id: "flights", label: "Flights", href: "/", icon: "flights", group: "flights" },
  {
    id: "quick-check",
    label: "Quick Check",
    shortLabel: "Quick",
    href: "/quick-check",
    icon: "quick-check",
    group: "flights",
  },
  {
    id: "new-route",
    label: "New Route",
    href: "/new-route",
    icon: "new-route",
    group: "flights",
    // the phone bar has no room; Flights has a button there
    sidebarOnly: true,
  },
  { id: "activity", label: "Activity", href: "/activity", icon: "activity", group: "flights" },
  {
    id: "profiles",
    label: "Aircraft & Profiles",
    shortLabel: "Profiles",
    href: "/profiles",
    icon: "profiles",
    group: "personal",
  },
  { id: "settings", label: "Settings", href: "/settings", icon: "settings", group: "personal" },
];

// in the lower part of the sidebar; on the phone Settings links to it
const ABOUT_ITEM: AppNavItem = { id: "about", label: "About", href: "/about", icon: Info };

const BUILTIN_ICONS: Record<AppNavIconName, ComponentType<{ className?: string }>> = {
  flights: Plane,
  "quick-check": Compass,
  "new-route": Route,
  activity: Activity,
  profiles: Gauge,
  settings: Settings,
};

const NEXT_THEME: Record<ThemePreference, ThemePreference> = {
  system: "light",
  light: "dark",
  dark: "system",
};

const THEME_LABELS: Record<ThemePreference, string> = {
  system: "Theme: System",
  light: "Theme: Light",
  dark: "Theme: Dark",
};

function isPathActive(activePath: string, href: string): boolean {
  if (href === "/") {
    return activePath === "/" || activePath === "/flights" || activePath.startsWith("/flights/");
  }
  return activePath === href || activePath.startsWith(`${href}/`);
}

function renderIcon(icon: AppNavItem["icon"], className: string) {
  const IconComponent = typeof icon === "string" ? BUILTIN_ICONS[icon] : icon;
  return <IconComponent className={className} aria-hidden="true" />;
}

function ThemeToggleButton({
  compact = false,
  onThemeChange,
}: {
  compact?: boolean;
  onThemeChange?: (next: ThemePreference) => void;
}) {
  const theme = useOptionalTheme();
  if (!theme) {
    return null;
  }

  const label = THEME_LABELS[theme.preference];
  const next = NEXT_THEME[theme.preference];
  const Icon = theme.preference === "system" ? Monitor : theme.preference === "dark" ? Moon : Sun;

  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={label}
      title={label}
      onClick={() => {
        theme.setPreference(next);
        onThemeChange?.(next);
      }}
      className={cn(
        "min-h-11 text-muted-foreground hover:text-foreground",
        compact ? "min-w-11 px-0" : "w-full justify-start gap-2.5 px-3",
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {compact ? null : <span className="truncate text-sm font-medium">{label}</span>}
    </Button>
  );
}

export function AppShell({
  navItems = DEFAULT_NAV_ITEMS,
  activePath,
  user,
  onLogout,
  onNavigate,
  onThemeChange,
  renderNavLink,
  sessionExpiredBanner,
  submitBanner,
  offlineIndicator,
  title = "Flight Briefing",
  defaultCollapsed = false,
  children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!onNavigate) {
      return;
    }
    event.preventDefault();
    onNavigate(href);
  };

  const renderItem = (item: AppNavItem, variant: "sidebar" | "bottom") => {
    const active = isPathActive(activePath, item.href);
    const ariaCurrent = active ? ("page" as const) : undefined;
    const isSidebarCollapsed = variant === "sidebar" && collapsed;
    const collapsedLabel = isSidebarCollapsed ? item.label : undefined;
    const className =
      variant === "sidebar"
        ? cn(
            "flex min-h-11 items-center rounded-lg text-sm font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            isSidebarCollapsed ? "mx-auto w-11 justify-center px-0" : "w-full gap-2.5 px-3",
            active
              ? "bg-accent text-accent-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )
        : cn(
            "flex min-h-11 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-[11px] font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            active ? "text-primary" : "text-muted-foreground hover:text-foreground",
          );

    const content =
      variant === "sidebar" ? (
        <>
          {renderIcon(item.icon, "size-4 shrink-0")}
          {isSidebarCollapsed ? null : <span className="truncate">{item.label}</span>}
        </>
      ) : (
        <>
          {renderIcon(item.icon, "size-5 shrink-0")}
          <span className="truncate">{item.shortLabel ?? item.label}</span>
        </>
      );

    if (renderNavLink) {
      return (
        <div key={item.id} className={variant === "bottom" ? "flex flex-1" : undefined}>
          {renderNavLink(item, {
            className,
            isActive: active,
            "aria-current": ariaCurrent,
            "aria-label": collapsedLabel,
            title: collapsedLabel,
            children: content,
          })}
        </div>
      );
    }

    return (
      <a
        key={item.id}
        href={item.href}
        aria-current={ariaCurrent}
        aria-label={collapsedLabel}
        title={collapsedLabel}
        onClick={(event) => handleLinkClick(event, item.href)}
        className={className}
      >
        {content}
      </a>
    );
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground md:flex-row">
      <aside
        aria-label="Desktop sidebar"
        className={cn(
          "hidden shrink-0 flex-col border-r border-border bg-card transition-[width] duration-150 md:sticky md:top-0 md:flex md:h-dvh md:self-start md:overflow-hidden",
          collapsed ? "w-16 px-2 py-3" : "w-56 px-3 py-3",
        )}
      >
        <div
          className={cn(
            "flex shrink-0 items-center pb-3",
            collapsed ? "flex-col gap-2" : "justify-between gap-2 px-1",
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Plane className="size-5 shrink-0 text-primary" aria-hidden="true" />
            {collapsed ? null : <span className="truncate text-sm font-bold">{title}</span>}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            onClick={() => setCollapsed((prev) => !prev)}
            className="min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden="true" />
            )}
          </Button>
        </div>

        <nav
          aria-label="Primary navigation"
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
        >
          {navItems.map((item, index) => {
            const prevGroup = index > 0 ? navItems[index - 1]?.group : undefined;
            const showDivider = Boolean(item.group && prevGroup && item.group !== prevGroup);
            return (
              <div key={item.id} className="flex flex-col gap-1">
                {showDivider ? <Separator className="my-1.5" /> : null}
                {renderItem(item, "sidebar")}
              </div>
            );
          })}
        </nav>

        <div className="mt-auto flex shrink-0 flex-col gap-2 pt-3">
          {offlineIndicator ? (
            <div className={cn(collapsed ? "flex justify-center" : "px-1")}>{offlineIndicator}</div>
          ) : null}

          {renderItem(ABOUT_ITEM, "sidebar")}

          <ThemeToggleButton compact={collapsed} onThemeChange={onThemeChange} />

          {user || onLogout ? (
            <>
              <Separator />
              <div className={cn("flex flex-col gap-1.5", collapsed ? "items-center" : "px-1")}>
                {user && !collapsed ? (
                  <div className="min-w-0 py-1">
                    {user.displayName ? (
                      <p dir="auto" className="truncate text-sm font-semibold text-foreground">
                        {user.displayName}
                      </p>
                    ) : null}
                    <p dir="auto" className="truncate text-xs text-muted-foreground">
                      {user.email}
                    </p>
                  </div>
                ) : null}
                {onLogout ? (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label="Sign out"
                    title="Sign out"
                    onClick={onLogout}
                    className={cn(
                      "min-h-11 text-muted-foreground hover:text-foreground",
                      collapsed ? "min-w-11 px-0" : "w-full justify-start gap-2.5 px-2",
                    )}
                  >
                    <LogOut className="size-4 shrink-0" aria-hidden="true" />
                    {collapsed ? null : <span className="text-sm font-medium">Sign out</span>}
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 backdrop-blur-xs md:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <Plane className="size-5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate text-base font-bold">{title}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {offlineIndicator}
            <ThemeToggleButton compact onThemeChange={onThemeChange} />
            {onLogout ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Sign out"
                onClick={onLogout}
                className="min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
              >
                <LogOut className="size-4" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-3 pt-4 pb-24 focus:outline-none md:px-6 md:py-6">
          {sessionExpiredBanner ? <div role="alert">{sessionExpiredBanner}</div> : null}
          {submitBanner}
          <div className="flex flex-1 flex-col gap-4">{children}</div>
          <footer className="mt-4 border-t border-dashed border-border-strong pt-3 text-xs leading-relaxed text-muted-foreground">
            {ADVISORY_NOTICE}
          </footer>
        </main>

        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-1 border-t border-border bg-card px-2 pt-1.5 pb-safe md:hidden"
        >
          {navItems.filter((item) => !item.sidebarOnly).map((item) => renderItem(item, "bottom"))}
        </nav>
      </div>
    </div>
  );
}
