/**
 * The customer's discount code, on the server: the check, and the code carried into checkout.
 * The session's own token is the only account named; the service's refusals become the
 * console's own sentences; the hourly limit on checks says how long is left.
 */
import { SUBSCRIPTION_ID } from "../fixtures/billing";
import { checkPayload } from "../fixtures/coupons";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  checkAccountApiCoupon: vi.fn(),
  startAccountApiCheckout: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/security/action-origin", () => ({
  requireSameOriginServerAction: mocks.requireSameOriginServerAction,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({
  requireMutationAssurance: async () => ({ decision: "satisfied", assurance: {} }),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/admin/account-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
  checkAccountApiCoupon: mocks.checkAccountApiCoupon,
  startAccountApiCheckout: mocks.startAccountApiCheckout,
}));

import { checkCoupon, startCheckout } from "@/app/account/subscription/actions";
import { COUPON_REFUSED_FALLBACK } from "@/lib/account/billing";
import { AccountApiRequestError, AccountApiUnavailableError } from "@/lib/admin/account-api";

const SERVICE_WORDS = "SERVICE REASON: never shown";

function couponRefused(details: Record<string, unknown>) {
  return new AccountApiRequestError({
    status: 400,
    code: "coupon_refused",
    message: SERVICE_WORDS,
    correlationId: "qt-x",
    details: { reason: SERVICE_WORDS, ...details },
  });
}

function rateLimited(details: Record<string, unknown> = {}) {
  return new AccountApiRequestError({
    status: 429,
    code: "rate_limited",
    message: SERVICE_WORDS,
    correlationId: "qt-x",
    details: { reason: "coupon_checks", ...details },
  });
}

const CHECKOUT = {
  key_id: "rzp_test_TESTKEY0000001",
  subscription_id: SUBSCRIPTION_ID,
  name: "Quantify Terminal",
  description: "Terminal plan, billed monthly",
  prefill: { email: "user@example.test", name: "Uma Tester" },
  plan: "pro",
  interval: "monthly",
  currency: "INR",
  amount: 249900,
  starts_at: null,
  replaces_current: false,
  mode: "test",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "server-token" });
  mocks.checkAccountApiCoupon.mockResolvedValue(checkPayload());
  mocks.startAccountApiCheckout.mockResolvedValue(CHECKOUT);
});

describe("checking a code", () => {
  it("sends only the code, upper-cased, and the currency, with the session's own token", async () => {
    const result = await checkCoupon({ code: " launch50 ", currency: "INR" });

    expect(mocks.requireSameOriginServerAction).toHaveBeenCalled();
    expect(mocks.checkAccountApiCoupon).toHaveBeenCalledWith(
      "server-token",
      { code: "LAUNCH50", currency: "INR" },
      { idempotencyKey: expect.stringMatching(/^portal-[0-9a-f-]{36}$/u) },
    );
    expect(result).toEqual({
      status: "applied",
      code: "LAUNCH50",
      terms: {
        kind: "percent",
        percentOff: 50,
        amountOff: null,
        currency: null,
        duration: "cycles",
        cycles: 3,
        plans: ["pro", "desk"],
        intervals: ["monthly"],
      },
      quotes: [
        {
          plan: "pro",
          interval: "monthly",
          currency: "INR",
          amount: 249900,
          discount: 124950,
          discountedAmount: 124950,
          cycles: 3,
        },
        {
          plan: "desk",
          interval: "monthly",
          currency: "INR",
          amount: 999900,
          discount: 499950,
          discountedAmount: 499950,
          cycles: 3,
        },
      ],
    });
  });

  it("does nothing for a request from another origin", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new Error("cross-origin"));
    expect((await checkCoupon({ code: "LAUNCH50", currency: "INR" })).status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
    expect(mocks.checkAccountApiCoupon).not.toHaveBeenCalled();
  });

  it("sends nothing for an empty code, a code that is not one, or a body that names an account", async () => {
    expect(await checkCoupon({ code: "  ", currency: "INR" })).toEqual({
      status: "refused",
      message: "Enter a discount code.",
    });
    expect(await checkCoupon({ code: "LA", currency: "INR" })).toEqual({
      status: "refused",
      message: "This code is not valid.",
    });
    for (const input of [
      { code: "LAUNCH50", currency: "INR", account_id: "860aac31-73fb-4e10-8f3f-bfcf22a71c11" },
      { code: "LAUNCH50", currency: "EUR" },
      { code: 50 },
      "LAUNCH50",
      null,
    ]) {
      expect((await checkCoupon(input)).status).toBe("refused");
    }
    expect(mocks.checkAccountApiCoupon).not.toHaveBeenCalled();
  });

  it.each([
    [{ refusal: "unknown" }, "This code is not valid."],
    [{ refusal: "inactive" }, "This code is no longer active."],
    [
      { refusal: "not_started", starts_at: "2026-12-01T00:00:00Z" },
      "This code can be used from 1 Dec 2026.",
    ],
    [{ refusal: "not_started", starts_at: "soon" }, "This code cannot be used yet."],
    [{ refusal: "expired" }, "This code has expired."],
    [{ refusal: "plan", plan: "desk" }, "This code is not for the Terminal Pro plan."],
    [{ refusal: "plan", plan: "pro" }, "This code is not for the Terminal plan."],
    [{ refusal: "plan", plan: "<b>teams</b>" }, "This code is not for that plan."],
    [{ refusal: "interval", interval: "yearly" }, "This code is not for yearly billing."],
    [{ refusal: "currency", currency: "INR" }, "This code is not for payments in rupees."],
    [{ refusal: "currency", currency: "USD" }, "This code is not for payments in US dollars."],
    [{ refusal: "used_up" }, "This code has been used as many times as it can be."],
    [
      { refusal: "held" },
      "Every remaining use of this code is held by a checkout in progress. Try again in half an hour.",
    ],
    [{ refusal: "account_limit" }, "You have already used this code."],
    [
      { refusal: "staff_plan" },
      "This code cannot be used while your plan is one our team set. Write to support.",
    ],
    [{ refusal: "not_offered" }, "This code is not for any plan on sale."],
    [
      { refusal: "unavailable" },
      "This code cannot be used right now. Subscribe without it, or write to support.",
    ],
    [{ refusal: "something_new" }, COUPON_REFUSED_FALLBACK],
    [{}, COUPON_REFUSED_FALLBACK],
  ])("says refusal %j in the console's own words", async (details, message) => {
    mocks.checkAccountApiCoupon.mockRejectedValue(couponRefused(details));
    const result = await checkCoupon({ code: "LAUNCH50", currency: "INR" });
    expect(result).toEqual({ status: "refused", message });
    expect(JSON.stringify(result)).not.toContain(SERVICE_WORDS);
  });

  it("says how long is left when the account is over its hour of checks", async () => {
    mocks.checkAccountApiCoupon.mockRejectedValue(rateLimited({ retry_after_seconds: 1500 }));
    expect(await checkCoupon({ code: "LAUNCH50", currency: "INR" })).toEqual({
      status: "error",
      message: "Too many discount codes have been tried on this account. Try again in 25 minutes.",
    });
    mocks.checkAccountApiCoupon.mockRejectedValue(rateLimited({ retry_after_seconds: "later" }));
    expect(await checkCoupon({ code: "LAUNCH50", currency: "INR" })).toEqual({
      status: "error",
      message: "Too many discount codes have been tried on this account. Try again later.",
    });
  });

  it("says a code could not be checked when the service cannot be reached", async () => {
    mocks.checkAccountApiCoupon.mockRejectedValue(new AccountApiUnavailableError());
    expect(await checkCoupon({ code: "LAUNCH50", currency: "INR" })).toEqual({
      status: "error",
      message: "The code could not be checked. Try again.",
    });
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => null });
    expect(await checkCoupon({ code: "LAUNCH50", currency: "INR" })).toEqual({
      status: "error",
      message: "Sign in again to use a discount code.",
    });
  });
});

describe("a code at checkout", () => {
  it("is passed through, upper-cased, and the discount the service applied comes back", async () => {
    mocks.startAccountApiCheckout.mockResolvedValue({
      ...CHECKOUT,
      coupon: { code: "LAUNCH50", discount: 124950, discounted_amount: 124950, cycles: 3 },
    });

    const started = await startCheckout({
      plan: "pro",
      interval: "monthly",
      currency: "INR",
      coupon: "launch50",
    });

    expect(mocks.startAccountApiCheckout).toHaveBeenCalledWith(
      "server-token",
      { plan: "pro", interval: "monthly", currency: "INR", coupon: "LAUNCH50" },
      { idempotencyKey: expect.stringMatching(/^portal-/u) },
    );
    expect(started).toMatchObject({
      status: "ready",
      checkout: {
        amount: 249900,
        coupon: { code: "LAUNCH50", discount: 124950, discountedAmount: 124950, cycles: 3 },
      },
    });
  });

  it("is left out entirely when the page sends none", async () => {
    const started = await startCheckout({ plan: "pro", interval: "monthly", currency: "INR" });
    expect(mocks.startAccountApiCheckout.mock.calls[0]![1]).toEqual({
      plan: "pro",
      interval: "monthly",
      currency: "INR",
    });
    expect(started).toMatchObject({ status: "ready", checkout: { coupon: null } });
  });

  it("sends nothing for a code that is not one", async () => {
    for (const coupon of ["", "A/B", 42]) {
      expect(
        (await startCheckout({ plan: "pro", interval: "monthly", currency: "INR", coupon })).status,
      ).toBe("error");
    }
    expect(mocks.startAccountApiCheckout).not.toHaveBeenCalled();
  });

  it("drops a code refused at checkout and says why, and keeps one only over the hour's checks", async () => {
    mocks.startAccountApiCheckout.mockRejectedValue(couponRefused({ refusal: "expired" }));
    expect(
      await startCheckout({
        plan: "pro",
        interval: "monthly",
        currency: "INR",
        coupon: "LAUNCH50",
      }),
    ).toEqual({ status: "coupon_refused", message: "This code has expired." });

    mocks.startAccountApiCheckout.mockRejectedValue(rateLimited({ retry_after_seconds: 30 }));
    expect(
      await startCheckout({
        plan: "pro",
        interval: "monthly",
        currency: "INR",
        coupon: "LAUNCH50",
      }),
    ).toEqual({
      status: "error",
      message: "Too many discount codes have been tried on this account. Try again in 1 minute.",
    });
  });
});
