import {
  AccountApiUnavailableError,
  cancelAccountApiSubscription,
  confirmAccountApiCheckout,
  fetchAccountApiAdminUserBilling,
  fetchAccountApiBilling,
  fetchAccountApiInvoices,
  startAccountApiCheckout,
} from "@/lib/admin/account-api";
import { PAID_PRO, SUBSCRIPTION_ID, billingPayload } from "../fixtures/billing";

const environment = { QT_ACCOUNT_API_URL: "https://account-api.example.test/api/v1" };
const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function recorder(payload: unknown, status = 200) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fetcher = vi.fn(async (url: URL, init: RequestInit) => {
    calls.push({ url, init });
    return jsonResponse(payload, status);
  });
  return { calls, fetcher: fetcher as unknown as typeof fetch };
}

it("reads the account's billing and tolerates fields the service adds later", async () => {
  const payload = billingPayload(PAID_PRO);
  const { calls, fetcher } = recorder({
    ...payload,
    added_later: true,
    billing: {
      ...payload.billing,
      new_field: "x",
      subscription: { ...payload.billing.subscription, more: 1 },
    },
  });

  const billing = await fetchAccountApiBilling("token", { environment, fetcher });

  expect(billing.billing.subscription?.amount).toBe(249900);
  expect(billing.offers?.[0]).toEqual({
    plan: "pro",
    interval: "monthly",
    currency: "INR",
    amount: 249900,
    available: true,
  });
  expect(calls[0]!.url.pathname).toBe("/api/v1/me/billing");
  expect(calls[0]!.url.searchParams.has("offers")).toBe(false);
});

it("leaves the plans out when polling", async () => {
  const { calls, fetcher } = recorder(billingPayload(PAID_PRO));
  await fetchAccountApiBilling("token", { environment, fetcher, offers: false });
  expect(calls[0]!.url.searchParams.get("offers")).toBe("0");
});

it("refuses a price that is not a whole number of the smallest unit", async () => {
  const payload = billingPayload();
  const { fetcher } = recorder({ ...payload, offers: [{ ...payload.offers![0], amount: 2499.5 }] });
  await expect(fetchAccountApiBilling("token", { environment, fetcher })).rejects.toBeInstanceOf(
    AccountApiUnavailableError,
  );
});

it("starts a checkout with an idempotency key and refuses an answer that is not Razorpay's shape", async () => {
  const checkout = {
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
  };
  const { calls, fetcher } = recorder({ ok: true, correlation_id: "qt-checkout", checkout });

  const started = await startAccountApiCheckout(
    "token",
    { plan: "pro", interval: "monthly", currency: "INR" },
    { environment, fetcher, idempotencyKey: "portal-key-0001" },
  );

  expect(started.subscription_id).toBe(SUBSCRIPTION_ID);
  const init = calls[0]!.init;
  expect(calls[0]!.url.pathname).toBe("/api/v1/me/billing/checkout");
  expect(JSON.parse(String(init.body))).toEqual({
    plan: "pro",
    interval: "monthly",
    currency: "INR",
  });
  expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("portal-key-0001");

  const { fetcher: bad } = recorder({
    ok: true,
    correlation_id: "qt-checkout",
    checkout: { ...checkout, key_id: "javascript:alert(1)" },
  });
  await expect(
    startAccountApiCheckout(
      "token",
      { plan: "pro", interval: "monthly", currency: "INR" },
      { environment, fetcher: bad, idempotencyKey: "portal-key-0002" },
    ),
  ).rejects.toBeInstanceOf(AccountApiUnavailableError);
});

it("sends Checkout's three ids to be confirmed and returns what the service says", async () => {
  const { calls, fetcher } = recorder({
    ok: true,
    correlation_id: "qt-confirm",
    billing: PAID_PRO,
  });
  const body = {
    razorpay_subscription_id: SUBSCRIPTION_ID,
    razorpay_payment_id: "pay_PRO00000000001",
    razorpay_signature: "a".repeat(64),
  };
  const billing = await confirmAccountApiCheckout("token", body, {
    environment,
    fetcher,
    idempotencyKey: "portal-key-0003",
  });
  expect(billing.standing).toBe("active");
  expect(JSON.parse(String(calls[0]!.init.body))).toEqual(body);
});

it("cancels with the confirmation the service asks for", async () => {
  const { calls, fetcher } = recorder({ ok: true, correlation_id: "qt-cancel", billing: PAID_PRO });
  await cancelAccountApiSubscription("token", {
    environment,
    fetcher,
    idempotencyKey: "portal-key-0004",
  });
  expect(calls[0]!.url.pathname).toBe("/api/v1/me/billing/cancel");
  expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ confirm: true });
});

it("takes an invoice link only when it is https", async () => {
  const invoice = {
    id: "inv_1",
    number: "QT/1",
    status: "paid",
    amount: 249900,
    currency: "INR",
    issued_at: null,
    paid_at: null,
    url: "https://rzp.io/i/x",
  };
  const { fetcher } = recorder({
    ok: true,
    correlation_id: "qt-invoices",
    available: true,
    invoices: [invoice],
  });
  expect((await fetchAccountApiInvoices("token", { environment, fetcher })).invoices[0]!.url).toBe(
    "https://rzp.io/i/x",
  );
  const { fetcher: bad } = recorder({
    ok: true,
    correlation_id: "qt-invoices",
    available: true,
    invoices: [{ ...invoice, url: "javascript:alert(1)" }],
  });
  await expect(
    fetchAccountApiInvoices("token", { environment, fetcher: bad }),
  ).rejects.toBeInstanceOf(AccountApiUnavailableError);
});

it("reads one account's billing for staff only by a real account id", async () => {
  const { calls, fetcher } = recorder({
    ok: true,
    correlation_id: "qt-admin-billing",
    user_id: USER_ID,
    billing: PAID_PRO,
    subscriptions: [PAID_PRO.subscription],
    events: [
      {
        event_id: "evt_1",
        event_type: "subscription.charged",
        outcome: "applied",
        razorpay_subscription_id: SUBSCRIPTION_ID,
        event_created_at: null,
        received_at: "2026-12-01T10:00:06Z",
      },
    ],
    webhook_configured: true,
  });
  const billing = await fetchAccountApiAdminUserBilling("token", USER_ID, { environment, fetcher });
  expect(billing.events).toHaveLength(1);
  expect(calls[0]!.url.pathname).toBe(`/api/v1/admin/users/${USER_ID}/billing`);
  await expect(
    fetchAccountApiAdminUserBilling("token", "../../me", { environment, fetcher }),
  ).rejects.toBeInstanceOf(AccountApiUnavailableError);
});
