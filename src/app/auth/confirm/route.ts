import { desktopConnectReturnCookie, readDesktopConnectReturn } from "@/lib/auth/desktop-connect";
import {
  parsePlanIntent,
  planIntentCookie,
  planIntentEntries,
  readPlanIntentCookie,
} from "@/lib/auth/plan-intent";
import { rateLimitWaitSeconds } from "@/lib/auth/rate-limit";
import { AzureAuthClient } from "@/lib/azure-auth-client";
import { getAzureAuthConfig } from "@/lib/azure-auth-config";

/**
 * On to the "you're verified" page. What the visitor started from rides along and the
 * cookies that carried it are spent:
 * - a desktop handoff remembered at sign-up, as `next`, so the app can be connected right
 *   after they sign in;
 * - the plan chosen on the website, as its own allow-listed parameters, so sign-in can lead
 *   to it. It is taken from this link's own query when the link carries one (the Account API
 *   writes the `plan_intent` a sign-up sent into the link) and otherwise from the cookie set
 *   at sign-up.
 */
function confirmedRedirect(request: Request, destination: URL): Response {
  const cookieHeader = request.headers.get("cookie");
  const returnTo = readDesktopConnectReturn(cookieHeader);
  const fromCookie = readPlanIntentCookie(cookieHeader);
  const intent = parsePlanIntent(new URL(request.url).searchParams) ?? fromCookie;
  if (!returnTo && !intent) return Response.redirect(destination, 303);

  if (returnTo) destination.searchParams.set("next", returnTo);
  for (const [name, value] of planIntentEntries(intent)) destination.searchParams.set(name, value);
  const secure = destination.protocol === "https:";
  const headers = new Headers({ Location: destination.toString() });
  if (returnTo) headers.append("Set-Cookie", desktopConnectReturnCookie(null, { secure }));
  if (fromCookie) headers.append("Set-Cookie", planIntentCookie(null, { secure }));
  return new Response(null, { status: 303, headers });
}

export async function GET(request: Request): Promise<Response> {
  const tokens = new URL(request.url).searchParams.getAll("token");
  const token = tokens.length === 1 ? tokens[0]?.trim() : "";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://console.quantifyterminal.com";

  if (!token || token.length > 4_096) {
    return Response.redirect(new URL("/auth/confirmed?reason=invalid-confirm-link", siteUrl), 303);
  }

  try {
    const config = getAzureAuthConfig();
    await new AzureAuthClient(config.apiUrl).confirmEmail(token);
    return confirmedRedirect(request, new URL("/auth/confirmed", siteUrl));
  } catch (error) {
    // A refusal for presenting too many tokens is NOT an expired link, and must not be shown
    // as one: the invalid-link page tells the reader to go and get a new confirmation email,
    // which is the one action that makes their situation worse. Their link is probably fine
    // and waiting is all it needs.
    if (rateLimitWaitSeconds(error) !== null) {
      return Response.redirect(new URL("/auth/confirmed?reason=too-many-attempts", siteUrl), 303);
    }
  }

  // The same generic page for an expired, reused or forged token. A waiting desktop handoff
  // still rides along: a link opened a second time, or fetched first by a mail scanner, is
  // refused although the address is confirmed, and signing in from that page must still
  // reach the app.
  return confirmedRedirect(
    request,
    new URL("/auth/confirmed?reason=invalid-confirm-link", siteUrl),
  );
}
