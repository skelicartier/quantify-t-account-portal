import type {
  AccountApiAdminSubscriptions,
  AccountApiAdminSupport,
  AccountApiAdminUsers,
  AccountApiMe,
} from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

import { overviewDocument } from "../fixtures/overview";

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-correlation",
  user: {
    user_id: "860aac31-73fb-4e10-8f3f-bfcf22a71c11",
    email: "owner@example.test",
    is_active: true,
  },
  role: {
    effective: "owner",
    database: "owner",
    legacy: null,
    mismatch: "in-sync",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any", "support:read", "overview:read"],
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

function userRow(id: string, access: string) {
  return {
    user: {
      user_id: id,
      email: `${id.slice(0, 4)}@example.test`,
      first_name: "",
      last_name: "",
      display_name: "",
      is_active: true,
      subscription_tier: "free",
      access_status: access,
      created_at: "2026-11-01T00:00:00Z",
      last_login_at: "",
      updated_at: "2026-11-01T00:00:00Z",
    },
    role: {
      effective: "user",
      database: "user",
      legacy: null,
      mismatch: "in-sync",
      break_glass: false,
    },
  } as AccountApiAdminUsers["users"][number];
}

function usersPage(rows: AccountApiAdminUsers["users"], total: number): AccountApiAdminUsers {
  return {
    ok: true,
    correlation_id: "qt-users",
    generated_at: "2026-12-01T00:00:00Z",
    pagination: { limit: 6, offset: 0, has_more: false, next_offset: null, total },
    users: rows,
  };
}

const PENDING = "1a2b3c4d-0000-4000-8000-000000000001";
const NEWEST = "2b3c4d5e-0000-4000-8000-000000000002";

async function load(
  options: { support?: "fails"; users?: "ignores-filter"; overview?: "missing" } = {},
) {
  vi.resetModules();
  const fetchAccountApiAdminUsers = vi.fn(async (_token: string, query: { access?: string }) => {
    if (query.access === "pending") {
      return options.users === "ignores-filter"
        ? usersPage([userRow(NEWEST, "approved")], 40)
        : usersPage([userRow(PENDING, "pending")], 3);
    }
    return usersPage([userRow(NEWEST, "approved")], 40);
  });
  const subscriptions = { ok: true, accounts: [] } as unknown as AccountApiAdminSubscriptions;
  const fetchAccountApiAdminSubscriptions = vi.fn(async () => subscriptions);
  const numbers = overviewDocument();
  const fetchAccountApiAdminOverview = vi.fn(async () => {
    if (options.overview === "missing") {
      const { AccountApiRequestError } =
        await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
      throw new AccountApiRequestError({
        status: 404,
        code: "not_found",
        message: "No such route.",
        correlationId: null,
      });
    }
    return numbers;
  });
  const support: AccountApiAdminSupport = {
    ok: true,
    correlation_id: "qt-support",
    conversations: [
      { status: "open" },
      { status: "open" },
      { status: "pending" },
      { status: "resolved" },
    ] as AccountApiAdminSupport["conversations"],
    unread: 1,
    sees_all: true,
    can_reply: true,
    can_manage: true,
    statuses: ["open", "pending", "resolved"],
    priorities: ["low", "normal", "high", "urgent"],
  };
  const fetchAccountApiAdminSupport = vi.fn(async () => {
    if (options.support === "fails") throw new Error("upstream timeout");
    return support;
  });
  vi.doMock("@/lib/supabase/server", () => ({
    createServerAzureClient: vi.fn(async () => ({ getAccessToken: () => "bearer-token" })),
  }));
  vi.doMock("@/lib/dal/assurance-guard", () => ({
    getCurrentAssurance: vi.fn(async () => assurance),
  }));
  vi.doMock("next/navigation", () => ({ redirect: vi.fn() }));
  vi.doMock("@/lib/admin/account-api", async () => {
    const actual =
      await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
    return {
      ...actual,
      fetchAccountApiMe: vi.fn(async () => me),
      fetchAccountApiAdminMetrics: vi.fn(async () => ({ ok: true })),
      fetchAccountApiRoleReport: vi.fn(async () => null),
      fetchAccountApiAdminUsers,
      fetchAccountApiAdminSubscriptions,
      fetchAccountApiAdminSupport,
      fetchAccountApiAdminOverview,
    };
  });
  const access = await import("@/lib/admin/access");
  return {
    access,
    fetchAccountApiAdminUsers,
    fetchAccountApiAdminSubscriptions,
    fetchAccountApiAdminOverview,
    subscriptions,
    numbers,
  };
}

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("@/lib/supabase/server");
  vi.doUnmock("@/lib/dal/assurance-guard");
  vi.doUnmock("next/navigation");
  vi.doUnmock("@/lib/admin/account-api");
});

describe("the admin Overview's worklists", () => {
  it("reads the key numbers from admin/overview and the worklists as small filtered pages", async () => {
    const {
      access,
      fetchAccountApiAdminUsers,
      fetchAccountApiAdminSubscriptions,
      subscriptions,
      numbers,
    } = await load();
    const result = await access.getAdminDashboardAccess();
    expect(result).toMatchObject({
      status: "authorized",
      overview: numbers,
      // The service's own count over every account, not the queue page's.
      pendingApplications: 4,
      degraded: [],
      worklists: {
        support: { open: 2, waiting: 1, unread: 1 },
        trials: subscriptions,
        payments: subscriptions,
      },
    });
    if (result.status !== "authorized") throw new Error("expected the page");
    expect(result.worklists?.pending?.map((row) => row.user.user_id)).toEqual([PENDING]);
    expect(result.worklists?.newest?.map((row) => row.user.user_id)).toEqual([NEWEST]);
    expect(fetchAccountApiAdminUsers).toHaveBeenCalledWith("bearer-token", {
      limit: 6,
      offset: 0,
      access: "pending",
    });
    // Six rows of each list, filtered by the service; never a scan of every account.
    expect(fetchAccountApiAdminSubscriptions).toHaveBeenCalledWith("bearer-token", {
      filters: { trial_ending: true },
      limit: 6,
    });
    expect(fetchAccountApiAdminSubscriptions).toHaveBeenCalledWith("bearer-token", {
      filters: { past_due: true },
      limit: 6,
    });
    expect(fetchAccountApiAdminSubscriptions).toHaveBeenCalledTimes(2);
  });

  it("asks nothing and shows no key numbers to staff without overview:read", async () => {
    const harness = await load();
    vi.resetModules();
    vi.doMock("@/lib/admin/account-api", async () => {
      const actual =
        await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
      return {
        ...actual,
        fetchAccountApiMe: vi.fn(async () => ({
          ...me,
          role: { ...me.role, effective: "support" as const, database: "support" as const },
          capabilities: ["account:read-self", "account:read-any", "support:read"],
        })),
        fetchAccountApiAdminMetrics: vi.fn(async () => ({ ok: true })),
        fetchAccountApiRoleReport: vi.fn(async () => null),
        fetchAccountApiAdminUsers: harness.fetchAccountApiAdminUsers,
        fetchAccountApiAdminSubscriptions: harness.fetchAccountApiAdminSubscriptions,
        fetchAccountApiAdminSupport: vi.fn(async () => {
          throw new Error("not needed");
        }),
        fetchAccountApiAdminOverview: harness.fetchAccountApiAdminOverview,
      };
    });
    const access = await import("@/lib/admin/access");
    await expect(access.getAdminDashboardAccess()).resolves.toMatchObject({
      status: "authorized",
      overview: null,
      overviewAllowed: false,
      degraded: [],
    });
    expect(harness.fetchAccountApiAdminOverview).not.toHaveBeenCalled();
  });

  it("says the key numbers were not read on an Account API without admin/overview", async () => {
    const { access } = await load({ overview: "missing" });
    await expect(access.getAdminDashboardAccess()).resolves.toMatchObject({
      status: "authorized",
      overview: null,
      pendingApplications: 3,
      degraded: ["overview"],
    });
  });

  it("keeps the page when the support desk fails, and never takes the directory for the queue", async () => {
    const { access } = await load({ support: "fails", users: "ignores-filter" });
    await expect(access.getAdminDashboardAccess()).resolves.toMatchObject({
      status: "authorized",
      pendingApplications: 4,
      degraded: [],
      worklists: { pending: null, support: null },
    });
  });
});
