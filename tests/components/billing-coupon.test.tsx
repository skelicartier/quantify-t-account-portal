import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AccountBilling } from "@/components/account/account-billing";
import { BillingPlans } from "@/components/account/billing-plans";
import type {
  BillingCurrency,
  CheckoutStart,
  CouponCheck,
  CouponQuote,
} from "@/lib/account/billing";
import type { RazorpayConstructor } from "@/lib/account/razorpay-checkout";
import {
  OFFERS,
  PAID_PRO,
  SUBSCRIPTION_ID,
  billingPayload,
  billingState,
  subscription,
} from "../fixtures/billing";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/account/subscription",
  useSearchParams: () => new URLSearchParams(),
}));

const READY: CheckoutStart = {
  status: "ready",
  checkout: {
    key: "rzp_test_TESTKEY0000001",
    subscription_id: SUBSCRIPTION_ID,
    name: "Quantify Terminal",
    description: "Terminal plan, billed monthly",
    prefill: { email: "user@example.test", name: "Uma Tester" },
    plan: "pro",
    interval: "monthly",
    currency: "INR",
    amount: 249900,
    startsAt: null,
    replacesCurrent: false,
    testMode: true,
    coupon: { code: "LAUNCH50", discount: 124950, discountedAmount: 124950, cycles: 3 },
  },
};

function quote(overrides: Partial<CouponQuote>): CouponQuote {
  return {
    plan: "pro",
    interval: "monthly",
    currency: "INR",
    amount: 249900,
    discount: 124950,
    discountedAmount: 124950,
    cycles: 3,
    ...overrides,
  };
}

/** LAUNCH50: half off the first three monthly cycles of Pro only. */
const APPLIED: CouponCheck = {
  status: "applied",
  code: "LAUNCH50",
  terms: {
    kind: "percent",
    percentOff: 50,
    amountOff: null,
    currency: null,
    duration: "cycles",
    cycles: 3,
    plans: ["pro"],
    intervals: ["monthly"],
  },
  quotes: [quote({})],
};

function fakeRazorpay() {
  const Razorpay = vi.fn(function () {
    return { open: () => undefined, on: () => undefined };
  }) as unknown as RazorpayConstructor;
  return vi.fn(async () => Razorpay);
}

function renderPlans({
  checkCoupon = vi.fn(async (): Promise<CouponCheck> => APPLIED),
  startCheckout = vi.fn(async (): Promise<CheckoutStart> => READY),
  offers = OFFERS,
  billing = billingState(),
}: {
  checkCoupon?: (input: { code: string; currency: BillingCurrency }) => Promise<CouponCheck>;
  startCheckout?: (input: {
    plan: "pro" | "desk";
    interval: "monthly" | "yearly";
    currency: BillingCurrency;
    coupon?: string;
  }) => Promise<CheckoutStart>;
  offers?: typeof OFFERS;
  billing?: ReturnType<typeof billingState>;
} = {}) {
  const checks = vi.fn(checkCoupon);
  const starts = vi.fn(startCheckout);
  render(
    <BillingPlans
      offers={offers}
      billing={billing}
      startCheckout={starts}
      confirmCheckout={vi.fn()}
      checkCoupon={checks}
      loadCheckout={fakeRazorpay()}
    />,
  );
  return { checks, starts };
}

async function apply(user: ReturnType<typeof userEvent.setup>, code: string) {
  await user.click(screen.getByText("Add a discount code"));
  await user.type(screen.getByLabelText("Discount code"), code);
  await user.click(screen.getByRole("button", { name: "Apply" }));
}

it("offers no code field unless the page can check codes", () => {
  render(
    <BillingPlans
      offers={OFFERS}
      billing={billingState()}
      startCheckout={vi.fn()}
      confirmCheckout={vi.fn()}
    />,
  );
  expect(screen.queryByText("Add a discount code")).not.toBeInTheDocument();
});

it("checks a code and shows the discounted price and the cycles it lasts on the card", async () => {
  const user = userEvent.setup();
  const { checks, starts } = renderPlans();

  await apply(user, "launch50");

  expect(checks).toHaveBeenCalledWith({ code: "LAUNCH50", currency: "INR" });
  const pro = screen.getByRole("article", { name: "Terminal" });
  expect(within(pro).getByText("₹1,249.50")).toBeInTheDocument();
  expect(
    within(pro).getByText(
      "With LAUNCH50: ₹1,249.50 a month for the first 3 months, then ₹2,499 a month.",
    ),
  ).toBeInTheDocument();
  const applied = screen.getByRole("group", { name: "Discount code" });
  expect(applied).toHaveTextContent("LAUNCH50 applied: 50% off the first 3 billing cycles.");

  // A plan the code is not for keeps its own price, and says so.
  const desk = screen.getByRole("article", { name: "Terminal Pro" });
  expect(within(desk).getByText("₹9,999")).toBeInTheDocument();
  expect(within(desk).getByText("LAUNCH50 is not for the Terminal Pro plan.")).toBeInTheDocument();

  await user.click(within(pro).getByRole("button", { name: "Subscribe to Terminal" }));
  expect(starts).toHaveBeenCalledWith({
    plan: "pro",
    interval: "monthly",
    currency: "INR",
    coupon: "LAUNCH50",
  });
});

it("sends no code with a plan whose card does not show it", async () => {
  const user = userEvent.setup();
  const { starts } = renderPlans();
  await apply(user, "LAUNCH50");

  await user.click(screen.getByRole("button", { name: "Subscribe to Terminal Pro" }));
  expect(starts).toHaveBeenCalledWith({ plan: "desk", interval: "monthly", currency: "INR" });
});

it("says the code is not for a billing period it does not cover", async () => {
  const user = userEvent.setup();
  renderPlans();
  await apply(user, "LAUNCH50");
  await user.click(screen.getByRole("button", { name: "Yearly" }));

  const pro = screen.getByRole("article", { name: "Terminal" });
  expect(within(pro).getByText("₹24,990")).toBeInTheDocument();
  expect(within(pro).getByText("LAUNCH50 is not for yearly billing.")).toBeInTheDocument();
});

it("says a discount on every cycle without an end", async () => {
  const user = userEvent.setup();
  renderPlans({
    checkCoupon: async () => ({
      status: "applied",
      code: "FLAT500",
      terms: {
        kind: "amount",
        percentOff: null,
        amountOff: 50000,
        currency: "INR",
        duration: "forever",
        cycles: null,
        plans: ["pro"],
        intervals: ["monthly"],
      },
      quotes: [quote({ discount: 50000, discountedAmount: 199900, cycles: null })],
    }),
  });
  await apply(user, "FLAT500");

  const pro = screen.getByRole("article", { name: "Terminal" });
  expect(within(pro).getByText("₹1,999")).toBeInTheDocument();
  expect(
    within(pro).getByText("With FLAT500: ₹1,999 every month for as long as the subscription runs."),
  ).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Discount code" })).toHaveTextContent(
    "FLAT500 applied: ₹500 off every billing cycle.",
  );
});

it("says why a code was refused and leaves the prices as they are", async () => {
  const user = userEvent.setup();
  const { starts } = renderPlans({
    checkCoupon: async () => ({ status: "refused", message: "This code has expired." }),
  });
  await apply(user, "OLD10");

  expect(screen.getByLabelText("Discount code")).toHaveAccessibleDescription(
    expect.stringContaining("This code has expired."),
  );
  expect(
    within(screen.getByRole("article", { name: "Terminal" })).getByText("₹2,499"),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Subscribe to Terminal" }));
  expect(starts).toHaveBeenCalledWith({ plan: "pro", interval: "monthly", currency: "INR" });
});

it("says when the account has tried too many codes", async () => {
  const user = userEvent.setup();
  renderPlans({
    checkCoupon: async () => ({
      status: "error",
      message: "Too many discount codes have been tried on this account. Try again in 25 minutes.",
    }),
  });
  await apply(user, "GUESS1");
  expect(
    screen.getByText(
      "Too many discount codes have been tried on this account. Try again in 25 minutes.",
    ),
  ).toBeInTheDocument();
});

it("asks for a code before checking one", async () => {
  const user = userEvent.setup();
  const { checks } = renderPlans();
  await user.click(screen.getByText("Add a discount code"));
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(checks).not.toHaveBeenCalled();
  expect(screen.getByText("Enter a discount code.")).toBeInTheDocument();
});

it("lets the customer remove the code, which puts the prices back", async () => {
  const user = userEvent.setup();
  const { starts } = renderPlans();
  await apply(user, "LAUNCH50");
  await user.click(screen.getByRole("button", { name: "Remove code" }));

  const pro = screen.getByRole("article", { name: "Terminal" });
  expect(within(pro).getByText("₹2,499")).toBeInTheDocument();
  expect(within(pro).queryByText(/With LAUNCH50/u)).not.toBeInTheDocument();
  await user.click(within(pro).getByRole("button", { name: "Subscribe to Terminal" }));
  expect(starts).toHaveBeenCalledWith({ plan: "pro", interval: "monthly", currency: "INR" });
});

it("drops a code the service refuses at checkout and says why", async () => {
  const user = userEvent.setup();
  renderPlans({
    startCheckout: async () => ({ status: "coupon_refused", message: "This code has expired." }),
  });
  await apply(user, "LAUNCH50");
  await user.click(screen.getByRole("button", { name: "Subscribe to Terminal" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("This code has expired.");
  expect(screen.queryByRole("group", { name: "Discount code" })).not.toBeInTheDocument();
  expect(
    within(screen.getByRole("article", { name: "Terminal" })).getByText("₹2,499"),
  ).toBeInTheDocument();
});

it("prices the code again, once, in a currency it has not been checked in", async () => {
  const user = userEvent.setup();
  const offers = [
    ...OFFERS,
    { plan: "pro", interval: "monthly", currency: "USD", amount: 3900, available: true },
  ];
  const { checks } = renderPlans({
    offers,
    checkCoupon: async ({ currency }) =>
      currency === "USD"
        ? { status: "refused", message: "This code is not for payments in US dollars." }
        : APPLIED,
  });
  await apply(user, "LAUNCH50");

  await user.click(screen.getByRole("button", { name: "USD" }));
  await waitFor(() => expect(checks).toHaveBeenCalledTimes(2));
  expect(checks).toHaveBeenLastCalledWith({ code: "LAUNCH50", currency: "USD" });
  expect(
    await screen.findByText("This code is not for payments in US dollars."),
  ).toBeInTheDocument();
  expect(
    within(screen.getByRole("article", { name: "Terminal" })).getByText("$39"),
  ).toBeInTheDocument();

  // Both answers are kept: switching back and forth asks nothing more.
  await user.click(screen.getByRole("button", { name: "INR" }));
  expect(
    within(screen.getByRole("article", { name: "Terminal" })).getByText("₹1,249.50"),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "USD" }));
  expect(
    within(screen.getByRole("article", { name: "Terminal" })).getByText("$39"),
  ).toBeInTheDocument();
  expect(checks).toHaveBeenCalledTimes(2);
});

it("shows no discounted price on the plan the account is already on", async () => {
  const user = userEvent.setup();
  renderPlans({ billing: PAID_PRO });
  await apply(user, "LAUNCH50");
  const pro = screen.getByRole("article", { name: "Terminal" });
  expect(within(pro).getByRole("button", { name: "Current plan" })).toBeDisabled();
  expect(within(pro).getByText("₹2,499")).toBeInTheDocument();
  expect(within(pro).queryByText(/With LAUNCH50/u)).not.toBeInTheDocument();
});

it("names the code a subscription was taken out with, in one line", () => {
  render(
    <AccountBilling
      billing={{
        status: "ready",
        data: billingPayload({
          ...PAID_PRO,
          subscription: subscription({ coupon_code: "LAUNCH50" }),
        }),
      }}
      invoices={{ status: "unavailable" }}
      startCheckout={vi.fn()}
      confirmCheckout={vi.fn()}
      checkCoupon={vi.fn()}
      cancelAction={vi.fn()}
    />,
  );
  const card = screen.getByRole("article", { name: "Terminal through Razorpay" });
  expect(within(card).getByText(/With discount code/u)).toHaveTextContent(
    "With discount code LAUNCH50",
  );
  // And the field to add one is offered beside the plans.
  expect(screen.getByText("Add a discount code")).toBeInTheDocument();
});
