import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { INITIAL_ADMIN_PLAN_EDIT_STATE } from "@/lib/admin/plans";
import { adminCatalogue } from "../fixtures/catalogue";

/**
 * The Owner's catalogue edits on /admin/plans: a plan's tabs (the module matrix), an add-on (a
 * market data pack among them) and a plan's listing. Each is the Owner's alone, behind the same
 * origin check and a fresh passkey proof as a plan's values; the module matrix and a plan's
 * values are saved separately and neither save may undo the other.
 */

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminPlans: vi.fn(),
  updateAccountApiAdminPlan: vi.fn(),
  updateAccountApiAddon: vi.fn(),
  updateAccountApiListing: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  revalidatePath: vi.fn(),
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
    fetchAccountApiAdminPlans: mocks.fetchAccountApiAdminPlans,
    updateAccountApiAdminPlan: mocks.updateAccountApiAdminPlan,
    updateAccountApiAddon: mocks.updateAccountApiAddon,
    updateAccountApiListing: mocks.updateAccountApiListing,
  };
});

import {
  updateAddon,
  updateAdminPlan,
  updateListing,
  updatePlanModules,
} from "@/app/admin/plans/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";
import { SameOriginActionError } from "@/lib/security/action-origin";

const owner: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: { user_id: OWNER_ID, email: "owner@example.test", is_active: true },
  role: {
    effective: "owner",
    database: "owner",
    legacy: null,
    mismatch: "missing-in-legacy",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any", "subscription:write", "plans:write"],
  environment: "production",
};

const admin: AccountApiMe = {
  ...owner,
  role: { ...owner.role, effective: "admin", database: "admin" },
  capabilities: ["account:read-self", "account:read-any", "subscription:write"],
};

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

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

const UPDATED = {
  ok: true,
  correlation_id: "qt-put",
  plan: "pro",
  revision: 3,
  changed: ["tab.theses"],
  affected_accounts: 12,
  unchanged: false,
  overrides: {},
  effective: {},
  event: { id: "evt-1", event_type: "plan.settings_changed" },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
  mocks.fetchAccountApiMe.mockResolvedValue(owner);
  mocks.getCurrentAssurance.mockResolvedValue(assurance);
  mocks.fetchAccountApiAdminPlans.mockResolvedValue(adminCatalogue());
  mocks.updateAccountApiAdminPlan.mockResolvedValue(UPDATED);
  mocks.updateAccountApiAddon.mockResolvedValue({
    ok: true,
    correlation_id: "qt-addon",
    product: "addon:lse_pack",
    revision: 1,
    previous_revision: 0,
    affected_accounts: 0,
  });
  mocks.updateAccountApiListing.mockResolvedValue({
    ok: true,
    correlation_id: "qt-listing",
    product: "plan:pro",
    revision: 1,
    previous_revision: 0,
    affected_accounts: 0,
  });
});

describe("a plan's tabs", () => {
  it("saves the matrix with the plan's other changed values kept", async () => {
    const result = await updatePlanModules(
      INITIAL_ADMIN_PLAN_EDIT_STATE,
      form({
        plan: "pro",
        expectedRevision: "2",
        confirm: "on",
        "tab:account": "on",
        "tab:dashboard": "on",
        "tab:theses": "on",
      }),
    );
    expect(result.status).toBe("success");
    expect(result.message).toContain("Terminal's tabs saved. 12 accounts are served them");
    expect(mocks.updateAccountApiAdminPlan).toHaveBeenCalledWith(
      "token",
      "pro",
      {
        expected_revision: 2,
        overrides: { ai_chat: 500, "tab.theses": true },
        reason: "module matrix",
      },
      { idempotencyKey: expect.stringMatching(/^portal-/u) },
    );
  });

  it("keeps the plan's tab changes when its values are saved from the other form", async () => {
    mocks.fetchAccountApiAdminPlans.mockResolvedValue(
      adminCatalogue({
        plans: adminCatalogue().plans.map((plan) =>
          plan.plan === "pro"
            ? {
                ...plan,
                overrides: { "tab.theses": true },
                effective: { ...plan.effective, "tab.theses": true },
              }
            : plan,
        ),
      }),
    );
    const result = await updateAdminPlan(
      INITIAL_ADMIN_PLAN_EDIT_STATE,
      form({
        plan: "pro",
        expectedRevision: "2",
        confirm: "on",
        "mode:ai_chat": "set",
        "value:ai_chat": "400",
      }),
    );
    expect(result.status).toBe("success");
    expect(mocks.updateAccountApiAdminPlan).toHaveBeenCalledWith(
      "token",
      "pro",
      { expected_revision: 2, overrides: { "tab.theses": true, ai_chat: 400 } },
      expect.anything(),
    );
  });

  it("is the Owner's alone, from this console, after a passkey", async () => {
    mocks.fetchAccountApiMe.mockResolvedValue(admin);
    const fields = { plan: "pro", expectedRevision: "2", confirm: "on", "tab:account": "on" };
    expect((await updatePlanModules(INITIAL_ADMIN_PLAN_EDIT_STATE, form(fields))).message).toBe(
      "Only the Owner can change the module matrix.",
    );
    mocks.fetchAccountApiMe.mockResolvedValue(owner);
    mocks.getCurrentAssurance.mockResolvedValue({
      ...assurance,
      passkey: { enrolled: true, required: true, fresh: false, verified: true },
    });
    expect((await updatePlanModules(INITIAL_ADMIN_PLAN_EDIT_STATE, form(fields))).message).toBe(
      "Confirm with your passkey before changing the module matrix.",
    );
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());
    const foreign = await updatePlanModules(INITIAL_ADMIN_PLAN_EDIT_STATE, form(fields));
    expect(foreign.status).toBe("error");
    expect(mocks.updateAccountApiAdminPlan).not.toHaveBeenCalled();
  });
});

describe("an add-on", () => {
  it("makes a market data pack, off sale until it is bought upstream", async () => {
    const result = await updateAddon(
      INITIAL_ADMIN_PLAN_EDIT_STATE,
      form({
        new: "on",
        key: "lse_pack",
        kind: "data_pack",
        expectedRevision: "0",
        name: "Europe real-time",
        packId: "eu_realtime",
        "plan:pro": "on",
        "price:INR:monthly": "1500",
        sort: "80",
      }),
    );
    expect(result).toMatchObject({ status: "success", message: "Europe real-time saved." });
    expect(mocks.updateAccountApiAddon).toHaveBeenCalledWith(
      "token",
      "lse_pack",
      {
        expected_revision: 0,
        definition: expect.objectContaining({
          kind: "data_pack",
          pack_id: "eu_realtime",
          bought_upstream: false,
          offered: false,
          grants: { "data.pack.eu_realtime": true },
        }),
      },
      { idempotencyKey: expect.stringMatching(/^portal-/u) },
    );
  });

  it("says plainly when somebody changed it first, or the service refused a value", async () => {
    const fields = {
      key: "trading_pack",
      kind: "module",
      expectedRevision: "1",
      name: "Trading pack",
      "plan:desk": "on",
      "tab:trade_desk": "on",
      sort: "50",
    };
    mocks.updateAccountApiAddon.mockRejectedValueOnce(
      new AccountApiRequestError({
        status: 409,
        code: "revision_conflict",
        message: "conflict",
        correlationId: null,
      }),
    );
    expect((await updateAddon(INITIAL_ADMIN_PLAN_EDIT_STATE, form(fields))).status).toBe(
      "conflict",
    );
    mocks.updateAccountApiAddon.mockRejectedValueOnce(
      new AccountApiRequestError({
        status: 400,
        code: "malformed_request",
        message: "refused",
        correlationId: null,
        details: { fields: { plans: "expected one or more" } },
      }),
    );
    expect(await updateAddon(INITIAL_ADMIN_PLAN_EDIT_STATE, form(fields))).toMatchObject({
      status: "error",
      field: "plans",
      message: "Expected one or more.",
    });
  });
});

describe("a listing", () => {
  it("saves what a plan is sold as, read strictly", async () => {
    const result = await updateListing(
      INITIAL_ADMIN_PLAN_EDIT_STATE,
      form({
        plan: "pro",
        expectedRevision: "0",
        name: "Terminal",
        features: "Dashboard and watchlists\nDeep Research ({deep_research} runs / month)",
        "price:INR:monthly": "14000",
        "price:USD:monthly": "169",
      }),
    );
    expect(result.status).toBe("success");
    expect(mocks.updateAccountApiListing).toHaveBeenCalledWith(
      "token",
      "pro",
      {
        expected_revision: 0,
        definition: expect.objectContaining({
          name: "Terminal",
          prices: {
            INR: { monthly: 1_400_000, yearly: null },
            USD: { monthly: 16_900, yearly: null },
          },
        }),
      },
      expect.anything(),
    );
  });
});
