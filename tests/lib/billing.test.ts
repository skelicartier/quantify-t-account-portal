import {
  cancelMode,
  checkoutRequestSchema,
  checkoutResponseSchema,
  confirmationOf,
  formatMoney,
  offeredCurrencies,
  offeredIntervals,
  paymentMethodLabel,
  planAction,
  priceLine,
  standingLabel,
} from "@/lib/account/billing";
import { OFFERS, PAID_PRO, SUBSCRIPTION_ID, billingState, subscription } from "../fixtures/billing";

describe("money as a person reads it", () => {
  it("prints whole smallest units in the currency, never a float", () => {
    expect(formatMoney(249900, "INR")).toBe("₹2,499");
    expect(formatMoney(249950, "INR")).toBe("₹2,499.50");
    expect(formatMoney(24990000, "INR")).toBe("₹2,49,900");
    expect(formatMoney(3900, "USD")).toBe("$39");
    expect(priceLine(2499000, "INR", "yearly")).toBe("₹24,990 a year");
  });

  it("offers only the periods and currencies something is sold in", () => {
    expect(offeredIntervals(OFFERS)).toEqual(["monthly", "yearly"]);
    expect(offeredCurrencies(OFFERS)).toEqual(["INR"]);
  });

  it("names a payment method by network and last four digits at most", () => {
    expect(paymentMethodLabel({ method: "card", network: "Visa", last4: "1111" })).toBe(
      "Visa ending 1111",
    );
    expect(paymentMethodLabel({ method: "upi", network: "", last4: "" })).toBe("UPI");
    expect(paymentMethodLabel(null)).toBe("Not on file");
  });
});

describe("what the page sends", () => {
  it("asks for a checkout with a plan, a period and a currency and nothing else", () => {
    expect(
      checkoutRequestSchema.safeParse({ plan: "pro", interval: "monthly", currency: "INR" })
        .success,
    ).toBe(true);
    for (const body of [
      { plan: "teams", interval: "monthly", currency: "INR" },
      { plan: "pro", interval: "weekly", currency: "INR" },
      { plan: "pro", interval: "monthly", currency: "EUR" },
      { plan: "pro", interval: "monthly", currency: "INR", account_id: "someone-else" },
    ]) {
      expect(checkoutRequestSchema.safeParse(body).success).toBe(false);
    }
  });

  it("passes on only the three ids Checkout returns, in Razorpay's shapes", () => {
    const good = {
      razorpay_payment_id: "pay_PRO00000000001",
      razorpay_subscription_id: SUBSCRIPTION_ID,
      razorpay_signature: "a".repeat(64),
    };
    expect(checkoutResponseSchema.safeParse(good).success).toBe(true);
    expect(checkoutResponseSchema.safeParse({ ...good, razorpay_signature: "x" }).success).toBe(
      false,
    );
    expect(checkoutResponseSchema.safeParse({ ...good, paid: true }).success).toBe(false);
    expect(
      checkoutResponseSchema.safeParse({ ...good, razorpay_subscription_id: "../x" }).success,
    ).toBe(false);
  });
});

describe("a payment is confirmed only by the service", () => {
  it("waits until the service says the subscription is paid for", () => {
    const created = billingState({
      subscription: subscription({ status: "created", standing: "awaiting_payment" }),
    });
    expect(confirmationOf(created, SUBSCRIPTION_ID)).toEqual({ status: "waiting" });
    expect(confirmationOf(billingState(), SUBSCRIPTION_ID)).toEqual({ status: "waiting" });
    expect(confirmationOf(PAID_PRO, SUBSCRIPTION_ID)).toEqual({
      status: "confirmed",
      scheduled: false,
    });
    expect(confirmationOf(PAID_PRO, "sub_SOMEONEELSE001")).toEqual({ status: "waiting" });
  });

  it("calls a change of plan confirmed when it is set to start", () => {
    const scheduled = billingState({
      subscription: subscription({ standing: "cancelling" }),
      scheduled: subscription({
        razorpay_subscription_id: "sub_DESK0000000001",
        plan: "desk",
        status: "authenticated",
        standing: "scheduled",
      }),
    });
    expect(confirmationOf(scheduled, "sub_DESK0000000001")).toEqual({
      status: "confirmed",
      scheduled: true,
    });
  });
});

describe("the button on each plan", () => {
  it("subscribes from nothing, changes from a paid plan, and is still on the current one", () => {
    expect(planAction("pro", "monthly", "INR", billingState())).toEqual({
      label: "Subscribe to Terminal",
      disabled: false,
    });
    expect(planAction("pro", "monthly", "INR", PAID_PRO)).toEqual({
      label: "Current plan",
      disabled: true,
    });
    expect(planAction("pro", "yearly", "INR", PAID_PRO)).toEqual({
      label: "Change to Terminal",
      disabled: false,
    });
    expect(planAction("desk", "monthly", "INR", PAID_PRO)).toEqual({
      label: "Change to Terminal Pro",
      disabled: false,
    });
    const cancelling = billingState({ subscription: subscription({ standing: "cancelling" }) });
    expect(planAction("pro", "monthly", "INR", cancelling)).toEqual({
      label: "Subscribe again",
      disabled: false,
    });
  });

  it("labels every standing the service sends", () => {
    for (const standing of [
      "none",
      "active",
      "cancelling",
      "past_due",
      "lapsed",
      "scheduled",
      "refunded",
      "halted",
    ]) {
      expect(standingLabel(standing)).not.toBe("Unknown");
    }
  });
});

describe("what cancelling does", () => {
  it("stops a paid-up renewal at the period end, and one behind on payment at once", () => {
    expect(cancelMode(PAID_PRO)).toBe("period_end");
    for (const standing of ["past_due", "lapsed", "halted"]) {
      expect(cancelMode(billingState({ subscription: subscription({ standing }) }))).toBe("now");
    }
    const changing = billingState({
      subscription: subscription({ status: "cancelled", standing: "changing" }),
      scheduled: subscription({
        razorpay_subscription_id: "sub_DESK0000000001",
        plan: "desk",
        standing: "scheduled",
      }),
    });
    expect(cancelMode(changing)).toBe("scheduled");
    expect(cancelMode(billingState())).toBeNull();
    expect(standingLabel("changing")).toBe("Changing plan");
  });

  it("offers a cancel for a refunded subscription and a change of plan with nothing scheduled", () => {
    // Refunded in full is not cancelled: unless it is stopped, Razorpay charges it again at
    // the next renewal, and the backend's cancel route would stop it at once.
    const refunded = billingState({
      subscription: subscription({ status: "active", standing: "refunded" }),
    });
    expect(cancelMode(refunded)).toBe("now");
    // A change whose new subscription is behind on its first charge has no scheduled row,
    // and is still running at Razorpay.
    const changing = billingState({
      subscription: subscription({ status: "cancelled", standing: "changing" }),
    });
    expect(cancelMode(changing)).toBe("now");
  });
});
