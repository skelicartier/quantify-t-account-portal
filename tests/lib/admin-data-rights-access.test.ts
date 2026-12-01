/**
 * The guard in front of /admin/data-rights and the client behind it: Owner and Admin read the
 * policy, only the Owner is offered changes, a read that fails is said to have failed, and the
 * service's answers (written by its own routes into the fixture) are read as they come.
 */
import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

import { dataRightsDocument, rawDataRightsDocument } from "../fixtures/data-rights";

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

const OWNER = identity("owner", ["account:read-any", "data-rights:read", "data-rights:write"]);
const ADMIN = identity("admin", ["account:read-any", "data-rights:read"]);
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

type Options = { me?: AccountApiMe; fails?: unknown; canEdit?: boolean };

async function loadHarness(options: Options = {}) {
  vi.resetModules();
  const fetchAccountApiMe = vi.fn(async () => options.me ?? OWNER);
  const fetchAccountApiAdminDataRights = vi.fn(async () => {
    if (options.fails) throw options.fails;
    return { ...dataRightsDocument(), can_edit: options.canEdit ?? true };
  });
  vi.doMock("@/lib/supabase/server", () => ({
    createServerAzureClient: vi.fn(async () => ({ getAccessToken: () => "bearer-token" })),
  }));
  vi.doMock("@/lib/dal/assurance-guard", () => ({
    getCurrentAssurance: vi.fn(async () => assurance),
  }));
  vi.doMock("@/lib/account/session-lifecycle", () => ({
    heartbeatAccountApiSession: vi.fn(async () => undefined),
  }));
  vi.doMock("next/navigation", () => ({
    redirect: vi.fn((destination: string) => {
      throw new Error(`NEXT_REDIRECT:${destination}`);
    }),
  }));
  vi.doMock("@/lib/admin/account-api", async () => ({
    ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
    fetchAccountApiMe,
    fetchAccountApiAdminDataRights,
  }));
  const access = await import("@/lib/admin/access");
  const api = await import("@/lib/admin/account-api");
  return { access, api, fetchAccountApiAdminDataRights };
}

describe("the data policy page's guard", () => {
  it("shows the Owner the policy and offers changes when the service agrees", async () => {
    const harness = await loadHarness();
    const result = await harness.access.getAdminDataRightsAccess();
    expect(result).toMatchObject({ status: "authorized", canEdit: true });
    expect(harness.fetchAccountApiAdminDataRights).toHaveBeenCalledWith("bearer-token");
  });

  it("offers no change when the service does not take one from this caller", async () => {
    const harness = await loadHarness({ canEdit: false });
    expect(await harness.access.getAdminDataRightsAccess()).toMatchObject({ canEdit: false });
  });

  it("lets an Admin read and never change", async () => {
    const harness = await loadHarness({ me: ADMIN });
    expect(await harness.access.getAdminDataRightsAccess()).toMatchObject({
      status: "authorized",
      canEdit: false,
    });
  });

  it("keeps staff without data-rights:read out without asking the service", async () => {
    const harness = await loadHarness({ me: SUPPORT });
    expect(await harness.access.getAdminDataRightsAccess()).toMatchObject({
      status: "capability-required",
      capability: "data-rights:read",
    });
    expect(harness.fetchAccountApiAdminDataRights).not.toHaveBeenCalled();
  });

  it("keeps a customer out of administration", async () => {
    const harness = await loadHarness({ me: USER });
    expect(await harness.access.getAdminDataRightsAccess()).toMatchObject({ status: "forbidden" });
  });

  it("says the policy is unavailable when it cannot be read", async () => {
    const harness = await loadHarness({ fails: new Error("timeout") });
    expect(await harness.access.getAdminDataRightsAccess()).toMatchObject({
      status: "unavailable",
    });
  });
});

describe("the client", () => {
  it("reads the service's document as it comes, and tolerates a field it does not know", async () => {
    const { accountApiAdminDataRightsSchema } = await import("@/lib/admin/account-api");
    const raw = rawDataRightsDocument() as Record<string, unknown>;
    const parsed = accountApiAdminDataRightsSchema.parse({ ...raw, added_later: { any: 1 } });
    expect(parsed.sources.map((source) => source.id)).toContain("yfinance");
    expect(parsed.uses).toEqual(["display", "export", "ai"]);
    expect("added_later" in parsed).toBe(false);
  });

  it("refuses to send a change for a source id the desktop could not have", async () => {
    const { updateAccountApiAdminDataRight, AccountApiUnavailableError } =
      await import("@/lib/admin/account-api");
    await expect(
      updateAccountApiAdminDataRight(
        "token",
        "../admin/plans/pro",
        { use: "export", override: "allow", scope: "owner_only", expected_revision: 0 },
        { idempotencyKey: "portal-x" },
      ),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
  });
});
