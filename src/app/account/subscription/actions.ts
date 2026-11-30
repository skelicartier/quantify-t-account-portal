"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  CANCEL_RENEWAL_CONFIRMATION,
  PAYMENT_BEING_CONFIRMED,
  checkoutRequestSchema,
  checkoutResponseSchema,
  confirmationOf,
  type CancelRenewalState,
  type CheckoutStart,
  type Confirmation,
  type PaidPlan,
  type BillingInterval,
} from "@/lib/account/billing";
import {
  AccountApiRequestError,
  cancelAccountApiSubscription,
  confirmAccountApiCheckout,
  startAccountApiCheckout,
} from "@/lib/admin/account-api";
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

async function sessionToken(): Promise<string | null> {
  await requireSameOriginServerAction();
  const azure = await createServerAzureClient();
  return azure.getAccessToken() || null;
}

/** The service's refusals in words a customer can act on; nothing of Razorpay's own text. */
function describe(error: unknown, fallback: string): string {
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
  }
  if (error.code === "signature_invalid") {
    return "That payment could not be verified. If you were charged, contact support.";
  }
  if (error.status === 401) return "Sign in again to continue.";
  if (error.status === 429) return "Too many attempts. Wait a moment and try again.";
  return fallback;
}

export async function startCheckout(input: unknown): Promise<CheckoutStart> {
  const parsed = checkoutRequestSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "Choose a plan to subscribe to." };
  try {
    const token = await sessionToken();
    if (!token) return { status: "error", message: "Sign in again to subscribe." };
    const checkout = await startAccountApiCheckout(token, parsed.data, {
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
        plan: checkout.plan as PaidPlan,
        interval: checkout.interval as BillingInterval,
        currency: checkout.currency,
        amount: checkout.amount,
        startsAt: checkout.starts_at,
        replacesCurrent: checkout.replaces_current,
        testMode: checkout.mode === "test",
      },
    };
  } catch (error) {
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
    const token = await sessionToken();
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
