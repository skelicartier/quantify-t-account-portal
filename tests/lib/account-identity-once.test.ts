/**
 * Who is signed in is asked of /auth/user once per request, and the account, profile,
 * sessions and activity reads all use that one answer. Each used to ask again before its own
 * read, so the overview made three identity calls after the proxy's.
 */
const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createServerAzureClient: vi.fn(),
  fetchAccountApiProfile: vi.fn(),
  fetchAccountApiSessions: vi.fn(),
  fetchAccountApiActivity: vi.fn(),
}));

// One render's worth of `cache`: each loader answers once, as React does within a request.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: <T extends (...args: never[]) => unknown>(fn: T) => {
    let answer: ReturnType<T> | undefined;
    let asked = false;
    return ((...args: Parameters<T>) => {
      if (!asked) {
        asked = true;
        answer = fn(...args) as ReturnType<T>;
      }
      return answer;
    }) as T;
  },
}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/admin/account-api", () => ({
  AccountApiRequestError: class extends Error {},
  fetchAccountApiProfile: mocks.fetchAccountApiProfile,
  fetchAccountApiSessions: mocks.fetchAccountApiSessions,
  fetchAccountApiActivity: mocks.fetchAccountApiActivity,
  fetchAccountApiPasskeys: vi.fn(),
}));
vi.mock("@/lib/account/session-lifecycle", () => ({
  heartbeatCurrentAccountApiSession: vi.fn(),
}));

import {
  getCurrentAccount,
  getCurrentActivityEvents,
  getCurrentProfile,
  getCurrentSessions,
} from "@/lib/dal/account";

beforeEach(() => {
  mocks.getUser.mockResolvedValue({ id: USER_ID, email: "user@example.com" });
  mocks.createServerAzureClient.mockResolvedValue({
    getUser: mocks.getUser,
    getAccessToken: () => "access-token",
  });
  mocks.fetchAccountApiProfile.mockResolvedValue({
    profile: {
      user_id: USER_ID,
      first_name: "Avery",
      last_name: "Stone",
      phone: "",
      country: "",
      timezone: "UTC",
      default_currency: "USD",
      notify_price_alerts: true,
      notify_portfolio_moves: true,
      notify_news_digest: false,
      profile_version: 3,
      updated_at: "2026-09-02T08:00:00.000Z",
    },
  });
  mocks.fetchAccountApiSessions.mockResolvedValue({ sessions: [] });
  mocks.fetchAccountApiActivity.mockResolvedValue({ events: [] });
});

it("asks who is signed in once for the account, profile, sessions and activity reads", async () => {
  const [account, profile, sessions, events] = await Promise.all([
    getCurrentAccount(),
    getCurrentProfile(),
    getCurrentSessions(),
    getCurrentActivityEvents(),
  ]);

  expect(account?.userId).toBe(USER_ID);
  expect(profile?.userId).toBe(USER_ID);
  expect(sessions).toEqual([]);
  expect(events).toEqual([]);
  expect(mocks.getUser).toHaveBeenCalledTimes(1);
  expect(mocks.fetchAccountApiSessions).toHaveBeenCalledWith("access-token");
  expect(mocks.fetchAccountApiActivity).toHaveBeenCalledWith("access-token");
});
