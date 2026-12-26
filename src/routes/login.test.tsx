import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { client } from "@/api/client.gen";
import { AuthProvider } from "@/lib/auth";
import { NotFoundPage, router } from "@/router";
import { resolveAuthErrorMessage } from "@/routes/login";
import { jsonResponse } from "@/test/runs";

describe("resolveAuthErrorMessage", () => {
  test("returns expected copy for known auth error codes", () => {
    expect(resolveAuthErrorMessage("access_denied")).toContain("canceled");
    expect(resolveAuthErrorMessage("invalid_state")).toContain("expired");
    expect(resolveAuthErrorMessage("logout_failed")).toContain("could not be revoked");
    expect(resolveAuthErrorMessage("auth_failed")).toContain("could not be completed");
  });

  test("ignores prototype keys and falls back to generic auth_failed message", () => {
    expect(resolveAuthErrorMessage("toString")).toBe(resolveAuthErrorMessage("auth_failed"));
    expect(resolveAuthErrorMessage("constructor")).toBe(resolveAuthErrorMessage("auth_failed"));
    expect(resolveAuthErrorMessage("__proto__")).toBe(resolveAuthErrorMessage("auth_failed"));
    expect(resolveAuthErrorMessage(null)).toBeNull();
    expect(resolveAuthErrorMessage("")).toBeNull();
  });
});

describe("the login errors of the server", () => {
  test.each([
    ["account_not_allowed", /account is not allowed/i],
    ["rate_limited", /too many sign-in attempts/i],
  ])("has its own text for %s", (code, text) => {
    expect(resolveAuthErrorMessage(code)).toMatch(text);
  });
});

describe("a session check of the login page which failed", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("keeps its reason while it is asked again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isHeld = false;
    let answer = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        const reply = (status: number) => jsonResponse({ message: "boom" }, status);
        if (!isHeld) {
          return reply(403);
        }
        return new Promise<Response>((resolve) => {
          answer = () => resolve(reply(401));
        });
      }),
    });
    const testRouter = createRouter({
      routeTree: router.routeTree,
      history: createMemoryHistory({ initialEntries: ["/login"] }),
      defaultNotFoundComponent: NotFoundPage,
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <RouterProvider router={testRouter} />
        </AuthProvider>
      </QueryClientProvider>,
    );
    const retry = await screen.findByRole("button", { name: "Retry" });
    const reason = screen.getByRole("alert").textContent ?? "";
    isHeld = true;

    await userEvent.click(retry);

    expect(await screen.findByRole("button", { name: "Retrying..." })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(reason);
    await act(async () => answer());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Retry/ })).not.toBeInTheDocument();
  });
});
