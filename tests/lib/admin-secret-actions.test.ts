import type { AccountApiAdminSecretWrite, AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { INITIAL_ADMIN_SECRET_STATE } from "@/lib/admin/secret-input";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  getCurrentAssurance: vi.fn(),
  revalidatePath: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  revokeAccountApiAdminSecret: vi.fn(),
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
    revokeAccountApiAdminSecret: mocks.revokeAccountApiAdminSecret,
  };
});

import { revokeAdminSecret } from "@/app/admin/secrets/actions";

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: { user_id: OWNER_ID, email: "owner@example.test", is_active: true },
  role: {
    effective: "owner",
    database: "owner",
    legacy: "admin",
    mismatch: "match",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any", "secrets:write"],
  environment: "staging",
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

type Slot = NonNullable<AccountApiAdminSecretWrite["slot"]>;

function entry(fingerprint: string, position: number): Slot["entries"][number] {
  return {
    fingerprint,
    prefix: "sk-",
    length: 64,
    position,
    set_by: OWNER_ID,
    set_at: "2026-11-01T00:00:00Z",
    verification: {
      state: "unverified",
      checked_at: null,
    } as Slot["entries"][number]["verification"],
  };
}

function receipt(kind: Slot["kind"], fingerprints: string[]): AccountApiAdminSecretWrite {
  return {
    ok: true,
    correlation_id: "qt-revoke",
    slot: {
      slot: "ANTHROPIC_API_KEY",
      namespace: "api",
      label: "Anthropic keys",
      kind,
      group: null,
      hint: "",
      blast_radius: "",
      is_secret: true,
      configured: fingerprints.length > 0,
      distribution: "server-only",
      distribution_certain: true,
      entries: fingerprints.map(entry),
    },
    action: "revoke",
    metadata_lagging: false,
    event: null,
    replayed: false,
  };
}

function form(fields: { slot?: string; expectedFingerprint?: string } = {}): FormData {
  const data = new FormData();
  data.set("slot", fields.slot ?? "ANTHROPIC_API_KEY");
  if (fields.expectedFingerprint) data.set("expectedFingerprint", fields.expectedFingerprint);
  data.set("confirm", "on");
  return data;
}

describe("revokeAdminSecret", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
    mocks.fetchAccountApiMe.mockResolvedValue(me);
    mocks.getCurrentAssurance.mockResolvedValue(assurance);
    mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  });

  it("says the credential is cleared only when the service reports nothing left", async () => {
    mocks.revokeAccountApiAdminSecret.mockResolvedValue(receipt("multi", []));

    const result = await revokeAdminSecret(INITIAL_ADMIN_SECRET_STATE, form());

    expect(mocks.revokeAccountApiAdminSecret).toHaveBeenCalledWith(
      "token",
      "ANTHROPIC_API_KEY",
      {},
      expect.objectContaining({ idempotencyKey: expect.stringMatching(/^portal-/u) }),
    );
    expect(result.status).toBe("success");
    expect(result.message).toMatch(/^Credential cleared\./u);
  });

  it("counts the keys still stored when only part of a pool went", async () => {
    mocks.revokeAccountApiAdminSecret.mockResolvedValue(receipt("multi", ["bbbb2222", "cccc3333"]));

    const result = await revokeAdminSecret(
      INITIAL_ADMIN_SECRET_STATE,
      form({ expectedFingerprint: "aaaa1111" }),
    );

    expect(result.status).toBe("success");
    expect(result.message).not.toMatch(/Credential cleared/u);
    expect(result.message).toMatch(/2 keys still stored/u);
  });

  it("refuses to call a single credential cleared when the stored value outlived the request", async () => {
    // The page showed key aaaa1111; somebody replaced it with dddd4444 since. The service
    // removes only a matching value, finds none, and answers with the slot unchanged.
    mocks.revokeAccountApiAdminSecret.mockResolvedValue(receipt("single", ["dddd4444"]));

    const result = await revokeAdminSecret(
      INITIAL_ADMIN_SECRET_STATE,
      form({ slot: "POLYGON_API_KEY", expectedFingerprint: "aaaa1111" }),
    );

    expect(result.status).toBe("error");
    expect(result.message).toMatch(/changed since the page loaded/u);
    expect(result.message).toMatch(/nothing was cleared/u);
  });
});
