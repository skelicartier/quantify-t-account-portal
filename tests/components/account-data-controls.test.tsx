import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AccountDataControls } from "@/components/account/account-data-controls";
import {
  ACCOUNT_DELETION_CANCEL_CONFIRMATION,
  ACCOUNT_EXPORT_CONFIRMATION,
  INITIAL_ACCOUNT_EXPORT_DOWNLOAD_STATE,
  INITIAL_ACCOUNT_LIFECYCLE_STATE,
  type AccountExportDownloadState,
  type AccountLifecycleActionState,
} from "@/lib/account/lifecycle-input";
import { lifecycleRowsFingerprint } from "@/lib/account/lifecycle-rows";
import type { AccountApiAccountLifecycle } from "@/lib/admin/account-api";

const lifecycle: AccountApiAccountLifecycle = {
  ok: true,
  correlation_id: "qt-lifecycle",
  revision: "lifecycle-revision-123456",
  generated_at: "2026-09-06T01:00:00Z",
  export_queue: { job_limit: 50, returned: 1, per_user_limit: 10 },
  exports: [
    {
      id: "24000000-0000-4000-8000-000000000001",
      format: "json",
      status: "ready",
      requested_at: "2026-09-06T01:00:00Z",
      generated_at: "2026-09-06T01:01:00Z",
      expires_at: "2026-09-13T01:00:00Z",
      attempts: 1,
      max_attempts: 3,
      next_attempt_at: "",
      last_error: "",
      byte_count: 256,
      sections: ["profile", "sessions"],
      download: {
        available: true,
        private: true,
        encrypted: true,
        source_locked: true,
        content_type: "application/octet-stream",
        filename: "quantify-account-export-24000000-0000-4000-8000-000000000001.json.enc",
        expires_at: "2026-09-06T01:15:00Z",
        ttl_seconds: 900,
        byte_count: 256,
        sha256: "a".repeat(64),
        url: null,
      },
    },
  ],
  deletion: {
    active: {
      id: "25000000-0000-4000-8000-000000000001",
      status: "pending",
      requested_at: "2026-09-06T01:00:00Z",
      scheduled_delete_at: "2026-09-20T01:00:00Z",
      cancelled_at: "",
      completed_at: "",
      cooling_off_seconds: 1_209_600,
      can_cancel: true,
      legal_hold: false,
      hold_reason: "",
      cleanup: {
        sessions: "pending",
        storage: "pending",
        azure: "pending",
        auth: "pending",
        audit_tombstone: "pending",
      },
      attempts: 0,
      max_attempts: 3,
      next_attempt_at: "",
      last_error: "",
      hold: null,
      offline_desktop_cache_note: "not-remotely-deletable",
    },
    requests: [],
  },
};

function downloadAction(state: AccountExportDownloadState, formData: FormData) {
  void state;
  void formData;
  return Promise.resolve(INITIAL_ACCOUNT_EXPORT_DOWNLOAD_STATE);
}

function successAction(state: AccountLifecycleActionState, formData: FormData) {
  void state;
  void formData;
  return Promise.resolve({
    ...INITIAL_ACCOUNT_LIFECYCLE_STATE,
    status: "success" as const,
    message: "Done",
  });
}

it("renders private export and deletion state without URLs", async () => {
  render(
    <AccountDataControls
      lifecycle={lifecycle}
      requestExportAction={successAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );

  expect(screen.getByRole("heading", { name: "Data" })).toBeVisible();
  expect(screen.queryByText("Private descriptor ready")).not.toBeInTheDocument();
  expect(screen.getByText(/Status pending/u)).toBeVisible();
  expect(screen.queryByText(/https?:\/\//iu)).not.toBeInTheDocument();
});

it("submits export and cancellation forms with current revision", async () => {
  const user = userEvent.setup();
  const requestExportAction = vi.fn(successAction);
  const cancelDeletionAction = vi.fn(successAction);

  render(
    <AccountDataControls
      lifecycle={lifecycle}
      requestExportAction={requestExportAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={cancelDeletionAction}
      downloadExportAction={downloadAction}
    />,
  );

  const exportSection = screen.getByRole("heading", { name: "Account export" }).closest("section")!;
  await user.type(within(exportSection).getByLabelText(/current password/i), "pw");
  await user.type(
    within(exportSection).getByLabelText(/confirmation/i),
    ACCOUNT_EXPORT_CONFIRMATION,
  );
  await user.click(within(exportSection).getByRole("button", { name: /request export/i }));

  expect(requestExportAction).toHaveBeenCalled();
  const exportForm = requestExportAction.mock.calls[0]?.[1] as FormData;
  expect(exportForm.get("revision")).toBe(lifecycle.revision);
  expect(exportForm.get("ownRows")).toBe(lifecycleRowsFingerprint(lifecycle));
  expect(exportForm.get("confirmation")).toBe(ACCOUNT_EXPORT_CONFIRMATION);

  const deletionSection = screen
    .getByRole("heading", { name: "Controlled deletion" })
    .closest("section")!;
  await user.type(within(deletionSection).getByLabelText(/current password/i), "pw");
  await user.type(
    within(deletionSection).getByLabelText(/confirmation/i),
    ACCOUNT_DELETION_CANCEL_CONFIRMATION,
  );
  await user.click(within(deletionSection).getByRole("button", { name: /cancel deletion/i }));

  const cancelForm = cancelDeletionAction.mock.calls[0]?.[1] as FormData;
  expect(cancelForm.get("revision")).toBe(lifecycle.revision);
  expect(cancelForm.get("ownRows")).toBe(lifecycleRowsFingerprint(lifecycle));
  expect(cancelForm.get("requestId")).toBe(lifecycle.deletion.active!.id);
});

it("confirms a deletion request with what the erasure removes and what it keeps", async () => {
  const user = userEvent.setup();
  const requestDeletionAction = vi.fn(async () => ({
    ...INITIAL_ACCOUNT_LIFECYCLE_STATE,
    status: "success" as const,
    message: "Deletion request created.",
    erasure: {
      erased:
        "When the cooling-off period ends, every record this service holds about you is erased.",
      kept: ["A record that an erasure happened.", "Records the law requires us to keep."],
    },
  }));

  const { rerender } = render(
    <AccountDataControls
      lifecycle={{ ...lifecycle, deletion: { active: null, requests: [] } }}
      requestExportAction={successAction}
      requestDeletionAction={requestDeletionAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );

  const deletionSection = screen
    .getByRole("heading", { name: "Controlled deletion" })
    .closest("section")!;
  await user.type(within(deletionSection).getByLabelText(/current password/i), "pw");
  await user.type(within(deletionSection).getByLabelText(/confirmation/i), "DELETE MY ACCOUNT");
  await user.click(within(deletionSection).getByRole("button", { name: /request deletion/i }));
  await waitFor(() => expect(requestDeletionAction).toHaveBeenCalled());

  // The action revalidates the page, which then carries the request it made.
  rerender(
    <AccountDataControls
      lifecycle={lifecycle}
      requestExportAction={successAction}
      requestDeletionAction={requestDeletionAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );

  const confirmation = await screen.findByRole("status");
  expect(confirmation).toHaveTextContent("Deletion requested");
  expect(within(confirmation).getByRole("heading", { name: "What is erased" })).toBeVisible();
  expect(confirmation).toHaveTextContent("every record this service holds about you is erased");
  expect(within(confirmation).getByRole("heading", { name: "What is kept" })).toBeVisible();
  expect(within(confirmation).getAllByRole("listitem")).toHaveLength(2);
});

it("says a due deletion is waiting for the brokers to confirm their cancels, and stays cancellable", () => {
  const active = lifecycle.deletion.active!;
  const held = {
    ...active,
    status: "blocked" as const,
    can_cancel: true,
    cleanup: { ...active.cleanup, brokers: "held" as const },
    last_error: "waiting for the broker to confirm cancellation",
    next_attempt_at: "2026-09-20T01:15:00Z",
    hold: {
      code: "broker_cancellation",
      next_check_at: "2026-09-20T01:15:00Z",
      held_until: "2026-09-23T01:00:00Z",
    },
  };
  render(
    <AccountDataControls
      lifecycle={{ ...lifecycle, deletion: { active: held, requests: [held] } }}
      requestExportAction={successAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );

  const hold = screen.getByText("Deletion is waiting for your brokers").closest(".callout")!;
  expect(hold).toHaveClass("callout--attention");
  expect(hold).toHaveTextContent("every working order has been asked to cancel");
  expect(hold).toHaveTextContent("Next check");
  expect(hold).toHaveTextContent("the erasure goes ahead without that confirmation");
  expect(screen.getByRole("button", { name: /cancel deletion/i })).toBeEnabled();
  expect(screen.getByText("Waiting for brokers to confirm cancellation.")).toBeVisible();
});

it("reads the hold from its code, not from the wording of the last error", () => {
  const active = lifecycle.deletion.active!;
  const blocked = {
    ...active,
    status: "blocked" as const,
    last_error: "waiting for the broker to confirm cancellation",
    hold: null,
  };
  render(
    <AccountDataControls
      lifecycle={{ ...lifecycle, deletion: { active: blocked, requests: [blocked] } }}
      requestExportAction={successAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );

  expect(screen.queryByText("Deletion is waiting for your brokers")).toBeNull();
  expect(screen.getByText("Deletion has not completed")).toBeVisible();
});

function exportRow(
  index: number,
  status: AccountApiAccountLifecycle["exports"][number]["status"],
): AccountApiAccountLifecycle["exports"][number] {
  const base = lifecycle.exports[0]!;
  return {
    ...base,
    id: `24000000-0000-4000-8000-00000000000${index}`,
    status,
    download: { ...base.download, available: status === "ready" },
  };
}

it("counts only queued, retrying and ready exports against the limit, as the Account API does", () => {
  // Three failed rows and an expired one are history: the service lets this account ask again.
  const history = {
    ...lifecycle,
    export_queue: { job_limit: 200, returned: 5, per_user_limit: 3 },
    exports: [
      exportRow(1, "failed"),
      exportRow(2, "failed"),
      exportRow(3, "failed"),
      exportRow(4, "expired"),
      exportRow(5, "ready"),
    ],
  };
  const { unmount } = render(
    <AccountDataControls
      lifecycle={history}
      requestExportAction={successAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );
  expect(screen.getByRole("button", { name: /request export/i })).toBeEnabled();
  expect(screen.queryByText(/reached the export limit/iu)).toBeNull();
  unmount();

  const live = {
    ...history,
    exports: [exportRow(1, "queued"), exportRow(2, "retry"), exportRow(3, "ready")],
  };
  render(
    <AccountDataControls
      lifecycle={live}
      requestExportAction={successAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );
  expect(screen.getByRole("button", { name: /request export/i })).toBeDisabled();
  expect(screen.getByText(/reached the export limit/iu)).toBeVisible();
});

it("describes the export as a private JSON copy, never as an encrypted file the owner cannot open", () => {
  render(
    <AccountDataControls
      lifecycle={lifecycle}
      requestExportAction={successAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );
  const exportSection = screen.getByRole("heading", { name: "Account export" }).closest("section")!;
  // The service writes the export as plain JSON, so the page never calls it encrypted.
  expect(exportSection).toHaveTextContent("A private JSON copy of your account data");
  expect(exportSection).not.toHaveTextContent(/encrypted/iu);
});

it("says a cancelled deletion is cancelled, and stops saying it was requested", async () => {
  const user = userEvent.setup();
  const requestDeletionAction = vi.fn(async () => ({
    ...INITIAL_ACCOUNT_LIFECYCLE_STATE,
    status: "success" as const,
    message: "Deletion request created.",
  }));
  const cancelDeletionAction = vi.fn(async () => ({
    ...INITIAL_ACCOUNT_LIFECYCLE_STATE,
    status: "success" as const,
    message: "Deletion request cancelled.",
  }));
  const idle = { ...lifecycle, deletion: { active: null, requests: [] } };
  const props = {
    requestExportAction: successAction,
    requestDeletionAction,
    cancelDeletionAction,
    downloadExportAction: downloadAction,
  };
  const { rerender } = render(<AccountDataControls lifecycle={idle} {...props} />);

  const deletionSection = () =>
    screen.getByRole("heading", { name: "Controlled deletion" }).closest("section")!;
  await user.type(within(deletionSection()).getByLabelText(/current password/i), "pw");
  await user.type(within(deletionSection()).getByLabelText(/confirmation/i), "DELETE MY ACCOUNT");
  await user.click(within(deletionSection()).getByRole("button", { name: /request deletion/i }));
  await waitFor(() => expect(requestDeletionAction).toHaveBeenCalled());

  // Revalidation brings the pending request, and with it the cancel form.
  rerender(<AccountDataControls lifecycle={lifecycle} {...props} />);
  expect(await screen.findByText("Deletion requested")).toBeVisible();

  await user.type(within(deletionSection()).getByLabelText(/current password/i), "pw");
  await user.type(
    within(deletionSection()).getByLabelText(/confirmation/i),
    ACCOUNT_DELETION_CANCEL_CONFIRMATION,
  );
  await user.click(within(deletionSection()).getByRole("button", { name: /cancel deletion/i }));
  await waitFor(() => expect(cancelDeletionAction).toHaveBeenCalled());

  // Revalidation brings no active request: the cancel form is gone, and so must be the
  // statement that the account is scheduled for deletion.
  rerender(<AccountDataControls lifecycle={idle} {...props} />);
  expect(await screen.findByText("Deletion request cancelled.")).toBeVisible();
  expect(screen.queryByText("Deletion requested")).toBeNull();
  expect(screen.getByRole("button", { name: /request deletion/i })).toBeEnabled();
});

it("tells the person who can finish a deletion that has stopped with no further attempt", () => {
  const active = lifecycle.deletion.active!;
  const stuck = {
    ...active,
    status: "failed" as const,
    can_cancel: false,
    attempts: 3,
    last_error: "deletion cleanup unavailable",
    next_attempt_at: "",
    hold: null,
  };
  render(
    <AccountDataControls
      lifecycle={{ ...lifecycle, deletion: { active: stuck, requests: [stuck] } }}
      requestExportAction={successAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );

  const callout = screen.getByText("Deletion has not completed").closest(".callout")!;
  expect(callout).toHaveTextContent("Deletion cleanup unavailable.");
  expect(callout).toHaveTextContent(/our team has to complete or release it/iu);
  expect(callout).toHaveTextContent("Chat with Support");
  expect(callout).not.toHaveTextContent("It will be tried again.");
  expect(callout).not.toHaveTextContent("Next check");
});

it("keeps saying a failed deletion is tried again while another attempt is due", () => {
  const active = lifecycle.deletion.active!;
  const retrying = {
    ...active,
    status: "failed" as const,
    last_error: "",
    next_attempt_at: "2026-09-20T02:00:00Z",
    hold: null,
  };
  render(
    <AccountDataControls
      lifecycle={{ ...lifecycle, deletion: { active: retrying, requests: [retrying] } }}
      requestExportAction={successAction}
      requestDeletionAction={successAction}
      cancelDeletionAction={successAction}
      downloadExportAction={downloadAction}
    />,
  );

  const callout = screen.getByText("Deletion has not completed").closest(".callout")!;
  expect(callout).toHaveTextContent("It will be tried again.");
  expect(callout).toHaveTextContent("Next check");
  expect(callout).not.toHaveTextContent(/our team/iu);
});

describe("a ready export", () => {
  it("can be downloaded from its row: the form names only the export", async () => {
    const user = userEvent.setup();
    const download = vi.fn(downloadAction);
    render(
      <AccountDataControls
        lifecycle={lifecycle}
        requestExportAction={successAction}
        requestDeletionAction={successAction}
        cancelDeletionAction={successAction}
        downloadExportAction={download}
      />,
    );

    const table = screen.getByRole("table", { name: "Exports" });
    const button = within(table).getByRole("button", { name: "Download" });
    const fields = [...button.closest("form")!.querySelectorAll("input")].map((input) => [
      input.name,
      input.value,
    ]);
    expect(fields).toEqual([["exportId", "24000000-0000-4000-8000-000000000001"]]);

    await user.click(button);
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download.mock.calls[0]![1].get("exportId")).toBe("24000000-0000-4000-8000-000000000001");
  });

  it("offers no download for an export that is not ready", () => {
    render(
      <AccountDataControls
        lifecycle={{
          ...lifecycle,
          exports: [exportRow(1, "queued"), exportRow(2, "failed"), exportRow(3, "expired")],
        }}
        requestExportAction={successAction}
        requestDeletionAction={successAction}
        cancelDeletionAction={successAction}
        downloadExportAction={downloadAction}
      />,
    );

    const table = screen.getByRole("table", { name: "Exports" });
    expect(within(table).queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
  });

  it("says why a download could not start", async () => {
    const user = userEvent.setup();
    render(
      <AccountDataControls
        lifecycle={lifecycle}
        requestExportAction={successAction}
        requestDeletionAction={successAction}
        cancelDeletionAction={successAction}
        downloadExportAction={async () => ({
          status: "error",
          message: "That export has expired. Request a new one.",
        })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Download" }));

    expect(await screen.findByText("That export has expired. Request a new one.")).toBeVisible();
  });
});
