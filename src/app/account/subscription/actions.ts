"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  addonConfirmationOf,
  CANCEL_RENEWAL_CONFIRMATION,
  PAYMENT_BEING_CONFIRMED,
  checkoutRequestSchema,
  checkoutResponseSchema,
  confirmationOf,
  couponCheckRequestSchema,
  couponRateLimitMessage,
  couponRefusalMessage,
  normaliseCouponCode,
  type CancelRenewalState,
  type CheckoutStart,
  type Confirmation,
  type CouponCheck,
  type PaidPlan,
  type BillingInterval,
} from "@/lib/account/billing";
import { addonCancelRequestSchema, addonCheckoutRequestSchema } from "@/lib/account/commerce";
import {
  AccountApiRequestError,
  cancelAccountApiAddon,
  cancelAccountApiSubscription,
  startAccountApiAddonCheckout,
  checkAccountApiCoupon,
  confirmAccountApiCheckout,
  startAccountApiCheckout,
} from "@/lib/admin/account-api";
import { requireMutationAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

/**
 * Subscribing, confirming a payment, and stopping a renewal.
 *
 * Same-origin first, then the session's own token: no account id is ever taken from the
 * browser, so there is nothing a page could send that names somebody else's subscription.
 * What Razorpay Checkout hands the browser is passed to the service as it is, checked there
 * against Razorpay, and only the service's answer says whether anything was paid.
 */

const SUBSCRIPTION_PATH = "/account/subscription";
const WELCOME_PATH = "/account/welcome";

async function sessionToken(): Promise<string | null> {
  await requireSameOriginServerAction();
  const azure = await createServerAzureClient();
  return azure.getAccessToken() || null;
}

const PASSKEY_OWED = "Confirm it is you with your passkey (reload the page), then try again.";

/** Raised inside an action's try, so its catch says the passkey sentence through `describe`. */
class PasskeyOwedError extends Error {}

/**
 * The session's token for a change that starts or ends a plan or an add-on. Like every other
 * account write, it is refused while the session still owes its passkey. Checking a code and
 * confirming a payment already made at Razorpay do not ask: the first changes nothing, and
 * stopping the second would only leave a paid plan unconfirmed.
 */
async function mutationToken(): Promise<string | null> {
  const token = await sessionToken();
  if (!token) return null;
  const { decision } = await requireMutationAssurance();
  if (decision === "challenge-required") throw new PasskeyOwedError();
  if (decision !== "satisfied") throw new Error("The passkey state could not be read.");
  return token;
}

/** The service's refusals in words a customer can act on; nothing of Razorpay's own text. */
function describe(error: unknown, fallback: string): string {
  if (error instanceof PasskeyOwedError) return PASSKEY_OWED;
  if (!(error instanceof AccountApiRequestError)) return fallback;
  const reason = typeof error.details.reason === "string" ? error.details.reason : "";
  if (error.code === "payments_unavailable") {
    return "Paying online is not available right now. Write to support to change your plan.";
  }
  if (error.code === "billing_conflict") {
    if (reason === "already_subscribed") return "You are already on that plan.";
    if (reason === "already_scheduled") return "That plan is already set to start at your renewal.";
    if (reason === "checkout_in_progress") {
      return "A checkout is already being prepared. Wait a moment and try again.";
    }
    if (reason === "payment_being_confirmed") return PAYMENT_BEING_CONFIRMED;
    if (reason === "no_subscription") return "There is no subscription to cancel.";
    if (reason === "plan_required") return "Buy a plan first: an add-on goes on top of a plan.";
    if (reason === "addon_not_for_plan") return "That add-on is not offered on your plan.";
    if (reason === "plan_set_by_staff")
      return "Your plan was set by our team. Write to support to change it.";
  }
  if (error.code === "signature_invalid") {
    return "That payment could not be verified. If you were charged, contact support.";
  }
  if (error.status === 401) return "Sign in again to continue.";
  if (error.status === 429) return "Too many attempts. Wait a moment and try again.";
  return fallback;
}

/** The service refused a discount code: `details.refusal` says why. */
function isCouponRefusal(error: unknown): error is AccountApiRequestError {
  return error instanceof AccountApiRequestError && error.code === "coupon_refused";
}

/** The account has used up its hour of code checks; a refused code at checkout counts too. */
function isCouponCheckLimit(error: unknown): error is AccountApiRequestError {
  return (
    error instanceof AccountApiRequestError &&
    error.status === 429 &&
    error.details.reason === "coupon_checks"
  );
}

/**
 * The page's choice with any discount code upper-cased, as the service stores codes. Nothing
 * else is changed: the strict schema then refuses whatever the page should not have sent.
 */
function withNormalisedCode(input: unknown, field: "code" | "coupon"): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const record = input as Record<string, unknown>;
  if (!(field in record)) return input;
  return { ...record, [field]: normaliseCouponCode(record[field]) };
}

/**
 * What a discount code takes off each plan for sale, for the cards to show before paying.
 *
 * Only the code and the currency go to the service, with the session's own token: there is
 * no account in the request to name. A refusal is said in the console's words from
 * `details.refusal`, and the hourly limit on checks says how long is left.
 */
export async function checkCoupon(input: unknown): Promise<CouponCheck> {
  const normalised = withNormalisedCode(input, "code");
  const parsed = couponCheckRequestSchema.safeParse(normalised);
  if (!parsed.success) {
    const typed = (normalised as { code?: unknown } | null)?.code;
    return {
      status: "refused",
      message: typed === "" ? "Enter a discount code." : "This code is not valid.",
    };
  }
  try {
    const token = await sessionToken();
    if (!token) return { status: "error", message: "Sign in again to use a discount code." };
    const answer = await checkAccountApiCoupon(token, parsed.data, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    return {
      status: "applied",
      code: answer.coupon.code,
      terms: {
        kind: answer.coupon.kind,
        percentOff: answer.coupon.percent_off,
        amountOff: answer.coupon.amount_off,
        currency: answer.coupon.currency,
        duration: answer.coupon.duration,
        cycles: answer.coupon.cycles,
        plans: answer.coupon.plans,
        intervals: answer.coupon.intervals,
      },
      quotes: answer.quotes.map((quote) => ({
        plan: quote.plan,
        interval: quote.interval,
        currency: quote.currency,
        amount: quote.amount,
        discount: quote.discount,
        discountedAmount: quote.discounted_amount,
        cycles: quote.cycles,
      })),
    };
  } catch (error) {
    if (isCouponRefusal(error)) {
      return { status: "refused", message: couponRefusalMessage(error.details) };
    }
    if (isCouponCheckLimit(error)) {
      return { status: "error", message: couponRateLimitMessage(error.details) };
    }
    return {
      status: "error",
      message: describe(error, "The code could not be checked. Try again."),
    };
  }
}

export async function startCheckout(input: unknown): Promise<CheckoutStart> {
  const parsed = checkoutRequestSchema.safeParse(withNormalisedCode(input, "coupon"));
  if (!parsed.success) return { status: "error", message: "Choose a plan to subscribe to." };
  const { plan, interval, currency, coupon } = parsed.data;
  try {
    const token = await mutationToken();
    if (!token) return { status: "error", message: "Sign in again to subscribe." };
    const checkout = await startAccountApiCheckout(
      token,
      { plan, interval, currency, ...(coupon ? { coupon } : {}) },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    return {
      status: "ready",
      checkout: {
        key: checkout.key_id,
        subscription_id: checkout.subscription_id,
        name: checkout.name,
        description: checkout.description,
        prefill: checkout.prefill,
        plan: checkout.plan as PaidPlan,
        interval: checkout.interval as BillingInterval,
        currency: checkout.currency,
        amount: checkout.amount,
        startsAt: checkout.starts_at,
        replacesCurrent: checkout.replaces_current,
        testMode: checkout.mode === "test",
        coupon: checkout.coupon
          ? {
              code: checkout.coupon.code,
              discount: checkout.coupon.discount,
              discountedAmount: checkout.coupon.discounted_amount,
              cycles: checkout.coupon.cycles,
            }
          : null,
      },
    };
  } catch (error) {
    // The code went stale between being checked and being paid with (it expired, or its last
    // use went): nothing was started, and the page drops the code and says why.
    if (isCouponRefusal(error)) {
      return { status: "coupon_refused", message: couponRefusalMessage(error.details) };
    }
    if (isCouponCheckLimit(error)) {
      return { status: "error", message: couponRateLimitMessage(error.details) };
    }
    if (
      error instanceof AccountApiRequestError &&
      error.code === "billing_conflict" &&
      error.details.reason === "payment_being_confirmed"
    ) {
      // An open checkout is paid or authorised at Razorpay: the page offers nothing more
      // until that payment is confirmed here.
      return { status: "awaiting_confirmation", message: PAYMENT_BEING_CONFIRMED };
    }
    return {
      status: "error",
      message: describe(error, "Checkout could not be started. Try again."),
    };
  }
}

/**
 * What Checkout's success handler received. Sent on to the service, which checks the
 * signature, makes sure the subscription is this account's and asks Razorpay; the page asks
 * again every few seconds until the service says the plan is paid for.
 */
export async function confirmCheckout(input: unknown): Promise<Confirmation> {
  const parsed = checkoutResponseSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "Razorpay did not return a payment this page can check." };
  }
  try {
    const token = await sessionToken();
    if (!token) return { status: "error", message: "Sign in again to finish." };
    const billing = await confirmAccountApiCheckout(token, parsed.data, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    const outcome = confirmationOf(billing, parsed.data.razorpay_subscription_id);
    if (outcome.status === "confirmed") revalidatePath(SUBSCRIPTION_PATH);
    return outcome;
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status >= 400 && error.status < 500) {
      return { status: "error", message: describe(error, "That payment could not be confirmed.") };
    }
    // The service or Razorpay is slow: keep waiting rather than call it a failure.
    return { status: "waiting" };
  }
}

/**
 * An add-on's checkout. The same shape as a plan's, so the page opens Razorpay's Checkout on it
 * the same way; the service refuses one with no plan under it.
 */
export async function startAddonCheckout(input: unknown): Promise<CheckoutStart> {
  const parsed = addonCheckoutRequestSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "Choose an add-on to buy." };
  try {
    const token = await mutationToken();
    if (!token) return { status: "error", message: "Sign in again to buy." };
    const checkout = await startAccountApiAddonCheckout(token, parsed.data, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    return {
      status: "ready",
      checkout: {
        key: checkout.key_id,
        subscription_id: checkout.subscription_id,
        name: checkout.name,
        description: checkout.description,
        prefill: checkout.prefill,
        // An add-on rides on the plan's checkout options; its key is in `addon`.
        plan: "pro",
        interval: checkout.interval as BillingInterval,
        currency: checkout.currency,
        amount: checkout.amount,
        startsAt: checkout.starts_at,
        replacesCurrent: checkout.replaces_current,
        testMode: checkout.mode === "test",
        coupon: null,
        addon: parsed.data.addon,
      },
    };
  } catch (error) {
    if (
      error instanceof AccountApiRequestError &&
      error.code === "billing_conflict" &&
      error.details.reason === "payment_being_confirmed"
    ) {
      return { status: "awaiting_confirmation", message: PAYMENT_BEING_CONFIRMED };
    }
    return {
      status: "error",
      message: describe(error, "Checkout could not be started. Try again."),
    };
  }
}

/** What Checkout's success handler received for an add-on, confirmed as a plan's is. */
export async function confirmAddonCheckout(input: unknown): Promise<Confirmation> {
  const parsed = checkoutResponseSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "Razorpay did not return a payment this page can check." };
  }
  try {
    const token = await sessionToken();
    if (!token) return { status: "error", message: "Sign in again to finish." };
    const billing = await confirmAccountApiCheckout(token, parsed.data, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    const outcome = addonConfirmationOf(billing, parsed.data.razorpay_subscription_id);
    if (outcome.status === "confirmed") {
      revalidatePath(SUBSCRIPTION_PATH);
      revalidatePath(WELCOME_PATH);
    }
    return outcome;
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status >= 400 && error.status < 500) {
      return { status: "error", message: describe(error, "That payment could not be confirmed.") };
    }
    return { status: "waiting" };
  }
}

/** Stop one add-on renewing. The add-on's key is checked against the shape keys have. */
export async function cancelAddon(
  _previous: CancelRenewalState,
  formData: FormData,
): Promise<CancelRenewalState> {
  const parsed = addonCancelRequestSchema.safeParse({ addon: formData.get("addon") });
  if (!parsed.success) return { status: "error", message: "Choose an add-on to cancel." };
  const typed = String(formData.get("confirmation") ?? "")
    .trim()
    .toLowerCase();
  if (typed !== CANCEL_RENEWAL_CONFIRMATION) {
    return { status: "error", message: `Type ${CANCEL_RENEWAL_CONFIRMATION} to confirm.` };
  }
  try {
    const token = await mutationToken();
    if (!token) return { status: "error", message: "Sign in again to cancel." };
    await cancelAccountApiAddon(token, parsed.data.addon, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    revalidatePath(SUBSCRIPTION_PATH);
    return {
      status: "success",
      message: "This add-on will not renew. It stays until its paid period ends.",
    };
  } catch (error) {
    return {
      status: "error",
      message: describe(error, "The add-on could not be cancelled. Try again."),
    };
  }
}

export async function cancelRenewal(
  _previous: CancelRenewalState,
  formData: FormData,
): Promise<CancelRenewalState> {
  const typed = String(formData.get("confirmation") ?? "")
    .trim()
    .toLowerCase();
  if (typed !== CANCEL_RENEWAL_CONFIRMATION) {
    return { status: "error", message: `Type ${CANCEL_RENEWAL_CONFIRMATION} to confirm.` };
  }
  try {
    const token = await mutationToken();
    if (!token) return { status: "error", message: "Sign in again to cancel." };
    await cancelAccountApiSubscription(token, { idempotencyKey: `portal-${randomUUID()}` });
    revalidatePath(SUBSCRIPTION_PATH);
    return {
      status: "success",
      message: "Your subscription will not renew. Your plan stays until the paid period ends.",
    };
  } catch (error) {
    return {
      status: "error",
      message: describe(error, "The renewal could not be cancelled. Try again."),
    };
  }
}
