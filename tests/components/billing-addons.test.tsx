import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { BillingAddons } from "@/components/account/billing-addons";
import type { Confirmation } from "@/lib/account/billing";
import type { RazorpayConstructor } from "@/lib/account/razorpay-checkout";
import { PAID_PRO, billingState, subscription } from "../fixtures/billing";
import { ADDON_OFFERS, publicPricing } from "../fixtures/catalogue";

/**
 * The add-ons on /account/subscription: each one the plan may have, with its price before GST,
 * Buy for one not held and Cancel for one that is, and market data packs said to be available
 * on request until one is on sale.
 */

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/account/subscription",
  useSearchParams: () => new URLSearchParams(),
}));

function fakeRazorpay() {
  const opened: Array<Record<string, unknown>> = [];
  const Razorpay = vi.fn(function (this: unknown, options: Record<string, unknown>) {
    return { open: () => opened.push(options), on: vi.fn() };
  }) as unknown as RazorpayConstructor;
  return { opened, load: vi.fn(async () => Razorpay) };
}

const actions = () => ({
  startAddonCheckout: vi.fn(async () => ({
    status: "ready" as const,
    checkout: {
      key: "rzp_test_TESTKEY0000001",
      subscription_id: "sub_ADDON00000001",
      name: "Quantify Terminal",
      description: "Extra portfolios add-on, billed monthly",
      prefill: { email: "user@example.test", name: "Uma Tester" },
      plan: "pro" as const,
      interval: "monthly" as const,
      currency: "INR",
      amount: 117_882,
      startsAt: null,
      replacesCurrent: false,
      testMode: true,
      addon: "extra_portfolios",
    },
  })),
  confirmAddonCheckout: vi.fn(async (): Promise<Confirmation> => ({
    status: "confirmed",
    scheduled: false,
  })),
  cancelAddon: vi.fn(async () => ({
    status: "success" as const,
    message: "This add-on will not renew.",
  })),
});

it("buys an add-on through Checkout in the plan's own period and currency", async () => {
  const user = userEvent.setup();
  const razorpay = fakeRazorpay();
  const props = actions();
  render(
    <BillingAddons
      pricing={publicPricing()}
      billing={PAID_PRO}
      addonOffers={ADDON_OFFERS}
      plan="pro"
      selling
      {...props}
      loadCheckout={razorpay.load}
      pollMs={1}
      timeoutMs={2000}
    />,
  );
  const row = screen.getByText("Extra portfolios").closest(".addon-row") as HTMLElement;
  // A table row: the price in its own column, before GST.
  expect(row).toHaveTextContent("₹999+ GST");
  // Terminal is not offered the Trading pack, which is Terminal Pro's.
  expect(screen.queryByText("Trading pack")).toBeNull();
  await user.click(within(row).getByRole("button", { name: "Add" }));
  expect(props.startAddonCheckout).toHaveBeenCalledWith({
    addon: "extra_portfolios",
    interval: "monthly",
    currency: "INR",
  });
  await waitFor(() => expect(razorpay.opened).toHaveLength(1));
  act(() =>
    (razorpay.opened[0]!.handler as (r: unknown) => void)({
      razorpay_payment_id: "pay_ADDON00000001",
      razorpay_subscription_id: "sub_ADDON00000001",
      razorpay_signature: "a".repeat(64),
    }),
  );
  expect(
    await screen.findByText("Payment confirmed. The add-on is on this account now."),
  ).toBeVisible();
});

it("shows a held add-on with Cancel, one that gives nothing without a plan, and packs on request", () => {
  render(
    <BillingAddons
      pricing={publicPricing()}
      billing={billingState({
        ...PAID_PRO,
        addons: [
          {
            key: "extra_portfolios",
            name: "Extra portfolios",
            standing: "active",
            gives: true,
            subscription: subscription({ plan: "extra_portfolios", addon: "extra_portfolios" }),
          },
          {
            key: "ai_plus",
            name: "AI Plus",
            standing: "active",
            gives: false,
            subscription: subscription({
              plan: "ai_plus",
              addon: "ai_plus",
              razorpay_subscription_id: "sub_AIPLUS0000001",
            }),
          },
        ],
      })}
      addonOffers={ADDON_OFFERS}
      plan="pro"
      selling
      {...actions()}
    />,
  );
  const held = screen.getByText("Extra portfolios").closest(".addon-row") as HTMLElement;
  expect(within(held).getByRole("button", { name: "Cancel add-on" })).toBeVisible();
  expect(within(held).queryByRole("button", { name: "Add" })).toBeNull();
  expect(screen.getByText("Paused: no plan")).toBeVisible();
  const packs = screen.getByText("Real-time exchange data").closest(".addon-row") as HTMLElement;
  expect(packs).toHaveTextContent("On request");
  expect(
    within(packs).getByRole("link", { name: "founders@quantifyterminal.com" }),
  ).toHaveAttribute("href", "mailto:founders@quantifyterminal.com");
  expect(within(packs).queryByRole("button")).toBeNull();
});

it("says Purchases open soon and sells nothing while payments are off", () => {
  render(
    <BillingAddons
      pricing={publicPricing()}
      billing={billingState({ enabled: false })}
      addonOffers={[]}
      plan={null}
      selling={false}
      {...actions()}
    />,
  );
  // Each add-on carries the state as a tag, and nothing can be added.
  expect(screen.getAllByText("Purchases open soon").length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
});
