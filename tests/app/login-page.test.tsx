import { render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  verifyLoginChallenge: vi.fn(),
  getCurrentAccount: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("@/lib/dal/account", () => ({ getCurrentAccount: mocks.getCurrentAccount }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

vi.mock("@/app/login/actions", () => ({
  login: mocks.login,
  verifyLoginChallenge: mocks.verifyLoginChallenge,
}));

import LoginPage from "@/app/login/page";

const PATH = "/connect/desktop?handoff=c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";

describe("LoginPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentAccount.mockResolvedValue(null);
  });

  it("tells a visitor the desktop app sent that they will be returned to it", async () => {
    render(await LoginPage({ searchParams: Promise.resolve({ next: PATH }) }));

    expect(screen.getByText(/returned to it automatically/iu)).toBeVisible();
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      `/signup?next=${encodeURIComponent(PATH)}`,
    );
    expect(document.querySelector('input[name="next"]')).toHaveValue(PATH);
  });

  it("keeps the plain sign-in surface for everyone else", async () => {
    render(await LoginPage({ searchParams: Promise.resolve({ next: "/account/security" }) }));

    expect(screen.queryByText(/returned to it automatically/iu)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      "/signup",
    );
    expect(document.querySelector('input[name="next"]')).toHaveValue("/account/security");
  });

  it("leads a sign-in with a chosen plan to the first-run page that sells it", async () => {
    render(
      await LoginPage({
        searchParams: Promise.resolve({ plan: "terminal", interval: "year", currency: "USD" }),
      }),
    );

    expect(document.querySelector('input[name="next"]')).toHaveValue(
      "/account/welcome?plan=terminal&interval=year&currency=USD",
    );
    expect(document.querySelector(".auth-plan")).toHaveTextContent("Terminal · yearly");
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      "/signup?plan=terminal&interval=year&currency=USD",
    );
  });

  it("shows the plan that arrives inside next, and keeps it canonical", async () => {
    render(
      await LoginPage({
        searchParams: Promise.resolve({
          next: "/account/welcome?plan=terminal-pro&interval=month&utm=x",
        }),
      }),
    );

    expect(document.querySelector('input[name="next"]')).toHaveValue(
      "/account/welcome?plan=terminal-pro&interval=month",
    );
    expect(document.querySelector(".auth-plan")).toHaveTextContent("Terminal Pro · monthly");
  });

  it("keeps a waiting desktop app ahead of the plan", async () => {
    render(await LoginPage({ searchParams: Promise.resolve({ next: PATH, plan: "terminal" }) }));

    expect(document.querySelector('input[name="next"]')).toHaveValue(PATH);
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      `/signup?next=${encodeURIComponent(PATH)}&plan=terminal`,
    );
  });

  it("sends somebody already signed in straight to the plan they chose", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ email: "a@example.com" });

    await expect(
      LoginPage({ searchParams: Promise.resolve({ plan: "terminal-pro" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/account/welcome?plan=terminal-pro");
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty"])(
    "draws no notice for ?notice=%s, a name every object has but no notice does",
    async (notice) => {
      render(await LoginPage({ searchParams: Promise.resolve({ notice }) }));

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(document.querySelector(".callout")).toBeNull();
    },
  );

  it("still draws a notice the page knows", async () => {
    render(await LoginPage({ searchParams: Promise.resolve({ notice: "email-confirmed" }) }));

    expect(screen.getByRole("status")).toHaveTextContent("Your email address is confirmed.");
  });
});
