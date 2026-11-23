"use server";

import { clearRecoveryAuthorization } from "@/lib/auth/recovery-authorization";
import { parseResetPasswordFormData, type ResetPasswordActionState } from "@/lib/auth/recovery";
import { rateLimitMessage, rateLimitWaitSeconds } from "@/lib/auth/rate-limit";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { AzureAuthClient, AzureAuthError } from "@/lib/azure-auth-client";
import { getAzureAuthConfig } from "@/lib/azure-auth-config";

const EMPTY_FIELD_ERRORS: ResetPasswordActionState["fieldErrors"] = {
  password: [],
  passwordConfirmation: [],
};

const INVALID_RECOVERY_STATE: ResetPasswordActionState = {
  status: "error",
  message: "This recovery link is invalid or has expired. Request a new recovery email.",
  fieldErrors: EMPTY_FIELD_ERRORS,
};

const SERVICE_ERROR_STATE: ResetPasswordActionState = {
  status: "error",
  message: "Secure password update is temporarily unavailable. Please try again.",
  fieldErrors: EMPTY_FIELD_ERRORS,
};

const SUCCESS_STATE: ResetPasswordActionState = {
  status: "success",
  message: "Password updated. You can now sign in with your new password.",
  fieldErrors: EMPTY_FIELD_ERRORS,
};

/**
 * The service's answer to a used, expired or forged recovery token: a 400. Its only other
 * 400 is a password shorter than its own minimum, which the console's stricter rule has
 * already refused, so a 400 here means the link. Matched by name as well as by class, the
 * way the rate-limit check does, because a second copy of the class can reach this module
 * from another bundle.
 */
function isRefusedRecoveryToken(error: unknown): boolean {
  const named =
    error instanceof AzureAuthError || (error instanceof Error && error.name === "AzureAuthError");
  return named && (error as { status?: unknown }).status === 400;
}

export async function resetPassword(
  _previousState: ResetPasswordActionState,
  formData: FormData,
): Promise<ResetPasswordActionState> {
  const parsed = parseResetPasswordFormData(formData);
  if (!parsed.success) return parsed.state;

  const rawToken = formData.get("token");
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!token || token.length > 4_096) {
    return INVALID_RECOVERY_STATE;
  }

  try {
    await requireSameOriginServerAction();
    const config = getAzureAuthConfig();
    const client = new AzureAuthClient(config.apiUrl);
    await client.resetPassword(token, parsed.data.password);
    await clearRecoveryAuthorization();
    return SUCCESS_STATE;
  } catch (error) {
    // Presenting a recovery token is limited per source: these are single-use secrets in a
    // URL, and the only reason to present many of them is to guess one. Somebody who has been
    // limited needs to know that waiting fixes it — told the service is unavailable, they
    // request another recovery email, which is the more expensive thing to be doing.
    const wait = rateLimitWaitSeconds(error);
    if (wait !== null) {
      return { status: "error", message: rateLimitMessage(wait), fieldErrors: EMPTY_FIELD_ERRORS };
    }
    // A dead link is told as one, so the person asks for a new email instead of retrying a
    // token that cannot work and spending the attempts budget on it.
    if (isRefusedRecoveryToken(error)) return INVALID_RECOVERY_STATE;
    return SERVICE_ERROR_STATE;
  }
}
