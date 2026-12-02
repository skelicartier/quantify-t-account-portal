/**
 * Local stand-in for the Account API, for driving the console without any cloud.
 *
 *   npx tsx scripts/mock-account-api.ts            # http://127.0.0.1:7071/api/v1
 *   MOCK_DEGRADE=admin/metrics,notifications ...    # make named routes answer 503
 *
 * Sign in with any password as one of:
 *   owner@example.test · admin@example.test · support@example.test · user@example.test
 *
 * Access is by application, as on the service: two more accounts sign in but are held back
 * from the product by the access gate —
 *   applicant@example.test (pending) · declined@example.test (declined)
 *
 * Step-up (`auth/step-up`) accepts any password except MOCK_WRONG_PASSWORD ("wrong-password"),
 * which answers as a wrong password does, and counts against the sign-in limit.
 *
 * Every payload mirrors the shapes the portal's zod schemas accept (they are the same
 * fixtures the unit tests validate), so a page that renders here renders in production.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { OFFERS, billingState } from "../tests/fixtures/billing";
import { ADDON_OFFERS, adminCatalogue, publicPricing } from "../tests/fixtures/catalogue";
import { DataSourcesStore, parseSignupIntent, type DataSourcesMode } from "./mock-release2";

/**
 * Payments as production has them until the founder's Razorpay account is approved: off, so
 * every page says "Purchases open soon". MOCK_PAYMENTS=on sells the plans and add-ons.
 */
const PAYMENTS_ON = process.env.MOCK_PAYMENTS === "on";

const PORT = Number(process.env.MOCK_PORT ?? 7071);
const DEGRADED = new Set(
  String(process.env.MOCK_DEGRADE ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

type Persona = "owner" | "admin" | "support" | "user";
/** `app_profiles.access_status` (migration 0077). Every account before 0077 was approved. */
type MockAccess = "pending" | "approved" | "declined";

const CAPABILITIES: Record<Persona, string[]> = {
  owner: [
    "account:read-self",
    "roles:read-report",
    "account:read-any",
    "audit:read",
    "audit:write",
    "roles:write",
    "users:set-active",
    "sessions:revoke-any",
    "notifications:write",
    "configuration:read",
    "credentials:read-status",
    "releases:read-status",
    "releases:publish",
    "subscription:write",
    "secrets:read",
    "secrets:write",
    "support:read",
    "support:read-all",
    "support:reply",
    "support:manage",
    "staff:write",
    "coupons:read",
    "coupons:write",
    "plans:write",
    "data-rights:read",
    "data-rights:write",
    "overview:read",
  ],
  admin: [
    "account:read-self",
    "roles:read-report",
    "account:read-any",
    "audit:read",
    "audit:write",
    "users:set-active",
    "sessions:revoke-any",
    "notifications:write",
    "subscription:write",
    // Reading the inventory without being able to change it is a real, shipped state, so
    // the mock has a persona in it — otherwise the read-only rendering is never exercised.
    "secrets:read",
    "support:read",
    "support:read-all",
    "support:reply",
    "support:manage",
    "staff:write",
    // Reads discount codes and who used them; only an Owner creates or changes one.
    "coupons:read",
    // Reads the data policy; only the Owner changes it.
    "data-rights:read",
    // The company's revenue and spend on the Overview.
    "overview:read",
  ],
  // An agent, not a manager: their own queue plus the unassigned pile, and no reading of
  // somebody else's. The narrow case is the one worth having a persona for.
  support: [
    "account:read-self",
    "account:read-any",
    "audit:read",
    "audit:write",
    "support:read",
    "support:reply",
  ],
  user: ["account:read-self"],
};

const PEOPLE = [
  {
    id: "4c7715ea-9ae3-4abd-b2f7-2d2c9a037d9b",
    email: "owner@example.test",
    first: "Aaryan",
    last: "Saroha",
    role: "owner" as Persona,
    tier: "professional",
    active: true,
    access: "approved" as MockAccess,
  },
  {
    id: "8b2d4e61-1c3a-4f5b-8d9e-2a4c6b8d0f11",
    email: "admin@example.test",
    first: "Maya",
    last: "Chen",
    role: "admin" as Persona,
    tier: "professional",
    active: true,
    access: "approved" as MockAccess,
  },
  {
    id: "5c1e7a93-2b4d-4e6f-9a1b-3c5d7e9f0a22",
    email: "support@example.test",
    first: "Jordan",
    last: "Okafor",
    role: "support" as Persona,
    tier: "free",
    active: true,
    access: "approved" as MockAccess,
  },
  {
    id: "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33",
    email: "user@example.test",
    first: "Sam",
    last: "Rivera",
    role: "user" as Persona,
    tier: "free",
    active: true,
    access: "approved" as MockAccess,
  },
  {
    id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c55",
    email: "priya@example.test",
    first: "Priya",
    last: "Natarajan",
    role: "user" as Persona,
    tier: "professional",
    active: true,
    access: "approved" as MockAccess,
  },
  {
    id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d66",
    email: "leo@example.test",
    first: "Leo",
    last: "Martins",
    role: "user" as Persona,
    tier: "free",
    active: false,
    access: "approved" as MockAccess,
  },
  // Applied, not yet decided: signs in to the console, reads its state, exports and deletes,
  // and is refused everything else with `access_pending`.
  {
    id: "3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e77",
    email: "applicant@example.test",
    first: "Noor",
    last: "Haddad",
    role: "user" as Persona,
    tier: "free",
    active: true,
    access: "pending" as MockAccess,
  },
  {
    id: "4d5e6f7a-8b9c-4dae-9f10-3b4c5d6e7f88",
    email: "declined@example.test",
    first: "Ravi",
    last: "Menon",
    role: "user" as Persona,
    tier: "free",
    active: true,
    access: "declined" as MockAccess,
  },
];

const SESSION_IDS = [
  "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66",
  "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e67",
  "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e68",
];

const roles: Record<string, Persona> = Object.fromEntries(PEOPLE.map((p) => [p.id, p.role]));
const tokens = new Map<string, string>(); // access token → user id

function iso(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString().replace(/\.\d{3}Z$/u, "Z");
}

function correlation(): string {
  return `qt-${randomUUID().replace(/-/gu, "")}`;
}

/** Thirty days of deterministic daily aggregates so charts render the same every run. */
function metricSeries() {
  const days = 30;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const dates = Array.from({ length: days }, (_, index) => {
    const day = new Date(today.getTime() - (days - 1 - index) * 86_400_000);
    return day.toISOString().slice(0, 10);
  });
  const wave = (index: number, base: number, amp: number) =>
    Math.max(0, Math.round(base + amp * Math.sin(index / 3) + ((index * 7) % 5)));
  return {
    days,
    signups: dates.map((date, index) => ({ date, count: wave(index, 11, 6) })),
    sign_ins: dates.map((date, index) => ({ date, count: wave(index, 110, 40) })),
    auth_events: dates.map((date, index) => ({
      date,
      success: wave(index, 260, 90),
      failure: wave(index, 6, 5),
      blocked: index % 9 === 0 ? 2 : 0,
    })),
  };
}

function roleProjection(userId: string) {
  const effective = roles[userId] ?? "user";
  const owner = effective === "owner";
  return {
    effective,
    database: effective,
    legacy: owner ? "admin" : effective,
    mismatch: owner ? "expected-owner-projection" : "match",
    break_glass: false,
  };
}

function person(userId: string) {
  return PEOPLE.find((p) => p.id === userId) ?? PEOPLE[3]!;
}

function summary(p: (typeof PEOPLE)[number]) {
  return {
    user: {
      user_id: p.id,
      email: p.email,
      first_name: p.first,
      last_name: p.last,
      display_name: `${p.first} ${p.last}`,
      is_active: p.active,
      subscription_tier: p.tier,
      // The application's state, as the service sends it, so the directory is not all pending.
      access_status: p.access,
      created_at: createdAt(p.id),
      last_login_at: p.active ? iso(37) : "",
      updated_at: iso(60 * 5),
      // Backend release 2: the newest of sign-in, refresh and the account's entitlement read.
      last_active_at: p.active ? iso(lastActiveMinutes(p.id)) : "",
    },
    role: roleProjection(p.id),
  };
}

/** Joined dates that differ, so the directory's order by joined means something. */
function createdAt(userId: string): string {
  const index = PEOPLE.findIndex((candidate) => candidate.id === userId);
  return iso(60 * 24 * (index >= 0 && index < 8 ? 90 - index * 9 : 0));
}

function lastActiveMinutes(userId: string): number {
  const index = PEOPLE.findIndex((candidate) => candidate.id === userId);
  return [3, 41, 180, 12, 60 * 26, 60 * 24 * 9, 60 * 5, 60 * 30][index] ?? 1;
}

function session(
  userId: string,
  index: number,
  options: { revoked?: boolean; expired?: boolean } = {},
) {
  return {
    id: SESSION_IDS[index] ?? randomUUID(),
    user_id: userId,
    source: index === 0 ? "portal" : "desktop",
    provider: "azure",
    client_instance_id: null,
    device_name:
      index === 0 ? "Safari on macOS" : index === 1 ? "MacBook Pro" : "Windows workstation",
    created_at: iso(60 * 24 * (index + 1)),
    last_seen_at: iso(index === 0 ? 2 : 60 * (index * 6 + 3)),
    expires_at: options.expired
      ? iso(60)
      : new Date(Date.now() + 86_400_000 * 20).toISOString().replace(/\.\d{3}Z$/u, "Z"),
    revoked_at: options.revoked ? iso(60 * 9) : null,
    revoke_reason: options.revoked ? "signed-out" : null,
  };
}

function activity(userId: string) {
  const types = [
    ["session.registered", "success"],
    ["session.heartbeat", "success"],
    ["login.success", "success"],
    ["login.failure", "failure"],
    ["mfa.challenge", "blocked"],
    ["password.changed", "success"],
    ["session.ended", "success"],
    ["session.revoked", "success"],
    // The account's own view of a plan change; /account/subscription reads its history
    // out of this trail.
    ["account.subscription_changed", "success"],
    ["account.entitlement_changed", "success"],
  ] as const;
  return types.map(([event_type, outcome], index) => ({
    id: randomUUID(),
    user_id: userId,
    session_id: SESSION_IDS[index % 3] ?? null,
    event_type,
    outcome,
    source: index % 2 === 0 ? "portal" : "account-api",
    occurred_at: iso(index * 95 + 4),
    created_at: iso(index * 95 + 4),
  }));
}

function profile(userId: string) {
  const p = person(userId);
  return {
    user_id: p.id,
    first_name: p.first,
    last_name: p.last,
    email: p.email,
    phone: "+1 415 555 0100",
    country: "United States",
    is_admin: p.role !== "user",
    is_active: p.active,
    timezone: "America/New_York",
    default_currency: "USD",
    subscription_tier: p.tier,
    two_factor_enabled: false,
    notify_price_alerts: true,
    notify_portfolio_moves: false,
    notify_news_digest: true,
    data_refresh_rate: "realtime",
    theme_preference: "dark",
    profile_version: 4,
    created_at: iso(60 * 24 * 90),
    last_login_at: iso(37),
    updated_at: iso(60 * 5),
    access_status: p.access,
  };
}

const notice = (
  id: string,
  title: string,
  body: string,
  severity: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  title,
  body,
  severity,
  display: "center",
  dismissible: true,
  active: true,
  created_at: iso(60 * 24 * 2),
  starts_at: iso(60 * 24),
  expires_at: new Date(Date.now() + 86_400_000 * 14).toISOString().replace(/\.\d{3}Z$/u, "Z"),
  actions: [
    {
      label: "Release notes",
      url: "https://www.quantifyterminal.com/blog",
      kind: "link",
      primary: true,
    },
  ],
  ...extra,
});

const NOTIFICATIONS = [
  notice(
    "notice-release-2026-09",
    "Terminal 2.4 is available",
    "Options analytics, faster screeners and a refreshed portfolio workspace. Update from the desktop app when convenient.",
    "info",
  ),
  notice(
    "notice-maintenance-window",
    "Scheduled maintenance on Saturday",
    "Market data will pause for roughly 20 minutes at 02:00 UTC while we upgrade the pricing cluster.",
    "warning",
  ),
  notice(
    "notice-security-reminder",
    "Turn on two-factor authentication",
    "Accounts with an authenticator app are protected even if a password leaks. It takes two minutes in Security.",
    "success",
    { actions: [] },
  ),
];

const ROLE_REPORT = () => ({
  legacy_source_available: true,
  legacy_retirement_ready: false,
  legacy_blob_entry_count: 4,
  legacy_unparsable_entry_count: 0,
  legacy_entry_count: 5,
  legacy_bootstrap_count: 1,
  counts_by_mismatch: { match: 4, "expected-owner-projection": 1, "missing-in-database": 1 },
  counts_by_role: { owner: 1, admin: 1, support: 1, user: 3 },
  total_users: 6,
  break_glass_disclosed: true,
  entries: [
    {
      user_id: PEOPLE[0]!.id,
      effective_role: "owner",
      database_role: "owner",
      legacy_role: "admin",
      mismatch: "expected-owner-projection",
      break_glass: false,
    },
    {
      user_id: PEOPLE[5]!.id,
      effective_role: "user",
      database_role: null,
      legacy_role: "user",
      mismatch: "missing-in-database",
      break_glass: false,
    },
  ],
});

// ---- subscriptions ---------------------------------------------------------------
// The same catalogue the Account API publishes, in the shape its DTO emits, so a page
// that renders against this mock renders against production.
type PlanKey = "free" | "pro" | "desk" | "teams";

const PLAN_LIMITS: Record<PlanKey, Record<string, number | boolean | null>> = {
  free: {
    ai_chat: 20,
    deep_research: 1,
    pulse_universe: 25,
    tracked_symbols: 50,
    watchlists: 2,
    portfolios: 1,
    saved_screens: 2,
    history_years: 5,
    point_in_time: false,
    export: false,
  },
  pro: {
    ai_chat: 300,
    deep_research: 10,
    pulse_universe: 250,
    tracked_symbols: 500,
    watchlists: 25,
    portfolios: 10,
    saved_screens: 50,
    history_years: 15,
    point_in_time: true,
    export: true,
  },
  desk: {
    ai_chat: 1000,
    deep_research: 40,
    pulse_universe: 2000,
    tracked_symbols: 5000,
    watchlists: null,
    portfolios: 100,
    saved_screens: null,
    history_years: null,
    point_in_time: true,
    export: true,
  },
  teams: {
    ai_chat: 1000,
    deep_research: 40,
    pulse_universe: 2000,
    tracked_symbols: 5000,
    watchlists: null,
    portfolios: null,
    saved_screens: null,
    history_years: null,
    point_in_time: true,
    export: true,
  },
};

const FEATURE_PERIODS: Record<string, "month" | "lifetime"> = {
  ai_chat: "month",
  deep_research: "month",
  pulse_universe: "lifetime",
  tracked_symbols: "lifetime",
  watchlists: "lifetime",
  portfolios: "lifetime",
  saved_screens: "lifetime",
  history_years: "lifetime",
  point_in_time: "lifetime",
  export: "lifetime",
};

const BOOLEAN_FEATURES = new Set(["point_in_time", "export"]);
const QUOTA_FEATURES = ["ai_chat", "deep_research"] as const;
const CHAT_MODELS: Record<PlanKey, string> = {
  free: "gemini-flash",
  pro: "claude-haiku",
  desk: "claude-sonnet",
  teams: "claude-sonnet",
};

function canonicalPlan(tier: string): PlanKey {
  const value = String(tier ?? "")
    .trim()
    .toLowerCase();
  if (value === "free" || value === "pro" || value === "desk" || value === "teams") return value;
  const legacy: Record<string, PlanKey> = {
    professional: "desk",
    premium: "desk",
    starter: "pro",
    plus: "pro",
  };
  return legacy[value] ?? "free";
}

type OverrideRow = {
  feature_key: string;
  source: string;
  source_ref: string;
  limit_value: number | null;
  bool_value: boolean | null;
  effective_from: string;
  effective_to: string;
  granted_by: string;
  reason: string;
};

function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().replace(/\.\d{3}Z$/u, "Z");
}

/** Seeded so the console shows an override beside a plan default without a write first. */
const entitlementOverrides = new Map<string, OverrideRow[]>([
  [
    PEOPLE[0]!.id,
    [
      {
        feature_key: "ai_chat",
        source: "override",
        source_ref: "",
        limit_value: 5000,
        bool_value: null,
        effective_from: iso(60 * 24 * 30),
        effective_to: inDays(335),
        granted_by: PEOPLE[0]!.id,
        reason: "Founder account, internal testing",
      },
    ],
  ],
  [
    PEOPLE[4]!.id,
    [
      {
        feature_key: "deep_research",
        source: "override",
        source_ref: "",
        limit_value: 100,
        bool_value: null,
        effective_from: iso(60 * 24 * 7),
        effective_to: inDays(53),
        granted_by: PEOPLE[0]!.id,
        reason: "Northgate pilot, agreed 60 days",
      },
    ],
  ],
]);

/** Deterministic spend, chosen so the allowance watch has something to show. */
const USAGE: Record<string, Record<string, { used: number; reserved: number }>> = {
  [PEOPLE[0]!.id]: { ai_chat: { used: 412, reserved: 2 }, deep_research: { used: 6, reserved: 0 } },
  [PEOPLE[1]!.id]: {
    ai_chat: { used: 940, reserved: 0 },
    deep_research: { used: 38, reserved: 1 },
  },
  [PEOPLE[2]!.id]: { ai_chat: { used: 3, reserved: 0 }, deep_research: { used: 0, reserved: 0 } },
  [PEOPLE[3]!.id]: { ai_chat: { used: 19, reserved: 0 }, deep_research: { used: 1, reserved: 0 } },
  [PEOPLE[4]!.id]: { ai_chat: { used: 61, reserved: 0 }, deep_research: { used: 44, reserved: 2 } },
  [PEOPLE[5]!.id]: { ai_chat: { used: 22, reserved: 0 }, deep_research: { used: 1, reserved: 0 } },
};

const subscriptionVersions = new Map<string, number>();

/** Open trial windows, keyed by account. A trial is a window on a plan, not a plan. */
const trialEnds = new Map<string, string>();
// MOCK_TRIAL=on: a trial starts at sign-up approval, and user@example.test is on a trial, as an
// account the Owner gave one to by hand would be.
if (process.env.MOCK_TRIAL === "on") {
  trialEnds.set(
    "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33",
    new Date(Date.now() + 7 * 86_400_000).toISOString(),
  );
}

const TRIAL_ON = process.env.MOCK_TRIAL === "on";
/**
 * `signup_approval` (backend release 2): `automatic`, the default since 2 Dec 2026, or `manual`
 * (MOCK_SIGNUP_APPROVAL=manual). `trial_on_signup` follows MOCK_TRIAL: off by default, so a new
 * account starts no trial and buys a plan; MOCK_TRIAL=on starts one at approval (and puts
 * user@example.test on a trial, as an account the Owner gave one to by hand).
 */
const SIGNUP_APPROVAL = process.env.MOCK_SIGNUP_APPROVAL === "manual" ? "manual" : "automatic";
const SITE_URL = process.env.MOCK_SITE_URL ?? "http://localhost:3000";
/** Accounts made by a sign-up whose address is not yet confirmed. */
const unconfirmed = new Set<string>();
/** Confirmation token to account id. */
const confirmations = new Map<string, string>();
const outbox: Array<{ email: string; link: string; sent_at: string }> = [];

/**
 * What a payment changed, per account: the plan's subscription and each add-on's. An account
 * not here reads the shared fixture, as before.
 */
type MockBilling = ReturnType<typeof billingState>;
const billingByUser = new Map<string, MockBilling>();
/** Checkouts started and not yet confirmed: Razorpay's subscription id to what it pays for. */
const pendingCheckouts = new Map<
  string,
  {
    userId: string;
    plan: string;
    addon: string | null;
    interval: string;
    currency: string;
    amount: number;
  }
>();

function billingFor(userId: string): MockBilling {
  return billingByUser.get(userId) ?? billingState({ enabled: PAYMENTS_ON });
}

/** What the account has, in one word: the Owner's all access, a paid plan, its trial, or none. */
function accessOf(userId: string, persona: Persona, tier: string): string {
  if (persona === "owner") return "owner";
  if (liveTrialEnd(userId)) return "trial";
  return canonicalPlan(tier) === "free" ? "none" : "paid";
}

/** MOCK_DATA_PACK=eu_realtime or asx: that suggested pack is defined and an add-on sells it. */
const MOCK_DATA_PACK = String(process.env.MOCK_DATA_PACK ?? "").trim();

const dataSources = new DataSourcesStore(
  (["on", "off", "nearly-full"].includes(String(process.env.MOCK_MARKET_DATA))
    ? process.env.MOCK_MARKET_DATA
    : "on") as DataSourcesMode,
  MOCK_DATA_PACK ? [MOCK_DATA_PACK] : [],
);

/**
 * The plans catalogue the Owner edits. No market data pack is seeded, as on the service: with
 * MOCK_DATA_PACK=eu_realtime (or asx) the suggested pack is defined on Data sources and an add-on
 * sells it, not bought and not on sale, so both pages show the pack from both sides.
 */
const catalogue = adminCatalogue();
if (MOCK_DATA_PACK === "eu_realtime" || MOCK_DATA_PACK === "asx") {
  catalogue.addons = [
    ...(catalogue.addons ?? []),
    {
      key: MOCK_DATA_PACK,
      product: `addon:${MOCK_DATA_PACK}`,
      revision: 0,
      is_default: false,
      purchasable: false,
      definition: {
        kind: "data_pack" as const,
        name: MOCK_DATA_PACK === "asx" ? "Australia (ASX)" : "Europe real-time",
        description: "Sold once the vendor's add-on is bought.",
        grants: { [`data.pack.${MOCK_DATA_PACK}`]: true },
        plans: ["pro", "desk"],
        prices: { INR: { monthly: null, yearly: null }, USD: { monthly: null, yearly: null } },
        razorpay_plan_ids: {},
        offered: false,
        owner_note: "Waiting for the vendor's add-on to be bought.",
        sort: 80,
        pack_id: MOCK_DATA_PACK,
        bought_upstream: false,
      },
    },
  ];
}

/** The catalogue's view of each market data pack, as `data_sources._catalogue_packs` reads it. */
function catalogueSold() {
  const found: Record<
    string,
    {
      bought_upstream: boolean;
      addons: Array<{ key: string; offered: boolean; bought_upstream: boolean }>;
    }
  > = {};
  for (const entry of catalogue.addons ?? []) {
    const packId = entry.definition.kind === "data_pack" ? entry.definition.pack_id : undefined;
    if (!packId) continue;
    const bought = entry.definition.bought_upstream === true;
    const slot = (found[packId] ??= { bought_upstream: false, addons: [] });
    slot.bought_upstream ||= bought;
    slot.addons.push({
      key: entry.key,
      offered: entry.definition.offered,
      bought_upstream: bought,
    });
  }
  return found;
}

/**
 * `admin/overview` (backend release 2), counted from the mock's own people, payments, trials
 * and market data, so a payment made in a browser walk moves the revenue on the Overview.
 */
function mockOverview() {
  const active = PEOPLE.filter((candidate) => candidate.active);
  const byAccess: Record<string, number> = { owner: 0, paid: 0, trial: 0, none: 0 };
  for (const candidate of active) {
    const kind = accessOf(candidate.id, roles[candidate.id] ?? "user", candidate.tier);
    byAccess[kind] = (byAccess[kind] ?? 0) + 1;
  }
  const byPlan: Record<string, { accounts: number; subscriptions: number }> = {
    pro: { accounts: 0, subscriptions: 0 },
    desk: { accounts: 0, subscriptions: 0 },
    teams: { accounts: 0, subscriptions: 0 },
  };
  const byAddon: Record<string, { accounts: number; subscriptions: number }> = {};
  const mrr: Record<string, number> = { INR: 0, USD: 0 };
  // Priya pays for Terminal Pro monthly in rupees in the seeded data.
  byPlan.desk!.accounts += 1;
  byPlan.desk!.subscriptions += 1;
  mrr.INR! += 2_499_900;
  for (const [, state] of billingByUser) {
    const plan = state.subscription;
    if (plan && (plan.standing === "active" || plan.standing === "cancelling")) {
      const slot = byPlan[plan.plan] ?? (byPlan[plan.plan] = { accounts: 0, subscriptions: 0 });
      slot.accounts += 1;
      slot.subscriptions += 1;
      const price = plan.interval === "yearly" ? plan.amount / 12 : plan.amount;
      // List price before GST: the checkout's amount carries it for rupees.
      mrr[plan.currency] =
        (mrr[plan.currency] ?? 0) + Math.round(plan.currency === "INR" ? price / 1.18 : price);
    }
    for (const addon of state.addons ?? []) {
      if (!addon.gives) continue;
      const slot = byAddon[addon.key] ?? (byAddon[addon.key] = { accounts: 0, subscriptions: 0 });
      slot.accounts += 1;
      slot.subscriptions += 1;
      const amount = addon.subscription.amount;
      mrr[addon.subscription.currency] =
        (mrr[addon.subscription.currency] ?? 0) +
        Math.round(addon.subscription.currency === "INR" ? amount / 1.18 : amount);
    }
  }
  const display = (currency: string, minor: number) =>
    new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(minor / 100);
  const liveTrials = active.filter((candidate) => liveTrialEnd(candidate.id)).length;
  const sources = dataSources.overview((id) => person(id).email, catalogueSold()) as {
    key: { checked_at: string | null };
    credits: {
      this_minute: number;
      budget_per_minute: number;
      today: number;
      daily_limit: number | null;
    };
    streaming: {
      reported: boolean;
      state: string;
      symbols_carried?: number;
      budget: number;
      peak_today?: number;
    };
  };
  const connected = sources.key.checked_at !== null || sources.streaming.reported;
  return {
    generated_at: iso(0),
    accounts: {
      total: active.length,
      by_access: byAccess,
      pending_approval: active.filter((candidate) => candidate.access === "pending").length,
      inactive: PEOPLE.length - active.length,
    },
    subscriptions: { by_plan: byPlan, by_addon: byAddon },
    subscriptions_recorded: true,
    revenue: {
      mrr,
      mrr_display: { INR: display("INR", mrr.INR!), USD: display("USD", mrr.USD!) },
      before_gst: true,
      basis: "catalogue list prices of live subscriptions; a yearly one counts a twelfth",
      unpriced_subscriptions: 0,
    },
    trials: { live: liveTrials, ending_within_7_days: liveTrials },
    payment_problems: { past_due: 1, halted_last_30_days: 0 },
    approvals: {
      pending: active.filter((c) => c.access === "pending").length,
      signup_approval: SIGNUP_APPROVAL,
    },
    ai: {
      recorded: true,
      today_usd: 1.26,
      month_usd: 14.47,
      month_reserved_usd: 0.4,
      monthly_budget_usd: 150,
      month_percent: 9.9,
    },
    market_data: {
      state: connected ? "connected" : "not_connected",
      ...(connected ? { key_set: true, checked_at: sources.key.checked_at } : {}),
      credits: {
        this_minute: sources.credits.this_minute,
        budget_per_minute: sources.credits.budget_per_minute,
        today: sources.credits.today,
        daily_limit: sources.credits.daily_limit,
      },
      streaming: {
        state: sources.streaming.state,
        symbols: sources.streaming.symbols_carried ?? 0,
        budget: sources.streaming.budget,
        peak_today: sources.streaming.peak_today ?? 0,
      },
    },
  };
}

/** The data policy as the backend's own routes produced it (tests/fixtures). */
const DATA_RIGHTS_RAW = JSON.parse(
  readFileSync(new URL("../tests/fixtures/data-rights-response.json", import.meta.url), "utf8"),
) as {
  owner_document: Record<string, unknown> & { sources: Array<Record<string, unknown>> };
  update?: Record<string, unknown>;
};

const TRIAL_PLAN: PlanKey = "desk";
/** The trial's own Deep Research cap, applied before overrides so it can still be raised. */
const TRIAL_DEEP_RESEARCH_CAP = 8;

function entitlementVersion(userId: string): number {
  return subscriptionVersions.get(userId) ?? 1;
}

function liveTrialEnd(userId: string): string | null {
  const value = trialEnds.get(userId);
  if (!value) return null;
  return Date.parse(value) > Date.now() ? value : null;
}

/** The plan whose allowances actually apply, which during a trial is the trial's. */
function effectivePlan(userId: string, tier: string): PlanKey {
  return liveTrialEnd(userId) ? TRIAL_PLAN : canonicalPlan(tier);
}

function periodKey(): string {
  return new Date().toISOString().slice(0, 7);
}

function periodResetsAt(): string {
  const now = new Date();
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0),
  ).toISOString();
  return next.replace(/\.\d{3}Z$/u, "Z");
}

function usageCounters(userId: string) {
  const spend = USAGE[userId] ?? {};
  return QUOTA_FEATURES.filter((feature) => spend[feature]).map((feature) => ({
    feature_key: feature,
    period_key: periodKey(),
    used: spend[feature]!.used,
    reserved: spend[feature]!.reserved,
    updated_at: iso(45),
  }));
}

/** Plan defaults overlaid with the account's overrides: the more generous wins. */
/**
 * One entitlement document, used by both `me/entitlements` and the admin read.
 *
 * `plan` is the plan the numbers belong to — the trial's while one is open — and
 * `stored_plan` appears only when that differs from the tier on the profile, which is the
 * one case a reader needs both: what the account has now, and what it drops back to.
 */
function entitlementDocument(userId: string, tier: string) {
  const plan = effectivePlan(userId, tier);
  const stored = canonicalPlan(tier);
  const trial = liveTrialEnd(userId);
  return {
    plan,
    ...(stored === plan ? {} : { stored_plan: stored }),
    entitlement_version: entitlementVersion(userId),
    chat_model: CHAT_MODELS[plan],
    generated_at: iso(0),
    ttl_seconds: 300,
    ...(trial ? { trial_ends_at: trial } : {}),
    features: resolvedEntitlements(userId, plan),
  };
}

function resolvedEntitlements(userId: string, plan: PlanKey) {
  const onTrial = liveTrialEnd(userId) !== null;
  const limits = PLAN_LIMITS[plan];
  const overrides = entitlementOverrides.get(userId) ?? [];
  const spend = USAGE[userId] ?? {};
  const features: Record<string, Record<string, unknown>> = {};
  for (const [feature, period] of Object.entries(FEATURE_PERIODS)) {
    const applied = overrides.find(
      (row) => row.feature_key === feature && Date.parse(row.effective_to) > Date.now(),
    );
    if (BOOLEAN_FEATURES.has(feature)) {
      const enabled = applied?.bool_value === true || limits[feature] === true;
      features[feature] = {
        period,
        source: applied && applied.bool_value === true ? "override" : "plan",
        enabled,
        ...(applied?.reason ? { reason: applied.reason } : {}),
      };
      continue;
    }
    const planLimit = limits[feature];
    let limit = typeof planLimit === "number" ? planLimit : null;
    let source = "plan";
    let trialCapped = false;
    if (onTrial && feature === "deep_research") {
      limit = TRIAL_DEEP_RESEARCH_CAP;
      trialCapped = true;
    }
    if (
      applied &&
      (applied.limit_value === null || (limit !== null && applied.limit_value > limit))
    ) {
      limit = applied.limit_value;
      source = "override";
    }
    const counters = spend[feature] ?? { used: 0, reserved: 0 };
    const used = period === "month" ? counters.used : 0;
    const reserved = period === "month" ? counters.reserved : 0;
    features[feature] = {
      period,
      source,
      limit,
      used,
      reserved,
      remaining: limit === null ? null : Math.max(0, limit - used - reserved),
      ...(period === "month" ? { resets_at: periodResetsAt(), period_key: periodKey() } : {}),
      ...(applied && source === "override" && applied.reason
        ? { reason: applied.reason }
        : trialCapped && source === "plan"
          ? { reason: "trial" }
          : {}),
    };
  }
  return features;
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    request.on("data", (chunk) => (data += chunk));
    request.on("end", () => resolve(data));
  });
}

function send(response: ServerResponse, status: number, payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "content-type": "application/json",
    "x-correlation-id": String(payload.correlation_id ?? ""),
  });
  response.end(body);
}

function fail(
  response: ServerResponse,
  status: number,
  code: string,
  message: string,
  details: Record<string, unknown> = {},
) {
  send(response, status, {
    ok: false,
    correlation_id: correlation(),
    error: { code, message, details },
  });
}

// ---- desktop installers ------------------------------------------------------------

function mockDownloadAccess(persona: Persona, tier: string, onTrial = false): string {
  const forced = String(process.env.MOCK_DOWNLOAD_ACCESS ?? "").trim();
  if (["trial", "paid", "none", "owner"].includes(forced)) return forced;
  if (persona === "owner") return "owner";
  if (onTrial) return "trial";
  return tier === "free" ? "none" : "paid";
}

type MockDesktopPlatform = {
  platform: string;
  label: string;
  family: string;
  available: boolean;
  install_note: string;
  version?: string;
  released_at?: string;
  file_name?: string;
  byte_count?: number;
  sha256?: string;
  min_os?: string;
  code_signed?: boolean;
};

/**
 * The six platforms as `me/downloads` lists them (account_api/desktop_downloads.PLATFORMS, with
 * its install notes). MOCK_DOWNLOADS=empty publishes nothing; MOCK_DOWNLOADS=mac publishes only
 * the Apple silicon disk image, which is the one installer this Mac can build today; anything
 * else publishes Windows, Apple silicon, AppImage and .deb, none of them code-signed.
 */
function mockDesktopPlatforms(): MockDesktopPlatform[] {
  const mode = String(process.env.MOCK_DOWNLOADS ?? "").trim();
  const macNote =
    "Open the disk image and drag Quantify Terminal into Applications, then open it from Applications.";
  const platforms: Array<{
    platform: string;
    label: string;
    family: string;
    install_note: string;
    file?: [fileName: string, bytes: number, minOs: string];
  }> = [
    {
      platform: "windows",
      label: "Windows",
      family: "windows",
      install_note:
        "Run the installer. It installs for you alone, in your own user folder, with no administrator prompt.",
      file: ["Quantify-Terminal-Setup-1.4.0.exe", 187_654_321, "Windows 10 or 11, 64-bit"],
    },
    {
      platform: "mac_arm64",
      label: "macOS (Apple silicon)",
      family: "mac",
      install_note: macNote,
      file: ["Quantify-Terminal-1.4.0.dmg", 274_529_096, "macOS 14 Sonoma or later"],
    },
    { platform: "mac_x64", label: "macOS (Intel)", family: "mac", install_note: macNote },
    {
      platform: "linux_appimage",
      label: "Linux (AppImage)",
      family: "linux",
      install_note:
        "Make the file executable (chmod +x) and run it. Nothing is installed system-wide.",
      file: [
        "Quantify-Terminal-1.4.0-x86_64.AppImage",
        301_220_112,
        "64-bit Linux with glibc 2.39 (Ubuntu 24.04) or later",
      ],
    },
    {
      platform: "linux_deb",
      label: "Linux (.deb)",
      family: "linux",
      install_note: "Install it with: sudo apt install ./ followed by the file name.",
      file: ["quantify-terminal_1.4.0_amd64.deb", 296_004_870, "Ubuntu 24.04 or Debian 13, 64-bit"],
    },
    {
      platform: "linux_rpm",
      label: "Linux (.rpm)",
      family: "linux",
      install_note: "Install it with: sudo dnf install ./ followed by the file name.",
    },
  ];
  return platforms.map(({ file, ...row }) => {
    const published =
      file !== undefined && mode !== "empty" && (mode !== "mac" || row.platform === "mac_arm64");
    if (!published || !file) return { ...row, available: false };
    const [fileName, bytes, minOs] = file;
    return {
      ...row,
      available: true,
      version: "1.4.0",
      released_at: "2026-12-01T09:30:00Z",
      file_name: fileName,
      byte_count: bytes,
      sha256: createHash("sha256").update(fileName).digest("hex"),
      min_os: minOs,
      code_signed: false,
    };
  });
}

function ok(response: ServerResponse, payload: Record<string, unknown>, status = 200) {
  send(response, status, { ok: true, correlation_id: correlation(), ...payload });
}

// ---- access by application -------------------------------------------------------
//
// The service's `access.enforce`, in the mock: a pending or declined account reaches only the
// routes in `access.OPEN_ROUTES`, and every other authenticated route answers `access_pending`
// or `access_declined` with the sentence the console shows. `tests/lib/route-parity.test.ts`
// holds MOCK_OPEN_ROUTES against the service's list, so the two cannot drift: a mock that let
// an applicant read more than the service does would certify a page production refuses.

const ACCESS_PENDING_MESSAGE =
  "Your application is being reviewed. We will email you as soon as it has been decided.";
const ACCESS_DECLINED_MESSAGE =
  "Your application was not approved. You can still sign in to the console to export or delete your data.";

/** `config.PUBLISHED_DOCUMENT_VERSIONS`: the terms and privacy versions a signup may accept. */
const PUBLISHED_DOCUMENT_VERSIONS: readonly string[] = ["2026-06-09"];

const MOCK_OPEN_ROUTES: readonly string[] = [
  // Safety-reducing: reachable whatever the access state. Stopping trading, revoking an
  // authorisation and removing a credential only ever take risk away.
  "me/brokers/kill-switch",
  "me/brokers/authorisations/{authorisation_id}/revoke",
  "me/brokers/{connection_id}/delete",
  "me/brokers",
  "me/brokers/authorisations",
  // Stopping a subscription, and reading it to decide to, as the service's gate allows: an
  // account declined while it paid for a plan must still be able to stop paying.
  "me/billing",
  "me/billing/cancel",
  "me/billing/invoices",
  // The console's own.
  "me",
  "sessions",
  "sessions/register",
  "sessions/heartbeat",
  "sessions/end",
  "sessions/revoke",
  "activity",
  "notifications",
  "notifications/state",
  "notifications/receipts",
  "account/lifecycle",
  "account/exports/request",
  "account/exports/{export_id}/download",
  "account/deletion/request",
  "account/deletion/cancel",
  "support/conversations",
  "support/conversations/open",
  "support/conversations/{conversation_id}",
  "support/conversations/{conversation_id}/reply",
  "auth/handoff/{handoff_id}",
  "auth/handoff/{handoff_id}/approve",
  "auth/handoff/{handoff_id}/deny",
];

/** The `auth/*` routes outside the dispatcher's authenticated table: never access-gated. */
const UNGATED_AUTH_ROUTES = new Set([
  "auth/user",
  "auth/user/profile",
  "auth/user/profile/update",
  "auth/user/role",
  "auth/password/update",
]);

function templateMatches(template: string, route: string): boolean {
  const want = template.split("/");
  const have = route.split("/");
  return (
    want.length === have.length &&
    want.every((segment, index) => segment.startsWith("{") || segment === have[index])
  );
}

/** Answer `access_pending` / `access_declined` for an account that has not been admitted. */
function refuseUnadmitted(response: ServerResponse, access: MockAccess): boolean {
  if (access === "approved") return false;
  if (access === "declined") {
    fail(response, 403, "access_declined", ACCESS_DECLINED_MESSAGE, { access_status: "declined" });
  } else {
    fail(response, 403, "access_pending", ACCESS_PENDING_MESSAGE, { access_status: "pending" });
  }
  return true;
}

// ---- step-up ---------------------------------------------------------------------
//
// `auth/step-up`: the password again, for a grant bound to this session (the bearer token
// here) and one purpose. `confirm` lasts ten minutes, is bound to one connection and is good
// for five confirmations; `arm` and `resume` last five minutes and are spent on first use.

const MOCK_WRONG_PASSWORD = process.env.MOCK_WRONG_PASSWORD ?? "wrong-password";
const STEP_UP_PURPOSES: Record<string, { seconds: number; maxUses: number; words: string }> = {
  confirm: { seconds: 600, maxUses: 5, words: "to confirm a live order" },
  arm: { seconds: 300, maxUses: 1, words: "to arm a standing authorisation" },
  resume: { seconds: 300, maxUses: 1, words: "to turn trading back on" },
};
type MockGrant = {
  userId: string;
  session: string;
  purpose: string;
  /** Set for a confirm grant: the one connection it confirms orders on. */
  connectionId: string;
  expiresAtMs: number;
  maxUses: number;
  uses: number;
};
const stepUpGrants = new Map<string, MockGrant>();

/**
 * `step_up.require`: refuse unless `grant` is live for this session, purpose and connection
 * with a use left. `consume` spends one use; checking first without spending is how the
 * service avoids costing the person their password entry on a refusal unrelated to it.
 */
function requireStepUp(
  response: ServerResponse,
  userId: string,
  session: string,
  grant: unknown,
  purpose: string,
  consume: boolean,
  connectionId = "",
): boolean {
  const rule = STEP_UP_PURPOSES[purpose]!;
  const entry = typeof grant === "string" ? stepUpGrants.get(grant.trim()) : undefined;
  if (
    !entry ||
    entry.userId !== userId ||
    entry.session !== session ||
    entry.purpose !== purpose ||
    entry.uses >= entry.maxUses ||
    (entry.connectionId !== "" && entry.connectionId !== connectionId.trim().toLowerCase()) ||
    entry.expiresAtMs <= Date.now()
  ) {
    fail(response, 403, "step_up_required", "Enter your password again to do this.", {
      step_up: `enter your password again ${rule.words}`,
      purpose,
    });
    return false;
  }
  if (consume) entry.uses += 1;
  return true;
}

// ---- managed credentials ---------------------------------------------------------
//
// A mirror of the service's catalogue, with fabricated fingerprints only. No value is
// stored, sent, or derivable from anything here — which is the same property the real
// inventory has, so a page that renders against this renders against production.
//
//   MOCK_SECRET_STORE=unreadable  # exercise the "cannot read what is stored" state

type MockSecretEntry = {
  fingerprint: string;
  prefix: string;
  length: number;
  position: number;
  set_by: string;
  set_at: string;
  verification: { state: string; checked_at: string | null };
};

type MockSecretSlot = {
  slot: string;
  namespace: "api" | "geo";
  label: string;
  kind: "single" | "multi" | "identifier";
  group: string | null;
  hint: string;
  blast_radius: string;
  prefixes: string[];
};

function slotEntry(
  slot: string,
  namespace: "api" | "geo",
  label: string,
  kind: "single" | "multi" | "identifier",
  blast: string,
  extra: Partial<MockSecretSlot> = {},
): MockSecretSlot {
  return {
    slot,
    namespace,
    label,
    kind,
    group: null,
    hint: "",
    blast_radius: blast,
    prefixes: [],
    ...extra,
  };
}

const SECRET_CATALOGUE: MockSecretSlot[] = [
  slotEntry("OPENROUTER_API_KEY", "api", "OpenRouter", "multi", "AI chat and Deep Research.", {
    hint: "Holds several keys; the app rotates across them.",
    prefixes: ["sk-or-v1-", "sk-or-"],
  }),
  slotEntry("GEMINI_API_KEY", "api", "Google Gemini", "multi", "The Free plan's chat model.", {
    prefixes: ["AIza"],
  }),
  slotEntry("OPENAI_API_KEY", "api", "OpenAI", "multi", "An alternate chat provider.", {
    prefixes: ["sk-proj-", "sk-"],
  }),
  slotEntry("NVIDIA_API_KEY", "api", "NVIDIA NIM", "multi", "An alternate chat provider.", {
    prefixes: ["nvapi-"],
  }),
  slotEntry("POLYGON_API_KEY", "api", "Polygon", "single", "Intraday quotes and aggregates."),
  slotEntry("ALPHA_VANTAGE_API_KEY", "api", "Alpha Vantage", "single", "Fallback quotes.", {
    hint: "Free tier is 25 requests a day in total.",
  }),
  slotEntry("FMP_API_KEY", "api", "Financial Modeling Prep", "single", "Dividends and filings."),
  slotEntry("COINGECKO_API_KEY", "api", "CoinGecko", "single", "Crypto prices and market data."),
  slotEntry("NEWSDATA_API_KEY", "api", "NewsData", "single", "One of three news sources."),
  slotEntry("NEWSAPI_API_KEY", "api", "NewsAPI", "single", "One of three news sources.", {
    hint: "Free tier is 100 requests a day.",
  }),
  slotEntry("GNEWS_API_KEY", "api", "GNews", "single", "One of three news sources."),
  slotEntry("opensky_client_id", "geo", "OpenSky client ID", "identifier", "Aircraft tracking.", {
    group: "opensky_1",
    hint: "A registration value, not a secret.",
  }),
  slotEntry(
    "opensky_client_secret",
    "geo",
    "OpenSky client secret",
    "single",
    "Aircraft tracking.",
    {
      group: "opensky_1",
    },
  ),
  slotEntry(
    "opensky_client_id_2",
    "geo",
    "OpenSky client ID (second)",
    "identifier",
    "A second OpenSky client, for more quota.",
    { group: "opensky_2", hint: "A registration value, not a secret." },
  ),
  slotEntry(
    "opensky_client_secret_2",
    "geo",
    "OpenSky client secret (second)",
    "single",
    "A second OpenSky client, for more quota.",
    { group: "opensky_2" },
  ),
  slotEntry("adsbexchange_api_key", "geo", "ADS-B Exchange", "single", "Alternate aircraft data."),
  slotEntry("ucdp_token", "geo", "UCDP", "single", "Verified conflict events on the map."),
  slotEntry("reliefweb_appname", "geo", "ReliefWeb appname", "identifier", "Situation reports.", {
    hint: "A registration string, not a secret. Often an email address.",
  }),
  slotEntry("firms_map_key", "geo", "NASA FIRMS", "single", "Wildfire and thermal hotspots."),
  slotEntry("aisstream_key", "geo", "AISStream", "single", "Live ship tracking."),
];

/** Stable, fabricated, and derived from nothing that was ever a credential. */
function fabricatedFingerprint(slot: string, salt: number): string {
  return createHash("sha256").update(`mock|${slot}|${salt}`).digest("hex").slice(0, 16);
}

const OWNER_ID = "4c7715ea-9ae3-4abd-b2f7-2d2c9a037d9b";

function seededEntry(
  slot: string,
  index: number,
  length: number,
  prefix: string,
  state: string,
  minutesAgo: number,
): MockSecretEntry {
  return {
    fingerprint: fabricatedFingerprint(slot, index),
    prefix,
    length,
    position: index,
    set_by: OWNER_ID,
    set_at: iso(60 * 24 * (index + 3)),
    verification: {
      state,
      checked_at: state === "unverified" || state === "unsupported" ? null : iso(minutesAgo),
    },
  };
}

const secretStore = new Map<string, MockSecretEntry[]>([
  // A rotation pool, one member of which the provider has stopped accepting: the case the
  // page exists for, and the one a single-row-per-slot design would hide.
  [
    "OPENROUTER_API_KEY",
    [
      seededEntry("OPENROUTER_API_KEY", 0, 73, "sk-or-v1-", "valid", 42),
      seededEntry("OPENROUTER_API_KEY", 1, 73, "sk-or-v1-", "no-quota", 44),
      seededEntry("OPENROUTER_API_KEY", 2, 64, "sk-or-", "valid", 46),
    ],
  ],
  ["GEMINI_API_KEY", [seededEntry("GEMINI_API_KEY", 0, 39, "AIza", "valid", 180)]],
  ["FMP_API_KEY", [seededEntry("FMP_API_KEY", 0, 20, "", "rejected", 15)]],
  ["POLYGON_API_KEY", [seededEntry("POLYGON_API_KEY", 0, 32, "", "valid", 300)]],
  ["ALPHA_VANTAGE_API_KEY", [seededEntry("ALPHA_VANTAGE_API_KEY", 0, 16, "", "unsupported", 0)]],
  ["opensky_client_id", [seededEntry("opensky_client_id", 0, 27, "", "unsupported", 0)]],
  ["opensky_client_secret", [seededEntry("opensky_client_secret", 0, 32, "", "unverified", 0)]],
  ["reliefweb_appname", [seededEntry("reliefweb_appname", 0, 24, "", "unsupported", 0)]],
]);

const secretHistory = new Map<string, MockSecretEntry[]>();

// ---- discount codes ---------------------------------------------------------------
//
// The coupons contract (fix-wave/coupons/CONTRACT.md), in memory: GET and POST only, a
// version that moves on every edit, terms that lock once a checkout has used the code, and
// redemptions whose account is gone after an erasure. Nothing here applies a discount; the
// quotes are worked out from the mock's own list prices so the subscription page has numbers.

type MockCoupon = Record<string, unknown> & {
  code: string;
  kind: "percent" | "amount";
  percent_off: number | null;
  amount_off: number | null;
  currency: string | null;
  plans: string[];
  intervals: string[];
  duration: "cycles" | "forever";
  cycles: number | null;
  starts_at: string | null;
  expires_at: string | null;
  max_redemptions: number | null;
  redeemed: number;
  held: number;
  active: boolean;
  terms_locked: boolean;
  version: number;
  razorpay_offer_id: string;
};

const COUPON_TERMS = [
  "kind",
  "percent_off",
  "amount_off",
  "currency",
  "duration",
  "cycles",
  "razorpay_offer_id",
];
const COUPON_FIELDS = [
  "description",
  "plans",
  "intervals",
  "starts_at",
  "expires_at",
  "max_redemptions",
  "max_per_account",
  "active",
  ...COUPON_TERMS,
];
const MOCK_LIST_PRICES: Record<string, number> = {
  "pro/monthly/INR": 249900,
  "pro/yearly/INR": 2499000,
  "desk/monthly/INR": 999900,
  "desk/yearly/INR": 9999000,
  "pro/monthly/USD": 3900,
  "pro/yearly/USD": 39000,
  "desk/monthly/USD": 14900,
  "desk/yearly/USD": 149000,
};

function couponStatus(entry: MockCoupon): string {
  const now = Date.now();
  if (!entry.active) return "inactive";
  if (entry.starts_at && Date.parse(entry.starts_at) > now) return "scheduled";
  if (entry.expires_at && Date.parse(entry.expires_at) <= now) return "expired";
  if (entry.max_redemptions !== null && entry.redeemed + entry.held >= entry.max_redemptions) {
    return "used_up";
  }
  return "active";
}

function couponView(entry: MockCoupon) {
  const off =
    entry.kind === "percent"
      ? `${entry.percent_off}% off`
      : `${entry.amount_off} ${entry.currency} (smallest unit) off`;
  const span =
    entry.duration === "cycles"
      ? `the first ${entry.cycles} billing cycles`
      : "every billing cycle";
  return {
    ...entry,
    status: couponStatus(entry),
    operator_check:
      `In the Razorpay Dashboard (Subscriptions > Offers), check that ${entry.razorpay_offer_id} ` +
      `takes ${off} ${span} of the ${entry.plans.join(" and ")} ${entry.intervals.join(" and ")} plans. ` +
      "Razorpay's API does not show an offer's discount, so this service cannot check it.",
  };
}

const couponStore = new Map<string, MockCoupon>([
  [
    "LAUNCH50",
    {
      code: "LAUNCH50",
      description: "Launch offer",
      kind: "percent",
      percent_off: 50,
      amount_off: null,
      currency: null,
      plans: ["pro", "desk"],
      intervals: ["monthly"],
      duration: "cycles",
      cycles: 3,
      starts_at: null,
      expires_at: null,
      max_redemptions: 100,
      max_per_account: 1,
      redeemed: 2,
      held: 1,
      active: true,
      razorpay_offer_id: "offer_MockLaunch50",
      terms_locked: true,
      version: 3,
      created_at: iso(60 * 24 * 6),
      updated_at: iso(60 * 24 * 2),
    },
  ],
  [
    "FLAT500",
    {
      code: "FLAT500",
      description: "",
      kind: "amount",
      percent_off: null,
      amount_off: 50000,
      currency: "INR",
      plans: ["pro"],
      intervals: ["monthly", "yearly"],
      duration: "forever",
      cycles: null,
      starts_at: null,
      expires_at: null,
      max_redemptions: null,
      max_per_account: 1,
      redeemed: 0,
      held: 0,
      active: false,
      razorpay_offer_id: "offer_MockFlat500",
      terms_locked: false,
      version: 2,
      created_at: iso(60 * 24 * 3),
      updated_at: iso(60 * 24),
    },
  ],
]);

const couponRedemptions: Record<string, Array<Record<string, unknown>>> = {
  LAUNCH50: [
    {
      id: "5d0c2b8e-1a2b-4c3d-8e9f-000000000001",
      account_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c55",
      email: "priya@example.test",
      plan: "pro",
      interval: "monthly",
      currency: "INR",
      razorpay_subscription_id: "sub_MockCoupon00001",
      redeemed_at: iso(60 * 24 * 2),
    },
    {
      id: "5d0c2b8e-1a2b-4c3d-8e9f-000000000002",
      account_id: null,
      email: null,
      plan: "desk",
      interval: "monthly",
      currency: "INR",
      razorpay_subscription_id: "sub_MockCoupon00002",
      redeemed_at: iso(60 * 24 * 4),
    },
  ],
};

/**
 * The receipt a credential write answers with — the same envelope the real service uses.
 *
 * Built in one place so the mock cannot drift from the contract the console parses. A mock
 * that answers a shape the service never sends makes every screenshot and preflight run
 * green against a page that would fail on the first real write.
 */
function secretWriteReceipt(slot: MockSecretSlot, action: "set" | "append" | "revoke" | "restore") {
  return {
    slot: secretSlotView(slot),
    action,
    metadata_lagging: false,
    event: { id: randomUUID(), event_type: "admin.secret_changed" },
    replayed: false,
  };
}

function secretSlotView(slot: MockSecretSlot) {
  const entries = secretStore.get(slot.slot) ?? [];
  return {
    slot: slot.slot,
    namespace: slot.namespace,
    label: slot.label,
    kind: slot.kind,
    group: slot.group,
    hint: slot.hint,
    blast_radius: slot.blast_radius,
    is_secret: slot.kind !== "identifier",
    configured: entries.length > 0,
    distribution: "every-device",
    // The switch that would make a slot server-only lives on another service, so the
    // honest answer is the worst case plus "this is not observable from here".
    distribution_certain: false,
    entries: entries.map((entry, index) => ({ ...entry, position: index })),
  };
}

function secretsDocument() {
  const unreadable = process.env.MOCK_SECRET_STORE === "unreadable";
  return {
    generated_at: iso(0),
    store: unreadable
      ? { state: "unreadable", dependency: "app-config-store" }
      : { state: "ready", dependency: null },
    slots: SECRET_CATALOGUE.map((slot) =>
      unreadable
        ? { ...secretSlotView(slot), configured: false, entries: [] }
        : secretSlotView(slot),
    ),
  };
}

function authUser(userId: string) {
  const p = person(userId);
  return {
    id: p.id,
    email: p.email,
    first_name: p.first,
    last_name: p.last,
    is_active: p.active,
    email_confirmed: true,
    // What the console reads to say "Your application is being reviewed" (`_user_dto`).
    access_status: p.access,
    role: p.role,
    profile: null,
  };
}

/** Desktop sign-in requests, keyed by the handoff id itself (the real API stores a hash). */
type MockHandoff = {
  challenge: string;
  status: "pending" | "approved" | "denied" | "redeemed";
  userId: string | null;
  userCode: string;
  deviceName: string;
  intent: "login" | "signup";
  createdAt: string;
  expiresAt: string;
  approvedAt: string | null;
  /** Wrong codes typed so far; the fifth closes the request, as the service does. */
  wrongCodes: number;
};
const handoffs = new Map<string, MockHandoff>();
const HANDOFF_WRONG_CODE_LIMIT = 5;

/** The service's comparison: case, spaces and dashes do not count. */
function sameUserCode(typed: unknown, expected: string): boolean {
  const normal = (value: string) => value.replace(/[\s-]/gu, "").toUpperCase();
  return typeof typed === "string" && normal(typed) === normal(expected);
}

function handoffDto(entry: MockHandoff) {
  return {
    status: entry.status,
    user_code: entry.userCode,
    device_name: entry.deviceName,
    client: "desktop",
    intent: entry.intent,
    created_at: entry.createdAt,
    expires_at: entry.expiresAt,
    approved_at: entry.approvedAt,
  };
}

function bearer(request: IncomingMessage): string | null {
  const header = String(request.headers.authorization ?? "");
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const userId = tokens.get(token);
  return userId ?? null;
}

// ---- release deploy function -----------------------------------------------------
//
// A second service, served from the same process on purpose. The console reaches the
// release function at `QT_UPDATE_DEPLOY_URL`, whose routes live under `/api` rather than
// `/api/v1`, so pointing that variable at this mock's origin exercises the real client
// against the real shapes without a second port to start and wait on.
//
// Its envelope is the deploy function's own — `{ok, error: "text"}` — not the Account
// API's `{error: {code, message}}`. Using `fail()` here would make the console's release
// error handling pass against a shape production never sends.

type MockRelease = Record<string, unknown>;

const releaseCatalogue: MockRelease[] = [
  {
    name: "Quantify Terminal",
    title: "Faster charts",
    version: "1.4.0",
    description: "Chart rendering is roughly twice as fast on large books.",
    features: ["Faster charts", "New geopolitics layers"],
    severity: "recommended",
    channel: "stable",
    download_page_url: "https://www.quantifyterminal.com/download",
    windows_url: "https://releases.example.test/quantify-terminal-1.4.0.exe",
    mac_url: "https://releases.example.test/quantify-terminal-1.4.0.dmg",
    linux_appimage_url: "",
    linux_deb_url: "",
    linux_rpm_url: "",
    checksums: { windows: "a".repeat(64), mac: "b".repeat(64) },
    force_update: false,
    min_supported_version: "",
    disabled: false,
    created_at: "2026-09-10T09:00:00Z",
    signature: "ff".repeat(32),
  },
  {
    name: "Quantify Terminal",
    title: "Pulse severity tuning",
    version: "1.3.0",
    description: "Pulse suppression no longer hides a second move on the same symbol.",
    features: ["Pulse suppression fix"],
    severity: "low",
    channel: "stable",
    download_page_url: "https://www.quantifyterminal.com/download",
    windows_url: "https://releases.example.test/quantify-terminal-1.3.0.exe",
    mac_url: "",
    linux_appimage_url: "",
    linux_deb_url: "",
    linux_rpm_url: "",
    checksums: { windows: "c".repeat(64) },
    force_update: false,
    min_supported_version: "",
    disabled: false,
    created_at: "2026-08-22T09:00:00Z",
    signature: "ee".repeat(32),
  },
];
let releaseCurrentVersion = "1.4.0";

function releaseFail(response: ServerResponse, status: number, error: string) {
  send(response, status, { ok: false, error });
}

/**
 * The service's authentication limits, in the shape the console has to handle.
 *
 * A mock that never refuses is how the console's rate-limit path stays untested: every flow
 * signs in cleanly, nothing ever returns 429, and the branch that tells somebody how long to
 * wait is exercised by unit tests alone. The last time this mock was more permissive than the
 * service it certified a real bug — a broker create posting to a GET-only route — so it
 * mirrors the policy rather than approximating it.
 *
 * Deliberately simplified in one way only: there is no exponential backoff here, because the
 * console's behaviour does not depend on the second lock being longer than the first. The
 * numbers that ARE mirrored are the ones a client can observe: the threshold, the 429, the
 * code, and `retry_after_seconds`.
 */
const LOGIN_ATTEMPT_BUDGET = 5;
const LOGIN_LOCK_SECONDS = 60;
const loginAttempts = new Map<string, { count: number; lockedUntilMs: number }>();

function loginBucket(key: string): { count: number; lockedUntilMs: number } {
  const existing = loginAttempts.get(key);
  if (existing) return existing;
  const fresh = { count: 0, lockedUntilMs: 0 };
  loginAttempts.set(key, fresh);
  return fresh;
}

/** Seconds still to wait, or 0 when this caller may try. */
function loginWaitSeconds(key: string, nowMs: number): number {
  const bucket = loginBucket(key);
  if (bucket.lockedUntilMs > nowMs) return Math.ceil((bucket.lockedUntilMs - nowMs) / 1000);
  // The lock has been served: a fresh chance, not a counter still over the threshold. Without
  // this the first lock silently lasts forever, which is the exact defect the service's own
  // MERGE had to be fixed for.
  if (bucket.lockedUntilMs > 0) {
    bucket.count = 0;
    bucket.lockedUntilMs = 0;
  }
  return 0;
}

function recordLoginFailure(key: string, nowMs: number): void {
  const bucket = loginBucket(key);
  bucket.count += 1;
  if (bucket.count >= LOGIN_ATTEMPT_BUDGET)
    bucket.lockedUntilMs = nowMs + LOGIN_LOCK_SECONDS * 1000;
}

function handleReleaseRoute(
  route: string,
  method: string,
  json: Record<string, unknown>,
  request: IncomingMessage,
  response: ServerResponse,
): boolean {
  if (route !== "deploy_update" && route !== "release_history") return false;

  const userId = bearer(request);
  if (!userId) {
    releaseFail(response, 401, "Invalid or expired session.");
    return true;
  }
  const caller = person(userId);
  if (caller.role !== "owner" && caller.role !== "admin") {
    releaseFail(response, 403, "Administrator access required.");
    return true;
  }

  if (route === "release_history") {
    send(response, 200, {
      ok: true,
      signing_configured: process.env.MOCK_RELEASE_SIGNING !== "unconfigured",
      current_version: releaseCurrentVersion,
      releases: releaseCatalogue.map((entry) => {
        const { signature, ...rest } = entry;
        return { ...rest, signed: Boolean(signature) };
      }),
    });
    return true;
  }

  if (method !== "POST") {
    releaseFail(response, 405, "Method not allowed.");
    return true;
  }
  // Owner-only, mirroring PUBLISH_RELEASE. An Admin can read the catalogue and not change it.
  if (caller.role !== "owner") {
    releaseFail(response, 403, "Publishing a release requires an Owner account.");
    return true;
  }
  if (process.env.MOCK_RELEASE_SIGNING === "unconfigured") {
    releaseFail(response, 503, "Release signing is not configured on this deployment.");
    return true;
  }
  const version = String(json.version ?? "").trim();
  if (!version) {
    releaseFail(response, 400, "version is required.");
    return true;
  }
  const manifest: MockRelease = { ...json, version, signature: "ff".repeat(32) };
  const index = releaseCatalogue.findIndex((entry) => entry.version === version);
  if (index >= 0) releaseCatalogue.splice(index, 1);
  releaseCatalogue.unshift(manifest);
  const serving = json.disabled !== true || releaseCurrentVersion === version;
  if (serving) releaseCurrentVersion = version;
  send(response, 200, { ok: true, version, serving });
  return true;
}

/**
 * Broker connections, per user.
 *
 * Never holds a credential value — only a fabricated digest and the last four characters,
 * which is the same property the real store has. The shape is written out rather than left
 * as a loose record so that a field added here without being added to the console's
 * `.strict()` schema fails the type check before it fails a page render.
 */
type MockBrokerConnection = {
  id: string;
  user_id: string;
  broker: string;
  name: string;
  account_reference: string;
  paper: boolean;
  is_active: boolean;
  credential_fingerprint: string;
  credential_last_four: string;
  last_test_at: string | null;
  last_test_success: boolean;
  trading_enabled: boolean;
  /** Switched off by the kill switch and not yet resumed (0079). Never sent as such. */
  halted_at: string | null;
  last_error: string;
  created_at: string;
  updated_at: string;
};

const brokerConnections: MockBrokerConnection[] = [];

/**
 * The only shape of a connection the mock returns — an allowlist, like `public_view`, which
 * sends `trading_halted` (whether `halted_at` is set) and `halted_at` itself. The halt's
 * reason is added only by the list (`list_connections`), as on the service.
 */
function publicBrokerView(row: MockBrokerConnection) {
  const { user_id: _owner, ...view } = row;
  void _owner;
  return { ...view, trading_halted: Boolean(row.halted_at) };
}

// ---- the live-order gates ----------------------------------------------------------
//
// The account-level kill switch, what each broker would cancel, and the standing
// authorisations an automated order runs under — the state behind `me/brokers/kill-switch`,
// `me/brokers/trading/resume` and `me/brokers/authorisations*`, shaped as `broker_routes`
// shapes it.
//
//   MOCK_BROKER_SWEEP=unreachable   # every broker unreachable when the kill switch sweeps

//   MOCK_RESUME_CONFLICT=1          # answer every resume as if the kill switch was pressed
//                                   # while it was testing the broker

const tradingStates = new Map<
  string,
  { halted: boolean; haltedAt: string | null; haltReason: string; generation: number }
>();

function tradingState(userId: string) {
  let state = tradingStates.get(userId);
  if (!state) {
    state = { halted: false, haltedAt: null, haltReason: "", generation: 0 };
    tradingStates.set(userId, state);
  }
  return state;
}

/** Working orders at a connection's broker. A passed test seeds two, so a sweep has work. */
type MockWorkingOrder = {
  broker_order_id: string;
  client_order_id: string;
  symbol: string;
  status: string;
  cancellable: boolean;
};
const workingOrders = new Map<string, MockWorkingOrder[]>();

function seedWorkingOrders(connectionId: string) {
  if (workingOrders.has(connectionId)) return;
  workingOrders.set(connectionId, [
    {
      broker_order_id: `ord-${randomUUID().slice(0, 8)}`,
      client_order_id: `qt-${randomUUID().slice(0, 12)}`,
      symbol: "AAPL",
      status: "new",
      cancellable: true,
    },
    {
      broker_order_id: `ord-${randomUUID().slice(0, 8)}`,
      client_order_id: `qt-${randomUUID().slice(0, 12)}`,
      symbol: "MSFT",
      status: "pending_cancel",
      cancellable: false,
    },
  ]);
}

type MockAuthorisation = {
  id: string;
  user_id: string;
  connection_id: string;
  account_reference: string;
  broker: string;
  strategy: string;
  max_order_value: number;
  max_orders: number;
  used_orders: number;
  expires_at: string;
  created_at: string;
  revoked_at: string | null;
  revoke_reason: string;
};
const standingAuthorisations: MockAuthorisation[] = [];

/** `_authorisation_view`, with its state worked out the same way and in the same order. */
function authorisationView(row: MockAuthorisation) {
  let state: "active" | "expired" | "used" | "revoked" = "active";
  if (row.revoked_at) state = "revoked";
  else if (Date.parse(row.expires_at) <= Date.now()) state = "expired";
  else if (row.used_orders >= row.max_orders) state = "used";
  return {
    id: row.id,
    connection_id: row.connection_id,
    account: row.account_reference,
    broker: row.broker,
    strategy: row.strategy,
    max_order_value: row.max_order_value,
    max_orders: row.max_orders,
    used_orders: row.used_orders,
    remaining: Math.max(0, row.max_orders - row.used_orders),
    expires_at: row.expires_at,
    created_at: row.created_at,
    revoked_at: row.revoked_at,
    revoke_reason: row.revoke_reason.slice(0, 200),
    state,
  };
}

/** Kill-switch answers by account and Idempotency-Key, so a retried press replays. */
const killSwitchReplays = new Map<string, Record<string, unknown>>();

const SAFE_TOKEN = /^[A-Za-z0-9._:-]{8,128}$/u;
/** `broker_routes.ORDER_ALLOWED_FIELDS`. */
const ORDER_FIELDS: readonly string[] = [
  "connection_id",
  "client_order_id",
  "symbol",
  "side",
  "quantity",
  "order_type",
  "limit_price",
  "stop_price",
  "time_in_force",
  "product",
  "estimated_value",
  "confirmation",
  "standing_authorisation_id",
];
const DEFAULT_MAX_ORDER_VALUE = 25_000;
const DEFAULT_MAX_ORDERS_PER_DAY = 50;
const MALFORMED = "The request body or parameters are malformed.";

function unknownFields(body: Record<string, unknown>, allowed: readonly string[]): string {
  return Object.keys(body)
    .filter((key) => !allowed.includes(key))
    .sort()
    .join(", ");
}

/** `typed_confirmation_phrase`: SIDE QUANTITY SYMBOL, as a person would type it. */
function typedPhrase(side: string, quantity: number, symbol: string): string {
  const amount = quantity.toFixed(6).replace(/0+$/u, "").replace(/\.$/u, "") || "0";
  return `${side.trim().toUpperCase()} ${amount} ${symbol.trim().toUpperCase()}`;
}

function normalisedText(value: unknown): string {
  return String(value ?? "")
    .split(/\s+/u)
    .filter(Boolean)
    .join(" ")
    .toUpperCase();
}

/** `broker_adapters.validate_order`, answered as the confirm step answers its refusals. */
function validatedOrder(body: Record<string, unknown>):
  | { error: string }
  | {
      symbol: string;
      side: string;
      orderType: string;
      quantity: number;
      limitPrice: number;
      stopPrice: number;
      timeInForce: string;
    } {
  const symbol = String(body.symbol ?? "")
    .trim()
    .toUpperCase();
  const side = String(body.side ?? "")
    .trim()
    .toLowerCase();
  const orderType = String(body.order_type ?? "market")
    .trim()
    .toLowerCase()
    .replace(/ /gu, "_");
  const quantity = Number(body.quantity ?? 0);
  const limitPrice = Number(body.limit_price ?? 0);
  const stopPrice = Number(body.stop_price ?? 0);
  const timeInForce = String(body.time_in_force ?? "day")
    .trim()
    .toLowerCase();
  if (!symbol || symbol.length > 40) return { error: "An order needs a symbol." };
  if (side !== "buy" && side !== "sell") return { error: "An order side must be buy or sell." };
  if (!["market", "limit", "stop", "stop_limit"].includes(orderType)) {
    return { error: "Order type must be market, limit, stop or stop_limit." };
  }
  if (!(quantity > 0)) return { error: "An order quantity must be greater than zero." };
  if ((orderType === "limit" || orderType === "stop_limit") && !(limitPrice > 0)) {
    return { error: "A limit order needs a limit price." };
  }
  if ((orderType === "stop" || orderType === "stop_limit") && !(stopPrice > 0)) {
    return { error: "A stop order needs a stop price." };
  }
  if (!["day", "gtc", "ioc", "fok", "opg", "cls"].includes(timeInForce)) {
    return { error: "Unsupported time in force." };
  }
  return { symbol, side, orderType, quantity, limitPrice, stopPrice, timeInForce };
}

/**
 * `_order_value` for a live order: the broker's price plus a slippage buffer, or the stated
 * limit. The mock's broker quotes every symbol at 100 unless MOCK_BROKER_PRICE=none, which
 * exercises the refusals for an order that cannot be valued.
 */
function liveOrderValue(
  checked: { orderType: string; quantity: number; limitPrice: number; stopPrice: number },
  declared: number | null,
  standing: boolean,
): { value: number } | { refusal: string } {
  const known = process.env.MOCK_BROKER_PRICE === "none" ? null : 100;
  let stated: number | null = null;
  if (
    (checked.orderType === "limit" || checked.orderType === "stop_limit") &&
    checked.limitPrice > 0
  ) {
    stated = checked.limitPrice;
  }
  if (
    (checked.orderType === "stop" || checked.orderType === "stop_limit") &&
    checked.stopPrice > 0
  ) {
    stated = Math.max(stated ?? 0, checked.stopPrice);
  }
  if (standing && known === null) {
    return {
      refusal:
        "an automated order needs the broker's current price to be valued, and none could be obtained (the market may be shut or the last trade stale); nothing was sent",
    };
  }
  if (known !== null) {
    let value = checked.quantity * Math.max(stated ?? 0, known * 1.05);
    if (declared !== null && stated === null) value = Math.max(value, declared);
    return { value };
  }
  if (stated !== null && (checked.orderType === "limit" || checked.orderType === "stop_limit")) {
    return { value: checked.quantity * stated };
  }
  return {
    refusal:
      "the broker's price could not be obtained, so a market or stop order cannot be valued; send a limit order",
  };
}

/**
 * A portfolio, written out for the same reason: a field added here and not to the console's
 * `.strict()` schema fails the type check rather than a page render.
 */
type MockPortfolio = {
  id: string;
  user_id: string;
  name: string;
  base_currency: string;
  benchmark_symbol: string;
  starting_cash: number;
  cash_balance: number;
  is_paper: boolean;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

const portfolios: MockPortfolio[] = [
  {
    id: "3f1b6c20-8d4a-4e59-91b7-0c2a5e8d4f10",
    user_id: OWNER_ID,
    name: "Main",
    base_currency: "USD",
    benchmark_symbol: "SPY",
    starting_cash: 250000,
    cash_balance: 182430.5,
    is_paper: false,
    is_default: true,
    created_at: iso(60 * 24 * 240),
    updated_at: iso(60 * 24 * 3),
  },
  {
    id: "9c7e2a11-5b3d-4f88-a0c6-1d4f7b2e9a35",
    user_id: OWNER_ID,
    name: "Momentum sandbox",
    base_currency: "USD",
    benchmark_symbol: "QQQ",
    starting_cash: 100000,
    cash_balance: 100000,
    is_paper: true,
    is_default: false,
    created_at: iso(60 * 24 * 30),
    updated_at: iso(60 * 24 * 30),
  },
];

/**
 * What each book holds, which is what makes a close refusable. Keyed separately because the
 * service counts these with their own query rather than storing a total on the portfolio.
 */
const portfolioContents: Record<string, { holdings: number; transactions: number }> = {
  "3f1b6c20-8d4a-4e59-91b7-0c2a5e8d4f10": { holdings: 7, transactions: 214 },
};

function publicPortfolioView(row: MockPortfolio) {
  const { user_id: _owner, ...view } = row;
  void _owner;
  return view;
}

// ---- overnight ---------------------------------------------------------------------
//
// The morning briefs the desktop files (schema 1, the desktop's own rendering). The owner
// has three mornings — a busy one, one where documents landed and every belief held, and a
// quiet one — so every state of the page can be seen; everyone else has none.

function overnightDay(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

function overnightAt(date: string, time: string): string {
  return `${date}T${time}Z`;
}

function overnightBrief(daysAgo: number, shape: "busy" | "held" | "quiet") {
  const date = overnightDay(daysAgo);
  const previous = overnightDay(daysAgo + 1);
  const documents = [
    {
      issuer: "Orbital Freight",
      form: "8-K",
      title: "Results of operations and financial condition",
      filed: overnightAt(previous, "20:01:00"),
      url: "https://www.sec.gov/Archives/orbital-freight-8k.htm",
      why: "1 belief read a figure it changed and holds: Revenue grows at least 12% a year (FY2026Q3: 14.10%)",
      held: ["Revenue grows at least 12% a year (FY2026Q3: 14.10%)"],
    },
    {
      issuer: "Meridian Health",
      form: "10-Q",
      title: "Quarterly report",
      filed: "",
      url: "",
      why: "no assumption reads a figure this document changed",
      held: [],
    },
  ];
  const items =
    shape !== "busy"
      ? []
      : [
          {
            rank: 1,
            stage: "active",
            verdict: "BREACHED",
            why: "0.512 is below 0.55",
            ticker: "NRTH",
            name: "Northvale Systems",
            weight: "4.2%",
            reach: "8.7%",
            belief: {
              text: "Enterprise mix stays at or above 55% of revenue through FY27",
              rule: "QT.MODEL.MIX >= 0.55",
              recorded: "2026-03-14T00:00:00Z",
              horizon: "2027-12-31T00:00:00Z",
              version: 2,
            },
            lines: {
              belief:
                "Enterprise mix stays at or above 55% of revenue through FY27  (recorded 2026-03-14 · v2)",
              landed: `0.512, FY2026Q3, ${previous} 21:05, sec_edgar`,
              hits: "Row 34 Enterprise mix 0.55 → 0.512  →  through 412 cells  →  Row 141 Fair value per share 100.00 → 94.00",
              cost: "Fair value per share: -1.8% if it recovers · -6.0% if it holds",
              unbreak:
                "Enterprise mix +1.2% per quarter for 3 quarters to reach 0.55 by 2027-06-30  ·  trailing average -0.4% over 6 quarters",
              precedent: [
                "8 matches in 2016-09-19 to 2026-09-19",
                "the variable kept going in 6 of 8; it moved again within two periods in 4 of 8",
                "  t+1: min -7.0% · p25 -5.3% · median -3.5% · p75 -1.7% · max -0.0%",
                "  t+20: min -19.0% · p25 -12.0% · median -5.0% · p75 +2.0% · max +9.0%",
              ],
            },
            landed: {
              value: "0.512",
              period: "FY2026Q3",
              judged: "",
              judged_period: "",
              published: overnightAt(previous, "21:05:00"),
              effective: "",
              kind: "filing",
              source: "sec_edgar",
              url: "https://www.sec.gov/Archives/northvale-10q.htm",
            },
            chain: {
              cells: 414,
              rows: [
                {
                  row: "34",
                  label: "Enterprise mix",
                  period: "FY2026Q3",
                  before: "0.55",
                  after: "0.512",
                  change: "-6.9%",
                  landed: true,
                },
                {
                  row: "88",
                  label: "Enterprise gross margin",
                  period: "FY2027",
                  before: "0.71",
                  after: "0.69",
                  change: "-2.8%",
                  landed: false,
                },
                {
                  row: "141",
                  label: "Fair value per share",
                  period: "FY2026Q3",
                  before: "100.00",
                  after: "94.00",
                  change: "-6.0%",
                  landed: false,
                },
              ],
            },
            scenarios: [
              {
                name: "recovers",
                target: "0.55",
                output: "Fair value per share",
                change: "-1.8%",
                note: "",
              },
              {
                name: "holds",
                target: "0.512",
                output: "Fair value per share",
                change: "-6.0%",
                note: "",
              },
            ],
            unbreak: {
              needed: "+1.2%",
              trailing: "-0.4%",
              cadence: "quarter",
              periods: 3,
              observed: 6,
              note: "",
            },
            precedent: {
              n: 8,
              thin: false,
              window: "2016-09-19 to 2026-09-19",
              spreads: [
                {
                  horizon: "t+1",
                  n: 8,
                  min: "-7.0%",
                  p25: "-5.3%",
                  median: "-3.5%",
                  p75: "-1.7%",
                  max: "-0.0%",
                  clusters: "",
                },
                {
                  horizon: "t+20",
                  n: 8,
                  min: "-19.0%",
                  p25: "-12.0%",
                  median: "-5.0%",
                  p75: "+2.0%",
                  max: "+9.0%",
                  clusters: "3 between -19.0% and -11.0%, 5 between -3.0% and +9.0%",
                },
              ],
              cases: [],
            },
            notes: ["The quarter is judged against an annual belief; the year closes in December."],
            actions: ["hold", "trim", "exit", "revise_belief"],
          },
          {
            rank: 2,
            stage: "research",
            verdict: "APPROACHING",
            why: "9.1 days, closing on 8 within two quarters",
            ticker: "HLX",
            name: "Halcyon Logistics",
            weight: "3.1%",
            reach: "",
            belief: {
              text: "Days sales outstanding stays under 8 days",
              rule: "QT.MODEL.DSO < 8",
              recorded: "2026-05-02T00:00:00Z",
              horizon: "",
              version: 0,
            },
            lines: {
              belief: "Days sales outstanding stays under 8 days  (recorded 2026-05-02)",
              landed: `9, FY2026Q3, ${previous} 22:30, company_ir`,
              hits: "—  no model is committed for this name",
              cost: "—  no model is committed for this name",
              unbreak: "—",
              precedent: ["—  no corpus was searched"],
            },
            landed: {
              value: "9",
              period: "FY2026Q3",
              judged: "",
              judged_period: "",
              published: overnightAt(previous, "22:30:00"),
              effective: "",
              kind: "",
              source: "company_ir",
              url: "",
            },
            chain: { cells: 0, rows: [] },
            scenarios: [],
            unbreak: null,
            precedent: null,
            notes: [],
            actions: ["hold", "trim", "exit", "revise_belief"],
          },
        ];
  const shown = shape === "quiet" ? [] : documents;
  const held = shown.reduce((total, row) => total + row.held.length, 0);
  const seen = shown.length + items.length;
  const count =
    seen === 0
      ? "0 documents touched this book. Nothing moved an assumption."
      : items.length > 0
        ? `${seen} documents touched this book overnight. ${items.length} moved an assumption. ${held} belief read what it changed and holds.`
        : `${seen} documents touched this book. ${held} belief read what it changed and holds; nothing moved.`;
  return {
    schema_version: 1,
    date,
    generated_at: overnightAt(date, "06:14:00"),
    since: overnightAt(overnightDay(daysAgo + 3), "06:14:00"),
    count_line: count,
    documents_seen: seen,
    documents_moving: items.length,
    beliefs_held: held,
    items,
    documents: shown,
    blind_spots: {
      teaser: "4 facts arrived on 1 variable you hold no belief about.",
      counts: {
        unbelieved_variables: 1,
        unthresholded_assumptions: 0,
        stale_beliefs: 1,
        no_thesis: 0,
      },
      total: 2,
      rows_total: 2,
      rows: [
        {
          section: "unbelieved_variables",
          label: "Northvale Systems",
          weight: "4.2%",
          variable: "Capital expenditure",
          text: "Capital expenditure: 4 facts arrived and no belief reads it",
          arrivals: 4,
          last_seen: overnightAt(previous, "21:05:00"),
        },
        {
          section: "stale_beliefs",
          label: "Halcyon Logistics",
          weight: "3.1%",
          variable: "",
          text: "Recorded 400 days ago and not revised since",
          arrivals: 0,
          last_seen: "",
        },
      ],
    },
    attributions: ["Filings: SEC EDGAR"],
    notes: ["Precedent is read over the last 10 years."],
  };
}

type MockOvernight = {
  user_id: string;
  received_at: string;
  brief: ReturnType<typeof overnightBrief>;
};

const overnightBriefs: MockOvernight[] = [
  { user_id: OWNER_ID, received_at: iso(60 * 3), brief: overnightBrief(0, "busy") },
  { user_id: OWNER_ID, received_at: iso(60 * 27), brief: overnightBrief(1, "held") },
  { user_id: OWNER_ID, received_at: iso(60 * 51), brief: overnightBrief(2, "quiet") },
];

function overnightSummary(row: MockOvernight) {
  return {
    date: row.brief.date,
    generated_at: row.brief.generated_at,
    received_at: row.received_at,
    count_line: row.brief.count_line,
    documents_seen: row.brief.documents_seen,
    documents_moving: row.brief.documents_moving,
    beliefs_held: row.brief.beliefs_held,
    blind_spots_total: row.brief.blind_spots ? row.brief.blind_spots.total : null,
  };
}

// ---- account lifecycle ------------------------------------------------------------
//
// Deletion requests per account, with the revision the service checks every write against.
// The erasure statement is `erasure.ERASURE_STATEMENT`, word for word: the confirmation shows
// it as it stands, so a paraphrase here would certify copy production never sends.

//   MOCK_DELETION_HOLD=1   # a pending deletion shows as the worker holds it while brokers
//                          # confirm their cancels: blocked, waiting, still cancellable

type MockDeletionRequest = {
  id: string;
  status: "pending" | "blocked" | "cancelled";
  requested_at: string;
  scheduled_delete_at: string;
  cancelled_at: string;
  completed_at: string;
  cooling_off_seconds: number;
  can_cancel: boolean;
  legal_hold: boolean;
  hold_reason: string;
  cleanup: Record<string, string>;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  last_error: string;
  /** `lifecycle.deletion_hold`: set only while the erasure waits for a broker. */
  hold: { code: string; next_check_at: string; held_until: string } | null;
  offline_desktop_cache_note: "not-remotely-deletable";
};

const DELETION_COOLING_OFF_SECONDS = 14 * 24 * 60 * 60;

const ERASURE_STATEMENT = {
  erased:
    "When the cooling-off period ends, every record this service holds about you is erased " +
    "and cannot be recovered: your account and profile, preferences and synced settings, " +
    "sessions and sign-in history (with the IP addresses and devices recorded), broker " +
    "connections, orders and authorisations (trading is switched off and every working " +
    "order is asked to cancel first), portfolios, watchlists, alerts, chats, morning briefs, " +
    "plan, subscriptions and usage, notices addressed to you and your support conversations.",
  kept: [
    "A record that an erasure happened: a one-way hash of the account id, when, and how many " +
      "records went. It holds no account id, email address or name.",
    "Support conversations sent from your email address before you verified it, because " +
      "nothing shows they were yours.",
    "A record of each payment and refund — amount, currency, date, plan and the payment " +
      "processor's references — without your account, name or email address on it, for eight " +
      "financial years, because Indian company and tax law (Companies Act 2013 s.128, CGST Act " +
      "2017 s.36, Income-tax Act 1961 s.44AA) require the company to keep its books of account " +
      "that long. Any subscription still running is cancelled first.",
    "A record of what each AI request cost (the model, the tokens and the price), without " +
      "your account on it. No question or answer is in it.",
    "A record that a discount code was used (the code, the plan and when), without your " +
      "account on it, so the code's limit stays as it was.",
    "Records in Quantify Terminal's staff systems (sales, support desk, billing). The erasure " +
      "asks our privacy desk to erase them; invoices and other records the law requires us to " +
      "keep are kept for as long as it requires.",
    "Copies held in the database's backups and in earlier versions of stored files, until " +
      "they are removed on a rolling basis, within 30 days.",
  ],
} as const;

const lifecycles = new Map<string, { revision: string; requests: MockDeletionRequest[] }>();

/** `lifecycle.active_deletion_request`: the one request still on its way to an erasure. */
function activeDeletion(requests: MockDeletionRequest[]): MockDeletionRequest | null {
  return requests.find((item) => item.status === "pending" || item.status === "blocked") ?? null;
}

/**
 * The deletion worker's broker hold (`BROKER_HOLD_MESSAGE`): the kill switch ran, a broker has
 * not confirmed every cancel, so the erasure waits and is retried in fifteen minutes. A hold
 * leaves the request cancellable until its scheduled date.
 */
function applyBrokerHold(requests: MockDeletionRequest[]) {
  if (process.env.MOCK_DELETION_HOLD !== "1") return;
  for (const item of requests) {
    if (item.status !== "pending") continue;
    item.status = "blocked";
    item.cleanup.brokers = "held";
    item.last_error = "waiting for the broker to confirm cancellation";
    item.next_attempt_at = new Date(Date.now() + 15 * 60_000)
      .toISOString()
      .replace(/\.\d{3}Z$/u, "Z");
    // `BROKER_HOLD_MAX_HOURS` after the scheduled date, the erasure goes ahead regardless.
    item.hold = {
      code: "broker_cancellation",
      next_check_at: item.next_attempt_at,
      held_until: new Date(Date.parse(item.scheduled_delete_at) + 72 * 3_600_000)
        .toISOString()
        .replace(/\.\d{3}Z$/u, "Z"),
    };
  }
}

function lifecycleOf(userId: string) {
  let entry = lifecycles.get(userId);
  if (!entry) {
    entry = { revision: "rev-lifecycle-2", requests: [] };
    lifecycles.set(userId, entry);
  }
  return entry;
}

function newDeletionRequest(): MockDeletionRequest {
  return {
    id: randomUUID(),
    status: "pending",
    requested_at: iso(0),
    scheduled_delete_at: new Date(Date.now() + DELETION_COOLING_OFF_SECONDS * 1000)
      .toISOString()
      .replace(/\.\d{3}Z$/u, "Z"),
    cancelled_at: "",
    completed_at: "",
    cooling_off_seconds: DELETION_COOLING_OFF_SECONDS,
    can_cancel: true,
    legal_hold: false,
    hold_reason: "",
    // `lifecycle.ACCOUNT_CLEANUP_STEPS`, every one of them, in the service's sorted order.
    cleanup: {
      audit_tombstone: "pending",
      auth: "pending",
      azure: "pending",
      brokers: "pending",
      documents: "pending",
      sessions: "pending",
      storage: "pending",
    },
    attempts: 0,
    max_attempts: 3,
    next_attempt_at: "",
    last_error: "",
    hold: null,
    offline_desktop_cache_note: "not-remotely-deletable",
  };
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`);
  const route = url.pathname.replace(/^\/api\/v1\/?/u, "").replace(/\/+$/u, "");
  const method = request.method ?? "GET";
  const body = method === "POST" || method === "PUT" ? await readBody(request) : "";
  const json = body ? (JSON.parse(body) as Record<string, unknown>) : {};

  // The mock's own window onto the email it would have sent: the confirmation links, newest
  // last. Not a service route; the journey test and a browser walk read the link here.
  if (url.pathname === "/__mock/outbox") {
    const to = url.searchParams.get("email")?.toLowerCase() ?? "";
    send(response, 200, { ok: true, messages: outbox.filter((item) => !to || item.email === to) });
    return;
  }

  if (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/v1/")) {
    const releaseRoute = url.pathname.replace(/^\/api\/?/u, "").replace(/\/+$/u, "");
    if (handleReleaseRoute(releaseRoute, method, json, request, response)) return;
  }

  if (DEGRADED.has(route)) {
    fail(response, 503, "upstream_unavailable", "A dependency is unavailable. Please retry.");
    return;
  }

  // ---- auth ---------------------------------------------------------------------
  if (route === "health") return ok(response, { status: "ok", environment: "mock" });
  // The price list is anonymous, as on the service: the website's build reads it.
  if (route === "public/pricing") {
    const pricing = publicPricing();
    return ok(response, {
      ...pricing,
      trial: { ...pricing.trial, on_signup: TRIAL_ON },
      plans: pricing.plans.map((plan) => ({
        ...plan,
        trial_days: TRIAL_ON && plan.slug === "terminal-pro" ? pricing.trial.days : null,
      })),
    });
  }
  if (route === "auth/login") {
    const email = String(json.email ?? "");
    const bucketKey = email.trim().toLowerCase();
    const nowMs = Date.now();
    const wait = loginWaitSeconds(bucketKey, nowMs);
    // Checked before the credential is looked at, as the service does — password hashing is
    // expensive and a locked-out caller must not be able to spend it.
    if (wait > 0) {
      return fail(response, 429, "rate_limited", "Too many attempts. Wait before trying again.", {
        retry_after_seconds: wait,
      });
    }
    const p = PEOPLE.find((candidate) => candidate.email === email.toLowerCase());
    if (!p) {
      recordLoginFailure(bucketKey, nowMs);
      return fail(
        response,
        401,
        "invalid_credentials",
        "Unable to sign in with those credentials.",
      );
    }
    if (unconfirmed.has(p.id)) {
      return fail(response, 403, "email_not_confirmed", "Confirm your email address first.");
    }
    // Proved: somebody who mistyped four times and then got it right is not one slip from a
    // lockout for the rest of the window.
    loginAttempts.delete(bucketKey);
    const token = `mock-${p.role}-${randomUUID()}`;
    tokens.set(token, p.id);
    return ok(response, {
      user: authUser(p.id),
      session: { access_token: token, refresh_token: `refresh-${token}`, expires_in: 3600 },
    });
  }
  if (route === "auth/refresh") {
    const refresh = String(json.refresh_token ?? "");
    const token = refresh.replace(/^refresh-/u, "");
    const userId = tokens.get(token);
    if (!userId)
      return fail(response, 401, "session_invalid", "That session is invalid or expired.");
    return ok(response, {
      session: { access_token: token, refresh_token: refresh, expires_in: 3600 },
    });
  }
  if (route === "auth/logout") return ok(response, {});
  if (route === "auth/signup") {
    const email = String(json.email ?? "")
      .trim()
      .toLowerCase();
    const password = String(json.password ?? "");
    if (!email || password.length < 8)
      return fail(response, 400, "malformed_request", "email and password are required");
    const existing = PEOPLE.find((candidate) => candidate.email === email);
    if (existing) {
      return fail(
        response,
        409,
        "account_exists",
        "An account with this email address already exists. Sign in or reset your password.",
        {
          confirmed: existing.email !== "leo@example.test",
          confirmation_resent: existing.email === "leo@example.test",
        },
      );
    }
    // `_require_consent`: a signup names the published terms and privacy versions the person
    // accepted, or it is refused before any account exists.
    const consent =
      json.consent && typeof json.consent === "object"
        ? (json.consent as Record<string, unknown>)
        : null;
    if (!consent) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          consent: "terms_version and privacy_version are required",
        },
      );
    }
    const problems: Record<string, string> = {};
    for (const field of ["terms_version", "privacy_version"]) {
      const value = consent[field];
      if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(value.trim())) {
        problems[field] = "required: the published version the person accepted";
      } else if (!PUBLISHED_DOCUMENT_VERSIONS.includes(value.trim())) {
        problems[field] = "not a published version; reload the page and accept the current one";
      }
    }
    if (Object.keys(problems).length > 0) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          consent: problems,
        },
      );
    }
    // `signup_intent.parse`: checked before anything is created or sent.
    const intent = parseSignupIntent(json.plan_intent);
    if (!intent.ok) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        intent.problems,
      );
    }
    // A new account is an application: pending until somebody decides, and its token says so.
    const token = `mock-user-${randomUUID()}`;
    const newId = randomUUID();
    PEOPLE.push({
      id: newId,
      email,
      first: String(json.first_name ?? ""),
      last: String(json.last_name ?? ""),
      role: "user" as Persona,
      tier: "free",
      active: true,
      access: "pending" as MockAccess,
    });
    roles[newId] = "user";
    unconfirmed.add(newId);
    // The confirmation email's link, as `auth_routes` builds it: the token, then the plan the
    // sign-up chose (`signup_intent.link_query`). Read back from GET /__mock/outbox.
    const confirmToken = randomBytes(24).toString("base64url");
    confirmations.set(confirmToken, newId);
    outbox.push({
      email,
      link: `${SITE_URL}/auth/confirm?token=${confirmToken}${intent.query ? `&${intent.query}` : ""}`,
      sent_at: iso(0),
    });
    return ok(response, {
      user: {
        id: newId,
        email,
        first_name: String(json.first_name ?? ""),
        last_name: String(json.last_name ?? ""),
        is_active: true,
        email_confirmed: false,
        access_status: "pending",
        role: "user",
        profile: null,
      },
      session: { access_token: token, refresh_token: `refresh-${token}`, expires_in: 3600 },
    });
  }
  if (route === "auth/confirm-email" && method === "POST") {
    const userIdToConfirm = confirmations.get(String(json.token ?? ""));
    if (!userIdToConfirm) {
      return fail(response, 400, "invalid_token", "That confirmation link is invalid or expired.");
    }
    confirmations.delete(String(json.token ?? ""));
    unconfirmed.delete(userIdToConfirm);
    // `signup_approval = automatic` (backend release 2): the system approves the account when its
    // address is confirmed, and the trial starts then. `manual` leaves it for staff.
    if (SIGNUP_APPROVAL === "automatic") {
      const confirmedPerson = person(userIdToConfirm);
      if (confirmedPerson.access === "pending") {
        confirmedPerson.access = "approved";
        const trialEndsAt = TRIAL_ON ? inDays(7) : null;
        if (trialEndsAt) trialEnds.set(userIdToConfirm, trialEndsAt);
        // Backend release 2, section 4.2: the answer says the account was admitted, and the
        // trial's end only when `trial_on_signup` is on.
        return ok(response, {
          access_status: "approved",
          approved_automatically: true,
          trial_ends_at: trialEndsAt,
        });
      }
    }
    return ok(response, {});
  }
  if (route === "auth/handoff/begin") {
    // The desktop app starts a browser sign-in: a challenge in, an id and a code out.
    const challenge = String(json.challenge ?? "");
    const intent = json.intent === "signup" ? "signup" : "login";
    if (!/^[A-Za-z0-9_-]{43}$/u.test(challenge) || json.client !== "desktop")
      return fail(response, 400, "malformed_request", "Expected a desktop client challenge.");
    const id = randomBytes(32).toString("base64url");
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = Array.from(
      { length: 8 },
      () => alphabet[Math.floor(Math.random() * alphabet.length)],
    ).join("");
    handoffs.set(id, {
      challenge,
      status: "pending",
      userId: null,
      userCode: `${code.slice(0, 4)}-${code.slice(4)}`,
      deviceName: String(json.device_name ?? "").slice(0, 120),
      intent,
      createdAt: iso(0),
      expiresAt: iso(intent === "signup" ? -30 : -10),
      approvedAt: null,
      wrongCodes: 0,
    });
    const entry = handoffs.get(id)!;
    return ok(response, {
      handoff_id: id,
      user_code: entry.userCode,
      expires_at: entry.expiresAt,
      poll_interval_seconds: 2,
    });
  }
  if (route === "auth/handoff/poll") {
    // The app polls with its verifier; the first poll after approval mints its session.
    const id = String(json.handoff_id ?? "");
    const verifier = String(json.verifier ?? "");
    const entry = handoffs.get(id);
    if (
      !entry ||
      entry.status === "redeemed" ||
      entry.challenge !== createHash("sha256").update(verifier).digest("base64url")
    )
      return fail(response, 401, "unauthenticated", "handoff invalid");
    if (entry.status !== "approved" || !entry.userId)
      return ok(response, { status: entry.status, expires_at: entry.expiresAt });
    entry.status = "redeemed";
    const p = person(entry.userId);
    const token = `mock-${p.role}-${randomUUID()}`;
    tokens.set(token, p.id);
    return ok(response, {
      status: "approved",
      user: authUser(p.id),
      session: { access_token: token, refresh_token: `refresh-${token}`, expires_in: 3600 },
    });
  }

  const userId = bearer(request);
  if (!userId) return fail(response, 401, "unauthenticated", "A bearer token is required.");
  const persona = roles[userId] ?? "user";
  const me = person(userId);
  const sessionToken = String(request.headers.authorization ?? "")
    .slice(7)
    .trim();

  // `access.enforce`: everything in the authenticated table but the open routes is refused to
  // an account that has not been admitted.
  if (
    !UNGATED_AUTH_ROUTES.has(route) &&
    !MOCK_OPEN_ROUTES.some((template) => templateMatches(template, route)) &&
    refuseUnadmitted(response, me.access)
  ) {
    return;
  }

  const handoffMatch = route.match(
    /^auth\/handoff\/([A-Za-z0-9_-]{32,128})(?:\/(approve|deny))?$/u,
  );
  if (handoffMatch) {
    const entry = handoffs.get(handoffMatch[1]!);
    if (!entry) return fail(response, 404, "not_found", "No such request.");
    const decision = handoffMatch[2];
    if (!decision) {
      if (method !== "GET") return fail(response, 405, "method_not_allowed", "GET only.");
      return ok(response, handoffDto(entry));
    }
    if (method !== "POST") return fail(response, 405, "method_not_allowed", "POST only.");
    if (entry.status !== "pending")
      return fail(response, 409, "revision_conflict", "That request is no longer pending.", {
        handoff: entry.status,
      });
    // `access.require_admitted`: an account not yet admitted cannot approve a desktop sign-in.
    if (decision === "approve" && refuseUnadmitted(response, me.access)) return;
    // The visitor types the code their desktop app shows; a wrong one is refused and the
    // fifth closes the request.
    if (
      decision === "approve" &&
      (typeof json.user_code !== "string" || !json.user_code.replace(/[\s-]/gu, ""))
    ) {
      return fail(response, 400, "malformed_request", "A code is required.", {
        user_code: "required",
      });
    }
    if (decision === "approve" && !sameUserCode(json.user_code, entry.userCode)) {
      entry.wrongCodes += 1;
      if (entry.wrongCodes >= HANDOFF_WRONG_CODE_LIMIT) {
        entry.status = "denied";
        return fail(response, 403, "handoff_closed", "Too many wrong codes.");
      }
      return fail(response, 403, "code_mismatch", "That code does not match.");
    }
    if (decision === "approve") {
      entry.status = "approved";
      entry.userId = userId;
      entry.approvedAt = iso(0);
    } else {
      entry.status = "denied";
    }
    return ok(response, handoffDto(entry));
  }
  if (route === "auth/user") return ok(response, { user: authUser(userId) });
  if (route === "auth/user/profile") return ok(response, { profile: profile(userId) });
  if (route === "auth/user/profile/update") {
    const expected = Number(json.expected_profile_version ?? 0);
    if (expected !== 4)
      return fail(response, 409, "revision_conflict", "This page is out of date.");
    return ok(response, { profile: { user_id: userId, profile_version: 5, updated_at: iso(0) } });
  }
  if (route === "auth/password/update") return ok(response, {});
  if (route === "auth/step-up" && method === "POST") {
    const unknown = Object.keys(json)
      .filter((key) => !["password", "purpose", "connection_id"].includes(key))
      .sort();
    if (unknown.length > 0) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          unknown_fields: unknown.join(", "),
        },
      );
    }
    const purpose = String(json.purpose ?? "")
      .trim()
      .toLowerCase();
    if (!STEP_UP_PURPOSES[purpose]) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          purpose: Object.keys(STEP_UP_PURPOSES).sort(),
        },
      );
    }
    const password = json.password;
    if (typeof password !== "string" || !password) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          password: "required",
        },
      );
    }
    // A confirm grant is for one connection, named here and checked to be this account's.
    const connectionId = String(json.connection_id ?? "")
      .trim()
      .toLowerCase();
    if (purpose === "confirm") {
      if (!connectionId) {
        return fail(
          response,
          400,
          "malformed_request",
          "The request body or parameters are malformed.",
          {
            connection_id: "required: a confirm grant is for one connection",
          },
        );
      }
      if (!brokerConnections.some((row) => row.id === connectionId && row.user_id === userId)) {
        return fail(response, 404, "not_found", "No such route.", { connection: "unknown" });
      }
    } else if (connectionId) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          connection_id: "only a confirm grant is for one connection",
        },
      );
    }
    // The sign-in bucket, keyed by the address: step-up is not a way around the sign-in limit.
    const bucketKey = me.email.toLowerCase();
    const nowMs = Date.now();
    const wait = loginWaitSeconds(bucketKey, nowMs);
    if (wait > 0) {
      return fail(response, 429, "rate_limited", "Too many attempts. Wait before trying again.", {
        retry_after_seconds: wait,
      });
    }
    if (password === MOCK_WRONG_PASSWORD) {
      recordLoginFailure(bucketKey, nowMs);
      return fail(response, 401, "unauthenticated", "A bearer token is required.", {
        reason: "invalid credentials",
      });
    }
    loginAttempts.delete(bucketKey);
    const rule = STEP_UP_PURPOSES[purpose]!;
    const grant = randomBytes(32).toString("base64url");
    const expiresAtMs = nowMs + rule.seconds * 1000;
    stepUpGrants.set(grant, {
      userId,
      session: sessionToken,
      purpose,
      connectionId,
      expiresAtMs,
      maxUses: rule.maxUses,
      uses: 0,
    });
    return ok(response, {
      step_up: {
        grant,
        purpose,
        expires_at: new Date(expiresAtMs).toISOString().replace(/\.\d{3}Z$/u, "Z"),
        single_use: rule.maxUses === 1,
        max_uses: rule.maxUses,
        connection_id: connectionId || null,
      },
    });
  }

  // ---- release 2: passkeys, billing the purchase journey needs, data rights, data sources ----
  if (route === "me/passkeys" && method === "GET") {
    // A service with passkeys switched off: nothing enrolled, nothing owed, so every page and
    // write behaves as it does where the Owner has not turned passkeys on.
    return ok(response, {
      passkeys: [],
      assurance: {
        mode: "off",
        staff: persona !== "user",
        enrolled: false,
        passkeys: 0,
        required: false,
        verified: false,
        fresh: false,
        verified_at: null,
        verified_until: null,
        fresh_until: null,
        session_bound: false,
      },
      limits: { max_passkeys: 10, session_minutes: 720, fresh_minutes: 15 },
    });
  }
  if (route === "me/billing/invoices" && method === "GET") {
    return ok(response, { available: true, invoices: [] });
  }
  if (
    (route === "me/billing/checkout" && method === "POST") ||
    (route === "me/billing/addons/checkout" && method === "POST")
  ) {
    if (!PAYMENTS_ON) {
      return fail(response, 409, "billing_disabled", "Purchases are not open yet.");
    }
    const addonKey = route === "me/billing/addons/checkout" ? String(json.addon ?? "") : null;
    const interval = String(json.interval ?? "");
    const currency = String(json.currency ?? "");
    if (!["monthly", "yearly"].includes(interval) || !["INR", "USD"].includes(currency)) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          interval: "monthly or yearly",
          currency: "INR or USD",
        },
      );
    }
    const pricing = publicPricing();
    const plan = addonKey ? billingFor(me.id).plan : String(json.plan ?? "");
    const listing = addonKey
      ? pricing.addons.find((entry) => entry.key === addonKey)
      : pricing.plans.find((entry) => entry.key === plan);
    const price =
      listing?.prices?.[currency as "INR" | "USD"]?.[interval === "monthly" ? "month" : "year"];
    if (!listing || !price) {
      return fail(response, 404, "not_found", "That is not on sale.", {
        [addonKey ? "addon" : "plan"]: addonKey ?? plan,
      });
    }
    if (addonKey && canonicalPlan(billingFor(me.id).plan) === "free") {
      return fail(response, 409, "addon_needs_plan", "An add-on goes on top of a plan.");
    }
    const subscriptionId = `sub_Mock${randomBytes(8).toString("hex")}`;
    pendingCheckouts.set(subscriptionId, {
      userId: me.id,
      plan: addonKey ? plan : plan,
      addon: addonKey,
      interval,
      currency,
      amount: price.total,
    });
    return ok(response, {
      checkout: {
        key_id: "rzp_test_MockKey0001",
        subscription_id: subscriptionId,
        name: "Quantify Terminal",
        description: `${listing.name}, ${interval}`,
        prefill: { email: me.email, name: `${me.first} ${me.last}`.trim() },
        plan: addonKey ? plan : plan,
        interval,
        currency,
        amount: price.total,
        starts_at: null,
        replaces_current: false,
        mode: "test",
        coupon: null,
        addon: addonKey,
        listed: {
          currency,
          price: price.amount,
          gst: price.gst,
          gst_percent: currency === "INR" ? 18 : 0,
          total: price.total,
        },
      },
    });
  }
  if (route === "me/billing/confirm" && method === "POST") {
    const subscriptionId = String(json.razorpay_subscription_id ?? "");
    const pending = pendingCheckouts.get(subscriptionId);
    if (!pending || pending.userId !== me.id) {
      return fail(response, 404, "not_found", "No such checkout.");
    }
    if (!String(json.razorpay_payment_id ?? "").startsWith("pay_")) {
      return fail(response, 400, "signature_invalid", "The payment could not be verified.");
    }
    pendingCheckouts.delete(subscriptionId);
    const current = billingFor(me.id);
    const now = iso(0);
    const periodEnd = inDays(pending.interval === "yearly" ? 365 : 30);
    const row = {
      id: randomUUID(),
      razorpay_subscription_id: subscriptionId,
      plan: pending.addon ? current.plan : pending.plan,
      interval: pending.interval,
      currency: pending.currency,
      amount: pending.amount,
      status: "active",
      standing: "active",
      starts_at: null,
      current_start: now,
      current_end: periodEnd,
      paid_through: periodEnd,
      next_charge_at: periodEnd,
      cancel_at_period_end: false,
      cancel_requested_at: null,
      grace_ends_at: null,
      ended_at: null,
      created_at: now,
      coupon_code: null,
      addon: pending.addon,
    };
    let next: MockBilling;
    if (pending.addon) {
      const name =
        publicPricing().addons.find((entry) => entry.key === pending.addon)?.name ?? pending.addon;
      next = {
        ...current,
        addons: [
          ...(current.addons ?? []).filter((entry) => entry.key !== pending.addon),
          { key: pending.addon, name, standing: "active", gives: true, subscription: row },
        ],
      };
    } else {
      next = {
        ...current,
        plan: pending.plan,
        standing: "active",
        subscription: row,
        payment_method: { method: "card", network: "Visa", last4: "1111" },
      };
      // A paid plan takes over from the trial, as the service's entitlements read it.
      me.tier = pending.plan;
      trialEnds.delete(me.id);
    }
    billingByUser.set(me.id, next);
    return ok(response, { billing: next });
  }
  const adminUserBilling = route.match(/^admin\/users\/([0-9a-f-]{36})\/billing$/u);
  if (adminUserBilling && method === "GET") {
    const target = PEOPLE.find((candidate) => candidate.id === adminUserBilling[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    return ok(response, {
      user_id: target.id,
      billing: billingFor(target.id),
      subscriptions: [],
      events: [],
      webhook_configured: false,
      generated_at: iso(0),
    });
  }
  const adminUserProfile = route.match(/^admin\/users\/([0-9a-f-]{36})\/profile$/u);
  if (adminUserProfile && method === "GET") {
    const target = PEOPLE.find((candidate) => candidate.id === adminUserProfile[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    return ok(response, {
      user_id: target.id,
      profile: {
        first_name: target.first,
        last_name: target.last,
        display_name: `${target.first} ${target.last}`.trim(),
        phone: "+1 415 555 0100",
        country: "United States",
        company: "",
        email: target.email,
        email_confirmed: !unconfirmed.has(target.id),
        profile_version: 4,
      },
    });
  }
  if (route === "admin/data-rights" && method === "GET") {
    if (!CAPABILITIES[persona].includes("data-rights:read")) {
      return fail(response, 403, "forbidden", "Not permitted.");
    }
    return ok(response, {
      ...DATA_RIGHTS_RAW.owner_document,
      can_edit: CAPABILITIES[persona].includes("data-rights:write"),
      generated_at: iso(0),
    });
  }
  const dataRightWrite = route.match(/^admin\/data-rights\/([a-z0-9_]{1,40})$/u);
  if (dataRightWrite && method === "PUT") {
    if (!CAPABILITIES[persona].includes("data-rights:write")) {
      return fail(response, 403, "forbidden", "Not permitted.");
    }
    const source = DATA_RIGHTS_RAW.owner_document.sources.find(
      (entry) => entry.id === dataRightWrite[1],
    );
    if (!source) return fail(response, 404, "not_found", "No such source.");
    if (DATA_RIGHTS_RAW.update) return ok(response, DATA_RIGHTS_RAW.update);
    return fail(response, 503, "upstream_unavailable", "A dependency is unavailable.");
  }
  if (route === "admin/data-sources" && method === "GET") {
    if (!CAPABILITIES[persona].includes("secrets:read")) {
      return fail(response, 403, "forbidden", "Not permitted.");
    }
    return ok(
      response,
      dataSources.overview((id) => person(id).email, catalogueSold()),
    );
  }
  const dataSourcesPack = route.match(/^admin\/data-sources\/packs\/([^/]+)$/u);
  if (
    (route === "admin/data-sources/settings" && method === "PUT") ||
    (dataSourcesPack && method === "PUT")
  ) {
    if (!CAPABILITIES[persona].includes("plans:write")) {
      return fail(response, 403, "forbidden", "Not permitted.");
    }
    if (!String(request.headers["idempotency-key"] ?? "")) {
      return fail(response, 400, "malformed_request", "An idempotency key is required.", {
        idempotency_key: "required",
      });
    }
    const expected = json.expected_revision;
    if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 0) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          expected_revision: "expected a whole number, 0 before the first edit",
        },
      );
    }
    if (expected !== dataSources.revision) {
      return fail(response, 409, "revision_conflict", "Somebody changed this first.", {
        revision: dataSources.revision,
      });
    }
    let details: Record<string, unknown>;
    if (dataSourcesPack) {
      const packId = dataSourcesPack[1]!;
      if (json.pack === null) {
        if (!dataSources.packs[packId]) return fail(response, 404, "not_found", "No such pack.");
        delete dataSources.packs[packId];
        details = { pack: packId, action: "removed" };
      } else {
        const checked = dataSources.checkPack(packId, json.pack);
        if (!("ok" in checked)) {
          return fail(
            response,
            400,
            "malformed_request",
            "The request body or parameters are malformed.",
            {
              [checked.field]: checked.message,
            },
          );
        }
        // `bought_upstream` may only repeat the catalogue's (backend release 2).
        const stated = (json.pack as Record<string, unknown>).bought_upstream;
        if (
          typeof stated === "boolean" &&
          stated !== Boolean(catalogueSold()[packId]?.bought_upstream)
        ) {
          return fail(
            response,
            400,
            "malformed_request",
            "The request body or parameters are malformed.",
            { "pack.bought_upstream": "set on the pack's add-on in Plans, not here" },
          );
        }
        dataSources.packs[packId] = checked.pack;
        details = { pack: packId, action: "changed" };
      }
    } else {
      const checked = dataSources.checkSettings(json.settings);
      if (!("ok" in checked)) {
        return fail(
          response,
          400,
          "malformed_request",
          "The request body or parameters are malformed.",
          {
            [checked.field]: checked.message,
          },
        );
      }
      dataSources.settings = { ...dataSources.settings, ...checked.sections };
      details = { changed: Object.keys(checked.sections).join(",") };
    }
    dataSources.commit(me.id);
    return ok(response, {
      ...dataSources.overview((id) => person(id).email, catalogueSold()),
      event: { id: randomUUID(), event_type: "data_sources.changed", ...details },
    });
  }

  // ---- self ---------------------------------------------------------------------
  if (route === "me") {
    return ok(response, {
      // The access status the gate reads, so the console learns it from the summary it loads.
      user: { user_id: me.id, email: me.email, is_active: me.active, access_status: me.access },
      role: roleProjection(me.id),
      capabilities: CAPABILITIES[persona],
      environment: "production",
    });
  }
  if (route === "me/entitlements") {
    const document = entitlementDocument(me.id, me.tier);
    // What the account has, in one word (30 Nov 2026): the Owner's all access, a plan, its
    // trial, or nothing.
    const access = accessOf(me.id, persona, me.tier);
    const addons = (billingFor(me.id).addons ?? [])
      .filter((entry) => entry.gives)
      .map((entry) => ({ key: entry.key, paid_through: entry.subscription.paid_through }));
    return ok(response, { ...document, access, addons, data_packs: {} });
  }
  if (route === "me/billing" && method === "GET") {
    return ok(response, {
      billing: billingFor(me.id),
      offers: PAYMENTS_ON
        ? [
            ...OFFERS,
            {
              plan: "desk",
              interval: "monthly",
              currency: "INR",
              amount: 2_949_882,
              available: true,
            },
          ]
        : [],
      addon_offers: PAYMENTS_ON ? ADDON_OFFERS : [],
      generated_at: iso(0),
    });
  }
  if (route === "admin/plans" && method === "GET" && persona === "owner") {
    return ok(response, {
      ...catalogue,
      payments_enabled: PAYMENTS_ON,
      signup_approval: {
        value: SIGNUP_APPROVAL,
        default: "automatic",
        choices: ["manual", "automatic"],
        plan: "trial",
        key: "signup_approval",
        revision: catalogue.trial.revision,
      },
      trial_on_signup: {
        value: TRIAL_ON ? "on" : "off",
        default: "off",
        choices: ["off", "on"],
        plan: "trial",
        key: "trial_on_signup",
        revision: catalogue.trial.revision,
      },
    });
  }
  const addonUpdate = route.match(/^admin\/addons\/([a-z][a-z0-9_]{2,19})\/update$/u);
  if (addonUpdate && method === "POST") {
    if (!CAPABILITIES[persona].includes("plans:write")) {
      return fail(response, 403, "forbidden", "Not permitted.");
    }
    const key = addonUpdate[1]!;
    const entry = (catalogue.addons ?? []).find((item) => item.key === key);
    const expected = Number(json.expected_revision);
    if ((entry?.revision ?? 0) !== expected) {
      return fail(response, 409, "revision_conflict", "Somebody changed this first.", {
        revision: entry?.revision ?? 0,
      });
    }
    const definition = json.definition as NonNullable<
      typeof catalogue.addons
    >[number]["definition"];
    if (definition.kind === "data_pack" && definition.offered && !definition.bought_upstream) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          fields: { offered: "a market data pack is offered only once it is bought upstream" },
        },
      );
    }
    const previous = entry?.revision ?? 0;
    const updated = {
      key,
      product: `addon:${key}`,
      revision: previous + 1,
      is_default: false,
      purchasable: Boolean(definition.offered),
      definition,
    };
    catalogue.addons = [...(catalogue.addons ?? []).filter((item) => item.key !== key), updated];
    return ok(response, {
      product: `addon:${key}`,
      revision: previous + 1,
      previous_revision: previous,
      affected_accounts: 0,
    });
  }
  // The desktop installers (account_api/desktop_downloads.py). MOCK_DOWNLOADS picks what is
  // published (see mockDesktopPlatforms); MOCK_DOWNLOAD_ACCESS overrides who may download
  // (trial, paid, none, owner). By default the Owner may, a free account may not, a paid one may.
  if (route === "me/downloads" && method === "GET") {
    const access = mockDownloadAccess(persona, me.tier, liveTrialEnd(me.id) !== null);
    return ok(response, {
      access,
      allowed: access !== "none",
      platforms: mockDesktopPlatforms(),
      link_ttl_seconds: 600,
      generated_at: iso(0),
    });
  }
  const downloadLink = route.match(/^me\/downloads\/([a-z0-9_]+)$/u);
  if (downloadLink && method === "POST") {
    const access = mockDownloadAccess(persona, me.tier, liveTrialEnd(me.id) !== null);
    if (access === "none") {
      return fail(response, 403, "download_locked", "Choose a plan to download the desktop app.", {
        access,
      });
    }
    const chosen = mockDesktopPlatforms().find(
      (item) => item.platform === downloadLink[1] && item.available,
    );
    if (!chosen) {
      return fail(
        response,
        404,
        "installer_unavailable",
        "No installer is available for that system yet.",
        {
          platform: downloadLink[1],
        },
      );
    }
    return ok(response, {
      platform: chosen.platform,
      version: chosen.version,
      file_name: chosen.file_name,
      byte_count: chosen.byte_count,
      sha256: chosen.sha256,
      // Shaped like the real presigned GET (https, the object's key, a ten-minute expiry) so
      // the console's https check passes; `.test` never resolves, and a browser check
      // intercepts the request rather than letting it leave the machine.
      url: `https://mock-bucket.example.test/releases/${chosen.version}/${chosen.platform}/${chosen.file_name}?X-Amz-Expires=600&X-Amz-Signature=mock`,
      expires_at: iso(600_000),
    });
  }
  // Spending an allowance, against the same USAGE store the entitlement document reads — so
  // a client that reserves here sees the number move when it asks again, and exhausts the
  // allowance after the right number of tries. A mock that always answered "allowed" would
  // let a desktop build with no metering in it look perfectly healthy against this server,
  // which is the one thing this file exists to prevent.
  if (route === "me/usage/reserve") {
    const featureKey = String(json.feature_key ?? "");
    if (featureKey !== "deep_research") {
      fail(response, 400, "malformed_request", "Not a client-metered feature.");
      return;
    }
    const feature = entitlementDocument(me.id, me.tier).features[featureKey] as Record<
      string,
      unknown
    >;
    const limit = typeof feature.limit === "number" ? feature.limit : null;
    const spend = (USAGE[me.id] ??= {});
    const counter = (spend[featureKey] ??= { used: 0, reserved: 0 });
    if (limit !== null && counter.used + counter.reserved + 1 > limit) {
      fail(response, 429, "quota_exceeded", "Your Deep Research allowance is used.", {
        feature_key: featureKey,
        plan: canonicalPlan(me.tier),
        used: counter.used,
        reserved: counter.reserved,
        limit,
        remaining: 0,
        period: "month",
        period_key: periodKey(),
        resets_at: periodResetsAt(),
      });
      return;
    }
    counter.reserved += 1;
    ok(response, {
      feature_key: featureKey,
      event_id: `00000000-0000-4000-8000-${String(counter.used + counter.reserved).padStart(12, "0")}`,
      plan: canonicalPlan(me.tier),
      period: "month",
      period_key: periodKey(),
      used: counter.used,
      reserved: counter.reserved,
      limit,
      remaining: limit === null ? null : Math.max(0, limit - counter.used - counter.reserved),
      resets_at: periodResetsAt(),
    });
    return;
  }
  if (route === "me/usage/settle") {
    const outcome = String(json.outcome ?? "");
    if (outcome !== "commit" && outcome !== "release") {
      fail(response, 400, "malformed_request", "Outcome must be commit or release.");
      return;
    }
    const counter = USAGE[me.id]?.deep_research;
    const settled = Boolean(counter && counter.reserved > 0);
    if (counter && counter.reserved > 0) {
      counter.reserved -= 1;
      if (outcome === "commit") counter.used += 1;
    }
    ok(response, { event_id: String(json.event_id ?? ""), outcome, settled });
    return;
  }
  if (route.startsWith("sessions/")) {
    return ok(response, { session: session(userId, 0), event: null, replayed: false });
  }
  if (route === "sessions") {
    return ok(response, {
      sessions: [session(userId, 0), session(userId, 1), session(userId, 2, { revoked: true })],
    });
  }
  if (route === "activity") return ok(response, { events: activity(userId) });
  if (route === "notifications")
    return ok(response, { revision: "rev-notices-3", notifications: NOTIFICATIONS });
  if (route === "notifications/state") {
    return ok(response, {
      state: [
        { notification_id: "notice-security-reminder", status: "read", occurred_at: iso(60 * 20) },
      ],
      receipts: [
        {
          id: randomUUID(),
          notification_id: "notice-security-reminder",
          status: "read",
          occurred_at: iso(60 * 20),
          created_at: iso(60 * 20),
        },
        {
          id: randomUUID(),
          notification_id: "notice-release-2026-09",
          status: "seen",
          occurred_at: iso(60 * 26),
          created_at: iso(60 * 26),
        },
      ],
    });
  }
  if (route === "notifications/receipts") {
    return ok(response, {
      receipt: { notification_id: String(json.notification_id), status: String(json.status) },
      event: { id: randomUUID(), event_type: "notification.receipt" },
      replayed: false,
    });
  }
  if (route === "account/lifecycle") {
    const lifecycle = lifecycleOf(userId);
    applyBrokerHold(lifecycle.requests);
    return ok(response, {
      revision: lifecycle.revision,
      generated_at: iso(0),
      export_queue: { job_limit: 50, returned: 1, per_user_limit: 3 },
      exports: [
        {
          id: "24000000-0000-4000-8000-000000000001",
          format: "json",
          status: "ready",
          requested_at: iso(60 * 30),
          generated_at: iso(60 * 29),
          expires_at: new Date(Date.now() + 86_400_000 * 6)
            .toISOString()
            .replace(/\.\d{3}Z$/u, "Z"),
          attempts: 1,
          max_attempts: 3,
          next_attempt_at: "",
          last_error: "",
          byte_count: 48_213,
          sections: ["profile", "sessions", "activity"],
          download: {
            available: true,
            private: true,
            // The service writes the export as plain JSON.
            encrypted: false,
            source_locked: true,
            content_type: "application/json",
            filename: "quantify-account-export-24000000-0000-4000-8000-000000000001.json",
            expires_at: new Date(Date.now() + 900_000).toISOString().replace(/\.\d{3}Z$/u, "Z"),
            ttl_seconds: 900,
            byte_count: 48_213,
            sha256: "b".repeat(64),
            url: null,
          },
        },
      ],
      deletion: {
        active: activeDeletion(lifecycle.requests),
        requests: lifecycle.requests,
      },
    });
  }
  // A ready export's short-lived signed link, for its owner only; the bytes come from the
  // private store, never through the console.
  const exportDownload = route.match(/^account\/exports\/([0-9a-f-]{36})\/download$/u);
  if (exportDownload && method === "GET") {
    const exportId = exportDownload[1]!;
    if (exportId !== "24000000-0000-4000-8000-000000000001") {
      return fail(response, 404, "not_found", "No such export.");
    }
    const expiresAt = new Date(Date.now() + 86_400_000 * 6)
      .toISOString()
      .replace(/\.\d{3}Z$/u, "Z");
    return ok(response, {
      generated_at: iso(0),
      export: {
        id: exportId,
        format: "json",
        status: "ready",
        requested_at: iso(60 * 30),
        generated_at: iso(60 * 29),
        expires_at: expiresAt,
        attempts: 1,
        max_attempts: 3,
        next_attempt_at: "",
        last_error: "",
        byte_count: 48_213,
        sections: ["profile", "sessions", "activity"],
        download: {
          available: true,
          private: true,
          encrypted: false,
          source_locked: true,
          content_type: "application/json",
          filename: `quantify-account-export-${exportId}.json`,
          expires_at: new Date(Date.now() + 900_000).toISOString().replace(/\.\d{3}Z$/u, "Z"),
          ttl_seconds: 900,
          byte_count: 48_213,
          sha256: "b".repeat(64),
          url: `https://qt-mock-private.s3.ap-south-1.amazonaws.com/exports/${exportId}.json?X-Amz-Signature=mock`,
        },
      },
      event: { id: randomUUID(), event_type: "account.export_download_requested" },
      legacy_mirrored: false,
    });
  }
  if (route === "account/exports/request") {
    return fail(response, 409, "revision_conflict", "This page changed. Reload and try again.");
  }
  // Account deletion, with the service's checks in its order: known fields, the revision
  // read, one live request at a time, the typed phrase. The answer carries the erasure
  // statement, which is what the console's confirmation shows.
  if (
    (route === "account/deletion/request" && method === "POST") ||
    (route === "account/deletion/cancel" && method === "POST")
  ) {
    const cancelling = route === "account/deletion/cancel";
    const allowed = cancelling
      ? ["expected_revision", "request_id", "confirmation"]
      : ["expected_revision", "confirmation"];
    const unknown = Object.keys(json).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          unknown_fields: unknown.sort(),
        },
      );
    }
    if (typeof json.expected_revision !== "string") {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          expected_revision: "required",
        },
      );
    }
    const lifecycle = lifecycleOf(userId);
    if (json.expected_revision !== lifecycle.revision) {
      return fail(
        response,
        409,
        "revision_conflict",
        "That document changed after it was read. Refresh and retry.",
        {
          revision: lifecycle.revision,
        },
      );
    }
    const active = activeDeletion(lifecycle.requests);
    const phrase = cancelling ? "KEEP MY ACCOUNT" : "DELETE MY ACCOUNT";
    if (cancelling) {
      if (
        !active ||
        active.id !==
          String(json.request_id ?? "")
            .trim()
            .toLowerCase()
      ) {
        return fail(
          response,
          409,
          "account_deletion_not_pending",
          "No cancellable account deletion request is pending.",
        );
      }
    } else if (active) {
      return fail(
        response,
        409,
        "account_deletion_pending",
        "An account deletion request is already pending.",
      );
    }
    if (String(json.confirmation ?? "").trim() !== phrase) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          confirmation: `type '${phrase}'`,
        },
      );
    }
    let deletion: MockDeletionRequest;
    if (cancelling && active) {
      active.status = "cancelled";
      active.cancelled_at = iso(0);
      active.can_cancel = false;
      active.hold = null;
      deletion = active;
    } else {
      deletion = newDeletionRequest();
      lifecycle.requests.unshift(deletion);
    }
    lifecycle.revision = `rev-lifecycle-${randomUUID().slice(0, 8)}`;
    return ok(
      response,
      {
        revision: lifecycle.revision,
        deletion,
        event: {
          id: randomUUID(),
          event_type: cancelling ? "account.deletion_cancelled" : "account.deletion_requested",
        },
        replayed: false,
        legacy_mirrored: true,
        erasure: { erased: ERASURE_STATEMENT.erased, kept: [...ERASURE_STATEMENT.kept] },
      },
      cancelling ? 200 : 201,
    );
  }

  // ---- admin --------------------------------------------------------------------
  const caps = CAPABILITIES[persona];
  const requires = (capability: string) => {
    if (!caps.includes(capability)) {
      fail(response, 403, "forbidden", "This account is not permitted to do that.");
      return false;
    }
    return true;
  };

  if (route === "admin/metrics") {
    if (!requires("account:read-any")) return;
    return ok(response, {
      generated_at: iso(1),
      window: { hours: 24, since: iso(60 * 24) },
      accounts: {
        total: 1284,
        active: 1231,
        inactive: 53,
        created_24h: 18,
        logged_in_24h: 412,
        created_7d: 96,
        created_30d: 341,
        logged_in_7d: 803,
      },
      series: metricSeries(),
      sessions: {
        total: 3120,
        active: 611,
        expired: 2350,
        revoked: 159,
        by_source: { portal: 240, desktop: 371 },
      },
      auth_events_24h: {
        total: 2074,
        by_type: { "session.registered": 402, "login.success": 611 },
        by_outcome: { success: 2011, failure: 51, blocked: 12 },
        by_source: { portal: 700, "account-api": 1374 },
      },
      limits: {
        row_limit: 10000,
        accounts_truncated: false,
        sessions_truncated: false,
        events_truncated: false,
      },
    });
  }
  if (route === "admin/role-report") {
    if (!requires("roles:read-report")) return;
    return ok(response, ROLE_REPORT());
  }
  if (route === "admin/overview" && method === "GET") {
    if (!requires("overview:read")) return;
    return ok(response, mockOverview());
  }
  if (route === "admin/users") {
    if (!requires("account:read-any")) return;
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const status = url.searchParams.get("status") ?? "";
    if (status && status !== "active" && status !== "inactive") {
      return fail(response, 400, "malformed_request", "expected active or inactive");
    }
    // Backend release 2: role, plan, sort and order, applied before the paging, and refused
    // when they are not values the service takes.
    const access = url.searchParams.get("access") ?? "";
    const roleFilter = url.searchParams.get("role") ?? "";
    const planFilter = url.searchParams.get("plan") ?? "";
    const sort = url.searchParams.get("sort") ?? "joined";
    const order = url.searchParams.get("order") ?? "";
    if (
      roleFilter &&
      ![
        "owner",
        "admin",
        "support_manager",
        "billing_manager",
        "auditor",
        "support",
        "user",
      ].includes(roleFilter)
    ) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          role: "owner, admin, support, billing_manager, auditor or user",
        },
      );
    }
    if (planFilter && !["pro", "desk", "teams", "trial", "none"].includes(planFilter)) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          plan: "pro, desk, teams, trial or none",
        },
      );
    }
    const planOf = (candidate: (typeof PEOPLE)[number]) => {
      const stored = canonicalPlan(candidate.tier);
      if (stored !== "free") return stored;
      return liveTrialEnd(candidate.id) ? "trial" : "none";
    };
    const matching = PEOPLE.filter((p) => {
      if (q && !`${p.email} ${p.first} ${p.last}`.toLowerCase().includes(q)) return false;
      if (status === "active" && !p.active) return false;
      if (status === "inactive" && p.active) return false;
      if (access && p.access !== access) return false;
      if (roleFilter && p.role !== roleFilter) return false;
      if (planFilter && planOf(p) !== planFilter) return false;
      return true;
    });
    const rank = ["teams", "desk", "pro", "trial", "none"];
    const keyOf: Record<string, (p: (typeof PEOPLE)[number]) => string | number> = {
      joined: (p) => -Date.parse(createdAt(p.id)),
      name: (p) => `${p.last} ${p.first} ${p.email}`.toLowerCase(),
      plan: (p) => rank.indexOf(planOf(p)),
      last_active: (p) => (p.active ? lastActiveMinutes(p.id) : Number.MAX_SAFE_INTEGER),
    };
    const read = keyOf[sort] ?? keyOf.joined!;
    // Each sort's default direction is the service's (newest, A to Z, Enterprise first, most
    // recent first); `order` names the direction asked for, and the opposite one reverses it.
    const natural = sort === "name" ? "asc" : "desc";
    const sign = order && order !== natural ? -1 : 1;
    matching.sort((left, right) => {
      const a = read(left);
      const b = read(right);
      return a < b ? -sign : a > b ? sign : 0;
    });
    const page = matching.slice(offset, offset + limit).map(summary);
    return ok(response, {
      generated_at: iso(0),
      pagination: {
        limit,
        offset,
        has_more: offset + limit < matching.length,
        next_offset: offset + limit < matching.length ? offset + limit : null,
        total: matching.length,
      },
      users: page,
    });
  }
  const userMatch = route.match(/^admin\/users\/([^/]+)$/u);
  if (userMatch) {
    if (!requires("account:read-any")) return;
    const target = PEOPLE.find((p) => p.id === userMatch[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    return ok(response, {
      ...summary(target),
      sessions: [session(target.id, 0), session(target.id, 1, { expired: true })],
      activity: activity(target.id).slice(0, 5),
    });
  }
  if (route === "admin/subscriptions") {
    if (!requires("account:read-any")) return;
    const plans: Record<string, number> = {};
    for (const candidate of PEOPLE) {
      if (!candidate.active) continue;
      plans[candidate.tier] = (plans[candidate.tier] ?? 0) + 1;
    }
    // The overview the service answers now: every account with its plan, where it came from,
    // its trial, billing standing and AI spend, a page at a time, and a summary of them all.
    // Two seeded states give the admin Overview's worklists something to show: Sam's trial ends
    // in three days and Priya's renewal failed.
    const seededTrial = new Map([[PEOPLE[3]!.id, inDays(3)]]);
    const pastDueIds = new Set([PEOPLE[4]!.id]);
    const entries = PEOPLE.map((candidate, index) => {
      const trialEndsAt = liveTrialEnd(candidate.id) ?? seededTrial.get(candidate.id) ?? null;
      const paying = canonicalPlan(candidate.tier) !== "free" && candidate.role === "user";
      const pastDue = pastDueIds.has(candidate.id);
      const source =
        candidate.role === "owner"
          ? "owner"
          : candidate.role !== "user"
            ? "staff"
            : trialEndsAt
              ? "trial"
              : paying || pastDue
                ? "paid"
                : "free";
      return {
        user_id: candidate.id,
        email: candidate.email,
        name: `${candidate.first} ${candidate.last}`,
        role: candidate.role,
        is_active: candidate.active,
        access_status: candidate.access,
        plan: trialEndsAt ? TRIAL_PLAN : canonicalPlan(candidate.tier),
        stored_tier: candidate.tier,
        stored_plan: canonicalPlan(candidate.tier),
        plan_source: source,
        trial_ends_at: trialEndsAt,
        trial_live: Boolean(trialEndsAt),
        trial_ending:
          Boolean(trialEndsAt) && Date.parse(trialEndsAt!) - Date.now() <= 7 * 86_400_000,
        all_access: candidate.role === "owner",
        entitlement_version: entitlementVersion(candidate.id),
        billing:
          source === "paid"
            ? {
                status: pastDue ? "past_due" : "active",
                raw_status: pastDue ? "pending" : "active",
                plan: canonicalPlan(candidate.tier),
                interval: "monthly",
                paying: !pastDue,
                past_due: pastDue,
                renews_at: pastDue ? null : inDays(18),
                ends_at: null,
                last_payment: {
                  at: iso(60 * 24 * (pastDue ? 31 : 12)),
                  amount: 249900,
                  currency: "INR",
                  status: pastDue ? "failed" : "captured",
                },
              }
            : null,
        usage: {},
        over_allowance: false,
        ai_spend: {
          month_usd: [4.12, 2.4, 0.3, 0.9, 6.75, 0, 0, 0][index] ?? 0,
          today_usd: [0.42, 0.18, 0, 0.05, 0.61, 0, 0, 0][index] ?? 0,
          daily_budget_usd: canonicalPlan(candidate.tier) === "free" ? 0.25 : 2,
        },
        chat_model: "gemini-flash",
        research_model: "",
        ai_daily_budget_usd: canonicalPlan(candidate.tier) === "free" ? 0.25 : 2,
        overrides: [],
      };
    });
    const flag = (name: string) => url.searchParams.get(name) === "1";
    const selected = entries.filter(
      (entry) =>
        (!flag("past_due") || entry.billing?.past_due) &&
        (!flag("trial_ending") || entry.trial_ending),
    );
    const pageLimit = Math.min(100, Number(url.searchParams.get("limit") ?? 50));
    const pageOffset = Number(url.searchParams.get("offset") ?? 0);
    const bySource: Record<string, number> = { owner: 0, paid: 0, staff: 0, trial: 0, free: 0 };
    const byPlan: Record<string, number> = { free: 0, pro: 0, desk: 0, teams: 0 };
    for (const entry of entries) {
      bySource[entry.plan_source] = (bySource[entry.plan_source] ?? 0) + 1;
      byPlan[entry.plan] = (byPlan[entry.plan] ?? 0) + 1;
    }
    return ok(response, {
      generated_at: iso(0),
      plans,
      total_accounts: Object.values(plans).reduce((sum, count) => sum + count, 0),
      accounts: selected.slice(pageOffset, pageOffset + pageLimit),
      pagination: {
        limit: pageLimit,
        offset: pageOffset,
        total: selected.length,
        has_more: pageOffset + pageLimit < selected.length,
      },
      summary: {
        scanned: entries.length,
        matched: entries.length,
        by_plan: byPlan,
        by_source: bySource,
        past_due: entries.filter((entry) => entry.billing?.past_due).length,
        trial_ending: entries.filter((entry) => entry.trial_ending).length,
        over_allowance: 0,
      },
      scan_limit: 5000,
      truncated: false,
      billing_recorded: true,
      ai_spend_recorded: true,
    });
  }
  const usageMatch = route.match(/^admin\/users\/([^/]+)\/usage$/u);
  if (usageMatch) {
    if (!requires("account:read-any")) return;
    const target = PEOPLE.find((p) => p.id === usageMatch[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    return ok(response, {
      user_id: target.id,
      plan: canonicalPlan(target.tier),
      generated_at: iso(0),
      counters: usageCounters(target.id),
    });
  }
  const adminEntitlementsMatch = route.match(/^admin\/users\/([^/]+)\/entitlements$/u);
  if (adminEntitlementsMatch) {
    if (!requires("account:read-any")) return;
    const target = PEOPLE.find((p) => p.id === adminEntitlementsMatch[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    return ok(response, {
      user_id: target.id,
      profile_version: 4,
      ...entitlementDocument(target.id, target.tier),
    });
  }
  const subscriptionMatch = route.match(/^admin\/users\/([^/]+)\/subscription$/u);
  if (subscriptionMatch && method === "POST") {
    if (!requires("subscription:write")) return;
    const target = PEOPLE.find((p) => p.id === subscriptionMatch[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    if (target.id === userId) return fail(response, 403, "forbidden", "cannot change own plan");
    // The mock's profiles are all at version 4, like the profile update route above, so
    // the console's compare-and-swap and its conflict path are both exercised.
    if (json.expected_profile_version !== 4) {
      return fail(response, 409, "revision_conflict", "This page is out of date.", {
        profile_version: 4,
      });
    }
    const previous = canonicalPlan(target.tier);
    const trialDays = Number(json.trial_days ?? 0);
    const trialWasLive = liveTrialEnd(target.id) !== null;
    // Nothing to change: the submitted plan is the one the account is on and there is no
    // trial to start or end. Writing anyway would bump entitlement_version, which
    // invalidates the cached entitlement document on every signed-in device.
    if (previous === canonicalPlan(String(json.plan)) && trialDays === 0 && !trialWasLive) {
      return ok(response, {
        user_id: target.id,
        plan: previous,
        previous_plan: previous,
        profile_version: 4,
        entitlement_version: entitlementVersion(target.id),
        overrides: [],
        trial_ends_at: "",
        unchanged: true,
        event: null,
        replayed: false,
        legacy_mirrored: false,
      });
    }
    target.tier = String(json.plan);
    // Zero days clears a running trial, so moving to a paid plan ends it.
    if (trialDays > 0) {
      trialEnds.set(target.id, inDays(trialDays));
    } else {
      trialEnds.delete(target.id);
    }
    const version = entitlementVersion(target.id) + 1;
    subscriptionVersions.set(target.id, version);
    return ok(response, {
      user_id: target.id,
      plan: target.tier,
      previous_plan: previous,
      profile_version: 5,
      entitlement_version: version,
      overrides: [],
      trial_ends_at: liveTrialEnd(target.id) ?? "",
      unchanged: false,
      event: { id: randomUUID(), event_type: "account.subscription_changed" },
      replayed: false,
      legacy_mirrored: true,
    });
  }
  const entitlementMatch = route.match(/^admin\/users\/([^/]+)\/entitlement$/u);
  if (entitlementMatch && method === "POST") {
    if (!requires("subscription:write")) return;
    const target = PEOPLE.find((p) => p.id === entitlementMatch[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    const feature = String(json.feature_key ?? "");
    if (!FEATURE_PERIODS[feature]) {
      return fail(response, 400, "malformed_request", "unknown feature", {
        feature_key: "unknown feature",
      });
    }
    const rows = (entitlementOverrides.get(target.id) ?? []).filter(
      (row) => row.feature_key !== feature,
    );
    if (json.remove !== true) {
      const reason = String(json.reason ?? "").trim();
      if (!reason) {
        return fail(response, 400, "malformed_request", "reason is required", {
          reason: "required",
        });
      }
      // resolve() is max-wins, so a limit at or below what the account already has, and a
      // flag turned off, both resolve to nothing. Storing them would report "override
      // recorded" for a row with no effect.
      const current = resolvedEntitlements(target.id, effectivePlan(target.id, target.tier))[
        feature
      ] as Record<string, unknown> | undefined;
      if (BOOLEAN_FEATURES.has(feature)) {
        if (json.bool_value !== true) {
          return fail(response, 400, "malformed_request", "grants nothing", {
            [feature]:
              `this account already has this feature ${current?.enabled ? "on" : "off"}; ` +
              "an override can only turn a feature on, so this would record a row that " +
              "grants nothing. To take a feature away, move the account to a plan that " +
              "does not include it.",
          });
        }
      } else {
        const standing = (current?.limit ?? null) as number | null;
        const asked = typeof json.limit_value === "number" ? (json.limit_value as number) : null;
        const wouldApply = asked === null || standing === null ? null : Math.max(standing, asked);
        if (asked !== null && (standing === null || wouldApply !== asked)) {
          const effective = standing === null ? "unlimited" : String(standing);
          return fail(response, 400, "malformed_request", "grants nothing", {
            [feature]:
              standing === null || wouldApply === standing
                ? `this account's effective limit is already ${effective}; an override can ` +
                  "only raise a limit, so this would record a row that grants nothing. To " +
                  "lower a limit, move the account to a plan with a lower one."
                : `this account's effective limit is ${effective} and would become ` +
                  `${wouldApply}, not the value requested, because an override can only ` +
                  "raise a limit. Ask for at least that much, or move the account to a " +
                  "plan with a lower one.",
          });
        }
      }
      rows.push({
        feature_key: feature,
        source: "override",
        source_ref: "",
        limit_value: typeof json.limit_value === "number" ? (json.limit_value as number) : null,
        bool_value: typeof json.bool_value === "boolean" ? (json.bool_value as boolean) : null,
        effective_from: iso(0),
        effective_to: inDays(Number(json.expires_in_days ?? 90)),
        granted_by: userId,
        reason,
      });
    }
    entitlementOverrides.set(target.id, rows);
    const version = entitlementVersion(target.id) + 1;
    subscriptionVersions.set(target.id, version);
    return ok(response, {
      user_id: target.id,
      plan: effectivePlan(target.id, target.tier),
      previous_plan: "",
      profile_version: 4,
      entitlement_version: version,
      overrides: rows,
      trial_ends_at: liveTrialEnd(target.id) ?? "",
      unchanged: false,
      event: { id: randomUUID(), event_type: "account.entitlement_changed" },
      replayed: false,
      legacy_mirrored: true,
    });
  }
  const roleMatch = route.match(/^admin\/users\/([^/]+)\/role$/u);
  if (roleMatch && method === "POST") {
    if (!requires("roles:write")) return;
    const target = PEOPLE.find((p) => p.id === roleMatch[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    if (target.id === userId) return fail(response, 403, "forbidden", "cannot change own role");
    roles[target.id] = String(json.role) as Persona;
    target.role = roles[target.id]!;
    return ok(response, {
      ...summary(target),
      event: { id: randomUUID(), event_type: "account.role_changed" },
      replayed: false,
      legacy_mirrored: true,
    });
  }
  const activationMatch = route.match(/^admin\/users\/([^/]+)\/activation$/u);
  if (activationMatch && method === "POST") {
    if (!requires("users:set-active")) return;
    const target = PEOPLE.find((p) => p.id === activationMatch[1]);
    if (!target) return fail(response, 404, "not_found", "No such account.");
    target.active = Boolean(json.is_active);
    return ok(response, {
      ...summary(target),
      event: {
        id: randomUUID(),
        event_type: target.active ? "account.activated" : "account.deactivated",
      },
      replayed: false,
      legacy_mirrored: true,
    });
  }
  const revokeMatch = route.match(/^admin\/users\/([^/]+)\/sessions\/([^/]+)\/revoke$/u);
  if (revokeMatch && method === "POST") {
    if (!requires("sessions:revoke-any")) return;
    return ok(response, {
      session: session(revokeMatch[1]!, 0, { revoked: true }),
      event: { id: randomUUID(), event_type: "session.revoked", outcome: "success" },
      replayed: false,
      legacy_mirrored: true,
    });
  }
  if (route === "admin/audit-events/search") {
    if (!requires("audit:read")) return;
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const filters: Record<string, string> = {};
    for (const key of [
      "event_type",
      "outcome",
      "source",
      "subject_user_id",
      "actor_user_id",
      "session_id",
      "request_id",
    ]) {
      const value = url.searchParams.get(key);
      if (value) filters[key] = value;
    }
    const generatedEvents = PEOPLE.flatMap((p, index) =>
      activity(p.id)
        .slice(0, 3)
        .map((event, position) => ({
          id: randomUUID(),
          subject_user_id: p.id,
          subject_email: p.email,
          actor_user_id: position === 0 ? PEOPLE[0]!.id : null,
          actor_email: position === 0 ? PEOPLE[0]!.email : null,
          session_id: event.session_id,
          event_type: event.event_type,
          outcome: event.outcome,
          source: event.source,
          request_id: `qt-req-${index}${position}`,
          occurred_at: iso(index * 30 + position * 7),
          created_at: iso(index * 30 + position * 7),
          summary: { actor_role: persona === "support" ? "redacted" : "owner" },
        })),
    );
    // Plan and override changes live in the same trail; the subscriptions page reads
    // them back by filtering on these two types.
    const planChanges = [
      {
        subject: PEOPLE[4]!,
        event_type: "account.subscription_changed",
        minutes: 90,
      },
      {
        subject: PEOPLE[0]!,
        event_type: "account.entitlement_changed",
        minutes: 60 * 26,
      },
      {
        subject: PEOPLE[5]!,
        event_type: "account.subscription_changed",
        minutes: 60 * 72,
      },
    ].map((change) => ({
      id: randomUUID(),
      subject_user_id: change.subject.id,
      subject_email: change.subject.email,
      actor_user_id: PEOPLE[0]!.id,
      actor_email: PEOPLE[0]!.email,
      session_id: null,
      event_type: change.event_type,
      outcome: "success" as const,
      source: "account-api",
      request_id: `qt-req-plan-${change.minutes}`,
      occurred_at: iso(change.minutes),
      created_at: iso(change.minutes),
      summary: { actor_role: persona === "support" ? "redacted" : "owner" },
    }));
    const events = [...generatedEvents, ...planChanges].filter(
      (event) => !filters.event_type || event.event_type === filters.event_type,
    );
    return ok(response, {
      generated_at: iso(0),
      pagination: {
        limit,
        offset,
        has_more: events.length > offset + limit,
        next_offset: events.length > offset + limit ? offset + limit : null,
      },
      filters,
      events: events.slice(offset, offset + limit),
    });
  }
  const reportJob = (status: "ready" | "queued", id: string) => ({
    id,
    report_type: "audit-events",
    format: "csv",
    filters: status === "ready" ? { event_type: "session.revoked" } : {},
    status,
    queued_at: iso(status === "ready" ? 60 * 5 : 12),
    generated_at: status === "ready" ? iso(60 * 4) : "",
    expires_at: new Date(Date.now() + 86_400_000).toISOString().replace(/\.\d{3}Z$/u, "Z"),
    attempts: status === "ready" ? 1 : 0,
    max_attempts: 3,
    next_attempt_at: status === "ready" ? "" : iso(-5),
    last_error: "",
    // Within the service's ceiling (REPORT_MAX_ROWS = 1000): a report never carries more.
    row_count: status === "ready" ? 846 : 0,
    download: {
      available: status === "ready",
      private: true,
      source_locked: true,
      content_type: "text/csv; charset=utf-8",
      filename: `audit-events-${id}.csv`,
      expires_at: new Date(Date.now() + 900_000).toISOString().replace(/\.\d{3}Z$/u, "Z"),
      ttl_seconds: 900,
      byte_count: status === "ready" ? 98_304 : 0,
      sha256: status === "ready" ? "c".repeat(64) : "",
      url: null,
    },
  });
  if (route === "admin/reports") {
    if (!requires("audit:read")) return;
    return ok(response, {
      revision: "rev-reports-2",
      generated_at: iso(0),
      queue: { job_limit: 200, returned: 2 },
      jobs: [
        reportJob("ready", "23000000-0000-4000-8000-000000000001"),
        reportJob("queued", "23000000-0000-4000-8000-000000000002"),
      ],
    });
  }
  if (route === "admin/reports/enqueue") {
    if (!requires("audit:read")) return;
    return ok(response, {
      revision: "rev-reports-3",
      job: reportJob("queued", randomUUID()),
      event: { id: randomUUID(), event_type: "reports.queued" },
      replayed: false,
      legacy_mirrored: true,
    });
  }
  const SUPPORT_MESSAGES = [
    {
      id: "msg_00000000000000000001",
      author: "customer",
      author_name: "priya@example.test",
      body: "Exports have failed since this morning. The button spins and nothing downloads.",
      at: iso(180),
    },
    {
      id: "msg_00000000000000000002",
      author: "staff",
      author_name: "sam@example.test",
      body: "Thanks — which format, and does it fail for every portfolio or one?",
      at: iso(150),
    },
    {
      id: "msg_00000000000000000003",
      author: "customer",
      author_name: "priya@example.test",
      body: "CSV, and it is every portfolio.",
      at: iso(20),
    },
  ];
  const SUPPORT_CONVERSATIONS = [
    {
      id: "sup_0000000000000000aaaa",
      subject: "Exports have stopped working",
      status: "open",
      priority: "urgent",
      created_at: iso(180),
      updated_at: iso(20),
      message_count: SUPPORT_MESSAGES.length,
      last_author: "customer",
      last_at: iso(20),
      account_id: PEOPLE[3]!.id,
      account_email: PEOPLE[3]!.email,
      assignee_id: persona === "support" ? PEOPLE[2]!.id : "",
      assignee_name: persona === "support" ? PEOPLE[2]!.email : "",
      unread: true,
    },
    {
      id: "sup_0000000000000000bbbb",
      subject: "How do I move my watchlists to a new machine?",
      status: "pending",
      priority: "normal",
      created_at: iso(2880),
      updated_at: iso(600),
      message_count: 4,
      last_author: "staff",
      last_at: iso(600),
      account_id: PEOPLE[3]!.id,
      account_email: PEOPLE[3]!.email,
      assignee_id: PEOPLE[1]!.id,
      assignee_name: PEOPLE[1]!.email,
      unread: false,
    },
    {
      id: "sup_0000000000000000cccc",
      subject: "Duplicate charge on my October invoice",
      status: "resolved",
      priority: "high",
      created_at: iso(10080),
      updated_at: iso(4320),
      message_count: 6,
      last_author: "staff",
      last_at: iso(4320),
      account_id: PEOPLE[3]!.id,
      account_email: PEOPLE[3]!.email,
      assignee_id: "",
      assignee_name: "",
      unread: false,
    },
  ];
  const supportConversation = (id: string) => {
    const summary = SUPPORT_CONVERSATIONS.find((row) => row.id === id) ?? SUPPORT_CONVERSATIONS[0]!;
    return {
      id: summary.id,
      subject: summary.subject,
      status: summary.status,
      priority: summary.priority,
      created_at: summary.created_at,
      updated_at: summary.updated_at,
      messages: SUPPORT_MESSAGES,
      account_id: summary.account_id,
      account_email: summary.account_email,
      assignee_id: summary.assignee_id,
      assignee_name: summary.assignee_name,
      app_version: "3.1.0",
      platform: "macOS",
      unread: summary.unread,
    };
  };
  const CAPABILITY_MATRIX: Record<string, string[]> = {
    owner: [
      "account:read-any",
      "account:read-self",
      "audit:read",
      "audit:write",
      "configuration:read",
      "coupons:read",
      "coupons:write",
      "credentials:read-status",
      "notifications:write",
      "releases:publish",
      "releases:read-status",
      "roles:read-report",
      "roles:write",
      "secrets:read",
      "secrets:write",
      "sessions:revoke-any",
      "staff:write",
      "subscription:write",
      "support:manage",
      "support:read",
      "support:read-all",
      "support:reply",
      "users:set-active",
    ],
    admin: [
      "account:read-any",
      "account:read-self",
      "audit:read",
      "audit:write",
      "coupons:read",
      "notifications:write",
      "roles:read-report",
      "secrets:read",
      "sessions:revoke-any",
      "staff:write",
      "subscription:write",
      "support:manage",
      "support:read",
      "support:read-all",
      "support:reply",
      "users:set-active",
    ],
    support_manager: [
      "account:read-any",
      "account:read-self",
      "audit:read",
      "audit:write",
      "support:manage",
      "support:read",
      "support:read-all",
      "support:reply",
    ],
    billing_manager: ["account:read-any", "account:read-self", "audit:write", "subscription:write"],
    auditor: [
      "account:read-any",
      "account:read-self",
      "audit:read",
      "configuration:read",
      "roles:read-report",
    ],
    support: [
      "account:read-any",
      "account:read-self",
      "audit:read",
      "audit:write",
      "support:read",
      "support:reply",
    ],
    user: ["account:read-self"],
  };
  const GRANTABLE = ["support_manager", "billing_manager", "auditor", "support", "user"];
  const staffMember = (person: (typeof PEOPLE)[number], role: string) => ({
    user_id: person.id,
    email: person.email,
    display_name: `${person.first} ${person.last}`,
    is_active: person.active,
    role,
    capabilities: CAPABILITY_MATRIX[role] ?? [],
    mismatch: "match",
    break_glass: false,
    profile_readable: true,
  });
  if (route === "admin/staff") {
    if (!requires("account:read-any")) return;
    return ok(response, {
      generated_at: iso(0),
      members: [
        staffMember(PEOPLE[0]!, "owner"),
        staffMember(PEOPLE[1]!, "admin"),
        staffMember(PEOPLE[2]!, "support_manager"),
      ],
      roles: Object.keys(CAPABILITY_MATRIX).map((role) => ({
        role,
        capabilities: CAPABILITY_MATRIX[role]!,
        grantable: GRANTABLE.includes(role),
      })),
      grantable_roles: GRANTABLE,
      can_grant: caps.includes("staff:write"),
      can_assign_any_role: caps.includes("roles:write"),
      legacy_readable: true,
    });
  }
  const staffWrite = route.match(/^admin\/staff\/([0-9a-f-]{36})$/u);
  if (staffWrite) {
    if (!requires("staff:write")) return;
    const requested = String(json.role ?? "");
    if (!GRANTABLE.includes(requested)) {
      return fail(response, 400, "malformed_request", "That is not a role this route sets.");
    }
    return ok(response, {
      member: { ...staffMember(PEOPLE[3]!, requested), user_id: staffWrite[1]! },
      changed: true,
      event: { id: randomUUID(), event_type: "account.role_changed" },
      replayed: false,
    });
  }
  if (route === "admin/support") {
    if (!requires("support:read")) return;
    // The service narrows the queue before it answers; the mock does the same, or the
    // agent persona renders a page it could never actually see.
    const seesAll = caps.includes("support:read-all");
    const accountId = url.searchParams.get("account_id");
    if (accountId !== null && !/^[0-9a-f-]{36}$/u.test(accountId)) {
      return fail(
        response,
        400,
        "malformed_request",
        "The request body or parameters are malformed.",
        {
          account_id: "expected a uuid",
        },
      );
    }
    const visible = (
      seesAll
        ? SUPPORT_CONVERSATIONS
        : SUPPORT_CONVERSATIONS.filter(
            (row) => !row.assignee_id || row.assignee_id === PEOPLE[2]!.id,
          )
    ).filter((row) => accountId === null || row.account_id === accountId);
    const byStatus: Record<string, number> = { open: 0, pending: 0, resolved: 0 };
    for (const row of visible) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    return ok(response, {
      conversations: visible,
      counts: {
        total: visible.length,
        unread: visible.filter((row) => row.unread).length,
        by_status: byStatus,
      },
      unread: visible.filter((row) => row.unread).length,
      sees_all: seesAll,
      can_reply: caps.includes("support:reply"),
      can_manage: caps.includes("support:manage"),
      statuses: ["open", "pending", "resolved"],
      priorities: ["low", "normal", "high", "urgent"],
    });
  }
  const supportDetail = route.match(
    /^admin\/support\/([A-Za-z0-9_-]{1,64})(?:\/(reply|manage))?$/u,
  );
  if (supportDetail) {
    const action = supportDetail[2];
    const capability =
      action === "reply"
        ? "support:reply"
        : action === "manage"
          ? "support:manage"
          : "support:read";
    if (!requires(capability)) return;
    return ok(response, { conversation: supportConversation(supportDetail[1]!), replayed: false });
  }
  if (route === "admin/notifications") {
    if (!requires("notifications:write")) return;
    return ok(response, {
      revision: "rev-notices-3",
      notifications: NOTIFICATIONS.map((n) => ({
        ...n,
        target: { mode: "all", user_ids: [], emails: [] },
      })),
    });
  }
  if (route === "admin/notifications/update") {
    if (!requires("notifications:write")) return;
    return ok(response, {
      revision: "rev-notices-4",
      count: NOTIFICATIONS.length,
      event: { id: randomUUID(), event_type: "notification.updated" },
      replayed: false,
      legacy_mirrored: true,
    });
  }
  const emailJob = (status: "queued" | "retry" | "sent", subject: string, index: number) => ({
    id: `3100000${index}-0000-4000-8000-000000000001`,
    subject,
    body: "Plain-text body.",
    target: {
      mode: index === 1 ? "selected" : "all",
      user_ids: index === 1 ? [PEOPLE[3]!.id] : [],
      emails: [],
    },
    status,
    queued_at: iso(60 * (index + 1)),
    scheduled_at: status === "queued" ? iso(-30) : "",
    attempts: status === "sent" ? 1 : status === "retry" ? 2 : 0,
    max_attempts: 3,
    next_attempt_at: status === "retry" ? iso(-10) : status === "queued" ? iso(-30) : "",
    last_error: status === "retry" ? "Provider returned 429" : "",
    last_attempt_at: status === "queued" ? "" : iso(20),
    completed_at: status === "sent" ? iso(20) : "",
  });
  if (route === "admin/email") {
    if (!requires("notifications:write")) return;
    return ok(response, {
      revision: "rev-email-5",
      generated_at: iso(0),
      quota: { daily_limit: 25, queued_24h: 3, queue_limit: 500 },
      jobs: [
        emailJob("queued", "Maintenance on Saturday", 0),
        emailJob("retry", "Your export is ready", 1),
        emailJob("sent", "Welcome to Quantify Terminal", 2),
      ],
    });
  }
  if (route === "admin/email/enqueue") {
    if (!requires("notifications:write")) return;
    return ok(response, {
      revision: "rev-email-6",
      job: emailJob("queued", String(json.subject ?? "Queued email"), 3),
      event: { id: randomUUID(), event_type: "notification.email_queued" },
      replayed: false,
      legacy_mirrored: true,
    });
  }
  if (route === "admin/configuration") {
    if (!requires("configuration:read")) return;
    return ok(response, {
      generated_at: iso(0),
      environment: "production",
      cors: { allowed_origin_count: 2, wildcard_allowed: false },
      limits: {
        max_body_bytes: 16384,
        upstream_timeout_seconds: 12,
        idempotency_ttl_seconds: 86400,
        reservation_lease_seconds: 180,
        email_worker_batch_limit: 5,
        artifact_worker_batch_limit: 2,
        deletion_worker_batch_limit: 1,
        signed_download_ttl_seconds: 900,
      },
      features: {
        email_worker_enabled: true,
        artifact_worker_enabled: false,
        deletion_worker_enabled: false,
        signed_downloads_enabled: false,
        account_export_encryption_configured: true,
        private_artifact_storage_configured: true,
        legacy_role_source_configured: true,
        break_glass_owner_count: 1,
        legacy_bootstrap_admin_count: 1,
      },
    });
  }
  if (route === "admin/credentials") {
    if (!requires("credentials:read-status")) return;
    return ok(response, {
      generated_at: iso(0),
      credentials: [
        {
          name: "azure_sql_connection_string",
          configured: true,
          secret: true,
          rotation: "source-locked",
        },
        {
          name: "azure_auth_jwt_secret",
          configured: true,
          secret: true,
          rotation: "source-locked",
        },
        { name: "azure_storage", configured: true, secret: true, rotation: "source-locked" },
        { name: "brevo_api_key", configured: true, secret: true, rotation: "source-locked" },
        { name: "brevo_sender_email", configured: true, secret: false, rotation: "source-locked" },
        {
          name: "account_export_encryption_key",
          configured: true,
          secret: true,
          rotation: "source-locked",
        },
        { name: "release_signing_key", configured: false, secret: true, rotation: "source-locked" },
      ],
    });
  }
  if (route === "admin/secrets") {
    if (!requires("secrets:read")) return;
    return ok(response, secretsDocument());
  }
  const secretWrite = route.match(/^admin\/secrets\/([A-Za-z0-9_]{1,80})(?:\/(revoke|restore))?$/u);
  if (secretWrite) {
    const slot = SECRET_CATALOGUE.find((entry) => entry.slot === secretWrite[1]);
    if (!slot) return fail(response, 404, "not_found", "No such credential.");
    if (!requires("secrets:write")) return;
    if (method !== "POST") return fail(response, 405, "method_not_allowed", "POST only.");
    const action = secretWrite[2] ?? "set";
    if (action === "restore") {
      const prior = secretHistory.get(slot.slot);
      if (!prior) return fail(response, 404, "not_found", "Nothing is kept for this credential.");
      secretStore.set(slot.slot, prior);
      secretHistory.delete(slot.slot);
      return ok(response, secretWriteReceipt(slot, "restore"));
    }
    const existing = secretStore.get(slot.slot) ?? [];
    if (action === "revoke") {
      if (existing.length > 0) secretHistory.set(slot.slot, existing);
      secretStore.set(slot.slot, []);
      return ok(response, secretWriteReceipt(slot, "revoke"));
    }
    const value = String(json.value ?? "");
    if (!value.trim()) {
      return fail(response, 400, "empty_value_rejected", "A credential value is required.");
    }
    // The mock never keeps the value: it stores what the real service stores about one.
    const appended = json.mode === "append" && slot.kind === "multi";
    if (existing.length > 0) secretHistory.set(slot.slot, existing);
    const kept = appended ? existing : [];
    secretStore.set(slot.slot, [
      ...kept,
      {
        fingerprint: fabricatedFingerprint(slot.slot, kept.length + Date.now()),
        prefix: slot.prefixes.find((prefix) => value.startsWith(prefix)) ?? "",
        length: value.length,
        position: kept.length,
        set_by: userId,
        set_at: iso(0),
        verification: { state: "unverified", checked_at: null },
      },
    ]);
    return ok(response, secretWriteReceipt(slot, appended ? "append" : "set"));
  }
  // ---- discount codes ------------------------------------------------------------
  if (route === "admin/coupons" && method === "GET") {
    if (!requires("coupons:read")) return;
    const list = [...couponStore.values()].reverse().map(couponView);
    return ok(response, { coupons: list, generated_at: iso(0) });
  }
  if (route === "admin/coupons/create" && method === "POST") {
    if (!requires("coupons:write")) return;
    const code = String(json.code ?? "").toUpperCase();
    const unknown = Object.keys(json).filter(
      (key) => key !== "code" && !COUPON_FIELDS.includes(key),
    );
    if (!/^[A-Z0-9-]{3,32}$/u.test(code) || unknown.length > 0) {
      const fields: Record<string, string> = Object.fromEntries(
        unknown.map((key) => [key, "not a field this route takes"]),
      );
      if (!/^[A-Z0-9-]{3,32}$/u.test(code)) fields.code = "3 to 32 letters, digits or dashes";
      return fail(response, 400, "malformed_request", "Some fields are not valid.", { fields });
    }
    if (couponStore.has(code)) {
      return fail(response, 409, "billing_conflict", "That code already exists.", {
        reason: "code_taken",
      });
    }
    const entry: MockCoupon = {
      code,
      description: String(json.description ?? ""),
      kind: json.kind === "amount" ? "amount" : "percent",
      percent_off: typeof json.percent_off === "number" ? json.percent_off : null,
      amount_off: typeof json.amount_off === "number" ? json.amount_off : null,
      currency: typeof json.currency === "string" ? json.currency : null,
      plans: Array.isArray(json.plans) ? json.plans.map(String) : ["pro"],
      intervals: Array.isArray(json.intervals) ? json.intervals.map(String) : ["monthly"],
      duration: json.duration === "forever" ? "forever" : "cycles",
      cycles: typeof json.cycles === "number" ? json.cycles : null,
      starts_at: typeof json.starts_at === "string" ? json.starts_at : null,
      expires_at: typeof json.expires_at === "string" ? json.expires_at : null,
      max_redemptions: typeof json.max_redemptions === "number" ? json.max_redemptions : null,
      max_per_account: typeof json.max_per_account === "number" ? json.max_per_account : 1,
      redeemed: 0,
      held: 0,
      active: json.active !== false,
      razorpay_offer_id: String(json.razorpay_offer_id ?? ""),
      terms_locked: false,
      version: 1,
      created_at: iso(0),
      updated_at: iso(0),
    };
    couponStore.set(code, entry);
    return ok(response, { coupon: couponView(entry), audited: true });
  }
  const couponUpdate = route.match(/^admin\/coupons\/([A-Z0-9-]{3,32})\/update$/u);
  if (couponUpdate && method === "POST") {
    if (!requires("coupons:write")) return;
    const entry = couponStore.get(couponUpdate[1]!);
    if (!entry) return fail(response, 404, "not_found", "No such discount code.");
    if (json.expected_version !== entry.version) {
      return fail(response, 409, "revision_conflict", "The code changed since it was read.");
    }
    const fields: Record<string, string> = {};
    for (const key of Object.keys(json)) {
      if (key === "expected_version") continue;
      if (!COUPON_FIELDS.includes(key)) fields[key] = "not a field this route takes";
      else if (entry.terms_locked && COUPON_TERMS.includes(key)) {
        fields[key] = "fixed once the code has been used in a checkout; make a new code";
      }
    }
    if (Object.keys(fields).length > 0) {
      return fail(response, 400, "malformed_request", "Some fields are not valid.", { fields });
    }
    const changes = Object.fromEntries(
      Object.entries(json).filter(([key]) => key !== "expected_version"),
    );
    const updated: MockCoupon = {
      ...entry,
      ...changes,
      version: entry.version + 1,
      updated_at: iso(0),
    };
    couponStore.set(entry.code, updated);
    return ok(response, { coupon: couponView(updated), audited: true });
  }
  const couponRedemptionsRead = route.match(/^admin\/coupons\/([A-Z0-9-]{3,32})\/redemptions$/u);
  if (couponRedemptionsRead && method === "GET") {
    if (!requires("coupons:read")) return;
    const entry = couponStore.get(couponRedemptionsRead[1]!);
    if (!entry) return fail(response, 404, "not_found", "No such discount code.");
    return ok(response, {
      coupon: couponView(entry),
      redemptions: couponRedemptions[entry.code] ?? [],
      generated_at: iso(0),
    });
  }
  if (route === "me/billing/coupon/check" && method === "POST") {
    const code = String(json.code ?? "").toUpperCase();
    const currency = typeof json.currency === "string" ? json.currency : "INR";
    const entry = couponStore.get(code);
    const refuse = (refusal: string, extra: Record<string, unknown> = {}) =>
      fail(response, 400, "coupon_refused", "That discount code cannot be used.", {
        refusal,
        reason: "That discount code cannot be used.",
        ...extra,
      });
    if (!entry) return refuse("unknown");
    const status = couponStatus(entry);
    if (status === "inactive") return refuse("inactive");
    if (status === "scheduled") return refuse("not_started", { starts_at: entry.starts_at });
    if (status === "expired") return refuse("expired");
    if (status === "used_up") return refuse("used_up");
    if (entry.kind === "amount" && entry.currency !== currency) {
      return refuse("currency", { currency });
    }
    const quotes = entry.plans.flatMap((plan) =>
      entry.intervals.map((interval) => {
        const amount = MOCK_LIST_PRICES[`${plan}/${interval}/${currency}`] ?? 0;
        const discount =
          entry.kind === "percent"
            ? Math.round((amount * (entry.percent_off ?? 0)) / 100)
            : Math.min(amount, entry.amount_off ?? 0);
        return {
          plan,
          interval,
          currency,
          amount,
          discount,
          discounted_amount: amount - discount,
          cycles: entry.duration === "cycles" ? entry.cycles : null,
        };
      }),
    );
    const { description, kind, percent_off, amount_off, duration, cycles, plans, intervals } =
      entry;
    return ok(response, {
      coupon: {
        code: entry.code,
        description,
        kind,
        percent_off,
        amount_off,
        currency: entry.currency,
        duration,
        cycles,
        plans,
        intervals,
      },
      quotes,
      checks_left: 9,
    });
  }
  // ---- broker connections ----------------------------------------------------------
  //
  // Fabricated fingerprints only. No value is stored here and none is derivable from what
  // is — the same property the real store has, so a page that renders against this renders
  // against production.
  if (route === "me/brokers" && method === "GET") {
    const halted = tradingState(userId).halted;
    const haltReason = tradingState(userId).haltReason.split(/\s+/u).filter(Boolean).join(" ");
    return ok(response, {
      // user_id is stripped, not filtered out afterwards: the real route returns
      // `broker_vault.public_view`, which is an allowlist, and the console's schema is
      // `.strict()` — so a mock that returns one extra field fails the parse exactly the way
      // production would. That is the point of keeping the shapes identical.
      // Each connection the kill switch switched off carries the halt that did it, even after
      // the account's halt lifts; the account's own reason is null unless it is halted.
      connections: brokerConnections
        .filter((row) => row.user_id === userId)
        .map((row) => {
          const view = publicBrokerView(row);
          return { ...view, halt_reason: view.trading_halted ? haltReason || null : null };
        }),
      implemented_brokers: ["alpaca", "upstox"],
      encryption_configured: process.env.MOCK_BROKER_ENCRYPTION !== "unconfigured",
      trading_halted: halted,
      halted_at: halted ? tradingState(userId).haltedAt : null,
      halt_reason: halted ? haltReason || null : null,
    });
  }
  // Deliberately `me/brokers/create`, matching the service's route table. An earlier version
  // of this mock answered POST on the bare `me/brokers` too, and that leniency hid a console
  // that was posting creates to a GET-only route in production.
  if (route === "me/brokers/create" && method === "POST") {
    const broker = String(json.broker ?? "");
    if (!["alpaca", "upstox"].includes(broker)) {
      return fail(response, 400, "malformed_request", "no adapter; available: alpaca, upstox");
    }
    const primary = String(json.passphrase ?? json.api_key ?? json.secret_key ?? "");
    if (!primary) return fail(response, 400, "malformed_request", "credentials are required");
    const created = {
      id: randomUUID(),
      user_id: userId,
      broker,
      name: String(json.name ?? broker),
      account_reference: "",
      paper: json.paper !== false,
      is_active: true,
      credential_fingerprint: createHash("sha256").update(primary).digest("hex").slice(0, 12),
      credential_last_four: primary.length >= 12 ? primary.slice(-4) : "",
      last_test_at: null as string | null,
      last_test_success: false,
      // A new connection cannot trade until it has been tested, which is what the service
      // does: `record_broker_test_result` is what turns this on.
      trading_enabled: false,
      halted_at: null as string | null,
      last_error: "",
      created_at: iso(0),
      updated_at: iso(0),
    };
    brokerConnections.unshift(created);
    return ok(response, { connection: publicBrokerView(created) });
  }
  // ---- the live-order gates ----------------------------------------------------------
  //
  // Before the `me/brokers/{connection_id}` shapes below, as `broker_routes.route_target` is
  // checked first on the service: `kill-switch`, `trading` and `authorisations` would
  // otherwise read as connection ids.
  if (route === "me/brokers/kill-switch" && method === "POST") {
    // The halt comes first and the body is never a reason to refuse: no step-up, no key
    // required. A key that is sent is honoured, and a retried press replays the first answer.
    const now = iso(0);
    const state = tradingState(userId);
    const alreadyHalted = state.halted;
    // Every press is the person's latest word; a resume already testing a broker must not
    // undo it, which the service tells apart by this count.
    state.generation += 1;
    // Every press records its own reason, even an empty one (`halt_broker_trading`).
    state.haltReason = String(json.reason ?? "")
      .split(/\s+/u)
      .filter(Boolean)
      .join(" ")
      .slice(0, 200);
    if (!alreadyHalted) {
      state.halted = true;
      state.haltedAt = now;
    }
    const mine = brokerConnections.filter((row) => row.user_id === userId);
    let switchedOff = 0;
    for (const row of mine) {
      if (row.trading_enabled) switchedOff += 1;
      row.trading_enabled = false;
      row.halted_at = row.halted_at ?? now;
    }
    let revoked = 0;
    for (const row of standingAuthorisations) {
      if (row.user_id === userId && !row.revoked_at) {
        row.revoked_at = now;
        row.revoke_reason = "kill switch";
        revoked += 1;
      }
    }
    const key = String(request.headers["idempotency-key"] ?? "").trim();
    const replayKey = SAFE_TOKEN.test(key) ? `${userId}|${key}` : "";
    const replay = replayKey ? killSwitchReplays.get(replayKey) : undefined;
    if (replay) return ok(response, { ...replay, trading_halted: true, replayed: true });

    let cancelled = 0;
    let complete = true;
    const connections = mine.map((row) => {
      const cancels: Array<Record<string, unknown>> = [];
      const record = (order: Partial<MockWorkingOrder>, outcome: string, message: string) =>
        cancels.push({
          connection_id: row.id,
          broker_order_id: order.broker_order_id ?? "",
          client_order_id: order.client_order_id ?? "",
          symbol: order.symbol ?? "",
          outcome,
          broker_status: order.status ?? "",
          broker_message: message.slice(0, 400),
          requested_at: now,
          recorded: true,
        });
      if (process.env.MOCK_BROKER_SWEEP === "unreachable") {
        record({}, "unreachable", "Working orders could not be listed: the broker did not answer.");
        complete = false;
        return {
          connection_id: row.id,
          broker: row.broker,
          paper: row.paper,
          trading_enabled: false,
          working_orders: 0,
          cancels,
          record_failures: [],
          complete: false,
          in_flight: [],
        };
      }
      const working = workingOrders.get(row.id) ?? [];
      const workingCount = working.length;
      for (const order of [...working]) {
        if (!order.cancellable) {
          record(order, "already_cancelling", "The broker is already cancelling this order.");
          continue;
        }
        record(order, "cancel_requested", "");
        working.splice(working.indexOf(order), 1);
        cancelled += 1;
      }
      return {
        connection_id: row.id,
        broker: row.broker,
        paper: row.paper,
        trading_enabled: false,
        working_orders: workingCount,
        cancels,
        record_failures: [],
        complete: true,
        in_flight: [],
      };
    });
    const payload = {
      trading_halted: true,
      halted_at: state.haltedAt,
      already_halted: alreadyHalted,
      connections_switched_off: switchedOff,
      authorisations_revoked: revoked,
      cancelled,
      in_flight: 0,
      in_flight_known: true,
      complete,
      connections,
    };
    if (replayKey) killSwitchReplays.set(replayKey, payload);
    return ok(response, payload);
  }
  if (route === "me/brokers/trading/resume" && method === "POST") {
    const unknown = unknownFields(json, ["connection_id", "scope", "step_up"]);
    if (unknown)
      return fail(response, 400, "malformed_request", MALFORMED, { unknown_fields: unknown });
    const scope = String(json.scope ?? "connection")
      .trim()
      .toLowerCase();
    if (scope !== "connection" && scope !== "account") {
      return fail(response, 400, "malformed_request", MALFORMED, {
        scope: ["connection", "account"],
      });
    }
    const connectionId = String(json.connection_id ?? "").trim();
    if (scope === "connection" && !connectionId) {
      return fail(response, 400, "malformed_request", MALFORMED, { connection_id: "required" });
    }
    // Checked before the broker is called, spent only when trading actually comes back.
    if (!requireStepUp(response, userId, sessionToken, json.step_up, "resume", false)) return;
    const state = tradingState(userId);
    const mine = brokerConnections.filter((row) => row.user_id === userId);
    // A kill-switch press made while this resume runs is the person's latest word: nothing is
    // turned back on, and the answer says so (`_resume_conflict`).
    const conflict = () =>
      ok(response, {
        resumed: false,
        reason: "kill_switch_pressed_during_resume",
        scope,
        trading_halted: true,
        message:
          "The kill switch was pressed during the resume, so trading stays off. Resume again when you are ready.",
      });
    if (scope === "account") {
      requireStepUp(response, userId, sessionToken, json.step_up, "resume", true);
      if (process.env.MOCK_RESUME_CONFLICT === "1") return conflict();
      state.halted = false;
      state.haltedAt = null;
      return ok(response, {
        resumed: true,
        reason: null,
        scope: "account",
        trading_halted: false,
        connections_still_halted: mine.filter((row) => row.halted_at).length,
      });
    }
    const row = mine.find((item) => item.id === connectionId);
    if (!row) return fail(response, 404, "not_found", "No such route.", { connection: "unknown" });
    // The test is made now, at the broker; a failure leaves the connection off and spends
    // nothing. MOCK_BROKER_TEST=reject exercises it.
    row.last_test_at = iso(0);
    if (process.env.MOCK_BROKER_TEST === "reject") {
      row.last_test_success = false;
      row.trading_enabled = false;
      row.last_error = "The broker rejected these credentials.";
      // The grant is not spent: the person can try again without the password.
      return ok(response, {
        resumed: false,
        reason: "broker_test_failed",
        scope,
        message: row.last_error,
        trading_halted: state.halted,
      });
    }
    row.last_test_success = true;
    row.last_error = "";
    requireStepUp(response, userId, sessionToken, json.step_up, "resume", true);
    if (process.env.MOCK_RESUME_CONFLICT === "1") return conflict();
    row.halted_at = null;
    row.trading_enabled = true;
    const still = mine.filter((item) => item.halted_at).length;
    if (still === 0) {
      state.halted = false;
      state.haltedAt = null;
    }
    return ok(response, {
      resumed: true,
      reason: null,
      scope: "connection",
      message: "Connected.",
      trading_halted: state.halted,
      connections_still_halted: still,
      connection: publicBrokerView(row),
    });
  }
  if (route === "me/brokers/authorisations" && method === "GET") {
    return ok(response, {
      authorisations: standingAuthorisations
        .filter((row) => row.user_id === userId)
        .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
        .slice(0, 50)
        .map(authorisationView),
    });
  }
  if (route === "me/brokers/authorisations/create" && method === "POST") {
    const unknown = unknownFields(json, [
      "connection_id",
      "account",
      "strategy",
      "max_order_value",
      "max_orders",
      "expires_at",
      "typed_confirmation",
      "step_up",
    ]);
    if (unknown)
      return fail(response, 400, "malformed_request", MALFORMED, { unknown_fields: unknown });
    if (tradingState(userId).halted) {
      return fail(
        response,
        423,
        "trading_halted",
        "Trading is switched off for this account. Turn it back on after a fresh connection test before placing an order.",
        { trading: "switched off for this account" },
      );
    }
    if (!requireStepUp(response, userId, sessionToken, json.step_up, "arm", false)) return;
    const row = brokerConnections.find(
      (item) => item.id === String(json.connection_id ?? "").trim() && item.user_id === userId,
    );
    if (!row) return fail(response, 404, "not_found", "No such route.", { connection: "unknown" });
    if (row.paper) {
      return fail(response, 400, "malformed_request", MALFORMED, {
        connection: "a paper connection needs no authorisation",
      });
    }
    if (row.halted_at) {
      return fail(
        response,
        423,
        "trading_halted",
        "Trading is switched off for this account. Turn it back on after a fresh connection test before placing an order.",
        { connection: "switched off by the kill switch; resume this connection" },
      );
    }
    if (!row.trading_enabled || !row.last_test_success) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          connection: row.trading_enabled
            ? "test this connection before placing an order"
            : "trading is switched off for this connection",
        },
      );
    }
    const strategy = String(json.strategy ?? "")
      .split(/\s+/u)
      .filter(Boolean)
      .join(" ");
    if (!strategy || strategy.length > 120) {
      return fail(response, 400, "malformed_request", MALFORMED, {
        strategy: "required, at most 120 characters",
      });
    }
    if (!row.account_reference || String(json.account ?? "").trim() !== row.account_reference) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          account: "name the account this connection trades in",
        },
      );
    }
    if (normalisedText(json.typed_confirmation) !== `AUTHORISE ${strategy}`.toUpperCase()) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          typed_confirmation:
            "does not match; type the authorisation phrase for this strategy to arm it",
        },
      );
    }
    const ceiling = Number(json.max_order_value);
    if (json.max_order_value === undefined || json.max_order_value === null || !(ceiling > 0)) {
      return fail(response, 400, "malformed_request", MALFORMED, { max_order_value: "required" });
    }
    if (ceiling > DEFAULT_MAX_ORDER_VALUE) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          max_order_value: `above this connection's per-order limit of ${DEFAULT_MAX_ORDER_VALUE}`,
        },
      );
    }
    const maxOrders = json.max_orders;
    if (typeof maxOrders !== "number" || !Number.isInteger(maxOrders) || maxOrders < 1) {
      return fail(response, 400, "malformed_request", MALFORMED, {
        max_orders: "expected a whole number of at least 1",
      });
    }
    if (maxOrders > DEFAULT_MAX_ORDERS_PER_DAY) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          max_orders: `above this connection's ${DEFAULT_MAX_ORDERS_PER_DAY} orders a day`,
        },
      );
    }
    const rawExpiry = String(json.expires_at ?? "").trim();
    const expiresMs = Date.parse(rawExpiry);
    if (Number.isNaN(expiresMs)) {
      return fail(response, 400, "malformed_request", MALFORMED, {
        expires_at: "expected an ISO 8601 instant",
      });
    }
    if (!/(Z|[+-]\d{2}:?\d{2})$/u.test(rawExpiry)) {
      return fail(response, 400, "malformed_request", MALFORMED, {
        expires_at: "needs a time zone",
      });
    }
    if (expiresMs <= Date.now()) {
      return fail(response, 400, "malformed_request", MALFORMED, {
        expires_at: "has already passed",
      });
    }
    if (expiresMs > Date.now() + 24 * 3_600_000) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          expires_at: "an authorisation ends within 24 hours",
        },
      );
    }
    requireStepUp(response, userId, sessionToken, json.step_up, "arm", true);
    const created: MockAuthorisation = {
      id: randomUUID(),
      user_id: userId,
      connection_id: row.id,
      account_reference: row.account_reference,
      broker: row.broker,
      strategy,
      max_order_value: ceiling,
      max_orders: maxOrders,
      used_orders: 0,
      expires_at: new Date(expiresMs).toISOString().replace(/\.\d{3}Z$/u, "Z"),
      created_at: iso(0),
      revoked_at: null,
      revoke_reason: "",
    };
    standingAuthorisations.unshift(created);
    return ok(response, { authorisation: authorisationView(created) });
  }
  const authorisationRevokeMatch = route.match(/^me\/brokers\/authorisations\/([^/]+)\/revoke$/u);
  if (authorisationRevokeMatch && method === "POST") {
    const unknown = unknownFields(json, ["reason"]);
    if (unknown)
      return fail(response, 400, "malformed_request", MALFORMED, { unknown_fields: unknown });
    const row = standingAuthorisations.find(
      (item) => item.id === authorisationRevokeMatch[1] && item.user_id === userId,
    );
    if (!row)
      return fail(response, 404, "not_found", "No such route.", { authorisation: "unknown" });
    // Revoking one already revoked changes nothing.
    if (!row.revoked_at) {
      row.revoked_at = iso(0);
      row.revoke_reason =
        String(json.reason ?? "")
          .split(/\s+/u)
          .filter(Boolean)
          .join(" ")
          .slice(0, 200) || "revoked by the account holder";
    }
    return ok(response, { authorisation: authorisationView(row) });
  }
  if (route === "me/brokers/orders/preview" && method === "POST") {
    const unknown = unknownFields(json, ORDER_FIELDS);
    if (unknown)
      return fail(response, 400, "malformed_request", MALFORMED, { unknown_fields: unknown });
    const row = brokerConnections.find(
      (item) => item.id === String(json.connection_id ?? "").trim() && item.user_id === userId,
    );
    if (!row) return fail(response, 404, "not_found", "No such route.", { connection: "unknown" });
    const checked = validatedOrder(json);
    if ("error" in checked) {
      return fail(response, 400, "malformed_request", MALFORMED, { order: checked.error });
    }
    const limitOrder = checked.orderType === "limit" || checked.orderType === "stop_limit";
    const declared = Number(json.estimated_value);
    const estimated = limitOrder
      ? checked.limitPrice * checked.quantity
      : json.estimated_value === undefined || json.estimated_value === null
        ? null
        : declared;
    const halted = tradingState(userId).halted || Boolean(row.halted_at);
    // No phrase and no token: a program read the phrase off this response and echoed it with
    // nobody typing. It says a confirmation is needed, its form, and that a step-up is.
    return ok(response, {
      preview: {
        connection_id: row.id,
        broker: row.broker,
        paper: row.paper,
        symbol: checked.symbol,
        side: checked.side,
        quantity: checked.quantity,
        time_in_force: checked.timeInForce,
        product: "",
        estimated_value: estimated,
        valued_at_broker_price: !limitOrder,
        max_order_value: DEFAULT_MAX_ORDER_VALUE,
        within_limit: estimated !== null && estimated <= DEFAULT_MAX_ORDER_VALUE,
        ready: !halted && row.trading_enabled && row.last_test_success,
        trading_halted: halted,
        account: row.account_reference,
        confirmation_required: !row.paper,
        typed_confirmation_format: row.paper ? null : "SIDE QUANTITY SYMBOL",
        step_up_required: !row.paper,
        typed_confirmation: null,
        confirmation: null,
      },
    });
  }
  if (route === "me/brokers/orders/confirm" && method === "POST") {
    const unknown = unknownFields(json, [
      ...ORDER_FIELDS.filter((field) => field !== "confirmation"),
      "account",
      "typed_confirmation",
      "strategy",
      "step_up",
    ]);
    if (unknown)
      return fail(response, 400, "malformed_request", MALFORMED, { unknown_fields: unknown });
    const row = brokerConnections.find(
      (item) => item.id === String(json.connection_id ?? "").trim() && item.user_id === userId,
    );
    if (!row) return fail(response, 404, "not_found", "No such route.", { connection: "unknown" });
    if (row.paper) {
      return fail(response, 400, "malformed_request", MALFORMED, {
        connection: "a paper order needs no confirmation",
      });
    }
    const haltedMessage =
      "Trading is switched off for this account. Turn it back on after a fresh connection test before placing an order.";
    if (tradingState(userId).halted) {
      return fail(response, 423, "trading_halted", haltedMessage, {
        trading: "switched off for this account",
      });
    }
    const typed = json.typed_confirmation;
    const standingId = String(json.standing_authorisation_id ?? "").trim();
    const hasTyped = typed !== undefined && typed !== null && String(typed).trim() !== "";
    if (hasTyped === Boolean(standingId)) {
      return fail(response, 400, "malformed_request", MALFORMED, {
        confirmation: "send either typed_confirmation or standing_authorisation_id, not both",
      });
    }
    const checked = validatedOrder(json);
    if ("error" in checked) {
      return fail(response, 400, "malformed_request", MALFORMED, { order: checked.error });
    }
    const clientOrderId = String(json.client_order_id ?? "").trim();
    if (!clientOrderId || clientOrderId.length > 80) {
      return fail(response, 400, "malformed_request", MALFORMED, { client_order_id: "required" });
    }
    if (row.halted_at) {
      return fail(response, 423, "trading_halted", haltedMessage, {
        connection: "switched off by the kill switch; resume this connection",
      });
    }
    if (!row.trading_enabled || !row.last_test_success) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          connection: row.trading_enabled
            ? "test this connection before placing an order"
            : "trading is switched off for this connection",
        },
      );
    }
    // Before anything is compared: without a step-up nothing about the order is worth saying.
    // The grant is for this connection; one of its five uses is spent when the token is minted.
    if (
      hasTyped &&
      !requireStepUp(response, userId, sessionToken, json.step_up, "confirm", false, row.id)
    ) {
      return;
    }
    const declared =
      json.estimated_value === undefined || json.estimated_value === null
        ? null
        : Number(json.estimated_value);
    const valued = liveOrderValue(checked, declared, !hasTyped);
    if ("refusal" in valued) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          order: valued.refusal,
        },
      );
    }
    const estimated = valued.value;
    if (estimated > DEFAULT_MAX_ORDER_VALUE) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          order: `above this connection's per-order limit of ${DEFAULT_MAX_ORDER_VALUE}`,
        },
      );
    }
    if (!row.account_reference) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          account: "test this connection so the account it trades in is known",
        },
      );
    }
    if (String(json.account ?? "").trim() !== row.account_reference) {
      return fail(
        response,
        403,
        "forbidden",
        "This account is not permitted to perform that action.",
        {
          account:
            "this confirmation names a different account from the one this connection trades in",
        },
      );
    }
    let basis = "typed";
    if (hasTyped) {
      if (normalisedText(typed) !== typedPhrase(checked.side, checked.quantity, checked.symbol)) {
        return fail(
          response,
          403,
          "forbidden",
          "This account is not permitted to perform that action.",
          {
            typed_confirmation: "does not match this order; type its side, quantity and symbol",
          },
        );
      }
    } else {
      const strategy = String(json.strategy ?? "").trim();
      if (!strategy) {
        return fail(response, 400, "malformed_request", MALFORMED, {
          strategy: "required with a standing authorisation",
        });
      }
      const authorisation = standingAuthorisations.find(
        (item) => item.id === standingId && item.user_id === userId,
      );
      const view = authorisation ? authorisationView(authorisation) : null;
      const reason = !authorisation
        ? "No standing authorisation with that id is armed on this account."
        : view?.state === "revoked"
          ? `The standing authorisation ${standingId} was revoked.`
          : view?.state === "expired"
            ? `The standing authorisation ${standingId} has expired.`
            : authorisation.connection_id !== row.id
              ? `The standing authorisation ${standingId} is for another connection.`
              : normalisedText(strategy) !== normalisedText(authorisation.strategy)
                ? `The standing authorisation ${standingId} is for ${authorisation.strategy}, not ${strategy}.`
                : estimated > authorisation.max_order_value
                  ? `This order's value of ${estimated.toFixed(2)} is above the authorised ceiling of ${authorisation.max_order_value.toFixed(2)} an order.`
                  : view?.state === "used"
                    ? `The standing authorisation ${standingId} allowed ${authorisation.max_orders} orders, and all are used.`
                    : "";
      if (reason) {
        return fail(
          response,
          403,
          "forbidden",
          "This account is not permitted to perform that action.",
          {
            standing_authorisation: reason,
          },
        );
      }
      basis = "standing";
    }
    if (basis === "typed") {
      requireStepUp(response, userId, sessionToken, json.step_up, "confirm", true, row.id);
    }
    return ok(response, {
      confirmed: {
        // A fabricated token: the mock has no order route to spend it on.
        confirmation: `mock-confirmation-${randomBytes(16).toString("base64url")}`,
        basis,
        account: row.account_reference,
        connection_id: row.id,
        client_order_id: clientOrderId,
        standing_authorisation_id: standingId || null,
        symbol: checked.symbol,
        side: checked.side,
        quantity: checked.quantity,
        time_in_force: checked.timeInForce,
        product: "",
        estimated_value: estimated,
        expires_at: new Date(Date.now() + 120_000).toISOString().replace(/\.\d{3}Z$/u, "Z"),
      },
    });
  }
  if (route.startsWith("me/brokers/") && method === "POST") {
    const [, , connectionId, action] = route.split("/");
    const row = brokerConnections.find(
      (item) => item.id === connectionId && item.user_id === userId,
    );
    if (!row) return fail(response, 404, "not_found", "No such broker connection.");
    if (action === "delete") {
      brokerConnections.splice(brokerConnections.indexOf(row), 1);
      return ok(response, { deleted: true });
    }
    if (action === "test") {
      // MOCK_BROKER_TEST=reject exercises the "broker said no" branch, which is a
      // successful request with a negative answer rather than an error.
      const halted = () => tradingState(userId).halted || Boolean(row.halted_at);
      if (process.env.MOCK_BROKER_TEST === "reject") {
        row.last_test_success = false;
        row.last_test_at = iso(0);
        row.trading_enabled = false;
        row.last_error = "The broker rejected these credentials.";
        return ok(response, { ok: false, message: row.last_error, trading_halted: halted() });
      }
      row.last_test_success = true;
      row.last_test_at = iso(0);
      // While the kill switch holds, a pass records the result and leaves trading off: turning
      // it back on is `trading/resume`, with the password.
      row.trading_enabled = !halted();
      row.last_error = "";
      row.account_reference = row.broker === "upstox" ? "UP1234" : "PA3XYZ";
      seedWorkingOrders(row.id);
      return ok(response, {
        ok: true,
        message: "Connected.",
        trading_halted: halted(),
        connection: publicBrokerView(row),
      });
    }
    return fail(response, 404, "not_found", `No route for ${method} ${route}.`);
  }

  // ---- overnight -------------------------------------------------------------------
  if (route === "me/overnight" && method === "GET") {
    const mine = overnightBriefs
      .filter((row) => row.user_id === userId)
      .sort((a, b) => b.brief.date.localeCompare(a.brief.date))
      .slice(0, 30);
    return ok(response, { mornings: mine.map(overnightSummary), keep: 30 });
  }
  const overnightRead = /^me\/overnight\/(\d{4}-\d{2}-\d{2})$/u.exec(route);
  if (overnightRead && method === "GET") {
    const row = overnightBriefs.find(
      (candidate) => candidate.user_id === userId && candidate.brief.date === overnightRead[1],
    );
    if (!row) return fail(response, 404, "not_found", "No brief for that morning.");
    return ok(response, { date: row.brief.date, received_at: row.received_at, brief: row.brief });
  }
  const overnightWrite = /^me\/overnight\/(\d{4}-\d{2}-\d{2})\/update$/u.exec(route);
  if (overnightWrite && method === "POST") {
    // The service checks every field; the mock checks what the page relies on and keeps the
    // same thirty-morning ceiling.
    const brief = json.brief as ReturnType<typeof overnightBrief> | undefined;
    if (!brief || brief.schema_version !== 1 || brief.date !== overnightWrite[1]) {
      return fail(response, 400, "malformed_request", "The brief's date and schema must match.");
    }
    const existing = overnightBriefs.findIndex(
      (row) => row.user_id === userId && row.brief.date === brief.date,
    );
    const stored = { user_id: userId, received_at: iso(0), brief };
    if (existing >= 0) overnightBriefs.splice(existing, 1, stored);
    else overnightBriefs.push(stored);
    const mine = overnightBriefs
      .filter((row) => row.user_id === userId)
      .sort((a, b) => b.brief.date.localeCompare(a.brief.date));
    for (const old of mine.slice(30)) overnightBriefs.splice(overnightBriefs.indexOf(old), 1);
    return ok(response, {
      date: brief.date,
      received_at: stored.received_at,
      stored_bytes: JSON.stringify(brief).length,
    });
  }

  // ---- portfolios ------------------------------------------------------------------
  //
  // Models the three rules the service enforces, because a mock that did not would let a
  // page pass here and fail in production: exactly one default, the last book is never
  // closed, and a book holding anything is never closed.
  if (route === "me/portfolios" && method === "GET") {
    return ok(response, {
      portfolios: portfolios.filter((row) => row.user_id === userId).map(publicPortfolioView),
      max_portfolios: 100,
    });
  }
  if (route === "me/portfolios/create" && method === "POST") {
    const name = String(json.name ?? "").trim();
    if (!name) return fail(response, 400, "malformed_request", "A portfolio needs a name.");
    const mine = portfolios.filter((row) => row.user_id === userId);
    if (mine.some((row) => row.name === name)) {
      return fail(response, 403, "forbidden", "That name is already used by another portfolio.");
    }
    const startingCash = Number(json.starting_cash ?? 0);
    const created = {
      id: randomUUID(),
      user_id: userId,
      name,
      base_currency: String(json.base_currency ?? "USD"),
      benchmark_symbol: String(json.benchmark_symbol ?? "SPY"),
      starting_cash: startingCash,
      cash_balance: startingCash,
      is_paper: json.is_paper !== false,
      // The first book is the default whatever the request said.
      is_default: Boolean(json.is_default) || mine.length === 0,
      created_at: iso(0),
      updated_at: iso(0),
    };
    if (created.is_default) {
      for (const row of mine) row.is_default = false;
    }
    portfolios.push(created);
    return ok(response, { portfolio: publicPortfolioView(created) }, 201);
  }
  if (route.startsWith("me/portfolios/") && method === "POST") {
    const [, , portfolioId, action] = route.split("/");
    const row = portfolios.find((item) => item.id === portfolioId && item.user_id === userId);
    if (!row) return fail(response, 404, "not_found", "No such portfolio.");
    const mine = portfolios.filter((item) => item.user_id === userId);

    if (action === "update") {
      if (typeof json.name === "string") {
        const name = json.name.trim();
        if (mine.some((item) => item.id !== row.id && item.name === name)) {
          return fail(response, 403, "forbidden", "That name is already used.");
        }
        row.name = name;
      }
      if (typeof json.benchmark_symbol === "string") row.benchmark_symbol = json.benchmark_symbol;
      if (typeof json.base_currency === "string") row.base_currency = json.base_currency;
      if (json.is_paper !== undefined && Boolean(json.is_paper) !== row.is_paper) {
        const contents = portfolioContents[row.id];
        if (contents && (contents.holdings || contents.transactions)) {
          return fail(
            response,
            403,
            "forbidden",
            "This portfolio has trades, so it cannot change between paper and real money.",
          );
        }
        row.is_paper = Boolean(json.is_paper);
      }
      if (json.is_default !== undefined) {
        if (!json.is_default && row.is_default) {
          return fail(
            response,
            403,
            "forbidden",
            "Make another portfolio the default instead of clearing this one.",
          );
        }
        if (json.is_default) {
          for (const item of mine) item.is_default = false;
          row.is_default = true;
        }
      }
      row.updated_at = iso(0);
      return ok(response, { portfolio: publicPortfolioView(row) });
    }

    if (action === "delete") {
      if (mine.length <= 1) {
        return fail(response, 403, "forbidden", "An account keeps at least one portfolio.");
      }
      const contents = portfolioContents[row.id];
      if (contents && (contents.holdings || contents.transactions)) {
        return fail(
          response,
          403,
          "forbidden",
          `This portfolio still holds ${contents.holdings} position(s) and ${contents.transactions} transaction(s).`,
        );
      }
      portfolios.splice(portfolios.indexOf(row), 1);
      const remaining = portfolios.filter((item) => item.user_id === userId);
      if (remaining.length && !remaining.some((item) => item.is_default)) {
        remaining[0]!.is_default = true;
      }
      return ok(response, { portfolios: remaining.map(publicPortfolioView) });
    }
    return fail(response, 404, "not_found", `No route for ${method} ${route}.`);
  }

  if (route === "admin/releases/files" && method === "GET") {
    if (!requires("releases:read-status")) return;
    const files = mockDesktopPlatforms()
      .filter((item) => item.available)
      .map((item) => ({
        version: item.version,
        platform: item.platform,
        file_name: item.file_name,
        object_key: `releases/${item.version}/${item.platform}/${item.file_name}`,
        byte_count: item.byte_count,
        sha256: item.sha256,
        code_signed: item.code_signed,
        min_os: item.min_os,
        attached_at: item.released_at,
        withdrawn: false,
      }));
    return ok(response, {
      files,
      current: Object.fromEntries(files.map((file) => [file.platform, file.version])),
      platforms: [],
      max_byte_count: 8 * 1024 ** 3,
    });
  }
  if (route === "admin/releases") {
    if (!requires("releases:read-status")) return;
    return ok(response, {
      generated_at: iso(0),
      release_management: {
        configured: true,
        publish_enabled: true,
        rollback_enabled: true,
        requires_https_url: true,
        requires_checksum: true,
        requires_server_signature: true,
        status: "console",
      },
    });
  }
  if (route === "admin/audit-events")
    return ok(response, { event: { id: randomUUID() }, replayed: false });

  fail(response, 404, "not_found", `No route for ${method} ${route}.`);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(
    `mock account api listening on http://127.0.0.1:${PORT}/api/v1 (degraded: ${[...DEGRADED].join(", ") || "none"})`,
  );
});
