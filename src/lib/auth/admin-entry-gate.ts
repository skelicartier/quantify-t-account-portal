import { NextResponse, type NextRequest } from "next/server";

/**
 * The one door to everything under /admin.
 *
 * The proxy asks this before any admin page, nested page, route handler or action is run,
 * so a page added later is covered without remembering anything. An account that does not
 * hold the admin entry capability gets nothing of the admin area: a page request is sent to
 * its own account, anything else is answered as an unknown address is. No admin title,
 * breadcrumb, description or link is drawn, because nothing under /admin renders at all.
 *
 * The pages and actions keep their own hard gates; this is in front of them, not instead.
 */

/** The capability that opens the admin area (the same one `hasAdminPortalAccess` reads). */
export const ADMIN_ENTRY_CAPABILITY = "account:read-any";

/** Where a page request for the admin area goes when the account may not enter it. */
export const ADMIN_REFUSED_REDIRECT = "/account";

type Fetcher = (input: URL, init: RequestInit) => Promise<Response>;

/**
 * Whether the account behind this token may enter the admin area, asked of the service's
 * `me`. Any failure (no token, an outage, an answer that is not the expected shape) is a
 * no: the admin area is never drawn for an account the service has not vouched for.
 */
export async function tokenCanEnterAdmin(
  apiUrl: string,
  accessToken: string | undefined,
  fetcher: Fetcher = fetch,
): Promise<boolean> {
  const token = accessToken?.trim();
  if (!token) return false;
  try {
    const url = new URL(`${apiUrl.replace(/\/+$/u, "")}/me`);
    const response = await fetcher(url, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    const capabilities =
      body && typeof body === "object" ? (body as { capabilities?: unknown }).capabilities : null;
    return Array.isArray(capabilities) && capabilities.includes(ADMIN_ENTRY_CAPABILITY);
  } catch {
    return false;
  }
}

/**
 * The route handlers under /admin (each a `route.ts`). The proxy cannot tell a page's flight
 * request from a handler's fetch (Next strips the flight headers before the proxy sees them),
 * so the handlers are named here; a test walks `src/app/admin` and fails if one is missing.
 * One that was missed would still get nothing: it would be sent to the account like a page.
 */
export const ADMIN_ROUTE_HANDLERS: readonly string[] = [
  "/admin/users/export",
  "/admin/users/search",
];

/** A browser asking for a page (a document load or a client-side navigation), not data. */
export function isPageRequest(request: NextRequest): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (request.headers.has("next-action")) return false;
  const path = request.nextUrl.pathname.replace(/\/+$/u, "");
  return !ADMIN_ROUTE_HANDLERS.includes(path);
}

/**
 * The answer for an account that may not enter: its own account for a page, a plain not
 * found for a route handler or an action, exactly as an address that does not exist.
 */
export function refuseAdminRequest(request: NextRequest): NextResponse {
  if (isPageRequest(request)) {
    return NextResponse.redirect(new URL(ADMIN_REFUSED_REDIRECT, request.nextUrl.origin));
  }
  return new NextResponse("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
