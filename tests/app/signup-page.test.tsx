import { render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  signup: vi.fn(),
  getCurrentAccount: vi.fn(),
  getPublicPricing: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("@/app/signup/actions", () => ({ signup: mocks.signup }));
vi.mock("@/lib/dal/account", () => ({ getCurrentAccount: mocks.getCurrentAccount }));
vi.mock("@/lib/dal/billing", () => ({ getPublicPricing: mocks.getPublicPricing }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import SignupPage from "@/app/signup/page";

const PATH = "/connect/desktop?handoff=c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";

function pricing(onSignup: boolean) {
  return {
    status: "ready",
    data: { trial: { on_signup: onSignup, days: 7, plan: "terminal-pro", card_required: false } },
  };
}

describe("SignupPage", () => {
  beforeEach(() => {
    mocks.getPublicPricing.mockResolvedValue(pricing(false));
    vi.clearAllMocks();
    mocks.getCurrentAccount.mockResolvedValue(null);
  });

  it("carries a desktop handoff through sign-up and back to sign-in", async () => {
    render(await SignupPage({ searchParams: Promise.resolve({ next: PATH }) }));

    expect(screen.getByText(/returned to the desktop app on this computer/iu)).toBeVisible();
    expect(document.querySelector('form input[name="next"]')).toHaveValue(PATH);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(PATH)}`,
    );
  });

  it("does not carry any other destination", async () => {
    render(await SignupPage({ searchParams: Promise.resolve({ next: "/admin" }) }));

    expect(
      screen.queryByText(/returned to the desktop app on this computer/iu),
    ).not.toBeInTheDocument();
    expect(document.querySelector('form input[name="next"]')).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("says the plan chosen on the website and carries it to the form and to sign-in", async () => {
    render(
      await SignupPage({
        searchParams: Promise.resolve({
          plan: "terminal-pro",
          interval: "month",
          currency: "INR",
          addons: "more-ai,api-access",
        }),
      }),
    );

    expect(screen.getByText("Terminal Pro")).toBeVisible();
    expect(document.querySelector(".auth-plan")).toHaveTextContent(
      "Terminal Pro · monthly · 2 add-ons",
    );
    // No trial starts on sign-up (the founder's journey: choose, pay, download), so none is named.
    expect(document.querySelector(".auth-plan")).not.toHaveTextContent(/trial/iu);
    const hidden = (name: string) =>
      document.querySelector(`form input[type="hidden"][name="${name}"]`);
    expect(hidden("plan")).toHaveValue("terminal-pro");
    expect(hidden("interval")).toHaveValue("month");
    expect(hidden("currency")).toHaveValue("INR");
    expect(hidden("addons")).toHaveValue("more-ai,api-access");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?plan=terminal-pro&interval=month&currency=INR&addons=more-ai%2Capi-access",
    );
  });

  it("never writes a value it does not know onto the page", async () => {
    const hostile = '"><script>alert(1)</script>';
    render(
      await SignupPage({
        searchParams: Promise.resolve({
          plan: "terminal",
          interval: hostile,
          currency: "XYZ",
          addons: `more-ai,${hostile}`,
        }),
      }),
    );

    expect(document.body.innerHTML).not.toContain("<script>");
    expect(document.body.textContent).not.toContain("alert(1)");
    expect(document.body.textContent).not.toContain("XYZ");
    expect(document.querySelector(".auth-plan")).toHaveTextContent("Terminal · 1 add-on");
    expect(document.querySelector('form input[name="interval"]')).toBeNull();
    expect(document.querySelector('form input[name="currency"]')).toBeNull();
  });

  it("shows no plan line for a plan it does not sell", async () => {
    render(await SignupPage({ searchParams: Promise.resolve({ plan: "enterprise" }) }));

    expect(document.querySelector(".auth-plan")).toBeNull();
    expect(document.querySelector('form input[name="plan"]')).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("sends somebody already signed in straight to the plan they chose", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ email: "a@example.com" });

    await expect(
      SignupPage({ searchParams: Promise.resolve({ plan: "terminal", interval: "year" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/account/welcome?plan=terminal&interval=year");
  });

  it("shows the form when the session cannot be read, and never looks without a plan", async () => {
    mocks.getCurrentAccount.mockRejectedValue(new Error("service down"));
    render(await SignupPage({ searchParams: Promise.resolve({ plan: "terminal" }) }));
    expect(screen.getByRole("button", { name: "Create account" })).toBeVisible();

    mocks.getCurrentAccount.mockClear();
    render(await SignupPage({ searchParams: Promise.resolve({}) }));
    expect(mocks.getCurrentAccount).not.toHaveBeenCalled();
  });

  it("names the trial only when the price list says one starts on sign-up", async () => {
    mocks.getPublicPricing.mockResolvedValue(pricing(true));
    render(
      await SignupPage({
        searchParams: Promise.resolve({ plan: "terminal-pro", interval: "month" }),
      }),
    );
    expect(document.querySelector(".auth-plan")).toHaveTextContent(
      "Terminal Pro · monthly · 7-day free trial",
    );
  });
});
