import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { client } from "@/api/client.gen";
import { useRoutePreview } from "@/lib/use-route-preview";
import { makePreview } from "@/test/route";
import { jsonResponse } from "@/test/runs";

afterEach(() => {
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
});

describe("a preview which answers after the page was left", () => {
  test.each<[string, () => Response]>([
    ["a route", () => jsonResponse(makePreview())],
    ["a failure", () => jsonResponse({ message: "x" }, 500)],
  ])("with %s is not heard", async (_case, answer) => {
    let release = () => {};
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(answer());
        }),
    );
    client.setConfig({ baseUrl: window.location.origin, fetch });
    const onAnswer = vi.fn();
    const onFailure = vi.fn(() => ({ flightplan_xml: "again" }));
    const { result, unmount } = renderHook(() => useRoutePreview(onAnswer, onFailure));
    let request: Promise<void> | undefined;
    act(() => {
      request = result.current.request({ flightplan_xml: "invented" });
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());

    unmount();
    release();
    await request;

    expect(onAnswer).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
