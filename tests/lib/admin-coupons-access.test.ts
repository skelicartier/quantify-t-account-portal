/**
 * The guards in front of /admin/coupons and /admin/coupons/[code]: who may read codes, who
 * may change them, and what the page is told when the list cannot be read or a code does not
 * exist.
 */
import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { couponsPayload, redemptionsPayload } from "../fixtures/coupons";

const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

function identity(role: AccountApiMe["role"]["effective"], capabilities: string[]): AccountApiMe {
  return {
    ok: true,
    correlation_id: "qt-me",
    user: { user_id: USER_ID, email: `${role}@example.test`, is_active: true },
    role: { effective: role, database: role, legacy: null, mismatch: "match", break_glass: false },
    capabilities: ["account:read-self", ...capabilities],
    environment: "production",
  };
}

const OWNER = identity("owner", ["account:read-any", "coupons:read", "coupons:write"]);
const ADMIN = identity("admin", ["account:read-any", "coupons:read"]);
const SUPPORT = identity("support", ["account:read-any", "support:read"]);
const USER = identity("user", []);

const assurance: AssuranceState = {
  verifiedTotpFactors: [],
  unverifiedTotpFactorIds: [],
  currentLevel: "aal2",
  requiredLevel: "aal2",
  mfaEnrolled: true,
  challengeRequired: false,
  levelReadable: true,
  factorsReadable: true,
};

type Options = {
  me?: AccountApiMe;
  assurance?: AssuranceState;
  listFails?: unknown;
  detailFails?: unknown;
};

async function loadHarness(options: Options = {}) {
  vi.resetModules();
  const fetchAccountApiMe = vi.fn(async () => options.me ?? OWNER);
  const fetchAccountApiAdminCoupons = vi.fn(async () => {
    if (options.listFails) throw options.listFails;
    return couponsPayload();
  });
  const fetchAccountApiAdminCouponRedemptions = vi.fn(async () => {
    if (options.detailFails) throw options.detailFails;
    return redemptionsPayload();
  });
  const redirect = vi.fn((destination: string) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  });
  vi.doMock("@/lib/supabase/server", () => ({
    createServerAzureClient: vi.fn(async () => ({ getAccessToken: () => "bearer-token" })),
  }));
  vi.doMock("@/lib/dal/assurance-guard", () => ({
    getCurrentAssurance: vi.fn(async () => options.assurance ?? assurance),
  }));
  vi.doMock("@/lib/account/session-lifecycle", () => ({
    heartbeatAccountApiSession: vi.fn(async () => undefined),
  }));
  vi.doMock("next/navigation", () => ({ redirect }));
  vi.doMock("@/lib/admin/account-api", async () => ({
    ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
    fetchAccountApiMe,
    fetchAccountApiAdminCoupons,
    fetchAccountApiAdminCouponRedemptions,
  }));
  const access = await import("@/lib/admin/access");
  const api = await import("@/lib/admin/account-api");
  return { access, api, fetchAccountApiAdminCoupons, fetchAccountApiAdminCouponRedemptions };
}

describe("the list of codes", () => {
  it("shows an Owner every code and lets them change one", async () => {
    const harness = await loadHarness();
    const result = await harness.access.getAdminCouponsAccess();
    expect(result).toMatchObject({ status: "authorized", canWrite: true });
    if (result.status !== "authorized") return;
    expect(result.coupons.coupons[0]?.code).toBe("LAUNCH50");
    expect(harness.fetchAccountApiAdminCoupons).toHaveBeenCalledWith("bearer-token");
  });

  it("shows an Admin the codes without the means to change them", async () => {
    const harness = await loadHarness({ me: ADMIN });
    expect(await harness.access.getAdminCouponsAccess()).toMatchObject({
      status: "authorized",
      canWrite: false,
    });
  });

  it("answers a staff member without coupons:read as the other pages do, and reads nothing", async () => {
    const harness = await loadHarness({ me: SUPPORT });
    expect(await harness.access.getAdminCouponsAccess()).toMatchObject({
      status: "capability-required",
      capability: "coupons:read",
    });
    expect(harness.fetchAccountApiAdminCoupons).not.toHaveBeenCalled();
  });

  it("is forbidden to a customer and closed to a session that owes its second factor", async () => {
    const customer = await loadHarness({ me: USER });
    expect((await customer.access.getAdminCouponsAccess()).status).toBe("forbidden");
    const unproved = await loadHarness({ assurance: { ...assurance, currentLevel: "aal1" } });
    expect((await unproved.access.getAdminCouponsAccess()).status).toBe("mfa-required");
    expect(unproved.fetchAccountApiAdminCoupons).not.toHaveBeenCalled();
  });

  it("says the list could not be read rather than show it empty, and lets a lapsed session sign in", async () => {
    const down = await loadHarness({ listFails: new Error("service down") });
    expect((await down.access.getAdminCouponsAccess()).status).toBe("unavailable");

    const lapsed = await loadHarness();
    lapsed.fetchAccountApiAdminCoupons.mockRejectedValueOnce(
      new lapsed.api.AccountApiRequestError({
        status: 401,
        code: "unauthorized",
        message: "x",
        correlationId: null,
      }),
    );
    await expect(lapsed.access.getAdminCouponsAccess()).rejects.toMatchObject({ status: 401 });
  });
});

describe("one code", () => {
  it("reads a code typed in lower case as the service stores it", async () => {
    const harness = await loadHarness({ me: ADMIN });
    const result = await harness.access.getAdminCouponDetailAccess("launch50");
    expect(result).toMatchObject({ status: "authorized", canWrite: false });
    expect(harness.fetchAccountApiAdminCouponRedemptions).toHaveBeenCalledWith(
      "bearer-token",
      "LAUNCH50",
    );
  });

  it("says there is no such code for an address that is not a code, without asking the service", async () => {
    const harness = await loadHarness();
    expect(await harness.access.getAdminCouponDetailAccess("../users")).toMatchObject({
      status: "not-found",
    });
    expect(harness.fetchAccountApiAdminCouponRedemptions).not.toHaveBeenCalled();
  });

  it("says there is no such code when the service has none, and that it could not read one otherwise", async () => {
    const missing = await loadHarness();
    missing.fetchAccountApiAdminCouponRedemptions.mockRejectedValueOnce(
      new missing.api.AccountApiRequestError({
        status: 404,
        code: "not_found",
        message: "x",
        correlationId: null,
      }),
    );
    expect(await missing.access.getAdminCouponDetailAccess("NOPE1")).toMatchObject({
      status: "not-found",
      code: "NOPE1",
    });

    const down = await loadHarness({ detailFails: new Error("down") });
    expect((await down.access.getAdminCouponDetailAccess("LAUNCH50")).status).toBe("unavailable");
  });

  it("is held to coupons:read like the list", async () => {
    const harness = await loadHarness({ me: SUPPORT });
    expect((await harness.access.getAdminCouponDetailAccess("LAUNCH50")).status).toBe(
      "capability-required",
    );
    expect(harness.fetchAccountApiAdminCouponRedemptions).not.toHaveBeenCalled();
  });
});
