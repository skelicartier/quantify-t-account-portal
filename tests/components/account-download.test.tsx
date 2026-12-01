/**
 * /account/download: the desktop app for the account's own system.
 *
 * What was missing: nothing in the console let a paying or trial customer download the app.
 * The page must lock for an account with no plan, say plainly when nothing is published, say
 * when an installer is not code-signed yet and how to open it anyway, put the visitor's own
 * system first, and hand the browser the service's link and nothing else.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { AccountDownload } from "@/components/account/account-download";
import type { DownloadLinkState } from "@/app/account/download/actions";
import type { AccountApiDownloads, DesktopDownload } from "@/lib/admin/account-api";

const SHA = "c0ffee".padEnd(64, "0");

function item(
  id: DesktopDownload["platform"],
  family: DesktopDownload["family"],
  label: string,
  extra: Partial<DesktopDownload> | null = {},
): DesktopDownload {
  const base = {
    platform: id,
    label,
    family,
    install_note: `${label} note`,
    available: extra !== null,
  };
  if (extra === null) return base;
  return {
    ...base,
    version: "1.4.0",
    released_at: "2026-12-01T10:00:00Z",
    file_name: `Quantify-Terminal-1.4.0-${id}`,
    byte_count: 274_529_096,
    sha256: SHA,
    min_os: `${label} min`,
    code_signed: false,
    ...extra,
  };
}

function downloads(overrides: Partial<AccountApiDownloads> = {}): AccountApiDownloads {
  return {
    ok: true,
    correlation_id: "c-1",
    access: "paid",
    allowed: true,
    link_ttl_seconds: 600,
    platforms: [
      item("windows", "windows", "Windows"),
      item("mac_arm64", "mac", "macOS (Apple silicon)"),
      item("mac_x64", "mac", "macOS (Intel)", null),
      item("linux_appimage", "linux", "Linux (AppImage)", null),
      item("linux_deb", "linux", "Linux (.deb)", null),
      item("linux_rpm", "linux", "Linux (.rpm)", null),
    ],
    ...overrides,
  };
}

const idle = vi.fn(async (): Promise<DownloadLinkState> => ({ status: "idle" }));

function show(props: Partial<Parameters<typeof AccountDownload>[0]> = {}) {
  return render(
    <AccountDownload
      view={{ status: "ready", downloads: downloads() }}
      detected={null}
      requestLink={idle}
      {...props}
    />,
  );
}

describe("AccountDownload", () => {
  it("shows each published installer with its version, size, SHA-256 and a download button", () => {
    show();

    const windows = screen.getByRole("article", { name: "Windows" });
    expect(within(windows).getByText("1.4.0")).toBeVisible();
    expect(within(windows).getByText("275 MB")).toBeVisible();
    expect(within(windows).getByText(SHA)).toBeVisible();
    expect(within(windows).getByRole("button", { name: "Copy SHA-256" })).toBeEnabled();
    expect(within(windows).getByRole("button", { name: "Download" })).toBeEnabled();
    expect(within(windows).getByText("Runs on Windows min.")).toBeVisible();
  });

  it("says when nothing is published for a system, and offers no download for it", () => {
    show();

    const linux = screen.getByRole("article", { name: "Linux" });
    expect(within(linux).getByText("No Linux installer has been published yet.")).toBeVisible();
    expect(within(linux).queryByRole("button")).toBeNull();
    // Intel was not published, so it has no tile of its own.
    expect(screen.queryByRole("article", { name: "macOS (Intel)" })).toBeNull();
  });

  it("locks for an account with no plan and sends it to choose one", () => {
    show({ view: { status: "ready", downloads: downloads({ access: "none", allowed: false }) } });

    const callout = screen
      .getByText("Choose a plan to download")
      .closest(".callout") as HTMLElement;
    expect(within(callout).getByRole("link", { name: "Choose a plan" })).toHaveAttribute(
      "href",
      "/account/subscription",
    );
    for (const button of screen.getAllByRole("button", { name: "Download" })) {
      expect(button).toBeDisabled();
    }
    expect(screen.queryByRole("heading", { name: "Installing" })).toBeNull();
  });

  it("says honestly when an installer is not code-signed, and how to open it anyway", () => {
    show();

    expect(screen.getByText("Not code-signed yet")).toBeVisible();
    expect(screen.getByText(/Windows and macOS may warn/)).toBeVisible();
    expect(screen.getByText(/Choose More info, then Run anyway/)).toBeVisible();
    expect(screen.getByText(/choose Open, then Open again/)).toBeVisible();
  });

  it("says nothing about signing once the installers are signed", () => {
    show({
      view: {
        status: "ready",
        downloads: downloads({
          platforms: [
            item("windows", "windows", "Windows", { code_signed: true }),
            item("mac_arm64", "mac", "macOS (Apple silicon)", { code_signed: true }),
          ],
        }),
      },
    });

    expect(screen.queryByText("Not code-signed yet")).toBeNull();
    expect(screen.queryByText(/Run anyway/)).toBeNull();
  });

  it("puts the visitor's system first and marks it", () => {
    show({ detected: "mac" });

    // Each installer is a row (an article named by its heading), the visitor's own first.
    const titles = screen
      .getAllByRole("article")
      .filter((article) => article.classList.contains("download-row"))
      .map((article) => article.querySelector("h3")?.textContent);
    expect(titles.slice(0, 3)).toEqual(["macOS (Apple silicon)Your system", "Windows", "Linux"]);
  });

  it("gives the Windows and macOS install steps", () => {
    show();

    const install = screen.getByRole("region", { name: "Installing" });
    expect(within(install).getByText(/with no administrator prompt/)).toBeVisible();
    expect(
      within(install).getByText("Drag Quantify Terminal into the Applications folder."),
    ).toBeVisible();
  });

  it("sends the browser to the link the service made, and says a refusal plainly", async () => {
    const navigate = vi.fn();
    const requestLink = vi
      .fn<(state: DownloadLinkState, data: FormData) => Promise<DownloadLinkState>>()
      .mockResolvedValueOnce({
        status: "ready",
        url: "https://bucket.s3.ap-south-1.amazonaws.com/releases/1.4.0/windows/Q.exe?X-Amz-Signature=x",
        fileName: "Q.exe",
        platform: "windows",
      })
      .mockResolvedValueOnce({
        status: "error",
        message: "Too many downloads in the last hour. Try again later.",
      });
    show({ requestLink, navigate });

    const windows = screen.getByRole("article", { name: "Windows" });
    await act(async () => {
      fireEvent.click(within(windows).getByRole("button", { name: "Download" }));
    });
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        "https://bucket.s3.ap-south-1.amazonaws.com/releases/1.4.0/windows/Q.exe?X-Amz-Signature=x",
      ),
    );
    expect(requestLink.mock.calls[0]?.[1].get("platform")).toBe("windows");

    await act(async () => {
      fireEvent.click(within(windows).getByRole("button", { name: "Download" }));
    });
    expect(await within(windows).findByRole("alert")).toHaveTextContent(
      "Too many downloads in the last hour. Try again later.",
    );
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("says when the service has no downloads yet, and when it could not be reached", () => {
    const { unmount } = show({ view: { status: "not-offered" } });
    expect(screen.getByText("Downloads are not available yet")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    unmount();

    show({ view: { status: "unavailable" } });
    expect(screen.getByText("Downloads could not be loaded")).toBeVisible();
  });
});
