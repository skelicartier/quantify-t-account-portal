import {
  AccountApiRequestError,
  AccountApiUnavailableError,
  fetchAccountApiAdminPlans,
  fetchAccountApiAdminSubscriptions,
  fetchAccountApiAdminUserUsage,
  fetchAccountApiEntitlements,
  PLANS_WRITE_CAPABILITY,
  resetAccountApiAdminUserUsage,
  setAccountApiAdminUserEntitlement,
  setAccountApiAdminUserSubscription,
  SUBSCRIPTION_WRITE_CAPABILITY,
  updateAccountApiAdminPlan,
  type AccountApiAdminSubscriptionUpdate,
  type AccountApiAdminSubscriptions,
  type AccountApiAdminUserUsage,
  type AccountApiEntitlements,
} from "@/lib/admin/account-api";

const ACCOUNT_API_URL = "https://account-api.example.test/api/v1";
const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const environment = { QT_ACCOUNT_API_URL: ACCOUNT_API_URL };

type TestFetcher = (input: URL, init: RequestInit) => Promise<Response>;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const entitlements: AccountApiEntitlements = {
  ok: true,
  correlation_id: "qt-entitlements",
  plan: "pro",
  entitlement_version: 7,
  chat_model: "claude-haiku",
  generated_at: "2026-09-12T10:00:00Z",
  ttl_seconds: 300,
  features: {
    ai_chat: {
      period: "month",
      source: "plan",
      limit: 300,
      used: 42,
      reserved: 1,
      remaining: 257,
      resets_at: "2026-10-01T00:00:00Z",
      period_key: "2026-09",
    },
    deep_research: {
      period: "month",
      source: "override",
      limit: 100,
      used: 3,
      reserved: 0,
      remaining: 97,
      resets_at: "2026-10-01T00:00:00Z",
      period_key: "2026-09",
      reason: "Northgate pilot",
    },
    watchlists: {
      period: "lifetime",
      source: "plan",
      limit: null,
      used: 0,
      reserved: 0,
      remaining: null,
    },
    export: { period: "lifetime", source: "plan", enabled: true },
  },
};

const distribution: AccountApiAdminSubscriptions = {
  ok: true,
  correlation_id: "qt-subscriptions",
  generated_at: "2026-09-12T10:00:00Z",
  plans: { free: 900, professional: 320, pro: 64 },
  total_accounts: 1284,
  accounts: [],
};

const usage: AccountApiAdminUserUsage = {
  ok: true,
  correlation_id: "qt-usage",
  user_id: USER_ID,
  plan: "desk",
  generated_at: "2026-09-12T10:00:00Z",
  counters: [
    {
      feature_key: "ai_chat",
      period_key: "2026-09",
      used: 940,
      reserved: 0,
      updated_at: "2026-09-12T09:00:00Z",
    },
  ],
};

const receipt: AccountApiAdminSubscriptionUpdate = {
  ok: true,
  correlation_id: "qt-plan-change",
  user_id: USER_ID,
  plan: "desk",
  previous_plan: "pro",
  profile_version: 5,
  entitlement_version: 8,
  overrides: [],
  trial_ends_at: "",
  unchanged: false,
  event: { id: "evt-1", event_type: "account.subscription_changed" },
  replayed: false,
  legacy_mirrored: true,
};

describe("subscription Account API client", () => {
  it("names the capability the two writes require", () => {
    expect(SUBSCRIPTION_WRITE_CAPABILITY).toBe("subscription:write");
  });

  it("reads the caller's own entitlement document", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(entitlements));

    const result = await fetchAccountApiEntitlements("bearer-token", { environment, fetcher });

    expect(result.features.deep_research?.limit).toBe(100);
    expect(result.features.deep_research?.source).toBe("override");
    expect(result.features.watchlists?.limit).toBeNull();
    expect(result.features.export?.enabled).toBe(true);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/me/entitlements`);
    expect(init.method).toBe("GET");
    expect(init.cache).toBe("no-store");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer bearer-token");
  });

  it("reads the research model the service publishes beside the chat model", async () => {
    // The service has sent `research_model` since every model moved to the cloud. A strict
    // schema that did not know it refused the whole document, and with it the Subscription
    // page of every account.
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({
        ...entitlements,
        chat_model: "claude-haiku",
        research_model: "claude-sonnet",
      }),
    );

    const result = await fetchAccountApiEntitlements("bearer-token", { environment, fetcher });

    expect(result.chat_model).toBe("claude-haiku");
    expect(result.research_model).toBe("claude-sonnet");
  });

  // This pinned the opposite once: a field the console did not know made the whole document
  // unreadable. The service adds fields over time (`account_id` and `role` for the AI gateway,
  // `ai_daily_budget_usd` and `plan_defaults` for the plans), and each one took every page
  // that reads the document down with it until the console caught up.
  it("keeps reading an entitlement document the service has added fields to", async () => {
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({
        ...entitlements,
        account_id: USER_ID,
        role: "user",
        ai_daily_budget_usd: 5,
        plan_defaults: { ai_chat: 300, export: true, chat_model: "claude-haiku" },
        something_new: { nested: true },
        features: {
          ...entitlements.features,
          ai_chat: { ...entitlements.features.ai_chat!, price: 9 },
        },
      }),
    );

    const result = await fetchAccountApiEntitlements("bearer-token", { environment, fetcher });

    expect(result.ai_daily_budget_usd).toBe(5);
    expect(result.plan_defaults?.ai_chat).toBe(300);
    expect(result.features.ai_chat?.limit).toBe(300);
  });

  it("still refuses a document whose known fields are the wrong shape", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({
        ...entitlements,
        features: {
          ...entitlements.features,
          ai_chat: { period: "month", source: "plan", limit: "lots" },
        },
      }),
    );

    await expect(
      fetchAccountApiEntitlements("bearer-token", { environment, fetcher }),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    consoleError.mockRestore();
  });

  it("reads the plan distribution and one account's counters", async () => {
    const distributionFetcher = vi.fn<TestFetcher>(async () => jsonResponse(distribution));
    await expect(
      fetchAccountApiAdminSubscriptions("bearer-token", {
        environment,
        fetcher: distributionFetcher,
      }),
    ).resolves.toMatchObject({ total_accounts: 1284 });
    expect(distributionFetcher.mock.calls[0]?.[0].toString()).toBe(
      `${ACCOUNT_API_URL}/admin/subscriptions`,
    );

    const usageFetcher = vi.fn<TestFetcher>(async () => jsonResponse(usage));
    await expect(
      fetchAccountApiAdminUserUsage("bearer-token", USER_ID, {
        environment,
        fetcher: usageFetcher,
      }),
    ).resolves.toMatchObject({ plan: "desk" });
    expect(usageFetcher.mock.calls[0]?.[0].toString()).toBe(
      `${ACCOUNT_API_URL}/admin/users/${USER_ID}/usage`,
    );
  });

  it("refuses a usage read for anything that is not an account id", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(usage));

    await expect(
      fetchAccountApiAdminUserUsage("bearer-token", "../admin/metrics", {
        environment,
        fetcher,
      }),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("posts a plan change with its compare-and-swap and an idempotency key", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(receipt));

    const result = await setAccountApiAdminUserSubscription(
      "bearer-token",
      USER_ID,
      { plan: "desk", expected_profile_version: 4 },
      { environment, fetcher, idempotencyKey: "portal-key-1" },
    );

    expect(result.previous_plan).toBe("pro");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/admin/users/${USER_ID}/subscription`);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("idempotency-key")).toBe("portal-key-1");
    expect(JSON.parse(String(init.body))).toEqual({ plan: "desk", expected_profile_version: 4 });
  });

  it("surfaces the version the API names when the plan write is stale", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse(
        {
          ok: false,
          correlation_id: "qt-conflict",
          error: {
            code: "revision_conflict",
            message: "This page is out of date.",
            details: { profile_version: 9 },
          },
        },
        409,
      ),
    );

    await expect(
      setAccountApiAdminUserSubscription(
        "bearer-token",
        USER_ID,
        { plan: "desk", expected_profile_version: 4 },
        { environment, fetcher, idempotencyKey: "portal-key-2" },
      ),
    ).rejects.toMatchObject({ status: 409, code: "revision_conflict" });

    await expect(
      setAccountApiAdminUserSubscription(
        "bearer-token",
        USER_ID,
        { plan: "desk", expected_profile_version: 4 },
        { environment, fetcher, idempotencyKey: "portal-key-2" },
      ),
    ).rejects.toBeInstanceOf(AccountApiRequestError);
    consoleError.mockRestore();
  });

  it("sends an unlimited override as a null limit, never as zero", async () => {
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({
        ...receipt,
        overrides: [
          {
            feature_key: "portfolios",
            source: "override",
            source_ref: "",
            limit_value: null,
            bool_value: null,
            effective_from: "2026-09-12T10:00:00Z",
            effective_to: "2026-12-11T10:00:00Z",
            granted_by: USER_ID,
            reason: "Agreed in contract",
          },
        ],
      }),
    );

    const result = await setAccountApiAdminUserEntitlement(
      "bearer-token",
      USER_ID,
      {
        feature_key: "portfolios",
        limit_value: null,
        expires_in_days: 90,
        reason: "Agreed in contract",
      },
      { environment, fetcher, idempotencyKey: "portal-key-3" },
    );

    expect(result.overrides[0]?.limit_value).toBeNull();
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/admin/users/${USER_ID}/entitlement`);
    expect(JSON.parse(String(init.body))).toEqual({
      feature_key: "portfolios",
      limit_value: null,
      expires_in_days: 90,
      reason: "Agreed in contract",
    });
  });

  it("never posts a mutation without an idempotency key", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(receipt));

    await expect(
      setAccountApiAdminUserEntitlement(
        "bearer-token",
        USER_ID,
        { feature_key: "ai_chat", remove: true },
        { environment, fetcher, idempotencyKey: "" },
      ),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends the subscriptions list's filters as the service names them, and nothing unset", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(distribution));

    await fetchAccountApiAdminSubscriptions("bearer-token", {
      environment,
      fetcher,
      filters: { q: "fund", plan: "pro", source: "paid", past_due: true, trial_ending: false },
      limit: 25,
      offset: 50,
    });

    const url = new URL(fetcher.mock.calls[0]![0].toString());
    expect(url.pathname).toBe("/api/v1/admin/subscriptions");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "fund",
      plan: "pro",
      source: "paid",
      past_due: "1",
      limit: "25",
      offset: "50",
    });
  });

  it("reads the plans and edits one with a PUT, its revision and an idempotency key", async () => {
    const plans = {
      ok: true,
      correlation_id: "qt-plans",
      generated_at: "2026-11-30T10:00:00Z",
      can_edit: true,
      settings: [
        {
          key: "ai_chat",
          kind: "quota",
          unit: "messages a month",
          maximum: 1000000,
          unlimited_allowed: true,
        },
      ],
      models: ["claude-haiku", "claude-sonnet", "claude-opus"],
      ai_daily_budget_ceiling_usd: 100,
      plans: [
        {
          plan: "pro",
          revision: 2,
          updated_at: null,
          updated_by: null,
          effective: { ai_chat: 500 },
          defaults: { ai_chat: 300 },
          overrides: { ai_chat: 500 },
          accounts: { total: 12, active: 11, on_trial: 0 },
          something_new: 1,
        },
      ],
      trial: {
        plan: "trial",
        revision: 0,
        updated_at: null,
        updated_by: null,
        effective: { plan: "desk", days: 14, deep_research_cap: 8 },
        defaults: { plan: "desk", days: 14, deep_research_cap: 8 },
        overrides: {},
        accounts: { total: 1, active: 1, on_trial: 1 },
      },
    };
    const reader = vi.fn<TestFetcher>(async () => jsonResponse(plans));
    const read = await fetchAccountApiAdminPlans("bearer-token", { environment, fetcher: reader });
    expect(read.plans[0]?.accounts.total).toBe(12);

    const writer = vi.fn<TestFetcher>(async () =>
      jsonResponse({
        ok: true,
        correlation_id: "qt-put",
        plan: "pro",
        revision: 3,
        changed: ["ai_chat"],
        affected_accounts: 12,
        unchanged: false,
        overrides: { ai_chat: null },
        effective: { ai_chat: null },
        event: { id: "e1", event_type: "plan.settings_changed" },
      }),
    );
    const result = await updateAccountApiAdminPlan(
      "bearer-token",
      "pro",
      { expected_revision: 2, overrides: { ai_chat: null }, reason: "launch" },
      { environment, fetcher: writer, idempotencyKey: "portal-plan-1" },
    );
    expect(result.affected_accounts).toBe(12);
    const [url, init] = writer.mock.calls[0]!;
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/admin/plans/pro`);
    expect(init.method).toBe("PUT");
    expect(new Headers(init.headers).get("idempotency-key")).toBe("portal-plan-1");
    expect(JSON.parse(String(init.body))).toEqual({
      expected_revision: 2,
      overrides: { ai_chat: null },
      reason: "launch",
    });
    expect(PLANS_WRITE_CAPABILITY).toBe("plans:write");
  });

  it("names no plan the service does not have, before anything is sent", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse({}));
    await expect(
      updateAccountApiAdminPlan(
        "bearer-token",
        "../users",
        { expected_revision: 0, overrides: {} },
        { environment, fetcher, idempotencyKey: "portal-plan-2" },
      ),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("resets one account's month with the features and the reason, and only for an account id", async () => {
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({
        ok: true,
        correlation_id: "qt-reset",
        user_id: USER_ID,
        period_keys: { ai_chat: "2026-11" },
        cleared: { ai_chat: 20 },
        event: { id: "e2", event_type: "account.usage_reset" },
      }),
    );
    const result = await resetAccountApiAdminUserUsage(
      "bearer-token",
      USER_ID,
      { features: ["ai_chat"], reason: "failed reports" },
      { environment, fetcher, idempotencyKey: "portal-reset-1" },
    );
    expect(result.cleared.ai_chat).toBe(20);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/admin/users/${USER_ID}/usage/reset`);
    expect(JSON.parse(String(init.body))).toEqual({
      features: ["ai_chat"],
      reason: "failed reports",
    });

    await expect(
      resetAccountApiAdminUserUsage(
        "bearer-token",
        "not-an-id",
        { features: ["ai_chat"], reason: "x" },
        { environment, fetcher, idempotencyKey: "portal-reset-2" },
      ),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("sends a model or a day's budget override as value", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(receipt));
    await setAccountApiAdminUserEntitlement(
      "bearer-token",
      USER_ID,
      {
        feature_key: "ai_daily_budget_usd",
        value: 12.5,
        expires_in_days: 30,
        reason: "Pilot fund",
      },
      { environment, fetcher, idempotencyKey: "portal-key-9" },
    );
    expect(JSON.parse(String(fetcher.mock.calls[0]![1].body))).toEqual({
      feature_key: "ai_daily_budget_usd",
      value: 12.5,
      expires_in_days: 30,
      reason: "Pilot fund",
    });
  });
});
