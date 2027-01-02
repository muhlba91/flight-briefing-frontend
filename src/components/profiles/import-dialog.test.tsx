import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { ImportResponse } from "@/api";
import { client } from "@/api/client.gen";
import { ImportProfileDialog, MAX_IMPORT_BYTES } from "@/components/profiles/import-dialog";
import { Toaster } from "@/components/ui/toast";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderImportDialog() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const onClose = vi.fn<() => void>();
  const onImported = vi.fn<(response: ImportResponse) => void>();

  const view = render(
    <QueryClientProvider client={queryClient}>
      <Toaster>
        <ImportProfileDialog
          open={true}
          onClose={onClose}
          onImported={onImported}
          onReload={() => undefined}
        />
      </Toaster>
    </QueryClientProvider>,
  );

  return { ...view, onClose, onImported };
}

describe("ImportProfileDialog file handling", () => {
  test("clears previously loaded document and disables import when a second file exceeds 1 MiB", async () => {
    renderImportDialog();

    const dialog = screen.getByRole("dialog", { name: "Import Profile YAML / JSON" });
    const fileInput = within(dialog).getByLabelText("Upload YAML / JSON file");
    const textarea = within(dialog).getByLabelText("Document text");
    const importButton = within(dialog).getByRole("button", { name: "Validate and import" });

    const validFile = new File(["format_version: 1\nkind: aircraft_type\n"], "valid.yaml", {
      type: "text/yaml",
    });
    fireEvent.change(fileInput, { target: { files: [validFile] } });

    await waitFor(() => {
      expect(textarea).toHaveValue("format_version: 1\nkind: aircraft_type\n");
    });
    expect(importButton).toBeEnabled();

    const oversizedFile = new File(["x".repeat(MAX_IMPORT_BYTES + 1)], "oversized.yaml", {
      type: "text/yaml",
    });
    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });

    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(/1 MiB/i);
    });
    expect(textarea).toHaveValue("");
    expect(within(dialog).queryByText("Loaded valid.yaml")).not.toBeInTheDocument();
    expect(importButton).toBeDisabled();
  });

  test("rejects invalid UTF-8 bytes, clears loaded document, and disables import", async () => {
    renderImportDialog();

    const dialog = screen.getByRole("dialog", { name: "Import Profile YAML / JSON" });
    const fileInput = within(dialog).getByLabelText("Upload YAML / JSON file");
    const textarea = within(dialog).getByLabelText("Document text");
    const importButton = within(dialog).getByRole("button", { name: "Validate and import" });

    const validFile = new File(["format_version: 1\nkind: pilot\n"], "pilot.yaml", {
      type: "text/yaml",
    });
    fireEvent.change(fileInput, { target: { files: [validFile] } });

    await waitFor(() => {
      expect(textarea).toHaveValue("format_version: 1\nkind: pilot\n");
    });

    const invalidUtf8 = new File([new Uint8Array([0xff, 0xfe, 0x80])], "bad-utf8.yaml", {
      type: "text/yaml",
    });
    fireEvent.change(fileInput, { target: { files: [invalidUtf8] } });

    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(/UTF-8/i);
    });
    expect(textarea).toHaveValue("");
    expect(within(dialog).queryByText("Loaded pilot.yaml")).not.toBeInTheDocument();
    expect(importButton).toBeDisabled();
  });
});

describe("ImportProfileDialog outcome reset on edit", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("closes automatically on accepted import and passes response to onImported", async () => {
    const user = userEvent.setup();
    const acceptedResponse: ImportResponse = {
      import_id: "imp-1",
      kind: "aircraft_type",
      result: "ok",
      file_sha256: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
      messages: [],
      revision: {
        id: "rev-1",
        entity_id: "type-1",
        rev_no: 1,
        data_hash: "hash-1",
        status: "unverified",
        confirmed_at: null,
      },
      diff_from_previous: [],
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(jsonResponse(acceptedResponse, 201)),
    });

    const { onClose, onImported } = renderImportDialog();

    const dialog = screen.getByRole("dialog", { name: "Import Profile YAML / JSON" });
    await user.type(within(dialog).getByLabelText("Document text"), "format_version: 1");
    await user.click(within(dialog).getByRole("button", { name: "Validate and import" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(onImported).toHaveBeenCalledWith(acceptedResponse);
  });

  test("keeps dialog open on rejected import or error and clears banners when document text is edited", async () => {
    const user = userEvent.setup();
    const rejectedResponse: ImportResponse = {
      import_id: "imp-2",
      kind: "aircraft_type",
      result: "rejected",
      file_sha256: "123456abcdef7890abcdef1234567890abcdef1234567890abcdef1234567890",
      messages: [
        {
          severity: "error",
          code: "invalid_mtow",
          field: "limitations.mtow_kg",
          message: "MTOW must be positive.",
        },
      ],
      diff_from_previous: [],
    };

    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(rejectedResponse, 422))
      .mockResolvedValueOnce(jsonResponse({ message: "Upstream import failure" }, 500));

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: fetchMock,
    });

    const { onClose, onImported } = renderImportDialog();

    const dialog = screen.getByRole("dialog", { name: "Import Profile YAML / JSON" });
    const textarea = within(dialog).getByLabelText("Document text");
    const importButton = within(dialog).getByRole("button", { name: "Validate and import" });

    await user.type(textarea, "format_version: 1");
    await user.click(importButton);
    await waitFor(() => {
      expect(within(dialog).getByText("Import rejected")).toBeInTheDocument();
    });
    expect(within(dialog).getByText("sha256: 123456abcdef")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onImported).not.toHaveBeenCalled();

    await user.type(textarea, "\ncode: PA-28-TST");
    expect(within(dialog).queryByText("Import rejected")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("sha256: 123456abcdef")).not.toBeInTheDocument();

    await user.click(importButton);
    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Upstream import failure");
    });
    expect(onClose).not.toHaveBeenCalled();

    await user.type(textarea, "\nname: Test");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  test("handles rejected ImportResponse payloads with nullable import_id and kind", async () => {
    const user = userEvent.setup();
    const rejectedWithoutIds = {
      import_id: null,
      kind: null,
      result: "rejected",
      file_sha256: "999999abcdef7890abcdef1234567890abcdef1234567890abcdef1234567890",
      messages: [
        {
          severity: "error",
          code: "invalid_yaml",
          field: null,
          message: "YAML syntax error on line 1.",
        },
      ],
      diff_from_previous: [],
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse(rejectedWithoutIds, 422)),
    });

    renderImportDialog();

    const dialog = screen.getByRole("dialog", { name: "Import Profile YAML / JSON" });
    await user.type(within(dialog).getByLabelText("Document text"), "bad: yaml");
    await user.click(within(dialog).getByRole("button", { name: "Validate and import" }));

    await waitFor(() => {
      expect(within(dialog).getByText("Import rejected")).toBeInTheDocument();
    });
    expect(within(dialog).getByText("YAML syntax error on line 1.")).toBeInTheDocument();
  });
});

describe("an import which fails after the dialog was left", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("is reported", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let answer: (response: Response) => void = () => {};
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    client.setConfig({ baseUrl: window.location.origin, fetch });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const view = (isOpen: boolean) => (
      <QueryClientProvider client={queryClient}>
        <Toaster>
          {isOpen ? (
            <ImportProfileDialog
              open={true}
              onClose={vi.fn()}
              onImported={vi.fn()}
              onReload={vi.fn()}
            />
          ) : null}
        </Toaster>
      </QueryClientProvider>
    );
    const { rerender } = render(view(true));
    fireEvent.change(screen.getByLabelText("Document text"), {
      target: { value: "kind: aircraft_type\n" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Validate and import" }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    rerender(view(false));

    await act(async () => answer(jsonResponse({ message: "no" }, 500)));

    expect(
      await screen.findByText("Could not import the pasted document. Import it again."),
    ).toBeInTheDocument();
  });
});

describe("ImportProfileDialog messages", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  });

  const answer = (result: "ok" | "rejected"): ImportResponse => ({
    result,
    kind: "aircraft_type",
    file_sha256: "0123456789abcdef",
    messages: [],
    diff_from_previous: [],
  });

  async function send(response: ImportResponse) {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse(response)),
    });
    const view = renderImportDialog();
    fireEvent.change(screen.getByLabelText("Document text"), { target: { value: "a: 1" } });
    await userEvent.click(screen.getByRole("button", { name: "Validate and import" }));
    return view;
  }

  test("says that the file is being read", () => {
    renderImportDialog();
    const file = new File(["a: 1"], "a.yaml");
    vi.spyOn(file, "arrayBuffer").mockReturnValue(new Promise(() => {}));

    fireEvent.change(screen.getByLabelText("Upload YAML / JSON file"), {
      target: { files: [file] },
    });

    expect(screen.getByRole("status")).toHaveTextContent("Reading file...");
  });

  test("sums up a rejected file above the buttons and shows the errors on request", async () => {
    const error = { severity: "error", code: "x", message: "of the backend" } as const;
    await send({ ...answer("rejected"), messages: [error, error] });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Import rejected: 2 errors, nothing was saved.");
    expect(alert.closest('[data-slot="dialog-body"]')).toBeNull();
    await userEvent.click(within(alert).getByRole("button", { name: "Show the errors" }));

    expect(document.activeElement).toHaveTextContent("sha256: 0123456789ab");
    expect(screen.queryByRole("button", { name: "Show the errors" })).not.toBeInTheDocument();
  });

  test("names what was imported", async () => {
    await send(answer("ok"));

    expect(await screen.findByText("Imported aircraft type")).toBeInTheDocument();
  });

  test("announces a rejected import, which another kind clears", async () => {
    await send(answer("rejected"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Import rejected");

    await userEvent.click(screen.getByRole("combobox", { name: "Import kind" }));
    await userEvent.click(await screen.findByRole("option", { name: "Personal minima" }));

    expect(screen.queryByText("Import rejected")).not.toBeInTheDocument();
  });
});
