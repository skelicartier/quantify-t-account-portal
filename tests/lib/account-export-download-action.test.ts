/**
 * Downloading a ready account export from the Data page.
 *
 * The page used to say "Private descriptor ready" with nothing to press, so a customer who
 * asked for their data could never get it. The action checks the export is one of this
 * session's own ready exports, asks the service for its short-lived signed link, and sends the
 * browser straight there; the file never passes through the console.
 */
import { INITIAL_ACCOUNT_EXPORT_DOWNLOAD_STATE } from "@/lib/account/lifecycle-input";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  requireMutationAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  fetchAccountApiAccountLifecycle: vi.fn(),
  fetchAccountApiAccountExportDownload: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({
  requireMutationAssurance: mocks.requireMutationAssurance,
}));
vi.mock("@/lib/supabase/verification-client", () => ({ verifyCurrentPassword: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/security/action-origin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security/action-origin")>()),
  requireSameOriginServerAction: mocks.requireSameOriginServerAction,
}));
vi.mock("@/lib/admin/account-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
  fetchAccountApiAccountLifecycle: mocks.fetchAccountApiAccountLifecycle,
  fetchAccountApiAccountExportDownload: mocks.fetchAccountApiAccountExportDownload,
}));

import { downloadAccountExport } from "@/app/account/data/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";
import { SameOriginActionError } from "@/lib/security/action-origin";

const EXPORT_ID = "24000000-0000-4000-8000-000000000001";
const OTHER_ID = "24000000-0000-4000-8000-000000000009";
const SIGNED = "https://qt-private.s3.ap-south-1.amazonaws.com/exports/x.json?X-Amz-Signature=abc";

function job(
  id: string,
  status: string,
  available = status === "ready",
  url: string | null = null,
) {
  return { id, status, download: { available, url } };
}

function form(exportId: string | string[] = EXPORT_ID): FormData {
  const data = new FormData();
  for (const value of Array.isArray(exportId) ? exportId : [exportId])
    data.append("exportId", value);
  return data;
}

async function outcome(data: FormData) {
  return downloadAccountExport(INITIAL_ACCOUNT_EXPORT_DOWNLOAD_STATE, data).then(
    (state) => ({ state, redirected: null as string | null }),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : "";
      if (!message.startsWith("NEXT_REDIRECT:")) throw error;
      return { state: null, redirected: message.slice("NEXT_REDIRECT:".length) };
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "server-token" });
  mocks.requireMutationAssurance.mockResolvedValue({ decision: "satisfied" });
  mocks.fetchAccountApiAccountLifecycle.mockResolvedValue({
    exports: [job(EXPORT_ID, "ready"), job(OTHER_ID, "queued")],
  });
  mocks.fetchAccountApiAccountExportDownload.mockResolvedValue({
    export: job(EXPORT_ID, "ready", true, SIGNED),
  });
});

describe("downloadAccountExport", () => {
  it("sends the browser to the signed link of this session's own ready export", async () => {
    const { redirected } = await outcome(form());

    expect(mocks.requireSameOriginServerAction).toHaveBeenCalled();
    expect(mocks.fetchAccountApiAccountLifecycle).toHaveBeenCalledWith("server-token");
    expect(mocks.fetchAccountApiAccountExportDownload).toHaveBeenCalledWith(
      "server-token",
      EXPORT_ID,
    );
    expect(redirected).toBe(SIGNED);
  });

  it("asks for nothing when the export is not one of this session's own", async () => {
    const { state } = await outcome(form("24000000-0000-4000-8000-00000000abcd"));

    expect(state).toEqual({
      status: "error",
      message: "That export is no longer available. Reload the page.",
    });
    expect(mocks.fetchAccountApiAccountExportDownload).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("asks for nothing when the export is not ready yet", async () => {
    const { state } = await outcome(form(OTHER_ID));

    expect(state?.message).toBe("That export is not ready yet. It is listed as ready once made.");
    expect(mocks.fetchAccountApiAccountExportDownload).not.toHaveBeenCalled();
  });

  it.each([["not-an-id"], [[EXPORT_ID, OTHER_ID]], [""]])(
    "asks for nothing for a malformed export id %j",
    async (value) => {
      const { state } = await outcome(form(value));

      expect(state?.status).toBe("error");
      expect(mocks.fetchAccountApiAccountLifecycle).not.toHaveBeenCalled();
      expect(mocks.fetchAccountApiAccountExportDownload).not.toHaveBeenCalled();
    },
  );

  it("does nothing for a post from another origin", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());

    const { state } = await outcome(form());

    expect(state?.status).toBe("error");
    expect(mocks.fetchAccountApiAccountLifecycle).not.toHaveBeenCalled();
  });

  it("refuses a session that still owes its passkey", async () => {
    mocks.requireMutationAssurance.mockResolvedValue({ decision: "challenge-required" });

    const { state } = await outcome(form());

    expect(state?.message).toMatch(/passkey/u);
    expect(mocks.fetchAccountApiAccountExportDownload).not.toHaveBeenCalled();
  });

  it("says an export the service calls expired has expired", async () => {
    mocks.fetchAccountApiAccountExportDownload.mockRejectedValue(
      new AccountApiRequestError({
        status: 410,
        code: "account_export_expired",
        message: "provider text",
        correlationId: null,
      }),
    );

    const { state } = await outcome(form());

    expect(state).toEqual({
      status: "error",
      message: "That export has expired. Request a new one.",
    });
  });

  it.each([
    ["no link", job(EXPORT_ID, "ready", true, null)],
    ["a plain http link", job(EXPORT_ID, "ready", true, "http://example.test/x.json")],
    ["another export's link", job(OTHER_ID, "ready", true, SIGNED)],
  ])("sends the browser nowhere when the answer has %s", async (_label, answered) => {
    mocks.fetchAccountApiAccountExportDownload.mockResolvedValue({ export: answered });

    const { state, redirected } = await outcome(form());

    expect(redirected).toBeNull();
    expect(state?.message).toBe("The download could not be started. Try again in a moment.");
  });
});
