import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SignupForm } from "@/components/auth/signup-form";
import { CHALLENGE_FIELD_NAME } from "@/lib/auth/challenge";
import type { SignupAction, SignupActionState } from "@/lib/auth/signup";

vi.mock("@/components/auth/turnstile-field", () => ({
  TurnstileField: () => (
    <input type="hidden" name="cf-turnstile-response" value="turnstile-test-response" />
  ),
}));

const NO_ERRORS: SignupActionState["fieldErrors"] = {
  fullName: [],
  email: [],
  password: [],
  passwordConfirmation: [],
  legalConsent: [],
  challenge: [],
};

async function fillValidForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/full name/i), "Asha Rao");
  await user.type(screen.getByRole("textbox", { name: /email address/i }), "new.user@example.com");
  await user.type(screen.getByLabelText(/^password$/i), "twelve-character-password");
  await user.click(screen.getByRole("checkbox", { name: /terms of service and privacy policy/i }));
}

describe("SignupForm", () => {
  it("submits only account credentials, explicit legal consent, and a challenge response", async () => {
    const user = userEvent.setup();
    const action = vi.fn<SignupAction>().mockResolvedValue({
      status: "accepted",
      message: "Account created. Check your email to confirm your address.",
      fieldErrors: NO_ERRORS,
    });

    render(<SignupForm action={action} turnstileSiteKey="turnstile-public-key" />);

    const email = screen.getByRole("textbox", { name: /email address/i });
    const password = screen.getByLabelText(/^password$/i);
    const consent = screen.getByRole("checkbox", { name: /terms of service and privacy policy/i });

    expect(email).toHaveAttribute("autocomplete", "email");
    expect(password).toHaveAttribute("autocomplete", "new-password");
    expect(password).toHaveAttribute("type", "password");
    // The password is asked for once, with a way to show it, not typed twice.
    expect(screen.queryByLabelText(/confirm password/i)).not.toBeInTheDocument();
    expect(consent).not.toBeChecked();
    expect(screen.queryByText(/\bpin\b/i)).not.toBeInTheDocument();

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    const submitted = action.mock.calls[0]?.[1];
    expect(submitted?.get("fullName")).toBe("Asha Rao");
    expect(submitted?.get("email")).toBe("new.user@example.com");
    expect(submitted?.get("password")).toBe("twelve-character-password");
    expect(submitted?.get("legalConsent")).toBe("on");
    expect(submitted?.get(CHALLENGE_FIELD_NAME)).toBe("turnstile-test-response");
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Check your email");
    expect(status).toHaveTextContent("new.user@example.com");
  });

  it("says the new account is an application under review when the service says so", async () => {
    const user = userEvent.setup();
    const action = vi.fn<SignupAction>().mockResolvedValue({
      status: "accepted",
      message: "Account created. Check your email to confirm your address.",
      access: "pending",
      fieldErrors: NO_ERRORS,
    });
    render(<SignupForm action={action} turnstileSiteKey="turnstile-public-key" />);

    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    const review = await screen.findByText("Application under review");
    expect(review.closest(".callout")).toHaveTextContent(
      "Your application is being reviewed. We will email you as soon as it has been decided.",
    );
  });

  it("shows and hides the password on request, and counts up to the minimum quietly", async () => {
    const user = userEvent.setup();
    render(<SignupForm action={vi.fn<SignupAction>()} turnstileSiteKey="" />);

    const password = screen.getByLabelText(/^password$/i);
    // The requirement is a hint linked to the field, never an error before anything is typed.
    expect(password).toHaveAccessibleDescription(/at least 12 characters/i);
    expect(password).not.toHaveAttribute("aria-invalid");

    await user.type(password, "short");
    expect(password).toHaveAccessibleDescription(/5 of 12 characters/i);
    expect(password).not.toHaveAttribute("aria-invalid");

    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide password" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.type(password, "-and-longer");
    expect(password).toHaveAccessibleDescription(/12\+ characters/i);
  });

  it("sends the plan chosen on the website and the desktop handoff with the form", async () => {
    const user = userEvent.setup();
    const action = vi.fn<SignupAction>().mockResolvedValue({
      status: "exists",
      message: "An account with this email address already exists.",
      fieldErrors: NO_ERRORS,
      account: { confirmed: true, confirmationResent: false },
    });
    const next = "/connect/desktop?handoff=c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";

    render(
      <SignupForm
        action={action}
        turnstileSiteKey=""
        nextPath={next}
        intent={{ plan: "terminal-pro", interval: "year", currency: "USD", addons: ["api-access"] }}
      />,
    );
    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    const submitted = action.mock.calls[0]?.[1];
    expect(submitted?.get("plan")).toBe("terminal-pro");
    expect(submitted?.get("interval")).toBe("year");
    expect(submitted?.get("currency")).toBe("USD");
    expect(submitted?.get("addons")).toBe("api-access");
    expect(submitted?.get("next")).toBe(next);

    // An existing address is one line above the button, with a way in that keeps the plan.
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("already exists");
    const signIn = screen.getByRole("link", { name: "Sign in" });
    const href = new URL(signIn.getAttribute("href") ?? "", "https://console.example");
    expect(href.pathname).toBe("/login");
    expect(href.searchParams.get("next")).toBe(next);
    expect(href.searchParams.get("plan")).toBe("terminal-pro");
    expect(href.searchParams.get("interval")).toBe("year");
    expect(screen.getByRole("textbox", { name: /email address/i })).toHaveValue(
      "new.user@example.com",
    );
  });
});
