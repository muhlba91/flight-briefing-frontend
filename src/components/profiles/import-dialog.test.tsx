import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  return render(
    <QueryClientProvider client={queryClient}>
      <Toaster>
        <ImportProfileDialog open={true} onClose={vi.fn()} onImported={vi.fn()} />
      </Toaster>
    </QueryClientProvider>,
  );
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

  test("clears previous import outcome and generic error banners when document text is edited", async () => {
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
      .mockResolvedValueOnce(jsonResponse(acceptedResponse, 201))
      .mockResolvedValueOnce(jsonResponse(rejectedResponse, 422))
      .mockResolvedValueOnce(jsonResponse({ message: "Upstream import failure" }, 500));

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: fetchMock,
    });

    renderImportDialog();

    const dialog = screen.getByRole("dialog", { name: "Import Profile YAML / JSON" });
    const textarea = within(dialog).getByLabelText("Document text");
    const importButton = within(dialog).getByRole("button", { name: "Validate and import" });

    await user.type(textarea, "format_version: 1");
    await user.click(importButton);

    await waitFor(() => {
      expect(within(dialog).getByText("Import accepted")).toBeInTheDocument();
    });
    expect(within(dialog).getByText("sha256: abcdef123456")).toBeInTheDocument();

    await user.type(textarea, "\nkind: aircraft_type");
    expect(within(dialog).queryByText("Import accepted")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("sha256: abcdef123456")).not.toBeInTheDocument();

    await user.click(importButton);
    await waitFor(() => {
      expect(within(dialog).getByText("Import rejected")).toBeInTheDocument();
    });

    await user.type(textarea, "\ncode: PA-28-TST");
    expect(within(dialog).queryByText("Import rejected")).not.toBeInTheDocument();

    await user.click(importButton);
    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Upstream import failure");
    });

    await user.type(textarea, "\nname: Test");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });
});
