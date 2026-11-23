import "server-only";

import { AzureAuthClient } from "@/lib/azure-auth-client";
import { getAzureAuthConfig } from "@/lib/azure-auth-config";
import { isCredentialRejection } from "@/lib/auth/credential-errors";

/**
 * Build an Azure auth client that is completely isolated from the caller's session.
 *
 * Reauthentication has to prove the visitor knows their current password, and the
 * only way to do that is a password sign-in. Running that on the cookie-bound client
 * would overwrite the caller's session cookies. This client persists nothing and
 * writes no cookie, so nothing it issues is reachable after the request returns.
 */
export function createIsolatedAzureClient() {
  const config = getAzureAuthConfig();
  return new AzureAuthClient(config.apiUrl);
}

export type PasswordVerification = "verified" | "rejected" | "unavailable";

/**
 * Verify a current password without touching the caller's session.
 *
 * Returns "rejected" only when the provider positively rejects the credential, so
 * a transport failure can never be mistaken for a successful reauthentication.
 * The password is never logged, echoed, or returned.
 *
 * The check is a real sign-in, and the service opens a session for it that would stay
 * active for weeks: it showed in the person's Sessions list as one they never opened, and
 * a password change then counted it among the other sessions it signed out. So the
 * session is ended again (the service's sign-out revokes it) before the answer is given,
 * and before the caller acts on it. Ending it is best effort: a correct password is not
 * reported as a failure because the sign-out could not be sent. The sign-in and sign-out
 * still appear in the activity log; only a check on the service that opens no session at
 * all would avoid that.
 */
export async function verifyCurrentPassword(
  email: string,
  password: string,
): Promise<PasswordVerification> {
  let isolated: ReturnType<typeof createIsolatedAzureClient>;
  try {
    isolated = createIsolatedAzureClient();
  } catch {
    return "unavailable";
  }

  let opened: { accessToken: string | null; refreshToken: string | null } | null = null;
  try {
    const result = await isolated.signIn(email, password);
    if (result?.session) {
      opened = {
        accessToken: result.session.access_token || null,
        refreshToken: result.session.refresh_token || null,
      };
    }
    if (!result || !result.user) return "rejected";
    if (result.user.email?.toLowerCase() !== email) return "unavailable";
    return "verified";
  } catch (error) {
    return isCredentialRejection(error) ? "rejected" : "unavailable";
  } finally {
    if (opened && (opened.accessToken || opened.refreshToken)) {
      try {
        await isolated.signOut(opened.accessToken, opened.refreshToken);
      } catch {
        // Best effort: the row expires on its own, and the answer above is still right.
      }
    }
  }
}
