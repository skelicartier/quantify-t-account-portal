/**
 * What is sold, as the welcome page and the subscription page show it.
 *
 * The prices and names come from the service's public price list (`GET public/pricing`), the
 * same list the website is built from, so the two cannot disagree. Nothing here decides what
 * an account gets or what it is charged: Razorpay charges its own plan's amount, and the
 * service decides from what Razorpay says. These helpers read the list and shape what the page
 * sends.
 *
 * The website's Buy links carry the choice into the console:
 *
 *     /signup?plan=<terminal|terminal-pro>&interval=<month|year>&currency=<INR|USD>&addons=<a,b>
 *
 * and the sign-in pages hand the same parameters to `/account/welcome`. They are read against a
 * strict allow-list here; a value that is not on it is dropped, never shown or followed.
 */
import { z } from "zod";

import type { BillingCurrency, BillingInterval, PaidPlan } from "@/lib/account/billing";
import type {
  AccountApiAddonOffer,
  AccountApiBillingState,
  AccountApiPublicAddon,
  AccountApiPublicPlan,
  AccountApiPublicPrice,
  AccountApiPublicPricing,
} from "@/lib/admin/account-api";

/** The plans as the website's links name them, and the service's key for each. */
export const PLAN_SLUGS = { terminal: "pro", "terminal-pro": "desk" } as const satisfies Record<
  string,
  PaidPlan
>;
export type PlanSlug = keyof typeof PLAN_SLUGS;
export const INTERVAL_SLUGS = { month: "monthly", year: "yearly" } as const satisfies Record<
  string,
  BillingInterval
>;
export type IntervalSlug = keyof typeof INTERVAL_SLUGS;
/** At most this many add-ons ride in a link: there are fewer for sale than that. */
export const MAX_LINK_ADDONS = 12;
const ADDON_KEY = /^[a-z][a-z0-9_]{2,19}$/u;
/**
 * Names a Buy link may use for an add-on that the catalogue keys differently: the sign-up
 * pages' first list called AI Plus "more-ai". A name the catalogue does not sell is dropped
 * when the page reads the price list.
 */
const ADDON_ALIASES: Readonly<Record<string, string>> = { more_ai: "ai_plus" };

/**
 * An add-on as a link names it, as the catalogue keys it: `extra-portfolios` (the price list's
 * slug) and `extra_portfolios` (its key) are the same add-on. Null for anything not shaped like
 * a key, which is dropped.
 */
export function addonKeyOf(value: string): string | null {
  const key = value.trim().toLowerCase().replaceAll("-", "_");
  if (!ADDON_KEY.test(key)) return null;
  return ADDON_ALIASES[key] ?? key;
}

/** What a Buy link asked for, each part only when it is one the console knows. */
export type PurchaseIntent = {
  plan: PaidPlan | null;
  interval: BillingInterval | null;
  currency: BillingCurrency | null;
  addons: string[];
};

type SearchParams = Readonly<Record<string, string | string[] | undefined>>;

function single(params: SearchParams, name: string): string {
  const value = params[name];
  return typeof value === "string" ? value : "";
}

/**
 * The welcome page's parameters, by a strict allow-list. A plan, interval or currency that is
 * not one of the known values reads as not chosen; an add-on key that is not shaped like one is
 * dropped. Nothing here is a URL or a path, so nothing can send the reader anywhere.
 */
export function parsePurchaseIntent(params: SearchParams): PurchaseIntent {
  const plan = single(params, "plan").trim().toLowerCase();
  const interval = single(params, "interval").trim().toLowerCase();
  const currency = single(params, "currency").trim().toUpperCase();
  const addons = single(params, "addons")
    .slice(0, 400)
    .split(",")
    .map(addonKeyOf)
    .filter((key): key is string => key !== null);
  return {
    plan: plan in PLAN_SLUGS ? PLAN_SLUGS[plan as PlanSlug] : null,
    interval: interval in INTERVAL_SLUGS ? INTERVAL_SLUGS[interval as IntervalSlug] : null,
    currency: currency === "INR" || currency === "USD" ? currency : null,
    addons: [...new Set(addons)].slice(0, MAX_LINK_ADDONS),
  };
}

/** The same choice as a query string, for a link back to the page that keeps it. */
export function purchaseIntentQuery(intent: PurchaseIntent): string {
  const query = new URLSearchParams();
  const slug = Object.entries(PLAN_SLUGS).find(([, plan]) => plan === intent.plan)?.[0];
  if (slug) query.set("plan", slug);
  const interval = Object.entries(INTERVAL_SLUGS).find(
    ([, value]) => value === intent.interval,
  )?.[0];
  if (interval) query.set("interval", interval);
  if (intent.currency) query.set("currency", intent.currency);
  if (intent.addons.length > 0) {
    query.set("addons", intent.addons.map((key) => key.replaceAll("_", "-")).join(","));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** What the page may ask the server to start for an add-on. Strict: nothing else is sent on. */
export const addonCheckoutRequestSchema = z
  .object({
    addon: z.string().regex(ADDON_KEY),
    interval: z.enum(["monthly", "yearly"]),
    currency: z.enum(["INR", "USD"]),
  })
  .strict();

export type AddonCheckoutRequest = z.infer<typeof addonCheckoutRequestSchema>;

export const addonCancelRequestSchema = z.object({ addon: z.string().regex(ADDON_KEY) }).strict();

/** A public plan by the service's key. */
export function publicPlan(
  pricing: AccountApiPublicPricing,
  plan: string,
): AccountApiPublicPlan | undefined {
  return pricing.plans.find((entry) => entry.key === plan);
}

function slugOf(interval: BillingInterval): "month" | "year" {
  return interval === "yearly" ? "year" : "month";
}

/** One price cell of the list, or null when the thing is not sold that way. */
export function listedPrice(
  item: Pick<AccountApiPublicPlan | AccountApiPublicAddon, "prices">,
  interval: BillingInterval,
  currency: BillingCurrency,
): AccountApiPublicPrice | null {
  return item.prices[currency][slugOf(interval)] ?? null;
}

/** The add-ons a plan may have, from the price list. The list names plans by their slugs. */
export function addonsForPlan(
  pricing: AccountApiPublicPricing,
  plan: PaidPlan,
): AccountApiPublicAddon[] {
  const slug = plan === "desk" ? "terminal-pro" : "terminal";
  return pricing.addons.filter((addon) => addon.plans.includes(slug));
}

/** Whether an add-on can be bought now, in this interval and currency: Razorpay holds a price. */
export function addonOffer(
  offers: readonly AccountApiAddonOffer[],
  addon: string,
  interval: BillingInterval,
  currency: BillingCurrency,
): AccountApiAddonOffer | undefined {
  return offers.find(
    (offer) =>
      offer.addon === addon &&
      offer.interval === interval &&
      offer.currency === currency &&
      offer.available,
  );
}

/** One line of the summary before paying. */
export type SummaryLine = { key: string; name: string; price: number; gst: number; total: number };

/**
 * The summary before paying: each line at its listed price, GST at 18% on rupees (none on
 * dollars), and the total. The numbers are the price list's; the service worked them out.
 */
export function purchaseSummary(lines: readonly SummaryLine[]): {
  price: number;
  gst: number;
  total: number;
} {
  return lines.reduce(
    (sum, line) => ({
      price: sum.price + line.price,
      gst: sum.gst + line.gst,
      total: sum.total + line.total,
    }),
    { price: 0, gst: 0, total: 0 },
  );
}

/** Whether this account is paying for a plan now, or has one waiting for its first charge. */
export function payingPlan(billing: AccountApiBillingState | null): string | null {
  const current = billing?.subscription;
  if (!current) return null;
  if (["active", "cancelling", "past_due", "changing"].includes(current.standing))
    return current.plan;
  return null;
}

/** The add-ons this account is already paying for, so the page does not sell one twice. */
export function heldAddons(billing: AccountApiBillingState | null): Set<string> {
  return new Set(
    (billing?.addons ?? [])
      .filter((entry) =>
        ["active", "past_due", "awaiting_payment", "scheduled"].includes(entry.standing),
      )
      .map((entry) => entry.key),
  );
}

/**
 * The market data packs as a kind, while none is on sale: the founder's name for them ("Real-time
 * exchange data") and "Available on request", never something to buy. Null once a pack is on
 * sale (it is then an add-on like any other), or from a service that does not say.
 */
export function dataPacksOnRequest(
  pricing: AccountApiPublicPricing | null,
): { label: string; status: string; contactEmail: string } | null {
  const packs = pricing?.data_packs;
  if (!packs || packs.available) return null;
  return {
    label: packs.label,
    status: packs.status ?? "Available on request",
    contactEmail: packs.contact_email,
  };
}

/** Said wherever something would be bought while payments are switched off. */
export const PURCHASES_OPEN_SOON = "Purchases open soon.";

/** Where the person gets the desktop app: the console's own page, which checks access first. */
export const DOWNLOAD_PATH = "/account/download";
/** The first-run page: profile, plans, add-ons and payment. It can be opened at any time. */
export const WELCOME_PATH = "/account/welcome";
