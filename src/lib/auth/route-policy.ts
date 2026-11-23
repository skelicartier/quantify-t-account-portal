import { isDesktopConnectPath } from "@/lib/auth/desktop-connect";

export function isProtectedAccountPath(pathname: string): boolean {
  return pathname === "/account" || pathname.startsWith("/account/");
}

export function isProtectedAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/** The page a signed-in session confirms its passkey on. It needs the session to exist. */
export function isPasskeyChallengePath(pathname: string): boolean {
  return pathname === "/passkey" || pathname.startsWith("/passkey/");
}

/** Paths that require a session: the console itself, its passkey door and the desktop handoff page. */
export function isProtectedPortalPath(pathname: string): boolean {
  return (
    isProtectedAccountPath(pathname) ||
    isProtectedAdminPath(pathname) ||
    isPasskeyChallengePath(pathname) ||
    isDesktopConnectPath(pathname)
  );
}

/**
 * The request header the proxy sets to the address the browser asked for, so the passkey
 * door can send the session back there. Always the proxy's own value: one the browser sends
 * under this name is replaced, and the page treats it as a `next` to sanitise, never as
 * anything to trust.
 */
export const RETURN_PATH_HEADER = "x-qt-return-path";

/** The page asked for, without the router's own cache-busting `_rsc` marker. */
export function returnPathFor(requestUrl: URL): string {
  const search = new URLSearchParams(requestUrl.search);
  search.delete("_rsc");
  const query = search.toString();
  return query ? `${requestUrl.pathname}?${query}` : requestUrl.pathname;
}

export function buildLoginRedirectUrl(requestUrl: URL): URL {
  const destination = new URL("/login", requestUrl.origin);
  if (isProtectedPortalPath(requestUrl.pathname)) {
    destination.searchParams.set("next", `${requestUrl.pathname}${requestUrl.search}`);
  }
  return destination;
}
