import {
  ACCOUNT_DELETION_CANCEL_CONFIRMATION,
  ACCOUNT_DELETION_CONFIRMATION,
  ACCOUNT_EXPORT_CONFIRMATION,
  INITIAL_ACCOUNT_LIFECYCLE_STATE,
} from "@/lib/account/lifecycle-input";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  requireMutationAssurance: vi.fn(),
  verifyCurrentPassword: vi.fn(),
  fetchAccountApiAccountLifecycle: vi.fn(),
  requestAccountApiAccountExport: vi.fn(),
  requestAccountApiAccountDeletion: vi.fn(),
  cancelAccountApiAccountDeletion: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({
  requireMutationAssurance: mocks.requireMutationAssurance,
}));
vi.mock("@/lib/supabase/verification-client", () => ({
  verifyCurrentPassword: mocks.verifyCurrentPassword,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/admin/account-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
  fetchAccountApiAccountLifecycle: mocks.fetchAccountApiAccountLifecycle,
  requestAccountApiAccountExport: mocks.requestAccountApiAccountExport,
  requestAccountApiAccountDeletion: mocks.requestAccountApiAccountDeletion,
  cancelAccountApiAccountDeletion: mocks.cancelAccountApiAccountDeletion,
}));

import {
  cancelAccountDeletion,
  requestAccountDeletion,
  requestAccountExport,
} from "@/app/account/data/actions";
import { lifecycleRowsFingerprint } from "@/lib/account/lifecycle-rows";
import { AccountApiRequestError } from "@/lib/admin/account-api";

const lifecycle = {
  revision: "lifecycle-revision-123456",
  export_queue: { job_limit: 50, returned: 0, per_user_limit: 10 },
  exports: [],
  deletion: { active: null, requests: [] },
};

function form({
  revision = lifecycle.revision,
  currentPassword = "correct-password",
  confirmation = ACCOUNT_EXPORT_CONFIRMATION,
  requestId,
}: {
  revision?: string;
  currentPassword?: string;
  confirmation?: string;
  requestId?: string;
} = {}) {
  const data = new FormData();
  data.set("revision", revision);
  data.set("currentPassword", currentPassword);
  data.set("confirmation", confirmation);
  if (requestId) data.set("requestId", requestId);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createServerAzureClient.mockResolvedValue({
    getUser: async () => ({ id: "user-id", email: "user@example.test" }),
    getAccessToken: () => "server-token",
  });
  mocks.requireMutationAssurance.mockResolvedValue({ decision: "satisfied" });
  mocks.verifyCurrentPassword.mockResolvedValue("verified");
  mocks.fetchAccountApiAccountLifecycle.mockResolvedValue(lifecycle);
  mocks.requestAccountApiAccountExport.mockResolvedValue({ ok: true });
  mocks.requestAccountApiAccountDeletion.mockResolvedValue({ ok: true });
  mocks.cancelAccountApiAccountDeletion.mockResolvedValue({ ok: true });
});

it("queues an account export after current-password reauthentication", async () => {
  const result = await requestAccountExport(INITIAL_ACCOUNT_LIFECYCLE_STATE, form());

  expect(result.status).toBe("success");
  // New exports are plain JSON the owner can open, so the message no longer promises an
  // encrypted file.
  expect(result.message).not.toMatch(/encrypted/iu);
  expect(mocks.verifyCurrentPassword).toHaveBeenCalledWith("user@example.test", "correct-password");
  expect(mocks.requestAccountApiAccountExport).toHaveBeenCalledWith(
    "server-token",
    {
      expected_revision: lifecycle.revision,
      format: "json",
      confirmation: ACCOUNT_EXPORT_CONFIRMATION,
    },
    { idempotencyKey: expect.stringMatching(/^portal-/u) },
  );
  expect(JSON.stringify(mocks.requestAccountApiAccountExport.mock.calls[0])).not.toContain(
    "correct-password",
  );
  expect(mocks.revalidatePath).toHaveBeenCalledWith("/account/data");
});

it.each([
  ["export", () => requestAccountExport],
  ["deletion", () => requestAccountDeletion],
  ["cancel", () => cancelAccountDeletion],
] as const)(
  "checks a password with leading or trailing spaces exactly as typed (%s)",
  async (label, action) => {
    // A password is stored with its spaces: sign-up, sign-in and the service never trim it.
    // Trimming it here made the check fail for ever for such a password.
    const password = "  correct horse battery ";
    const confirmation =
      label === "export"
        ? ACCOUNT_EXPORT_CONFIRMATION
        : label === "deletion"
          ? ACCOUNT_DELETION_CONFIRMATION
          : ACCOUNT_DELETION_CANCEL_CONFIRMATION;

    await action()(
      INITIAL_ACCOUNT_LIFECYCLE_STATE,
      form({ currentPassword: password, confirmation, requestId: "request-1" }),
    );

    expect(mocks.verifyCurrentPassword).toHaveBeenCalledWith("user@example.test", password);
  },
);

it("still refuses an empty password field before checking anything", async () => {
  const result = await requestAccountExport(
    INITIAL_ACCOUNT_LIFECYCLE_STATE,
    form({ currentPassword: "" }),
  );

  expect(result.status).toBe("error");
  expect(mocks.verifyCurrentPassword).not.toHaveBeenCalled();
});

it("allows the initial empty lifecycle revision", async () => {
  mocks.fetchAccountApiAccountLifecycle.mockResolvedValue({ ...lifecycle, revision: "" });

  const result = await requestAccountExport(
    INITIAL_ACCOUNT_LIFECYCLE_STATE,
    form({ revision: "" }),
  );

  expect(result.status).toBe("success");
  expect(mocks.requestAccountApiAccountExport).toHaveBeenCalledWith(
    "server-token",
    {
      expected_revision: "",
      format: "json",
      confirmation: ACCOUNT_EXPORT_CONFIRMATION,
    },
    { idempotencyKey: expect.stringMatching(/^portal-/u) },
  );
});

it("creates and cancels deletion with typed confirmations", async () => {
  const deletion = await requestAccountDeletion(
    INITIAL_ACCOUNT_LIFECYCLE_STATE,
    form({ confirmation: ACCOUNT_DELETION_CONFIRMATION }),
  );
  const cancellation = await cancelAccountDeletion(
    INITIAL_ACCOUNT_LIFECYCLE_STATE,
    form({
      confirmation: ACCOUNT_DELETION_CANCEL_CONFIRMATION,
      requestId: "25000000-0000-4000-8000-000000000001",
    }),
  );

  expect(deletion.status).toBe("success");
  expect(cancellation.status).toBe("success");
  expect(mocks.requestAccountApiAccountDeletion).toHaveBeenCalledWith(
    "server-token",
    {
      expected_revision: lifecycle.revision,
      confirmation: ACCOUNT_DELETION_CONFIRMATION,
    },
    { idempotencyKey: expect.stringMatching(/^portal-/u) },
  );
  expect(mocks.cancelAccountApiAccountDeletion).toHaveBeenCalledWith(
    "server-token",
    {
      expected_revision: lifecycle.revision,
      request_id: "25000000-0000-4000-8000-000000000001",
      confirmation: ACCOUNT_DELETION_CANCEL_CONFIRMATION,
    },
    { idempotencyKey: expect.stringMatching(/^portal-/u) },
  );
});

it.each([
  [
    "mfa",
    () => mocks.requireMutationAssurance.mockResolvedValue({ decision: "challenge-required" }),
  ],
  ["password", () => mocks.verifyCurrentPassword.mockResolvedValue("rejected")],
  [
    "stale",
    () =>
      mocks.fetchAccountApiAccountLifecycle.mockResolvedValue({ ...lifecycle, revision: "new" }),
  ],
  ["confirmation", () => undefined],
])("refuses the %s bypass before mutation", async (_name, setup) => {
  setup();
  const data =
    _name === "confirmation"
      ? form({ confirmation: "DELETE" })
      : form({ confirmation: ACCOUNT_DELETION_CONFIRMATION });

  const result = await requestAccountDeletion(INITIAL_ACCOUNT_LIFECYCLE_STATE, data);

  expect(result.status).toBe("error");
  expect(mocks.requestAccountApiAccountDeletion).not.toHaveBeenCalled();
});

it("maps lifecycle API conflicts to reload-safe messages", async () => {
  mocks.requestAccountApiAccountDeletion.mockRejectedValue(
    new AccountApiRequestError({
      status: 423,
      code: "legal_hold_active",
      message: "Held",
      correlationId: "qt-hold",
    }),
  );

  const result = await requestAccountDeletion(
    INITIAL_ACCOUNT_LIFECYCLE_STATE,
    form({ confirmation: ACCOUNT_DELETION_CONFIRMATION }),
  );

  expect(result.status).toBe("error");
  expect(result.message).toMatch(/legal hold/i);
});

describe("the shared lifecycle revision", () => {
  // The revision belongs to one document every account shares, so another customer's export,
  // or a worker pass, moves it. What the person confirmed is their own rows.
  const ownExport = { id: "24000000-0000-4000-8000-000000000001", status: "ready" };
  const mine = { ...lifecycle, exports: [ownExport] };
  const shown = lifecycleRowsFingerprint(mine as never);

  function staleForm(confirmation = ACCOUNT_EXPORT_CONFIRMATION) {
    const data = form({ revision: "revision-when-the-page-loaded", confirmation });
    data.set("ownRows", shown);
    return data;
  }

  it("goes ahead against the current revision when only other accounts' work moved it", async () => {
    mocks.fetchAccountApiAccountLifecycle.mockResolvedValue({
      ...mine,
      revision: "moved-by-others",
    });

    const result = await requestAccountExport(INITIAL_ACCOUNT_LIFECYCLE_STATE, staleForm());

    expect(result.status).toBe("success");
    expect(mocks.requestAccountApiAccountExport).toHaveBeenCalledWith(
      "server-token",
      expect.objectContaining({ expected_revision: "moved-by-others" }),
      expect.anything(),
    );
  });

  it("still says the page changed when this person's own rows changed", async () => {
    mocks.fetchAccountApiAccountLifecycle.mockResolvedValue({
      ...mine,
      revision: "moved",
      exports: [{ ...ownExport, status: "expired" }],
    });

    const result = await requestAccountExport(INITIAL_ACCOUNT_LIFECYCLE_STATE, staleForm());

    expect(result).toMatchObject({
      status: "error",
      message: "This page changed. Reload and try again.",
    });
    expect(mocks.requestAccountApiAccountExport).not.toHaveBeenCalled();
  });

  it("still says the page changed for a form that did not say what it showed", async () => {
    mocks.fetchAccountApiAccountLifecycle.mockResolvedValue({ ...mine, revision: "moved" });

    const result = await requestAccountExport(
      INITIAL_ACCOUNT_LIFECYCLE_STATE,
      form({ revision: "revision-when-the-page-loaded" }),
    );

    expect(result.status).toBe("error");
    expect(mocks.requestAccountApiAccountExport).not.toHaveBeenCalled();
  });

  it("tries once more when another account's work lands between the read and the write", async () => {
    const conflict = new AccountApiRequestError({
      status: 409,
      code: "revision_conflict",
      message: "stale",
      correlationId: "qt-conflict",
    });
    mocks.fetchAccountApiAccountLifecycle
      .mockResolvedValueOnce({ ...mine, revision: "first-read" })
      .mockResolvedValueOnce({ ...mine, revision: "second-read" });
    mocks.requestAccountApiAccountDeletion
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ ok: true });

    const result = await requestAccountDeletion(
      INITIAL_ACCOUNT_LIFECYCLE_STATE,
      staleForm(ACCOUNT_DELETION_CONFIRMATION),
    );

    expect(result.status).toBe("success");
    const calls = mocks.requestAccountApiAccountDeletion.mock.calls;
    expect(calls.map((call) => call[1].expected_revision)).toEqual(["first-read", "second-read"]);
    // A fresh key: the refused attempt wrote nothing, and its key was released.
    expect(calls[0]![2].idempotencyKey).not.toBe(calls[1]![2].idempotencyKey);
  });
});
