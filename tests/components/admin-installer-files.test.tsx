/**
 * The installer files on /admin/releases: what customers download, and the Owner's upload.
 *
 * What these hold: the browser hashes the file and uploads it straight to the bucket through
 * the presigned PUT, and only then asks the release service to attach it; a refused upload is
 * never attached; a file of the wrong type is refused before anything is sent; and a reader
 * without `releases:publish` sees the list and nothing that changes it.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { AdminInstallerFiles } from "@/components/admin/admin-installer-files";
import type { AccountApiAdminReleaseFiles, ReleaseFile } from "@/lib/admin/account-api";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/admin/releases",
  useSearchParams: () => new URLSearchParams(),
}));

const SHA = "d".repeat(64);

function file(extra: Partial<ReleaseFile> = {}): ReleaseFile {
  return {
    version: "1.4.0",
    platform: "windows",
    file_name: "Quantify-Terminal-Setup-1.4.0.exe",
    object_key: "releases/1.4.0/windows/Quantify-Terminal-Setup-1.4.0.exe",
    byte_count: 187_654_321,
    sha256: SHA,
    code_signed: false,
    min_os: "Windows 10 or 11, 64-bit",
    attached_at: "2026-12-01T10:00:00Z",
    withdrawn: false,
    ...extra,
  };
}

function listing(files: ReleaseFile[]): AccountApiAdminReleaseFiles {
  return {
    ok: true,
    correlation_id: "c",
    files,
    current: { windows: "1.4.0" },
    platforms: [],
    max_byte_count: 8 * 1024 ** 3,
  };
}

function setup(overrides: Partial<Parameters<typeof AdminInstallerFiles>[0]> = {}) {
  const startUpload = vi.fn(async () => ({
    status: "ready" as const,
    url: "https://bucket.s3.ap-south-1.amazonaws.com/release-uploads/u/Q-2.0.0.exe?X-Amz-Signature=s",
    headers: { "Content-Type": "application/octet-stream", "x-amz-checksum-sha256": "3q2+7w==" },
    uploadKey: "release-uploads/0f8e2b4a-1c3d-4e5f-8a9b-0c1d2e3f4a5b/Q-2.0.0.exe",
  }));
  const attach = vi.fn(async () => ({
    status: "success" as const,
    message: "Q-2.0.0.exe is attached to 2.0.0.",
  }));
  const setWithdrawn = vi.fn(async () => ({ status: "success" as const, message: "" }));
  const digest = vi.fn(async () => SHA);
  const putFile = vi.fn(
    async (
      _url: string,
      _headers: Record<string, string>,
      _file: Blob,
      progress: (f: number) => void,
    ) => {
      progress(0.5);
      return 200;
    },
  );
  render(
    <AdminInstallerFiles
      files={listing([file(), file({ version: "1.3.0", withdrawn: true })])}
      canPublish
      publicBase={null}
      startUpload={startUpload}
      attach={attach}
      setWithdrawn={setWithdrawn}
      digest={digest}
      putFile={putFile}
      {...overrides}
    />,
  );
  return { startUpload, attach, setWithdrawn, digest, putFile };
}

async function upload(name: string, platform = "windows") {
  const form = screen
    .getByRole("button", { name: "Upload and attach" })
    .closest("form") as HTMLFormElement;
  fireEvent.change(within(form).getByLabelText("Version"), { target: { value: "2.0.0" } });
  fireEvent.change(within(form).getByLabelText("System"), { target: { value: platform } });
  const chosen = new File(["installer bytes"], name, { type: "application/octet-stream" });
  fireEvent.change(within(form).getByLabelText("Installer"), { target: { files: [chosen] } });
  await act(async () => {
    fireEvent.submit(form);
  });
  return chosen;
}

describe("AdminInstallerFiles", () => {
  it("lists every installer with what customers are offered", () => {
    setup();

    const table = screen.getByRole("region", { name: "Installer files" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(within(rows[0] as HTMLElement).getByText("Offered")).toBeVisible();
    expect(within(rows[1] as HTMLElement).getByText("Withdrawn")).toBeVisible();
    expect(within(rows[0] as HTMLElement).getByRole("button", { name: "Withdraw" })).toBeVisible();
    expect(
      within(rows[1] as HTMLElement).getByRole("button", { name: "Offer again" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Fill the publish form with 1.4.0" })).toHaveAttribute(
      "href",
      "/admin/releases?installers=1.4.0#admin-release-publish-heading",
    );
    expect(screen.getByText(/QT_RELEASE_FILES_PUBLIC_URL/)).toBeVisible();
  });

  it("hashes in the browser, uploads straight to the bucket, then attaches", async () => {
    const calls = setup();

    const chosen = await upload("Q-2.0.0.exe");

    await waitFor(() => expect(calls.attach).toHaveBeenCalled());
    expect(calls.digest).toHaveBeenCalledWith(chosen);
    expect(calls.startUpload).toHaveBeenCalledWith({
      version: "2.0.0",
      platform: "windows",
      fileName: "Q-2.0.0.exe",
      byteCount: chosen.size,
      sha256: SHA,
    });
    expect(calls.putFile.mock.calls[0]?.[0]).toBe(
      "https://bucket.s3.ap-south-1.amazonaws.com/release-uploads/u/Q-2.0.0.exe?X-Amz-Signature=s",
    );
    expect(calls.putFile.mock.calls[0]?.[1]).toEqual({
      "Content-Type": "application/octet-stream",
      "x-amz-checksum-sha256": "3q2+7w==",
    });
    expect(calls.putFile.mock.calls[0]?.[2]).toBe(chosen);
    expect(calls.attach).toHaveBeenCalledWith({
      version: "2.0.0",
      platform: "windows",
      fileName: "Q-2.0.0.exe",
      byteCount: chosen.size,
      sha256: SHA,
      codeSigned: false,
      minOs: "Windows 10 or 11, 64-bit",
      source: "upload",
      uploadKey: "release-uploads/0f8e2b4a-1c3d-4e5f-8a9b-0c1d2e3f4a5b/Q-2.0.0.exe",
    });
    expect(await screen.findByText("Q-2.0.0.exe is attached to 2.0.0.")).toBeVisible();
  });

  it("never attaches an upload the bucket refused", async () => {
    const calls = setup({ putFile: vi.fn(async () => 400) });

    await upload("Q-2.0.0.exe");

    expect(await screen.findByRole("alert")).toHaveTextContent("The bucket refused the upload");
    expect(calls.attach).not.toHaveBeenCalled();
  });

  it("refuses a file of the wrong type before reading or sending it", async () => {
    const calls = setup();

    await upload("Quantify-Terminal-2.0.0.dmg", "windows");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A Windows installer is a .exe file.",
    );
    expect(calls.digest).not.toHaveBeenCalled();
    expect(calls.startUpload).not.toHaveBeenCalled();
  });

  it("suggests the oldest system for the chosen platform", () => {
    setup();
    const form = screen
      .getByRole("button", { name: "Upload and attach" })
      .closest("form") as HTMLFormElement;
    fireEvent.change(within(form).getByLabelText("System"), { target: { value: "linux_deb" } });
    expect(within(form).getByLabelText("Oldest system it runs on")).toHaveValue(
      "Ubuntu 24.04 or Debian 13, 64-bit",
    );
  });

  it("shows a reader without releases:publish the list and nothing that changes it", () => {
    setup({ canPublish: false });

    expect(screen.getByRole("region", { name: "Installer files" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload and attach" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Fill the publish form/ })).toBeNull();
  });

  it("says when the list could not be read rather than showing none", () => {
    setup({ files: null });
    expect(screen.getByText(/The installer list could not be read/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Upload and attach" })).toBeNull();
  });
});
