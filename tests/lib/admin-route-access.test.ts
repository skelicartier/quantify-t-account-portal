import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

/**
 * The CSV export and the recipient search are route handlers, so their loaders answer
 * with a status rather than redirecting. "Signed out" must mean exactly that: an outage of
 * the Account API is not a reason to send a signed-in administrator to the login page.
 */

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  getCurrentAssurance: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({ getCurrentAssurance: mocks.getCurrentAssurance }));
vi.mock("@/lib/account/session-lifecycle", () => ({ heartbeatAccountApiSession: vi.fn() }));
vi.mock("@/lib/after-response", () => ({ afterResponse: vi.fn() }));
vi.mock("@/lib/admin/account-api", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
  return { ...actual, fetchAccountApiMe: mocks.fetchAccountApiMe };
});

import { getAdminRecipientSearchAccess, getAdminUsersExportAccess } from "@/lib/admin/access";
import { AccountApiRequestError, AccountApiUnavailableError } from "@/lib/admin/account-api";

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: {
    user_id: "860aac31-73fb-4e10-8f3f-bfcf22a71c11",
    email: "o@example.test",
    is_active: true,
  },
  role: {
    effective: "owner",
    database: "owner",
    legacy: "admin",
    mismatch: "match",
    break_glass: false,
  },
  capabilities: ["account:read-any", "notifications:write"],
  environment: "staging",
};

const assurance: AssuranceState = {
  verifiedTotpFactors: [],
  unverifiedTotpFactorIds: [],
  currentLevel: "aal2",
  requiredLevel: "aal2",
  mfaEnrolled: true,
  challengeRequired: false,
  levelReadable: true,
  factorsReadable: true,
};

const loaders = [
  ["the users export", getAdminUsersExportAccess],
  ["the recipient search", getAdminRecipientSearchAccess],
] as const;

describe.each(loaders)("%s loader", (_name, load) => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
    mocks.fetchAccountApiMe.mockResolvedValue(me);
    mocks.getCurrentAssurance.mockResolvedValue(assurance);
  });

  it("is authorized for a signed-in administrator, reading the passkey state once", async () => {
    await expect(load()).resolves.toMatchObject({ status: "authorized", accessToken: "token" });
    expect(mocks.getCurrentAssurance).toHaveBeenCalledTimes(1);
  });

  it("says unavailable, not signed out, when the Account API is down", async () => {
    mocks.fetchAccountApiMe.mockRejectedValue(new AccountApiUnavailableError());
    await expect(load()).resolves.toEqual({ status: "unavailable" });
  });

  it("says unavailable when the session cookie cannot be read at all", async () => {
    mocks.createServerAzureClient.mockRejectedValue(new Error("cookie store down"));
    await expect(load()).resolves.toEqual({ status: "unavailable" });
  });

  it("says signed out for no session and for a session the API refuses", async () => {
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => null });
    await expect(load()).resolves.toEqual({ status: "unauthenticated" });

    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
    mocks.fetchAccountApiMe.mockRejectedValue(
      new AccountApiRequestError({
        status: 401,
        code: "unauthenticated",
        message: "expired",
        correlationId: null,
      }),
    );
    await expect(load()).resolves.toEqual({ status: "unauthenticated" });
  });
});
