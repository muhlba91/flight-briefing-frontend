import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";

import { NotCheckedCard } from "./not-checked-card";

describe("NotCheckedCard", () => {
  const item = {
    item: "LZA1 TAF",
    reason: "not_yet_available" as const,
    resolves_at: "2026-12-26T11:00:00Z",
  };

  test.each([
    ["2026-12-26T10:00:00Z", undefined, "Expected around 1100Z"],
    ["2026-12-26T11:30:00Z", undefined, "Expected since 1100Z"],
    ["2026-12-26T11:30:00Z", "No briefing yet", "No briefing yet (expected since 1100Z)"],
  ])("words a time by the time %s with %s", (now, detail, text) => {
    render(<NotCheckedCard items={[{ ...item, detail }]} nowMs={Date.parse(now)} />);

    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

test("dates an expected time of another day than the departure", () => {
  render(
    <NotCheckedCard
      items={[
        { item: "LZA1 TAF", reason: "not_yet_available", resolves_at: "2026-12-28T08:15:00Z" },
      ]}
      etdUtc="2026-12-27T10:00:00Z"
      nowMs={Date.parse("2026-12-26T10:00:00Z")}
    />,
  );

  expect(screen.getByText("Expected around 28 Dec 0815Z")).toBeInTheDocument();
});

test("keeps gaps and three planned checks visible and groups the other planned ones", async () => {
  const user = userEvent.setup();
  const planned = (item: string) => ({ item, reason: "later_phase" as const });
  render(
    <NotCheckedCard
      items={[
        planned("Fuel plan"),
        planned("NOTAMs"),
        planned("SIGMETs"),
        planned("Weather between the aerodromes"),
        planned("Official synoptic products (GAFOR, SWC, AUP) and advisory summary"),
        { item: "LZZ3: Daylight", reason: "missing" },
      ]}
    />,
  );

  expect(screen.getByRole("heading", { name: "Not checked · 1" })).toBeInTheDocument();
  expect(screen.getByText("LZZ3: Daylight")).toBeVisible();
  expect(screen.getByText("NOTAMs")).toBeVisible();
  expect(screen.getByText("Weather between the aerodromes")).toBeVisible();
  expect(
    screen.getByText("Official synoptic products (GAFOR, SWC, AUP) and advisory summary"),
  ).toBeVisible();
  expect(screen.queryByText("SIGMETs")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Planned, not included yet · 2" }));

  expect(screen.getByText("SIGMETs")).toBeVisible();
  expect(screen.getByText("Fuel plan")).toBeVisible();
});
