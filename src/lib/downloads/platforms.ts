/**
 * The desktop installer platforms, as the Account API names them
 * (account_api/desktop_downloads.PLATFORMS). Kept apart from the Account API client, which is
 * server-only, because the release page's upload form (a client component) lists them too.
 */
export const DESKTOP_PLATFORM_IDS = [
  "windows",
  "mac_arm64",
  "mac_x64",
  "linux_appimage",
  "linux_deb",
  "linux_rpm",
] as const;
export type DesktopPlatformId = (typeof DESKTOP_PLATFORM_IDS)[number];
