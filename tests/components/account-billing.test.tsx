import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AccountBilling } from "@/components/account/account-billing";
import { BillingPlans } from "@/components/account/billing-plans";
import type { CheckoutStart, Confirmation } from "@/lib/account/billing";
import type { RazorpayConstructor } from "@/lib/account/razorpay-checkout";
import {
  OFFERS,
  PAID_PRO,
  SUBSCRIPTION_ID,
  billingPayload,
  billingState,
  subscription,
} from "../fixtures/billing";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/account/subscription",
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = Date.parse("2026-12-01T12:00:00Z");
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
  },
};

/** Razorpay's constructor, as far as the page uses it: options in, open() and on(). */
function fakeRazorpay() {
  const opened: Array<Record<string, unknown>> = [];
  const handlers: Record<string, (response: unknown) => void> = {};
  const Razorpay = vi.fn(function (this: unknown, options: Record<string, unknown>) {
    return {
      open: () => opened.push(options),
      on: (event: string, callback: (response: unknown) => void) => {
        handlers[event] = callback;
      },
    };
  }) as unknown as RazorpayConstructor;
  return { Razorpay, opened, handlers, load: vi.fn(async () => Razorpay) };
}

function renderBilling(state = billingState(), offers = OFFERS) {
  const actions = {
    startCheckout: vi.fn(async () => READY),
    confirmCheckout: vi.fn(async (): Promise<Confirmation> => ({ status: "waiting" })),
    cancelAction: vi.fn(async () => ({
      status: "success" as const,
      message: "Your subscription will not renew.",
    })),
  };
  render(
    <AccountBilling
      billing={{ status: "ready", data: billingPayload(state, offers) }}
      invoices={{
        status: "ready",
        data: { ok: true, correlation_id: "qt-i", available: true, invoices: [] },
      }}
      {...actions}
      now={NOW}
    />,
  );
  return actions;
}

beforeEach(() => {
  refresh.mockReset();
});

it("shows each plan from the catalogue at the price Razorpay holds", () => {
  renderBilling();
  const pro = screen.getByRole("article", { name: "Terminal" });
  expect(within(pro).getByText("₹2,499")).toBeInTheDocument();
  expect(within(pro).getByRole("button", { name: "Subscribe to Terminal" })).toBeEnabled();
  expect(within(pro).getByText("AI chat")).toBeInTheDocument();
  const desk = screen.getByRole("article", { name: "Terminal Pro" });
  expect(within(desk).getByText("₹9,999")).toBeInTheDocument();
  expect(screen.getByText("Test mode")).toBeInTheDocument();
});

it("offers no button for a plan whose price could not be read", async () => {
  const user = userEvent.setup();
  renderBilling();
  await user.click(screen.getByRole("button", { name: "Yearly" }));
  const desk = screen.getByRole("article", { name: "Terminal Pro" });
  expect(within(desk).getByText("Price unavailable")).toBeInTheDocument();
  expect(within(desk).getByRole("button", { name: "Subscribe to Terminal Pro" })).toBeDisabled();
  expect(
    within(screen.getByRole("article", { name: "Terminal" })).getByText("₹24,990"),
  ).toBeInTheDocument();
});

it("shows what the account pays, when it next pays, and how", () => {
  renderBilling(PAID_PRO);
  const card = screen.getByRole("article", { name: "Terminal through Razorpay" });
  expect(within(card).getByText("Active")).toBeInTheDocument();
  expect(within(card).getByText("Terminal, monthly")).toBeInTheDocument();
  expect(within(card).getByText("₹2,499 a month")).toBeInTheDocument();
  expect(within(card).getByText("Visa ending 1111")).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "Cancel renewal" })).toBeInTheDocument();
  expect(
    within(screen.getByRole("article", { name: "Terminal" })).getByRole("button", {
      name: "Current plan",
    }),
  ).toBeDisabled();
  expect(screen.getByRole("table", { name: "Payments" })).toHaveTextContent("Paid");
});

it("says plainly that a renewal failed and how long the plan carries on", () => {
  renderBilling(
    billingState({
      subscription: subscription({
        status: "pending",
        standing: "past_due",
        grace_ends_at: "2027-01-07T10:00:00Z",
      }),
    }),
  );
  expect(screen.getByText("Your last renewal did not go through")).toBeInTheDocument();
});

it("cancels a renewal only through the confirmation dialog", async () => {
  const user = userEvent.setup();
  const actions = renderBilling(PAID_PRO);
  await user.click(screen.getByRole("button", { name: "Cancel renewal" }));
  const dialog = screen.getByRole("dialog", { name: "Cancel renewal?" });
  expect(within(dialog).getByText(/Nothing already paid is refunded/u)).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText("Confirmation"), "cancel");
  await user.click(within(dialog).getByRole("button", { name: "Cancel renewal" }));
  await waitFor(() => expect(actions.cancelAction).toHaveBeenCalled());
  const sent = (actions.cancelAction.mock.calls[0] as unknown[])[1] as FormData;
  expect(sent.get("confirmation")).toBe("cancel");
  expect(await screen.findByText("Your subscription will not renew.")).toBeInTheDocument();
});

it("says nothing about billing before payments are offered and the account has none", () => {
  const { container } = render(
    <AccountBilling
      billing={{ status: "ready", data: billingPayload(billingState({ enabled: false }), []) }}
      invoices={{ status: "unavailable" }}
      startCheckout={vi.fn()}
      confirmCheckout={vi.fn()}
      cancelAction={vi.fn()}
    />,
  );
  expect(container).toBeEmptyDOMElement();
  const off = render(
    <AccountBilling
      billing={{ status: "off" }}
      invoices={{ status: "unavailable" }}
      startCheckout={vi.fn()}
      confirmCheckout={vi.fn()}
      cancelAction={vi.fn()}
    />,
  );
  expect(off.container).toBeEmptyDOMElement();
});

it("pays through Checkout and shows Confirming payment until the service says the plan is active", async () => {
  const user = userEvent.setup();
  const razorpay = fakeRazorpay();
  const startCheckout = vi.fn(async () => READY);
  const answers: Confirmation[] = [
    { status: "waiting" },
    { status: "waiting" },
    { status: "confirmed", scheduled: false },
  ];
  const confirmCheckout = vi.fn(async () => answers.shift() ?? { status: "waiting" as const });
  render(
    <BillingPlans
      offers={OFFERS}
      billing={billingState()}
      startCheckout={startCheckout}
      confirmCheckout={confirmCheckout}
      loadCheckout={razorpay.load}
      pollMs={1}
      timeoutMs={5000}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Subscribe to Terminal" }));
  expect(startCheckout).toHaveBeenCalledWith({ plan: "pro", interval: "monthly", currency: "INR" });
  await waitFor(() => expect(razorpay.opened).toHaveLength(1));
  const options = razorpay.opened[0]!;
  expect(options).toMatchObject({
    key: "rzp_test_TESTKEY0000001",
    subscription_id: SUBSCRIPTION_ID,
    prefill: { email: "user@example.test", name: "Uma Tester" },
  });
  expect(confirmCheckout).not.toHaveBeenCalled();

  const response = {
    razorpay_payment_id: "pay_PRO00000000001",
    razorpay_subscription_id: SUBSCRIPTION_ID,
    razorpay_signature: "a".repeat(64),
  };
  act(() => (options.handler as (r: unknown) => void)(response));
  expect(await screen.findByText("Confirming payment")).toBeInTheDocument();
  expect(document.querySelector(".spinner")).not.toBeNull();
  expect(
    await screen.findByText("Payment confirmed. This account is on Terminal."),
  ).toBeInTheDocument();
  expect(confirmCheckout).toHaveBeenCalledTimes(3);
  expect(confirmCheckout).toHaveBeenCalledWith(response);
  expect(refresh).toHaveBeenCalled();
});

it("never says a payment went through while the service keeps waiting", async () => {
  const user = userEvent.setup();
  const razorpay = fakeRazorpay();
  const confirmCheckout = vi.fn(async (): Promise<Confirmation> => ({ status: "waiting" }));
  render(
    <BillingPlans
      offers={OFFERS}
      billing={billingState()}
      startCheckout={vi.fn(async () => READY)}
      confirmCheckout={confirmCheckout}
      loadCheckout={razorpay.load}
      pollMs={1}
      timeoutMs={20}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Subscribe to Terminal" }));
  await waitFor(() => expect(razorpay.opened).toHaveLength(1));
  act(() => (razorpay.opened[0]!.handler as (r: unknown) => void)({}));
  expect(
    await screen.findByText(
      "Your payment is still being confirmed. Refresh in a few minutes, or contact support.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Payment confirmed/u)).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
  // A payment Razorpay may have taken is not offered again: every plan and toggle stays off.
  for (const name of ["Subscribe to Terminal", "Subscribe to Terminal Pro", "Monthly", "Yearly"]) {
    expect(screen.getByRole("button", { name })).toBeDisabled();
  }
});

it("holds the plans when the service says an earlier checkout is paid and being confirmed", async () => {
  const user = userEvent.setup();
  const razorpay = fakeRazorpay();
  render(
    <BillingPlans
      offers={OFFERS}
      billing={billingState()}
      startCheckout={vi.fn(async (): Promise<CheckoutStart> => ({
        status: "awaiting_confirmation",
        message:
          "Your payment is still being confirmed. Refresh in a few minutes, or contact support.",
      }))}
      confirmCheckout={vi.fn()}
      loadCheckout={razorpay.load}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Subscribe to Terminal" }));
  expect(
    await screen.findByText(
      "Your payment is still being confirmed. Refresh in a few minutes, or contact support.",
    ),
  ).toBeInTheDocument();
  expect(razorpay.opened).toHaveLength(0);
  for (const name of ["Subscribe to Terminal", "Subscribe to Terminal Pro", "Monthly", "Yearly"]) {
    expect(screen.getByRole("button", { name })).toBeDisabled();
  }
});

it("never says No subscription for a checkout awaiting its payment, and lets it be tried again", () => {
  renderBilling(
    billingState({
      standing: "awaiting_payment",
      subscription: subscription({
        status: "created",
        standing: "awaiting_payment",
        current_start: null,
        current_end: null,
        paid_through: null,
        next_charge_at: null,
      }),
    }),
  );
  expect(screen.queryByText("No subscription.")).toBeNull();
  const card = screen.getByRole("article", { name: "Terminal through Razorpay" });
  expect(within(card).getByText("Awaiting payment")).toBeInTheDocument();
  expect(within(card).getByText("Not yet paid")).toBeInTheDocument();
  // The service asks Razorpay about the open checkout before it closes it, so pressing again
  // is safe: a dismissed Checkout can be opened afresh.
  expect(
    within(screen.getByRole("article", { name: "Terminal" })).getByRole("button", {
      name: "Subscribe to Terminal",
    }),
  ).toBeEnabled();
});

it("says so when Checkout cannot be loaded or the payment fails", async () => {
  const user = userEvent.setup();
  const { unmount } = render(
    <BillingPlans
      offers={OFFERS}
      billing={billingState()}
      startCheckout={vi.fn(async () => READY)}
      confirmCheckout={vi.fn()}
      loadCheckout={vi.fn(async () => Promise.reject(new Error("blocked")))}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Subscribe to Terminal" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("checkout could not be loaded");
  unmount();

  const razorpay = fakeRazorpay();
  render(
    <BillingPlans
      offers={OFFERS}
      billing={billingState()}
      startCheckout={vi.fn(async () => READY)}
      confirmCheckout={vi.fn()}
      loadCheckout={razorpay.load}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Subscribe to Terminal" }));
  await waitFor(() => expect(razorpay.opened).toHaveLength(1));
  act(() => razorpay.handlers["payment.failed"]!({ error: { description: "bank text" } }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("The payment did not go through");
  expect(alert).not.toHaveTextContent("bank text");
});

it("explains that a change of plan starts when the paid period ends", () => {
  renderBilling(PAID_PRO);
  expect(
    screen.getByText(/A change of plan starts when the current paid period ends/u),
  ).toBeInTheDocument();
  expect(
    within(screen.getByRole("article", { name: "Terminal Pro" })).getByRole("button", {
      name: "Change to Terminal Pro",
    }),
  ).toBeEnabled();
});

it("says a subscription behind on payment stops now, not at a period end already past", async () => {
  const user = userEvent.setup();
  renderBilling(
    billingState({
      subscription: subscription({
        status: "pending",
        standing: "past_due",
        grace_ends_at: "2027-01-07T10:00:00Z",
      }),
    }),
  );
  await user.click(screen.getByRole("button", { name: "Cancel subscription" }));
  const dialog = screen.getByRole("dialog", { name: "Cancel subscription?" });
  expect(within(dialog).getByText(/stops Razorpay trying the charge again/u)).toBeInTheDocument();
  expect(within(dialog).queryByText(/stays on this account until/u)).toBeNull();
});

it("lets a customer whose last payment was refunded stop the next charge", async () => {
  const user = userEvent.setup();
  renderBilling(
    billingState({
      subscription: subscription({ status: "active", standing: "refunded" }),
    }),
  );
  expect(screen.getByText("Your last payment was refunded")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Cancel subscription" }));
  const dialog = screen.getByRole("dialog", { name: "Cancel subscription?" });
  expect(within(dialog).getByText(/stops Razorpay charging again/u)).toBeInTheDocument();
  expect(within(dialog).queryByText(/did not go through/u)).toBeNull();
});

it("loads the subscription page afresh when it was reached without loading it", () => {
  // Reached by a redirect after signing in, the page runs under the policy of the page the
  // browser loaded, which does not let Razorpay's checkout run.
  window.history.pushState({}, "", "/account/subscription");
  const reloadDocument = vi.fn();
  const { unmount } = render(
    <BillingPlans
      offers={OFFERS}
      billing={billingState()}
      startCheckout={vi.fn()}
      confirmCheckout={vi.fn()}
      loadCheckout={fakeRazorpay().load}
      documentPath={() => "/login"}
      reloadDocument={reloadDocument}
    />,
  );
  expect(reloadDocument).toHaveBeenCalledTimes(1);
  unmount();

  const loadedHere = vi.fn();
  render(
    <BillingPlans
      offers={OFFERS}
      billing={billingState()}
      startCheckout={vi.fn()}
      confirmCheckout={vi.fn()}
      loadCheckout={fakeRazorpay().load}
      documentPath={() => "/account/subscription"}
      reloadDocument={loadedHere}
    />,
  );
  expect(loadedHere).not.toHaveBeenCalled();
  window.history.pushState({}, "", "/");
});
