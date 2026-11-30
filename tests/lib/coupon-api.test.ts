/**
 * The typed client for discount codes, held against the coupons contract: the route and
 * method of every call, the strict bodies it sends, the answers it accepts, and the code in a
 * path never reaching a different route.
 */
import {
  AccountApiRequestError,
  AccountApiUnavailableError,
  checkAccountApiCoupon,
  COUPONS_READ_CAPABILITY,
  COUPONS_WRITE_CAPABILITY,
  createAccountApiAdminCoupon,
  fetchAccountApiAdminCouponRedemptions,
  fetchAccountApiAdminCoupons,
  fetchAccountApiBilling,
  startAccountApiCheckout,
  updateAccountApiAdminCoupon,
} from "@/lib/admin/account-api";
import { capabilityLabel } from "@/lib/admin/role-labels";
import { PAID_PRO, SUBSCRIPTION_ID, billingPayload, subscription } from "../fixtures/billing";
import {
  OFFER_ID,
  checkPayload,
  coupon,
  couponsPayload,
  redemptionsPayload,
} from "../fixtures/coupons";

const environment = { QT_ACCOUNT_API_URL: "https://account-api.example.test/api/v1" };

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

function header(init: RequestInit, name: string): string | undefined {
  return (init.headers as Record<string, string>)[name];
}

const CREATE_BODY = {
  code: "LAUNCH50",
  description: "Launch offer",
  kind: "percent" as const,
  percent_off: 50,
  plans: ["pro" as const, "desk" as const],
  intervals: ["monthly" as const],
  duration: "cycles" as const,
  cycles: 3,
  starts_at: "2026-12-01T00:00:00Z",
  max_redemptions: 100,
  max_per_account: 1,
  active: true,
  razorpay_offer_id: OFFER_ID,
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("capabilities", () => {
  it("names the two coupon capabilities as the service does, in words staff read", () => {
    expect(COUPONS_READ_CAPABILITY).toBe("coupons:read");
    expect(COUPONS_WRITE_CAPABILITY).toBe("coupons:write");
    expect(capabilityLabel(COUPONS_READ_CAPABILITY)).toBe("View discount codes");
    expect(capabilityLabel(COUPONS_WRITE_CAPABILITY)).toBe("Create and change discount codes");
  });
});

describe("reading codes", () => {
  it("lists codes with GET admin/coupons and keeps fields the service adds later out", async () => {
    const { calls, fetcher } = recorder({
      ...couponsPayload([{ ...coupon(), added_later: "x" } as never]),
      also_new: true,
    });

    const list = await fetchAccountApiAdminCoupons("token", { environment, fetcher });

    expect(calls[0]!.url.pathname).toBe("/api/v1/admin/coupons");
    expect(calls[0]!.init.method).toBe("GET");
    expect(calls[0]!.init.body).toBeUndefined();
    expect(list.coupons[0]).toMatchObject({ code: "LAUNCH50", percent_off: 50, redeemed: 3 });
    expect(list.coupons[0]).not.toHaveProperty("added_later");
  });

  it("refuses money that is not a whole number of the smallest unit", async () => {
    const { fetcher } = recorder(
      couponsPayload([
        coupon({ kind: "amount", percent_off: null, amount_off: 499.5, currency: "INR" }),
      ]),
    );
    await expect(
      fetchAccountApiAdminCoupons("token", { environment, fetcher }),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
  });

  it("reads one code's redemptions from its own route", async () => {
    const { calls, fetcher } = recorder(redemptionsPayload());

    const detail = await fetchAccountApiAdminCouponRedemptions("token", "launch-50", {
      environment,
      fetcher,
    });

    // Typed in lower case, sent as the service stores it.
    expect(calls[0]!.url.pathname).toBe("/api/v1/admin/coupons/LAUNCH-50/redemptions");
    expect(calls[0]!.init.method).toBe("GET");
    expect(detail.redemptions).toHaveLength(2);
    expect(detail.redemptions[1]).toMatchObject({ account_id: null, email: null });
  });

  it.each(["../users", "A/B", "LAUNCH50?x=1", "AB", "A".repeat(33), "LAUNCH 50", "%2E%2E"])(
    "never builds a route from %j",
    async (code) => {
      const { fetcher } = recorder(redemptionsPayload());
      await expect(
        fetchAccountApiAdminCouponRedemptions("token", code, { environment, fetcher }),
      ).rejects.toBeInstanceOf(AccountApiUnavailableError);
      await expect(
        updateAccountApiAdminCoupon(
          "token",
          code,
          { expected_version: 1, active: false },
          { environment, fetcher, idempotencyKey: "portal-key" },
        ),
      ).rejects.toBeInstanceOf(AccountApiUnavailableError);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
});

describe("writing codes", () => {
  it("creates a code with POST admin/coupons/create, an idempotency key and the strict body", async () => {
    const { calls, fetcher } = recorder({
      ok: true,
      correlation_id: "qt-create",
      coupon: coupon(),
      audited: true,
    });

    const written = await createAccountApiAdminCoupon("token", CREATE_BODY, {
      environment,
      fetcher,
      idempotencyKey: "portal-key-0001",
    });

    expect(written.coupon.operator_check).toContain(OFFER_ID);
    expect(calls[0]!.url.pathname).toBe("/api/v1/admin/coupons/create");
    expect(calls[0]!.init.method).toBe("POST");
    expect(header(calls[0]!.init, "Idempotency-Key")).toBe("portal-key-0001");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(CREATE_BODY);
  });

  it("sends nothing the service would refuse as unknown or inconsistent", async () => {
    const { fetcher } = recorder({ ok: true, correlation_id: "x", coupon: coupon() });
    const options = { environment, fetcher, idempotencyKey: "portal-key" };
    for (const body of [
      { ...CREATE_BODY, account_id: "someone" },
      { ...CREATE_BODY, amount_off: 50000 },
      { ...CREATE_BODY, percent_off: 101 },
      {
        ...CREATE_BODY,
        kind: "amount" as const,
        percent_off: null,
        amount_off: 499.5,
        currency: "INR" as const,
      },
      { ...CREATE_BODY, duration: "forever" as const },
      { ...CREATE_BODY, plans: [] },
      { ...CREATE_BODY, plans: ["pro" as const, "pro" as const] },
      { ...CREATE_BODY, expires_at: "2026-11-30T00:00:00Z" },
      { ...CREATE_BODY, razorpay_offer_id: "sub_Abc123XYZ456" },
      { ...CREATE_BODY, code: "launch50" },
    ]) {
      await expect(
        createAccountApiAdminCoupon("token", body as never, options),
      ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("edits through POST admin/coupons/{code}/update with only the fields that change", async () => {
    const { calls, fetcher } = recorder({
      ok: true,
      correlation_id: "qt-update",
      coupon: coupon({ active: false, status: "inactive", version: 2 }),
      audited: true,
    });

    const written = await updateAccountApiAdminCoupon(
      "token",
      "LAUNCH50",
      { expected_version: 1, active: false },
      { environment, fetcher, idempotencyKey: "portal-key-0002" },
    );

    expect(written.coupon.version).toBe(2);
    expect(calls[0]!.url.pathname).toBe("/api/v1/admin/coupons/LAUNCH50/update");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ expected_version: 1, active: false });
    expect(header(calls[0]!.init, "Idempotency-Key")).toBe("portal-key-0002");
  });

  it("refuses an edit body without a version or with a field the service does not take", async () => {
    const { fetcher } = recorder({ ok: true, correlation_id: "x", coupon: coupon() });
    const options = { environment, fetcher, idempotencyKey: "portal-key" };
    for (const body of [{ active: false }, { expected_version: 1, code: "OTHER" }]) {
      await expect(
        updateAccountApiAdminCoupon("token", "LAUNCH50", body as never, options),
      ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("hands a refusal back with its code and details for the action to put in words", async () => {
    const { fetcher } = recorder(
      {
        ok: false,
        correlation_id: "qt-refused",
        error: {
          code: "malformed_request",
          message: "Some fields are not valid.",
          details: { fields: { percent_off: "a whole number from 1 to 100" } },
        },
      },
      400,
    );
    const error = await updateAccountApiAdminCoupon(
      "token",
      "LAUNCH50",
      { expected_version: 1, percent_off: 40 },
      { environment, fetcher, idempotencyKey: "portal-key" },
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AccountApiRequestError);
    expect((error as AccountApiRequestError).code).toBe("malformed_request");
    expect((error as AccountApiRequestError).details).toEqual({
      fields: { percent_off: "a whole number from 1 to 100" },
    });
  });
});

describe("the customer's side", () => {
  it("checks a code with POST me/billing/coupon/check and reads the quotes in the smallest unit", async () => {
    const { calls, fetcher } = recorder({ ...checkPayload(), later: 1 });

    const answer = await checkAccountApiCoupon(
      "token",
      { code: "LAUNCH50", currency: "INR" },
      { environment, fetcher, idempotencyKey: "portal-key-0003" },
    );

    expect(calls[0]!.url.pathname).toBe("/api/v1/me/billing/coupon/check");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ code: "LAUNCH50", currency: "INR" });
    expect(answer.quotes[0]).toMatchObject({
      amount: 249900,
      discounted_amount: 124950,
      cycles: 3,
    });
    expect(answer.checks_left).toBe(9);
  });

  it("sends no check for a code that is not a code, or with a field the service does not take", async () => {
    const { fetcher } = recorder(checkPayload());
    const options = { environment, fetcher, idempotencyKey: "portal-key" };
    for (const body of [
      { code: "launch50" },
      { code: "LA" },
      { code: "LAUNCH50", account_id: "someone" },
      { code: "LAUNCH50", plan: "teams" },
    ]) {
      await expect(checkAccountApiCoupon("token", body as never, options)).rejects.toBeInstanceOf(
        AccountApiUnavailableError,
      );
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses a quote that is not a whole number of the smallest unit", async () => {
    const payload = checkPayload();
    const { fetcher } = recorder({
      ...payload,
      quotes: [{ ...payload.quotes[0], discounted_amount: 1249.5 }],
    });
    await expect(
      checkAccountApiCoupon(
        "token",
        { code: "LAUNCH50" },
        { environment, fetcher, idempotencyKey: "portal-key" },
      ),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
  });

  it("passes a code through checkout and reads the discount the service applied", async () => {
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
      coupon: { code: "LAUNCH50", discount: 124950, discounted_amount: 124950, cycles: 3 },
    };
    const { calls, fetcher } = recorder({ ok: true, correlation_id: "qt-checkout", checkout });

    const started = await startAccountApiCheckout(
      "token",
      { plan: "pro", interval: "monthly", currency: "INR", coupon: "LAUNCH50" },
      { environment, fetcher, idempotencyKey: "portal-key-0004" },
    );

    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      plan: "pro",
      interval: "monthly",
      currency: "INR",
      coupon: "LAUNCH50",
    });
    // The plan's own price stays the amount; the discount is beside it.
    expect(started.amount).toBe(249900);
    expect(started.coupon).toEqual({
      code: "LAUNCH50",
      discount: 124950,
      discounted_amount: 124950,
      cycles: 3,
    });
  });

  it("reads a subscription's code, and a service that does not send one yet", async () => {
    const withCode = billingPayload({
      ...PAID_PRO,
      subscription: subscription({ coupon_code: "LAUNCH50" }),
    });
    const { fetcher } = recorder(withCode);
    const billing = await fetchAccountApiBilling("token", { environment, fetcher });
    expect(billing.billing.subscription?.coupon_code).toBe("LAUNCH50");

    const { fetcher: older } = recorder(billingPayload(PAID_PRO));
    const before = await fetchAccountApiBilling("token", { environment, fetcher: older });
    expect(before.billing.subscription?.coupon_code).toBeUndefined();
  });
});
