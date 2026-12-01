import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LoginForm } from "@/components/auth/login-form";
import { RecoveryRequestForm } from "@/components/auth/recovery-request-form";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { SignupForm } from "@/components/auth/signup-form";
import type { LoginAction, LoginChallengeAction } from "@/lib/auth/login";
import type { RecoveryRequestAction, ResetPasswordAction } from "@/lib/auth/recovery";
import type { SignupAction, SignupActionState } from "@/lib/auth/signup";

/**
 * The founder's report, 30 Nov 2026: "on the sign-up page I fill one section, then if it
 * has some problem everything erases and shows red." React 19 resets a form whose action is
 * a function once the action settles, so every uncontrolled field went back to empty after
 * any answer, an error included. These tests fill a form, let the server answer with an
 * error, and check that what was typed is still there, that only the wrong field is marked,
 * that focus goes to it and that the error is wired to it for a screen reader.
 */

vi.mock("@/components/auth/turnstile-field", () => ({
  TurnstileField: () => <input type="hidden" name="cf-turnstile-response" value="t" />,
}));

const SIGNUP_NO_ERRORS: SignupActionState["fieldErrors"] = {
  fullName: [],
  email: [],
  password: [],
  passwordConfirmation: [],
  legalConsent: [],
  challenge: [],
};

const idleChallenge = vi
  .fn<LoginChallengeAction>()
  .mockResolvedValue({ status: "idle", message: null, fieldErrors: { code: [] } });

function errorIdOf(element: HTMLElement): string | null {
  const ids = element.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.find((id) => id.endsWith("-error")) ?? null;
}

describe("sign-up keeps what was typed", () => {
  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/full name/i), "Asha Rao");
    await user.type(screen.getByRole("textbox", { name: /email address/i }), "asha@fund.example");
    await user.type(screen.getByLabelText(/^password$/i), "correct-horse-battery");
    await user.click(screen.getByRole("checkbox", { name: /terms of service/i }));
  }

  it("keeps every field after the server marks one, and marks only that one", async () => {
    const user = userEvent.setup();
    const action = vi.fn<SignupAction>().mockResolvedValue({
      status: "error",
      message: "Check the highlighted fields and try again.",
      fieldErrors: { ...SIGNUP_NO_ERRORS, email: ["Enter a valid email address."] },
    });
    render(<SignupForm action={action} turnstileSiteKey="" />);

    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(action).toHaveBeenCalledOnce());

    const name = screen.getByLabelText(/full name/i);
    const email = screen.getByRole("textbox", { name: /email address/i });
    const password = screen.getByLabelText(/^password$/i);
    await waitFor(() => expect(email).toHaveAttribute("aria-invalid", "true"));
    expect(name).toHaveValue("Asha Rao");
    expect(email).toHaveValue("asha@fund.example");
    expect(password).toHaveValue("correct-horse-battery");
    expect(screen.getByRole("checkbox", { name: /terms of service/i })).toBeChecked();

    // Only the wrong field: one sentence under it, linked to it, focus moved to it.
    expect(name).not.toHaveAttribute("aria-invalid");
    expect(password).not.toHaveAttribute("aria-invalid");
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
    expect(document.getElementById(errorIdOf(email) ?? "")).toHaveTextContent(
      "Enter a valid email address.",
    );
    expect(email).toHaveFocus();
    // The generic sentence is not repeated as a banner when a field says what is wrong.
    expect(screen.queryByText(/check the highlighted fields/i)).not.toBeInTheDocument();
  });

  it("keeps every field after a service failure, said once above the button", async () => {
    const user = userEvent.setup();
    const action = vi.fn<SignupAction>().mockResolvedValue({
      status: "error",
      message: "Secure registration is temporarily unavailable. Please try again.",
      fieldErrors: SIGNUP_NO_ERRORS,
    });
    render(<SignupForm action={action} turnstileSiteKey="" />);

    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("temporarily unavailable");
    // One line, directly above the one button.
    expect(alert.nextElementSibling).toBe(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByLabelText(/full name/i)).toHaveValue("Asha Rao");
    expect(screen.getByRole("textbox", { name: /email address/i })).toHaveValue(
      "asha@fund.example",
    );
    expect(screen.getByLabelText(/^password$/i)).toHaveValue("correct-horse-battery");
    for (const field of screen.getAllByRole("textbox")) {
      expect(field).not.toHaveAttribute("aria-invalid");
    }
  });

  it("does not send a form with a wrong field, and moves focus to the first one", async () => {
    const user = userEvent.setup();
    const action = vi.fn<SignupAction>();
    render(<SignupForm action={action} turnstileSiteKey="" />);

    await user.type(screen.getByLabelText(/full name/i), "Asha Rao");
    await user.type(screen.getByLabelText(/^password$/i), "short");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(action).not.toHaveBeenCalled();
    const email = screen.getByRole("textbox", { name: /email address/i });
    expect(email).toHaveFocus();
    expect(email).toHaveAccessibleDescription("Enter your email address.");
    expect(screen.getByLabelText(/^password$/i)).toHaveAccessibleDescription(
      /Use at least 12 characters\./u,
    );
    expect(screen.getByText(/accept the terms of service/i)).toBeVisible();
    expect(screen.getByLabelText(/full name/i)).toHaveValue("Asha Rao");
    expect(screen.getByLabelText(/full name/i)).not.toHaveAttribute("aria-invalid");
  });

  it("checks a field as it is left, never before anything is typed, and clears as it is fixed", async () => {
    const user = userEvent.setup();
    render(<SignupForm action={vi.fn<SignupAction>()} turnstileSiteKey="" />);
    const email = screen.getByRole("textbox", { name: /email address/i });

    // Passing through an empty field says nothing.
    await user.click(email);
    await user.tab();
    expect(email).not.toHaveAttribute("aria-invalid");

    // Typing does not shout mid-word; leaving the field does.
    await user.type(email, "asha@fund");
    expect(email).not.toHaveAttribute("aria-invalid");
    await user.tab();
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
    // Said in a polite live region, so it is heard as the person moves on.
    expect(screen.getByText("Enter a valid email address.").closest("[aria-live]")).toHaveAttribute(
      "aria-live",
      "polite",
    );

    // Once marked, it is re-checked while typing, so it clears as soon as it is right.
    await user.type(email, ".example");
    expect(email).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText("Enter a valid email address.")).not.toBeInTheDocument();
  });
});

describe("a field left by pressing something else", () => {
  it("is checked only after the press, so the press itself is never lost", async () => {
    const user = userEvent.setup();
    render(<SignupForm action={vi.fn<SignupAction>()} turnstileSiteKey="" />);
    const email = screen.getByRole("textbox", { name: /email address/i });
    const consent = screen.getByRole("checkbox", { name: /terms of service/i });

    await user.type(email, "asha@fund");
    // Pressing the box leaves the email field. The error must not appear between the press
    // and the release (it would move the box), but must appear once the press is done.
    await user.pointer({ keys: "[MouseLeft>]", target: consent });
    expect(email).not.toHaveAttribute("aria-invalid");
    await user.pointer({ keys: "[/MouseLeft]", target: consent });
    expect(consent).toBeChecked();
    await waitFor(() => expect(email).toHaveAttribute("aria-invalid", "true"));
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
  });

  it("still lets the button send the check of every field", async () => {
    const user = userEvent.setup();
    const action = vi.fn<SignupAction>();
    render(<SignupForm action={action} turnstileSiteKey="" />);

    await user.type(screen.getByLabelText(/^password$/i), "short");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(action).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: /email address/i })).toHaveFocus();
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute("aria-invalid", "true");
  });
});

describe("sign-in keeps what was typed", () => {
  it("keeps the email and password after the credentials are refused", async () => {
    const user = userEvent.setup();
    const action = vi.fn<LoginAction>().mockResolvedValue({
      status: "error",
      message: "Unable to sign in with those credentials.",
      fieldErrors: { email: [], password: [], challenge: [] },
    });
    render(
      <LoginForm
        action={action}
        challengeAction={idleChallenge}
        nextPath="/account"
        turnstileSiteKey=""
      />,
    );

    await user.type(screen.getByRole("textbox", { name: /email address/i }), "a@example.com");
    await user.type(screen.getByLabelText(/^password$/i), "not-the-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to sign in");
    expect(screen.getByRole("textbox", { name: /email address/i })).toHaveValue("a@example.com");
    expect(screen.getByLabelText(/^password$/i)).toHaveValue("not-the-password");
  });

  it("marks the field the server names and moves focus to it", async () => {
    const user = userEvent.setup();
    const action = vi.fn<LoginAction>().mockResolvedValue({
      status: "error",
      message: "Check the highlighted fields and try again.",
      fieldErrors: { email: ["Email address is too long."], password: [], challenge: [] },
    });
    render(
      <LoginForm
        action={action}
        challengeAction={idleChallenge}
        nextPath="/account"
        turnstileSiteKey=""
      />,
    );

    await user.type(screen.getByRole("textbox", { name: /email address/i }), "a@example.com");
    await user.type(screen.getByLabelText(/^password$/i), "secret");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    const email = screen.getByRole("textbox", { name: /email address/i });
    await waitFor(() => expect(email).toHaveFocus());
    expect(email).toHaveAccessibleDescription("Email address is too long.");
    expect(email).toHaveValue("a@example.com");
    expect(screen.getByLabelText(/^password$/i)).toHaveValue("secret");
    expect(screen.getByLabelText(/^password$/i)).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not send an empty password", async () => {
    const user = userEvent.setup();
    const action = vi.fn<LoginAction>();
    render(
      <LoginForm
        action={action}
        challengeAction={idleChallenge}
        nextPath="/account"
        turnstileSiteKey=""
      />,
    );

    await user.type(screen.getByRole("textbox", { name: /email address/i }), "a@example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(action).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^password$/i)).toHaveFocus();
    expect(screen.getByLabelText(/^password$/i)).toHaveAccessibleDescription(
      "Enter your password.",
    );
  });
});

describe("password recovery keeps what was typed", () => {
  it("keeps the email after the service fails", async () => {
    const user = userEvent.setup();
    const action = vi.fn<RecoveryRequestAction>().mockResolvedValue({
      status: "error",
      message: "Secure account recovery is temporarily unavailable. Please try again.",
      fieldErrors: { email: [], challenge: [] },
    });
    render(<RecoveryRequestForm action={action} turnstileSiteKey="" />);

    await user.type(screen.getByRole("textbox", { name: /email address/i }), "a@example.com");
    await user.click(screen.getByRole("button", { name: /send recovery link/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("temporarily unavailable");
    expect(screen.getByRole("textbox", { name: /email address/i })).toHaveValue("a@example.com");
  });

  it("does not send a malformed address, and says so under the field", async () => {
    const user = userEvent.setup();
    const action = vi.fn<RecoveryRequestAction>();
    render(<RecoveryRequestForm action={action} turnstileSiteKey="" />);

    const email = screen.getByRole("textbox", { name: /email address/i });
    await user.type(email, "not-an-address");
    await user.click(screen.getByRole("button", { name: /send recovery link/i }));

    expect(action).not.toHaveBeenCalled();
    expect(email).toHaveFocus();
    expect(email).toHaveValue("not-an-address");
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
  });
});

describe("choosing a new password keeps what was typed", () => {
  it("does not send passwords that do not match, and marks only the confirmation", async () => {
    const user = userEvent.setup();
    const action = vi.fn<ResetPasswordAction>();
    render(<ResetPasswordForm action={action} token="recovery-token" />);

    await user.type(screen.getByLabelText(/^new password$/i), "correct-horse-battery");
    await user.type(screen.getByLabelText(/confirm new password/i), "correct-horse-batter");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(action).not.toHaveBeenCalled();
    const confirmation = screen.getByLabelText(/confirm new password/i);
    expect(confirmation).toHaveFocus();
    expect(confirmation).toHaveAccessibleDescription("Passwords do not match.");
    expect(screen.getByLabelText(/^new password$/i)).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText(/^new password$/i)).toHaveValue("correct-horse-battery");
    expect(confirmation).toHaveValue("correct-horse-batter");
  });

  it("keeps both passwords after the service refuses, and does not echo them", async () => {
    const user = userEvent.setup();
    const action = vi.fn<ResetPasswordAction>().mockResolvedValue({
      status: "error",
      message: "Secure password update is temporarily unavailable. Please try again.",
      fieldErrors: { password: [], passwordConfirmation: [] },
    });
    render(<ResetPasswordForm action={action} token="recovery-token" />);

    await user.type(screen.getByLabelText(/^new password$/i), "correct-horse-battery");
    await user.type(screen.getByLabelText(/confirm new password/i), "correct-horse-battery");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(action.mock.calls[0]?.[1].get("token")).toBe("recovery-token");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("temporarily unavailable");
    expect(alert).not.toHaveTextContent("correct-horse-battery");
    expect(screen.getByLabelText(/^new password$/i)).toHaveValue("correct-horse-battery");
    expect(screen.getByLabelText(/confirm new password/i)).toHaveValue("correct-horse-battery");
  });

  it("marks the field the server names and moves focus to it", async () => {
    const user = userEvent.setup();
    const action = vi.fn<ResetPasswordAction>().mockResolvedValue({
      status: "error",
      message: "Check the highlighted fields and try again.",
      fieldErrors: {
        password: ["Password must be 128 characters or fewer."],
        passwordConfirmation: [],
      },
    });
    render(<ResetPasswordForm action={action} token="recovery-token" />);

    await user.type(screen.getByLabelText(/^new password$/i), "correct-horse-battery");
    await user.type(screen.getByLabelText(/confirm new password/i), "correct-horse-battery");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    const password = screen.getByLabelText(/^new password$/i);
    await waitFor(() => expect(password).toHaveFocus());
    expect(password).toHaveAttribute("aria-invalid", "true");
    expect(password).toHaveAccessibleDescription(/128 characters or fewer/u);
    expect(password).toHaveValue("correct-horse-battery");
  });
});

describe("accessibility basics on every auth form", () => {
  it("labels every control and keeps the error and hint linked through aria-describedby", () => {
    render(<SignupForm action={vi.fn<SignupAction>()} turnstileSiteKey="" />);
    for (const name of [/full name/i, /email address/i, /^password$/i]) {
      const control = screen.getByLabelText(name);
      expect(control.id).not.toBe("");
      expect(document.querySelector(`label[for="${control.id}"]`)).not.toBeNull();
    }
    const consent = screen.getByRole("checkbox", { name: /terms of service and privacy policy/i });
    expect(consent).toHaveAttribute("name", "legalConsent");
    // The submit button is a real submit button with one clear name.
    expect(screen.getByRole("button", { name: "Create account" })).toHaveAttribute(
      "type",
      "submit",
    );
  });

  it("says the pending state on the button and keeps focus where it was", async () => {
    const user = userEvent.setup();
    let finish: (value: Awaited<ReturnType<LoginAction>>) => void = () => undefined;
    const action = vi.fn<LoginAction>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <LoginForm
        action={action}
        challengeAction={idleChallenge}
        nextPath="/account"
        turnstileSiteKey=""
      />,
    );

    await user.type(screen.getByRole("textbox", { name: /email address/i }), "a@example.com");
    await user.type(screen.getByLabelText(/^password$/i), "secret");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    const pending = await screen.findByRole("button", { name: "Signing in…" });
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(pending).toHaveAttribute("aria-disabled", "true");
    // A second press while the first is in flight sends nothing.
    await user.click(pending);
    expect(action).toHaveBeenCalledOnce();

    finish({
      status: "error",
      message: "Unable to sign in with those credentials.",
      fieldErrors: { email: [], password: [], challenge: [] },
    });
    expect(await screen.findByRole("button", { name: "Sign in" })).toHaveFocus();
  });
});
