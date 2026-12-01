import { render, screen, within } from "@testing-library/react";

import { AdminSubscriptions } from "@/components/admin/admin-subscriptions";
import type { AdminSubscriptionsAccess } from "@/lib/admin/access";
import type {
  AccountApiAdminSubscriptions,
  AccountApiMe,
  AccountApiSubscriptionAccount,
} from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/subscriptions",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const PAID_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c55";
const TRIAL_ID = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d66";
const NOW = Date.parse("2026-09-12T12:00:00Z");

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

function account(overrides: Partial<AccountApiSubscriptionAccount>): AccountApiSubscriptionAccount {
  return {
    user_id: PAID_ID,
    email: "priya@example.test",
    name: "Priya Tester",
    role: "user",
    is_active: true,
    access_status: "approved",
    plan: "pro",
    stored_tier: "pro",
    stored_plan: "pro",
    plan_source: "paid",
    trial_ends_at: null,
    trial_live: false,
    trial_ending: false,
    entitlement_version: 4,
    billing: {
      status: "active",
      raw_status: "active",
      plan: "pro",
      interval: "monthly",
      paying: true,
      past_due: false,
      renews_at: "2026-10-01T00:00:00Z",
      ends_at: null,
      last_payment: {
        at: "2026-09-01T00:00:00Z",
        amount: 149900,
        currency: "INR",
        status: "captured",
      },
    },
    usage: {
      ai_chat: {
        used: 250,
        reserved: 2,
        limit: 300,
        period_key: "2026-09",
        resets_at: "2026-10-01T00:00:00Z",
        standing: "near",
        origin: "plan",
      },
      deep_research: {
        used: 3,
        reserved: 0,
        limit: 10,
        period_key: "2026-09",
        resets_at: "2026-10-01T00:00:00Z",
        standing: "healthy",
        origin: "plan",
      },
    },
    over_allowance: true,
    ai_spend: { month_usd: 3.25, today_usd: 0.4, daily_budget_usd: 5 },
    chat_model: "claude-haiku",
    research_model: "claude-sonnet",
    ai_daily_budget_usd: 5,
    overrides: [],
    ...overrides,
  };
}

const list: AccountApiAdminSubscriptions = {
  ok: true,
  correlation_id: "qt-subscriptions",
  generated_at: "2026-09-12T11:00:00Z",
  plans: { free: 900, pro: 64 },
  total_accounts: 964,
  accounts: [
    account({}),
    account({
      user_id: TRIAL_ID,
      email: "sam@example.test",
      name: "Sam Trial",
      plan: "desk",
      stored_tier: "free",
      stored_plan: "free",
      plan_source: "trial",
      trial_ends_at: "2026-09-15T00:00:00Z",
      trial_live: true,
      trial_ending: true,
      billing: null,
      over_allowance: false,
      ai_spend: null,
      overrides: [
        {
          feature_key: "deep_research",
          value: 20,
          source: "override",
          reason: "pilot",
          effective_from: null,
          effective_to: "2026-12-01T00:00:00Z",
          active: true,
        },
      ],
    }),
  ],
  pagination: { limit: 50, offset: 0, total: 2, has_more: false },
  summary: {
    scanned: 964,
    matched: 964,
    by_plan: { free: 900, pro: 63, desk: 1, teams: 0 },
    by_source: { paid: 60, staff: 3, trial: 1, free: 900 },
    past_due: 2,
    trial_ending: 1,
    over_allowance: 5,
  },
  billing_recorded: true,
  ai_spend_recorded: true,
};

const authorized: AdminSubscriptionsAccess = {
  status: "authorized",
  me,
  assurance,
  subscriptions: list,
  filters: {},
  limit: 50,
  offset: 0,
  changes: [
    {
      id: "evt-1",
      subject_user_id: PAID_ID,
      subject_email: "priya@example.test",
      actor_user_id: OWNER_ID,
      actor_email: "owner@example.test",
      session_id: null,
      event_type: "account.usage_reset",
      outcome: "success",
      source: "account-api",
      request_id: "qt-req",
      occurred_at: "2026-09-11T00:00:00Z",
      created_at: "2026-09-11T00:00:00Z",
      summary: { actor_role: "owner" },
    },
    {
      id: "evt-2",
      subject_user_id: OWNER_ID,
      subject_email: "owner@example.test",
      actor_user_id: OWNER_ID,
      actor_email: "owner@example.test",
      session_id: null,
      event_type: "plan.settings_changed",
      outcome: "success",
      source: "account-api",
      request_id: "qt-req-2",
      occurred_at: "2026-09-10T00:00:00Z",
      created_at: "2026-09-10T00:00:00Z",
      summary: { actor_role: "owner" },
    },
  ],
  canReadChanges: true,
  degraded: [],
};

describe("AdminSubscriptions", () => {
  it("lists every account with its plan, where it came from, billing, trial and this month's use", () => {
    render(<AdminSubscriptions access={authorized} now={NOW} />);

    const table = screen.getByRole("table", { name: "Accounts and their subscriptions" });
    const paid = within(table).getByRole("row", { name: /Priya Tester/iu });
    expect(paid).toHaveTextContent("Terminal");
    expect(paid).toHaveTextContent("Paid");
    expect(paid).toHaveTextContent("252 of 300");
    expect(paid).toHaveTextContent("3 of 10");
    expect(paid).toHaveTextContent("$3.25 this month");
    expect(paid).toHaveTextContent("$0.40 of $5.00 today");
    expect(within(paid).getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      `/admin/users/${PAID_ID}`,
    );

    const trial = within(table).getByRole("row", { name: /Sam Trial/iu });
    expect(trial).toHaveTextContent("Terminal Pro");
    expect(trial).toHaveTextContent("Trial · no plan after it");
    expect(trial).toHaveTextContent("Within 7 days");
    expect(trial).toHaveTextContent("No subscription");
    expect(trial).toHaveTextContent("Not recorded");
    expect(within(trial).getByRole("cell", { name: "1" })).toBeInTheDocument();
  });

  it("counts plans in force and the accounts that need a look", () => {
    render(<AdminSubscriptions access={authorized} now={NOW} />);

    const stats = screen.getByRole("list", { name: "Subscriptions" });
    expect(stats).toHaveTextContent("964");
    expect(stats).toHaveTextContent("2 past due · 1 trials ending · 5 over 80%");
  });

  it("offers search, the plan, source and status filters and the three attention filters", () => {
    render(<AdminSubscriptions access={authorized} now={NOW} />);

    const search = screen.getByRole("search");
    expect(within(search).getByRole("searchbox", { name: "Search" })).toBeInTheDocument();
    expect(within(search).getByRole("combobox", { name: "Plan" })).toBeInTheDocument();
    expect(within(search).getByRole("combobox", { name: "Plan from" })).toBeInTheDocument();
    expect(within(search).getByRole("combobox", { name: "Status" })).toBeInTheDocument();
    expect(within(search).getByRole("checkbox", { name: "Past due" })).not.toBeChecked();
    expect(
      within(search).getByRole("checkbox", { name: "Trial ends within 7 days" }),
    ).toBeInTheDocument();
    expect(
      within(search).getByRole("checkbox", { name: "Over 80% of an allowance" }),
    ).toBeInTheDocument();
  });

  it("pages with the filters kept", () => {
    render(
      <AdminSubscriptions
        access={{
          ...authorized,
          filters: { plan: "pro", past_due: true },
          subscriptions: {
            ...list,
            pagination: { limit: 50, offset: 0, total: 120, has_more: true },
          },
        }}
        now={NOW}
      />,
    );

    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/admin/subscriptions?offset=50&limit=50&plan=pro&past_due=1",
    );
  });

  it("reads plan, override, reset and plan edits back out of the audit trail", () => {
    render(<AdminSubscriptions access={authorized} now={NOW} />);

    const changes = screen.getByRole("table", { name: "Recent plan and allowance changes" });
    expect(within(changes).getByRole("row", { name: /Usage reset/iu })).toHaveTextContent(
      "priya@example.test",
    );
    expect(within(changes).getByRole("row", { name: /Plan settings changed/iu })).toHaveTextContent(
      "Every account on the plan",
    );
  });

  it("explains a list that could not be read and keeps the change log", () => {
    render(
      <AdminSubscriptions
        access={{ ...authorized, subscriptions: null, degraded: ["accounts"] }}
        now={NOW}
      />,
    );

    expect(screen.getAllByRole("status")[0]).toHaveTextContent("the account list");
    expect(screen.getByText("The account list could not be read.")).toBeVisible();
    expect(screen.getByRole("table", { name: "Recent plan and allowance changes" })).toBeVisible();
  });

  it("says when the list stopped short of every account", () => {
    render(
      <AdminSubscriptions
        access={{ ...authorized, subscriptions: { ...list, truncated: true, scan_limit: 5000 } }}
        now={NOW}
      />,
    );

    expect(screen.getByText(/More than 5,000 accounts match/u)).toBeVisible();
  });

  it("tells an operator without audit access why the change log is absent", () => {
    render(
      <AdminSubscriptions
        access={{ ...authorized, canReadChanges: false, changes: [] }}
        now={NOW}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Change history needs audit access" }),
    ).toBeVisible();
  });

  it("renders the administration gate instead of the page when the role is not permitted", () => {
    render(<AdminSubscriptions access={{ status: "forbidden", me }} now={NOW} />);

    expect(
      screen.getByRole("heading", { name: /not authorized for administration/iu }),
    ).toBeVisible();
    expect(
      screen.queryByRole("table", { name: "Accounts and their subscriptions" }),
    ).not.toBeInTheDocument();
  });
});
