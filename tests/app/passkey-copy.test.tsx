import { render, screen } from "@testing-library/react";

/**
 * What the console says a customer's passkey protects.
 *
 * The console asks for the passkey before it shows anything, and before it approves a
 * desktop sign-in. The service behind it does not ask for a customer's passkey yet: the
 * password alone still gets a session there. So the copy says the passkey guards this
 * console, and never that "this account is protected", which a customer would read as
 * protection against a phished password that they do not have.
 */

const mocks = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireCurrentAccount: vi.fn(),
  getCurrentPasskeys: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("@/lib/dal/account", () => ({
  getCurrentAccount: mocks.getCurrentAccount,
  requireCurrentAccount: mocks.requireCurrentAccount,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({
  getCurrentAssurance: mocks.getCurrentAssurance,
  getCurrentPasskeys: mocks.getCurrentPasskeys,
}));
vi.mock("@/app/account/actions", () => ({ logout: vi.fn() }));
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
vi.mock("@/app/login/actions", () => ({ login: vi.fn(), verifyLoginChallenge: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/request-time", () => ({ requestNow: () => Date.parse("2026-11-23T00:00:00Z") }));

import LoginPage from "@/app/login/page";
import PasskeyPage from "@/app/passkey/page";
import SecurityPage from "@/app/account/security/page";

const OVERCLAIMS = [/protected by a passkey/iu, /look-alike site/iu];

function expectNoOverclaim(): void {
  for (const claim of OVERCLAIMS) expect(document.body.textContent ?? "").not.toMatch(claim);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentAccount.mockResolvedValue({ email: "owner@example.test" });
  mocks.requireCurrentAccount.mockResolvedValue({ email: "owner@example.test" });
  mocks.getCurrentAssurance.mockResolvedValue({ challengeRequired: true });
  mocks.getCurrentPasskeys.mockResolvedValue(null);
});

describe("what the passkey is said to protect", () => {
  it("the passkey door says the passkey opens this console", async () => {
    render(await PasskeyPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByText(/this console asks for your passkey/iu)).toBeVisible();
    expectNoOverclaim();
  });

  it("the sign-in notice says the passkey is asked by this console", async () => {
    render(await LoginPage({ searchParams: Promise.resolve({ notice: "mfa-required" }) }));

    expect(screen.getByRole("status")).toHaveTextContent(/this console asks for a passkey/iu);
    expectNoOverclaim();
  });

  it("the Security page says the passkey guards this console only", async () => {
    render(await SecurityPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByText(/guards this console only/iu)).toBeVisible();
    expectNoOverclaim();
  });
});
