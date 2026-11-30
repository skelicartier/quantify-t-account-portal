/**
 * Discount codes in the shapes the coupons contract gives (fix-wave/coupons/CONTRACT.md), for
 * the console's coupon tests. Money is in whole paise or cents, as the service sends it.
 */
import type {
  AccountApiAdminCoupon,
  AccountApiAdminCouponRedemptions,
  AccountApiAdminCoupons,
  AccountApiCouponCheck,
} from "@/lib/admin/account-api";

export const OFFER_ID = "offer_Abc123XYZ456";

export function coupon(overrides: Partial<AccountApiAdminCoupon> = {}): AccountApiAdminCoupon {
  return {
    code: "LAUNCH50",
    description: "Launch offer",
    kind: "percent",
    percent_off: 50,
    amount_off: null,
    currency: null,
    plans: ["pro", "desk"],
    intervals: ["monthly"],
    duration: "cycles",
    cycles: 3,
    starts_at: "2026-12-01T00:00:00Z",
    expires_at: null,
    max_redemptions: 100,
    max_per_account: 1,
    redeemed: 3,
    held: 1,
    active: true,
    status: "active",
    razorpay_offer_id: OFFER_ID,
    terms_locked: false,
    version: 1,
    created_at: "2026-11-30T10:00:00Z",
    updated_at: "2026-11-30T10:00:00Z",
    operator_check:
      "In the Razorpay Dashboard (Subscriptions > Offers), check that offer_Abc123XYZ456 takes 50% off the first 3 billing cycles of the Pro and Desk monthly plans. Razorpay's API does not show an offer's discount, so this service cannot check it.",
    ...overrides,
  };
}

/** A flat ₹500 off every cycle of Pro, monthly and yearly, with no overall limit. */
export const FLAT_FOREVER = coupon({
  code: "FLAT500",
  description: "",
  kind: "amount",
  percent_off: null,
  amount_off: 50000,
  currency: "INR",
  plans: ["pro"],
  intervals: ["monthly", "yearly"],
  duration: "forever",
  cycles: null,
  starts_at: null,
  max_redemptions: null,
  redeemed: 7,
  held: 0,
  terms_locked: true,
  version: 4,
  operator_check: "Check offer_Flat500ProAll in the Razorpay Dashboard.",
  razorpay_offer_id: "offer_Flat500ProAll",
});

export function couponsPayload(list: AccountApiAdminCoupon[] = [coupon()]): AccountApiAdminCoupons {
  return {
    ok: true,
    correlation_id: "qt-coupons",
    coupons: list,
    generated_at: "2026-12-01T10:00:00Z",
  };
}

export function redemptionsPayload(
  overrides: Partial<AccountApiAdminCouponRedemptions> = {},
): AccountApiAdminCouponRedemptions {
  return {
    ok: true,
    correlation_id: "qt-redemptions",
    coupon: coupon(),
    redemptions: [
      {
        id: "0f6f1d0a-0000-4000-8000-000000000001",
        account_id: "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66",
        email: "person@example.test",
        plan: "pro",
        interval: "monthly",
        currency: "INR",
        razorpay_subscription_id: "sub_COUPON00000001",
        redeemed_at: "2026-12-02T09:30:00Z",
      },
      {
        id: "0f6f1d0a-0000-4000-8000-000000000002",
        account_id: null,
        email: null,
        plan: "desk",
        interval: "monthly",
        currency: "INR",
        razorpay_subscription_id: "sub_COUPON00000002",
        redeemed_at: "2026-12-01T08:00:00Z",
      },
    ],
    generated_at: "2026-12-03T10:00:00Z",
    ...overrides,
  };
}

export function checkPayload(
  overrides: Partial<AccountApiCouponCheck> = {},
): AccountApiCouponCheck {
  return {
    ok: true,
    correlation_id: "qt-check",
    coupon: {
      code: "LAUNCH50",
      description: "Launch offer",
      kind: "percent",
      percent_off: 50,
      amount_off: null,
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
        discounted_amount: 124950,
        cycles: 3,
      },
      {
        plan: "desk",
        interval: "monthly",
        currency: "INR",
        amount: 999900,
        discount: 499950,
        discounted_amount: 499950,
        cycles: 3,
      },
    ],
    checks_left: 9,
    ...overrides,
  };
}
