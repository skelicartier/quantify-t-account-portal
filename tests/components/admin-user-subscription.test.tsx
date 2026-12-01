import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminUserSubscription } from "@/components/admin/admin-user-subscription";
import type {
  AccountApiAdminUserEntitlements,
  AccountApiAdminUserUsage,
} from "@/lib/admin/account-api";
import {
  INITIAL_ADMIN_SUBSCRIPTION_PLAN_STATE,
  type AdminEntitlementOverrideState,
  type AdminSubscriptionPlanState,
  type AdminTrialState,
  type AdminUsageResetState,
} from "@/lib/admin/subscription";

const TARGET_ID = "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66";
const NOW = Date.parse("2026-09-12T12:00:00Z");

const usage: AccountApiAdminUserUsage = {
  ok: true,
  correlation_id: "qt-usage",
  user_id: TARGET_ID,
  plan: "pro",
  generated_at: "2026-09-12T11:59:00Z",
  counters: [],
};

/** The service's own resolution for a Pro account with one override and an edited plan. */
const entitlements: AccountApiAdminUserEntitlements = {
  ok: true,
  correlation_id: "qt-entitlements",
  user_id: TARGET_ID,
  profile_version: 7,
  plan: "pro",
  entitlement_version: 9,
  chat_model: "claude-opus",
  research_model: "claude-sonnet",
  generated_at: "2026-09-12T11:59:00Z",
  ttl_seconds: 300,
  ai_daily_budget_usd: 7.5,
  plan_defaults: {
    ai_chat: 500,
    deep_research: 10,
    export: true,
    watchlists: 25,
    chat_model: "claude-haiku",
    research_model: "claude-sonnet",
    ai_daily_budget_usd: 7.5,
  },
  features: {
    ai_chat: {
      period: "month",
      source: "plan",
      limit: 500,
      used: 250,
      reserved: 4,
      remaining: 246,
      period_key: "2026-09",
      resets_at: "2026-10-01T00:00:00Z",
    },
    deep_research: {
      period: "month",
      source: "override",
      limit: 100,
      used: 3,
      reserved: 0,
      remaining: 97,
      period_key: "2026-09",
      resets_at: "2026-10-01T00:00:00Z",
      reason: "Northgate pilot",
    },
    export: { period: "lifetime", source: "plan", enabled: true },
    watchlists: {
      period: "lifetime",
      source: "plan",
      limit: 25,
      used: 0,
      reserved: 0,
      remaining: 25,
    },
  },
  origins: { ai_chat: "plan", deep_research: "override", export: "plan", watchlists: "plan" },
  plan_values: {
    chat_model: {
      value: "claude-opus",
      source: "override",
      reason: "Fund pilot",
      expires_at: null,
    },
    research_model: { value: "claude-sonnet", source: "plan", reason: "", expires_at: null },
    ai_daily_budget_usd: { value: 7.5, source: "plan", reason: "", expires_at: null },
  },
  overrides: [
    {
      feature_key: "deep_research",
      value: 100,
      source: "override",
      reason: "Northgate pilot, agreed 60 days",
      effective_from: "2026-09-01T00:00:00Z",
      effective_to: "2026-11-01T00:00:00Z",
      active: true,
    },
    {
      feature_key: "chat_model",
      value: "claude-opus",
      source: "override",
      reason: "Fund pilot",
      effective_from: "2026-09-01T00:00:00Z",
      effective_to: "2026-10-01T00:00:00Z",
      active: true,
    },
  ],
  trial_live: false,
  trial_plan: "desk",
  trial_days_default: 14,
  effective_plan: "pro",
  ai_spend: { month_usd: 2.5, today_usd: 0.75 },
};

const planNoop = async (state: AdminSubscriptionPlanState) => state;
const overrideNoop = async (state: AdminEntitlementOverrideState) => state;
const trialNoop = async (state: AdminTrialState) => state;
const resetNoop = async (state: AdminUsageResetState) => state;

function row(name: string) {
  return screen.getByRole("row", { name: new RegExp(`^${name}`, "iu") });
}

function renderManaged(overrides: Partial<Parameters<typeof AdminUserSubscription>[0]> = {}) {
  return render(
    <AdminUserSubscription
      userId={TARGET_ID}
      storedTier="pro"
      usage={usage}
      entitlements={entitlements}
      canManage
      isSelf={false}
      planAction={planNoop}
      overrideAction={overrideNoop}
      trialAction={trialNoop}
      resetAction={resetNoop}
      now={NOW}
      {...overrides}
    />,
  );
}

describe("AdminUserSubscription", () => {
  it("shows every limit with what the plan gives, what this account has, its use and its source", () => {
    renderManaged();

    const chat = within(row("AI chat")).getAllByRole("cell");
    expect(chat[0]).toHaveTextContent("500 messages a month");
    expect(chat[1]).toHaveTextContent("500 messages a month");
    expect(chat[2]).toHaveTextContent("254 of 500");
    expect(chat[3]).toHaveTextContent("Plan");

    const research = within(row("Deep Research")).getAllByRole("cell");
    expect(research[0]).toHaveTextContent("10 reports a month");
    expect(research[1]).toHaveTextContent("100 reports a month");
    expect(research[3]).toHaveTextContent("Override");
    expect(research[3]).toHaveTextContent("Northgate pilot, agreed 60 days");
    expect(research[3]).toHaveTextContent(/expires/iu);

    const model = within(row("Chat model")).getAllByRole("cell");
    expect(model[0]).toHaveTextContent("Claude Haiku");
    expect(model[1]).toHaveTextContent("Claude Opus");
    expect(model[3]).toHaveTextContent("Override");

    const budget = within(row("AI spend a day")).getAllByRole("cell");
    expect(budget[1]).toHaveTextContent("$7.50 a day");
    expect(budget[2]).toHaveTextContent("$0.75 today");
    expect(budget[2]).toHaveTextContent("$2.50 this month");
  });

  it("names a trial as the source of a trialist's values and says when it ends", () => {
    renderManaged({
      storedTier: "free",
      entitlements: {
        ...entitlements,
        plan: "desk",
        stored_plan: "free",
        trial_ends_at: "2026-09-20T00:00:00Z",
        trial_live: true,
        origins: { ...entitlements.origins, ai_chat: "trial" },
      },
    });

    expect(screen.getByRole("heading", { name: "Terminal Pro plan (trial)" })).toBeVisible();
    expect(within(row("AI chat")).getAllByRole("cell")[3]).toHaveTextContent("Trial");
    expect(screen.getByRole("button", { name: "Extend trial" })).toBeVisible();
    expect(screen.getByRole("button", { name: "End trial now" })).toBeVisible();
  });

  it("starts the plan form from the profile version the service read, not from one", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const planAction = vi.fn(async (_state: AdminSubscriptionPlanState, data: FormData) => {
      submissions.push(data);
      return { ...INITIAL_ADMIN_SUBSCRIPTION_PLAN_STATE, status: "success" as const, message: "" };
    });
    renderManaged({ planAction });

    expect(screen.getByRole("button", { name: "Apply plan" })).toBeDisabled();
    await user.selectOptions(screen.getByRole("combobox", { name: "Plan" }), "free");
    expect(screen.getByText(/Lowering a plan takes allowances away/u)).toBeVisible();
    await user.click(
      screen.getByRole("checkbox", {
        name: /I understand this changes/u,
        description: /Lowering/u,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Apply plan" }));

    expect(submissions[0]?.get("plan")).toBe("free");
    expect(submissions[0]?.get("confirm")).toBe("on");
    expect(submissions[0]?.get("expectedProfileVersion")).toBe("7");
  });

  it("grants a trial of the length the service offers by default", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const trialAction = vi.fn(async (_state: AdminTrialState, data: FormData) => {
      submissions.push(data);
      return { status: "success" as const, message: "Trial running." };
    });
    renderManaged({ trialAction });

    const card = screen.getByRole("article", { name: "Give a trial" });
    expect(within(card).getByRole("textbox", { name: "Length" })).toHaveValue("14");
    await user.click(within(card).getByRole("checkbox", { name: /I understand/u }));
    await user.click(within(card).getByRole("button", { name: "Give a trial" }));

    expect(submissions[0]?.get("intent")).toBe("grant");
    expect(submissions[0]?.get("trialDays")).toBe("14");
    expect(submissions[0]?.get("userId")).toBe(TARGET_ID);
  });

  it("offers an override of a model or the day's AI budget as well as every feature", async () => {
    const user = userEvent.setup();
    renderManaged();

    const card = screen.getByRole("article", { name: "Override" });
    const select = within(card).getByRole("combobox", { name: "Value" });
    expect(within(select).getByRole("option", { name: "Chat model" })).toBeInTheDocument();
    expect(within(select).getByRole("option", { name: "Research model" })).toBeInTheDocument();
    expect(within(select).getByRole("option", { name: "AI spend a day" })).toBeInTheDocument();

    await user.selectOptions(select, "chat_model");
    expect(within(card).getByRole("combobox", { name: "Model" })).toBeVisible();
    await user.selectOptions(select, "ai_daily_budget_usd");
    expect(within(card).getByRole("textbox", { name: "New day's budget" })).toBeVisible();
  });

  it("resets this month's use only with a reason and a confirmation", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const resetAction = vi.fn(async (_state: AdminUsageResetState, data: FormData) => {
      submissions.push(data);
      return { status: "success" as const, message: "Usage reset." };
    });
    renderManaged({ resetAction });

    const card = screen.getByRole("article", { name: "This month's use" });
    await user.type(within(card).getByRole("textbox", { name: "Reason" }), "two reports failed");
    await user.click(within(card).getByRole("checkbox", { name: /Give this account/u }));
    await user.click(within(card).getByRole("button", { name: "Reset usage" }));

    expect(submissions[0]?.get("reset:ai_chat")).toBe("on");
    expect(submissions[0]?.get("reset:deep_research")).toBe("on");
    expect(submissions[0]?.get("reason")).toBe("two reports failed");
  });

  it("says why the controls are absent, and what it could not read, rather than hiding the plan", () => {
    render(
      <AdminUserSubscription
        userId={TARGET_ID}
        storedTier="free"
        usage={null}
        entitlements={null}
        canManage={false}
        isSelf
        now={NOW}
      />,
    );

    expect(screen.getByRole("heading", { name: "No plan" })).toBeVisible();
    expect(screen.getByText(/can't change your own plan/iu)).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Plan" })).not.toBeInTheDocument();
    expect(screen.getByText(/This account's limits could not be read/iu)).toBeVisible();
  });

  it("names the Owner's account as all access, whatever plan it stores", () => {
    renderManaged({
      entitlements: {
        ...entitlements,
        all_access: true,
        origins: { ai_chat: "owner", deep_research: "owner", export: "owner", watchlists: "owner" },
        plan_values: {
          chat_model: { value: "claude-opus", source: "owner", reason: "owner", expires_at: null },
          research_model: {
            value: "claude-opus",
            source: "owner",
            reason: "owner",
            expires_at: null,
          },
          ai_daily_budget_usd: { value: 100, source: "owner", reason: "owner", expires_at: null },
        },
      },
    });

    expect(screen.getByRole("heading", { name: "Owner: all access" })).toBeVisible();
    expect(within(row("AI chat")).getAllByRole("cell")[3]).toHaveTextContent("Owner: all access");
  });
});
