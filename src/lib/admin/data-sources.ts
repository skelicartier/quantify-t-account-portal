import type {
  AccountApiAdminDataSources,
  DataSourcesFreshness,
  DataSourcesIndex,
  DataSourcesPlan,
} from "@/lib/admin/account-api";

/**
 * The Data sources page's vocabulary and its form parsing.
 *
 * What the market-data service reports and what the Owner has set is the Account API's
 * (`GET admin/data-sources`): this file holds no setting of its own. It names things, says
 * what the service's state means in words, and reads a submitted form strictly. The ranges below
 * are the service's own (`market_data_settings._LIMIT_RANGES`), so a value the service would
 * refuse is refused here first, on the right field, in the console's words.
 *
 * Client-safe: a client component imports it, so it takes only types from the Account API
 * client, which is server-only.
 */

/** The command that enters or replaces the vendor key, run by the founder from the backend. */
export const KEY_COMMAND =
  "python cloud/aws/deploy.py --profile qt --region ap-south-1 --target market-data-keys set twelvedata-api-key";

/** The steps that put the service up, from the market-data report, in order. */
export const DEPLOY_STEPS: readonly { text: string; command?: string }[] = [
  {
    text: "Check there is room for 10 more reserved concurrent executions.",
    command: "aws lambda get-account-settings --profile qt --region ap-south-1",
  },
  {
    text: "Put the market-data function up.",
    command: "python cloud/aws/deploy.py --profile qt --region ap-south-1 --market-data up",
  },
  { text: "Enter the Twelve Data key at the hidden prompt.", command: KEY_COMMAND },
  {
    text: "Put the streamer up, with the address its alarms go to.",
    command:
      "python cloud/aws/deploy.py --profile qt --region ap-south-1 --streamer --alarm-email <address> up",
  },
  { text: "Add the DNS record it prints: stream.quantifyterminal.com A <address>." },
];

export const PLAN_LABELS: Record<string, string> = {
  pro: "Terminal",
  desk: "Terminal Pro",
  teams: "Enterprise",
};

export function planLabel(plan: string): string {
  return PLAN_LABELS[plan] ?? plan;
}

export const DATASET_LABELS: Record<string, { label: string; note: string }> = {
  quotes: { label: "Quotes", note: "Last price, change and volume" },
  streaming: { label: "Streaming", note: "Live prices on screen" },
  history: { label: "History", note: "Daily and intraday bars" },
  reference: { label: "Reference", note: "Search, exchanges, market hours" },
  fundamentals: { label: "Fundamentals", note: "Statements, profile, earnings" },
  ownership: { label: "Ownership", note: "Insider transactions" },
  etfs: { label: "ETFs", note: "Directory and holdings" },
  funds: { label: "Funds", note: "Mutual fund NAVs" },
  bonds: { label: "Bonds", note: "Fixed income" },
  commodities: { label: "Commodities", note: "Spot metals and energy" },
  fx: { label: "FX", note: "Currency pairs" },
  crypto: { label: "Crypto", note: "Digital assets" },
  indices: { label: "Indices", note: "Only confirmed entries" },
};

export function datasetLabel(dataset: string): string {
  return DATASET_LABELS[dataset]?.label ?? dataset;
}

export const ASSET_LABELS: Record<string, string> = {
  fx: "FX",
  crypto: "Crypto",
  commodities: "Commodities",
  bonds: "Bonds",
  funds: "Funds",
};

const MARKET_LABELS: Record<string, string> = {
  US: "United States",
  EU: "Europe",
  AU: "Australia",
  IN: "India",
};

export function marketLabel(market: string): string {
  return MARKET_LABELS[market] ?? market;
}

export const FRESHNESS_STATES = ["realtime", "delayed", "eod"] as const;

export function freshnessLabel(freshness: DataSourcesFreshness | null | undefined): string {
  if (!freshness) return "Not set";
  if (freshness.state === "realtime") return "Real-time";
  if (freshness.state === "eod") return "End of day";
  return `Delayed ${freshness.delay_minutes ?? "?"} min`;
}

export type LimitDefinition = {
  key: string;
  label: string;
  unit: string;
  help: string;
  min: number;
  max: number;
};

/** The service's limits, in the order the page lists them, with its ranges. */
export const LIMITS: readonly LimitDefinition[] = [
  {
    key: "credit_safety_margin",
    label: "Safety margin",
    unit: "credits a minute",
    help: "Kept back from the plan's minute: the vendor's clock and ours differ.",
    min: 0,
    max: 5000,
  },
  {
    key: "streamer_reserve_credits",
    label: "Streamer reserve",
    unit: "credits a minute",
    help: "Kept for the streamer's refills and snapshot refreshes.",
    min: 0,
    max: 5000,
  },
  {
    key: "account_credits_per_minute",
    label: "One account's share",
    unit: "credits a minute",
    help: "A statement costs 100, so keep it well above that.",
    min: 100,
    max: 100000,
  },
  {
    key: "background_percent",
    label: "Background refreshes",
    unit: "% of what is left",
    help: "How much of the minute background work may use after the reserve.",
    min: 0,
    max: 100,
  },
  {
    key: "symbols_per_connection",
    label: "Symbols per connection",
    unit: "symbols",
    help: "The most one desktop window may stream at once.",
    min: 1,
    max: 5000,
  },
  {
    key: "connections_per_account",
    label: "Connections per account",
    unit: "connections",
    help: "A further connection is refused, never the oldest dropped.",
    min: 1,
    max: 20,
  },
  {
    key: "release_grace_seconds",
    label: "Release grace",
    unit: "seconds",
    help: "How long a symbol stays on the feed after its last viewer leaves.",
    min: 0,
    max: 600,
  },
  {
    key: "snapshot_refresh_seconds",
    label: "Snapshot refresh",
    unit: "seconds",
    help: "How often a symbol served as a snapshot is refreshed.",
    min: 15,
    max: 3600,
  },
  {
    key: "nearly_full_percent",
    label: "Nearly full at",
    unit: "% of the streaming budget",
    help: "When the page, and the alarm, call the budget nearly full.",
    min: 50,
    max: 100,
  },
  {
    key: "max_symbols_per_request",
    label: "Symbols per request",
    unit: "symbols",
    help: "The most one quotes request may name.",
    min: 1,
    max: 120,
  },
];

/** Where the service stands, in one word, from what it last reported. */
export type ServiceStatus = "not-deployed" | "no-key" | "reporting";

export function serviceStatus(document: AccountApiAdminDataSources): ServiceStatus {
  const reported =
    document.key.checked_at !== null ||
    document.streaming.reported ||
    document.credits.today > 0 ||
    document.requests.today > 0;
  if (!reported) return "not-deployed";
  if (document.key.set !== true) return "no-key";
  return "reporting";
}

export const STREAMING_STATE_LABELS: Record<string, string> = {
  ok: "Within budget",
  nearly_full: "Nearly full",
  full: "Full",
  not_running: "Not running",
};

export function streamingStateLabel(state: string): string {
  return STREAMING_STATE_LABELS[state] ?? state;
}

/** Whether the pack may be sold: bought from the vendor, as the catalogue says. */
export function packBought(pack: { bought_upstream?: boolean | null | undefined }): boolean | null {
  if (pack.bought_upstream === null) return null;
  return pack.bought_upstream === true;
}

// ---------------------------------------------------------------------------- forms

export type AdminDataSourcesEditState = {
  status: "idle" | "success" | "error" | "conflict";
  message: string | null;
  /** The field the refusal is about, so only that one is marked. */
  field?: string | undefined;
  /** Which form the answer belongs to, when several share one action. */
  form?: string | undefined;
};

export const INITIAL_DATA_SOURCES_EDIT_STATE: AdminDataSourcesEditState = {
  status: "idle",
  message: null,
};

type Refusal = { ok: false; field: string; message: string };

const refuse = (field: string, message: string): Refusal => ({ ok: false, field, message });

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function wholeNumber(
  formData: FormData,
  name: string,
  min: number,
  max: number,
  label: string,
): number | Refusal {
  const raw = text(formData, name).replaceAll(",", "");
  if (!/^\d{1,9}$/u.test(raw)) return refuse(name, `Enter ${label} as a whole number.`);
  const value = Number(raw);
  if (value < min || value > max) {
    return refuse(
      name,
      `Enter ${label} from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}.`,
    );
  }
  return value;
}

const isRefusal = (value: unknown): value is Refusal =>
  typeof value === "object" && value !== null && (value as Refusal).ok === false;

export function expectedRevision(formData: FormData): number | null {
  const raw = text(formData, "expectedRevision");
  return /^\d{1,9}$/u.test(raw) ? Number(raw) : null;
}

export function reasonOf(formData: FormData): string | Refusal {
  const reason = text(formData, "reason").replace(/\s+/gu, " ");
  if (reason.length > 200) return refuse("reason", "Keep the reason to 200 characters or fewer.");
  return reason;
}

function freshness(
  formData: FormData,
  prefix: string,
  label: string,
): DataSourcesFreshness | Refusal {
  const state = text(formData, `${prefix}:state`);
  if (state === "realtime" || state === "eod") return { state };
  if (state !== "delayed") return refuse(`${prefix}:state`, `Choose how fresh ${label} is.`);
  const minutes = wholeNumber(formData, `${prefix}:delay`, 1, 1440, `${label}'s delay in minutes`);
  if (isRefusal(minutes)) return minutes;
  return { state: "delayed", delay_minutes: minutes };
}

const MIC = /^[A-Z0-9]{4}$/u;

function mics(
  formData: FormData,
  name: string,
  label: string,
  wildcard: boolean,
): string[] | Refusal {
  const raw = text(formData, name).toUpperCase();
  if (wildcard && raw === "*") return ["*"];
  const list = [...new Set(raw.split(/[\s,]+/u).filter(Boolean))];
  if (list.length === 0) return refuse(name, `List ${label}'s venues as four-character MICs.`);
  const wrong = list.find((item) => !MIC.test(item));
  if (wrong) return refuse(name, `${wrong} is not a four-character MIC.`);
  return list;
}

export type ParsedSettings =
  | {
      ok: true;
      expectedRevision: number;
      reason: string;
      sections: {
        plan?: DataSourcesPlan;
        limits?: Record<string, number>;
        offering?: Record<string, string[]>;
        symbology?: { indices: Record<string, DataSourcesIndex> };
      };
    }
  | Refusal;

function common(formData: FormData): { expectedRevision: number; reason: string } | Refusal {
  const revision = expectedRevision(formData);
  if (revision === null) return refuse("form", "Reload the page and try again.");
  const reason = reasonOf(formData);
  if (isRefusal(reason)) return reason;
  return { expectedRevision: revision, reason };
}

/**
 * The plan's facts and how fresh each market is. The markets themselves (their codes) are the
 * stored document's, never the form's: a form can change a market's venues and freshness, not
 * invent one.
 */
export function parsePlanForm(
  formData: FormData,
  document: AccountApiAdminDataSources,
): ParsedSettings {
  const base = common(formData);
  if (isRefusal(base)) return base;
  const name = text(formData, "planName");
  if (!name) return refuse("planName", "Name the vendor plan, such as Venture.");
  if (name.length > 40) return refuse("planName", "Keep the plan's name to 40 characters.");
  const credits = wholeNumber(
    formData,
    "apiCreditsPerMinute",
    1,
    1_000_000,
    "the credits a minute",
  );
  if (isRefusal(credits)) return credits;
  const symbols = wholeNumber(formData, "streamSymbols", 0, 1_000_000, "the streaming symbols");
  if (isRefusal(symbols)) return symbols;
  let daily: number | null = null;
  if (text(formData, "dailyCreditLimit")) {
    const value = wholeNumber(formData, "dailyCreditLimit", 1, 1_000_000_000, "the daily limit");
    if (isRefusal(value)) return value;
    daily = value;
  }
  const markets: DataSourcesPlan["markets"] = [];
  const seen = new Set<string>();
  for (const [index, market] of document.plan.markets.entries()) {
    const label = marketLabel(market.market);
    const venues = mics(formData, `market:${index}:mics`, label, false);
    if (isRefusal(venues)) return venues;
    const twice = venues.find((venue) => seen.has(venue));
    if (twice) return refuse(`market:${index}:mics`, `${twice} is already in another market.`);
    venues.forEach((venue) => seen.add(venue));
    const fresh = freshness(formData, `market:${index}`, label);
    if (isRefusal(fresh)) return fresh;
    markets.push({ market: market.market, mics: venues, freshness: fresh });
  }
  const other = freshness(formData, "other", "every other market");
  if (isRefusal(other)) return other;
  const assets: Record<string, DataSourcesFreshness> = {};
  for (const asset of Object.keys(document.plan.assets)) {
    const fresh = freshness(formData, `asset:${asset}`, ASSET_LABELS[asset] ?? asset);
    if (isRefusal(fresh)) return fresh;
    assets[asset] = fresh;
  }
  return {
    ok: true,
    ...base,
    sections: {
      plan: {
        name,
        api_credits_per_minute: credits,
        stream_symbols: symbols,
        daily_credit_limit: daily,
        distribution: formData.get("distribution") === "on",
        markets,
        other_markets: other,
        assets,
      },
    },
  };
}

export function parseLimitsForm(formData: FormData): ParsedSettings {
  const base = common(formData);
  if (isRefusal(base)) return base;
  const limits: Record<string, number> = {};
  for (const limit of LIMITS) {
    const value = wholeNumber(
      formData,
      `limit:${limit.key}`,
      limit.min,
      limit.max,
      limit.label.toLowerCase(),
    );
    if (isRefusal(value)) return value;
    limits[limit.key] = value;
  }
  return { ok: true, ...base, sections: { limits } };
}

/** Which plans receive each kind of data. Every dataset is sent, so none is left to a default. */
export function parseOfferingForm(
  formData: FormData,
  document: AccountApiAdminDataSources,
): ParsedSettings {
  const base = common(formData);
  if (isRefusal(base)) return base;
  const offering: Record<string, string[]> = {};
  for (const dataset of document.datasets) {
    offering[dataset] = document.plans.filter(
      (plan) => formData.get(`offer:${dataset}:${plan}`) === "on",
    );
  }
  return { ok: true, ...base, sections: { offering } };
}

/**
 * One index confirmed against the vendor, or withdrawn, with its vendor symbol. The rest of the
 * table is sent as stored: the service replaces the section whole.
 */
export function parseIndexForm(
  formData: FormData,
  document: AccountApiAdminDataSources,
): ParsedSettings {
  const base = common(formData);
  if (isRefusal(base)) return base;
  const symbol = text(formData, "symbol");
  const current = document.symbology.indices[symbol];
  if (!current) return refuse("form", "Choose one of the indices and try again.");
  const vendor = text(formData, "vendorSymbol");
  if (!/^[A-Za-z0-9.\-/:]{1,24}$/u.test(vendor)) {
    return refuse("vendorSymbol", "Enter the vendor's symbol for this index, such as SPX.");
  }
  const confirmed = text(formData, "confirmed") === "yes";
  return {
    ok: true,
    ...base,
    sections: {
      symbology: {
        indices: {
          ...document.symbology.indices,
          [symbol]: { ...current, vendor_symbol: vendor, confirmed },
        },
      },
    },
  };
}

const PACK_ID = /^[a-z][a-z0-9_]{2,31}$/u;

export type ParsedPack =
  | {
      ok: true;
      expectedRevision: number;
      reason: string;
      packId: string;
      pack: {
        name: string;
        description: string;
        unlocks: Array<{ datasets: string[]; mics: string[]; freshness?: DataSourcesFreshness }>;
      };
    }
  | Refusal;

/** What a pack opens. Whether it is bought is the catalogue's, set apart. */
export function parsePackForm(
  formData: FormData,
  document: AccountApiAdminDataSources,
): ParsedPack {
  const base = common(formData);
  if (isRefusal(base)) return base;
  const packId = text(formData, "packId").toLowerCase();
  if (!PACK_ID.test(packId)) {
    return refuse(
      "packId",
      "Give the pack an id of 3 to 32 lower-case letters, digits and underscores, starting with a letter.",
    );
  }
  const isNew = formData.get("new") === "on";
  const exists = document.packs.some((pack) => pack.id === packId);
  if (isNew && exists) return refuse("packId", "A pack with that id exists. Choose another id.");
  if (!isNew && !exists) return refuse("packId", "Choose one of the packs.");
  const name = text(formData, "name");
  if (!name) return refuse("name", "Name the pack as customers will read it.");
  if (name.length > 60) return refuse("name", "Keep the name to 60 characters.");
  const description = text(formData, "description");
  if (description.length > 400) {
    return refuse("description", "Keep the description to 400 characters.");
  }
  const datasets = document.datasets.filter(
    (dataset) => formData.get(`dataset:${dataset}`) === "on",
  );
  if (datasets.length === 0) return refuse("datasets", "Choose the kinds of data it opens.");
  const venues = mics(formData, "mics", "the pack", true);
  if (isRefusal(venues)) return venues;
  const unlock: { datasets: string[]; mics: string[]; freshness?: DataSourcesFreshness } = {
    datasets,
    mics: venues,
  };
  if (text(formData, "fresh:state")) {
    const fresh = freshness(formData, "fresh", "the pack's data");
    if (isRefusal(fresh)) return fresh;
    unlock.freshness = fresh;
  }
  return { ok: true, ...base, packId, pack: { name, description, unlocks: [unlock] } };
}
