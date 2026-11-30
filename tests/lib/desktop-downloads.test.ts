/**
 * The desktop download page's rules, apart from the page: which system the visitor is on,
 * which tiles are drawn and in what order, what is said about an installer that is not
 * code-signed, and how the release page fills its publish form from attached installers.
 *
 * What was missing: a paying customer had nowhere in the console to get the app. The page
 * must never show a download that is not there, so most of these are about absence.
 */
import {
  accountApiAdminReleaseFilesSchema,
  accountApiDownloadsSchema,
  type DesktopDownload,
  type ReleaseFile,
} from "@/lib/admin/account-api";
import {
  checksumCommand,
  detectFamily,
  downloadTiles,
  formatInstallerSize,
  installSteps,
  manifestPrefill,
  releaseFilesPublicBase,
  unsignedFamilies,
} from "@/lib/downloads/desktop";

const SHA = "a".repeat(64);

function platform(
  id: DesktopDownload["platform"],
  family: DesktopDownload["family"],
  available: boolean,
  extra: Partial<DesktopDownload> = {},
): DesktopDownload {
  return {
    platform: id,
    label: id,
    family,
    install_note: "note",
    available,
    ...(available
      ? {
          version: "1.4.0",
          released_at: "2026-12-01T10:00:00Z",
          file_name: `Quantify-Terminal-1.4.0.${id}`,
          byte_count: 274_529_096,
          sha256: SHA,
          min_os: "something",
          code_signed: false,
        }
      : {}),
    ...extra,
  };
}

const NONE = [
  platform("windows", "windows", false),
  platform("mac_arm64", "mac", false),
  platform("mac_x64", "mac", false),
  platform("linux_appimage", "linux", false),
  platform("linux_deb", "linux", false),
  platform("linux_rpm", "linux", false),
];

describe("the visitor's system", () => {
  it.each([
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
      "windows",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15",
      "mac",
    ],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36", "linux"],
    ["Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "linux"],
  ])("is read from the User-Agent: %s", (agent, family) => {
    expect(detectFamily(agent)).toBe(family);
  });

  it.each([
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15",
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36",
    "Mozilla/5.0 (X11; CrOS x86_64 16033.0.0) AppleWebKit/537.36 Chrome/131 Safari/537.36",
    "",
    null,
  ])("is none for a phone, a tablet, ChromeOS or nothing: %s", (agent) => {
    expect(detectFamily(agent)).toBeNull();
  });
});

describe("the tiles", () => {
  it("say there is nothing for a system rather than inventing a download", () => {
    const tiles = downloadTiles(NONE, null);
    expect(tiles.map((tile) => [tile.key, tile.download])).toEqual([
      ["windows", null],
      ["mac", null],
      ["linux", null],
    ]);
  });

  it("put the visitor's system first and mark it", () => {
    const tiles = downloadTiles(NONE, "linux");
    expect(tiles.map((tile) => tile.family)).toEqual(["linux", "windows", "mac"]);
    expect(tiles.map((tile) => tile.detected)).toEqual([true, false, false]);
  });

  it("draw Apple silicon and Intel only when both exist, and each Linux package that exists", () => {
    const platforms = [
      platform("windows", "windows", true),
      platform("mac_arm64", "mac", true),
      platform("mac_x64", "mac", false),
      platform("linux_appimage", "linux", true),
      platform("linux_deb", "linux", false),
      platform("linux_rpm", "linux", true),
    ];
    expect(downloadTiles(platforms, "mac").map((tile) => tile.key)).toEqual([
      "mac_arm64",
      "windows",
      "linux_appimage",
      "linux_rpm",
    ]);
    const both = platforms.map((item) =>
      item.platform === "mac_x64" ? platform("mac_x64", "mac", true) : item,
    );
    expect(
      downloadTiles(both, "mac")
        .map((tile) => tile.key)
        .slice(0, 2),
    ).toEqual(["mac_arm64", "mac_x64"]);
  });
});

describe("what is said about an installer", () => {
  it("gives sizes the way a download list does", () => {
    expect(formatInstallerSize(274_529_096)).toBe("275 MB");
    expect(formatInstallerSize(87_400_000)).toBe("87.4 MB");
    expect(formatInstallerSize(4_000)).toBe("4 KB");
    expect(formatInstallerSize(undefined)).toBe("Not available");
  });

  it("names the systems whose installer is not code-signed, and never Linux", () => {
    const platforms = [
      platform("windows", "windows", true, { code_signed: false }),
      platform("mac_arm64", "mac", true, { code_signed: true }),
      platform("linux_deb", "linux", true, { code_signed: false }),
    ];
    expect(unsignedFamilies(platforms)).toEqual(["windows"]);
    expect(unsignedFamilies(NONE)).toEqual([]);
  });

  it("says Windows installs per user with no administrator prompt, and macOS by dragging", () => {
    expect(installSteps("windows", null).join(" ")).toContain("no administrator prompt");
    expect(installSteps("mac", null).join(" ")).toContain(
      "Drag Quantify Terminal into the Applications folder",
    );
    const deb = platform("linux_deb", "linux", true, { file_name: "qt_1.4.0_amd64.deb" });
    expect(installSteps("linux", deb)[0]).toBe("Install it: sudo apt install ./qt_1.4.0_amd64.deb");
    expect(checksumCommand("windows", "Setup.exe")).toBe(
      "Get-FileHash .\\Setup.exe -Algorithm SHA256",
    );
  });
});

describe("the service's answers", () => {
  it("are read with fields added later, and without `access` from a service that never sent it", () => {
    const parsed = accountApiDownloadsSchema.parse({
      ok: true,
      correlation_id: "c-1",
      allowed: true,
      platforms: [{ ...platform("windows", "windows", true), arch: "x64" }],
      something_new: 1,
    });
    expect(parsed.access).toBeUndefined();
    expect(parsed.platforms[0]?.version).toBe("1.4.0");
  });

  it("refuse a platform the console does not know how to lay out", () => {
    expect(
      accountApiDownloadsSchema.safeParse({
        ok: true,
        correlation_id: "c-1",
        allowed: true,
        access: "paid",
        platforms: [{ ...platform("windows", "windows", true), platform: "android" }],
      }).success,
    ).toBe(false);
  });
});

describe("filling the publish form from attached installers", () => {
  const file = (
    platformId: ReleaseFile["platform"],
    extra: Partial<ReleaseFile> = {},
  ): ReleaseFile => ({
    version: "1.4.0",
    platform: platformId,
    file_name: `f-${platformId}`,
    object_key: `releases/1.4.0/${platformId}/f-${platformId}`,
    byte_count: 10,
    sha256: platformId === "windows" ? "1".repeat(64) : "2".repeat(64),
    code_signed: false,
    min_os: "x",
    attached_at: "2026-12-01T10:00:00Z",
    withdrawn: false,
    ...extra,
  });

  it("takes the checksums always and the addresses only when a public address is known", () => {
    const files = [file("windows"), file("mac_x64"), file("linux_rpm", { withdrawn: true })];
    const withoutBase = manifestPrefill(files, "1.4.0", null);
    expect(withoutBase).toEqual({
      version: "1.4.0",
      urls: {},
      checksums: { windows: "1".repeat(64), mac: "2".repeat(64) },
    });
    const withBase = manifestPrefill(files, "1.4.0", "https://updates.quantifyterminal.com/");
    expect(withBase?.urls).toEqual({
      windows_url: "https://updates.quantifyterminal.com/releases/1.4.0/windows/f-windows",
      mac_url: "https://updates.quantifyterminal.com/releases/1.4.0/mac_x64/f-mac_x64",
    });
    expect(manifestPrefill(files, "9.9.9", null)).toBeNull();
    expect(
      accountApiAdminReleaseFilesSchema.safeParse({
        ok: true,
        correlation_id: "c",
        files,
        current: { windows: "1.4.0" },
        platforms: [],
        max_byte_count: 1,
      }).success,
    ).toBe(true);
  });

  it("accepts only an https origin as the public address", () => {
    expect(
      releaseFilesPublicBase({ QT_RELEASE_FILES_PUBLIC_URL: "https://updates.example.com/" }),
    ).toBe("https://updates.example.com");
    expect(
      releaseFilesPublicBase({ QT_RELEASE_FILES_PUBLIC_URL: "http://updates.example.com" }),
    ).toBeNull();
    expect(
      releaseFilesPublicBase({ QT_RELEASE_FILES_PUBLIC_URL: "https://u:p@x.example.com" }),
    ).toBeNull();
    expect(releaseFilesPublicBase({})).toBeNull();
  });
});
