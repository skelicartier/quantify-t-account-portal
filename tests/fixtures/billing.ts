/**
 * The Account API's billing answers, in the shapes `account_api/billing_routes.py` sends,
 * for the console's billing tests. Amounts are whole paise and cents, as the service sends.
 */
import type {
  AccountApiBilling,
  AccountApiBillingState,
  AccountApiBillingSubscription,
} from "@/lib/admin/account-api";

export const SUBSCRIPTION_ID = "sub_TEST0000000001";

export function subscription(
  overrides: Partial<AccountApiBillingSubscription> = {},
): AccountApiBillingSubscription {
  return {
    id: "5b2c1e2a-0000-4000-8000-000000000001",
    razorpay_subscription_id: SUBSCRIPTION_ID,
    plan: "pro",
    interval: "monthly",
    currency: "INR",
    amount: 249900,
    status: "active",
    standing: "active",
    starts_at: null,
    current_start: "2026-12-01T10:00:00Z",
    current_end: "2026-12-31T10:00:00Z",
    paid_through: "2026-12-31T10:00:00Z",
    next_charge_at: "2026-12-31T10:00:00Z",
    cancel_at_period_end: false,
    cancel_requested_at: null,
    grace_ends_at: null,
    ended_at: null,
    created_at: "2026-12-01T09:59:00Z",
    ...overrides,
  };
}

export function billingState(
  overrides: Partial<AccountApiBillingState> = {},
): AccountApiBillingState {
  return {
    enabled: true,
    mode: "test",
    plan: "free",
    standing: "none",
    subscription: null,
    scheduled: null,
    payment_method: null,
    payments: [],
    grace_days: 7,
    ...overrides,
  };
}

export const OFFERS: NonNullable<AccountApiBilling["offers"]> = [
  { plan: "pro", interval: "monthly", currency: "INR", amount: 249900, available: true },
  { plan: "pro", interval: "yearly", currency: "INR", amount: 2499000, available: true },
  { plan: "desk", interval: "monthly", currency: "INR", amount: 999900, available: true },
  { plan: "desk", interval: "yearly", currency: "INR", amount: null, available: false },
];

export function billingPayload(
  state: AccountApiBillingState = billingState(),
  offers = OFFERS,
): AccountApiBilling {
  return {
    ok: true,
    correlation_id: "qt-billing",
    billing: state,
    offers,
    generated_at: "2026-12-01T10:00:00Z",
  };
}

export const PAID_PRO = billingState({
  plan: "pro",
  standing: "active",
  subscription: subscription(),
  payment_method: { method: "card", network: "Visa", last4: "1111" },
  payments: [
    {
      id: "pay_PRO00000000001",
      kind: "charge",
      payment_id: "pay_PRO00000000001",
      amount: 249900,
      amount_refunded: 0,
      currency: "INR",
      status: "captured",
      method: "card",
      plan: "pro",
      interval: "monthly",
      invoice_id: "inv_PRO0000000001",
      failure_reason: "",
      period_start: "2026-12-01T10:00:00Z",
      period_end: "2026-12-31T10:00:00Z",
      occurred_at: "2026-12-01T10:00:05Z",
    },
  ],
});
