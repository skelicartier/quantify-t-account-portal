/**
 * The three discount-code writes. What matters is less the happy path than the refusals: the
 * origin is checked before anything else, only an Owner with a fresh passkey proof may write,
 * the code a form names is only ever a code, the version the operator saw is the one sent, and
 * the service's refusals come back in the console's words, never its own.
 */
import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import {
  COUPON_FIELD_RULES,
  COUPON_LOCKED_RULE,
  INITIAL_ADMIN_COUPON_STATE,
} from "@/lib/admin/coupons";
import { OFFER_ID, coupon } from "../fixtures/coupons";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  revalidatePath: vi.fn(),
  createAccountApiAdminCoupon: vi.fn(),
  updateAccountApiAdminCoupon: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({ getCurrentAssurance: mocks.getCurrentAssurance }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/security/action-origin", async () => {
  const actual = await vi.importActual<typeof import("@/lib/security/action-origin")>(
    "@/lib/security/action-origin",
  );
  return { ...actual, requireSameOriginServerAction: mocks.requireSameOriginServerAction };
});
vi.mock("@/lib/admin/account-api", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
  return {
    ...actual,
    fetchAccountApiMe: mocks.fetchAccountApiMe,
    createAccountApiAdminCoupon: mocks.createAccountApiAdminCoupon,
    updateAccountApiAdminCoupon: mocks.updateAccountApiAdminCoupon,
  };
});

import {
  createAdminCoupon,
  setAdminCouponActive,
  updateAdminCoupon,
} from "@/app/admin/coupons/actions";
import { AccountApiRequestError, AccountApiUnavailableError } from "@/lib/admin/account-api";
import { SameOriginActionError } from "@/lib/security/action-origin";

function identity(role: "owner" | "admin", capabilities: string[]): AccountApiMe {
  return {
    ok: true,
    correlation_id: "qt-me",
    user: { user_id: OWNER_ID, email: `${role}@example.test`, is_active: true },
    role: {
      effective: role,
      database: role,
      legacy: null,
      mismatch: "match",
      break_glass: false,
    },
    capabilities: ["account:read-self", "account:read-any", ...capabilities],
    environment: "production",
  };
}

const OWNER = identity("owner", ["coupons:read", "coupons:write"]);
const ADMIN = identity("admin", ["coupons:read"]);

const FRESH: AssuranceState = {
  verifiedTotpFactors: [],
  unverifiedTotpFactorIds: [],
  currentLevel: "aal2",
  requiredLevel: "aal2",
  mfaEnrolled: true,
  challengeRequired: false,
  levelReadable: true,
  factorsReadable: true,
  passkey: {
    mode: "required",
    staff: true,
    enrolled: true,
    count: 1,
    required: true,
    verified: true,
    fresh: true,
    verifiedUntil: "2026-12-01T12:00:00Z",
    freshUntil: "2026-12-01T10:15:00Z",
  },
};

const STALE: AssuranceState = { ...FRESH, passkey: { ...FRESH.passkey!, fresh: false } };

function form(fields: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const item of typeof value === "string" ? [value] : value) data.append(name, item);
  }
  return data;
}

const CREATE = {
  code: "launch50",
  description: "Launch offer",
  kind: "percent",
  percent_off: "50",
  plans: ["pro", "desk"],
  intervals: ["monthly"],
  duration: "cycles",
  cycles: "3",
  starts_at: "",
  expires_at: "",
  max_redemptions: "100",
  max_per_account: "1",
  razorpay_offer_id: OFFER_ID,
  active: "on",
};

function refused(code: string, status: number, details: Record<string, unknown> = {}) {
  return new AccountApiRequestError({
    status,
    code,
    // Never shown: every assertion below checks for the console's own words instead.
    message: "SERVICE TEXT <b>do not show</b>",
    correlationId: "qt-x",
    details,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
  mocks.fetchAccountApiMe.mockResolvedValue(OWNER);
  mocks.getCurrentAssurance.mockResolvedValue(FRESH);
  mocks.createAccountApiAdminCoupon.mockResolvedValue({
    ok: true,
    correlation_id: "qt-create",
    coupon: coupon(),
    audited: true,
  });
  mocks.updateAccountApiAdminCoupon.mockResolvedValue({
    ok: true,
    correlation_id: "qt-update",
    coupon: coupon({ version: 2 }),
    audited: true,
  });
});

describe("before anything else", () => {
  it.each([
    ["create", () => createAdminCoupon(INITIAL_ADMIN_COUPON_STATE, form(CREATE))],
    [
      "update",
      () =>
        updateAdminCoupon(
          INITIAL_ADMIN_COUPON_STATE,
          form({
            code: "LAUNCH50",
            expected_version: "1",
            description: "x",
            changed: "description",
          }),
        ),
    ],
    [
      "turn off",
      () =>
        setAdminCouponActive(
          INITIAL_ADMIN_COUPON_STATE,
          form({
            code: "LAUNCH50",
            expected_version: "1",
            active: "false",
            confirmation: "LAUNCH50",
          }),
        ),
    ],
  ])("%s checks the request's origin before it reads a session or writes", async (_, run) => {
    mocks.requireSameOriginServerAction.mockRejectedValueOnce(new SameOriginActionError());

    const result = await run();

    expect(result.status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
    expect(mocks.fetchAccountApiMe).not.toHaveBeenCalled();
    expect(mocks.createAccountApiAdminCoupon).not.toHaveBeenCalled();
    expect(mocks.updateAccountApiAdminCoupon).not.toHaveBeenCalled();
  });
});

describe("creating a code", () => {
  it("sends the strict body with a fresh idempotency key and shows the operator's check", async () => {
    const result = await createAdminCoupon(INITIAL_ADMIN_COUPON_STATE, form(CREATE));

    expect(result.status).toBe("success");
    expect(result.code).toBe("LAUNCH50");
    expect(result.operatorCheck).toContain(OFFER_ID);
    expect(result.message).toContain("Razorpay Dashboard");
    expect(mocks.createAccountApiAdminCoupon).toHaveBeenCalledWith(
      "token",
      {
        code: "LAUNCH50",
        description: "Launch offer",
        kind: "percent",
        percent_off: 50,
        plans: ["pro", "desk"],
        intervals: ["monthly"],
        duration: "cycles",
        cycles: 3,
        max_redemptions: 100,
        max_per_account: 1,
        active: true,
        razorpay_offer_id: OFFER_ID,
      },
      { idempotencyKey: expect.stringMatching(/^portal-[0-9a-f-]{36}$/u) },
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/coupons");

    await createAdminCoupon(INITIAL_ADMIN_COUPON_STATE, form(CREATE));
    const keys = mocks.createAccountApiAdminCoupon.mock.calls.map((call) => call[2].idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it("says what is wrong with the form without asking the service", async () => {
    const result = await createAdminCoupon(
      INITIAL_ADMIN_COUPON_STATE,
      form({ ...CREATE, percent_off: "150", plans: [] }),
    );

    expect(result.status).toBe("error");
    expect(result.fieldErrors).toEqual({
      percent_off: COUPON_FIELD_RULES.percent_off,
      plans: COUPON_FIELD_RULES.plans,
    });
    expect(mocks.fetchAccountApiMe).not.toHaveBeenCalled();
    expect(mocks.createAccountApiAdminCoupon).not.toHaveBeenCalled();
  });

  it("is refused to an Admin, who may read codes but not write them", async () => {
    mocks.fetchAccountApiMe.mockResolvedValue(ADMIN);

    const result = await createAdminCoupon(INITIAL_ADMIN_COUPON_STATE, form(CREATE));

    expect(result).toMatchObject({
      status: "error",
      message: "Only an Owner can create or change discount codes.",
    });
    expect(mocks.createAccountApiAdminCoupon).not.toHaveBeenCalled();
  });

  it("is refused to a session whose passkey proof is no longer fresh", async () => {
    mocks.getCurrentAssurance.mockResolvedValue(STALE);

    const result = await createAdminCoupon(INITIAL_ADMIN_COUPON_STATE, form(CREATE));

    expect(result.message).toBe("Confirm with your passkey before changing a discount code.");
    expect(mocks.createAccountApiAdminCoupon).not.toHaveBeenCalled();
  });

  it("is refused to a signed-out session", async () => {
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => null });

    const result = await createAdminCoupon(INITIAL_ADMIN_COUPON_STATE, form(CREATE));

    expect(result.message).toBe("Sign in again to change discount codes.");
    expect(mocks.fetchAccountApiMe).not.toHaveBeenCalled();
  });

  it("says when the code is taken", async () => {
    mocks.createAccountApiAdminCoupon.mockRejectedValue(
      refused("billing_conflict", 409, { reason: "code_taken" }),
    );

    const result = await createAdminCoupon(INITIAL_ADMIN_COUPON_STATE, form(CREATE));

    expect(result.message).toBe("There is already a code called LAUNCH50. Choose another code.");
    expect(result.fieldErrors.code).toBe("That code is taken.");
  });
});

describe("editing a code", () => {
  it("sends the version the operator saw and only the fields that changed", async () => {
    const result = await updateAdminCoupon(
      INITIAL_ADMIN_COUPON_STATE,
      form({
        code: "launch50",
        expected_version: "1",
        description: "Launch offer, extended",
        expires_at: "2027-01-31T18:30:00.000Z",
        max_redemptions: "250",
        changed: ["description", "expires_at"],
      }),
    );

    expect(result.status).toBe("success");
    expect(result.operatorCheck).toBe("");
    expect(mocks.updateAccountApiAdminCoupon).toHaveBeenCalledWith(
      "token",
      "LAUNCH50",
      {
        expected_version: 1,
        description: "Launch offer, extended",
        expires_at: "2027-01-31T18:30:00Z",
      },
      { idempotencyKey: expect.stringMatching(/^portal-/u) },
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/coupons");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/coupons/LAUNCH50");
  });

  it("asks for the Razorpay check again when a term or a plan changed", async () => {
    const result = await updateAdminCoupon(
      INITIAL_ADMIN_COUPON_STATE,
      form({ code: "LAUNCH50", expected_version: "1", plans: ["pro"], changed: "plans" }),
    );

    expect(result.status).toBe("success");
    expect(result.operatorCheck).toContain(OFFER_ID);
  });

  it.each(["../users/x", "LAUNCH50/redemptions", "", "A B"])(
    "never writes to a code named %j",
    async (code) => {
      const result = await updateAdminCoupon(
        INITIAL_ADMIN_COUPON_STATE,
        form({ code, expected_version: "1", description: "x", changed: "description" }),
      );
      expect(result.status).toBe("error");
      expect(mocks.updateAccountApiAdminCoupon).not.toHaveBeenCalled();
    },
  );

  it("is refused to an Admin and to a stale passkey proof", async () => {
    const edit = form({
      code: "LAUNCH50",
      expected_version: "1",
      description: "x",
      changed: "description",
    });
    mocks.fetchAccountApiMe.mockResolvedValueOnce(ADMIN);
    expect((await updateAdminCoupon(INITIAL_ADMIN_COUPON_STATE, edit)).message).toBe(
      "Only an Owner can create or change discount codes.",
    );
    mocks.getCurrentAssurance.mockResolvedValueOnce(STALE);
    expect((await updateAdminCoupon(INITIAL_ADMIN_COUPON_STATE, edit)).message).toBe(
      "Confirm with your passkey before changing a discount code.",
    );
    expect(mocks.updateAccountApiAdminCoupon).not.toHaveBeenCalled();
  });

  it.each([
    [
      refused("malformed_request", 400, {
        fields: { percent_off: "fixed once the code has been used in a checkout; make a new code" },
      }),
      "Nothing was saved. Check percentage off.",
      { percent_off: COUPON_LOCKED_RULE },
    ],
    [
      refused("malformed_request", 400, { fields: { cycles: "between 1 and 120" } }),
      "Nothing was saved. Check billing cycles.",
      { cycles: COUPON_FIELD_RULES.cycles },
    ],
    [refused("malformed_request", 400, {}), "Nothing was saved. Check the form and try again.", {}],
    [
      refused("revision_conflict", 409),
      "Someone changed this code since the page loaded. Reload to see it as it is now, then make your change again.",
      {},
    ],
    [refused("not_found", 404), "There is no code called LAUNCH50. Reload the list of codes.", {}],
    [
      refused("second_factor_required", 403, { fresh: true }),
      "Confirm with your passkey, then make the change again. Nothing was changed.",
      {},
    ],
    [refused("forbidden", 403), "Only an Owner can create or change discount codes.", {}],
    [refused("unauthorized", 401), "Your session has ended. Sign in again, then retry.", {}],
    [
      refused("rate_limited", 429),
      "Too many changes in a short time. Wait a moment, then try again.",
      {},
    ],
    [
      new AccountApiUnavailableError("qt-x"),
      "Discount codes could not be reached just now. Nothing was changed; try again.",
      {},
    ],
  ])("puts the refusal %# in the console's words", async (error, message, fieldErrors) => {
    mocks.updateAccountApiAdminCoupon.mockRejectedValue(error);

    const result = await updateAdminCoupon(
      INITIAL_ADMIN_COUPON_STATE,
      form({ code: "LAUNCH50", expected_version: "1", percent_off: "40", changed: "percent_off" }),
    );

    expect(result).toMatchObject({ status: "error", message, fieldErrors, code: "LAUNCH50" });
    expect(JSON.stringify(result)).not.toContain("SERVICE TEXT");
    expect(JSON.stringify(result)).not.toContain("fixed once");
  });
});

describe("turning a code off and on", () => {
  it("turns a code off only once the code is typed, through the update route with the version", async () => {
    mocks.updateAccountApiAdminCoupon.mockResolvedValue({
      ok: true,
      correlation_id: "qt-off",
      coupon: coupon({ active: false, status: "inactive", version: 6 }),
    });
    const unconfirmed = await setAdminCouponActive(
      INITIAL_ADMIN_COUPON_STATE,
      form({ code: "LAUNCH50", expected_version: "5", active: "false", confirmation: "LAUNCH" }),
    );
    expect(unconfirmed).toMatchObject({ status: "error", message: "Type LAUNCH50 to confirm." });
    expect(mocks.updateAccountApiAdminCoupon).not.toHaveBeenCalled();

    const result = await setAdminCouponActive(
      INITIAL_ADMIN_COUPON_STATE,
      form({
        code: "LAUNCH50",
        expected_version: "5",
        active: "false",
        confirmation: " launch50 ",
      }),
    );

    expect(result).toMatchObject({
      status: "success",
      message: "LAUNCH50 is turned off. Customers can no longer use it at checkout.",
    });
    expect(mocks.updateAccountApiAdminCoupon).toHaveBeenCalledWith(
      "token",
      "LAUNCH50",
      { expected_version: 5, active: false },
      { idempotencyKey: expect.stringMatching(/^portal-/u) },
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/coupons/LAUNCH50");
  });

  it("turns a code on again without a typed confirmation", async () => {
    const result = await setAdminCouponActive(
      INITIAL_ADMIN_COUPON_STATE,
      form({ code: "LAUNCH50", expected_version: "6", active: "true" }),
    );

    expect(result.status).toBe("success");
    expect(mocks.updateAccountApiAdminCoupon).toHaveBeenCalledWith(
      "token",
      "LAUNCH50",
      { expected_version: 6, active: true },
      expect.anything(),
    );
  });

  it("refuses a form without a version or a direction, and refuses an Admin", async () => {
    for (const fields of [
      { code: "LAUNCH50", active: "true" },
      { code: "LAUNCH50", expected_version: "6", active: "maybe" },
    ]) {
      expect((await setAdminCouponActive(INITIAL_ADMIN_COUPON_STATE, form(fields))).status).toBe(
        "error",
      );
    }
    mocks.fetchAccountApiMe.mockResolvedValue(ADMIN);
    const admin = await setAdminCouponActive(
      INITIAL_ADMIN_COUPON_STATE,
      form({ code: "LAUNCH50", expected_version: "6", active: "true" }),
    );
    expect(admin.message).toBe("Only an Owner can create or change discount codes.");
    expect(mocks.updateAccountApiAdminCoupon).not.toHaveBeenCalled();
  });

  it("says when someone else changed the code first", async () => {
    mocks.updateAccountApiAdminCoupon.mockRejectedValue(refused("revision_conflict", 409));
    const result = await setAdminCouponActive(
      INITIAL_ADMIN_COUPON_STATE,
      form({ code: "LAUNCH50", expected_version: "6", active: "true" }),
    );
    expect(result.message).toMatch(/^Someone changed this code since the page loaded/u);
  });
});
