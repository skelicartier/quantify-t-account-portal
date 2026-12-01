/**
 * The plan a visitor chose on the website's pricing page, carried through sign-up, email
 * confirmation and sign-in to the first-run page that sells it.
 *
 * The website's Buy buttons arrive at
 * `/signup?plan=<terminal|terminal-pro>&interval=<month|year>&currency=<INR|USD>&addons=<list>`.
 * Every value is checked against a closed list here and rebuilt from that list, so nothing
 * the visitor typed into the address bar is ever written back into a page, a link or a
 * redirect: an unknown value is dropped, never echoed. The destination is always the one
 * fixed path below, so the parameters cannot name somewhere else to go.
 */

export const PLAN_INTENT_PATH = "/account/welcome";

/** Remembers the choice across email confirmation: set at sign-up, read by /auth/confirm. */
export const PLAN_INTENT_COOKIE = "qt-plan-intent";
/** A confirmation link lasts a day; the remembered choice lasts as long. */
export const PLAN_INTENT_MAX_AGE_SECONDS = 24 * 60 * 60;

export const PLAN_INTENT_PLANS = ["terminal", "terminal-pro"] as const;
export const PLAN_INTENT_INTERVALS = ["month", "year"] as const;
export const PLAN_INTENT_CURRENCIES = ["INR", "USD"] as const;
/**
 * The add-ons a Buy link may name, by slug: the pricing page's first list, then every add-on of
 * the catalogue by the slug the public price list gives it. The same list, in the same order,
 * as the Account API's own (`account_api/signup_intent.ADDONS`), which refuses a sign-up that
 * names anything else. The first-run page maps each to the catalogue's own add-on and drops one
 * that is not on sale; a slug that is not here is ignored.
 */
export const PLAN_INTENT_ADDONS = [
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
] as const;

export type PlanIntentPlan = (typeof PLAN_INTENT_PLANS)[number];
export type PlanIntentInterval = (typeof PLAN_INTENT_INTERVALS)[number];
export type PlanIntentCurrency = (typeof PLAN_INTENT_CURRENCIES)[number];
export type PlanIntentAddon = (typeof PLAN_INTENT_ADDONS)[number];

export type PlanIntent = {
  plan: PlanIntentPlan;
  interval?: PlanIntentInterval | undefined;
  currency?: PlanIntentCurrency | undefined;
  addons: PlanIntentAddon[];
};

/** The query parameter names the intent travels in, in the order they are written. */
export const PLAN_INTENT_PARAMS = ["plan", "interval", "currency", "addons"] as const;

/** Anything with `getAll`: a URLSearchParams or a FormData. */
type ParamSource = { getAll(name: string): ReadonlyArray<unknown> };
/** A page's `searchParams` object. */
type SearchParamRecord = Record<string, string | string[] | undefined>;

const MAX_ADDONS_LENGTH = 256;

function single(source: ParamSource, name: string): string | null {
  const values = source.getAll(name);
  const value = values.length === 1 ? values[0] : null;
  return typeof value === "string" ? value : null;
}

function oneOf<T extends string>(list: readonly T[], value: string | null): T | undefined {
  return value !== null && (list as readonly string[]).includes(value) ? (value as T) : undefined;
}

/**
 * The chosen plan, or null when there is none worth carrying. A missing or unknown plan
 * means no intent at all; an unknown interval, currency or add-on is dropped on its own,
 * and the first-run page falls back to its defaults for it.
 */
export function parsePlanIntent(source: ParamSource): PlanIntent | null {
  const plan = oneOf(PLAN_INTENT_PLANS, single(source, "plan"));
  if (!plan) return null;
  const interval = oneOf(PLAN_INTENT_INTERVALS, single(source, "interval"));
  const currency = oneOf(PLAN_INTENT_CURRENCIES, single(source, "currency"));
  const rawAddons = single(source, "addons");
  const requested =
    rawAddons !== null && rawAddons.length <= MAX_ADDONS_LENGTH
      ? new Set(rawAddons.split(",").map((part) => part.trim()))
      : new Set<string>();
  // Written in the list's own order, each at most once, whatever order they came in.
  const addons = PLAN_INTENT_ADDONS.filter((addon) => requested.has(addon));
  return { plan, interval, currency, addons };
}

/** The same, from a page's `searchParams`. */
export function planIntentFromSearchParams(parameters: SearchParamRecord): PlanIntent | null {
  const query = new URLSearchParams();
  for (const name of PLAN_INTENT_PARAMS) {
    const value = parameters[name];
    const entries = Array.isArray(value) ? value : value === undefined ? [] : [value];
    for (const entry of entries) query.append(name, entry);
  }
  return parsePlanIntent(query);
}

/** The intent as query parameter pairs, rebuilt only from the allow-lists. */
export function planIntentEntries(intent: PlanIntent | null): Array<[string, string]> {
  if (!intent) return [];
  const entries: Array<[string, string]> = [["plan", intent.plan]];
  if (intent.interval) entries.push(["interval", intent.interval]);
  if (intent.currency) entries.push(["currency", intent.currency]);
  if (intent.addons.length > 0) entries.push(["addons", intent.addons.join(",")]);
  return entries;
}

/** The intent as a query string without the `?`, or "" when there is none. */
export function planIntentQuery(intent: PlanIntent | null): string {
  return new URLSearchParams(planIntentEntries(intent)).toString();
}

/** The first-run page that sells the chosen plan. */
export function planIntentPath(intent: PlanIntent): string {
  return `${PLAN_INTENT_PATH}?${planIntentQuery(intent)}`;
}

/** Whether a pathname is the first-run page the intent leads to. */
export function isPlanIntentPath(pathname: string): boolean {
  return pathname === PLAN_INTENT_PATH;
}

/** The intent inside an already-sanitised first-run path, or null for any other path. */
export function planIntentOfPath(path: string): PlanIntent | null {
  const [pathname, query = ""] = path.split("?", 2);
  if (!pathname || !isPlanIntentPath(pathname)) return null;
  return parsePlanIntent(new URLSearchParams(query));
}

/**
 * An auth page's path with the intent (and anything else, such as a desktop handoff's
 * `next`) in its query. `extra` entries are trusted: callers pass only values they have
 * already sanitised.
 */
export function withPlanIntent(
  path: string,
  intent: PlanIntent | null,
  extra: Array<[string, string]> = [],
): string {
  const query = new URLSearchParams([...extra, ...planIntentEntries(intent)]).toString();
  return query ? `${path}?${query}` : path;
}

const PLAN_LABELS: Record<PlanIntentPlan, string> = {
  terminal: "Terminal",
  "terminal-pro": "Terminal Pro",
};

const INTERVAL_LABELS: Record<PlanIntentInterval, string> = {
  month: "monthly",
  year: "yearly",
};

/**
 * One quiet line for the sign-up page: "Terminal Pro · monthly · 1 add-on". Built
 * only from fixed labels, never from what arrived in the URL. Prices are left to the
 * first-run page, which reads them from the catalogue, so this line can never disagree
 * with what is charged.
 */
export function planIntentSummaryParts(
  intent: PlanIntent,
  /**
   * The trial a new account starts, only when the price list says one starts on sign-up
   * (`trial.on_signup`) and for its own plan. Without it no trial is mentioned: the journey is
   * choose a plan, pay, download, and a trial is the team's to offer.
   */
  trial: { days: number; plan: string | null } | null = null,
): string[] {
  const parts: string[] = [PLAN_LABELS[intent.plan]];
  if (intent.interval) parts.push(INTERVAL_LABELS[intent.interval]);
  if (trial && trial.days > 0 && trial.plan === intent.plan) {
    parts.push(`${trial.days}-day free trial`);
  }
  if (intent.addons.length === 1) parts.push("1 add-on");
  if (intent.addons.length > 1) parts.push(`${intent.addons.length} add-ons`);
  return parts;
}

export function planIntentSummary(
  intent: PlanIntent,
  trial: { days: number; plan: string | null } | null = null,
): string {
  return planIntentSummaryParts(intent, trial).join(" · ");
}

/**
 * The intent as the Account API's sign-up takes it (`plan_intent`), so the confirmation email's
 * link carries the choice back even when it is opened on another device. Rebuilt from the
 * allow-lists, like everything else here.
 */
export type PlanIntentBody = {
  plan: PlanIntentPlan;
  interval?: PlanIntentInterval;
  currency?: PlanIntentCurrency;
  addons: PlanIntentAddon[];
};

export function planIntentBody(intent: PlanIntent): PlanIntentBody {
  return {
    plan: intent.plan,
    ...(intent.interval ? { interval: intent.interval } : {}),
    ...(intent.currency ? { currency: intent.currency } : {}),
    addons: [...intent.addons],
  };
}

/** The intent as a cookie value (its own query string), or null when there is none. */
export function planIntentCookieValue(intent: PlanIntent | null): string | null {
  const query = planIntentQuery(intent);
  return query ? query : null;
}

/** The intent a cookie remembered, re-checked as strictly as one from the URL. */
export function readPlanIntentCookie(cookieHeader: string | null): PlanIntent | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== PLAN_INTENT_COOKIE) continue;
    try {
      return parsePlanIntent(new URLSearchParams(decodeURIComponent(part.slice(separator + 1))));
    } catch {
      return null;
    }
  }
  return null;
}

/** A `Set-Cookie` value that stores the intent (or clears it when `intent` is null). */
export function planIntentCookie(intent: PlanIntent | null, options: { secure: boolean }): string {
  const value = planIntentCookieValue(intent);
  const attributes = [
    `${PLAN_INTENT_COOKIE}=${value === null ? "" : encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${value === null ? 0 : PLAN_INTENT_MAX_AGE_SECONDS}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (options.secure) attributes.push("Secure");
  return attributes.join("; ");
}
