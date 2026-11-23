"use server";

import { cookies } from "next/headers";

import {
  DESKTOP_CONNECT_RETURN_COOKIE,
  DESKTOP_CONNECT_RETURN_MAX_AGE_SECONDS,
  desktopConnectNextPath,
} from "@/lib/auth/desktop-connect";
import { accessHoldOf, normaliseAccessStatus } from "@/lib/account/access";
import { createSignupConsentMetadata } from "@/lib/auth/consent";
import {
  PLAN_INTENT_COOKIE,
  PLAN_INTENT_MAX_AGE_SECONDS,
  parsePlanIntent,
  planIntentBody,
  planIntentCookieValue,
  type PlanIntent,
} from "@/lib/auth/plan-intent";
import { parseSignupFormData, type SignupActionState } from "@/lib/auth/signup";
import { rateLimitMessage, rateLimitWaitSeconds } from "@/lib/auth/rate-limit";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";
import { verifyChallenge } from "@/lib/auth/turnstile";

const EMPTY_FIELD_ERRORS: SignupActionState["fieldErrors"] = {
  fullName: [],
  email: [],
  password: [],
  passwordConfirmation: [],
  legalConsent: [],
  challenge: [],
};

const ACCEPTED_SIGNUP_STATE: SignupActionState = {
  status: "accepted",
  message: "Account created. Check your email to confirm your address.",
  fieldErrors: EMPTY_FIELD_ERRORS,
};

const SERVICE_ERROR_STATE: SignupActionState = {
  status: "error",
  message: "Secure registration is temporarily unavailable. Please try again.",
  fieldErrors: EMPTY_FIELD_ERRORS,
};

/**
 * Registration is limited per source, because every signup sends a confirmation email and the
 * Brevo quota is shared with every other transactional message in the product. Being told to
 * wait is the honest answer; "temporarily unavailable" would send somebody who wants an account
 * away believing the product is broken.
 */
function rateLimitedState(seconds: number): SignupActionState {
  return {
    status: "error",
    message: rateLimitMessage(seconds),
    fieldErrors: EMPTY_FIELD_ERRORS,
  };
}

/**
 * The API says the address already has an account (`account_exists`). Say so — the
 * form offers sign-in and reset — and, for an account that was never verified, whether
 * a fresh confirmation link just went out.
 */
function existingAccountState(error: unknown): SignupActionState | null {
  const record = error && typeof error === "object" ? (error as Record<string, unknown>) : null;
  if (record?.code !== "account_exists") return null;
  const details =
    record.details && typeof record.details === "object"
      ? (record.details as Record<string, unknown>)
      : {};
  const confirmed = details.confirmed !== false;
  const confirmationResent = details.confirmation_resent === true;
  let message = "An account with this email address already exists.";
  if (!confirmed) {
    message = confirmationResent
      ? "This email is already registered but not yet verified. We've sent you a new confirmation link — check your inbox."
      : // The service sends a new link only when sign-up is submitted again, a few times an
        // hour; signing in does not send one.
        "This email is already registered but not yet verified, and a confirmation link went to it recently. Check your inbox, or submit this form again in an hour for a new link.";
  }
  return {
    status: "exists",
    message,
    fieldErrors: EMPTY_FIELD_ERRORS,
    account: { confirmed, confirmationResent },
  };
}

/**
 * Lets /auth/confirm send the visitor back to the waiting desktop app once the email is
 * confirmed. The confirmation link itself is built by the Account API, so the handoff
 * travels in a short-lived cookie in the browser the app opened.
 */
async function rememberDesktopConnectReturn(nextPath: string): Promise<void> {
  try {
    const store = await cookies();
    store.set(DESKTOP_CONNECT_RETURN_COOKIE, nextPath, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: DESKTOP_CONNECT_RETURN_MAX_AGE_SECONDS,
    });
  } catch {
    // The account exists either way; the visitor can restart the handoff from the app.
  }
}

/**
 * Lets /auth/confirm carry the plan chosen on the website on to sign-in and the first-run
 * page in this browser. The Account API also writes the choice into the confirmation link
 * (sent as `plan_intent` above), which is what carries it to another device; this
 * short-lived cookie, already checked against the allow-lists and rebuilt from them, covers a
 * service that does not yet do that.
 */
async function rememberPlanIntent(intent: PlanIntent): Promise<void> {
  const value = planIntentCookieValue(intent);
  if (!value) return;
  try {
    const store = await cookies();
    store.set(PLAN_INTENT_COOKIE, value, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: PLAN_INTENT_MAX_AGE_SECONDS,
    });
  } catch {
    // The account exists either way; the plan can still be chosen after sign-in.
  }
}

export async function signup(
  _previousState: SignupActionState,
  formData: FormData,
): Promise<SignupActionState> {
  const parsed = parseSignupFormData(formData);
  if (!parsed.success) return parsed.state;
  const returnTo = desktopConnectNextPath(formData.get("next"));
  const intent = parsePlanIntent(formData);

  try {
    await requireSameOriginServerAction();
    // The challenge, checked with Cloudflare rather than merely collected. A no-op unless
    // both halves are configured, so a deployment that has not set them up is unaffected.
    const challenge = await verifyChallenge(parsed.data.captchaToken);
    if (!challenge.ok) {
      return {
        status: "error",
        message: challenge.message,
        fieldErrors: { ...EMPTY_FIELD_ERRORS, challenge: [challenge.message] },
      };
    }

    const azure = await createServerAzureClient();
    const signupArguments = [
      parsed.data.email,
      parsed.data.password,
      parsed.data.firstName,
      parsed.data.lastName,
      // Which terms and privacy versions this page showed. Recorded with the signup, because
      // a record that somebody consented, without what they consented to, is not a record.
      createSignupConsentMetadata(),
    ] as const;
    // The plan chosen on the website goes to the service too, which writes it into the
    // confirmation link; the cookie below is kept for a link opened in this same browser
    // against a service that does not carry it yet.
    const result = intent
      ? await azure.signUp(...signupArguments, planIntentBody(intent))
      : await azure.signUp(...signupArguments);

    if (result.error) {
      const wait = rateLimitWaitSeconds(result.error);
      if (wait !== null) return rateLimitedState(wait);
      const existing = existingAccountState(result.error);
      // A fresh confirmation link just went out to an unverified account: it should lead
      // to the chosen plan just as the first one would have.
      if (existing?.account?.confirmationResent && intent) await rememberPlanIntent(intent);
      return existing ?? SERVICE_ERROR_STATE;
    }
    if (returnTo) await rememberDesktopConnectReturn(returnTo);
    if (intent) await rememberPlanIntent(intent);
    // A new account is an application. Said at once, so nobody confirms their address and
    // then wonders why the desktop app will not sign in.
    const hold = accessHoldOf(normaliseAccessStatus(result.data?.user?.access_status));
    return hold ? { ...ACCEPTED_SIGNUP_STATE, access: hold } : ACCEPTED_SIGNUP_STATE;
  } catch (e) {
    const wait = rateLimitWaitSeconds(e);
    if (wait !== null) return rateLimitedState(wait);
    console.error("[SIGNUP ERROR]", e);
    return SERVICE_ERROR_STATE;
  }
}
