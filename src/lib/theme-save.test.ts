import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vitest";

import { client } from "@/api/client.gen";
import { toast } from "@/components/ui/toast";
import { endSession } from "@/lib/api-client";
import { hasChosenTheme, keepDeviceTheme, resetThemeChoice, saveTheme } from "@/lib/theme-save";
import { jsonResponse } from "@/test/runs";

afterEach(() => {
  toast.close();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

describe("a theme save", () => {
  test("whose session ends is reported as maybe not saved, and does not stop later choices from being saved", async () => {
    const answers: Array<(response: Response) => void> = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            answers.push(resolve);
          }),
      ),
    });
    const add = vi.spyOn(toast, "add");
    const queryClient = new QueryClient();
    const first = saveTheme("dark", queryClient, false);
    await vi.waitFor(() => expect(answers).toHaveLength(1));

    // as for a refused account, which ends the session and keeps the choice
    endSession();
    answers[0](jsonResponse({ theme: "dark" }));
    await first;

    // the account was refused: nothing says that the session expired
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining("may not be saved") }),
    );
    expect(add).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining("expired") }),
    );
    void saveTheme("light", queryClient, false);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
  });

  test("which the server refuses says once that the theme was not saved", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "boom" }, 500)),
    });
    const add = vi.spyOn(toast, "add");
    vi.spyOn(console, "error").mockImplementation(() => {});

    await saveTheme("dark", new QueryClient(), false);

    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "The theme was not saved to your account, so a reload brings back the previous one.",
      }),
    );
  });

  test("sends nothing further after a choice with an expired session", async () => {
    const answers: Array<(response: Response) => void> = [];
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answers.push(resolve);
        }),
    );
    client.setConfig({ baseUrl: window.location.origin, fetch });
    const add = vi.spyOn(toast, "add");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const queryClient = new QueryClient();
    const first = saveTheme("dark", queryClient, false);
    await vi.waitFor(() => expect(answers).toHaveLength(1));

    await saveTheme("light", queryClient, true);
    answers[0](jsonResponse({ message: "boom" }, 500));
    await first;

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining("expired") }),
    );
  });

  test("which is answered while the choice is reset stores nothing and sends nothing further", async () => {
    const queryClient = new QueryClient();
    const fetch = vi.fn(async () => jsonResponse({ theme: "dark" }));
    client.setConfig({ baseUrl: window.location.origin, fetch });
    // a later choice was made, which the save would send next
    vi.spyOn(queryClient, "cancelQueries").mockImplementationOnce(async () => {
      void saveTheme("light", queryClient, false);
      resetThemeChoice();
    });

    await saveTheme("dark", queryClient, false);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
  });

  test("does not send a choice made on the settings page", async () => {
    const answers: Array<(response: Response) => void> = [];
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answers.push(resolve);
        }),
    );
    client.setConfig({ baseUrl: window.location.origin, fetch });
    const first = saveTheme("dark", new QueryClient(), false);
    await vi.waitFor(() => expect(answers).toHaveLength(1));

    keepDeviceTheme();
    answers[0](jsonResponse({ theme: "dark" }));
    await first;

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(hasChosenTheme()).toBe(true);
  });
});
