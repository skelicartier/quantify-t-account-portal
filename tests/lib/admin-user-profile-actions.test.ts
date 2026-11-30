import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import {
  INITIAL_ADMIN_USER_EMAIL_STATE,
  INITIAL_ADMIN_USER_PROFILE_STATE,
  mayChangeIdentity,
  mayEditProfile,
} from "@/lib/admin/user-profile";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const TARGET_ID = "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  revalidatePath: vi.fn(),
  updateAccountApiAdminUserProfile: vi.fn(),
  requestAccountApiAdminUserEmailChange: vi.fn(),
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
    updateAccountApiAdminUserProfile: mocks.updateAccountApiAdminUserProfile,
    requestAccountApiAdminUserEmailChange: mocks.requestAccountApiAdminUserEmailChange,
  };
});

import {
  requestAdminUserEmailChange,
  updateAdminUserProfile,
} from "@/app/admin/users/[userId]/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";
import { SameOriginActionError } from "@/lib/security/action-origin";

const me: AccountApiMe = {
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
  capabilities: ["account:read-self", "account:read-any", "users:set-active"],
  environment: "production",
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

function data(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
  mocks.fetchAccountApiMe.mockResolvedValue(me);
  mocks.getCurrentAssurance.mockResolvedValue(assurance);
  mocks.updateAccountApiAdminUserProfile.mockResolvedValue({
    ok: true,
    correlation_id: "qt",
    user_id: TARGET_ID,
    profile: {
      first_name: "Meera",
      last_name: "",
      display_name: "",
      phone: "",
      country: "",
      company: "Northgate",
      email: "m@example.test",
      email_confirmed: true,
      profile_version: 8,
    },
    changed: ["company", "first_name"],
    unchanged: false,
    event: { id: "e", event_type: "account.profile_changed" },
  });
  mocks.requestAccountApiAdminUserEmailChange.mockResolvedValue({
    ok: true,
    correlation_id: "qt",
    user_id: TARGET_ID,
    email: "m@example.test",
    pending_email: "meera@northgate.example",
    link_sent: true,
    expires_in_hours: 24,
  });
});

describe("who may edit what", () => {
  it("lets the Owner edit anybody, and anybody else only an account below their own rank", () => {
    expect(mayEditProfile("owner", "admin")).toBe(true);
    expect(mayEditProfile("admin", "user")).toBe(true);
    expect(mayEditProfile("admin", "support")).toBe(true);
    expect(mayEditProfile("admin", "admin")).toBe(false);
    expect(mayEditProfile("admin", "owner")).toBe(false);
  });

  it("leaves another staff member's address, status and role to the Owner", () => {
    expect(mayChangeIdentity("owner", "support")).toBe(true);
    expect(mayChangeIdentity("admin", "user")).toBe(true);
    expect(mayChangeIdentity("admin", "support")).toBe(false);
  });
});

describe("updateAdminUserProfile", () => {
  it("checks the origin before anything else", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());
    const result = await updateAdminUserProfile(
      INITIAL_ADMIN_USER_PROFILE_STATE,
      data({ userId: TARGET_ID, expectedProfileVersion: "7", first_name: "Meera" }),
    );
    expect(result.status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
  });

  it("sends the fields against the version the form was drawn from", async () => {
    const result = await updateAdminUserProfile(
      INITIAL_ADMIN_USER_PROFILE_STATE,
      data({
        userId: TARGET_ID,
        expectedProfileVersion: "7",
        first_name: "  Meera ",
        company: "Northgate",
        reason: "phoned",
      }),
    );
    expect(result).toEqual({ status: "success", message: "Profile saved: company, first name." });
    expect(mocks.updateAccountApiAdminUserProfile).toHaveBeenCalledWith(
      "token",
      TARGET_ID,
      { expected_profile_version: 7, first_name: "Meera", company: "Northgate", reason: "phoned" },
      expect.objectContaining({ idempotencyKey: expect.stringMatching(/^portal-/u) }),
    );
  });

  it.each([
    [{ userId: "x", expectedProfileVersion: "7", first_name: "A" }],
    [{ userId: TARGET_ID, expectedProfileVersion: "", first_name: "A" }],
    [{ userId: TARGET_ID, expectedProfileVersion: "7", phone: "1".repeat(33) }],
    [{ userId: OWNER_ID, expectedProfileVersion: "7", first_name: "A" }],
  ])("writes nothing for %j", async (fields) => {
    const result = await updateAdminUserProfile(INITIAL_ADMIN_USER_PROFILE_STATE, data(fields));
    expect(result.status).toBe("error");
    expect(mocks.updateAccountApiAdminUserProfile).not.toHaveBeenCalled();
  });

  it("says the account changed meanwhile when the version is stale", async () => {
    mocks.updateAccountApiAdminUserProfile.mockRejectedValue(
      new AccountApiRequestError({
        status: 409,
        code: "revision_conflict",
        message: "stale",
        correlationId: null,
      }),
    );
    const result = await updateAdminUserProfile(
      INITIAL_ADMIN_USER_PROFILE_STATE,
      data({ userId: TARGET_ID, expectedProfileVersion: "7", first_name: "Meera" }),
    );
    expect(result.status).toBe("conflict");
  });
});

describe("requestAdminUserEmailChange", () => {
  it("sends the link and says nothing changes until it is used", async () => {
    const result = await requestAdminUserEmailChange(
      INITIAL_ADMIN_USER_EMAIL_STATE,
      data({ userId: TARGET_ID, email: " Meera@Northgate.example ", confirm: "on" }),
    );
    expect(result.status).toBe("success");
    expect(result.message).toContain("A link was sent to meera@northgate.example");
    expect(result.message).toContain("until then it signs in with m@example.test");
    expect(mocks.requestAccountApiAdminUserEmailChange.mock.calls[0]![2]).toEqual({
      email: "meera@northgate.example",
    });
  });

  it("says nothing changed when the link could not be sent", async () => {
    mocks.requestAccountApiAdminUserEmailChange.mockResolvedValue({
      ok: true,
      correlation_id: "qt",
      user_id: TARGET_ID,
      email: "m@example.test",
      pending_email: "meera@northgate.example",
      link_sent: false,
      expires_in_hours: 24,
    });
    const result = await requestAdminUserEmailChange(
      INITIAL_ADMIN_USER_EMAIL_STATE,
      data({ userId: TARGET_ID, email: "meera@northgate.example", confirm: "on" }),
    );
    expect(result.status).toBe("error");
    expect(result.message).toContain("nothing has changed");
  });

  it.each([
    [{ userId: TARGET_ID, email: "not-an-address", confirm: "on" }],
    [{ userId: TARGET_ID, email: "meera@northgate.example" }],
    [{ userId: "x", email: "meera@northgate.example", confirm: "on" }],
  ])("sends nothing for %j", async (fields) => {
    const result = await requestAdminUserEmailChange(INITIAL_ADMIN_USER_EMAIL_STATE, data(fields));
    expect(result.status).toBe("error");
    expect(mocks.requestAccountApiAdminUserEmailChange).not.toHaveBeenCalled();
  });

  it("names the Owner's rule when the service refuses a staff member's address", async () => {
    mocks.requestAccountApiAdminUserEmailChange.mockRejectedValue(
      new AccountApiRequestError({
        status: 403,
        code: "forbidden",
        message: "no",
        correlationId: null,
      }),
    );
    const result = await requestAdminUserEmailChange(
      INITIAL_ADMIN_USER_EMAIL_STATE,
      data({ userId: TARGET_ID, email: "meera@northgate.example", confirm: "on" }),
    );
    expect(result.message).toContain("Only the Owner");
  });
});
