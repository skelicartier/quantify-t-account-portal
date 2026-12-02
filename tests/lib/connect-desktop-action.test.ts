const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  approveAccountApiHandoff: vi.fn(),
  denyAccountApiHandoff: vi.fn(),
  requireMutationAssurance: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dal/assurance-guard")>(
    "@/lib/dal/assurance-guard",
  );
  return { ...actual, requireMutationAssurance: mocks.requireMutationAssurance };
});
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/admin/account-api", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
  return {
    ...actual,
    approveAccountApiHandoff: mocks.approveAccountApiHandoff,
    denyAccountApiHandoff: mocks.denyAccountApiHandoff,
  };
});

import { cancelDesktopConnect, connectDesktop } from "@/app/connect/desktop/actions";
import { AccountApiRequestError, AccountApiUnavailableError } from "@/lib/admin/account-api";
import { INITIAL_DESKTOP_CONNECT_STATE } from "@/lib/auth/desktop-connect";

const HANDOFF = "c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";
const PATH = `/connect/desktop?handoff=${HANDOFF}`;
const LOGIN = `/login?next=${encodeURIComponent(PATH)}`;

function handoffForm(handoff = HANDOFF, userCode: string | null = "k7x4 p2m9"): FormData {
  const formData = new FormData();
  formData.set("handoff", handoff);
  if (userCode !== null) formData.set("user_code", userCode);
  return formData;
}

function coded(status: number, code: string): AccountApiRequestError {
  return new AccountApiRequestError({
    status,
    code,
    message: "provider detail",
    correlationId: null,
  });
}

function apiError(status: number, message = "provider detail"): AccountApiRequestError {
  return new AccountApiRequestError({ status, code: "refused", message, correlationId: null });
}

const approved = {
  ok: true as const,
  correlation_id: "qt-handoff",
  status: "approved" as const,
  user_code: "K7X4-P2M9",
  device_name: "Aaryan's MacBook Pro",
  client: "desktop",
  intent: "login" as const,
  created_at: "2026-09-12T00:00:00Z",
  expires_at: "2026-09-12T00:10:00Z",
  approved_at: "2026-09-12T00:00:30Z",
};

describe("connectDesktop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "console-token" });
    mocks.requireMutationAssurance.mockResolvedValue({ decision: "satisfied" });
  });

  it("never approves for a session that owes its passkey, and sends it to the door and back", async () => {
    mocks.requireMutationAssurance.mockResolvedValue({ decision: "challenge-required" });
    mocks.approveAccountApiHandoff.mockResolvedValue(approved);

    await expect(connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm())).rejects.toThrow(
      `NEXT_REDIRECT:/passkey?next=${encodeURIComponent(PATH)}`,
    );
    expect(mocks.approveAccountApiHandoff).not.toHaveBeenCalled();
  });

  it("never approves when what the session owes could not be read", async () => {
    mocks.requireMutationAssurance.mockResolvedValue({ decision: "unavailable" });
    mocks.approveAccountApiHandoff.mockResolvedValue(approved);

    const result = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    expect(result).toEqual({
      status: "error",
      message: "The connection could not be completed. Please try again.",
    });
    expect(mocks.approveAccountApiHandoff).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("sends a session that owes its passkey to the door before it cancels, too", async () => {
    // The Account API refuses approve and deny alike without a passkey proved in the
    // session, so the console asks first instead of offering a press that can only fail.
    mocks.requireMutationAssurance.mockResolvedValue({ decision: "challenge-required" });
    mocks.denyAccountApiHandoff.mockResolvedValue({ ...approved, status: "denied" });

    await expect(
      cancelDesktopConnect(INITIAL_DESKTOP_CONNECT_STATE, handoffForm()),
    ).rejects.toThrow(`NEXT_REDIRECT:/passkey?next=${encodeURIComponent(PATH)}`);
    expect(mocks.denyAccountApiHandoff).not.toHaveBeenCalled();
  });

  it("approves with the code the visitor typed, and never echoes the app's code back", async () => {
    mocks.approveAccountApiHandoff.mockResolvedValue(approved);

    const result = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    expect(result).toEqual({ status: "connected", message: null });
    expect(mocks.approveAccountApiHandoff).toHaveBeenCalledWith(
      "console-token",
      HANDOFF,
      "k7x4 p2m9",
      expect.objectContaining({ idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u) }),
    );
    expect(JSON.stringify(result)).not.toContain("K7X4");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", null],
    ["empty", "   "],
    ["only dashes", "- -"],
    ["too long", "A".repeat(40)],
    ["not a code", "<script>"],
  ])("asks for the code and approves nothing when it is %s", async (_label, typed) => {
    const result = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm(HANDOFF, typed));

    expect(result).toEqual({
      status: "error",
      field: "user_code",
      message: "Type the code your desktop app shows.",
    });
    expect(mocks.approveAccountApiHandoff).not.toHaveBeenCalled();
  });

  it("sends the session to the passkey door when the service asks for a proof in this session", async () => {
    // The service refuses approve and deny without a passkey proved in this session when the
    // account has one; the console's own read can be a moment behind it.
    mocks.approveAccountApiHandoff.mockRejectedValue(coded(403, "second_factor_required"));

    await expect(connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm())).rejects.toThrow(
      `NEXT_REDIRECT:/passkey?next=${encodeURIComponent(PATH)}`,
    );
  });

  it("asks for the code again when the service says none arrived", async () => {
    mocks.approveAccountApiHandoff.mockRejectedValue(
      new AccountApiRequestError({
        status: 400,
        code: "malformed_request",
        message: "provider detail",
        correlationId: null,
        details: { user_code: "required" },
      }),
    );

    const result = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    expect(result).toEqual({
      status: "error",
      field: "user_code",
      message: "Type the code your desktop app shows.",
    });
  });

  it("says plainly when the typed code does not match the app's", async () => {
    mocks.approveAccountApiHandoff.mockRejectedValue(coded(403, "code_mismatch"));

    const result = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    expect(result).toEqual({
      status: "error",
      field: "user_code",
      message:
        "That code does not match the one your desktop app shows. Check it and type it again.",
    });
  });

  it.each([403, 409, 410, 429])(
    "says the request is closed after too many wrong codes (%s)",
    async (status) => {
      mocks.approveAccountApiHandoff.mockRejectedValue(coded(status, "handoff_closed"));

      const result = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

      expect(result).toEqual({
        status: "closed",
        message:
          "Too many wrong codes, so this request is closed and nothing was connected. Return to the desktop app and choose Sign in with browser again.",
      });
    },
  );

  it("cancels the request through the deny route", async () => {
    mocks.denyAccountApiHandoff.mockResolvedValue({ ...approved, status: "denied" });

    const result = await cancelDesktopConnect(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    expect(result).toEqual({ status: "cancelled", message: null });
    expect(mocks.denyAccountApiHandoff).toHaveBeenCalledWith(
      "console-token",
      HANDOFF,
      expect.anything(),
    );
    expect(mocks.approveAccountApiHandoff).not.toHaveBeenCalled();
  });

  it("re-validates the handoff before touching the session", async () => {
    const result = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm("short"));

    expect(result.status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor through sign-in and back to the same handoff", async () => {
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => null });

    await expect(connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm())).rejects.toThrow(
      `NEXT_REDIRECT:${LOGIN}`,
    );
    expect(mocks.approveAccountApiHandoff).not.toHaveBeenCalled();
  });

  it("treats an ended Account API session like a signed-out visitor", async () => {
    mocks.approveAccountApiHandoff.mockRejectedValue(apiError(401));

    await expect(connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm())).rejects.toThrow(
      `NEXT_REDIRECT:${LOGIN}`,
    );
  });

  it("explains an expired or already-answered request", async () => {
    mocks.approveAccountApiHandoff.mockRejectedValueOnce(apiError(409));
    const answered = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());
    mocks.approveAccountApiHandoff.mockRejectedValueOnce(apiError(404));
    const unknown = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    for (const result of [answered, unknown]) {
      expect(result.status).toBe("error");
      expect(result.message).toMatch(/expired or was already answered/u);
    }
  });

  it("reports a refused or failed handoff in place without provider detail", async () => {
    mocks.approveAccountApiHandoff.mockRejectedValueOnce(
      apiError(403, "Sensitive provider detail"),
    );
    const refused = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    mocks.approveAccountApiHandoff.mockRejectedValueOnce(new AccountApiUnavailableError());
    const failed = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    expect(refused).toEqual({
      status: "error",
      message: "This account can't connect the desktop app right now.",
    });
    expect(failed.status).toBe("error");
    expect(JSON.stringify([refused, failed])).not.toContain("Sensitive provider detail");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("shows the access sentence when the account has not been admitted, not a generic refusal", async () => {
    mocks.approveAccountApiHandoff.mockRejectedValueOnce(
      new AccountApiRequestError({
        status: 403,
        code: "access_pending",
        message: "Sensitive provider detail",
        correlationId: null,
      }),
    );
    const pending = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());
    mocks.approveAccountApiHandoff.mockRejectedValueOnce(
      new AccountApiRequestError({
        status: 403,
        code: "access_declined",
        message: "Sensitive provider detail",
        correlationId: null,
      }),
    );
    const declined = await connectDesktop(INITIAL_DESKTOP_CONNECT_STATE, handoffForm());

    expect(pending).toEqual({
      status: "access",
      access: "pending",
      message:
        "Your application is being reviewed. We will email you as soon as it has been decided.",
    });
    expect(declined).toMatchObject({ status: "access", access: "declined" });
    expect(declined.message).toMatch(/export or delete your data/u);
    expect(JSON.stringify([pending, declined])).not.toContain("Sensitive provider detail");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
