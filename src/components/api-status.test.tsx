import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { client } from "@/api/client.gen";
import { ApiStatus } from "@/components/api-status";

afterEach(cleanup);

function respond(status: number, body: unknown) {
  client.setConfig({
    baseUrl: "http://localhost",
    fetch: vi.fn(async () => Response.json(body, { status })),
  });
}

test("shows ok when the api answers", async () => {
  respond(200, { status: "ok" });
  render(<ApiStatus />);
  expect(await screen.findByText("ok")).toBeDefined();
});

test("never shows ok on an error response", async () => {
  respond(500, { status: "ok" });
  render(<ApiStatus />);
  expect(await screen.findByText("unreachable")).toBeDefined();
});
