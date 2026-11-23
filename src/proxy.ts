import { NextResponse, type NextRequest } from "next/server";

import { refuseAdminRequest, tokenCanEnterAdmin } from "@/lib/auth/admin-entry-gate";
import { devAutologinPersona } from "@/lib/auth/dev-bypass";
import {
  buildLoginRedirectUrl,
  isProtectedAdminPath,
  isProtectedPortalPath,
  RETURN_PATH_HEADER,
  returnPathFor,
} from "@/lib/auth/route-policy";
import { getAzureAuthConfig } from "@/lib/azure-auth-config";
import { copyResponseCookies, updateSession } from "@/lib/supabase/update-session";

export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (!isProtectedPortalPath(request.nextUrl.pathname)) return NextResponse.next();

  try {
    // The page learns which address was asked for, so a session sent to the passkey door
    // comes back to it rather than to the overview.
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(RETURN_PATH_HEADER, returnPathFor(request.nextUrl));
    const { response, user } = await updateSession(request, requestHeaders);
    if (user) {
      // Everything under /admin is asked for once, here, before any of it renders: an
      // account without the admin entry capability gets nothing of the admin area.
      if (isProtectedAdminPath(request.nextUrl.pathname)) {
        const config = getAzureAuthConfig();
        const token =
          response.cookies.get(config.cookieName)?.value ||
          request.cookies.get(config.cookieName)?.value;
        if (!(await tokenCanEnterAdmin(config.apiUrl, token))) {
          return copyResponseCookies(response, refuseAdminRequest(request));
        }
      }
      return response;
    }

    if (devAutologinPersona()) {
      // Development only: straight in as the configured persona, back to this page.
      const target = new URL("/dev/signin", request.nextUrl.origin);
      target.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
      return copyResponseCookies(response, NextResponse.redirect(target));
    }
    const redirectResponse = NextResponse.redirect(buildLoginRedirectUrl(request.nextUrl));
    return copyResponseCookies(response, redirectResponse);
  } catch (e) {
    console.error("[PROXY ERROR]", e instanceof Error ? e.message : String(e));
    return NextResponse.redirect(buildLoginRedirectUrl(request.nextUrl));
  }
}

export const config = {
  matcher: ["/account/:path*", "/admin/:path*", "/connect/:path*", "/passkey/:path*"],
};
