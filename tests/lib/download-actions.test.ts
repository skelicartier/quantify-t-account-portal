/**
 * The server actions behind the desktop download and the installer uploads.
 *
 * What these hold: every action checks the request came from the console first; a customer's
 * link is asked for by platform name only and handed over only as an https address; the
 * service's refusals are said by code, never by echoing its text; and an installer upload or
 * attach is the Owner's, with a fresh passkey, and never carries the file through the console.
 */
import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  revalidatePath: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  requestAccountApiDownloadLink: vi.fn(),
  requestAccountApiAdminReleaseUpload: vi.fn(),
  attachReleaseFile: vi.fn(),
  withdrawReleaseFile: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", async () => {
  const { assuranceForMutation } =
    await vi.importActual<typeof import("@/lib/auth/assurance")>("@/lib/auth/assurance");
  return {
    getCurrentAssurance: mocks.getCurrentAssurance,
    requireMutationAssurance: async () => {
      const assurance = await mocks.getCurrentAssurance();
      return { decision: assuranceForMutation(assurance), assurance };
    },
  };
});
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
    requestAccountApiDownloadLink: mocks.requestAccountApiDownloadLink,
    requestAccountApiAdminReleaseUpload: mocks.requestAccountApiAdminReleaseUpload,
  };
});
vi.mock("@/lib/admin/release-api", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/admin/release-api")>("@/lib/admin/release-api");
  return {
    ...actual,
    attachReleaseFile: mocks.attachReleaseFile,
    withdrawReleaseFile: mocks.withdrawReleaseFile,
  };
});

import { requestDesktopDownload } from "@/app/account/download/actions";
import {
  attachInstallerFile,
  setInstallerWithdrawn,
  startInstallerUpload,
} from "@/app/admin/releases/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";
import { SameOriginActionError } from "@/lib/security/action-origin";

const SHA = "b".repeat(64);

function identity(role: "owner" | "admin", capabilities: string[]): AccountApiMe {
  return {
    ok: true,
    correlation_id: "qt-me",
    user: {
      user_id: "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33",
      email: `${role}@example.test`,
      is_active: true,
    },
    role: { effective: role, database: role, legacy: null, mismatch: "match", break_glass: false },
    capabilities: ["account:read-self", "account:read-any", ...capabilities],
    environment: "production",
  };
}

const FRESH: AssuranceState = {
  verifiedTotpFactors: [],
  unverifiedTotpFactorIds: [],
  currentLevel: "aal2",
  requiredLevel: "aal2",
  mfaEnrolled: true,
  challengeRequired: false,
  levelReadable: true,
  factorsReadable: true,
  passkey: {
    mode: "required",
    staff: true,
    enrolled: true,
    count: 1,
    required: true,
    verified: true,
    fresh: true,
    verifiedUntil: "2026-12-01T12:00:00Z",
    freshUntil: "2026-12-01T10:15:00Z",
  },
};
const STALE: AssuranceState = { ...FRESH, passkey: { ...FRESH.passkey!, fresh: false } };

function platformForm(platform: string): FormData {
  const data = new FormData();
  data.set("platform", platform);
  return data;
}

function refusal(code: string, status = 403) {
  return new AccountApiRequestError({ status, code, message: "service text", correlationId: "c" });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
  mocks.getCurrentAssurance.mockResolvedValue(FRESH);
  mocks.fetchAccountApiMe.mockResolvedValue(
    identity("owner", ["releases:read-status", "releases:publish", "account:read-any"]),
  );
});

describe("requestDesktopDownload", () => {
  it("checks the origin before anything else", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());
    await expect(
      requestDesktopDownload({ status: "idle" }, platformForm("windows")),
    ).rejects.toThrow(SameOriginActionError);
    expect(mocks.requestAccountApiDownloadLink).not.toHaveBeenCalled();
  });

  it("asks for an unknown platform's link never", async () => {
    const answer = await requestDesktopDownload({ status: "idle" }, platformForm("android"));
    expect(answer).toEqual({ status: "error", message: "Choose a system to download for." });
    expect(mocks.requestAccountApiDownloadLink).not.toHaveBeenCalled();
  });

  it("hands over the service's https link", async () => {
    mocks.requestAccountApiDownloadLink.mockResolvedValue({
      ok: true,
      correlation_id: "c",
      platform: "windows",
      version: "1.4.0",
      file_name: "Q.exe",
      byte_count: 5,
      sha256: SHA,
      url: "https://bucket.s3.ap-south-1.amazonaws.com/releases/1.4.0/windows/Q.exe?X-Amz-Signature=x",
      expires_at: "2026-12-01T10:10:00Z",
    });
    const answer = await requestDesktopDownload({ status: "idle" }, platformForm("windows"));
    expect(answer).toEqual({
      status: "ready",
      url: "https://bucket.s3.ap-south-1.amazonaws.com/releases/1.4.0/windows/Q.exe?X-Amz-Signature=x",
      fileName: "Q.exe",
      platform: "windows",
    });
    expect(mocks.requestAccountApiDownloadLink).toHaveBeenCalledWith("token", "windows");
  });

  it("refuses to hand over an address that is not https", async () => {
    mocks.requestAccountApiDownloadLink.mockResolvedValue({
      ok: true,
      correlation_id: "c",
      platform: "windows",
      version: "1",
      file_name: "Q.exe",
      byte_count: 5,
      sha256: SHA,
      url: "javascript:alert(1)",
      expires_at: "x",
    });
    const answer = await requestDesktopDownload({ status: "idle" }, platformForm("windows"));
    expect(answer.status).toBe("error");
  });

  it.each([
    ["download_locked", "Choose a plan to download the desktop app."],
    [
      "installer_unavailable",
      "That installer is not available right now. Reload the page to see what is.",
    ],
    ["rate_limited", "Too many downloads in the last hour. Try again later."],
    ["something_else", "The download could not be started. Try again in a moment."],
  ])("says the %s refusal in its own words", async (code, message) => {
    mocks.requestAccountApiDownloadLink.mockRejectedValue(refusal(code));
    const answer = await requestDesktopDownload({ status: "idle" }, platformForm("mac_arm64"));
    expect(answer).toEqual({ status: "error", message });
    expect(JSON.stringify(answer)).not.toContain("service text");
  });
});

describe("installer uploads", () => {
  const stated = {
    version: "1.4.0",
    platform: "windows",
    fileName: "Q-1.4.0.exe",
    byteCount: 5,
    sha256: SHA,
  };

  it("ask the account service for a presigned PUT and hand back only what the browser needs", async () => {
    mocks.requestAccountApiAdminReleaseUpload.mockResolvedValue({
      ok: true,
      correlation_id: "c",
      upload: {
        version: "1.4.0",
        platform: "windows",
        file_name: "Q-1.4.0.exe",
        byte_count: 5,
        sha256: SHA,
        upload_key: "release-uploads/0f8e2b4a-1c3d-4e5f-8a9b-0c1d2e3f4a5b/Q-1.4.0.exe",
        url: "https://bucket.s3.ap-south-1.amazonaws.com/release-uploads/x/Q-1.4.0.exe?X-Amz-Signature=y",
        method: "PUT",
        headers: { "x-amz-checksum-sha256": "abc=" },
        expires_at: "x",
      },
    });

    const answer = await startInstallerUpload(stated);

    expect(answer).toEqual({
      status: "ready",
      url: "https://bucket.s3.ap-south-1.amazonaws.com/release-uploads/x/Q-1.4.0.exe?X-Amz-Signature=y",
      headers: { "x-amz-checksum-sha256": "abc=" },
      uploadKey: "release-uploads/0f8e2b4a-1c3d-4e5f-8a9b-0c1d2e3f4a5b/Q-1.4.0.exe",
    });
    expect(mocks.requestAccountApiAdminReleaseUpload.mock.calls[0]?.[1]).toEqual({
      version: "1.4.0",
      platform: "windows",
      file_name: "Q-1.4.0.exe",
      byte_count: 5,
      sha256: SHA,
    });
  });

  it("are refused for anybody without releases:publish, and without a fresh passkey", async () => {
    mocks.fetchAccountApiMe.mockResolvedValue(
      identity("admin", ["releases:read-status", "account:read-any"]),
    );
    expect((await startInstallerUpload(stated)).status).toBe("error");
    expect(
      (await attachInstallerFile({ ...stated, codeSigned: false, minOs: "W", source: "bucket" }))
        .status,
    ).toBe("error");
    mocks.fetchAccountApiMe.mockResolvedValue(
      identity("owner", ["releases:read-status", "releases:publish"]),
    );
    mocks.getCurrentAssurance.mockResolvedValue(STALE);
    expect((await startInstallerUpload(stated)).status).toBe("error");
    expect(mocks.requestAccountApiAdminReleaseUpload).not.toHaveBeenCalled();
    expect(mocks.attachReleaseFile).not.toHaveBeenCalled();
  });

  it("refuse a stated file the service would refuse, before asking it", async () => {
    for (const bad of [
      { ...stated, version: "1.4.0-beta" },
      { ...stated, fileName: "../x.exe" },
      { ...stated, sha256: "xyz" },
      { ...stated, byteCount: 0 },
      { ...stated, extra: true },
    ]) {
      expect((await startInstallerUpload(bad)).status).toBe("error");
    }
    expect(mocks.requestAccountApiAdminReleaseUpload).not.toHaveBeenCalled();
  });

  it("attach an upload through the release service, which checks S3's digest", async () => {
    mocks.attachReleaseFile.mockResolvedValue({
      version: "1.4.0",
      platform: "windows",
      file_name: "Q-1.4.0.exe",
      object_key: "releases/1.4.0/windows/Q-1.4.0.exe",
      byte_count: 5,
      sha256: SHA,
      code_signed: false,
      min_os: "W",
      withdrawn: false,
    });

    const answer = await attachInstallerFile({
      ...stated,
      codeSigned: false,
      minOs: "W",
      source: "upload",
      uploadKey: "release-uploads/0f8e2b4a-1c3d-4e5f-8a9b-0c1d2e3f4a5b/Q-1.4.0.exe",
    });

    expect(answer.status).toBe("success");
    expect(mocks.attachReleaseFile).toHaveBeenCalledWith("token", {
      version: "1.4.0",
      platform: "windows",
      file_name: "Q-1.4.0.exe",
      byte_count: 5,
      sha256: SHA,
      code_signed: false,
      min_os: "W",
      source: "upload",
      upload_key: "release-uploads/0f8e2b4a-1c3d-4e5f-8a9b-0c1d2e3f4a5b/Q-1.4.0.exe",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/account/download");
    expect(
      (await attachInstallerFile({ ...stated, codeSigned: false, minOs: "W", source: "upload" }))
        .message,
    ).toBe("Upload the file first.");
  });

  it("withdraw one version's installer for one system", async () => {
    mocks.withdrawReleaseFile.mockResolvedValue({});
    const data = new FormData();
    data.set("version", "1.4.0");
    data.set("platform", "windows");
    data.set("withdrawn", "true");

    const answer = await setInstallerWithdrawn({ status: "success", message: "" }, data);

    expect(answer.status).toBe("success");
    expect(mocks.withdrawReleaseFile).toHaveBeenCalledWith("token", {
      version: "1.4.0",
      platform: "windows",
      withdrawn: true,
    });
  });
});

describe("a customer's download link for a session that still owes its passkey", () => {
  it("is not asked for, and the page says to confirm with the passkey", async () => {
    mocks.getCurrentAssurance.mockResolvedValue({
      ...FRESH,
      challengeRequired: true,
      passkey: { ...FRESH.passkey!, staff: false, verified: false, fresh: false },
    });

    const state = await requestDesktopDownload({ status: "idle" }, platformForm("windows"));

    expect(state).toMatchObject({ status: "error", message: expect.stringMatching(/passkey/u) });
    expect(mocks.requestAccountApiDownloadLink).not.toHaveBeenCalled();
  });
});
