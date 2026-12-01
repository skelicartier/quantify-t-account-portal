/**
 * The catalogue as the Account API sends it (`GET public/pricing`, `GET admin/plans`), seeded
 * as the founder's plan of 1 Dec 2026: Terminal and Terminal Pro, the add-ons with their
 * prices before GST, the Derivatives pack defined and not offered, no market data pack yet.
 * Amounts are whole paise and cents.
 */
import type {
  AccountApiAdminPlans,
  AccountApiCatalogueAddon,
  AccountApiPublicPricing,
} from "@/lib/admin/account-api";

function cell(amount: number, currency: "INR" | "USD") {
  const gst = currency === "INR" ? Math.round(amount * 0.18) : 0;
  const display = (value: number) =>
    currency === "INR"
      ? `₹${new Intl.NumberFormat("en-IN").format(value / 100)}`
      : `$${new Intl.NumberFormat("en-US").format(value / 100)}`;
  return {
    amount,
    display: display(amount),
    gst,
    total: amount + gst,
    total_display: display(amount + gst),
  };
}

function prices(inr: number | null, usd: number | null) {
  return {
    INR: {
      month: inr === null ? null : cell(inr, "INR"),
      year: inr === null ? null : cell(inr * 10, "INR"),
    },
    USD: {
      month: usd === null ? null : cell(usd, "USD"),
      year: usd === null ? null : cell(usd * 10, "USD"),
    },
  };
}

export function publicPricing(
  overrides: Partial<AccountApiPublicPricing> = {},
): AccountApiPublicPricing {
  return {
    ok: true,
    correlation_id: "qt-pricing",
    generated_at: "2026-12-01T10:00:00Z",
    gst: {
      percent: 18,
      currency: "INR",
      included: false,
      note: "Indian prices are shown before 18% GST. International customers pay no GST.",
    },
    // Backend release 2: no trial on sign-up by default; the team offers one by hand.
    trial: { on_signup: false, days: 7, plan: "terminal-pro", card_required: false },
    plans: [
      {
        key: "pro",
        slug: "terminal",
        name: "Terminal",
        audience: "For analysts, portfolio managers and professional investors.",
        tagline: "Everything you need to research and track markets in one place.",
        badge: null,
        features: [
          "Dashboard and watchlists",
          "Market data across equities, funds, FX, crypto and commodities",
          "Deep Research (10 runs / month)",
        ],
        cta: "Get Terminal",
        deep_research_runs: 10,
        portfolios: 2,
        tabs: ["dashboard", "watchlist"],
        trial_days: null,
        prices: prices(1_400_000, 16_900),
      },
      {
        key: "desk",
        slug: "terminal-pro",
        name: "Terminal Pro",
        audience: "For analysts, portfolio managers and professional investors.",
        tagline: "The full terminal, plus a risk engine that runs 24/7 on your holdings.",
        badge: "Most popular",
        features: ["Everything in Terminal", "Deep Research (40 runs / month)"],
        cta: "Get Terminal Pro",
        deep_research_runs: 40,
        portfolios: 10,
        tabs: ["dashboard", "watchlist", "theses"],
        trial_days: null,
        prices: prices(2_499_900, 29_900),
      },
    ],
    enterprise: {
      name: "Enterprise",
      tagline: "Quantify Terminal for your whole team",
      features: ["Everything in Terminal Pro, for every seat"],
      note: "Custom pricing for 5+ seats.",
      cta: "Contact us",
      contact_email: "founders@quantifyterminal.com",
    },
    addons: [
      {
        key: "ai_plus",
        slug: "ai-plus",
        kind: "feature",
        name: "AI Plus",
        description:
          "The strongest AI model for chat and research, plus 1,000 more chat messages a month.",
        plans: ["terminal", "terminal-pro"],
        tabs: [],
        prices: prices(499_900, 5_900),
      },
      {
        key: "extra_portfolios",
        slug: "extra-portfolios",
        kind: "feature",
        name: "Extra portfolios",
        description: "5 more portfolios.",
        plans: ["terminal", "terminal-pro"],
        tabs: [],
        prices: prices(99_900, 1_200),
      },
      {
        key: "trading_pack",
        slug: "trading-pack",
        kind: "module",
        name: "Trading pack",
        description: "The Trade Desk and Algo Trading tabs.",
        plans: ["terminal-pro"],
        tabs: ["trade_desk", "algo_trading"],
        prices: prices(499_900, 5_900),
      },
    ],
    data_packs: {
      label: "Real-time exchange data",
      available: false,
      status: "Available on request",
      contact_email: "founders@quantifyterminal.com",
      keys: [],
    },
    ...overrides,
  };
}

/** Razorpay holds a plan for each add-on in rupees, monthly. */
export const ADDON_OFFERS = ["ai_plus", "extra_portfolios", "trading_pack"].map((addon) => ({
  addon,
  interval: "monthly",
  currency: "INR",
  amount: addon === "extra_portfolios" ? 117_882 : 589_882,
  available: true,
  plans: ["pro", "desk"],
}));

function addon(overrides: Partial<AccountApiCatalogueAddon>): AccountApiCatalogueAddon {
  return {
    kind: "feature",
    name: "",
    description: "",
    grants: {},
    plans: ["pro", "desk"],
    prices: { INR: { monthly: null, yearly: null }, USD: { monthly: null, yearly: null } },
    razorpay_plan_ids: {},
    offered: true,
    owner_note: "",
    sort: 100,
    ...overrides,
  };
}

const TABS = [
  { id: "account", name: "Account", feature: "tab.account", always: true },
  { id: "dashboard", name: "Dashboard", feature: "tab.dashboard", always: false },
  { id: "theses", name: "Theses", feature: "tab.theses", always: false },
  { id: "trade_desk", name: "Trade Desk", feature: "tab.trade_desk", always: false },
  { id: "options_chain", name: "Options Chain", feature: "tab.options_chain", always: false },
];

function planEntry(
  plan: string,
  open: readonly string[],
  overrides: Record<string, number | boolean | string | null> = {},
) {
  const defaults: Record<string, number | boolean | string | null> = { ai_chat: 300 };
  for (const tab of TABS) defaults[tab.feature] = tab.always || open.includes(tab.id);
  return {
    plan,
    revision: 2,
    updated_at: "2026-12-01T09:00:00Z",
    updated_by: null,
    effective: { ...defaults, ...overrides },
    defaults,
    overrides,
    accounts: { total: 12, active: 11, on_trial: plan === "desk" ? 3 : 0 },
  };
}

export function adminCatalogue(
  overrides: Partial<AccountApiAdminPlans> = {},
): AccountApiAdminPlans {
  return {
    ok: true,
    correlation_id: "qt-plans",
    generated_at: "2026-12-01T10:00:00Z",
    can_edit: true,
    settings: [
      {
        key: "ai_chat",
        kind: "quota",
        unit: "messages a month",
        maximum: 1_000_000,
        unlimited_allowed: true,
      },
      ...TABS.map((tab) => ({
        key: tab.feature,
        kind: "switch" as const,
        unit: "",
        group: "tab",
        tab_id: tab.id,
        label: tab.name,
      })),
    ],
    models: ["claude-haiku", "claude-sonnet", "claude-opus"],
    ai_daily_budget_ceiling_usd: 100,
    plans: [
      planEntry("free", []),
      planEntry("pro", ["dashboard"], { ai_chat: 500 }),
      planEntry("desk", ["dashboard", "theses"]),
      planEntry("teams", ["dashboard", "theses", "trade_desk"]),
    ],
    trial: { ...planEntry("trial", []), plan: "trial" },
    tabs: TABS,
    listings: [
      {
        plan: "pro",
        slug: "terminal",
        product: "plan:pro",
        revision: 0,
        is_default: true,
        listing: {
          name: "Terminal",
          audience: "For analysts.",
          tagline: "Everything you need.",
          badge: "",
          features: [
            "Dashboard and watchlists",
            "Market data across equities, funds, FX, crypto and commodities",
            "Deep Research ({deep_research} runs / month)",
          ],
          cta: "Get Terminal",
          note: "",
          prices: {
            INR: { monthly: 1_400_000, yearly: 14_000_000 },
            USD: { monthly: 16_900, yearly: 169_000 },
          },
        },
        default: {
          name: "Terminal",
          audience: "For analysts.",
          tagline: "Everything you need.",
          badge: "",
          features: [],
          cta: "Get Terminal",
          note: "",
          prices: {},
        },
      },
    ],
    addons: [
      {
        key: "ai_plus",
        product: "addon:ai_plus",
        revision: 0,
        is_default: true,
        purchasable: false,
        definition: addon({
          name: "AI Plus",
          grants: { ai_chat: 1000, chat_model: "claude-opus", ai_daily_budget_usd: "10" },
          prices: {
            INR: { monthly: 499_900, yearly: 4_999_000 },
            USD: { monthly: 5_900, yearly: 59_000 },
          },
          sort: 10,
        }),
      },
      {
        key: "trading_pack",
        product: "addon:trading_pack",
        revision: 1,
        is_default: false,
        purchasable: true,
        definition: addon({
          kind: "module",
          name: "Trading pack",
          grants: { "tab.trade_desk": true },
          razorpay_plan_ids: { monthly_INR: "plan_TRADING00001" },
          prices: { INR: { monthly: 499_900, yearly: null }, USD: { monthly: null, yearly: null } },
          sort: 50,
        }),
      },
      {
        key: "derivatives_pack",
        product: "addon:derivatives_pack",
        revision: 0,
        is_default: true,
        purchasable: false,
        definition: addon({
          kind: "module",
          name: "Derivatives pack",
          grants: { "tab.options_chain": true },
          offered: false,
          owner_note:
            "Not on sale: options data comes from Yahoo, which is not licensed for a paid product.",
          sort: 60,
        }),
      },
    ],
    addon_grant_keys: ["ai_chat", "portfolios", "api_access", "chat_model"],
    addon_kinds: ["feature", "module", "data_pack"],
    data_packs_label: "Real-time exchange data",
    gst_percent: 18,
    gst_checks: [
      {
        product: "plan:desk",
        interval: "monthly",
        currency: "INR",
        razorpay_plan_id: "plan_DESKMONTHLY01",
        price: 2_499_900,
        expected_amount: 2_949_882,
        razorpay_amount: 2_499_900,
        status: "mismatch",
        message:
          "Razorpay plan plan_DESKMONTHLY01 charges ₹24,999; it should charge ₹29,498.82 (price x 1.18). Make a new Razorpay plan at that amount and set its id.",
      },
      {
        product: "addon:trading_pack",
        interval: "monthly",
        currency: "INR",
        razorpay_plan_id: "plan_TRADING00001",
        price: 499_900,
        expected_amount: 589_882,
        razorpay_amount: 589_882,
        status: "ok",
        message: "",
      },
    ],
    payments_enabled: false,
    can_edit_catalogue: true,
    ...overrides,
  };
}
