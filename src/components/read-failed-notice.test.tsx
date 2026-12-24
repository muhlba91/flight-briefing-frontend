import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { ReadFailedNotice } from "./read-failed-notice";

test("shows that a retry is under way and takes no second one", () => {
  const notice = (isRetrying: boolean) => (
    <ReadFailedNotice subject="settings" isRetrying={isRetrying} onRetry={() => {}} />
  );
  const { rerender } = render(notice(false));
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();

  rerender(notice(true));

  expect(screen.getByRole("button", { name: "Retrying..." })).toBeDisabled();
});
