"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import { LocalTime } from "@/components/ui/local-time";
import { Spinner } from "@/components/ui/spinner";
import {
  CONFIRM_POLL_MS,
  CONFIRM_TIMEOUT_MS,
  PAID_PLANS,
  PAYMENT_BEING_CONFIRMED,
  findOffer,
  formatMoney,
  intervalLabel,
  intervalWord,
  offeredCurrencies,
  offeredIntervals,
  planAction,
  type BillingCurrency,
  type BillingInterval,
  type CheckoutStart,
  type Confirmation,
  type PaidPlan,
} from "@/lib/account/billing";
import {
  checkoutOptions,
  documentLoadPath,
  loadRazorpayCheckout,
  reloadDocument as reloadThisDocument,
  type RazorpayConstructor,
  type RazorpayHandlerResponse,
} from "@/lib/account/razorpay-checkout";
import type { AccountApiBillingOffer, AccountApiBillingState } from "@/lib/admin/account-api";
import {
  featureLabel,
  featureUnit,
  formatAllowance,
  planDefault,
  planDescription,
  planLabel,
  type FeatureKey,
} from "@/lib/admin/plan-catalogue";

type BillingPlansProps = {
  offers: readonly AccountApiBillingOffer[];
  billing: AccountApiBillingState;
  startCheckout: (input: {
    plan: PaidPlan;
    interval: BillingInterval;
    currency: BillingCurrency;
  }) => Promise<CheckoutStart>;
  confirmCheckout: (input: RazorpayHandlerResponse) => Promise<Confirmation>;
  /** Replaced in tests; the page uses Razorpay's own script. */
  loadCheckout?: () => Promise<RazorpayConstructor>;
  /** Replaced in tests: where this document was loaded, and loading it again. */
  documentPath?: () => string | null;
  reloadDocument?: () => void;
  pollMs?: number;
  timeoutMs?: number;
};

type Phase =
  | { kind: "idle" }
  | { kind: "opening"; plan: PaidPlan }
  | { kind: "paying"; plan: PaidPlan }
  | { kind: "confirming"; plan: PaidPlan }
  | { kind: "confirmed"; plan: PaidPlan; scheduled: boolean }
  | { kind: "slow" }
  | { kind: "error"; message: string };

/** The allowances a plan card lists: what differs most between Pro and Desk. */
const CARD_FEATURES: readonly FeatureKey[] = [
  "ai_chat",
  "deep_research",
  "watchlists",
  "history_years",
];

function allowance(plan: PaidPlan, feature: FeatureKey): string {
  const value = planDefault(plan, feature);
  if (value.kind === "boolean") return value.enabled ? "Included" : "Not included";
  const unit = featureUnit(feature);
  return `${formatAllowance(value.limit)}${unit && value.limit !== null ? ` ${unit}` : ""}`;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ask the service, every `pollMs`, whether the payment Checkout reported is confirmed, until it
 * says yes or no, or `timeoutMs` passes. Outside the component: it runs from Checkout's
 * handler, long after any render, and reads the clock.
 */
async function waitForConfirmation(
  confirmCheckout: (input: RazorpayHandlerResponse) => Promise<Confirmation>,
  response: RazorpayHandlerResponse,
  { pollMs, timeoutMs, alive }: { pollMs: number; timeoutMs: number; alive: () => boolean },
): Promise<Confirmation | { status: "slow" } | null> {
  const deadline = Date.now() + timeoutMs;
  while (alive()) {
    const outcome = await confirmCheckout(response);
    if (!alive()) return null;
    if (outcome.status !== "waiting") return outcome;
    if (Date.now() >= deadline) return { status: "slow" };
    await wait(pollMs);
  }
  return null;
}

/**
 * The plans for sale, with Razorpay's price for each, and the button that pays for one.
 *
 * Pressing it asks the server for a subscription, opens Razorpay's Checkout on it with the
 * account's email filled in, and after Checkout reports a payment shows "Confirming payment"
 * until the service says the plan is paid for. Nothing on this page marks anything paid: the
 * service decides, from what Razorpay tells it.
 */
export function BillingPlans({
  offers,
  billing,
  startCheckout,
  confirmCheckout,
  loadCheckout = loadRazorpayCheckout,
  documentPath = documentLoadPath,
  reloadDocument = reloadThisDocument,
  pollMs = CONFIRM_POLL_MS,
  timeoutMs = CONFIRM_TIMEOUT_MS,
}: BillingPlansProps) {
  const router = useRouter();
  const intervals = offeredIntervals(offers);
  const currencies = offeredCurrencies(offers);
  const [interval, setBillingInterval] = useState<BillingInterval>(
    billing.subscription?.interval === "yearly" && intervals.includes("yearly")
      ? "yearly"
      : (intervals[0] ?? "monthly"),
  );
  const [currency, setCurrency] = useState<BillingCurrency>(
    billing.subscription?.currency === "USD" && currencies.includes("USD")
      ? "USD"
      : (currencies[0] ?? "INR"),
  );
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const alive = useRef(true);
  const purchasable = offers.some((offer) => offer.available);

  useEffect(() => {
    alive.current = true;
    // Reached without loading this page (a redirect after signing in), the document has the
    // policy of the page it came from, which does not let Checkout run: load it as itself.
    const loadedAt = purchasable ? documentPath() : null;
    if (loadedAt !== null && loadedAt !== window.location.pathname) {
      reloadDocument();
      return;
    }
    // Fetched while the person reads the page, so pressing a button opens Checkout at once.
    if (purchasable) loadCheckout().catch(() => undefined);
    return () => {
      alive.current = false;
    };
  }, [purchasable, loadCheckout, documentPath, reloadDocument]);

  const busy = phase.kind === "opening" || phase.kind === "paying" || phase.kind === "confirming";
  // A payment Razorpay may already have taken and this service has not yet confirmed: nothing
  // is offered until the page is loaded again, so a customer cannot pay twice for one plan.
  const locked = busy || phase.kind === "slow";
  const paying = billing.subscription;
  const changing =
    paying &&
    (paying.standing === "active" ||
      paying.standing === "past_due" ||
      paying.standing === "cancelling");
  const renewal = paying?.paid_through ?? paying?.current_end ?? null;

  async function confirm(plan: PaidPlan, response: RazorpayHandlerResponse) {
    setPhase({ kind: "confirming", plan });
    const outcome = await waitForConfirmation(confirmCheckout, response, {
      pollMs,
      timeoutMs,
      alive: () => alive.current,
    });
    if (outcome === null) return;
    if (outcome.status === "confirmed") {
      setPhase({ kind: "confirmed", plan, scheduled: outcome.scheduled });
      router.refresh();
    } else if (outcome.status === "error") {
      setPhase({ kind: "error", message: outcome.message });
    } else {
      setPhase({ kind: "slow" });
    }
  }

  async function subscribe(plan: PaidPlan) {
    setPhase({ kind: "opening", plan });
    const [started, Razorpay] = await Promise.all([
      startCheckout({ plan, interval, currency }),
      loadCheckout().catch(() => null),
    ]);
    if (!alive.current) return;
    if (started.status === "awaiting_confirmation") {
      setPhase({ kind: "slow" });
      return;
    }
    if (started.status === "error" || started.status === "coupon_refused") {
      setPhase({ kind: "error", message: started.message });
      return;
    }
    if (!Razorpay) {
      setPhase({
        kind: "error",
        message: "Razorpay's checkout could not be loaded. Check your connection and try again.",
      });
      return;
    }
    const checkout = new Razorpay(
      checkoutOptions(started.checkout, {
        onPaid: (response) => void confirm(plan, response),
        onDismiss: () => {
          if (alive.current)
            setPhase((current) => (current.kind === "paying" ? { kind: "idle" } : current));
        },
      }),
    );
    checkout.on?.("payment.failed", () => {
      if (!alive.current) return;
      setPhase({
        kind: "error",
        message: "The payment did not go through. Try again, or pay with another card or UPI app.",
      });
    });
    setPhase({ kind: "paying", plan });
    checkout.open();
  }

  return (
    <div className="stack">
      {(intervals.length > 1 || currencies.length > 1 || billing.mode === "test") && (
        <div className="billing-plans__controls">
          {intervals.length > 1 && (
            <div className="segmented" role="group" aria-label="Billing period">
              {intervals.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={interval === option}
                  onClick={() => setBillingInterval(option)}
                  disabled={locked}
                >
                  {intervalLabel(option)}
                </button>
              ))}
            </div>
          )}
          {currencies.length > 1 && (
            <div className="segmented" role="group" aria-label="Currency">
              {currencies.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={currency === option}
                  onClick={() => setCurrency(option)}
                  disabled={locked}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
          {billing.mode === "test" && <Badge>Test mode</Badge>}
        </div>
      )}

      <div className="card-grid card-grid--2">
        {PAID_PLANS.map((plan) => {
          const offer = findOffer(offers, plan, interval, currency);
          const action = planAction(plan, interval, currency, billing);
          const titleId = `billing-plan-${plan}`;
          return (
            <Card
              key={plan}
              titleId={titleId}
              title={planLabel(plan)}
              description={planDescription(plan)}
              important={billing.subscription?.plan === plan && Boolean(changing)}
              actions={
                action && (
                  <Button
                    variant={action.disabled ? "default" : "primary"}
                    onClick={() => void subscribe(plan)}
                    disabled={action.disabled || locked || !offer?.available}
                    busy={phase.kind === "opening" && phase.plan === plan}
                    aria-describedby={titleId}
                  >
                    {action.label}
                  </Button>
                )
              }
            >
              <p className="billing-plans__price">
                {offer?.available && offer.amount !== null ? (
                  <>
                    <span className="num">{formatMoney(offer.amount, offer.currency)}</span>{" "}
                    <span className="quiet">a {intervalWord(interval)}</span>
                  </>
                ) : (
                  <span className="quiet">Price unavailable</span>
                )}
              </p>
              <KeyValue>
                {CARD_FEATURES.map((feature) => (
                  <KeyValueRow key={feature} label={featureLabel(feature)}>
                    {allowance(plan, feature)}
                  </KeyValueRow>
                ))}
              </KeyValue>
            </Card>
          );
        })}
      </div>

      {phase.kind === "confirming" && (
        <div className="billing-confirming" role="status" aria-live="polite">
          <Spinner size="block" />
          <p className="billing-confirming__title">Confirming payment</p>
          <p className="quiet">
            Waiting for Razorpay to confirm your payment for {planLabel(phase.plan)}. This usually
            takes a few seconds. Keep this page open.
          </p>
        </div>
      )}
      {phase.kind === "confirmed" && (
        <Callout role="status" tone="success" compact>
          {phase.scheduled
            ? `${planLabel(phase.plan)} is set to start when your current paid period ends.`
            : `Payment confirmed. This account is on ${planLabel(phase.plan)}.`}
        </Callout>
      )}
      {phase.kind === "slow" && (
        <Callout role="status" tone="attention" compact>
          {PAYMENT_BEING_CONFIRMED}
        </Callout>
      )}
      {phase.kind === "error" && (
        <Callout role="alert" tone="danger" compact>
          {phase.message}
        </Callout>
      )}

      <p className="page-note">
        {changing && renewal ? (
          <>
            A change of plan starts when the current paid period ends, on{" "}
            <LocalTime value={renewal} />. You authorise it now; its first charge is on that date.
          </>
        ) : (
          <>
            Paid in {currency === "USD" ? "US dollars" : "rupees"} through Razorpay, charged now and
            then every {intervalWord(interval)} until you cancel.
          </>
        )}
      </p>
    </div>
  );
}
