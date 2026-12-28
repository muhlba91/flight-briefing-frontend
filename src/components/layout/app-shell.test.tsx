import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { ADVISORY_NOTICE, AppShell } from "@/components/layout/app-shell";
import { ThemeProvider } from "@/lib/theme";

describe("AppShell", () => {
  test("renders navigation items, active state, user info, and inline advisory notice", () => {
    render(
      <AppShell
        activePath="/profiles"
        user={{ email: "pilot@example.test", displayName: "Test Pilot" }}
      >
        <p>Main view</p>
      </AppShell>,
    );

    expect(screen.getByText("Main view")).toBeInTheDocument();
    expect(screen.getByText("Test Pilot")).toBeInTheDocument();
    expect(screen.getByText("pilot@example.test")).toBeInTheDocument();

    const sidebarNav = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(within(sidebarNav).getByRole("link", { name: "Flights" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(within(sidebarNav).getByRole("link", { name: "Quick Check" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(within(sidebarNav).getByRole("link", { name: "Aircraft & Profiles" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(sidebarNav).getByRole("link", { name: "Settings" })).not.toHaveAttribute(
      "aria-current",
    );

    const mobileNav = screen.getByRole("navigation", { name: "Mobile navigation" });
    expect(within(mobileNav).getByRole("link", { name: "Profiles" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    const main = screen.getByRole("main");
    const footer = within(main).getByRole("contentinfo");
    expect(footer).toHaveTextContent(ADVISORY_NOTICE);
    expect(ADVISORY_NOTICE).toBe(
      "Advisory only. Does not replace the official, legally required briefing. Never a go/no-go decision; the pilot-in-command is responsible.",
    );
    expect(footer.className).not.toMatch(/\b(fixed|sticky)\b/);
  });

  test("collapses and expands the desktop sidebar while preserving accessible link labels", async () => {
    const user = userEvent.setup();
    render(
      <AppShell activePath="/" user={{ email: "pilot@example.test" }}>
        <p>Dashboard</p>
      </AppShell>,
    );

    const collapseBtn = screen.getByRole("button", { name: "Collapse navigation" });
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

    await user.click(collapseBtn);

    const expandBtn = screen.getByRole("button", { name: "Expand navigation" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("pilot@example.test")).not.toBeInTheDocument();

    const sidebarNav = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(within(sidebarNav).getByRole("link", { name: "Flights" })).toHaveAttribute(
      "aria-label",
      "Flights",
    );
    expect(within(sidebarNav).getByRole("link", { name: "Settings" })).toHaveAttribute(
      "aria-label",
      "Settings",
    );
  });

  test("renders session-expired banner and offline indicator slots without hiding content", () => {
    render(
      <AppShell
        activePath="/"
        sessionExpiredBanner={<div>Session expired: sign in to refresh</div>}
        offlineIndicator={<span>Offline</span>}
      >
        <p>Cached briefing</p>
      </AppShell>,
    );

    expect(screen.getByText("Session expired: sign in to refresh")).toBeInTheDocument();
    expect(screen.getAllByText("Offline").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Cached briefing")).toBeInTheDocument();
  });

  test("invokes onNavigate, onLogout, and onThemeChange when wrapped in ThemeProvider", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const onLogout = vi.fn();
    const onThemeChange = vi.fn();

    window.localStorage.clear();
    render(
      <ThemeProvider defaultPreference="system">
        <AppShell
          activePath="/"
          user={{ email: "pilot@example.test" }}
          onNavigate={onNavigate}
          onLogout={onLogout}
          onThemeChange={onThemeChange}
        >
          <p>Flights</p>
        </AppShell>
      </ThemeProvider>,
    );

    const sidebarNav = screen.getByRole("navigation", { name: "Primary navigation" });
    await user.click(within(sidebarNav).getByRole("link", { name: "Quick Check" }));
    expect(onNavigate).toHaveBeenCalledWith("/quick-check");

    const themeButtons = screen.getAllByRole("button", { name: "Theme: System" });
    await user.click(themeButtons[0]);
    expect(onThemeChange).toHaveBeenCalledWith("light");
    expect(screen.getAllByRole("button", { name: "Theme: Light" }).length).toBeGreaterThanOrEqual(
      1,
    );

    const logoutButtons = screen.getAllByRole("button", { name: "Sign out" });
    await user.click(logoutButtons[0]);
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  test("pins the desktop sidebar to viewport height with a scrollable nav region", () => {
    render(
      <AppShell activePath="/settings" user={{ email: "pilot@example.test" }}>
        <p>Long settings page</p>
      </AppShell>,
    );

    const sidebar = screen.getByLabelText("Desktop sidebar");
    expect(sidebar.className).toContain("md:sticky");
    expect(sidebar.className).toContain("md:top-0");
    expect(sidebar.className).toContain("md:h-dvh");
    expect(sidebar.className).toContain("md:overflow-hidden");

    const sidebarNav = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(sidebarNav.className).toContain("min-h-0");
    expect(sidebarNav.className).toContain("flex-1");
    expect(sidebarNav.className).toContain("overflow-y-auto");

    const separators = within(sidebarNav).getAllByRole("separator");
    expect(separators).toHaveLength(1);
    const mobileNav = screen.getByRole("navigation", { name: "Mobile navigation" });
    expect(within(mobileNav).queryByRole("separator")).not.toBeInTheDocument();
  });

  test("renders no inline style attributes", () => {
    const { container } = render(
      <AppShell activePath="/" user={{ email: "pilot@example.test" }}>
        <p>Clean CSP</p>
      </AppShell>,
    );
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });
});
