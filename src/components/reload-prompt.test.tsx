import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ReloadPrompt } from "@/components/reload-prompt";
import { Toaster } from "@/components/ui/toast";

const sw = vi.hoisted(() => ({ needRefresh: false, update: vi.fn(async () => undefined) }));

vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW: () => ({
    needRefresh: [sw.needRefresh, vi.fn()],
    updateServiceWorker: sw.update,
  }),
}));

const hour = 60 * 60 * 1000;
const registration = { waiting: null as object | null, update: vi.fn(async () => undefined) };
const reload = vi.fn();
let visibility: DocumentVisibilityState;

beforeEach(() => {
  vi.useFakeTimers();
  sw.needRefresh = false;
  registration.waiting = null;
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.stubGlobal("location", { reload });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { getRegistration: async () => registration },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

const app = () => (
  <Toaster>
    <ReloadPrompt />
  </Toaster>
);

async function mount() {
  const view = render(app());
  await act(() => vi.advanceTimersByTimeAsync(0));
  return view;
}

const wait = (time: number) => act(() => vi.advanceTimersByTimeAsync(time));

test("looks for a new version every hour until unmounted", async () => {
  const view = await mount();
  await wait(hour - 1);
  expect(registration.update).not.toHaveBeenCalled();
  await wait(1);
  expect(registration.update).toHaveBeenCalledTimes(1);
  await wait(hour);
  expect(registration.update).toHaveBeenCalledTimes(2);

  view.unmount();
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(hour);
  expect(registration.update).toHaveBeenCalledTimes(2);
});

test("looks for a new version when the app becomes visible, not when hidden", async () => {
  await mount();
  visibility = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(hour);
  expect(registration.update).not.toHaveBeenCalled();

  visibility = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(0);
  expect(registration.update).toHaveBeenCalledTimes(1);
});

test("shows no toast without a new version", async () => {
  await mount();
  expect(screen.queryByText("New version available")).toBeNull();
});

async function pressReload() {
  const view = await mount();
  // the new version shows up later: the toaster listens only once it is mounted
  sw.needRefresh = true;
  view.rerender(app());
  await wait(0);
  expect(screen.getAllByText("New version available").length).toBeGreaterThan(0);
  fireEvent.click(screen.getByText("Reload"));
  await wait(0);
}

test("Reload activates the waiting worker", async () => {
  registration.waiting = {};
  await pressReload();
  expect(sw.update).toHaveBeenCalledWith(true);
  expect(reload).not.toHaveBeenCalled();
});

test("Reload reloads the page without a waiting worker", async () => {
  await pressReload();
  expect(reload).toHaveBeenCalledTimes(1);
  expect(sw.update).not.toHaveBeenCalled();
});
