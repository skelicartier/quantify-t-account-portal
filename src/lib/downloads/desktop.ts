import type { DesktopDownload, DesktopPlatformId, ReleaseFile } from "@/lib/admin/account-api";

/**
 * What the download page and the release page need to say about the desktop installers,
 * kept apart from the components so it can be tested on its own.
 *
 * The rule the page keeps: it never shows a download that is not there. A system with no
 * installer gets one tile saying so; a system with several (Apple silicon and Intel, or the
 * three Linux packages) gets a tile for each one that exists and none for those that do not.
 */

export type SystemFamily = "windows" | "mac" | "linux";

export const FAMILY_ORDER: readonly SystemFamily[] = ["windows", "mac", "linux"];

export const FAMILY_LABEL: Record<SystemFamily, string> = {
  windows: "Windows",
  mac: "macOS",
  linux: "Linux",
};

/**
 * The visitor's system from the browser's User-Agent, or null for a phone, a tablet or
 * anything unrecognised. Only used to put that system's tile first, never to hide another.
 */
export function detectFamily(userAgent: string | null | undefined): SystemFamily | null {
  const agent = String(userAgent ?? "");
  if (/iPhone|iPad|iPod|Android|Windows Phone/iu.test(agent)) return null;
  if (/Windows NT|Win64|WOW64/iu.test(agent)) return "windows";
  if (/Macintosh|Mac OS X/iu.test(agent)) return "mac";
  if (/X11|Linux/iu.test(agent) && !/CrOS/iu.test(agent)) return "linux";
  return null;
}

export type DownloadTile = {
  key: string;
  family: SystemFamily;
  /** The installer, or null when nothing is published for this system yet. */
  download: DesktopDownload | null;
  detected: boolean;
};

/** The tiles in order: the visitor's own system first, then Windows, macOS, Linux. */
export function downloadTiles(
  platforms: readonly DesktopDownload[],
  detected: SystemFamily | null,
): DownloadTile[] {
  const order = detected
    ? [detected, ...FAMILY_ORDER.filter((family) => family !== detected)]
    : [...FAMILY_ORDER];
  const tiles: DownloadTile[] = [];
  for (const family of order) {
    const available = platforms.filter((item) => item.family === family && item.available);
    if (available.length === 0) {
      tiles.push({ key: family, family, download: null, detected: family === detected });
      continue;
    }
    for (const download of available) {
      tiles.push({ key: download.platform, family, download, detected: family === detected });
    }
  }
  return tiles;
}

/** Megabytes as Finder and Explorer's download list count them (1,000,000 bytes). */
export function formatInstallerSize(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "Not available";
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  const megabytes = bytes / 1_000_000;
  return `${megabytes >= 100 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
}

/** The systems with an installer on offer that is not code-signed, where that matters. */
export function unsignedFamilies(platforms: readonly DesktopDownload[]): SystemFamily[] {
  return FAMILY_ORDER.filter(
    (family) =>
      family !== "linux" &&
      platforms.some(
        (item) => item.family === family && item.available && item.code_signed !== true,
      ),
  );
}

/** How to open an installer the operating system has not yet been shown a signature for. */
export const UNSIGNED_STEPS: Record<"windows" | "mac", string> = {
  windows:
    "Windows SmartScreen may say it protected your PC. Choose More info, then Run anyway. It says this because the installer is not code-signed yet, not because anything is wrong with it.",
  mac: "macOS may say it cannot check the app for malicious software. In Applications, Control-click Quantify Terminal, choose Open, then Open again; on newer macOS, open System Settings, Privacy & Security, and choose Open Anyway.",
};

export function installSteps(family: SystemFamily, download: DesktopDownload | null): string[] {
  const name = download?.file_name ?? "the installer";
  if (family === "windows") {
    return [
      `Run ${name}.`,
      "It installs for you alone, in your own user folder, with no administrator prompt.",
      "Open Quantify Terminal from the Start menu and sign in with this account.",
    ];
  }
  if (family === "mac") {
    return [
      `Open ${name}.`,
      "Drag Quantify Terminal into the Applications folder.",
      "Open Quantify Terminal from Applications and sign in with this account.",
    ];
  }
  if (download?.platform === "linux_deb") {
    return [
      `Install it: sudo apt install ./${name}`,
      "Open Quantify Terminal from your applications menu and sign in.",
    ];
  }
  if (download?.platform === "linux_rpm") {
    return [
      `Install it: sudo dnf install ./${name}`,
      "Open Quantify Terminal from your applications menu and sign in.",
    ];
  }
  return [
    `Make it executable: chmod +x ${name}`,
    `Run it: ./${name}`,
    "Sign in with this account. Nothing is installed system-wide.",
  ];
}

/** The command that prints a file's SHA-256 on each system, to compare with the one shown. */
export function checksumCommand(family: SystemFamily, fileName: string): string {
  if (family === "windows") return `Get-FileHash .\\${fileName} -Algorithm SHA256`;
  if (family === "mac") return `shasum -a 256 ${fileName}`;
  return `sha256sum ${fileName}`;
}

// ----------------------------------------------------------------------- the release page

export const PLATFORM_LABEL: Record<DesktopPlatformId, string> = {
  windows: "Windows",
  mac_arm64: "macOS (Apple silicon)",
  mac_x64: "macOS (Intel)",
  linux_appimage: "Linux (AppImage)",
  linux_deb: "Linux (.deb)",
  linux_rpm: "Linux (.rpm)",
};

export const PLATFORM_EXTENSION: Record<DesktopPlatformId, string> = {
  windows: ".exe",
  mac_arm64: ".dmg",
  mac_x64: ".dmg",
  linux_appimage: ".AppImage",
  linux_deb: ".deb",
  linux_rpm: ".rpm",
};

/**
 * What the upload form suggests as the oldest system, for the uploader to confirm. They are
 * what the CI builds give (a python.org Python on macOS 14 runners, Ubuntu 24.04 runners);
 * a build made elsewhere can need more, and the uploader states what it actually needs.
 */
export const MIN_OS_DEFAULTS: Record<DesktopPlatformId, string> = {
  windows: "Windows 10 or 11, 64-bit",
  mac_arm64: "macOS 14 Sonoma or later",
  mac_x64: "macOS 14 Sonoma or later",
  linux_appimage: "64-bit Linux with glibc 2.39 (Ubuntu 24.04) or later",
  linux_deb: "Ubuntu 24.04 or Debian 13, 64-bit",
  linux_rpm: "Fedora 40 or later, 64-bit",
};

/** Which manifest fields each installer fills. The manifest has one macOS image. */
const MANIFEST_FIELDS: Partial<Record<DesktopPlatformId, { url: string; checksum: string }>> = {
  windows: { url: "windows_url", checksum: "windows" },
  mac_arm64: { url: "mac_url", checksum: "mac" },
  linux_appimage: { url: "linux_appimage_url", checksum: "linux_appimage" },
  linux_deb: { url: "linux_deb_url", checksum: "linux_deb" },
  linux_rpm: { url: "linux_rpm_url", checksum: "linux_rpm" },
};

export type ManifestPrefill = {
  version: string;
  urls: Record<string, string>;
  checksums: Record<string, string>;
};

/**
 * The publish form's installer fields for one version, from the files attached to it.
 *
 * The checksums always come across. An address comes across only when the public address of
 * the installers is known (`QT_RELEASE_FILES_PUBLIC_URL`, the updates domain): an installed
 * desktop downloads its update from that address without signing in, and a bucket address it
 * cannot read would strand every machine that took the release.
 */
export function manifestPrefill(
  files: readonly ReleaseFile[],
  version: string,
  publicBase: string | null,
): ManifestPrefill | null {
  const chosen = files.filter((file) => file.version === version && !file.withdrawn);
  if (chosen.length === 0) return null;
  const byPlatform = new Map(chosen.map((file) => [file.platform, file]));
  // An Intel-only build still fills the one macOS field rather than leaving it empty.
  if (!byPlatform.has("mac_arm64") && byPlatform.has("mac_x64")) {
    byPlatform.set("mac_arm64", byPlatform.get("mac_x64") as ReleaseFile);
  }
  const base = publicBase ? publicBase.replace(/\/+$/u, "") : "";
  const urls: Record<string, string> = {};
  const checksums: Record<string, string> = {};
  for (const [platform, file] of byPlatform) {
    const fields = MANIFEST_FIELDS[platform];
    if (!fields) continue;
    checksums[fields.checksum] = file.sha256;
    if (base) {
      urls[fields.url] = `${base}/${file.object_key.split("/").map(encodeURIComponent).join("/")}`;
    }
  }
  return { version, urls, checksums };
}

/** `QT_RELEASE_FILES_PUBLIC_URL` when it is an https origin, else null. */
export function releaseFilesPublicBase(
  environment: Readonly<Partial<Record<string, string>>> = process.env,
): string | null {
  const raw = String(environment.QT_RELEASE_FILES_PUBLIC_URL ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
      return null;
    }
    return url.toString().replace(/\/+$/u, "");
  } catch {
    return null;
  }
}
