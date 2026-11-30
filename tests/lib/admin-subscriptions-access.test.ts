import type {
  AccountApiAdminPlans,
  AccountApiAdminSubscriptions,
  AccountApiMe,
} from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const TARGET_ID = "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66";

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: { user_id: OWNER_ID, email: "owner@example.test", is_active: true },
  role: {
    effective: "owner",
    database: "owner",
    legacy: "admin",
    mismatch: "expected-owner-projection",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any", "audit:read", "subscription:write"],
  environment: "production",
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

/** One page of the list: one account at 299 of 300, measured against its own allowance. */
const subscriptions: AccountApiAdminSubscriptions = {
  ok: true,
  correlation_id: "qt-subscriptions",
  generated_at: "2026-09-12T11:00:00Z",
  plans: { free: 2, professional: 1 },
  total_accounts: 3,
  accounts: [
    {
      user_id: TARGET_ID,
      email: "person@example.test",
      name: "Pat Person",
      role: "user",
      is_active: true,
      access_status: "approved",
      plan: "pro",
      stored_tier: "pro",
      stored_plan: "pro",
      plan_source: "staff",
      trial_ends_at: null,
      trial_live: false,
      trial_ending: false,
      entitlement_version: 6,
      billing: null,
      usage: {
        ai_chat: {
          used: 299,
          reserved: 0,
          limit: 300,
          period_key: "2026-09",
          resets_at: "2026-10-01T00:00:00Z",
          standing: "near",
          origin: "plan",
        },
      },
      over_allowance: true,
      ai_spend: { month_usd: 1.2, today_usd: 0.1, daily_budget_usd: 5 },
      chat_model: "claude-haiku",
      research_model: "claude-sonnet",
      ai_daily_budget_usd: 5,
      overrides: [],
    },
  ],
  pagination: { limit: 50, offset: 0, total: 1, has_more: false },
};

const plans: AccountApiAdminPlans = {
  ok: true,
  correlation_id: "qt-plans",
  generated_at: "2026-09-12T11:00:00Z",
  can_edit: true,
  settings: [{ key: "ai_chat", kind: "quota", unit: "messages a month", unlimited_allowed: true }],
  models: ["claude-haiku", "claude-sonnet", "claude-opus"],
  ai_daily_budget_ceiling_usd: 100,
  plans: [],
  trial: {
    plan: "trial",
    revision: 0,
    updated_at: null,
    updated_by: null,
    effective: {},
    defaults: {},
    overrides: {},
    accounts: { total: 0, active: 0, on_trial: 0 },
  },
};

const auditEvents = {
  ok: true as const,
  correlation_id: "qt-audit",
  generated_at: "2026-09-12T11:00:00Z",
  pagination: { limit: 25, offset: 0, has_more: false, next_offset: null },
  filters: {},
  events: [
    {
      id: "evt-old",
      subject_user_id: TARGET_ID,
      subject_email: "person@example.test",
      actor_user_id: OWNER_ID,
      actor_email: "owner@example.test",
      session_id: null,
      event_type: "account.subscription_changed",
      outcome: "success" as const,
      source: "account-api",
      request_id: "qt-req",
      occurred_at: "2026-09-01T00:00:00Z",
      created_at: "2026-09-01T00:00:00Z",
      summary: { actor_role: "owner" },
    },
  ],
};

type HarnessOptions = {
  mePayload?: AccountApiMe;
  assurancePayload?: AssuranceState;
  failList?: boolean;
  failPlans?: boolean;
};

async function loadHarness(options: HarnessOptions = {}) {
  vi.resetModules();

  const fetchAccountApiMe = vi.fn(async () => options.mePayload ?? me);
  const fetchAccountApiAdminSubscriptions = vi.fn(async () => {
    if (options.failList) throw new Error("unavailable");
    return subscriptions;
  });
  const fetchAccountApiAdminPlans = vi.fn(async () => {
    if (options.failPlans) throw new Error("unavailable");
    return plans;
  });
  const fetchAccountApiAdminUsers = vi.fn(async () => {
    throw new Error("the list must not be built from the directory any more");
  });
  const fetchAccountApiAdminUserEntitlements = vi.fn(async () => {
    throw new Error("the list must not read accounts one by one any more");
  });
  const fetchAccountApiAdminAuditEvents = vi.fn(async () => auditEvents);
  const getCurrentAssurance = vi.fn(async () => options.assurancePayload ?? assurance);
  const redirect = vi.fn((destination: string) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  });
  const createServerAzureClient = vi.fn(async () => ({
    getAccessToken: () => "bearer-token",
  }));

  vi.doMock("@/lib/supabase/server", () => ({ createServerAzureClient }));
  vi.doMock("@/lib/dal/assurance-guard", () => ({ getCurrentAssurance }));
  vi.doMock("next/navigation", () => ({ redirect }));
  vi.doMock("@/lib/admin/account-api", async () => {
    const actual =
      await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
    return {
      ...actual,
      fetchAccountApiMe,
      fetchAccountApiAdminSubscriptions,
      fetchAccountApiAdminPlans,
      fetchAccountApiAdminUsers,
      fetchAccountApiAdminUserEntitlements,
      fetchAccountApiAdminAuditEvents,
    };
  });

  const access = await import("@/lib/admin/access");
  return {
    access,
    fetchAccountApiAdminSubscriptions,
    fetchAccountApiAdminPlans,
    fetchAccountApiAdminUsers,
    fetchAccountApiAdminUserEntitlements,
    fetchAccountApiAdminAuditEvents,
  };
}

describe("admin subscriptions access", () => {
  it("reads every account from the service's list in one read, with the page and filters asked", async () => {
    const harness = await loadHarness();

    const result = await harness.access.getAdminSubscriptionsAccess(
      { plan: "pro", over_allowance: true },
      25,
      50,
    );

    expect(result.status).toBe("authorized");
    if (result.status !== "authorized") return;
    expect(result.subscriptions?.accounts[0]?.usage.ai_chat?.used).toBe(299);
    // The limit comes back with the spend, so the page never has to guess it from a plan.
    expect(result.subscriptions?.accounts[0]?.usage.ai_chat?.limit).toBe(300);
    expect(harness.fetchAccountApiAdminSubscriptions).toHaveBeenCalledWith("bearer-token", {
      filters: { plan: "pro", over_allowance: true },
      limit: 25,
      offset: 50,
    });
    expect(result.filters).toEqual({ plan: "pro", over_allowance: true });
    expect(result.degraded).toEqual([]);
    // No sampling: nothing is read account by account any more.
    expect(harness.fetchAccountApiAdminUsers).not.toHaveBeenCalled();
    expect(harness.fetchAccountApiAdminUserEntitlements).not.toHaveBeenCalled();
  });

  it("reads every kind of plan and allowance change into one log", async () => {
    const harness = await loadHarness();

    const result = await harness.access.getAdminSubscriptionsAccess();

    expect(result.status).toBe("authorized");
    if (result.status !== "authorized") return;
    expect(result.canReadChanges).toBe(true);
    const asked = harness.fetchAccountApiAdminAuditEvents.mock.calls.map(
      (call) =>
        (call as unknown as [string, { filters: { event_type: string } }])[1].filters.event_type,
    );
    expect(asked).toEqual([
      "account.subscription_changed",
      "account.entitlement_changed",
      "account.usage_reset",
      "plan.settings_changed",
    ]);
  });

  it("keeps the change log when the list could not be read", async () => {
    const harness = await loadHarness({ failList: true });

    const result = await harness.access.getAdminSubscriptionsAccess();

    expect(result.status).toBe("authorized");
    if (result.status !== "authorized") return;
    expect(result.subscriptions).toBeNull();
    expect(result.degraded).toEqual(["accounts"]);
    expect(result.changes.length).toBeGreaterThan(0);
  });

  it("does not read the change log without the audit capability", async () => {
    const harness = await loadHarness({
      mePayload: { ...me, capabilities: ["account:read-self", "account:read-any"] },
    });

    const result = await harness.access.getAdminSubscriptionsAccess();

    expect(result.status).toBe("authorized");
    if (result.status !== "authorized") return;
    expect(result.canReadChanges).toBe(false);
    expect(result.changes).toEqual([]);
    expect(harness.fetchAccountApiAdminAuditEvents).not.toHaveBeenCalled();
  });

  it("refuses a caller with no administration access before any read", async () => {
    const harness = await loadHarness({
      mePayload: { ...me, capabilities: ["account:read-self"] },
    });

    await expect(harness.access.getAdminSubscriptionsAccess()).resolves.toMatchObject({
      status: "forbidden",
    });
    expect(harness.fetchAccountApiAdminSubscriptions).not.toHaveBeenCalled();
  });

  it("refuses a privileged caller who owes a second factor", async () => {
    const harness = await loadHarness({
      assurancePayload: { ...assurance, currentLevel: "aal1", challengeRequired: true },
    });

    await expect(harness.access.getAdminSubscriptionsAccess()).resolves.toMatchObject({
      status: "mfa-required",
    });
    expect(harness.fetchAccountApiAdminSubscriptions).not.toHaveBeenCalled();
  });
});

describe("admin plans access", () => {
  it("lets the Owner edit only when the session holds the capability and the service agrees", async () => {
    const owner = await loadHarness({
      mePayload: { ...me, capabilities: [...me.capabilities, "plans:write"] },
    });
    await expect(owner.access.getAdminPlansAccess()).resolves.toMatchObject({
      status: "authorized",
      canEdit: true,
    });

    const admin = await loadHarness();
    await expect(admin.access.getAdminPlansAccess()).resolves.toMatchObject({
      status: "authorized",
      canEdit: false,
    });
  });

  it("says the plans could not be read rather than drawing an empty table", async () => {
    const harness = await loadHarness({ failPlans: true });
    await expect(harness.access.getAdminPlansAccess()).resolves.toMatchObject({
      status: "unavailable",
    });
  });

  it("refuses a caller with no administration access, or one owing a second factor, before any read", async () => {
    const customer = await loadHarness({
      mePayload: { ...me, capabilities: ["account:read-self"] },
    });
    await expect(customer.access.getAdminPlansAccess()).resolves.toMatchObject({
      status: "forbidden",
    });
    expect(customer.fetchAccountApiAdminPlans).not.toHaveBeenCalled();

    const owing = await loadHarness({
      assurancePayload: { ...assurance, currentLevel: "aal1", challengeRequired: true },
    });
    await expect(owing.access.getAdminPlansAccess()).resolves.toMatchObject({
      status: "mfa-required",
    });
    expect(owing.fetchAccountApiAdminPlans).not.toHaveBeenCalled();
  });
});
