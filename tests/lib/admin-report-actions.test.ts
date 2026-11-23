import type { AccountApiAdminReportDownload, AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

const AUDITOR_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const REPORT_ID = "23000000-0000-4000-8000-000000000001";
const SIGNED =
  "https://qt-private-artifacts.s3.ap-south-1.amazonaws.com/reports/audit-events.csv?X-Amz-Signature=abc";

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminReportDownload: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({ getCurrentAssurance: mocks.getCurrentAssurance }));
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
    fetchAccountApiAdminReportDownload: mocks.fetchAccountApiAdminReportDownload,
  };
});

import { downloadAdminReport } from "@/app/admin/reports/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";
import { SameOriginActionError } from "@/lib/security/action-origin";

const INITIAL = { status: "idle" as const, message: "" };

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: { user_id: AUDITOR_ID, email: "auditor@example.test", is_active: true },
  role: {
    effective: "auditor",
    database: "auditor",
    legacy: null,
    mismatch: "match",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any", "audit:read"],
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

function receipt(
  download: Partial<AccountApiAdminReportDownload["job"]["download"]> = {},
): AccountApiAdminReportDownload {
  return {
    ok: true,
    correlation_id: "qt-download",
    generated_at: "2026-09-06T01:05:00Z",
    job: {
      id: REPORT_ID,
      report_type: "audit-events",
      format: "csv",
      filters: {},
      status: "ready",
      queued_at: "2026-09-06T01:00:00Z",
      generated_at: "2026-09-06T01:01:00Z",
      expires_at: "2026-09-07T01:00:00Z",
      attempts: 1,
      max_attempts: 3,
      next_attempt_at: "",
      last_error: "",
      row_count: 2,
      download: {
        available: true,
        private: true,
        source_locked: false,
        content_type: "text/csv; charset=utf-8",
        filename: `audit-events-${REPORT_ID}.csv`,
        expires_at: "2026-09-06T01:15:00Z",
        ttl_seconds: 900,
        byte_count: 128,
        sha256: "a".repeat(64),
        url: SIGNED,
        ...download,
      },
    },
    event: { id: "evt-1", event_type: "reports.download_requested" },
    legacy_mirrored: false,
  };
}

function form(reportId = REPORT_ID): FormData {
  const data = new FormData();
  data.set("reportId", reportId);
  return data;
}

describe("downloadAdminReport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
    mocks.fetchAccountApiMe.mockResolvedValue(me);
    mocks.getCurrentAssurance.mockResolvedValue(assurance);
    mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
    mocks.fetchAccountApiAdminReportDownload.mockResolvedValue(receipt());
    mocks.redirect.mockImplementation((url: string) => {
      throw new RedirectSignal(url);
    });
  });

  it("sends the browser to the signed file the service minted for this report", async () => {
    await expect(downloadAdminReport(INITIAL, form())).rejects.toThrow(RedirectSignal);
    expect(mocks.fetchAccountApiAdminReportDownload).toHaveBeenCalledWith("token", REPORT_ID);
    expect(mocks.redirect).toHaveBeenCalledWith(SIGNED);
  });

  it.each([
    ["a plain http link", { url: "http://qt-private-artifacts.s3.ap-south-1.amazonaws.com/x" }],
    ["a host that is not the private store", { url: "https://evil.example.test/x.csv" }],
    ["a look-alike host", { url: "https://amazonaws.com.evil.example.test/x.csv" }],
    ["a link with credentials in it", { url: "https://user:pw@b.s3.ap-south-1.amazonaws.com/x" }],
    ["no link at all", { url: null }],
    ["a locked source", { source_locked: true }],
    ["a file that is not available", { available: false }],
  ])("refuses %s rather than redirecting to it", async (_label, download) => {
    mocks.fetchAccountApiAdminReportDownload.mockResolvedValue(receipt(download));
    const result = await downloadAdminReport(INITIAL, form());
    expect(result.status).toBe("error");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("checks the origin, the capability and the passkey before asking for a link", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValueOnce(new SameOriginActionError());
    expect((await downloadAdminReport(INITIAL, form())).status).toBe("error");

    mocks.fetchAccountApiMe.mockResolvedValueOnce({ ...me, capabilities: ["account:read-any"] });
    expect((await downloadAdminReport(INITIAL, form())).status).toBe("error");

    mocks.getCurrentAssurance.mockResolvedValueOnce({ ...assurance, currentLevel: "aal1" });
    expect((await downloadAdminReport(INITIAL, form())).status).toBe("error");

    expect(mocks.fetchAccountApiAdminReportDownload).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("refuses a report id that is not one", async () => {
    expect((await downloadAdminReport(INITIAL, form("../../admin/users"))).status).toBe("error");
    expect(mocks.fetchAccountApiAdminReportDownload).not.toHaveBeenCalled();
  });

  it("says an expired report is gone rather than repeating the service's words", async () => {
    mocks.fetchAccountApiAdminReportDownload.mockRejectedValue(
      new AccountApiRequestError({
        status: 410,
        code: "report_expired",
        message: "Report rpt-internal expired at s3://bucket/key",
        correlationId: "qt-expired",
      }),
    );
    const result = await downloadAdminReport(INITIAL, form());
    expect(result.status).toBe("error");
    expect(result.message).not.toMatch(/s3:|rpt-internal/u);
  });
});
