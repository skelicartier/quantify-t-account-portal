import { render, screen, within } from "@testing-library/react";

import { overviewDocument } from "../fixtures/overview";
import { AdminDashboard } from "@/components/admin/admin-dashboard";
import type {
  AccountApiAdminMetrics,
  AccountApiAdminSubscriptions,
  AccountApiAdminUsers,
  AccountApiMe,
  AccountApiRoleReport,
  AccountApiSubscriptionAccount,
} from "@/lib/admin/account-api";
import type { AdminDashboardAccess } from "@/lib/admin/access";
import type { AssuranceState } from "@/lib/auth/assurance";

const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-correlation",
  user: {
    user_id: USER_ID,
    email: "owner@example.test",
    is_active: true,
  },
  role: {
    effective: "owner",
    database: "owner",
    legacy: "admin",
    mismatch: "expected-owner-projection",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any", "roles:read-report", "roles:write"],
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

const roleReport: AccountApiRoleReport = {
  ok: true,
  correlation_id: "qt-correlation",
  legacy_source_available: true,
  legacy_retirement_ready: false,
  legacy_blob_entry_count: 3,
  legacy_unparsable_entry_count: 0,
  legacy_entry_count: 4,
  legacy_bootstrap_count: 1,
  counts_by_mismatch: { "missing-in-database": 1 },
  counts_by_role: { owner: 1, admin: 1, support: 1, user: 1 },
  total_users: 4,
  break_glass_disclosed: false,
  entries: [
    {
      user_id: "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66",
      effective_role: "admin",
      database_role: null,
      legacy_role: "admin",
      mismatch: "missing-in-database",
      break_glass: false,
    },
  ],
};

const metrics: AccountApiAdminMetrics = {
  ok: true,
  correlation_id: "qt-metrics",
  generated_at: "2026-09-04T08:54:54Z",
  window: { hours: 24, since: "2026-09-03T08:54:54Z" },
  accounts: {
    total: 42,
    active: 40,
    inactive: 2,
    created_24h: 3,
    logged_in_24h: 18,
  },
  sessions: {
    total: 12,
    active: 7,
    expired: 4,
    revoked: 1,
    by_source: { portal: 5, desktop: 7 },
  },
  auth_events_24h: {
    total: 22,
    by_type: { "session.registered": 9 },
    by_outcome: { success: 20, blocked: 2 },
    by_source: { "account-api": 22 },
  },
  limits: {
    row_limit: 10000,
    accounts_truncated: false,
    sessions_truncated: false,
    events_truncated: false,
  },
};

describe("AdminDashboard", () => {
  it("renders authorized backend capabilities and role reconciliation", () => {
    render(
      <AdminDashboard
        access={
          {
            status: "authorized",
            me,
            assurance,
            metrics,
            roleReport,
            pendingApplications: null,
            degraded: [],
          } satisfies AdminDashboardAccess
        }
      />,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    expect(screen.getByText("owner@example.test")).toBeVisible();
    expect(screen.getByText("42")).toBeVisible();
    expect(screen.getByText("Active sessions")).toBeVisible();
    expect(screen.getByText("Desktop sessions")).toBeVisible();
    // The permissions sit behind their count; each is named, never shown as a raw capability.
    expect(screen.getByText(/^\d+ permissions?$/)).toBeVisible();
    expect(screen.getByText("Manage roles")).toBeInTheDocument();
    expect(screen.queryByText("roles:write")).not.toBeInTheDocument();
    expect(screen.getByText("Differences need review")).toBeVisible();
    const table = screen.getByRole("table");
    expect(within(table).getByText("7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66")).toBeVisible();
    expect(screen.queryByText(/pin|passcode/i)).not.toBeInTheDocument();
  });

  it("renders a second-factor gate before privileged data", () => {
    render(
      <AdminDashboard
        access={
          {
            status: "mfa-required",
            me,
            assurance: {
              ...assurance,
              currentLevel: "aal1",
              requiredLevel: "aal2",
              challengeRequired: true,
              passkey: {
                mode: "when-enrolled",
                staff: true,
                enrolled: true,
                count: 1,
                required: true,
                verified: false,
                fresh: false,
                verifiedUntil: null,
                freshUntil: null,
              },
            },
          } satisfies AdminDashboardAccess
        }
      />,
    );

    expect(screen.getByRole("heading", { name: /confirm it is you/i })).toBeVisible();
    expect(screen.getByRole("button", { name: /use passkey/i })).toBeEnabled();
    expect(screen.queryByText("Manage roles")).not.toBeInTheDocument();
  });

  it("renders a forbidden state for active non-admin accounts", () => {
    render(
      <AdminDashboard
        access={
          {
            status: "forbidden",
            me: {
              ...me,
              role: { ...me.role, effective: "user", database: "user", legacy: "user" },
              capabilities: ["account:read-self"],
            },
          } satisfies AdminDashboardAccess
        }
      />,
    );

    expect(screen.getByRole("heading", { name: /not authorized/i })).toBeVisible();
    expect(screen.getByRole("link", { name: /return to account/i })).toHaveAttribute(
      "href",
      "/account",
    );
  });

  describe("as an operations page", () => {
    const applicant = {
      user: {
        user_id: "1a2b3c4d-0000-4000-8000-000000000001",
        email: "priya@example.test",
        first_name: "Priya",
        last_name: "Nair",
        display_name: "Priya Nair",
        is_active: true,
        subscription_tier: "free",
        access_status: "pending",
        created_at: "2026-11-30T00:00:00Z",
        last_login_at: "",
        updated_at: "2026-11-30T00:00:00Z",
      },
      role: {
        effective: "user",
        database: "user",
        legacy: null,
        mismatch: "in-sync",
        break_glass: false,
      },
    } as unknown as AccountApiAdminUsers["users"][number];

    function account(
      id: string,
      name: string,
      extra: Partial<AccountApiSubscriptionAccount>,
    ): AccountApiSubscriptionAccount {
      return {
        user_id: id,
        email: `${name.split(" ")[0]!.toLowerCase()}@example.test`,
        name,
        role: "user",
        is_active: true,
        access_status: "approved",
        plan: "desk",
        stored_tier: "desk",
        stored_plan: "desk",
        plan_source: "paid",
        trial_ends_at: null,
        trial_live: false,
        trial_ending: false,
        entitlement_version: 1,
        billing: null,
        usage: {},
        over_allowance: false,
        ai_spend: { month_usd: 3, today_usd: 0.5, daily_budget_usd: 2 },
        chat_model: "gemini-flash",
        research_model: "",
        ai_daily_budget_usd: 2,
        overrides: [],
        ...extra,
      };
    }

    function overview(complete: boolean): AccountApiAdminSubscriptions {
      const accounts = [
        account("2b3c4d5e-0000-4000-8000-000000000002", "Sam Rivera", {
          plan_source: "trial",
          trial_ends_at: "2026-12-04T00:00:00Z",
          trial_live: true,
          trial_ending: true,
        }),
        account("3c4d5e6f-0000-4000-8000-000000000003", "Leo Martins", {
          billing: {
            status: "past_due",
            raw_status: "pending",
            plan: "desk",
            interval: "monthly",
            paying: false,
            past_due: true,
            renews_at: null,
            ends_at: null,
            last_payment: null,
          },
        }),
      ];
      return {
        ok: true,
        correlation_id: "qt-subscriptions",
        generated_at: "2026-12-01T00:00:00Z",
        plans: { desk: 2 },
        total_accounts: 2,
        accounts,
        pagination: { limit: 100, offset: 0, total: complete ? 2 : 140, has_more: !complete },
        summary: {
          scanned: 2,
          matched: 2,
          by_plan: { desk: 2 },
          by_source: { paid: 9, trial: 1 },
          past_due: 1,
          trial_ending: 4,
          over_allowance: 0,
        },
        truncated: false,
        billing_recorded: true,
        ai_spend_recorded: true,
      };
    }

    function renderOverview(complete: boolean, numbers = overviewDocument()) {
      const page = overview(complete);
      render(
        <AdminDashboard
          now={Date.parse("2026-12-01T12:00:00Z")}
          access={
            {
              status: "authorized",
              me,
              assurance,
              metrics,
              roleReport,
              overview: numbers,
              pendingApplications: 4,
              degraded: [],
              worklists: {
                pending: [applicant],
                newest: [applicant],
                trials: { ...page, accounts: page.accounts.filter((row) => row.trial_ending) },
                payments: {
                  ...page,
                  accounts: page.accounts.filter((row) => row.billing?.past_due),
                },
                support: { open: 5, waiting: 2, unread: 1 },
              },
            } satisfies AdminDashboardAccess
          }
        />,
      );
    }

    it("leads with the key numbers the service counts over every account", () => {
      renderOverview(true);
      const numbers = screen.getByRole("list", { name: "Key numbers" });
      const figure = (label: string) =>
        within(numbers).getByText(label).closest(".stat") as HTMLElement;
      expect(within(figure("Monthly recurring revenue")).getByText("₹5,18,000")).toBeVisible();
      expect(
        within(figure("Monthly recurring revenue")).getByText(
          /and \$338 from dollar plans · Before GST/u,
        ),
      ).toBeVisible();
      expect(within(figure("Active subscriptions")).getByText("37")).toBeVisible();
      expect(
        within(figure("Active subscriptions")).getByText(
          "30 Terminal · 7 Terminal Pro · 5 add-ons",
        ),
      ).toBeVisible();
      expect(within(figure("Accounts")).getByText("412")).toBeVisible();
      expect(within(figure("Trials ending in 7 days")).getByText("6")).toBeVisible();
      expect(within(figure("Pending approvals")).getByText("4")).toBeVisible();
      expect(
        within(figure("Pending approvals")).getByText("Sign-up approval is manual"),
      ).toBeVisible();
      expect(within(figure("Open support conversations")).getByText("5")).toBeVisible();
      expect(within(figure("Payment problems")).getByText("1")).toBeVisible();
      expect(within(figure("AI spend this month")).getByText("$61.07")).toBeVisible();
      expect(
        within(figure("AI spend this month")).getByText(/of \$150\.00 budget · \$3\.42 today/u),
      ).toBeVisible();
      expect(within(figure("Market data credits today")).getByText("Not connected")).toBeVisible();
      expect(
        within(figure("Market data credits today")).getByRole("link", { name: /not deployed/u }),
      ).toHaveAttribute("href", "/admin/data-sources");
      expect(screen.queryByText("Not totalled")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Review applications" })).toHaveAttribute(
        "href",
        "/admin/users?access=pending",
      );
    });

    it("shows market data credits and streaming once the service reports", () => {
      renderOverview(
        true,
        overviewDocument({
          market_data: {
            state: "connected",
            credits: {
              this_minute: 1180,
              budget_per_minute: 2500,
              today: 412380,
              daily_limit: null,
            },
            streaming: { state: "ok", symbols: 612, budget: 2500, peak_today: 845 },
          },
        }),
      );
      const numbers = screen.getByRole("list", { name: "Key numbers" });
      const figure = within(numbers)
        .getByText("Market data credits today")
        .closest(".stat") as HTMLElement;
      expect(within(figure).getByText("412,380")).toBeVisible();
      expect(
        within(figure).getByText(/1,180 of 2,500 this minute · 612 of 2,500 symbols streaming/u),
      ).toBeVisible();
    });

    it("says the key numbers were not read when the service does not serve them", () => {
      render(
        <AdminDashboard
          access={
            {
              status: "authorized",
              me,
              assurance,
              metrics,
              roleReport,
              overview: null,
              pendingApplications: null,
              degraded: ["overview"],
              worklists: {
                pending: null,
                newest: null,
                trials: null,
                payments: null,
                support: null,
              },
            } satisfies AdminDashboardAccess
          }
        />,
      );
      const numbers = screen.getByRole("list", { name: "Key numbers" });
      // Only the account count has another source (the account metrics).
      expect(within(numbers).getAllByText("Not read")).toHaveLength(8);
      expect(within(numbers).getByText("42")).toBeVisible();
      expect(
        screen.getByText(/The revenue and usage summary is temporarily unavailable/u),
      ).toBeVisible();
    });

    it("lists who is waiting, trials ending, payment problems and the newest sign-ups", () => {
      renderOverview(true);
      const approvals = screen.getByRole("region", { name: "Waiting for approval" });
      expect(within(approvals).getByRole("link", { name: "Priya Nair" })).toHaveAttribute(
        "href",
        "/admin/users/1a2b3c4d-0000-4000-8000-000000000001",
      );
      const trials = screen.getByRole("region", { name: "Trials ending in 7 days" });
      expect(within(trials).getByRole("link", { name: "Sam Rivera" })).toBeVisible();
      expect(within(trials).queryByText("Leo Martins")).not.toBeInTheDocument();
      expect(within(trials).getByRole("link", { name: /every trial ending/i })).toHaveAttribute(
        "href",
        "/admin/subscriptions?trial_ending=1",
      );
      const payments = screen.getByRole("region", { name: "Payment problems" });
      expect(within(payments).getByRole("link", { name: "Leo Martins" })).toBeVisible();
      expect(within(payments).getByText("Past due")).toBeVisible();
      const newest = screen.getAllByRole("region", { name: "Newest sign-ups" })[0]!;
      expect(within(newest).getByRole("link", { name: "Priya Nair" })).toBeVisible();
    });
  });
});
