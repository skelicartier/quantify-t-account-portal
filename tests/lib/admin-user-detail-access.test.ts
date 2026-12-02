import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const TARGET_ID = "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminUser: vi.fn(),
  fetchAccountApiAdminUserUsage: vi.fn(),
  fetchAccountApiAdminUserEntitlements: vi.fn(),
  fetchAccountApiAdminUserBilling: vi.fn(),
  fetchAccountApiAdminUserProfile: vi.fn(),
  getCurrentAssurance: vi.fn(),
  heartbeat: vi.fn(),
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
vi.mock("@/lib/account/session-lifecycle", () => ({
  heartbeatAccountApiSession: mocks.heartbeat,
}));
vi.mock("@/lib/after-response", () => ({ afterResponse: vi.fn() }));
vi.mock("@/lib/admin/account-api", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
  return {
    ...actual,
    fetchAccountApiMe: mocks.fetchAccountApiMe,
    fetchAccountApiAdminUser: mocks.fetchAccountApiAdminUser,
    fetchAccountApiAdminUserUsage: mocks.fetchAccountApiAdminUserUsage,
    fetchAccountApiAdminUserEntitlements: mocks.fetchAccountApiAdminUserEntitlements,
    fetchAccountApiAdminUserBilling: mocks.fetchAccountApiAdminUserBilling,
    fetchAccountApiAdminUserProfile: mocks.fetchAccountApiAdminUserProfile,
  };
});

import { getAdminUserDetailAccess } from "@/lib/admin/access";
import { AccountApiRequestError } from "@/lib/admin/account-api";

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: { user_id: OWNER_ID, email: "owner@example.test", is_active: true },
  role: {
    effective: "owner",
    database: "owner",
    legacy: "admin",
    mismatch: "match",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any"],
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

const detail = { ok: true, correlation_id: "qt-detail", user: { user_id: TARGET_ID } };
const usage = { ok: true, correlation_id: "qt-usage", counters: [] };
const entitlements = { ok: true, correlation_id: "qt-entitlements", profile_version: 7 };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("getAdminUserDetailAccess", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
    mocks.fetchAccountApiMe.mockResolvedValue(me);
    mocks.getCurrentAssurance.mockResolvedValue(assurance);
    mocks.fetchAccountApiAdminUser.mockResolvedValue(detail);
    mocks.fetchAccountApiAdminUserUsage.mockResolvedValue(usage);
    mocks.fetchAccountApiAdminUserEntitlements.mockResolvedValue(entitlements);
    mocks.fetchAccountApiAdminUserBilling.mockResolvedValue(null);
    mocks.fetchAccountApiAdminUserProfile.mockResolvedValue({ profile: null });
  });

  it("asks for the counters and the resolved entitlements without waiting for the account", async () => {
    const pending = deferred<typeof detail>();
    mocks.fetchAccountApiAdminUser.mockReturnValue(pending.promise);

    const loading = getAdminUserDetailAccess(TARGET_ID);
    await vi.waitFor(() => expect(mocks.fetchAccountApiAdminUser).toHaveBeenCalled());
    expect(mocks.fetchAccountApiAdminUserUsage).toHaveBeenCalledWith("token", TARGET_ID);
    expect(mocks.fetchAccountApiAdminUserEntitlements).toHaveBeenCalledWith("token", TARGET_ID);
    expect(mocks.fetchAccountApiAdminUserBilling).toHaveBeenCalledWith("token", TARGET_ID);
    expect(mocks.fetchAccountApiAdminUserProfile).toHaveBeenCalledWith("token", TARGET_ID);

    pending.resolve(detail);
    await expect(loading).resolves.toMatchObject({
      status: "authorized",
      detail,
      usage,
      entitlements: { profile_version: 7 },
    });
  });

  it("still shows the account when the counters or the entitlements cannot be read", async () => {
    mocks.fetchAccountApiAdminUserUsage.mockRejectedValue(new Error("usage down"));
    mocks.fetchAccountApiAdminUserEntitlements.mockRejectedValue(new Error("entitlements down"));

    await expect(getAdminUserDetailAccess(TARGET_ID)).resolves.toMatchObject({
      status: "authorized",
      detail,
      usage: null,
      entitlements: null,
    });
  });

  it("says not found when the account is not there", async () => {
    mocks.fetchAccountApiAdminUser.mockRejectedValue(
      new AccountApiRequestError({
        status: 404,
        code: "not_found",
        message: "Not found",
        correlationId: "qt-404",
      }),
    );
    await expect(getAdminUserDetailAccess(TARGET_ID)).resolves.toMatchObject({
      status: "not-found",
    });
  });
});
