import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { WelcomeFlow, type WelcomeFlowProps } from "@/components/account/welcome-flow";
import type { CheckoutStart, Confirmation } from "@/lib/account/billing";
import { INITIAL_PROFILE_ACTION_STATE, type ProfileActionState } from "@/lib/account/profile-input";
import type { RazorpayConstructor } from "@/lib/account/razorpay-checkout";
import { OFFERS, billingState } from "../fixtures/billing";
import { ADDON_OFFERS, publicPricing } from "../fixtures/catalogue";

/**
 * The first run after sign-up (/account/welcome): profile, plan and add-ons with GST, Razorpay's
 * checkout for each item in turn, and the download. While payments are off (until the founder's
 * Razorpay account is approved) every step says "Purchases open soon" and the trial carries on.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/account/welcome",
  useSearchParams: () => new URLSearchParams(),
}));

function ready(subscriptionId: string, plan: "pro" | "desk" = "desk"): CheckoutStart {
  return {
    status: "ready",
    checkout: {
      key: "rzp_test_TESTKEY0000001",
      subscription_id: subscriptionId,
      name: "Quantify Terminal",
      description: "Terminal Pro plan, billed monthly",
      prefill: { email: "user@example.test", name: "Uma Tester" },
      plan,
      interval: "monthly",
      currency: "INR",
      amount: 2_949_882,
      startsAt: null,
      replacesCurrent: false,
      testMode: true,
    },
  };
}

function fakeRazorpay() {
  const opened: Array<Record<string, unknown>> = [];
  const Razorpay = vi.fn(function (this: unknown, options: Record<string, unknown>) {
    return { open: () => opened.push(options), on: vi.fn() };
  }) as unknown as RazorpayConstructor;
  return { opened, load: vi.fn(async () => Razorpay) };
}

const PROFILE = {
  profileVersion: 3,
  firstName: "Uma",
  lastName: "",
  company: "",
  occupation: "",
  country: "",
  phone: "",
  kept: { displayName: "", interests: ["equities"] },
};

function renderFlow(overrides: Partial<WelcomeFlowProps> = {}) {
  const razorpay = fakeRazorpay();
  const props: WelcomeFlowProps = {
    email: "user@example.test",
    profile: PROFILE,
    updateProfile: vi.fn(async (): Promise<ProfileActionState> => ({
      ...INITIAL_PROFILE_ACTION_STATE,
      status: "success",
      message: "Profile saved.",
      profileVersion: 4,
    })),
    pricing: publicPricing(),
    billing: billingState(),
    offers: [
      ...OFFERS,
      { plan: "desk", interval: "monthly", currency: "INR", amount: 2_949_882, available: true },
    ],
    addonOffers: ADDON_OFFERS,
    intent: { plan: "desk", interval: "monthly", currency: "INR", addons: ["extra_portfolios"] },
    access: "trial",
    trialEndsAt: "2026-12-08T10:00:00Z",
    held: null,
    startCheckout: vi.fn(async () => ready("sub_PLAN000000001")),
    confirmCheckout: vi.fn(async (): Promise<Confirmation> => ({
      status: "confirmed",
      scheduled: false,
    })),
    startAddonCheckout: vi.fn(async () => ready("sub_ADDON00000001")),
    confirmAddonCheckout: vi.fn(async (): Promise<Confirmation> => ({
      status: "confirmed",
      scheduled: false,
    })),
    loadCheckout: razorpay.load,
    documentPath: () => null,
    reloadDocument: vi.fn(),
    pollMs: 1,
    timeoutMs: 2000,
    ...overrides,
  };
  render(<WelcomeFlow {...props} />);
  return { props, razorpay };
}

async function toPlans(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Skip for now" }));
  return screen.getByRole("region", { name: "Choose your plan" });
}

it("keeps everything typed when a profile save is refused, and marks only the wrong field", async () => {
  const user = userEvent.setup();
  const updateProfile = vi.fn<WelcomeFlowProps["updateProfile"]>(
    async (): Promise<ProfileActionState> => ({
      ...INITIAL_PROFILE_ACTION_STATE,
      status: "error",
      message: "Review the highlighted profile fields.",
      fieldErrors: {
        ...INITIAL_PROFILE_ACTION_STATE.fieldErrors,
        lastName: ["Last name is required."],
      },
    }),
  );
  renderFlow({ updateProfile });

  await user.type(screen.getByLabelText("Firm"), "Northwind Capital");
  await user.type(screen.getByLabelText("Occupation"), "Analyst");
  await user.click(screen.getByRole("button", { name: "Save and continue" }));

  expect(await screen.findByText("Last name is required.")).toBeInTheDocument();
  expect(screen.getByLabelText("Firm")).toHaveValue("Northwind Capital");
  expect(screen.getByLabelText("Occupation")).toHaveValue("Analyst");
  expect(screen.getByLabelText("First name")).toHaveValue("Uma");
  expect(screen.getByLabelText("Last name")).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByLabelText("Firm")).not.toHaveAttribute("aria-invalid", "true");
  expect(screen.getByLabelText("Last name")).toHaveFocus();
  // The rest of the profile goes back as it was.
  const sent = updateProfile.mock.calls[0]![1] as FormData;
  expect(sent.getAll("interests")).toEqual(["equities"]);
  expect(sent.get("profileVersion")).toBe("3");
});

it("pre-selects the plan from the Buy link and shows the price before GST, the GST and the total", async () => {
  const user = userEvent.setup();
  renderFlow();
  const plans = await toPlans(user);

  expect(within(plans).getByRole("radio", { name: /Terminal Pro/u })).toBeChecked();
  expect(within(plans).getByRole("checkbox", { name: /Extra portfolios/u })).toBeChecked();
  expect(within(plans).getByText("Real-time exchange data")).toBeInTheDocument();
  expect(within(plans).getByText(/Available on request/u)).toBeInTheDocument();
  const summary = within(plans).getByRole("group", { name: "Summary" });
  expect(summary).toHaveTextContent("Terminal Pro₹24,999");
  expect(summary).toHaveTextContent("Extra portfolios₹999");
  expect(summary).toHaveTextContent("GST at 18%₹4,679.64");
  expect(summary).toHaveTextContent("Total a month₹30,677.64");

  await user.click(within(plans).getByRole("button", { name: "USD" }));
  expect(summary).toHaveTextContent("GSTNone");
  expect(summary).toHaveTextContent("Total a month$299");
});

it("pays for the plan, then each add-on in turn, and ends on the download", async () => {
  const user = userEvent.setup();
  const { props, razorpay } = renderFlow();
  const plans = await toPlans(user);
  await user.click(within(plans).getByRole("button", { name: "Pay for 2 items" }));

  const response = (subscription: string) => ({
    razorpay_payment_id: "pay_TEST000000001",
    razorpay_subscription_id: subscription,
    razorpay_signature: "a".repeat(64),
  });
  await waitFor(() => expect(razorpay.opened).toHaveLength(1));
  expect(props.startCheckout).toHaveBeenCalledWith({
    plan: "desk",
    interval: "monthly",
    currency: "INR",
  });
  // The add-on is not started before the plan is confirmed: it needs a plan under it.
  expect(props.startAddonCheckout).not.toHaveBeenCalled();
  act(() => (razorpay.opened[0]!.handler as (r: unknown) => void)(response("sub_PLAN000000001")));

  await waitFor(() => expect(razorpay.opened).toHaveLength(2));
  expect(props.startAddonCheckout).toHaveBeenCalledWith({
    addon: "extra_portfolios",
    interval: "monthly",
    currency: "INR",
  });
  act(() => (razorpay.opened[1]!.handler as (r: unknown) => void)(response("sub_ADDON00000001")));

  const done = await screen.findByRole("region", { name: "You are set up" });
  expect(within(done).getByText("Terminal Pro")).toBeInTheDocument();
  expect(within(done).getByText("Extra portfolios")).toBeInTheDocument();
  expect(within(done).getByRole("link", { name: "Download the app" })).toHaveAttribute(
    "href",
    "/account/download",
  );
});

it("lets a person skip an add-on whose payment was not made, and never says it was paid", async () => {
  const user = userEvent.setup();
  const { razorpay } = renderFlow();
  const plans = await toPlans(user);
  await user.click(within(plans).getByRole("button", { name: "Pay for 2 items" }));
  await waitFor(() => expect(razorpay.opened).toHaveLength(1));
  act(() =>
    (razorpay.opened[0]!.handler as (r: unknown) => void)({
      razorpay_payment_id: "pay_TEST000000001",
      razorpay_subscription_id: "sub_PLAN000000001",
      razorpay_signature: "a".repeat(64),
    }),
  );
  await waitFor(() => expect(razorpay.opened).toHaveLength(2));
  act(() => (razorpay.opened[1]!.modal as { ondismiss: () => void }).ondismiss());

  expect(
    await screen.findByText("Checkout was closed before paying. Nothing was charged."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Skip this add-on" }));
  const done = await screen.findByRole("region", { name: "You are set up" });
  expect(within(done).queryByText("Extra portfolios")).not.toBeInTheDocument();
});

it("says Purchases open soon while payments are off, and lets a trial given by hand carry on to the download", async () => {
  const user = userEvent.setup();
  const { razorpay, props } = renderFlow({
    billing: billingState({ enabled: false }),
    offers: [],
    addonOffers: [],
  });
  const plans = await toPlans(user);

  expect(within(plans).getByText("Purchases open soon.")).toBeInTheDocument();
  expect(
    within(plans).queryByRole("button", { name: /Pay for|Continue to payment/u }),
  ).not.toBeInTheDocument();
  // Prices are still shown, from the same list the website reads.
  expect(within(plans).getByRole("radio", { name: /Terminal Pro.*₹24,999/su })).toBeInTheDocument();
  await user.click(within(plans).getByRole("button", { name: "Continue with the trial" }));

  const done = await screen.findByRole("region", { name: "Where you stand" });
  expect(done).toHaveTextContent("You are on a trial");
  expect(within(done).getByRole("link", { name: "Download the app" })).toBeInTheDocument();
  expect(razorpay.load).not.toHaveBeenCalled();
  expect(props.startCheckout).not.toHaveBeenCalled();
});

it("shows an account under review the prices and nothing to buy or download", async () => {
  const user = userEvent.setup();
  renderFlow({
    billing: null,
    offers: [],
    addonOffers: [],
    access: null,
    trialEndsAt: null,
    held: "Your application is being reviewed.",
  });
  const plans = await toPlans(user);
  expect(within(plans).getByText("Your account is being reviewed")).toBeInTheDocument();
  await user.click(within(plans).getByRole("button", { name: "Finish" }));
  const done = await screen.findByRole("region", { name: "Where you stand" });
  expect(done).toHaveTextContent("You can choose and buy a plan as soon as it is approved.");
  // Nobody is promised a trial on the way: the journey is choose, pay, download.
  expect(done).not.toHaveTextContent(/trial/iu);
  expect(within(done).queryByRole("link", { name: "Download the app" })).not.toBeInTheDocument();
});

it("tells an account with no plan that buying opens soon, with no download and no trial", async () => {
  const user = userEvent.setup();
  renderFlow({
    billing: billingState({ enabled: false }),
    offers: [],
    access: "none",
    trialEndsAt: null,
  });
  const plans = await toPlans(user);
  await user.click(within(plans).getByRole("button", { name: "Finish" }));
  const done = await screen.findByRole("region", { name: "Where you stand" });
  expect(done).toHaveTextContent("Purchases open soon");
  expect(done).toHaveTextContent("You will be able to buy a plan here shortly.");
  expect(done).not.toHaveTextContent(/trial/iu);
  expect(within(done).queryByRole("link", { name: "Download the app" })).not.toBeInTheDocument();
});
