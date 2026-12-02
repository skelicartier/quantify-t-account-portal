import { render, screen, within } from "@testing-library/react";

import { AccountSubscription } from "@/components/account/account-subscription";
import type { AccountApiEntitlements } from "@/lib/admin/account-api";
import type { AccountSubscriptionView } from "@/lib/dal/subscription";

const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const NOW = Date.parse("2026-09-12T12:00:00Z");

const entitlements: AccountApiEntitlements = {
  ok: true,
  correlation_id: "qt-entitlements",
  plan: "pro",
  entitlement_version: 7,
  chat_model: "claude-haiku",
  generated_at: "2026-09-12T11:59:00Z",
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
      reason: "Northgate pilot, agreed 60 days",
    },
    pulse_universe: {
      period: "lifetime",
      source: "plan",
      limit: 250,
      used: 0,
      reserved: 0,
      remaining: 250,
    },
    tracked_symbols: {
      period: "lifetime",
      source: "plan",
      limit: 500,
      used: 0,
      reserved: 0,
      remaining: 500,
    },
    watchlists: {
      period: "lifetime",
      source: "plan",
      limit: 25,
      used: 0,
      reserved: 0,
      remaining: 25,
    },
    portfolios: {
      period: "lifetime",
      source: "plan",
      limit: 10,
      used: 0,
      reserved: 0,
      remaining: 10,
    },
    saved_screens: {
      period: "lifetime",
      source: "plan",
      limit: 50,
      used: 0,
      reserved: 0,
      remaining: 50,
    },
    history_years: {
      period: "lifetime",
      source: "plan",
      limit: 15,
      used: 0,
      reserved: 0,
      remaining: 15,
    },
    point_in_time: { period: "lifetime", source: "plan", enabled: true },
    export: { period: "lifetime", source: "plan", enabled: true },
  },
};

const view: AccountSubscriptionView = {
  account: {
    userId: USER_ID,
    email: "person@example.test",
    displayName: "Pat Person",
    initials: "PP",
    status: "active",
    subscriptionTier: "pro",
    memberSince: "2026-01-01T00:00:00Z",
    lastSignInAt: "2026-09-12T09:00:00Z",
    emailConfirmed: true,
    profileState: "ready",
    accessStatus: "approved",
  },
  entitlements,
  history: [
    {
      id: "8e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66",
      userId: USER_ID,
      sessionId: null,
      eventType: "account.entitlement_changed",
      outcome: "success",
      source: "account-api",
      occurredAt: "2026-09-05T10:00:00Z",
      createdAt: "2026-09-05T10:00:00Z",
    },
  ],
  historyUnavailable: false,
};

/**
 * Cells of an allowances row: [feature, your allowance, used this period, resets].
 *
 * There used to be a fifth, "Included with your plan", sitting before "Your allowance" and
 * printing the identical value for seven of the nine features. The plan default now appears
 * inside the allowance cell, and only where it differs from what the account holds.
 */
function cellsOf(element: HTMLElement) {
  return within(element).getAllByRole("cell");
}

describe("AccountSubscription", () => {
  it("shows the plan, its allowances, and what has been spent against them", () => {
    render(<AccountSubscription view={view} now={NOW} />);

    expect(screen.getByRole("heading", { name: "Terminal" })).toBeVisible();
    expect(screen.getByText("Fast")).toBeVisible();

    const chat = cellsOf(screen.getByRole("row", { name: /AI chat/iu }));
    expect(chat[1]).toHaveTextContent("300 messages a month");
    expect(chat[2]).toHaveTextContent("43 of 300");
  });

  it("shows the research model when the plan has one, and no row when it has none", () => {
    const { rerender } = render(<AccountSubscription view={view} now={NOW} />);
    expect(screen.queryByText("Deep Research AI")).not.toBeInTheDocument();

    rerender(
      <AccountSubscription
        view={{ ...view, entitlements: { ...entitlements, research_model: "claude-sonnet" } }}
        now={NOW}
      />,
    );
    expect(screen.getByText("Deep Research AI")).toBeVisible();
    expect(screen.getByText("Standard")).toBeVisible();
  });

  it("says nothing extra about an allowance that is simply the plan's", () => {
    // 300 a month IS Pro's published figure. Repeating it as "Included with Pro" beside
    // itself was the table's largest wasted column.
    render(<AccountSubscription view={view} now={NOW} />);

    const chat = cellsOf(screen.getByRole("row", { name: /AI chat/iu }));
    expect(chat[1]).toHaveTextContent("300 messages a month");
    expect(chat[1]).not.toHaveTextContent("Included with Terminal");
  });

  it("marks a granted allowance as granted, beside what the plan alone includes", () => {
    // What the plan includes is the service's (`plan_defaults`), now that the Owner edits the
    // plans: a figure from the console's own copy would be wrong after the first edit.
    render(
      <AccountSubscription
        view={{ ...view, entitlements: { ...entitlements, plan_defaults: { deep_research: 12 } } }}
        now={NOW}
      />,
    );

    const research = cellsOf(screen.getByRole("row", { name: /Deep Research/iu }));
    expect(research[1]).toHaveTextContent("100 reports a month");
    expect(research[1]).toHaveTextContent("Set for your account by Quantify Terminal");
    // The staff's reason is a note for colleagues, never shown to the customer.
    expect(research[1]).not.toHaveTextContent("Northgate pilot, agreed 60 days");
    // The plan's own figure earns its place here, because this is the case where it differs.
    expect(research[1]).toHaveTextContent("Terminal includes 12 reports a month");
  });

  it("quotes no plan figure when the service did not say what the plan includes", () => {
    render(<AccountSubscription view={view} now={NOW} />);

    const research = cellsOf(screen.getByRole("row", { name: /Deep Research/iu }));
    expect(research[1]).toHaveTextContent("Set for your account by Quantify Terminal");
    expect(research[1]).not.toHaveTextContent("Terminal includes");
  });

  it("says how much AI the account may spend in a day, as the service said it", () => {
    render(
      <AccountSubscription
        view={{ ...view, entitlements: { ...entitlements, ai_daily_budget_usd: 7.5 } }}
        now={NOW}
      />,
    );

    expect(screen.getByText("Up to $7.50")).toBeVisible();
  });

  it("renders a reset as an instant the reader's browser can localise", () => {
    render(<AccountSubscription view={view} now={NOW} />);

    const chat = cellsOf(screen.getByRole("row", { name: /AI chat/iu }));
    const reset = within(chat[3]!).getByRole("time");
    expect(reset).toHaveAttribute("datetime", "2026-10-01T00:00:00.000Z");
    expect(reset).toHaveAttribute("title", "1 Oct 2026, 00:00 UTC (UTC)");

    // A ceiling is not a period, so it never claims to reset.
    expect(cellsOf(screen.getByRole("row", { name: /Watchlists/iu }))[3]).toHaveTextContent(
      "Does not reset",
    );
  });

  it("never shows Pulse as metered", () => {
    render(<AccountSubscription view={view} now={NOW} />);

    const pulse = cellsOf(screen.getByRole("row", { name: /Pulse universe/iu }));
    expect(pulse[2]).toHaveTextContent("Not counted");

    // And it is not a headline figure either. "Pulse — never metered" was a tile in the
    // allowances grid: not a number, and beside two live counters it read as though it were.
    expect(screen.queryByText("Never metered")).not.toBeInTheDocument();
  });

  it("lists the changes made to the plan, and says when that list is missing", () => {
    const { rerender } = render(<AccountSubscription view={view} now={NOW} />);

    const history = screen.getByRole("table", { name: "Changes to your plan" });
    expect(
      within(history).getByRole("row", { name: /Allowance changed by Quantify Terminal/iu }),
    ).toBeVisible();

    rerender(
      <AccountSubscription view={{ ...view, history: [], historyUnavailable: true }} now={NOW} />,
    );
    expect(screen.getByText(/history could not be loaded/iu)).toBeVisible();
    expect(screen.getByText("No plan changes have been recorded.")).toBeVisible();
  });

  it("announces a live trial with the instant it ends and what it reverts to", () => {
    /**
     * During a trial the profile still says `free` while the server serves Desk's limits.
     * The page labels the numbers with the plan they belong to — the trial's — and names
     * the stored tier only as what the account drops back to. Labelling them with the
     * stored tier put "Included with Free" beside a 1,000-message allowance.
     */
    render(
      <AccountSubscription
        view={{
          ...view,
          entitlements: {
            ...entitlements,
            plan: "desk",
            stored_plan: "free",
            trial_ends_at: "2026-09-26T00:00:00Z",
            features: {
              ...entitlements.features,
              ai_chat: {
                period: "month",
                source: "plan",
                limit: 1000,
                used: 42,
                reserved: 1,
                remaining: 957,
                resets_at: "2026-10-01T00:00:00Z",
                period_key: "2026-09",
              },
            },
          },
        }}
        now={NOW}
      />,
    );

    const trial = screen.getByRole("status");
    expect(trial).toHaveTextContent("Trial ends");
    expect(screen.getByRole("heading", { level: 2, name: "Terminal Pro (trial)" })).toBeVisible();
    // There is no free plan to return to: the app locks until a plan is bought.
    expect(trial).toHaveTextContent("Then the app locks until a plan is bought.");
    expect(within(trial).getByRole("time")).toHaveAttribute("datetime", "2026-09-26T00:00:00.000Z");

    // The allowances belong to the plan the trial grants, so the stored tier must not be
    // named beside them. Labelling them with it put "Free" beside a 1,000-message allowance.
    const row = screen.getByRole("row", { name: /AI chat/iu });
    expect(row).toHaveTextContent("1,000 messages a month");
    expect(row).not.toHaveTextContent("Free");
  });

  it("explains a trial's own cap rather than calling it the plan's allowance", () => {
    /**
     * A trial caps Deep Research below the plan it otherwise grants, and the API says so
     * in `reason`. Dropping that labelled the capped number as the Desk plan default,
     * which is a different and much larger one.
     */
    render(
      <AccountSubscription
        view={{
          ...view,
          entitlements: {
            ...entitlements,
            plan: "desk",
            stored_plan: "free",
            trial_ends_at: "2026-09-26T00:00:00Z",
            features: {
              ...entitlements.features,
              deep_research: {
                period: "month",
                source: "plan",
                limit: 8,
                used: 1,
                reserved: 0,
                remaining: 7,
                resets_at: "2026-10-01T00:00:00Z",
                period_key: "2026-09",
                reason: "trial",
              },
            },
          },
        }}
        now={NOW}
      />,
    );

    const row = screen.getByRole("row", { name: /Deep Research/iu });
    expect(row).toHaveTextContent("Trial allowance");
    expect(row).not.toHaveTextContent("Included with Terminal Pro");
  });

  it("tells the Owner the account has everything rather than naming its stored plan", () => {
    render(
      <AccountSubscription
        view={{ ...view, entitlements: { ...entitlements, all_access: true } }}
        now={NOW}
      />,
    );

    expect(screen.getByRole("heading", { name: "Owner: all access" })).toBeVisible();
  });
});

describe("AccountSubscription after the trial (30 Nov 2026)", () => {
  it("says plainly that an account on no plan is locked, and offers the plans rather than the download", () => {
    render(
      <AccountSubscription
        view={{
          ...view,
          entitlements: { ...entitlements, plan: "free", access: "none" },
        }}
        now={NOW}
      />,
    );
    expect(screen.getByRole("heading", { name: "No plan" })).toBeVisible();
    expect(screen.getByText(/the desktop app is locked but for its Account tab/u)).toBeVisible();
    expect(screen.getByRole("link", { name: "Plans and add-ons" })).toHaveAttribute(
      "href",
      "/account/welcome",
    );
    expect(screen.queryByRole("link", { name: "Download the app" })).toBeNull();
  });

  it("offers the download to a paying or trialling account", () => {
    render(
      <AccountSubscription
        view={{ ...view, entitlements: { ...entitlements, access: "paid" } }}
        now={NOW}
      />,
    );
    expect(screen.getByRole("link", { name: "Download the app" })).toHaveAttribute(
      "href",
      "/account/download",
    );
  });
});
