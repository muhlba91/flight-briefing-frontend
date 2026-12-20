import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  applyTheme,
  resolveTheme,
  THEME_STORAGE_KEY,
  type ThemePreference,
  ThemeProvider,
  useTheme,
} from "@/lib/theme";

type MediaChangeListener = (event: MediaQueryListEvent) => void;

function mockMatchMedia(initialDark: boolean) {
  let matches = initialDark;
  const listeners = new Set<MediaChangeListener>();

  const mediaQueryList = {
    get matches() {
      return matches;
    },
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addEventListener: vi.fn((event: string, listener: MediaChangeListener) => {
      if (event === "change") {
        listeners.add(listener);
      }
    }),
    removeEventListener: vi.fn((event: string, listener: MediaChangeListener) => {
      if (event === "change") {
        listeners.delete(listener);
      }
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList;

  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => mediaQueryList),
  );

  return {
    setDark(nextDark: boolean) {
      matches = nextDark;
      const event = { matches: nextDark, media: mediaQueryList.media } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

function ThemeProbe() {
  const { preference, effectiveTheme, setPreference } = useTheme();
  return (
    <div>
      <span data-testid="pref">{preference}</span>
      <span data-testid="eff">{effectiveTheme}</span>
      <button type="button" onClick={() => setPreference("dark")}>
        set-dark
      </button>
      <button type="button" onClick={() => setPreference("light")}>
        set-light
      </button>
      <button type="button" onClick={() => setPreference("system")}>
        set-system
      </button>
    </div>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
  document.documentElement.removeAttribute("data-theme");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("theme helpers", () => {
  test.each<[ThemePreference, "light" | "dark", "light" | "dark"]>([
    ["system", "light", "light"],
    ["system", "dark", "dark"],
    ["light", "dark", "light"],
    ["dark", "light", "dark"],
  ])("resolves %s with system=%s to %s", (pref, sys, expected) => {
    expect(resolveTheme(pref, sys)).toBe(expected);
  });

  test("applies .dark class and data-theme attribute to documentElement", () => {
    applyTheme("dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");

    applyTheme("light");
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });
});

describe("ThemeProvider", () => {
  test("defaults to system preference and tracks prefers-color-scheme changes", () => {
    const media = mockMatchMedia(false);
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("pref")).toHaveTextContent("system");
    expect(screen.getByTestId("eff")).toHaveTextContent("light");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(document.documentElement).not.toHaveClass("dark");

    act(() => {
      media.setDark(true);
    });

    expect(screen.getByTestId("eff")).toHaveTextContent("dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  });

  test("persists manual selection in localStorage and ignores system changes", () => {
    const media = mockMatchMedia(false);
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    act(() => {
      screen.getByRole("button", { name: "set-dark" }).click();
    });

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(screen.getByTestId("pref")).toHaveTextContent("dark");
    expect(screen.getByTestId("eff")).toHaveTextContent("dark");
    expect(document.documentElement).toHaveClass("dark");

    act(() => {
      media.setDark(false);
    });
    expect(screen.getByTestId("eff")).toHaveTextContent("dark");

    act(() => {
      screen.getByRole("button", { name: "set-light" }).click();
    });
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  test("restores valid stored preference and falls back on invalid value", () => {
    mockMatchMedia(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");

    const { unmount } = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("pref")).toHaveTextContent("dark");
    expect(document.documentElement).toHaveClass("dark");
    unmount();

    window.localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("pref")).toHaveTextContent("system");
    expect(screen.getByTestId("eff")).toHaveTextContent("light");
  });

  test("throws when useTheme is called outside ThemeProvider", () => {
    expect(() => render(<ThemeProbe />)).toThrow("useTheme must be used inside ThemeProvider");
  });
});
