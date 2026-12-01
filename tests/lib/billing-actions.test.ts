import { INITIAL_CANCEL_RENEWAL_STATE } from "@/lib/account/billing";
import { billingState, PAID_PRO, SUBSCRIPTION_ID, subscription } from "../fixtures/billing";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  startAccountApiCheckout: vi.fn(),
  confirmAccountApiCheckout: vi.fn(),
  cancelAccountApiSubscription: vi.fn(),
  revalidatePath: vi.fn(),
  requireMutationAssurance: vi.fn(),
}));

vi.mock("@/lib/dal/assurance-guard", () => ({
  requireMutationAssurance: mocks.requireMutationAssurance,
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/security/action-origin", () => ({
  requireSameOriginServerAction: mocks.requireSameOriginServerAction,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/admin/account-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
  startAccountApiCheckout: mocks.startAccountApiCheckout,
  confirmAccountApiCheckout: mocks.confirmAccountApiCheckout,
  cancelAccountApiSubscription: mocks.cancelAccountApiSubscription,
}));

import { cancelRenewal, confirmCheckout, startCheckout } from "@/app/account/subscription/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";

const PAID = {
  razorpay_payment_id: "pay_PRO00000000001",
  razorpay_subscription_id: SUBSCRIPTION_ID,
  razorpay_signature: "a".repeat(64),
};

function refusal(code: string, status: number, details: Record<string, unknown> = {}) {
  return new AccountApiRequestError({
    status,
    code,
    message: "refused",
    correlationId: "qt-x",
    details,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireMutationAssurance.mockResolvedValue({ decision: "satisfied", assurance: {} });
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "server-token" });
  mocks.startAccountApiCheckout.mockResolvedValue({
    key_id: "rzp_test_TESTKEY0000001",
    subscription_id: SUBSCRIPTION_ID,
    name: "Quantify Terminal",
    description: "Pro plan, billed monthly",
    prefill: { email: "user@example.test", name: "Uma Tester" },
    plan: "pro",
    interval: "monthly",
    currency: "INR",
    amount: 249900,
    starts_at: null,
    replaces_current: false,
    mode: "test",
  });
});

it("starts a checkout for the session's own account with exactly what was chosen", async () => {
  const started = await startCheckout({ plan: "pro", interval: "monthly", currency: "INR" });

  expect(started).toMatchObject({
    status: "ready",
    checkout: { key: "rzp_test_TESTKEY0000001", subscription_id: SUBSCRIPTION_ID, testMode: true },
  });
  expect(mocks.requireSameOriginServerAction).toHaveBeenCalled();
  expect(mocks.startAccountApiCheckout).toHaveBeenCalledWith(
    "server-token",
    { plan: "pro", interval: "monthly", currency: "INR" },
    { idempotencyKey: expect.stringMatching(/^portal-/u) },
  );
});

it("sends nothing for a choice it does not know or a body that names somebody else", async () => {
  for (const input of [
    { plan: "teams", interval: "monthly", currency: "INR" },
    {
      plan: "pro",
      interval: "monthly",
      currency: "INR",
      account_id: "860aac31-73fb-4e10-8f3f-bfcf22a71c11",
    },
    "pro",
    null,
  ]) {
    expect((await startCheckout(input)).status).toBe("error");
  }
  expect(mocks.startAccountApiCheckout).not.toHaveBeenCalled();
});

it("does nothing for a request from another origin", async () => {
  mocks.requireSameOriginServerAction.mockRejectedValue(new Error("cross-origin"));
  expect((await startCheckout({ plan: "pro", interval: "monthly", currency: "INR" })).status).toBe(
    "error",
  );
  expect((await confirmCheckout(PAID)).status).not.toBe("confirmed");
  const form = new FormData();
  form.set("confirmation", "cancel");
  expect((await cancelRenewal(INITIAL_CANCEL_RENEWAL_STATE, form)).status).toBe("error");
  expect(mocks.startAccountApiCheckout).not.toHaveBeenCalled();
  expect(mocks.confirmAccountApiCheckout).not.toHaveBeenCalled();
  expect(mocks.cancelAccountApiSubscription).not.toHaveBeenCalled();
});

it("says why the service refused, in the customer's words", async () => {
  mocks.startAccountApiCheckout.mockRejectedValue(
    refusal("billing_conflict", 409, { reason: "already_subscribed" }),
  );
  expect(await startCheckout({ plan: "pro", interval: "monthly", currency: "INR" })).toEqual({
    status: "error",
    message: "You are already on that plan.",
  });
  mocks.startAccountApiCheckout.mockRejectedValue(refusal("payments_unavailable", 503));
  expect((await startCheckout({ plan: "pro", interval: "monthly", currency: "INR" })).status).toBe(
    "error",
  );
});

it("holds the page while an earlier checkout is paid at Razorpay and not yet confirmed here", async () => {
  // The service asked Razorpay about the checkout still open and was told it is paid or
  // authorised: a new one would be a second charge.
  mocks.startAccountApiCheckout.mockRejectedValue(
    refusal("billing_conflict", 409, { reason: "payment_being_confirmed" }),
  );
  expect(await startCheckout({ plan: "pro", interval: "yearly", currency: "INR" })).toEqual({
    status: "awaiting_confirmation",
    message: "Your payment is still being confirmed. Refresh in a few minutes, or contact support.",
  });
});

it("says to wait when the service limits how many checkouts an account opens", async () => {
  mocks.startAccountApiCheckout.mockRejectedValue(
    refusal("rate_limited", 429, { reason: "too_many_checkouts" }),
  );
  expect(await startCheckout({ plan: "pro", interval: "monthly", currency: "INR" })).toEqual({
    status: "error",
    message: "Too many attempts. Wait a moment and try again.",
  });
});

it("never calls a payment confirmed because the browser said so", async () => {
  // Checkout reported success; the service, having asked Razorpay, says it is not paid yet.
  mocks.confirmAccountApiCheckout.mockResolvedValue(
    billingState({
      subscription: subscription({ status: "created", standing: "awaiting_payment" }),
    }),
  );
  expect(await confirmCheckout(PAID)).toEqual({ status: "waiting" });
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
  expect(mocks.confirmAccountApiCheckout).toHaveBeenCalledWith("server-token", PAID, {
    idempotencyKey: expect.stringMatching(/^portal-/u),
  });

  mocks.confirmAccountApiCheckout.mockResolvedValue(PAID_PRO);
  expect(await confirmCheckout(PAID)).toEqual({ status: "confirmed", scheduled: false });
  expect(mocks.revalidatePath).toHaveBeenCalledWith("/account/subscription");
});

it("forwards only Razorpay's three ids, and keeps waiting through an outage", async () => {
  expect((await confirmCheckout({ ...PAID, status: "paid" })).status).toBe("error");
  expect(mocks.confirmAccountApiCheckout).not.toHaveBeenCalled();
  mocks.confirmAccountApiCheckout.mockRejectedValue(refusal("upstream_unavailable", 503));
  expect(await confirmCheckout(PAID)).toEqual({ status: "waiting" });
  mocks.confirmAccountApiCheckout.mockRejectedValue(refusal("not_found", 404));
  expect((await confirmCheckout(PAID)).status).toBe("error");
});

it("cancels a renewal only after the typed confirmation", async () => {
  const unconfirmed = new FormData();
  unconfirmed.set("confirmation", "yes");
  expect((await cancelRenewal(INITIAL_CANCEL_RENEWAL_STATE, unconfirmed)).status).toBe("error");
  expect(mocks.cancelAccountApiSubscription).not.toHaveBeenCalled();

  mocks.cancelAccountApiSubscription.mockResolvedValue(PAID_PRO);
  const confirmed = new FormData();
  confirmed.set("confirmation", "Cancel");
  const result = await cancelRenewal(INITIAL_CANCEL_RENEWAL_STATE, confirmed);
  expect(result.status).toBe("success");
  expect(mocks.cancelAccountApiSubscription).toHaveBeenCalledWith("server-token", {
    idempotencyKey: expect.stringMatching(/^portal-/u),
  });
  expect(mocks.revalidatePath).toHaveBeenCalledWith("/account/subscription");
});

describe("a session that still owes its passkey", () => {
  beforeEach(() => {
    mocks.requireMutationAssurance.mockResolvedValue({
      decision: "challenge-required",
      assurance: {},
    });
  });

  it("starts no checkout and says to confirm with the passkey", async () => {
    const started = await startCheckout({ plan: "pro", interval: "monthly", currency: "INR" });

    expect(started).toMatchObject({ status: "error", message: expect.stringMatching(/passkey/u) });
    expect(mocks.startAccountApiCheckout).not.toHaveBeenCalled();
  });

  it("cancels no renewal", async () => {
    const form = new FormData();
    form.set("confirmation", "cancel");
    const state = await cancelRenewal(INITIAL_CANCEL_RENEWAL_STATE, form);

    expect(state).toMatchObject({ status: "error", message: expect.stringMatching(/passkey/u) });
    expect(mocks.cancelAccountApiSubscription).not.toHaveBeenCalled();
  });

  it("still confirms a payment already made at Razorpay, which signs nothing new", async () => {
    mocks.confirmAccountApiCheckout.mockResolvedValue(PAID_PRO);
    await confirmCheckout(PAID);

    expect(mocks.requireMutationAssurance).not.toHaveBeenCalled();
    expect(mocks.confirmAccountApiCheckout).toHaveBeenCalled();
  });
});
