/**
 * One payment, from asking the server for a checkout to the service saying it is paid for.
 *
 * The welcome page pays for a plan and then each add-on in turn, and the subscription page pays
 * for one add-on at a time; both walk the same steps, so they share them here: start the
 * checkout on the server, open Razorpay's Checkout on it, hand what Checkout reports to the
 * server, and ask again every few seconds until the service says yes or no. Nothing here marks
 * anything paid: only the service's answer does.
 */
import {
  CONFIRM_POLL_MS,
  CONFIRM_TIMEOUT_MS,
  type CheckoutStart,
  type Confirmation,
} from "@/lib/account/billing";
import {
  checkoutOptions,
  loadRazorpayCheckout,
  type RazorpayConstructor,
  type RazorpayHandlerResponse,
} from "@/lib/account/razorpay-checkout";

export type PaymentOutcome =
  | { kind: "confirmed"; scheduled: boolean }
  /** Closed without paying. Nothing was charged. */
  | { kind: "dismissed" }
  /** Razorpay said the payment did not go through. */
  | { kind: "failed"; message: string }
  /** The server would not start it, or refused the confirmation. */
  | { kind: "error"; message: string }
  /** Paid, perhaps, and not yet confirmed: nothing more is offered until the page is loaded again. */
  | { kind: "slow" };

export type PaymentSteps = {
  start: () => Promise<CheckoutStart>;
  confirm: (response: RazorpayHandlerResponse) => Promise<Confirmation>;
  loadCheckout?: () => Promise<RazorpayConstructor>;
  pollMs?: number;
  timeoutMs?: number;
  /** False once the page has gone: nothing more is asked or set. */
  alive: () => boolean;
  /** Told when Checkout has opened, and when the payment is being confirmed. */
  onStage?: (stage: "paying" | "confirming") => void;
};

const PAYMENT_FAILED =
  "The payment did not go through. Try again, or pay with another card or UPI app.";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Ask the service whether the payment is confirmed until it says, or the time runs out. */
async function confirmed(
  steps: PaymentSteps,
  response: RazorpayHandlerResponse,
): Promise<PaymentOutcome | null> {
  const deadline = Date.now() + (steps.timeoutMs ?? CONFIRM_TIMEOUT_MS);
  while (steps.alive()) {
    const outcome = await steps.confirm(response);
    if (!steps.alive()) return null;
    if (outcome.status === "confirmed") return { kind: "confirmed", scheduled: outcome.scheduled };
    if (outcome.status === "error") return { kind: "error", message: outcome.message };
    if (Date.now() >= deadline) return { kind: "slow" };
    await wait(steps.pollMs ?? CONFIRM_POLL_MS);
  }
  return null;
}

/** One payment from start to the service's answer. Null when the page went away meanwhile. */
export async function payOnce(steps: PaymentSteps): Promise<PaymentOutcome | null> {
  const [started, Razorpay] = await Promise.all([
    steps.start(),
    (steps.loadCheckout ?? loadRazorpayCheckout)().catch(() => null),
  ]);
  if (!steps.alive()) return null;
  if (started.status === "awaiting_confirmation") return { kind: "slow" };
  if (started.status !== "ready") return { kind: "error", message: started.message };
  if (!Razorpay) {
    return {
      kind: "error",
      message: "Razorpay's checkout could not be loaded. Check your connection and try again.",
    };
  }
  const reported = await new Promise<
    { kind: "paid"; response: RazorpayHandlerResponse } | { kind: "dismissed" } | { kind: "failed" }
  >((resolve) => {
    // A failed attempt leaves Checkout open for another card or UPI app, so it ends nothing by
    // itself: a payment after it still arrives here, and closing after it says it failed.
    let failed = false;
    const checkout = new Razorpay(
      checkoutOptions(started.checkout, {
        onPaid: (response) => resolve({ kind: "paid", response }),
        onDismiss: () => resolve(failed ? { kind: "failed" } : { kind: "dismissed" }),
      }),
    );
    checkout.on?.("payment.failed", () => {
      failed = true;
    });
    steps.onStage?.("paying");
    checkout.open();
  });
  if (!steps.alive()) return null;
  if (reported.kind === "dismissed") return { kind: "dismissed" };
  if (reported.kind === "failed") return { kind: "failed", message: PAYMENT_FAILED };
  steps.onStage?.("confirming");
  return confirmed(steps, reported.response);
}
