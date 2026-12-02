"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import {
  DESKTOP_CONNECT_RETURN_COOKIE,
  readDesktopConnectReturn,
} from "@/lib/auth/desktop-connect";
import {
  parsePlanIntent,
  PLAN_INTENT_COOKIE,
  PLAN_INTENT_PARAMS,
  planIntentEntries,
  readPlanIntentCookie,
} from "@/lib/auth/plan-intent";
import { rateLimitWaitSeconds } from "@/lib/auth/rate-limit";
import { AzureAuthClient } from "@/lib/azure-auth-client";
import { getAzureAuthConfig } from "@/lib/azure-auth-config";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";

const CONFIRMED_PATH = "/auth/confirmed";
const INVALID_LINK = "invalid-confirm-link";

function siteUrl(): URL {
  return new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://console.quantifyterminal.com");
}

/**
 * The press on "Confirm my email". The confirmation link only opens a page: since sign-up is
 * approved once the address is confirmed, a link that confirmed when it was fetched let a mail
 * gateway's scanner approve an account somebody else had registered in this person's name.
 * Only this origin-checked post spends the token.
 *
 * On to the "you're verified" page. What the visitor started from rides along and the cookies
 * that carried it are spent:
 * - a desktop handoff remembered at sign-up, as `next`, so the app can be connected right
 *   after they sign in; it rides along on a refused token too, because a link used twice is
 *   refused although the address is confirmed, and signing in must still reach the app;
 * - the plan chosen on the website, as its own allow-listed parameters. It is taken from the
 *   link's own query (which the page keeps as fields of the form) when it carries one, and
 *   otherwise from the cookie set at sign-up.
 * A refusal that only asks to wait keeps both cookies: the link still works.
 */
export async function confirmEmailAddress(formData: FormData): Promise<void> {
  const site = siteUrl();
  try {
    await requireSameOriginServerAction();
  } catch {
    // Posted from somewhere else: nothing is spent, and the page says nothing about why.
    redirect(`${CONFIRMED_PATH}?reason=${INVALID_LINK}`);
  }

  const tokens = formData.getAll("token");
  const token = tokens.length === 1 && typeof tokens[0] === "string" ? tokens[0].trim() : "";

  let outcome: "confirmed" | "refused" | "throttled" = "refused";
  // A malformed post gets the same generic page as an expired or forged token.
  if (token && !(token.length > 4_096)) {
    try {
      const config = getAzureAuthConfig();
      await new AzureAuthClient(config.apiUrl).confirmEmail(token);
      outcome = "confirmed";
    } catch (error) {
      // A refusal for presenting too many tokens is NOT an expired link, and must not be shown
      // as one: the invalid-link page tells the reader to get a new confirmation email, which
      // is the one action that makes their situation worse. Their link is probably fine.
      if (rateLimitWaitSeconds(error) !== null) outcome = "throttled";
    }
  }

  if (outcome === "throttled") redirect(`${CONFIRMED_PATH}?reason=too-many-attempts`);

  const destination = new URL(CONFIRMED_PATH, site);
  if (outcome === "refused") destination.searchParams.set("reason", INVALID_LINK);

  const cookieHeader = (await headers()).get("cookie");
  const returnTo = readDesktopConnectReturn(cookieHeader);
  const fromCookie = readPlanIntentCookie(cookieHeader);
  const intent = parsePlanIntent(new URLSearchParams(planFields(formData))) ?? fromCookie;

  if (returnTo) destination.searchParams.set("next", returnTo);
  for (const [name, value] of planIntentEntries(intent)) destination.searchParams.set(name, value);

  const spent = {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: site.protocol === "https:",
  };
  const jar = await cookies();
  if (returnTo) jar.set(DESKTOP_CONNECT_RETURN_COOKIE, "", spent);
  if (fromCookie) jar.set(PLAN_INTENT_COOKIE, "", spent);

  redirect(`${destination.pathname}${destination.search}`);
}

/** The form's plan fields only, as strings: the token and anything else stay out. */
function planFields(formData: FormData): Array<[string, string]> {
  const fields: Array<[string, string]> = [];
  for (const name of PLAN_INTENT_PARAMS) {
    for (const value of formData.getAll(name)) {
      if (typeof value === "string") fields.push([name, value]);
    }
  }
  return fields;
}
