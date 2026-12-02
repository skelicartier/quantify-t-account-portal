import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * The desktop sign-in form: the visitor types the code their desktop app shows, and the
 * service's two answers about that code are said as plain sentences in place.
 */
import { ConnectDesktopForm } from "@/components/auth/connect-desktop-form";
import type { AccountApiHandoff } from "@/lib/admin/account-api";
import type { DesktopConnectActionState } from "@/lib/auth/desktop-connect";

const HANDOFF = "c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";

const request: AccountApiHandoff = {
  ok: true,
  correlation_id: "qt-handoff",
  status: "pending",
  user_code: "K7X4-P2M9",
  device_name: "Aaryan's MacBook Pro",
  client: "desktop",
  intent: "login",
  created_at: "2026-09-12T00:00:00Z",
  expires_at: "2026-09-12T00:10:00Z",
  approved_at: null,
};

function answering(state: DesktopConnectActionState) {
  return vi.fn(async (_previous: DesktopConnectActionState, _formData: FormData) => state);
}

function renderForm(action: ReturnType<typeof answering>) {
  render(
    <ConnectDesktopForm
      action={action}
      cancelAction={answering({ status: "cancelled", message: null })}
      handoff={{ handoff: HANDOFF }}
      request={request}
      email="owner@example.test"
    />,
  );
}

it("sends what was typed, and never shows the app's own code", async () => {
  const action = answering({ status: "connected", message: null });
  renderForm(action);

  expect(document.body.innerHTML).not.toContain("K7X4");
  await userEvent.type(screen.getByLabelText("Code shown in your desktop app"), "k7x4 p2m9");
  await userEvent.click(screen.getByRole("button", { name: "Connect" }));

  expect(await screen.findByText("Connected")).toBeVisible();
  const sent = action.mock.calls[0]![1];
  expect(sent.get("user_code")).toBe("k7x4 p2m9");
  expect(sent.get("handoff")).toBe(HANDOFF);
  expect(document.body.innerHTML).not.toContain("K7X4");
});

it("marks the code field when the code does not match, and keeps the form", async () => {
  renderForm(
    answering({
      status: "error",
      field: "user_code",
      message:
        "That code does not match the one your desktop app shows. Check it and type it again.",
    }),
  );

  await userEvent.type(screen.getByLabelText("Code shown in your desktop app"), "AAAA-BBBB");
  await userEvent.click(screen.getByRole("button", { name: "Connect" }));

  expect(await screen.findByText(/does not match the one your desktop app shows/u)).toBeVisible();
  const field = screen.getByLabelText("Code shown in your desktop app");
  expect(field).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
});

it("says the request is closed after too many wrong codes, and offers no Connect", async () => {
  renderForm(
    answering({
      status: "closed",
      message:
        "Too many wrong codes, so this request is closed and nothing was connected. Return to the desktop app and choose Sign in with browser again.",
    }),
  );

  await userEvent.type(screen.getByLabelText("Code shown in your desktop app"), "AAAA-BBBB");
  await userEvent.click(screen.getByRole("button", { name: "Connect" }));

  expect(await screen.findByText(/Too many wrong codes/u)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
});
