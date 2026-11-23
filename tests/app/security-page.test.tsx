import { render, screen } from "@testing-library/react";

/**
 * The Security page's email section.
 *
 * The service has no way to change an account's sign-in address yet, so the page used to
 * offer a form that could only ever answer "temporarily unavailable, try again". It now says
 * the change is not offered here and where to ask, and no other copy on the page or on the
 * Profile page promises it.
 */

const mocks = vi.hoisted(() => ({
  requireCurrentAccount: vi.fn(),
  getCurrentPasskeys: vi.fn(),
}));

vi.mock("@/lib/dal/account", () => ({ requireCurrentAccount: mocks.requireCurrentAccount }));
vi.mock("@/lib/dal/assurance-guard", () => ({ getCurrentPasskeys: mocks.getCurrentPasskeys }));
vi.mock("@/app/account/security/actions", () => ({
  changeEmail: vi.fn(),
  changePassword: vi.fn(),
}));
vi.mock("@/app/account/security/passkey-actions", () => ({
  beginPasskeyRegistration: vi.fn(),
  finishPasskeyRegistration: vi.fn(),
  beginPasskeyVerification: vi.fn(),
  finishPasskeyVerification: vi.fn(),
  removePasskey: vi.fn(),
}));
vi.mock("@/lib/request-time", () => ({ requestNow: () => Date.parse("2026-11-23T00:00:00Z") }));

import SecurityPage from "@/app/account/security/page";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCurrentAccount.mockResolvedValue({ email: "owner@example.test" });
  mocks.getCurrentPasskeys.mockResolvedValue(null);
});

describe("the Security page's email section", () => {
  it("says the sign-in address cannot be changed here yet, and offers no form for it", async () => {
    render(await SecurityPage({ searchParams: Promise.resolve({}) }));

    expect(screen.queryByLabelText(/new email address/iu)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /request email change/iu }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/owner@example\.test/u)).toBeVisible();
    expect(screen.getByText(/not available in the console yet/iu)).toBeVisible();
    expect(screen.getByText(/Help, then Support/u)).toBeVisible();
  });

  it("tells an address that is not confirmed yet how to get a new link", async () => {
    // The overview's "Confirm your sign-in email" points here, and the page said nothing.
    mocks.requireCurrentAccount.mockResolvedValue({
      email: "owner@example.test",
      emailConfirmed: false,
    });

    render(await SecurityPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByText(/is not confirmed yet/u)).toBeVisible();
    expect(screen.getByText(/sign up again with the same address/u)).toBeVisible();
  });

  it("says nothing about confirming an address that is confirmed", async () => {
    mocks.requireCurrentAccount.mockResolvedValue({
      email: "owner@example.test",
      emailConfirmed: true,
    });

    render(await SecurityPage({ searchParams: Promise.resolve({}) }));

    expect(screen.queryByText(/is not confirmed yet/u)).not.toBeInTheDocument();
  });

  it("promises no email change anywhere else on the page", async () => {
    render(await SecurityPage({ searchParams: Promise.resolve({}) }));

    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/move to a new verified email/iu);
    expect(text).not.toMatch(/email changes are confirmed/iu);
    expect(text).not.toMatch(/confirmation links from both/iu);
  });
});
