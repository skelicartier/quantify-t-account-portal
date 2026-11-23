import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

/**
 * React's `cache` memoises only inside a server render; under test it calls straight
 * through. This file stands in a per-request memo for it, the way a render scopes one,
 * to check that the shell and the page loader ask through the same memoised `me`.
 */
const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminMetrics: vi.fn(),
  getCurrentAssurance: vi.fn(),
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
      const memo = new Map<string, R>();
      return (...args: A): R => {
        const key = JSON.stringify(args);
        if (!memo.has(key)) memo.set(key, fn(...args));
        return memo.get(key) as R;
      };
    },
  };
});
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
  return {
    ...actual,
    fetchAccountApiMe: mocks.fetchAccountApiMe,
    fetchAccountApiAdminMetrics: mocks.fetchAccountApiAdminMetrics,
  };
});

import { getAccountAccessStatus, getAdminDashboardAccess, getAdminEntry } from "@/lib/admin/access";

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
  capabilities: ["account:read-any"],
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

it("asks the Account API who the caller is once for the shell and the page together", async () => {
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
  mocks.fetchAccountApiMe.mockResolvedValue(me);
  mocks.getCurrentAssurance.mockResolvedValue(assurance);
  mocks.fetchAccountApiAdminMetrics.mockResolvedValue({ ok: true, correlation_id: "qt-metrics" });

  await getAdminEntry();
  await getAccountAccessStatus();
  await getAdminDashboardAccess();

  expect(mocks.fetchAccountApiMe).toHaveBeenCalledTimes(1);
  expect(mocks.fetchAccountApiMe).toHaveBeenCalledWith("token");
});
