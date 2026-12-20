import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import {
  UNVERIFIED_AIRCRAFT_MESSAGE,
  UnverifiedBanner,
} from "@/components/profiles/unverified-banner";

describe("UnverifiedBanner", () => {
  test("renders canonical warning text without em dashes and triggers Review callback", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn();

    const { container } = render(<UnverifiedBanner registration="OE-TST1" onReview={onReview} />);

    expect(UNVERIFIED_AIRCRAFT_MESSAGE).not.toContain("—");
    expect(screen.getByRole("status")).toHaveTextContent(UNVERIFIED_AIRCRAFT_MESSAGE);
    expect(screen.getByText("OE-TST1")).toBeInTheDocument();
    expect(screen.getByText("unverified")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("omits Review button when onReview is not provided", () => {
    render(<UnverifiedBanner />);
    expect(screen.getByRole("status")).toHaveTextContent(UNVERIFIED_AIRCRAFT_MESSAGE);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
