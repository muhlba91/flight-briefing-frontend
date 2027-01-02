import { render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect, useRef } from "react";
import { describe, expect, test } from "vitest";

import { ApiRequestError } from "@/lib/api-client";
import { setOnline } from "@/test/online";
import { ReadFailedNotice } from "./read-failed-notice";

test("shows that a retry is under way and takes no second one", () => {
  const notice = (isRetrying: boolean) => (
    <ReadFailedNotice subject="settings" error={null} isRetrying={isRetrying} onRetry={() => {}} />
  );
  const { rerender } = render(notice(false));
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();

  rerender(notice(true));

  expect(screen.getByRole("button", { name: "Retrying..." })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("offers no read offline", () => {
  setOnline(false);
  render(
    <ReadFailedNotice subject="settings" error={null} isRetrying={false} onRetry={() => {}} />,
  );

  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not update the settings.");
  expect(
    screen.getByText(
      "Offline. Reconnect to update the settings. The data shown was loaded earlier.",
    ),
  ).toBeInTheDocument();
});

const refused = new ApiRequestError("Forbidden", 403, { code: "account_not_allowed" });
const REASON = "Your account is no longer allowed to use this app. Contact the administrator.";

test("says why a first load failed", () => {
  const error = new ApiRequestError("Conflict", 503, { code: "reference_data_missing" });
  render(
    <ReadFailedNotice
      subject="aerodromes"
      hasData={false}
      error={error}
      isRetrying={false}
      onRetry={() => {}}
    />,
  );

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Could not load the aerodromes. The server has no aerodrome reference data. Contact the administrator.",
  );
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
});

test("offers no Retry to a refused account beside the data, and says why", () => {
  render(
    <ReadFailedNotice subject="settings" error={refused} isRetrying={false} onRetry={() => {}} />,
  );

  expect(screen.getByRole("alert")).toHaveTextContent("Could not update the settings.");
  expect(screen.getByText(`${REASON} The data shown was loaded earlier.`)).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

function Heading() {
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => ref.current?.focus(), []);
  return (
    <h1 ref={ref} tabIndex={-1}>
      Settings
    </h1>
  );
}

describe("a focused retry button which goes away", () => {
  // the move waits for the page to have had its turn
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const notice = (
    <ReadFailedNotice subject="settings" error={null} isRetrying={false} onRetry={() => {}} />
  );
  const retry = () => screen.getByRole("button", { name: "Retry" });

  test("leaves the focus on the main content", async () => {
    const { rerender } = render(<main>{notice}</main>);
    retry().focus();

    rerender(<main />);

    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  });

  test("leaves the focus where the page moves it", async () => {
    const { rerender } = render(<main>{notice}</main>);
    retry().focus();

    rerender(
      <main>
        <Heading />
      </main>,
    );
    await settle();

    expect(screen.getByRole("heading")).toHaveFocus();
  });

  test.each([
    ["was not focused", false, undefined],
    ["was in a dialog", true, "dialog"],
  ])("moves nothing when it %s", async (_case, isFocused, role) => {
    const { rerender } = render(
      <main>
        <div role={role}>{notice}</div>
      </main>,
    );
    if (isFocused) {
      retry().focus();
    }

    rerender(<main />);
    await settle();

    expect(document.body).toHaveFocus();
  });
});
