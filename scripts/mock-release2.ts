/**
 * The mock Account API's state for the routes release 2 added: the market-data service's Data
 * sources (`account_api/data_sources.py` and `market_data_settings.py` on the market-data
 * branch), and the shapes the purchase journey needs (a checkout, its confirmation, the per-account
 * billing a payment changes).
 *
 * Kept beside the mock rather than inside it because the Data sources document is long, and
 * because the console's tests build the same answer from it, so the page they test and the page
 * the mock serves are one shape.
 *
 * MOCK_MARKET_DATA=off answers as an Account API whose market-data service has never been
 * deployed: the settings are the defaults, and nothing has reported (no key status, no streamer,
 * no counts). MOCK_MARKET_DATA=nearly-full puts the streaming budget past its warning line.
 */

export type DataSourcesMode = "on" | "off" | "nearly-full";

export const DATASETS = [
  "quotes",
  "streaming",
  "history",
  "reference",
  "fundamentals",
  "ownership",
  "etfs",
  "funds",
  "bonds",
  "commodities",
  "fx",
  "crypto",
  "indices",
] as const;

export const SOURCE_PLANS = ["pro", "desk", "teams"] as const;

type Freshness = { state: "realtime" | "eod" } | { state: "delayed"; delay_minutes: number };

const DEFAULT_PLAN = {
  name: "Venture",
  api_credits_per_minute: 2584,
  stream_symbols: 2500,
  daily_credit_limit: null as number | null,
  distribution: false,
  markets: [
    {
      market: "US",
      mics: ["XNAS", "XNYS", "ARCX", "XASE", "BATS"],
      freshness: { state: "realtime" } as Freshness,
    },
    {
      market: "EU",
      mics: [
        "XLON",
        "XETR",
        "XFRA",
        "XPAR",
        "XAMS",
        "XBRU",
        "XMIL",
        "XMAD",
        "XSWX",
        "XSTO",
        "XCSE",
        "XHEL",
        "XOSL",
        "XDUB",
        "XLIS",
        "XWBO",
      ],
      freshness: { state: "eod" } as Freshness,
    },
    {
      market: "AU",
      mics: ["XASX"],
      freshness: { state: "eod" } as Freshness,
    },
  ],
  other_markets: { state: "eod" } as Freshness,
  // Whether the vendor serves end-of-day NSE and BSE: off until it says so (2 Dec 2026).
  india_eod: false,
  assets: {
    fx: { state: "realtime" } as Freshness,
    crypto: { state: "realtime" } as Freshness,
    commodities: { state: "delayed", delay_minutes: 15 } as Freshness,
    bonds: { state: "eod" } as Freshness,
    funds: { state: "eod" } as Freshness,
  },
};

const DEFAULT_LIMITS: Record<string, number> = {
  credit_safety_margin: 84,
  streamer_reserve_credits: 300,
  account_credits_per_minute: 600,
  background_percent: 50,
  symbols_per_connection: 500,
  connections_per_account: 2,
  release_grace_seconds: 30,
  snapshot_refresh_seconds: 60,
  nearly_full_percent: 85,
  max_symbols_per_request: 50,
};

/** `_LIMIT_RANGES`, as the service checks them. */
export const LIMIT_RANGES: Record<string, [number, number]> = {
  credit_safety_margin: [0, 5000],
  streamer_reserve_credits: [0, 5000],
  account_credits_per_minute: [100, 100000],
  background_percent: [0, 100],
  symbols_per_connection: [1, 5000],
  connections_per_account: [1, 20],
  release_grace_seconds: [0, 600],
  snapshot_refresh_seconds: [15, 3600],
  nearly_full_percent: [50, 100],
  max_symbols_per_request: [1, 120],
};

type IndexEntry = { vendor_symbol: string; name: string; freshness: Freshness; confirmed: boolean };

/** The vendor carries no indices at all, only ETFs (its support, 2 Dec 2026). */
const DEFAULT_SYMBOLOGY = { indices: {} as Record<string, IndexEntry> };

const EU_MICS = DEFAULT_PLAN.markets[1]!.mics;

/** `market_data_settings.SUGGESTED_PACKS`: the vendor's two market add-ons, to start from. */
export const SUGGESTED_PACKS: Record<string, Omit<Pack, "id" | "entitlement" | "updated_at">> = {
  eu_realtime: {
    name: "Europe real-time",
    description:
      "Live prices for the European exchanges (the vendor's Cboe EU add-on) instead of end of day.",
    unlocks: [
      {
        datasets: ["quotes", "streaming", "history"],
        mics: [...EU_MICS],
        freshness: { state: "realtime" },
      },
    ],
  },
  asx: {
    name: "Australia (ASX)",
    description: "ASX prices (the vendor's ASX add-on) instead of end of day.",
    unlocks: [
      {
        datasets: ["quotes", "streaming", "history"],
        mics: ["XASX"],
        freshness: { state: "realtime" },
      },
    ],
  },
};

type Pack = {
  id: string;
  name: string;
  description: string;
  unlocks: Array<{ datasets: string[]; mics: string[]; freshness?: Freshness }>;
  entitlement: string;
  updated_at?: string;
};

type Settings = {
  plan: typeof DEFAULT_PLAN;
  offering: Record<string, string[]>;
  symbology: typeof DEFAULT_SYMBOLOGY;
  limits: Record<string, number>;
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** One document, as the bucket holds it: the Owner's sections and the packs. */
export class DataSourcesStore {
  revision = 0;
  updatedAt: string | null = null;
  updatedBy: string | null = null;
  settings: Partial<Settings> = {};
  packs: Record<string, Pack> = {};

  /**
   * No pack is seeded, as on the service: `definedPacks` makes some of the suggested ones, for
   * a test or a picture that needs a pack on the page.
   */
  constructor(
    readonly mode: DataSourcesMode,
    definedPacks: readonly string[] = [],
  ) {
    for (const id of definedPacks) {
      const suggestion = SUGGESTED_PACKS[id];
      if (!suggestion) continue;
      this.packs[id] = {
        id,
        ...clone(suggestion),
        entitlement: `data.pack.${id}`,
        updated_at: "2026-12-02T10:00:00Z",
      };
    }
    if (mode !== "off") {
      this.revision = 3;
      this.updatedAt = "2026-12-01T18:00:00Z";
      this.updatedBy = "4c7715ea-9ae3-4abd-b2f7-2d2c9a037d9b";
    }
  }

  effective(): Settings {
    return {
      plan: clone(this.settings.plan ?? DEFAULT_PLAN),
      offering: clone(
        this.settings.offering ??
          Object.fromEntries(DATASETS.map((dataset) => [dataset, [...SOURCE_PLANS]])),
      ),
      symbology: clone(this.settings.symbology ?? DEFAULT_SYMBOLOGY),
      limits: clone(this.settings.limits ?? DEFAULT_LIMITS),
    };
  }

  /**
   * `sold` is the plans catalogue's view of each pack (backend release 2): whether it is marked
   * bought, the add-ons selling it and whether one is on sale.
   */
  overview(
    emailOf: (id: string) => string | null,
    sold: Record<
      string,
      {
        bought_upstream: boolean;
        addons: Array<{ key: string; offered: boolean; bought_upstream: boolean }>;
      }
    > = {},
  ): Record<string, unknown> {
    const settings = this.effective();
    const plan = settings.plan;
    const budget = Math.max(0, plan.api_credits_per_minute - settings.limits.credit_safety_margin!);
    const reported = this.mode !== "off";
    const carried = this.mode === "nearly-full" ? 2214 : 612;
    const peak = this.mode === "nearly-full" ? 2290 : 845;
    const nearly = settings.limits.nearly_full_percent!;
    const percent = Math.round((1000 * carried) / plan.stream_symbols) / 10;
    const peakPercent = Math.round((1000 * peak) / plan.stream_symbols) / 10;
    const state =
      carried >= plan.stream_symbols
        ? "full"
        : Math.max(percent, peakPercent) >= nearly
          ? "nearly_full"
          : "ok";
    const byAccount = reported
      ? [
          { account_id: "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33", requests: 4210 },
          { account_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c55", requests: 2875 },
          { account_id: "4c7715ea-9ae3-4abd-b2f7-2d2c9a037d9b", requests: 1342 },
          { account_id: "8b2d4e61-1c3a-4f5b-8d9e-2a4c6b8d0f11", requests: 96 },
        ].map((row) => ({ ...row, email: emailOf(row.account_id) }))
      : [];
    const thisMinute = reported ? 1180 : 0;
    return {
      source: "twelve_data",
      key: {
        set: reported ? true : null,
        checked_at: reported ? new Date(Date.now() - 40_000).toISOString() : null,
        how_to_set: "deploy.py --target market-data-keys set twelvedata-api-key",
      },
      credits: {
        plan_per_minute: plan.api_credits_per_minute,
        budget_per_minute: budget,
        this_minute: thisMinute,
        this_minute_percent: budget ? Math.round((1000 * thisMinute) / budget) / 10 : 0,
        this_minute_by_class: reported ? { interactive: 940, background: 180, streamer: 60 } : {},
        exhausted_this_minute: false,
        today: reported ? 412_380 : 0,
        daily_limit: plan.daily_credit_limit,
      },
      streaming: reported
        ? {
            reported: true,
            reported_at: new Date(Date.now() - 20_000).toISOString(),
            feed: "live",
            feed_since: new Date(Date.now() - 6 * 3_600_000).toISOString(),
            symbols_carried: carried,
            symbols_snapshot: this.mode === "nearly-full" ? 140 : 0,
            budget: plan.stream_symbols,
            percent,
            peak_today: peak,
            peak_percent: peakPercent,
            nearly_full_percent: nearly,
            state,
            connections: 38,
            accounts_connected: 24,
            reconnects_today: 1,
            advice:
              state === "ok"
                ? ""
                : "The streaming budget is nearly full: move to the vendor's Enterprise plan (10,000 symbols) and set it here.",
          }
        : {
            reported: false,
            budget: plan.stream_symbols,
            nearly_full_percent: nearly,
            state: "not_running",
          },
      requests: {
        today: reported ? 8523 : 0,
        accounts_today: byAccount.length,
        vendor_calls_today: reported ? 3104 : 0,
        cache_hit_rate: reported ? 0.636 : null,
        refused_today: reported ? { account: 12 } : {},
        by_account: byAccount,
      },
      plan: settings.plan,
      limits: settings.limits,
      offering: settings.offering,
      symbology: settings.symbology,
      datasets: [...DATASETS],
      plans: [...SOURCE_PLANS],
      packs: Object.values(this.packs).map((pack) => {
        const known = sold[pack.id];
        return {
          ...pack,
          bought_upstream: Boolean(known?.bought_upstream),
          addons: known?.addons ?? [],
          on_sale: (known?.addons ?? []).some((addon) => addon.offered),
        };
      }),
      suggested_packs: Object.entries(SUGGESTED_PACKS)
        .filter(([id]) => !this.packs[id])
        .map(([id, definition]) => ({ id, ...clone(definition), entitlement: `data.pack.${id}` })),
      packs_without_definition: Object.keys(sold)
        .filter((id) => !this.packs[id])
        .sort(),
      revision: this.revision,
      updated_at: this.updatedAt,
      updated_by: this.updatedBy,
      next_plan: {
        name: "Enterprise",
        api_credits_per_minute: 10946,
        stream_symbols: 10000,
        distribution: true,
      },
    };
  }

  /** The service's checks on a settings edit, the ones the console's forms can reach. */
  checkSettings(
    sections: unknown,
  ): { ok: true; sections: Partial<Settings> } | { field: string; message: string } {
    if (!sections || typeof sections !== "object" || Array.isArray(sections)) {
      return { field: "settings", message: "expected an object" };
    }
    const body = sections as Record<string, unknown>;
    const unknown = Object.keys(body).filter(
      (name) => !["plan", "offering", "symbology", "limits"].includes(name),
    );
    if (unknown.length) return { field: "settings", message: `unknown fields: ${unknown}` };
    if (Object.keys(body).length === 0)
      return { field: "settings", message: "name at least one section" };
    const out: Partial<Settings> = {};
    if (body.limits !== undefined) {
      const limits = body.limits as Record<string, unknown>;
      const checked: Record<string, number> = {};
      for (const [name, [low, high]] of Object.entries(LIMIT_RANGES)) {
        const value = limits[name] ?? DEFAULT_LIMITS[name];
        if (typeof value !== "number" || !Number.isInteger(value)) {
          return { field: `limits.${name}`, message: "expected a whole number" };
        }
        if (value < low || value > high) {
          return { field: `limits.${name}`, message: `expected ${low} to ${high}` };
        }
        checked[name] = value;
      }
      out.limits = checked;
    }
    if (body.plan !== undefined) {
      const plan = body.plan as Record<string, unknown>;
      // `_known` and the missing-field check: india_eod may be left out (it was added later).
      const unknownFields = Object.keys(plan).filter((name) => !(name in DEFAULT_PLAN));
      if (unknownFields.length)
        return { field: "plan", message: `unknown fields: ${unknownFields}` };
      if (plan.india_eod !== undefined && typeof plan.india_eod !== "boolean") {
        return { field: "plan.india_eod", message: "expected true or false" };
      }
      const missing = Object.keys(DEFAULT_PLAN).filter(
        (name) => name !== "india_eod" && !(name in plan),
      );
      if (missing.length) return { field: "plan", message: `missing fields: ${missing}` };
      for (const name of ["api_credits_per_minute", "stream_symbols"]) {
        const value = plan[name];
        if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
          return { field: `plan.${name}`, message: "expected a whole number" };
        }
      }
      if (typeof plan.distribution !== "boolean") {
        return { field: "plan.distribution", message: "expected true or false" };
      }
      if (typeof plan.name !== "string" || !plan.name.trim()) {
        return { field: "plan.name", message: "required" };
      }
      out.plan = { india_eod: false, ...clone(plan) } as typeof DEFAULT_PLAN;
    }
    if (body.offering !== undefined) {
      const offering = body.offering as Record<string, unknown>;
      const table: Record<string, string[]> = {};
      for (const dataset of DATASETS) {
        const plans = offering[dataset] ?? [...SOURCE_PLANS];
        if (!Array.isArray(plans) || plans.some((plan) => !SOURCE_PLANS.includes(plan))) {
          return { field: `offering.${dataset}`, message: "expected a list drawn from the plans" };
        }
        table[dataset] = SOURCE_PLANS.filter((plan) => plans.includes(plan));
      }
      out.offering = table;
    }
    if (body.symbology !== undefined) {
      out.symbology = clone(body.symbology) as typeof DEFAULT_SYMBOLOGY;
    }
    return { ok: true, sections: out };
  }

  checkPack(
    id: string,
    value: unknown,
  ): { ok: true; pack: Pack } | { field: string; message: string } {
    if (!/^[a-z][a-z0-9_]{2,31}$/u.test(id)) {
      return { field: "id", message: "expected 3 to 32 of a-z, 0-9 and _, starting with a letter" };
    }
    const body = (value ?? {}) as Record<string, unknown>;
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return { field: "pack.name", message: "required" };
    if (!Array.isArray(body.unlocks) || body.unlocks.length === 0) {
      return { field: "pack.unlocks", message: "expected a list of 1 to 20 entries" };
    }
    // Backend release 2: whether a pack is bought is its add-on's, in the plans catalogue. One
    // sent here may only repeat the catalogue's; the mock is told what that is by the caller.
    return {
      ok: true,
      pack: {
        id,
        name,
        description: typeof body.description === "string" ? body.description.trim() : "",
        unlocks: clone(body.unlocks) as Pack["unlocks"],
        entitlement: `data.pack.${id}`,
        updated_at: new Date().toISOString(),
      },
    };
  }

  commit(by: string) {
    this.revision += 1;
    this.updatedAt = new Date().toISOString().replace(/\.\d{3}Z$/u, "Z");
    this.updatedBy = by;
  }
}

/** `account_api/signup_intent`: the values a sign-up's `plan_intent` may carry. */
export const INTENT_PLANS = ["terminal", "terminal-pro"];
export const INTENT_INTERVALS = ["month", "year"];
export const INTENT_CURRENCIES = ["INR", "USD"];
export const INTENT_ADDONS = [
  "more-ai",
  "premium-data",
  "realtime-data",
  "extra-portfolios",
  "extra-research",
  "api-access",
  "extra-modules",
  "ai-plus",
  "trading-pack",
  "derivatives-pack",
  "global-intel-pack",
];

/** The stored and linked form of a sign-up's plan intent, or an error the service would give. */
export function parseSignupIntent(
  raw: unknown,
): { ok: true; query: string | null } | { ok: false; problems: Record<string, unknown> } {
  if (raw === undefined || raw === null) return { ok: true, query: null };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, problems: { plan_intent: "expected {plan, interval, currency, addons}" } };
  }
  const body = raw as Record<string, unknown>;
  const unknown = Object.keys(body).filter(
    (key) => !["plan", "interval", "currency", "addons"].includes(key),
  );
  if (unknown.length) return { ok: false, problems: { plan_intent: { unknown_fields: unknown } } };
  const problems: Record<string, string> = {};
  if (!INTENT_PLANS.includes(String(body.plan))) problems.plan = `one of ${INTENT_PLANS}`;
  if (body.interval !== undefined && !INTENT_INTERVALS.includes(String(body.interval))) {
    problems.interval = "one of month, year, or left out";
  }
  if (body.currency !== undefined && !INTENT_CURRENCIES.includes(String(body.currency))) {
    problems.currency = "one of INR, USD, or left out";
  }
  const named =
    typeof body.addons === "string"
      ? body.addons
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
      : Array.isArray(body.addons)
        ? body.addons
        : [];
  if (named.some((name) => typeof name !== "string" || !INTENT_ADDONS.includes(name))) {
    problems.addons = "each one of the add-on slugs";
  }
  if (Object.keys(problems).length) return { ok: false, problems: { plan_intent: problems } };
  const pairs: Array<[string, string]> = [["plan", String(body.plan)]];
  if (body.interval !== undefined) pairs.push(["interval", String(body.interval)]);
  if (body.currency !== undefined) pairs.push(["currency", String(body.currency)]);
  const chosen = INTENT_ADDONS.filter((name) => named.includes(name));
  if (chosen.length) pairs.push(["addons", chosen.join(",")]);
  return { ok: true, query: new URLSearchParams(pairs).toString() };
}
