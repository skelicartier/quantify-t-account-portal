import { rateLimitWaitSeconds } from "@/lib/auth/rate-limit";
import { AzureAuthClient } from "@/lib/azure-auth-client";
import { getAzureAuthConfig } from "@/lib/azure-auth-config";

/**
 * Where the link in a "confirm your new email" message lands. Staff started the move from
 * the console; the account changes address only here, when the new address's holder opens
 * the link, and then the reader is told to sign in with the new address.
 */
export async function GET(request: Request): Promise<Response> {
  const tokens = new URL(request.url).searchParams.getAll("token");
  const token = tokens.length === 1 ? tokens[0]?.trim() : "";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://console.quantifyterminal.com";

  if (!token || token.length > 4_096) {
    return Response.redirect(
      new URL("/auth/confirmed?reason=invalid-email-change-link", siteUrl),
      303,
    );
  }

  try {
    const config = getAzureAuthConfig();
    await new AzureAuthClient(config.apiUrl).confirmEmailChange(token);
    return Response.redirect(new URL("/auth/confirmed?reason=email-changed", siteUrl), 303);
  } catch (error) {
    // As for the signup link: a refusal for too many links opened is not a dead link.
    if (rateLimitWaitSeconds(error) !== null) {
      return Response.redirect(new URL("/auth/confirmed?reason=too-many-attempts", siteUrl), 303);
    }
  }
  return Response.redirect(
    new URL("/auth/confirmed?reason=invalid-email-change-link", siteUrl),
    303,
  );
}
