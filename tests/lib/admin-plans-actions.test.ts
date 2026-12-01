import type { AccountApiAdminPlans, AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { INITIAL_ADMIN_PLAN_EDIT_STATE } from "@/lib/admin/plans";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminPlans: vi.fn(),
  updateAccountApiAdminPlan: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  revalidatePath: vi.fn(),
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
    fetchAccountApiAdminPlans: mocks.fetchAccountApiAdminPlans,
    updateAccountApiAdminPlan: mocks.updateAccountApiAdminPlan,
  };
});

import { updateAdminPlan } from "@/app/admin/plans/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";
import { parsePlanForm, parseTrialForm } from "@/lib/admin/plans";
import { SameOriginActionError } from "@/lib/security/action-origin";

const owner: AccountApiMe = {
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
  capabilities: ["account:read-self", "account:read-any", "subscription:write", "plans:write"],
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

const SETTINGS: AccountApiAdminPlans["settings"] = [
  {
    key: "ai_chat",
    kind: "quota",
    unit: "messages a month",
    maximum: 1_000_000,
    unlimited_allowed: true,
  },
  { key: "history_years", kind: "ceiling", unit: "years", maximum: 100, unlimited_allowed: true },
  { key: "export", kind: "switch", unit: "" },
  {
    key: "chat_model",
    kind: "model",
    unit: "",
    choices: ["claude-haiku", "claude-sonnet", "claude-opus"],
  },
  { key: "ai_daily_budget_usd", kind: "budget", unit: "USD a day", maximum: 100, places: 2 },
];

const plans: AccountApiAdminPlans = {
  ok: true,
  correlation_id: "qt-plans",
  generated_at: "2026-11-30T10:00:00Z",
  can_edit: true,
  settings: SETTINGS,
  models: ["claude-haiku", "claude-sonnet", "claude-opus"],
  ai_daily_budget_ceiling_usd: 100,
  plans: ["free", "pro", "desk", "teams"].map((plan) => ({
    plan,
    revision: 0,
    updated_at: null,
    updated_by: null,
    effective: {},
    defaults: {},
    overrides: {},
    accounts: { total: 3, active: 3, on_trial: 0 },
  })),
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

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  data.set("plan", "pro");
  data.set("expectedRevision", "2");
  data.set("confirm", "on");
  for (const [key, value] of Object.entries(fields)) {
    if (value === "") data.delete(key);
    else data.set(key, value);
  }
  return data;
}

describe("reading a plan form", () => {
  it("leaves out every value left to the default, and reads the others by their kind", () => {
    const parsed = parsePlanForm(
      form({
        "mode:ai_chat": "set",
        "value:ai_chat": "500",
        "mode:history_years": "unlimited",
        "mode:export": "set",
        "value:export": "off",
        "mode:chat_model": "set",
        "value:chat_model": "claude-sonnet",
        "mode:ai_daily_budget_usd": "set",
        "value:ai_daily_budget_usd": "7.5",
      }),
      SETTINGS,
    );
    expect(parsed).toEqual({
      ok: true,
      overrides: {
        ai_chat: 500,
        history_years: null,
        export: false,
        chat_model: "claude-sonnet",
        ai_daily_budget_usd: 7.5,
      },
    });
    expect(parsePlanForm(form({}), SETTINGS)).toEqual({ ok: true, overrides: {} });
  });

  it.each([
    [{ "mode:ai_chat": "set", "value:ai_chat": "-1" }, "ai_chat"],
    [{ "mode:ai_chat": "set", "value:ai_chat": "1.5" }, "ai_chat"],
    [{ "mode:ai_chat": "set", "value:ai_chat": "" }, "ai_chat"],
    [{ "mode:history_years": "set", "value:history_years": "101" }, "history_years"],
    [{ "mode:export": "unlimited" }, "export"],
    [{ "mode:export": "set", "value:export": "maybe" }, "export"],
    [{ "mode:chat_model": "set", "value:chat_model": "gpt-5" }, "chat_model"],
    [
      { "mode:ai_daily_budget_usd": "set", "value:ai_daily_budget_usd": "100.01" },
      "ai_daily_budget_usd",
    ],
    [
      { "mode:ai_daily_budget_usd": "set", "value:ai_daily_budget_usd": "0.005" },
      "ai_daily_budget_usd",
    ],
    [{ "mode:ai_chat": "sideways" }, "ai_chat"],
  ])("refuses %j and names %s", (fields, key) => {
    const parsed = parsePlanForm(form(fields), SETTINGS);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.key).toBe(key);
  });

  it("reads the trial's three values and refuses Free as a trial plan", () => {
    expect(
      parseTrialForm(
        form({
          "mode:plan": "set",
          "value:plan": "pro",
          "mode:days": "set",
          "value:days": "30",
          "mode:deep_research_cap": "unlimited",
        }),
        ["free", "pro", "desk", "teams"],
      ),
    ).toEqual({ ok: true, overrides: { plan: "pro", days: 30, deep_research_cap: null } });
    expect(
      parseTrialForm(form({ "mode:plan": "set", "value:plan": "free" }), ["free", "pro"]).ok,
    ).toBe(false);
    expect(parseTrialForm(form({ "mode:days": "set", "value:days": "91" }), ["pro"]).ok).toBe(
      false,
    );
  });
});

describe("updateAdminPlan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
    mocks.fetchAccountApiMe.mockResolvedValue(owner);
    mocks.getCurrentAssurance.mockResolvedValue(assurance);
    mocks.fetchAccountApiAdminPlans.mockResolvedValue(plans);
    mocks.updateAccountApiAdminPlan.mockResolvedValue({
      ok: true,
      correlation_id: "qt-put",
      plan: "pro",
      revision: 3,
      changed: ["ai_chat"],
      affected_accounts: 12,
      unchanged: false,
      overrides: { ai_chat: 500 },
      effective: { ai_chat: 500 },
      event: { id: "e", event_type: "plan.settings_changed" },
    });
  });

  it("checks the origin before reading anything, and reads nothing for another origin", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());

    const result = await updateAdminPlan(
      INITIAL_ADMIN_PLAN_EDIT_STATE,
      form({ "mode:ai_chat": "set", "value:ai_chat": "500" }),
    );

    expect(result.status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
    expect(mocks.fetchAccountApiMe).not.toHaveBeenCalled();
    expect(mocks.updateAccountApiAdminPlan).not.toHaveBeenCalled();
  });

  it("saves the plan with the revision the form was drawn from and says how many accounts it reaches", async () => {
    const result = await updateAdminPlan(
      INITIAL_ADMIN_PLAN_EDIT_STATE,
      form({ "mode:ai_chat": "set", "value:ai_chat": "500", reason: " relaunch  of Terminal " }),
    );

    expect(result.status).toBe("success");
    expect(result.message).toContain("Terminal saved: 1 value changed");
    expect(result.message).toContain("12 accounts");
    const [token, plan, body, options] = mocks.updateAccountApiAdminPlan.mock.calls[0]!;
    expect(token).toBe("token");
    expect(plan).toBe("pro");
    expect(body).toEqual({
      expected_revision: 2,
      overrides: { ai_chat: 500 },
      reason: "relaunch of Terminal",
    });
    expect(String(options.idempotencyKey)).toMatch(/^portal-/u);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/plans");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/subscriptions");
  });

  it("refuses an Admin before anything is written", async () => {
    mocks.fetchAccountApiMe.mockResolvedValue({
      ...owner,
      role: { ...owner.role, effective: "admin" },
      capabilities: ["account:read-self", "account:read-any", "subscription:write"],
    });

    const result = await updateAdminPlan(
      INITIAL_ADMIN_PLAN_EDIT_STATE,
      form({ "mode:ai_chat": "set", "value:ai_chat": "500" }),
    );

    expect(result).toMatchObject({
      status: "error",
      message: "Only the Owner can change what a plan grants.",
    });
    expect(mocks.updateAccountApiAdminPlan).not.toHaveBeenCalled();
  });

  it("asks for a passkey proof first when the session's is stale", async () => {
    mocks.getCurrentAssurance.mockResolvedValue({
      ...assurance,
      passkey: { enrolled: true, required: true, fresh: false, verified: true },
    });

    const result = await updateAdminPlan(
      INITIAL_ADMIN_PLAN_EDIT_STATE,
      form({ "mode:ai_chat": "set", "value:ai_chat": "500" }),
    );

    expect(result.message).toContain("passkey");
    expect(mocks.updateAccountApiAdminPlan).not.toHaveBeenCalled();
  });

  it.each([
    [{ plan: "gold" }],
    [{ plan: "" }],
    [{ expectedRevision: "two" }],
    [{ confirm: "" }],
    [{ reason: "x".repeat(201) }],
    [{ "mode:ai_chat": "set", "value:ai_chat": "lots" }],
  ])("sends nothing for a form like %j", async (fields) => {
    const result = await updateAdminPlan(INITIAL_ADMIN_PLAN_EDIT_STATE, form(fields));

    expect(result.status).toBe("error");
    expect(mocks.updateAccountApiAdminPlan).not.toHaveBeenCalled();
  });

  it("says somebody else changed the plan when the revision is stale, and passes on a refused value", async () => {
    mocks.updateAccountApiAdminPlan.mockRejectedValueOnce(
      new AccountApiRequestError({
        status: 409,
        code: "revision_conflict",
        message: "stale",
        correlationId: null,
        details: { revision: 3 },
      }),
    );
    const stale = await updateAdminPlan(INITIAL_ADMIN_PLAN_EDIT_STATE, form({}));
    expect(stale.status).toBe("conflict");
    expect(stale.message).toContain("Somebody changed this plan");

    mocks.updateAccountApiAdminPlan.mockRejectedValueOnce(
      new AccountApiRequestError({
        status: 400,
        code: "malformed_request",
        message: "bad",
        correlationId: null,
        details: { ai_daily_budget_usd: "expected 0..100 US dollars a day" },
      }),
    );
    const refused = await updateAdminPlan(INITIAL_ADMIN_PLAN_EDIT_STATE, form({}));
    expect(refused).toMatchObject({
      status: "error",
      message: "Expected 0..100 US dollars a day",
      field: "ai_daily_budget_usd",
    });
  });
});
