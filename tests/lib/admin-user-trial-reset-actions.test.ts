import type { AccountApiAdminUserEntitlements, AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import {
  INITIAL_ADMIN_ENTITLEMENT_OVERRIDE_STATE,
  INITIAL_ADMIN_SUBSCRIPTION_PLAN_STATE,
  INITIAL_ADMIN_TRIAL_STATE,
  INITIAL_ADMIN_USAGE_RESET_STATE,
} from "@/lib/admin/subscription";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const TARGET_ID = "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminUserEntitlements: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  resetAccountApiAdminUserUsage: vi.fn(),
  revalidatePath: vi.fn(),
  setAccountApiAdminUserEntitlement: vi.fn(),
  setAccountApiAdminUserSubscription: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({ getCurrentAssurance: mocks.getCurrentAssurance }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/security/action-origin", async () => {
  const actual = await vi.importActual<typeof import("@/lib/security/action-origin")>(
    "@/lib/security/action-origin",
  );
  return { ...actual, requireSameOriginServerAction: mocks.requireSameOriginServerAction };
});
vi.mock("@/lib/admin/account-api", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
  return {
    ...actual,
    fetchAccountApiMe: mocks.fetchAccountApiMe,
    fetchAccountApiAdminUserEntitlements: mocks.fetchAccountApiAdminUserEntitlements,
    resetAccountApiAdminUserUsage: mocks.resetAccountApiAdminUserUsage,
    setAccountApiAdminUserEntitlement: mocks.setAccountApiAdminUserEntitlement,
    setAccountApiAdminUserSubscription: mocks.setAccountApiAdminUserSubscription,
  };
});

import {
  resetAdminUserUsage,
  updateAdminUserEntitlement,
  updateAdminUserSubscription,
  updateAdminUserTrial,
} from "@/app/admin/users/[userId]/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";
import { SameOriginActionError } from "@/lib/security/action-origin";

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: { user_id: OWNER_ID, email: "owner@example.test", is_active: true },
  role: {
    effective: "owner",
    database: "owner",
    legacy: null,
    mismatch: "missing-in-legacy",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any", "subscription:write"],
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

const current: AccountApiAdminUserEntitlements = {
  ok: true,
  correlation_id: "qt-entitlements",
  user_id: TARGET_ID,
  profile_version: 11,
  plan: "desk",
  stored_plan: "free",
  trial_ends_at: "2026-12-03T00:00:00Z",
  entitlement_version: 4,
  generated_at: "2026-11-30T00:00:00Z",
  ttl_seconds: 300,
  features: {},
};

const receipt = {
  user_id: TARGET_ID,
  plan: "free",
  previous_plan: "free",
  profile_version: 12,
  entitlement_version: 5,
  overrides: [],
  trial_ends_at: "2026-12-20T00:00:00Z",
  unchanged: false,
  event: { id: "evt", event_type: "account.subscription_changed" },
  replayed: false,
  legacy_mirrored: true,
};

function data(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
  mocks.fetchAccountApiMe.mockResolvedValue(me);
  mocks.getCurrentAssurance.mockResolvedValue(assurance);
  mocks.fetchAccountApiAdminUserEntitlements.mockResolvedValue(current);
  mocks.setAccountApiAdminUserSubscription.mockResolvedValue(receipt);
  mocks.setAccountApiAdminUserEntitlement.mockResolvedValue({ ...receipt, plan: "pro" });
  mocks.resetAccountApiAdminUserUsage.mockResolvedValue({
    ok: true,
    correlation_id: "qt-reset",
    user_id: TARGET_ID,
    period_keys: { ai_chat: "2026-11", deep_research: "2026-11" },
    cleared: { ai_chat: 20, deep_research: 1 },
    event: { id: "e", event_type: "account.usage_reset" },
  });
});

describe("trials", () => {
  it("extends a trial on the account's own plan, read from the service and not from the form", async () => {
    const result = await updateAdminUserTrial(
      INITIAL_ADMIN_TRIAL_STATE,
      data({ userId: TARGET_ID, trialDays: "21", intent: "grant", confirm: "on", plan: "teams" }),
    );

    expect(result.status).toBe("success");
    expect(result.message).toContain("Trial running until 2026-12-20");
    expect(mocks.setAccountApiAdminUserSubscription).toHaveBeenCalledWith(
      "token",
      TARGET_ID,
      { plan: "free", expected_profile_version: 11, trial_days: 21 },
      expect.objectContaining({ idempotencyKey: expect.stringMatching(/^portal-/u) }),
    );
  });

  it("ends a running trial with no days", async () => {
    await updateAdminUserTrial(
      INITIAL_ADMIN_TRIAL_STATE,
      data({ userId: TARGET_ID, intent: "end", confirm: "on" }),
    );

    expect(mocks.setAccountApiAdminUserSubscription.mock.calls[0]![2]).toMatchObject({
      trial_days: 0,
    });
  });

  it.each([
    [{ userId: "not-an-id", trialDays: "14", intent: "grant", confirm: "on" }],
    [{ userId: TARGET_ID, trialDays: "0", intent: "grant", confirm: "on" }],
    [{ userId: TARGET_ID, trialDays: "91", intent: "grant", confirm: "on" }],
    [{ userId: TARGET_ID, trialDays: "14", intent: "grant" }],
    [{ userId: OWNER_ID, trialDays: "14", intent: "grant", confirm: "on" }],
  ])("writes nothing for %j", async (fields) => {
    const result = await updateAdminUserTrial(INITIAL_ADMIN_TRIAL_STATE, data(fields));

    expect(result.status).toBe("error");
    expect(mocks.setAccountApiAdminUserSubscription).not.toHaveBeenCalled();
  });

  it("checks the origin before reading anything", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());

    const result = await updateAdminUserTrial(
      INITIAL_ADMIN_TRIAL_STATE,
      data({ userId: TARGET_ID, trialDays: "14", intent: "grant", confirm: "on" }),
    );

    expect(result.status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
  });

  it("says a paid subscription governs the plan when the service answers billing_conflict", async () => {
    mocks.setAccountApiAdminUserSubscription.mockRejectedValue(
      new AccountApiRequestError({
        status: 409,
        code: "billing_conflict",
        message: "conflict",
        correlationId: null,
        details: { reason: "paid_subscription" },
      }),
    );

    const trial = await updateAdminUserTrial(
      INITIAL_ADMIN_TRIAL_STATE,
      data({ userId: TARGET_ID, trialDays: "14", intent: "grant", confirm: "on" }),
    );
    const plan = await updateAdminUserSubscription(
      INITIAL_ADMIN_SUBSCRIPTION_PLAN_STATE,
      data({ userId: TARGET_ID, plan: "desk", expectedProfileVersion: "4", confirm: "on" }),
    );

    expect(trial.message).toContain("paid for through Razorpay");
    expect(plan.status).toBe("error");
    expect(plan.message).toContain("paid for through Razorpay");
  });
});

describe("usage reset", () => {
  it("gives the month back for the features ticked, with the reason", async () => {
    const result = await resetAdminUserUsage(
      INITIAL_ADMIN_USAGE_RESET_STATE,
      data({
        userId: TARGET_ID,
        "reset:ai_chat": "on",
        "reset:deep_research": "on",
        reason: "two  reports failed",
        confirm: "on",
      }),
    );

    expect(result.status).toBe("success");
    expect(result.message).toContain("AI chat: 20 given back");
    expect(mocks.resetAccountApiAdminUserUsage).toHaveBeenCalledWith(
      "token",
      TARGET_ID,
      { features: ["ai_chat", "deep_research"], reason: "two reports failed" },
      expect.objectContaining({ idempotencyKey: expect.stringMatching(/^portal-/u) }),
    );
  });

  it.each([
    [{ userId: TARGET_ID, reason: "two reports failed", confirm: "on" }],
    [{ userId: TARGET_ID, "reset:ai_chat": "on", reason: "short", confirm: "on" }],
    [{ userId: TARGET_ID, "reset:ai_chat": "on", reason: "two reports failed" }],
    [{ userId: OWNER_ID, "reset:ai_chat": "on", reason: "two reports failed", confirm: "on" }],
  ])("resets nothing for %j", async (fields) => {
    const result = await resetAdminUserUsage(INITIAL_ADMIN_USAGE_RESET_STATE, data(fields));

    expect(result.status).toBe("error");
    expect(mocks.resetAccountApiAdminUserUsage).not.toHaveBeenCalled();
  });

  it("refuses a session without the subscriptions capability", async () => {
    mocks.fetchAccountApiMe.mockResolvedValue({
      ...me,
      capabilities: ["account:read-self", "account:read-any"],
    });

    const result = await resetAdminUserUsage(
      INITIAL_ADMIN_USAGE_RESET_STATE,
      data({
        userId: TARGET_ID,
        "reset:ai_chat": "on",
        reason: "two reports failed",
        confirm: "on",
      }),
    );

    expect(result.status).toBe("error");
    expect(mocks.resetAccountApiAdminUserUsage).not.toHaveBeenCalled();
  });
});

describe("overrides of a plan value", () => {
  it("sends a model or a day's budget as value", async () => {
    const model = await updateAdminUserEntitlement(
      INITIAL_ADMIN_ENTITLEMENT_OVERRIDE_STATE,
      data({
        userId: TARGET_ID,
        featureKey: "chat_model",
        intent: "grant",
        planValue: "claude-opus",
        expiresInDays: "90",
        reason: "Fund pilot, agreed",
      }),
    );
    const budget = await updateAdminUserEntitlement(
      INITIAL_ADMIN_ENTITLEMENT_OVERRIDE_STATE,
      data({
        userId: TARGET_ID,
        featureKey: "ai_daily_budget_usd",
        intent: "grant",
        planValue: "12.50",
        expiresInDays: "30",
        reason: "Fund pilot, agreed",
      }),
    );

    expect(model.message).toContain("Chat model override (Claude Opus) recorded");
    expect(budget.message).toContain("AI spend a day override ($12.50 a day) recorded");
    expect(mocks.setAccountApiAdminUserEntitlement.mock.calls[0]![2]).toEqual({
      feature_key: "chat_model",
      value: "claude-opus",
      expires_in_days: 90,
      reason: "Fund pilot, agreed",
    });
    expect(mocks.setAccountApiAdminUserEntitlement.mock.calls[1]![2]).toEqual({
      feature_key: "ai_daily_budget_usd",
      value: 12.5,
      expires_in_days: 30,
      reason: "Fund pilot, agreed",
    });
  });

  it.each([
    [{ featureKey: "chat_model", planValue: "gpt-5" }],
    [{ featureKey: "ai_daily_budget_usd", planValue: "101" }],
    [{ featureKey: "ai_daily_budget_usd", planValue: "lots" }],
    [{ featureKey: "price", planValue: "1" }],
  ])("sends nothing for %j", async (fields) => {
    const result = await updateAdminUserEntitlement(
      INITIAL_ADMIN_ENTITLEMENT_OVERRIDE_STATE,
      data({
        userId: TARGET_ID,
        intent: "grant",
        expiresInDays: "90",
        reason: "Fund pilot, agreed",
        ...fields,
      }),
    );

    expect(result.status).toBe("error");
    expect(mocks.setAccountApiAdminUserEntitlement).not.toHaveBeenCalled();
  });
});
