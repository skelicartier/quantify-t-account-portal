import { render, screen } from "@testing-library/react";

import ConfirmedPage from "@/app/auth/confirmed/page";

const HANDOFF_PATH = "/connect/desktop?handoff=c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";

describe("ConfirmedPage", () => {
  it("says the email is verified and points at sign-in", async () => {
    render(await ConfirmedPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole("heading", { name: "Your email is verified" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in to the console" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(screen.queryByText(/waiting/iu)).not.toBeInTheDocument();
  });

  it("keeps a desktop handoff in the sign-in link and says the app is waiting", async () => {
    render(await ConfirmedPage({ searchParams: Promise.resolve({ next: HANDOFF_PATH }) }));

    expect(screen.getByText(/The desktop app on your computer is waiting/u)).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in to the console" })).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(HANDOFF_PATH)}`,
    );
  });

  it("ignores a next value that is not a desktop handoff", async () => {
    render(await ConfirmedPage({ searchParams: Promise.resolve({ next: "/admin" }) }));

    expect(screen.getByRole("link", { name: "Sign in to the console" })).toHaveAttribute(
      "href",
      "/login",
    );
  });

  it("explains an invalid or expired link and offers a way back in", async () => {
    render(
      await ConfirmedPage({
        searchParams: Promise.resolve({ reason: "invalid-confirm-link", next: HANDOFF_PATH }),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "This link is invalid or has expired" }),
    ).toBeVisible();
    // The address is often confirmed already (the link was opened twice, or by a mail
    // scanner), so signing in must still reach the waiting desktop app.
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(HANDOFF_PATH)}`,
    );
    expect(screen.getByRole("link", { name: "Reset your password" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
    expect(screen.queryByText(/verified/u)).not.toBeInTheDocument();
    // Signing in sends no new link; signing up again with the same address does.
    expect(document.body.textContent).not.toMatch(/sign in to get a new one/iu);
    expect(document.body.textContent).toMatch(/sign up again with the same email/iu);
  });

  it("carries a plan chosen on the website into the sign-in link and says it", async () => {
    render(
      await ConfirmedPage({
        searchParams: Promise.resolve({
          plan: "terminal-pro",
          interval: "month",
          currency: "INR",
          addons: "bogus",
        }),
      }),
    );

    expect(screen.getByRole("link", { name: "Sign in to continue" })).toHaveAttribute(
      "href",
      "/login?plan=terminal-pro&interval=month&currency=INR",
    );
    // The journey is choose, pay, download: no trial is named on the way.
    expect(document.querySelector(".auth-plan")).toHaveTextContent("Terminal Pro · monthly");
    expect(document.querySelector(".auth-plan")).not.toHaveTextContent(/trial/iu);
    expect(document.body.textContent).not.toContain("bogus");
  });

  it("keeps both a desktop handoff and a plan in the sign-in link", async () => {
    render(
      await ConfirmedPage({
        searchParams: Promise.resolve({ next: HANDOFF_PATH, plan: "terminal" }),
      }),
    );

    expect(screen.getByRole("link", { name: "Sign in to continue" })).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(HANDOFF_PATH)}&plan=terminal`,
    );
  });
});
