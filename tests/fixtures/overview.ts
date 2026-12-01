/**
 * `GET admin/overview` in the shape BACKEND-ROUTES.md (release 2) settled, parsed with the
 * console's schema so a fixture the console would refuse fails here.
 */
import {
  accountApiAdminOverviewSchema,
  type AccountApiAdminOverview,
} from "@/lib/admin/account-api";

export function overviewDocument(
  overrides: Partial<Record<keyof AccountApiAdminOverview, unknown>> = {},
): AccountApiAdminOverview {
  return accountApiAdminOverviewSchema.parse({
    ok: true,
    correlation_id: "qt-overview",
    generated_at: "2026-12-02T10:00:00Z",
    accounts: {
      total: 412,
      by_access: { owner: 1, paid: 37, trial: 21, none: 353 },
      pending_approval: 4,
      inactive: 3,
    },
    subscriptions: {
      by_plan: {
        pro: { accounts: 30, subscriptions: 30 },
        desk: { accounts: 7, subscriptions: 7 },
        teams: { accounts: 0, subscriptions: 0 },
      },
      by_addon: { ai_plus: { accounts: 5, subscriptions: 5 } },
    },
    revenue: {
      mrr: { INR: 51_800_000, USD: 33_800 },
      mrr_display: { INR: "₹5,18,000", USD: "$338" },
      before_gst: true,
      basis: "catalogue list prices of live subscriptions; a yearly one counts a twelfth",
      unpriced_subscriptions: 0,
    },
    trials: { live: 21, ending_within_7_days: 6 },
    payment_problems: { past_due: 1, halted_last_30_days: 0 },
    approvals: { pending: 4, signup_approval: "manual" },
    ai: {
      recorded: true,
      today_usd: 3.42,
      month_usd: 61.07,
      month_reserved_usd: 0.4,
      monthly_budget_usd: 150,
      month_percent: 40.7,
    },
    market_data: {
      state: "not_connected",
      credits: { this_minute: 0, budget_per_minute: 2500, today: 0, daily_limit: null },
      streaming: { state: "not_running", symbols: 0, budget: 2500, peak_today: 0 },
    },
    ...overrides,
  });
}
