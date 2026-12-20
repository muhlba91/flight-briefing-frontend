import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { AerodromeList, DefaultSeedStatus } from "@/api";
import { client } from "@/api/client.gen";
import { QuickCheckPage } from "@/routes/quick-check";

function makeAerodromes(status: DefaultSeedStatus): AerodromeList {
  return {
    items: [
      {
        icao: "LZZ1",
        name: "Alpha Test Field",
        country: "ZZ",
        ad_category: "PRI",
        lat: 47.9,
        lon: 16.2,
        elevation_ft: 900,
        primary_freq_mhz: "122.700",
        primary_ats_callsign: "Alpha Info",
        own_metar: false,
        own_taf: false,
      },
    ],
    reference: {
      source: "test-seed",
      edition: "2026-12-01-test",
      valid_from: "2026-12-01",
      valid_to: "2026-12-28",
      expired: status === "expired",
      default_seed_status: status,
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderQuickCheck() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <QuickCheckPage />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

describe("QuickCheckPage", () => {
  test("renders Not yet effective separately from Expired", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse(makeAerodromes("not_yet_effective"))),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByText("Not yet effective")).toBeInTheDocument();
    });
    expect(screen.queryByText("Expired")).not.toBeInTheDocument();
  });

  test("debounces search input by 200ms and forwards AbortSignal to listAerodromes", async () => {
    vi.useFakeTimers();
    const seenUrls: string[] = [];
    const seenSignals: Array<AbortSignal | undefined> = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        seenUrls.push(req.url);
        seenSignals.push(req.signal);
        return jsonResponse(makeAerodromes("ok"));
      }),
    });

    renderQuickCheck();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(seenUrls).toHaveLength(1);
    expect(seenSignals[0]).toBeInstanceOf(AbortSignal);

    const searchInput = screen.getByLabelText("Filter aerodromes by ICAO or name");
    fireEvent.change(searchInput, { target: { value: "L" } });
    fireEvent.change(searchInput, { target: { value: "LZ" } });
    fireEvent.change(searchInput, { target: { value: "LZZ1" } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(seenUrls).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    expect(seenUrls).toHaveLength(2);
    expect(seenUrls[1]).toContain("q=LZZ1");
    expect(seenSignals[1]).toBeInstanceOf(AbortSignal);
  });
});
