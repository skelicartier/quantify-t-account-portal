import { render, screen } from "@testing-library/react";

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
vi.mock("@/components/account/email-change-form", () => ({ EmailChangeForm: () => null }));
vi.mock("@/components/account/passkey-panel", () => ({ PasskeyPanel: () => null }));
vi.mock("@/components/account/password-change-form", () => ({ PasswordChangeForm: () => null }));
vi.mock("@/lib/request-time", () => ({ requestNow: () => Date.parse("2026-10-06T00:00:00Z") }));

import SecurityPage from "@/app/account/security/page";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCurrentAccount.mockResolvedValue({ email: "user@example.test" });
  mocks.getCurrentPasskeys.mockResolvedValue(null);
});

it("shows a notice it knows", async () => {
  render(
    await SecurityPage({ searchParams: Promise.resolve({ notice: "email-change-confirmed" }) }),
  );

  expect(screen.getByRole("status")).toHaveTextContent("Email change confirmed.");
});

it.each(["__proto__", "constructor", "toString", "hasOwnProperty"])(
  "renders the page without a notice for the inherited key %s",
  async (notice) => {
    render(await SecurityPage({ searchParams: Promise.resolve({ notice }) }));

    expect(screen.getByRole("heading", { name: "Security" })).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
  },
);
