"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { registerCurrentAccountApiSession } from "@/lib/account/session-lifecycle";
import {
  isCredentialRejection,
  parseLoginFormData,
  type LoginActionState,
  type LoginChallengeActionState,
} from "@/lib/auth/login";
import { parseTotpCodeOnlyFormData } from "@/lib/auth/security-input";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";
import { verifyChallenge } from "@/lib/auth/turnstile";
import { rateLimitMessage, rateLimitWaitSeconds } from "@/lib/auth/rate-limit";

const AUTHENTICATION_ERROR: LoginActionState = {
  status: "error",
  message: "Unable to sign in with those credentials.",
  fieldErrors: { email: [], password: [], challenge: [] },
};

const SERVICE_ERROR: LoginActionState = {
  status: "error",
  message: "Secure sign-in is temporarily unavailable. Please try again.",
  fieldErrors: { email: [], password: [], challenge: [] },
};

/**
 * The service refused because too much has been tried, not because anything is broken.
 *
 * Says nothing about WHICH limit was reached: the service is careful not to, because "too many
 * attempts for this account" would confirm the account exists, and repeating it here would
 * undo that.
 */
function rateLimitedState(seconds: number): LoginActionState {
  return {
    status: "error",
    message: rateLimitMessage(seconds),
    fieldErrors: { email: [], password: [], challenge: [] },
  };
}

const CHALLENGE_SERVICE_ERROR: LoginChallengeActionState = {
  status: "error",
  message: "Two-factor verification is temporarily unavailable. Please try again.",
  fieldErrors: { code: [] },
};

export async function login(
  _previousState: LoginActionState,
  formData: FormData,
): Promise<LoginActionState> {
  const parsed = parseLoginFormData(formData);
  if (!parsed.success) return parsed.state;

  try {
    await requireSameOriginServerAction();
    // The challenge, checked with Cloudflare rather than merely collected. A no-op unless
    // both halves are configured, so a deployment that has not set them up is unaffected.
    const challenge = await verifyChallenge(parsed.data.captchaToken);
    if (!challenge.ok) {
      return {
        status: "error",
        message: challenge.message,
        fieldErrors: { email: [], password: [], challenge: [challenge.message] },
      };
    }

    const azure = await createServerAzureClient();
    const { data, error } = await azure.signInWithPassword(parsed.data.email, parsed.data.password);
    if (error) {
      // Checked before the credential branch. A 429 is not a rejected password, and telling
      // somebody their credentials are wrong when the service never looked at them sends them
      // to the reset form for a problem a minute of waiting solves.
      const wait = rateLimitWaitSeconds(error);
      if (wait !== null) return rateLimitedState(wait);
      return isCredentialRejection(error) ? AUTHENTICATION_ERROR : SERVICE_ERROR;
    }
    if (!data?.session) return SERVICE_ERROR;

    await registerCurrentAccountApiSession(azure);
  } catch (error) {
    const wait = rateLimitWaitSeconds(error);
    if (wait !== null) return rateLimitedState(wait);
    console.error("[LOGIN ERROR] Secure sign-in failed.");
    return SERVICE_ERROR;
  }

  revalidatePath("/", "layout");
  redirect(parsed.data.nextPath);
}

/**
 * Source-locked code step of a sign-in. The form parser is kept strict, but there is no
 * code to check against until the service has one, and `login` never asks for this step.
 * So it fails closed: every code is refused and nothing is redirected. It used to mark
 * the factor verified and redirect on any six digits, which the moment a sign-in started
 * asking for a code would have let every code through.
 */
export async function verifyLoginChallenge(
  _previousState: LoginChallengeActionState,
  formData: FormData,
): Promise<LoginChallengeActionState> {
  const submitted = parseTotpCodeOnlyFormData(formData);
  if (!submitted.success) {
    return { status: "error", message: null, fieldErrors: { code: submitted.fieldErrors.code } };
  }

  try {
    await requireSameOriginServerAction();
  } catch {
    return CHALLENGE_SERVICE_ERROR;
  }
  return CHALLENGE_SERVICE_ERROR;
}
