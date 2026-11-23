import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminEmailManager } from "@/components/admin/admin-email-manager";
import { AdminNotificationManager } from "@/components/admin/admin-notification-manager";
import { AdminReleaseManager } from "@/components/admin/admin-release-manager";
import { AdminStaffRoleForm } from "@/components/admin/admin-staff-role-form";
import { AdminSupportManageForm } from "@/components/admin/admin-support-manage-form";
import { AdminSupportReplyForm } from "@/components/admin/admin-support-reply-form";
import { AdminUserAccessForm } from "@/components/admin/admin-user-access-form";
import { AdminUserRoleForm } from "@/components/admin/admin-user-role-form";
import type { AccountApiAdminNotificationEmailQueue } from "@/lib/admin/account-api";
import type { ReleaseCatalogue } from "@/lib/admin/release-api";
import type { AdminStaffActionState } from "@/lib/admin/staff-input";
import type { AdminSupportActionState } from "@/lib/admin/support-input";
import type { AdminUserAccessState } from "@/lib/admin/user-access";
import type { AdminUserRoleState } from "@/lib/admin/user-role";
import type { NotificationEmailActionState } from "@/lib/notifications/email-input";
import type { ReleaseActionState } from "@/lib/releases/release-input";
import { notificationDocument } from "../fixtures/notifications";

/**
 * React 19 calls `form.reset()` after every function action, on a refusal as much as on a
 * success. A controlled select is then put back to its default option while the state
 * behind it keeps the operator's choice, so the label, the hint and the button describe
 * one role and the next press sends another. These tests render under a client render
 * (no server markup), which is where the select falls back to its FIRST option.
 */

const ACCOUNT_A = "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66";
const ACCOUNT_B = "8f6a0d22-3b4c-4d6e-9f0a-1b2c3d4e5f77";

describe("AdminStaffRoleForm after a submit", () => {
  it("keeps the chosen role, the id and the reason when the action refuses", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminStaffActionState, data: FormData) => {
      submissions.push(data);
      return {
        status: "error" as const,
        message: "That account could not be identified. Paste the account id again.",
        userId: "",
      };
    });

    render(<AdminStaffRoleForm action={action} />);
    await user.type(screen.getByRole("textbox", { name: "Account id" }), ACCOUNT_A);
    await user.selectOptions(screen.getByRole("combobox", { name: "Role" }), "user");
    await user.type(screen.getByRole("textbox", { name: "Why" }), "Leaving the desk.");
    await user.click(screen.getByRole("checkbox", { name: /i understand/i }));
    await user.click(screen.getByRole("button", { name: "Remove access" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be identified/i);

    // What is on screen is what the next press sends.
    expect(screen.getByRole("combobox", { name: "Role" })).toHaveValue("user");
    expect(screen.getByRole("textbox", { name: "Account id" })).toHaveValue(ACCOUNT_A);
    expect(screen.getByRole("textbox", { name: "Why" })).toHaveValue("Leaving the desk.");
    expect(screen.getByRole("button", { name: "Remove access" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Remove access" }));
    await waitFor(() => expect(submissions).toHaveLength(2));
    expect(submissions[1]?.get("role")).toBe("user");
    expect(submissions[1]?.get("userId")).toBe(ACCOUNT_A);
  });

  it("clears the form after a success and puts the role back in step with the select", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminStaffActionState, data: FormData) => {
      submissions.push(data);
      return { status: "success" as const, message: "Staff access removed.", userId: ACCOUNT_A };
    });

    render(<AdminStaffRoleForm action={action} />);
    await user.type(screen.getByRole("textbox", { name: "Account id" }), ACCOUNT_A);
    await user.selectOptions(screen.getByRole("combobox", { name: "Role" }), "user");
    await user.type(screen.getByRole("textbox", { name: "Why" }), "Leaving the desk.");
    await user.click(screen.getByRole("checkbox", { name: /i understand/i }));
    await user.click(screen.getByRole("button", { name: "Remove access" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Staff access removed.");

    expect(screen.getByRole("textbox", { name: "Account id" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Why" })).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: /i understand/i })).not.toBeChecked();
    // The select shows the default role, and the button says what that role does.
    expect(screen.getByRole("combobox", { name: "Role" })).toHaveValue("support");
    expect(screen.queryByRole("button", { name: "Remove access" })).not.toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Account id" }), ACCOUNT_B);
    await user.type(screen.getByRole("textbox", { name: "Why" }), "Joining the desk.");
    await user.click(screen.getByRole("checkbox", { name: /i understand/i }));
    await user.click(screen.getByRole("button", { name: "Grant access" }));
    await waitFor(() => expect(submissions).toHaveLength(2));
    expect(submissions[1]?.get("role")).toBe("support");
  });
});

describe("AdminUserRoleForm after a submit", () => {
  it("keeps the chosen role on screen and in the next submission when the action refuses", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminUserRoleState, data: FormData) => {
      submissions.push(data);
      return {
        status: "error" as const,
        message: "Role changes are temporarily unavailable.",
      };
    });

    render(<AdminUserRoleForm userId={ACCOUNT_A} currentRole="user" action={action} />);
    await user.selectOptions(screen.getByRole("combobox", { name: "Role" }), "auditor");
    await user.click(screen.getByRole("checkbox", { name: /i understand/i }));
    await user.click(screen.getByRole("button", { name: "Change role" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/temporarily unavailable/i);

    expect(screen.getByRole("combobox", { name: "Role" })).toHaveValue("auditor");
    await user.click(screen.getByRole("button", { name: "Change role" }));
    await waitFor(() => expect(submissions).toHaveLength(2));
    expect(submissions[1]?.get("role")).toBe("auditor");
  });
});

describe("AdminSupportManageForm after a submit", () => {
  it("keeps the status and priority selects in step with what will be sent after a refusal", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminSupportActionState, data: FormData) => {
      submissions.push(data);
      return { status: "error" as const, message: "The support desk is unavailable." };
    });

    render(
      <AdminSupportManageForm
        conversationId="c-1"
        assigneeId=""
        status="open"
        priority="normal"
        action={action}
      />,
    );
    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "pending");
    await user.selectOptions(screen.getByRole("combobox", { name: "Priority" }), "urgent");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/unavailable/i);

    expect(screen.getByRole("combobox", { name: "Status" })).toHaveValue("pending");
    expect(screen.getByRole("combobox", { name: "Priority" })).toHaveValue("urgent");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submissions).toHaveLength(2));
    expect(submissions[1]?.get("status")).toBe("pending");
    expect(submissions[1]?.get("priority")).toBe("urgent");
  });
});

describe("AdminSupportReplyForm after a submit", () => {
  const REPLY = "Thanks for the report. The fix ships tonight; restart the app tomorrow.";

  it("keeps the reply in the box when it could not be sent, as the message says", async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => ({
      status: "error" as const,
      message: "The support desk is unreachable right now. Nothing was sent.",
    }));

    render(<AdminSupportReplyForm conversationId="c-1" action={action} />);
    const box = screen.getByRole("textbox", { name: "Reply to the customer" });
    await user.type(box, REPLY);
    await user.click(screen.getByRole("button", { name: "Send reply" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/still in the box/i);
    expect(box).toHaveValue(REPLY);
  });

  it("empties the box once the reply is sent", async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => ({
      status: "success" as const,
      message: "Sent. The customer sees it in the app and here.",
    }));

    render(<AdminSupportReplyForm conversationId="c-1" action={action} />);
    await user.type(screen.getByRole("textbox", { name: "Reply to the customer" }), REPLY);
    await user.click(screen.getByRole("button", { name: "Send reply" }));

    expect(await screen.findByRole("status")).toHaveTextContent(/^Sent\./);
    expect(screen.getByRole("textbox", { name: "Reply to the customer" })).toHaveValue("");
  });
});

describe("AdminUserAccessForm after a submit", () => {
  it("keeps the decline reason when the decision is refused, and sends the button pressed", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminUserAccessState, data: FormData) => {
      submissions.push(data);
      return { status: "error" as const, message: "Access decisions are unavailable right now." };
    });

    render(<AdminUserAccessForm userId={ACCOUNT_A} current="pending" action={action} />);
    const reason = screen.getByRole("textbox", { name: "Reason" });
    await user.type(reason, "Company email could not be verified.");
    await user.click(screen.getByRole("button", { name: "Decline" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(reason).toHaveValue("Company email could not be verified.");
    expect(submissions[0]?.get("decision")).toBe("declined");
    expect(submissions[0]?.get("reason")).toBe("Company email could not be verified.");
  });
});

describe("AdminSupportManageForm across a live refresh", () => {
  const AGENT_B = "9a7b1e33-4c5d-4e6f-8a0b-2c3d4e5f6a88";

  it("follows another agent's change and sends only the field this operator touched", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminSupportActionState, data: FormData) => {
      submissions.push(data);
      return { status: "success" as const, message: "Queue updated." };
    });
    const props = { conversationId: "c-1", action };

    const { rerender } = render(
      <AdminSupportManageForm {...props} assigneeId="" status="open" priority="normal" />,
    );
    // Agent B picks the thread up and marks it pending; the page's refresh brings that in.
    rerender(
      <AdminSupportManageForm {...props} assigneeId={AGENT_B} status="pending" priority="normal" />,
    );

    expect(screen.getByRole("textbox", { name: "Assign to" })).toHaveValue(AGENT_B);
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveValue("pending");
    // Nothing has been touched here, so there is nothing to save.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await user.selectOptions(screen.getByRole("combobox", { name: "Priority" }), "urgent");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submissions).toHaveLength(1));

    expect(submissions[0]?.get("priority")).toBe("urgent");
    expect(submissions[0]?.has("assigneeId")).toBe(false);
    expect(submissions[0]?.has("status")).toBe(false);
  });

  it("keeps a change the operator made when the refresh moves the same field", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminSupportActionState, data: FormData) => {
      submissions.push(data);
      return { status: "success" as const, message: "Queue updated." };
    });
    const props = { conversationId: "c-1", action };

    const { rerender } = render(
      <AdminSupportManageForm {...props} assigneeId="" status="open" priority="normal" />,
    );
    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "resolved");
    rerender(
      <AdminSupportManageForm {...props} assigneeId={AGENT_B} status="pending" priority="normal" />,
    );

    expect(screen.getByRole("combobox", { name: "Status" })).toHaveValue("resolved");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(submissions[0]?.get("status")).toBe("resolved");
    expect(submissions[0]?.has("assigneeId")).toBe(false);
  });

  it("still hands a conversation back to the queue when the assignee is emptied", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminSupportActionState, data: FormData) => {
      submissions.push(data);
      return { status: "success" as const, message: "Queue updated." };
    });

    render(
      <AdminSupportManageForm
        conversationId="c-1"
        assigneeId={AGENT_B}
        status="open"
        priority="normal"
        action={action}
      />,
    );
    await user.clear(screen.getByRole("textbox", { name: "Assign to" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(submissions[0]?.has("assigneeId")).toBe(true);
    expect(submissions[0]?.get("assigneeId")).toBe("");
  });
});

describe("AdminEmailManager after a submit", () => {
  const queue: AccountApiAdminNotificationEmailQueue = {
    ok: true,
    correlation_id: "qt-email-queue",
    revision: "email-queue-revision-123456",
    generated_at: "2026-09-05T01:00:00Z",
    quota: { daily_limit: 25, queued_24h: 0, queue_limit: 500 },
    jobs: [],
  };

  async function compose(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByRole("textbox", { name: "Subject" }), "Scheduled maintenance");
    await user.type(screen.getByRole("textbox", { name: "Body" }), "Tonight from 22:00 UTC.");
    await user.selectOptions(screen.getByRole("combobox", { name: "Recipients" }), "active");
  }

  it("clears the composer once the email is queued, so a second press cannot send it again", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: NotificationEmailActionState, data: FormData) => {
      submissions.push(data);
      return { status: "success" as const, message: "Email queued." };
    });

    render(<AdminEmailManager queue={queue} action={action} />);
    await compose(user);
    await user.click(screen.getByRole("button", { name: "Queue email" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Email queued.");

    expect(screen.getByRole("textbox", { name: "Subject" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Body" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Recipients" })).toHaveValue("all");

    // The next email is a new compose, with a key of its own.
    await compose(user);
    await user.click(screen.getByRole("button", { name: "Queue email" }));
    await waitFor(() => expect(submissions).toHaveLength(2));
    const first = submissions[0]?.get("composeKey");
    const second = submissions[1]?.get("composeKey");
    expect(first).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second).not.toBe(first);
  });

  it("keeps the draft, its recipients and its key after a refusal", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: NotificationEmailActionState, data: FormData) => {
      submissions.push(data);
      return { status: "error" as const, message: "Email could not be queued." };
    });

    render(<AdminEmailManager queue={queue} action={action} />);
    await compose(user);
    await user.click(screen.getByRole("button", { name: "Queue email" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    expect(screen.getByRole("textbox", { name: "Subject" })).toHaveValue("Scheduled maintenance");
    expect(screen.getByRole("combobox", { name: "Recipients" })).toHaveValue("active");
    await user.click(screen.getByRole("button", { name: "Queue email" }));
    await waitFor(() => expect(submissions).toHaveLength(2));
    // A retry of the same draft is the same request, so the service can answer it once.
    expect(submissions[1]?.get("composeKey")).toBe(submissions[0]?.get("composeKey"));
    expect(JSON.parse(String(submissions[1]?.get("email")))).toMatchObject({
      subject: "Scheduled maintenance",
      target: { mode: "active" },
    });
  });
});

describe("Admin schedule fields labelled UTC", () => {
  it("queues an email typed for 09:00 under Schedule (UTC) at 09:00 UTC", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: NotificationEmailActionState, data: FormData) => {
      submissions.push(data);
      return { status: "error" as const, message: "Email could not be queued." };
    });
    render(
      <AdminEmailManager
        queue={{
          ok: true,
          correlation_id: "qt-email-queue",
          revision: "email-queue-revision-123456",
          generated_at: "2026-09-05T01:00:00Z",
          quota: { daily_limit: 25, queued_24h: 0, queue_limit: 500 },
          jobs: [],
        }}
        action={action}
      />,
    );
    await user.type(screen.getByRole("textbox", { name: "Subject" }), "Maintenance");
    await user.type(screen.getByRole("textbox", { name: "Body" }), "Tonight.");
    const schedule = screen.getByLabelText("Schedule (UTC)");
    fireEvent.change(schedule, { target: { value: "2026-11-24T09:00" } });
    expect(schedule).toHaveValue("2026-11-24T09:00");
    await user.click(screen.getByRole("button", { name: "Queue email" }));
    await waitFor(() => expect(submissions).toHaveLength(1));

    expect(JSON.parse(String(submissions[0]?.get("email"))).scheduled_at).toBe(
      "2026-11-24T09:00:00.000Z",
    );
  });

  it("shows a notice's stored start and expiry as UTC in fields labelled UTC", async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => ({ status: "error" as const, message: "Reload." }));
    render(
      <AdminNotificationManager
        document={{
          ...notificationDocument,
          notifications: [
            {
              ...notificationDocument.notifications[0]!,
              starts_at: "2026-11-24T10:00:00.000Z",
              expires_at: "2026-11-24T18:00:00.000Z",
            },
          ],
        }}
        action={action}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Edit Scheduled maintenance" }));
    expect(screen.getByLabelText("Starts (UTC)")).toHaveValue("2026-11-24T10:00");
    expect(screen.getByLabelText("Expires (UTC)")).toHaveValue("2026-11-24T18:00");

    fireEvent.change(screen.getByLabelText("Expires (UTC)"), {
      target: { value: "2026-11-24T20:30" },
    });
    await user.click(screen.getByRole("button", { name: "Save notification" }));
    await waitFor(() => expect(action).toHaveBeenCalled());
    const data = action.mock.calls[0] as unknown as [unknown, FormData];
    expect(JSON.parse(String(data[1].get("notification")))).toMatchObject({
      starts_at: "2026-11-24T10:00:00.000Z",
      expires_at: "2026-11-24T20:30:00.000Z",
    });
  });
});

describe("AdminReleaseManager publish form after a submit", () => {
  const catalogue: ReleaseCatalogue = {
    signingConfigured: true,
    currentVersion: "1.3.0",
    entries: [],
    manifests: {},
  };

  it("keeps every field, and the Require box as it reads, when a publish is refused", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const publish = vi.fn(async (_state: ReleaseActionState, data: FormData) => {
      submissions.push(data);
      return {
        status: "error" as const,
        message: "Every platform URL needs its SHA-256 checksum.",
      };
    });

    render(
      <AdminReleaseManager
        catalogue={catalogue}
        publish={publish}
        rollback={vi.fn()}
        setDisabled={vi.fn()}
      />,
    );
    await user.type(screen.getByRole("textbox", { name: "Version" }), "1.4.0");
    await user.type(screen.getByRole("textbox", { name: "Description" }), "Faster charts.");
    await user.type(
      screen.getByRole("textbox", { name: "Download page" }),
      "https://www.quantifyterminal.com/download",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Windows installer" }),
      "https://releases.example.test/qt-1.4.0.exe",
    );
    await user.type(screen.getByRole("textbox", { name: "Windows installer SHA-256" }), "abc");
    await user.click(screen.getByRole("checkbox", { name: /require this update/i }));
    await user.type(screen.getByRole("textbox", { name: /type the version/i }), "1.4.0");
    await user.click(screen.getByRole("button", { name: "Sign and publish" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/checksum/i);

    expect(screen.getByRole("textbox", { name: "Version" })).toHaveValue("1.4.0");
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Faster charts.");
    expect(screen.getByRole("textbox", { name: "Windows installer SHA-256" })).toHaveValue("abc");
    expect(screen.getByRole("checkbox", { name: /require this update/i })).toBeChecked();
    expect(screen.getByText(/this release installs itself/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign and publish" }));
    await waitFor(() => expect(submissions).toHaveLength(2));
    expect(submissions[1]?.get("force_update")).toBe("on");
  });

  it("clears the form and the Require box together after a publish", async () => {
    const user = userEvent.setup();
    const publish = vi.fn(async () => ({
      status: "success" as const,
      message: "1.4.0 published.",
    }));

    render(
      <AdminReleaseManager
        catalogue={catalogue}
        publish={publish}
        rollback={vi.fn()}
        setDisabled={vi.fn()}
      />,
    );
    await user.type(screen.getByRole("textbox", { name: "Version" }), "1.4.0");
    await user.type(screen.getByRole("textbox", { name: "Description" }), "Faster charts.");
    await user.type(
      screen.getByRole("textbox", { name: "Download page" }),
      "https://www.quantifyterminal.com/download",
    );
    await user.click(screen.getByRole("checkbox", { name: /require this update/i }));
    await user.type(screen.getByRole("textbox", { name: /type the version/i }), "1.4.0");
    await user.click(screen.getByRole("button", { name: "Sign and publish" }));
    expect(await screen.findByText("1.4.0 published.")).toBeInTheDocument();

    expect(screen.getByRole("textbox", { name: "Version" })).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: /require this update/i })).not.toBeChecked();
    expect(screen.queryByText(/this release installs itself/i)).not.toBeInTheDocument();
  });
});

describe("AdminNotificationManager editor after a refused save", () => {
  it("keeps the selects and the Active box showing what the next save sends", async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => ({
      status: "error" as const,
      message: "Check the notice and try again.",
    }));
    render(<AdminNotificationManager document={notificationDocument} action={action} />);
    await user.click(screen.getByRole("button", { name: "Edit Scheduled maintenance" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Severity" }), "warning");
    await user.selectOptions(screen.getByRole("combobox", { name: "Display" }), "popup");
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save notification" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    expect(screen.getByRole("combobox", { name: "Severity" })).toHaveValue("warning");
    expect(screen.getByRole("combobox", { name: "Display" })).toHaveValue("popup");
    expect(screen.getByRole("checkbox", { name: "Active" })).not.toBeChecked();
    const data = action.mock.calls[0] as unknown as [unknown, FormData];
    expect(JSON.parse(String(data[1].get("notification")))).toMatchObject({
      severity: "warning",
      display: "popup",
      active: false,
    });
  });
});
