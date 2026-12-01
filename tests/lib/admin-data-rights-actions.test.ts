/**
 * Changing the Owner's data policy from /admin/data-rights: the form is read strictly, only the
 * Owner with a fresh passkey proof may send it, a change beyond a source's own terms is sent only
 * with the Owner's confirmation of its warning, and what the service says back is put in the
 * console's own words.
 */
import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, parseDataRightForm } from "@/lib/admin/data-rights";

import { dataRightUpdate, dataRightsDocument } from "../fixtures/data-rights";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminDataRights: vi.fn(),
  updateAccountApiAdminDataRight: vi.fn(),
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
    fetchAccountApiAdminDataRights: mocks.fetchAccountApiAdminDataRights,
    updateAccountApiAdminDataRight: mocks.updateAccountApiAdminDataRight,
  };
});

import { updateDataRight } from "@/app/admin/data-rights/actions";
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
  capabilities: ["account:read-self", "account:read-any", "data-rights:read", "data-rights:write"],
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

/** The change the founder asked for: Yahoo's prices exported, for his own account. */
function form(fields: Record<string, string> = {}): FormData {
  const data = new FormData();
  data.set("source", "yfinance");
  data.set("use", "export");
  data.set("choice", "allow");
  data.set("scope", "owner_only");
  data.set("expectedRevision", "0");
  data.set("acknowledged", "on");
  data.set("confirm", "on");
  for (const [key, value] of Object.entries(fields)) {
    if (value === "") data.delete(key);
    else data.set(key, value);
  }
  return data;
}

function refused(status: number, code: string, details: Record<string, unknown>) {
  return new AccountApiRequestError({
    status,
    code,
    message: "the service's own words, which must not reach the page",
    correlationId: null,
    details,
  });
}

describe("reading a data policy form", () => {
  it("reads a source, a use, what to set and for whom, and the revision it was drawn from", () => {
    expect(parseDataRightForm(form({ reason: "  internal   PDF " }))).toEqual({
      ok: true,
      source: "yfinance",
      use: "export",
      override: "allow",
      scope: "owner_only",
      expectedRevision: 0,
      reason: "internal PDF",
      acknowledged: true,
    });
  });

  it("reads the source's own terms again as no override and no scope, whatever the form says", () => {
    expect(parseDataRightForm(form({ choice: "terms", scope: "everyone" }))).toMatchObject({
      ok: true,
      override: null,
      scope: null,
    });
  });

  it.each([
    [{ source: "Yahoo Finance" }, "source"],
    [{ source: "" }, "source"],
    [{ use: "training" }, "use"],
    [{ choice: "permit" }, "choice"],
    [{ scope: "team" }, "scope"],
    [{ scope: "" }, "scope"],
    [{ expectedRevision: "one" }, "expectedRevision"],
    [{ reason: "x".repeat(201) }, "reason"],
  ])("refuses %j and names %s", (fields, field) => {
    const parsed = parseDataRightForm(form(fields));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.field).toBe(field);
  });
});

describe("updateDataRight", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
    mocks.fetchAccountApiMe.mockResolvedValue(owner);
    mocks.getCurrentAssurance.mockResolvedValue(assurance);
    mocks.fetchAccountApiAdminDataRights.mockResolvedValue(dataRightsDocument());
    mocks.updateAccountApiAdminDataRight.mockResolvedValue(dataRightUpdate());
  });

  it("checks the origin before reading anything, and reads nothing for another origin", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());

    const result = await updateDataRight(INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, form());

    expect(result.status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
    expect(mocks.fetchAccountApiMe).not.toHaveBeenCalled();
    expect(mocks.updateAccountApiAdminDataRight).not.toHaveBeenCalled();
  });

  it("sends the Owner's export of Yahoo's prices for his own account, acknowledged, and says whom it reached", async () => {
    const result = await updateDataRight(
      INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE,
      form({ reason: "Internal market monitor PDF" }),
    );

    expect(result.status).toBe("success");
    expect(result.message).toContain(
      "Yahoo Finance (via yfinance), export: allowed for your account only.",
    );
    expect(result.message).toContain("1 account is served it at their next refresh");
    const [token, source, body, options] = mocks.updateAccountApiAdminDataRight.mock.calls[0]!;
    expect(token).toBe("token");
    expect(source).toBe("yfinance");
    expect(body).toEqual({
      use: "export",
      override: "allow",
      scope: "owner_only",
      expected_revision: 0,
      acknowledged: true,
      reason: "Internal market monitor PDF",
    });
    expect(String(options.idempotencyKey)).toMatch(/^portal-/u);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/data-rights");
  });

  it("sends nothing beyond a source's terms without the warning confirmed", async () => {
    const result = await updateDataRight(
      INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE,
      form({ acknowledged: "" }),
    );

    expect(result).toMatchObject({ status: "error", field: "acknowledged" });
    expect(mocks.updateAccountApiAdminDataRight).not.toHaveBeenCalled();
  });

  it("needs no acknowledgement for a deny, and sends none", async () => {
    const result = await updateDataRight(
      INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE,
      form({ source: "gdelt", choice: "deny", scope: "everyone", acknowledged: "" }),
    );

    expect(result.status).toBe("success");
    const [, source, body] = mocks.updateAccountApiAdminDataRight.mock.calls[0]!;
    expect(source).toBe("gdelt");
    expect(body).toEqual({
      use: "export",
      override: "deny",
      scope: "everyone",
      expected_revision: 0,
    });
  });

  it("refuses an Admin before anything is written", async () => {
    mocks.fetchAccountApiMe.mockResolvedValue({
      ...owner,
      role: { ...owner.role, effective: "admin" },
      capabilities: ["account:read-self", "account:read-any", "data-rights:read"],
    });

    const result = await updateDataRight(INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, form());

    expect(result).toMatchObject({
      status: "error",
      message: "Only the Owner can change the data policy.",
    });
    expect(mocks.updateAccountApiAdminDataRight).not.toHaveBeenCalled();
  });

  it("asks for a passkey proof first when the session's is stale", async () => {
    mocks.getCurrentAssurance.mockResolvedValue({
      ...assurance,
      passkey: { enrolled: true, required: true, fresh: false, verified: true },
    });

    const result = await updateDataRight(INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, form());

    expect(result.message).toContain("passkey");
    expect(mocks.updateAccountApiAdminDataRight).not.toHaveBeenCalled();
  });

  it.each([
    [{ confirm: "" }],
    [{ source: "not_a_source" }],
    [{ use: "" }],
    [{ choice: "allow", scope: "" }],
  ])("sends nothing for a form like %j", async (fields) => {
    const result = await updateDataRight(INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, form(fields));

    expect(result.status).toBe("error");
    expect(mocks.updateAccountApiAdminDataRight).not.toHaveBeenCalled();
  });

  it("says somebody else changed the source when the revision is stale", async () => {
    mocks.updateAccountApiAdminDataRight.mockRejectedValueOnce(
      refused(409, "revision_conflict", { revision: 3 }),
    );
    const stale = await updateDataRight(INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, form());
    expect(stale.status).toBe("conflict");
    expect(stale.message).toContain("Somebody changed this source");
  });

  it("puts a refused field in its own words, never the service's", async () => {
    mocks.updateAccountApiAdminDataRight.mockRejectedValueOnce(
      refused(400, "malformed_request", { override: "Yahoo's terms already allow display" }),
    );
    const result = await updateDataRight(INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, form());
    expect(result).toMatchObject({ status: "error", field: "override" });
    expect(result.message).not.toContain("Yahoo's terms");
    expect(result.message).toContain("already say that");
  });

  it("says the service refused when it is the Owner the service does not see", async () => {
    mocks.updateAccountApiAdminDataRight.mockRejectedValueOnce(
      refused(403, "forbidden", { required_capability: "data-rights:write" }),
    );
    const result = await updateDataRight(INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, form());
    expect(result.message).toBe("Only the Owner can change the data policy.");
  });

  it("says nothing was changed when the service is out of reach", async () => {
    mocks.updateAccountApiAdminDataRight.mockRejectedValueOnce(new Error("socket hang up"));
    const result = await updateDataRight(INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE, form());
    expect(result).toMatchObject({ status: "error" });
    expect(result.message).toContain("Nothing was changed");
  });
});
