/**
 * Paying for a plan, as the console shows it and asks for it.
 *
 * Nothing here decides anything about money. The Account API decides whether a payment went
 * through, from what Razorpay itself says; these helpers only format what it answered and
 * shape what the page sends. In particular `confirmationOf` reads the service's answer and
 * never what Razorpay Checkout told the browser: a payment the browser reports is "waiting"
 * until the service says otherwise.
 */
import { z } from "zod";

import type { PillTone } from "@/components/ui/status-pill";
import type {
  AccountApiBillingOffer,
  AccountApiBillingState,
  AccountApiBillingSubscription,
} from "@/lib/admin/account-api";
import { planLabel } from "@/lib/admin/plan-catalogue";

export const PAID_PLANS = ["pro", "desk"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];
export const BILLING_INTERVALS = ["monthly", "yearly"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];
export const BILLING_CURRENCIES = ["INR", "USD"] as const;
export type BillingCurrency = (typeof BILLING_CURRENCIES)[number];

/** Razorpay's own script. Loaded on the subscription page only, when there is something to buy. */
export const RAZORPAY_CHECKOUT_SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";
/** The brand's purple, for Checkout's accent: the one colour the logo has. */
export const CHECKOUT_THEME_COLOR = "#9810fa";

/** How often the page asks whether the payment is confirmed, and for how long. */
export const CONFIRM_POLL_MS = 3000;
export const CONFIRM_TIMEOUT_MS = 120_000;

/**
 * A discount code as the service stores it: upper case letters, digits and dashes, 3 to 32.
 * People type codes in any case, so what they type is trimmed and upper-cased first
 * (`normaliseCouponCode`) and only then held against this.
 */
export const COUPON_CODE_PATTERN = /^[A-Z0-9-]{3,32}$/u;
export const COUPON_CODE_MAX_LENGTH = 32;

export function normaliseCouponCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

export const couponCodeSchema = z.string().regex(COUPON_CODE_PATTERN);

/** What the page may ask the server to start. Strict: nothing else is sent on. */
export const checkoutRequestSchema = z
  .object({
    plan: z.enum(PAID_PLANS),
    interval: z.enum(BILLING_INTERVALS),
    currency: z.enum(BILLING_CURRENCIES),
    /** A discount code the page checked and showed on this plan's card. */
    coupon: couponCodeSchema.optional(),
  })
  .strict();

export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

/**
 * Asking what a code takes off. Without a plan and an interval the service quotes every plan
 * for sale the code applies to, which is what the page wants: one check prices every card.
 */
export const couponCheckRequestSchema = z
  .object({
    code: couponCodeSchema,
    plan: z.enum(PAID_PLANS).optional(),
    interval: z.enum(BILLING_INTERVALS).optional(),
    currency: z.enum(BILLING_CURRENCIES).optional(),
  })
  .strict();

export type CouponCheckRequest = z.infer<typeof couponCheckRequestSchema>;

/** What Razorpay Checkout's success handler receives for a subscription. */
export const checkoutResponseSchema = z
  .object({
    razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/u),
    razorpay_subscription_id: z.string().regex(/^sub_[A-Za-z0-9]{6,40}$/u),
    razorpay_signature: z.string().regex(/^[0-9a-fA-F]{64}$/u),
  })
  .strict();

export type CheckoutResponse = z.infer<typeof checkoutResponseSchema>;

/** The options Razorpay Checkout is opened with, minus the callbacks the page adds. */
export type CheckoutOptions = {
  key: string;
  subscription_id: string;
  name: string;
  description: string;
  prefill: { email: string; name: string };
  plan: PaidPlan;
  interval: BillingInterval;
  currency: string;
  amount: number;
  startsAt: string | null;
  replacesCurrent: boolean;
  testMode: boolean;
  /** The discount the service applied to this checkout, when a code was sent. */
  coupon?: CheckoutCoupon | null;
  /** The add-on this checkout pays for; absent for a plan. */
  addon?: string;
};

/** `checkout.coupon`: what the code takes off this subscription, in the smallest unit. */
export type CheckoutCoupon = {
  code: string;
  discount: number;
  discountedAmount: number;
  cycles: number | null;
};

/**
 * What a customer is told while a payment Razorpay may already have taken is not yet
 * confirmed here: after Checkout's confirmation runs out of time, and when the service refuses
 * a new checkout because an open one is paid or authorised. The page offers no plan meanwhile.
 */
export const PAYMENT_BEING_CONFIRMED =
  "Your payment is still being confirmed. Refresh in a few minutes, or contact support.";

export type CheckoutStart =
  | { status: "ready"; checkout: CheckoutOptions }
  | { status: "error"; message: string }
  | { status: "awaiting_confirmation"; message: string }
  // The discount code was refused when the checkout was asked for (it expired, or its last
  // use went, since it was checked): nothing was started, and the page drops the code.
  | { status: "coupon_refused"; message: string };

export type Confirmation =
  | { status: "confirmed"; scheduled: boolean }
  | { status: "waiting" }
  | { status: "error"; message: string };

export type CancelRenewalState = {
  status: "idle" | "success" | "error";
  message: string;
};

export const INITIAL_CANCEL_RENEWAL_STATE: CancelRenewalState = { status: "idle", message: "" };
/** Typed by the person in the confirmation, so a stray click cannot stop a renewal. */
export const CANCEL_RENEWAL_CONFIRMATION = "cancel";

/** Whole smallest units (paise, cents) as money a person reads: "₹2,499", "₹2,499.50", "$39". */
export function formatMoney(amount: number, currency: string): string {
  const code = String(currency || "INR").toUpperCase();
  const major = amount / 100;
  const whole = Number.isInteger(major);
  try {
    return new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(whole ? 0 : 2)}`;
  }
}

export function intervalWord(interval: string): string {
  return interval === "yearly" ? "year" : "month";
}

export function intervalLabel(interval: string): string {
  return interval === "yearly" ? "Yearly" : "Monthly";
}

/** "₹2,499 a month". */
export function priceLine(amount: number, currency: string, interval: string): string {
  return `${formatMoney(amount, currency)} a ${intervalWord(interval)}`;
}

export function findOffer(
  offers: readonly AccountApiBillingOffer[],
  plan: string,
  interval: string,
  currency: string,
): AccountApiBillingOffer | undefined {
  return offers.find(
    (offer) => offer.plan === plan && offer.interval === interval && offer.currency === currency,
  );
}

/** The intervals and currencies something is sold in, in a fixed order. */
export function offeredIntervals(offers: readonly AccountApiBillingOffer[]): BillingInterval[] {
  return BILLING_INTERVALS.filter((interval) =>
    offers.some((offer) => offer.interval === interval),
  );
}

export function offeredCurrencies(offers: readonly AccountApiBillingOffer[]): BillingCurrency[] {
  return BILLING_CURRENCIES.filter((currency) =>
    offers.some((offer) => offer.currency === currency),
  );
}

const STANDING_LABELS: Record<string, string> = {
  none: "No subscription",
  active: "Active",
  cancelling: "Ends at period end",
  past_due: "Payment overdue",
  lapsed: "Lapsed",
  scheduled: "Starts later",
  changing: "Changing plan",
  awaiting_payment: "Awaiting payment",
  refunded: "Refunded",
  halted: "Stopped after failed payments",
  cancelled: "Cancelled",
  completed: "Completed",
  expired: "Expired",
  paused: "Paused",
};

export function standingLabel(standing: string): string {
  return STANDING_LABELS[standing] ?? "Unknown";
}

/** The status pill's tone for a standing. */
export function standingTone(standing: string): PillTone {
  if (standing === "active") return "live";
  if (
    standing === "cancelling" ||
    standing === "scheduled" ||
    standing === "awaiting_payment" ||
    standing === "changing"
  ) {
    return "attention";
  }
  if (standing === "none") return "neutral";
  return "danger";
}

const METHOD_LABELS: Record<string, string> = {
  card: "Card",
  upi: "UPI",
  netbanking: "Net banking",
  emandate: "Bank mandate",
  nach: "Bank mandate",
  wallet: "Wallet",
};

/** "Visa ending 1111", "UPI", or "Card": the network and last four digits at most. */
export function paymentMethodLabel(
  method: { method: string; network: string; last4: string } | null,
): string {
  if (!method) return "Not on file";
  if (method.last4) return `${method.network || "Card"} ending ${method.last4}`;
  return METHOD_LABELS[method.method] ?? (method.method ? method.method : "Not on file");
}

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  captured: "Paid",
  authorized: "Authorised",
  refunded: "Refunded",
  processed: "Refunded",
  failed: "Failed",
  created: "Started",
  pending: "Pending",
};

export function paymentStatusLabel(kind: string, status: string): string {
  if (kind === "refund") return status === "failed" ? "Refund failed" : "Refund";
  return PAYMENT_STATUS_LABELS[status] ?? "Unknown";
}

export function paymentStatusTone(kind: string, status: string): PillTone {
  if (kind === "refund") return "attention";
  if (status === "captured") return "live";
  if (status === "failed") return "danger";
  return "attention";
}

/** "Pro, monthly". */
export function subscriptionName(
  subscription: Pick<AccountApiBillingSubscription, "plan" | "interval"> & {
    addon?: string | null | undefined;
  },
): string {
  // An add-on's row names the add-on in `plan` too; it is never a plan, so it is not read as one.
  const name = subscription.addon
    ? `Add-on ${subscription.addon.replaceAll("_", " ")}`
    : planLabel(subscription.plan);
  return `${name}, ${intervalLabel(subscription.interval).toLowerCase()}`;
}

/**
 * Whether the service now says this subscription is paid for, or (for a change of plan) set
 * to start. Read from the service's answer only; anything else is still waiting.
 */
export function confirmationOf(
  billing: AccountApiBillingState,
  subscriptionId: string,
): Confirmation {
  const current = billing.subscription;
  if (
    current?.razorpay_subscription_id === subscriptionId &&
    (current.standing === "active" || current.standing === "cancelling")
  ) {
    return { status: "confirmed", scheduled: false };
  }
  if (billing.scheduled?.razorpay_subscription_id === subscriptionId) {
    return { status: "confirmed", scheduled: true };
  }
  return { status: "waiting" };
}

/**
 * Whether the service now says this add-on's subscription is paid for. Read from the service's
 * answer only, as `confirmationOf` is for the plan.
 */
export function addonConfirmationOf(
  billing: AccountApiBillingState,
  subscriptionId: string,
): Confirmation {
  const entry = (billing.addons ?? []).find(
    (addon) => addon.subscription.razorpay_subscription_id === subscriptionId,
  );
  if (entry && (entry.standing === "active" || entry.standing === "cancelling")) {
    return { status: "confirmed", scheduled: false };
  }
  if (entry && entry.standing === "scheduled") return { status: "confirmed", scheduled: true };
  return { status: "waiting" };
}

/** What the subscribe button on a plan's card says, or null when the card has no button. */
export function planAction(
  plan: PaidPlan,
  interval: string,
  currency: string,
  billing: AccountApiBillingState,
): { label: string; disabled: boolean } | null {
  const current = billing.subscription;
  const paying =
    current &&
    (current.standing === "active" ||
      current.standing === "past_due" ||
      current.standing === "cancelling");
  if (
    paying &&
    current.plan === plan &&
    current.interval === interval &&
    current.currency === currency
  ) {
    if (current.standing === "cancelling") return { label: "Subscribe again", disabled: false };
    return { label: "Current plan", disabled: true };
  }
  const scheduled = billing.scheduled;
  if (
    scheduled &&
    scheduled.plan === plan &&
    scheduled.interval === interval &&
    scheduled.currency === currency
  ) {
    return { label: "Starts at renewal", disabled: true };
  }
  if (paying) return { label: `Change to ${planLabel(plan)}`, disabled: false };
  return { label: `Subscribe to ${planLabel(plan)}`, disabled: false };
}

/**
 * What cancelling does for this account, which the confirmation has to say: a paid-up
 * subscription stops renewing at the end of its period; one behind on payment is stopped at
 * once (its paid period is over, and Razorpay would go on retrying the charge); a change of
 * plan waiting to start is called off. `null` when there is nothing to cancel.
 */
export type CancelMode = "period_end" | "now" | "scheduled";

export function cancelMode(billing: AccountApiBillingState): CancelMode | null {
  const standing = billing.subscription?.standing;
  if (standing === "active") return "period_end";
  if (
    standing === "past_due" ||
    standing === "lapsed" ||
    standing === "halted" ||
    standing === "paused" ||
    // Refunded is not cancelled: left alone, Razorpay charges it again at the next renewal.
    standing === "refunded"
  ) {
    return "now";
  }
  if (billing.scheduled) return "scheduled";
  // A change whose new subscription is behind on its first charge has no scheduled row, and
  // that subscription is still running at Razorpay.
  if (standing === "changing") return "now";
  return null;
}

// ------------------------------------------------------------------ discount codes
//
// A code is checked before it is paid with: the service answers what each plan costs with it,
// and the page shows that on the cards. Every amount is the service's, in the smallest unit;
// nothing here works out a discount, it only says what the service worked out.

/** A code's terms, as the page describes them to the customer. */
export type CouponTerms = {
  kind: "percent" | "amount";
  percentOff: number | null;
  amountOff: number | null;
  currency: string | null;
  duration: "cycles" | "forever";
  cycles: number | null;
  plans: string[];
  intervals: string[];
};

/** One plan's price with the code. */
export type CouponQuote = {
  plan: string;
  interval: string;
  currency: string;
  /** The plan's own price, charged once the discounted cycles are over. */
  amount: number;
  discount: number;
  discountedAmount: number;
  /** How many billing cycles get the discounted amount; null for every cycle. */
  cycles: number | null;
};

export type CouponCheck =
  | { status: "applied"; code: string; terms: CouponTerms; quotes: CouponQuote[] }
  | { status: "refused"; message: string }
  | { status: "error"; message: string };

/** Said for a refusal the console has no sentence of its own for. */
export const COUPON_REFUSED_FALLBACK = "That discount code cannot be used.";

/** "1 Dec 2026": the day a code opens, said in UTC because the server does not know the reader's zone. */
function couponDay(instant: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(instant));
}

/**
 * The service's reason for refusing a code, in the console's own words.
 *
 * Only `details.refusal` and the few values a sentence names (`plan`, `interval`, `currency`,
 * `starts_at`) are read, and each is matched against what it may be. The service's `message`
 * and `reason` are never shown, so nothing it writes reaches the customer as it wrote it.
 */
export function couponRefusalMessage(details: Readonly<Record<string, unknown>>): string {
  switch (details.refusal) {
    case "unknown":
      return "This code is not valid.";
    case "inactive":
      return "This code is no longer active.";
    case "not_started": {
      const starts = typeof details.starts_at === "string" ? Date.parse(details.starts_at) : NaN;
      return Number.isFinite(starts)
        ? `This code can be used from ${couponDay(starts)}.`
        : "This code cannot be used yet.";
    }
    case "expired":
      return "This code has expired.";
    case "plan":
      if (details.plan === "pro" || details.plan === "desk") {
        return `This code is not for the ${planLabel(details.plan)} plan.`;
      }
      return "This code is not for that plan.";
    case "interval":
      if (details.interval === "monthly" || details.interval === "yearly") {
        return `This code is not for ${details.interval} billing.`;
      }
      return "This code is not for that billing period.";
    case "currency":
      if (details.currency === "INR") return "This code is not for payments in rupees.";
      if (details.currency === "USD") return "This code is not for payments in US dollars.";
      return "This code is not for payments in that currency.";
    case "used_up":
      return "This code has been used as many times as it can be.";
    case "held":
      return "Every remaining use of this code is held by a checkout in progress. Try again in half an hour.";
    case "account_limit":
      return "You have already used this code.";
    case "staff_plan":
      return "This code cannot be used while your plan is one our team set. Write to support.";
    case "not_offered":
      return "This code is not for any plan on sale.";
    case "unavailable":
      return "This code cannot be used right now. Subscribe without it, or write to support.";
    default:
      return COUPON_REFUSED_FALLBACK;
  }
}

/**
 * Over the hourly limit on code checks. The service says how long is left; anything that is
 * not a sensible number of seconds is said as "later" rather than shown.
 */
export function couponRateLimitMessage(details: Readonly<Record<string, unknown>>): string {
  const seconds = details.retry_after_seconds;
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 && seconds <= 7200) {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return `Too many discount codes have been tried on this account. Try again in ${minutes} ${
      minutes === 1 ? "minute" : "minutes"
    }.`;
  }
  return "Too many discount codes have been tried on this account. Try again later.";
}

/** "50% off" or "₹500 off". */
export function couponOffLabel(
  terms: Pick<CouponTerms, "kind" | "percentOff" | "amountOff" | "currency">,
): string {
  if (terms.kind === "percent" && terms.percentOff !== null) return `${terms.percentOff}% off`;
  if (terms.kind === "amount" && terms.amountOff !== null && terms.currency) {
    return `${formatMoney(terms.amountOff, terms.currency)} off`;
  }
  return "A discount";
}

/** The line beside an applied code: what it takes off, and for how long. */
export function couponTermsLine(terms: CouponTerms): string {
  const off = couponOffLabel(terms);
  if (terms.duration === "forever" || terms.cycles === null) return `${off} every billing cycle.`;
  return terms.cycles === 1
    ? `${off} the first billing cycle.`
    : `${off} the first ${terms.cycles} billing cycles.`;
}

/** What a code does to one card's price: how long the lower price lasts, and what follows. */
export function couponQuoteLine(code: string, quote: CouponQuote): string {
  const word = intervalWord(quote.interval);
  const discounted = formatMoney(quote.discountedAmount, quote.currency);
  if (quote.cycles === null) {
    return `With ${code}: ${discounted} every ${word} for as long as the subscription runs.`;
  }
  const span = quote.cycles === 1 ? `the first ${word}` : `the first ${quote.cycles} ${word}s`;
  return `With ${code}: ${discounted} a ${word} for ${span}, then ${priceLine(quote.amount, quote.currency, quote.interval)}.`;
}

export function findQuote(
  quotes: readonly CouponQuote[],
  plan: string,
  interval: string,
  currency: string,
): CouponQuote | undefined {
  return quotes.find(
    (quote) => quote.plan === plan && quote.interval === interval && quote.currency === currency,
  );
}
