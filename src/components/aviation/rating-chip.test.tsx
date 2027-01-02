import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { RatingCountChips } from "./count-chips";
import { DirectionChip, RatingChip } from "./rating-chip";
import type { Finding } from "./types";

describe("RatingChip", () => {
  test("renders all rating and subtype combinations with symbols and zero inline styles", () => {
    const { container } = render(
      <div>
        <RatingChip rating="green" />
        <RatingChip rating="amber" />
        <RatingChip rating="amber" subType="incomplete" />
        <RatingChip rating="red" />
        <RatingChip rating="purple" subType="incomplete" />
        <RatingChip rating="purple" subType="judgement" />
        <RatingChip rating="purple" subType="judgement" exceedsRed />
        <RatingChip rating="purple" subType="stale" />
        <RatingChip rating="unknown" />
      </div>,
    );

    expect(screen.getByText("● GREEN")).toBeInTheDocument();
    expect(screen.getByText("▲ AMBER")).toBeInTheDocument();
    expect(screen.getByText("▲ AMBER · incomplete")).toBeInTheDocument();
    expect(screen.getByText("■ RED")).toBeInTheDocument();
    expect(screen.getByText("◆ PURPLE · incomplete")).toBeInTheDocument();
    const judgementChips = screen.getAllByText(/PURPLE · judgement/);
    expect(judgementChips).toHaveLength(2);
    expect(judgementChips[0]).not.toHaveAttribute("data-exceeds-red");
    expect(judgementChips[1]).toHaveAttribute("data-exceeds-red", "true");
    expect(judgementChips[0]).not.toHaveTextContent("exceeds RED limit");
    expect(judgementChips[1]).toHaveTextContent("exceeds RED limit");
    expect(judgementChips[1].querySelector("svg")).not.toBeNull();
    expect(screen.getByText("was GREEN")).toBeInTheDocument();
    expect(screen.getByText("? UNKNOWN")).toBeInTheDocument();

    expect(screen.getByText("was GREEN")).toHaveClass("border-dashed", "bg-transparent");
    expect(judgementChips[0]).toHaveClass("rating-chip-judgement");
    expect(screen.getByText("? UNKNOWN")).toHaveClass("rating-chip-unknown");
    expect(container.textContent).not.toContain("\u26a0");
    expect(container.textContent).not.toContain("\u2502");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });
});

describe("DirectionChip", () => {
  test("renders split judgement forms for AMBER and PURPLE judgement when exceedsRed is present", () => {
    const { container } = render(
      <div>
        <div data-testid="amber-hero">
          <DirectionChip rating="amber" hasExceedsRed variant="hero" />
        </div>
        <div data-testid="amber-compact">
          <DirectionChip rating="amber" hasExceedsRed variant="compact" />
        </div>
        <div data-testid="purple-hero">
          <DirectionChip rating="purple" subType="judgement" hasExceedsRed variant="hero" />
        </div>
        <div data-testid="purple-compact">
          <DirectionChip rating="purple" subType="judgement" hasExceedsRed variant="compact" />
        </div>
      </div>,
    );

    const amberHero = screen
      .getByTestId("amber-hero")
      .querySelector('[data-slot="direction-chip"]');
    const amberCompact = screen
      .getByTestId("amber-compact")
      .querySelector('[data-slot="direction-chip"]');
    const purpleHero = screen
      .getByTestId("purple-hero")
      .querySelector('[data-slot="direction-chip"]');
    const purpleCompact = screen
      .getByTestId("purple-compact")
      .querySelector('[data-slot="direction-chip"]');

    expect(amberHero).toHaveAttribute("aria-label", "AMBER, judgement needed, exceeds RED limit");
    expect(amberHero).toHaveTextContent("▲ AMBERjudgement");
    expect(amberHero?.querySelector("svg")).not.toBeNull();
    expect(amberCompact).toHaveAttribute(
      "aria-label",
      "AMBER, judgement needed, exceeds RED limit",
    );
    expect(amberCompact).toHaveTextContent("▲ AMBER");
    expect(amberCompact?.querySelector("svg")).not.toBeNull();
    expect(purpleHero).toHaveAttribute("aria-label", "PURPLE, judgement needed, exceeds RED limit");
    expect(purpleHero).toHaveTextContent("◆ PURPLEjudgement");
    expect(purpleCompact).toHaveAttribute(
      "aria-label",
      "PURPLE, judgement needed, exceeds RED limit",
    );
    expect(purpleCompact).toHaveTextContent("◆ PURPLE");
    expect(container.textContent).not.toContain("\u26a0");
    expect(container.textContent).not.toContain("\u2502");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("keeps RED and UNKNOWN plain even when hasExceedsRed is true", () => {
    const { container } = render(
      <div>
        <div data-testid="red-hero">
          <DirectionChip rating="red" hasExceedsRed variant="hero" />
        </div>
        <div data-testid="unknown-hero">
          <DirectionChip rating="unknown" hasExceedsRed variant="hero" />
        </div>
      </div>,
    );

    expect(screen.getByTestId("red-hero")).toHaveTextContent("■ RED");
    expect(screen.getByTestId("red-hero")).not.toHaveTextContent("judgement");
    expect(screen.getByTestId("unknown-hero")).toHaveTextContent("? UNKNOWN");
    expect(screen.getByTestId("unknown-hero")).not.toHaveTextContent("judgement");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });
});

describe("RatingCountChips", () => {
  test("places judgement first, omits zero counts and links trailing summary to #not-checked", () => {
    const findings: Finding[] = [
      {
        id: "1",
        kind: "check",
        check_code: "visibility",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        exceeds_red: false,
        reason: "ok",
        input_ids: [],
      },
      {
        id: "2",
        kind: "check",
        check_code: "daylight",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        exceeds_red: false,
        reason: "ok",
        input_ids: [],
      },
      {
        id: "3",
        kind: "check",
        check_code: "surface_wind",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "amber",
        exceeds_red: false,
        reason: "windy",
        input_ids: [],
      },
      {
        id: "4",
        kind: "check",
        check_code: "crosswind",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "purple",
        sub_type: "judgement",
        exceeds_red: true,
        reason: "gusts",
        input_ids: [],
      },
      {
        id: "5",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "red",
        exceeds_red: false,
        reason: "low",
        input_ids: [],
      },
    ];

    const { container } = render(<RatingCountChips findings={findings} notCheckedCount={6} />);

    const chips = container.querySelectorAll('[data-slot="rating-chip"]');
    expect(chips).toHaveLength(3);
    expect(chips[0]).toHaveAttribute("data-exceeds-red", "true");
    expect(chips[0].querySelector("svg")).not.toBeNull();
    expect(chips[0]).toHaveTextContent(/1 judgement/);
    expect(chips[1]).toHaveTextContent("■ 1 RED");
    expect(chips[2]).toHaveTextContent("▲ 1 AMBER");
    expect(container.textContent).not.toContain("\u26a0");

    const link = screen.getByRole("link", { name: "2 GREEN · 6 not checked ↓" });
    expect(link).toHaveAttribute("href", "#not-checked");
    expect(link.className).toContain("text-primary");
    expect(link.className).toContain("visited:text-primary");
    expect(link.className).not.toContain("text-muted-foreground");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("marks AMBER count chip with exceeds-red icon when an AMBER finding exceeds RED", () => {
    const findings: Finding[] = [
      {
        id: "1",
        kind: "check",
        check_code: "crosswind",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "amber",
        exceeds_red: true,
        reason: "Gusts exceed RED",
        input_ids: [],
      },
    ];

    const { container } = render(<RatingCountChips findings={findings} />);
    const amberChip = container.querySelector('[data-slot="rating-chip"][data-rating="amber"]');
    expect(amberChip).toHaveAttribute("data-exceeds-red", "true");
    expect(amberChip?.querySelector("svg")).not.toBeNull();
  });
});
