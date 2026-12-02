"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  ACCESS_DECISIONS,
  ACCESS_REASON_MAX,
  AccountApiRequestError,
  ASSIGNABLE_ROLES,
  ADMIN_PROFILE_FIELDS,
  decideAccountApiAdminUserAccess,
  fetchAccountApiAdminUserEntitlements,
  requestAccountApiAdminUserEmailChange,
  updateAccountApiAdminUserProfile,
  fetchAccountApiMe,
  resetAccountApiAdminUserUsage,
  revokeAccountApiAdminUserSession,
  ROLE_WRITE_CAPABILITY,
  setAccountApiAdminUserActive,
  setAccountApiAdminUserEntitlement,
  setAccountApiAdminUserRole,
  setAccountApiAdminUserSubscription,
  SUBSCRIPTION_WRITE_CAPABILITY,
  USER_ACTIVATION_CAPABILITY,
  USER_SESSION_REVOKE_CAPABILITY,
  type AccessDecision,
  type AccountApiAdminUserAccessDecision,
  type AccountApiEntitlementUpdateBody,
  type AssignableRole,
} from "@/lib/admin/account-api";
import {
  hasAdminPortalAccess,
  hasPrivilegedRole,
  hasFreshPrivilegedAssurance,
} from "@/lib/admin/access";
import {
  featureLabel,
  isBooleanFeature,
  isCanonicalPlan,
  isFeatureKey,
  modelLabel,
  planLabel,
  QUOTA_FEATURES,
  TRIAL_DAYS,
  type FeatureKey,
  type PlanKey,
} from "@/lib/admin/plan-catalogue";
import { formatUsd, settingLabel } from "@/lib/admin/plans";
import { roleLabel } from "@/lib/admin/role-labels";
import {
  isOverrideExpiryChoice,
  isPlanValueKey,
  OVERRIDE_REASON_MAX,
  OVERRIDE_REASON_MIN,
  PLAN_MODELS,
  type AdminEntitlementOverrideState,
  type AdminSubscriptionPlanState,
  type AdminTrialState,
  type AdminUsageResetState,
  type PlanValueKey,
} from "@/lib/admin/subscription";
import { DEFAULT_APPROVAL_REASON, type AdminUserAccessState } from "@/lib/admin/user-access";
import type { AdminUserEmailState, AdminUserProfileState } from "@/lib/admin/user-profile";
import type { AdminUserActivationState } from "@/lib/admin/user-activation";
import type { AdminUserRoleState } from "@/lib/admin/user-role";
import type { AdminUserSessionRevocationState } from "@/lib/admin/user-session-revocation";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

const AUTH_ERROR: AdminUserActivationState = {
  status: "error",
  message: "Your administrative session could not be verified. Sign in again and retry.",
};

const CHALLENGE_ERROR: AdminUserActivationState = {
  status: "error",
  message: "Confirm with your passkey before changing user status.",
};

const FORBIDDEN_ERROR: AdminUserActivationState = {
  status: "error",
  message: "This administrative session cannot change that account.",
};

const SERVICE_ERROR: AdminUserActivationState = {
  status: "error",
  message: "User status changes are temporarily unavailable. Please try again.",
};

function parseUuid(value: FormDataEntryValue | null): string | null {
  const candidate = String(value ?? "")
    .trim()
    .toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
    candidate,
  )
    ? candidate
    : null;
}

function parseActive(value: FormDataEntryValue | null): boolean | null {
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

function parseRole(value: FormDataEntryValue | null): AssignableRole | null {
  const candidate = String(value ?? "")
    .trim()
    .toLowerCase();
  return (ASSIGNABLE_ROLES as readonly string[]).includes(candidate)
    ? (candidate as AssignableRole)
    : null;
}

const ROLE_AUTH_ERROR: AdminUserRoleState = {
  status: "error",
  message: "Your administrative session could not be verified. Sign in again and retry.",
};

const ROLE_CHALLENGE_ERROR: AdminUserRoleState = {
  status: "error",
  message: "Confirm with your passkey before changing roles.",
};

const ROLE_FORBIDDEN_ERROR: AdminUserRoleState = {
  status: "error",
  message: "This administrative session cannot change that account's role.",
};

const ROLE_SERVICE_ERROR: AdminUserRoleState = {
  status: "error",
  message: "Role changes are temporarily unavailable. Please try again.",
};

export async function updateAdminUserRole(
  _previousState: AdminUserRoleState,
  formData: FormData,
): Promise<AdminUserRoleState> {
  const userId = parseUuid(formData.get("userId"));
  const role = parseRole(formData.get("role"));
  if (!userId || !role) {
    return { status: "error", message: "Choose one of the available roles." };
  }
  if (formData.get("confirm") !== "on") {
    return { status: "error", message: "Confirm that you understand the change first." };
  }

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return ROLE_AUTH_ERROR;

    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(ROLE_WRITE_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return ROLE_FORBIDDEN_ERROR;
    }

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return ROLE_CHALLENGE_ERROR;
    }

    const result = await setAccountApiAdminUserRole(accessToken, userId, role, {
      idempotencyKey: `portal-${randomUUID()}`,
    });

    revalidatePath("/admin");
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/roles");
    return {
      status: "success",
      message: `Role set to ${roleLabel(result.role.effective)}.`,
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) return { status: "error", message: "That account was not found." };
      if (error.status === 409) {
        return {
          status: "error",
          message: "That change would leave the workspace without an active owner.",
        };
      }
      if (error.status === 403) return ROLE_FORBIDDEN_ERROR;
    }
    return ROLE_SERVICE_ERROR;
  }
}

export async function updateAdminUserActivation(
  _previousState: AdminUserActivationState,
  formData: FormData,
): Promise<AdminUserActivationState> {
  const userId = parseUuid(formData.get("userId"));
  const isActive = parseActive(formData.get("isActive"));
  if (!userId || isActive === null) return SERVICE_ERROR;

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return AUTH_ERROR;

    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(USER_ACTIVATION_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return FORBIDDEN_ERROR;
    }

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return CHALLENGE_ERROR;
    }

    await setAccountApiAdminUserActive(accessToken, userId, isActive, {
      idempotencyKey: `portal-${randomUUID()}`,
    });

    revalidatePath("/admin");
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${userId}`);
    return {
      status: "success",
      message: isActive ? "User activated." : "User deactivated.",
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) return { status: "error", message: "That account was not found." };
      if (error.status === 403 || error.status === 409) return FORBIDDEN_ERROR;
    }
    return SERVICE_ERROR;
  }
}

// ------------------------------------------------------------- applications

const ACCESS_AUTH_ERROR: AdminUserAccessState = {
  status: "error",
  message: "Your administrative session could not be verified. Sign in again and retry.",
};

const ACCESS_CHALLENGE_ERROR: AdminUserAccessState = {
  status: "error",
  message: "Confirm with your passkey before deciding applications.",
};

const ACCESS_FORBIDDEN_ERROR: AdminUserAccessState = {
  status: "error",
  message: "This administrative session cannot decide that account's application.",
};

const ACCESS_SERVICE_ERROR: AdminUserAccessState = {
  status: "error",
  message: "Application decisions are temporarily unavailable. Nothing was changed; try again.",
};

function parseDecision(value: FormDataEntryValue | null): AccessDecision | null {
  const candidate = String(value ?? "")
    .trim()
    .toLowerCase();
  return (ACCESS_DECISIONS as readonly string[]).includes(candidate)
    ? (candidate as AccessDecision)
    : null;
}

/** What happened, in the words the person who pressed the button needs. */
function accessDecisionMessage(
  decision: AccessDecision,
  result: AccountApiAdminUserAccessDecision,
): string {
  if (result.unchanged) {
    return decision === "approved"
      ? "This application was already approved. Nothing changed."
      : "This application was already declined. Nothing changed.";
  }
  const parts: string[] = [
    decision === "approved" ? "Application approved." : "Application declined.",
  ];
  if (decision === "declined") {
    const ended = result.sessions_revoked ?? 0;
    parts.push(
      ended === 0
        ? "The account had no open sessions."
        : `${ended} ${ended === 1 ? "session was" : "sessions were"} ended.`,
    );
    if (result.trading) {
      parts.push(
        result.trading.complete
          ? "Its trading was halted and every working order cancelled."
          : "Its trading was halted; some orders are still being cancelled, so check its broker connections.",
      );
    }
  }
  parts.push(
    result.decision_emailed
      ? "The applicant has been emailed."
      : "The email to the applicant could not be sent, so tell them directly.",
  );
  return parts.join(" ");
}

/**
 * Approve or decline one account's application.
 *
 * The same capability as activation, because it is the same kind of decision about who
 * may use the product. An approval without a typed reason records a standing one; a
 * decline must say why, because the reason is what staff read later and what the
 * applicant is owed.
 */
export async function decideAdminUserAccess(
  _previousState: AdminUserAccessState,
  formData: FormData,
): Promise<AdminUserAccessState> {
  const userId = parseUuid(formData.get("userId"));
  const decision = parseDecision(formData.get("decision"));
  if (!userId || !decision) return ACCESS_SERVICE_ERROR;

  const typed = String(formData.get("reason") ?? "")
    .split(/\s+/u)
    .filter(Boolean)
    .join(" ");
  if (typed.length > ACCESS_REASON_MAX) {
    return {
      status: "error",
      message: `Keep the reason to ${ACCESS_REASON_MAX} characters or fewer.`,
    };
  }
  if (decision === "declined" && typed.length === 0) {
    return { status: "error", message: "Give the reason for declining first." };
  }
  const reason = typed || DEFAULT_APPROVAL_REASON;

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return ACCESS_AUTH_ERROR;

    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(USER_ACTIVATION_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return ACCESS_FORBIDDEN_ERROR;
    }

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return ACCESS_CHALLENGE_ERROR;
    }

    const result = await decideAccountApiAdminUserAccess(
      accessToken,
      userId,
      { status: decision, reason },
      { idempotencyKey: `portal-${randomUUID()}` },
    );

    revalidatePath("/admin");
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${userId}`);
    return { status: "success", message: accessDecisionMessage(decision, result) };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) return { status: "error", message: "That account was not found." };
      if (error.status === 403) return ACCESS_FORBIDDEN_ERROR;
      if (error.code === "email_unconfirmed") {
        // Sign-up proves nothing about who typed the address; the confirmation link does.
        return {
          status: "error",
          message:
            "This account has not confirmed its email address yet, so it cannot be approved. It can be once its holder uses the link in the sign-up email.",
        };
      }
      if (error.status === 400) {
        return {
          status: "error",
          message: "The account service refused that decision. Check the reason and try again.",
        };
      }
    }
    return ACCESS_SERVICE_ERROR;
  }
}

// ------------------------------------------------------------- subscriptions

function parsePlan(value: FormDataEntryValue | null): PlanKey | null {
  const candidate = String(value ?? "")
    .trim()
    .toLowerCase();
  return isCanonicalPlan(candidate) ? candidate : null;
}

function parseFeature(value: FormDataEntryValue | null): FeatureKey | PlanValueKey | null {
  const candidate = String(value ?? "").trim();
  return isFeatureKey(candidate) || isPlanValueKey(candidate) ? candidate : null;
}

/** A paid subscription governs this account's plan; the service says so with `billing_conflict`. */
const BILLING_CONFLICT =
  "This account's plan is paid for through Razorpay, so it cannot be set here: the next renewal would undo it. Raise an allowance with an override instead, or change the subscription in Razorpay.";

function parsePositiveInteger(value: FormDataEntryValue | null): number | null {
  const candidate = String(value ?? "").trim();
  if (!/^\d{1,12}$/u.test(candidate)) return null;
  const parsed = Number(candidate);
  return parsed > 0 ? parsed : null;
}

const REFUSED_VALUES = "The Account API refused those override values. Check and retry.";

/**
 * The API's own explanation of a refused override, when it sent one.
 *
 * `details` is keyed by the field that was wrong — for an override that is the feature
 * key — and the message names the allowance the account would actually end up with. An
 * operator who asked for 15 and would get 20 needs to read that sentence, not a generic
 * "check and retry" that leaves them retrying the same number.
 */
function refusalDetail(error: AccountApiRequestError): string | null {
  for (const value of Object.values(error.details)) {
    if (typeof value === "string" && value.trim().length > 0 && value.length <= 400) {
      // Sentence-case it: the API writes lower-case fragments keyed by field.
      const text = value.trim();
      return text.charAt(0).toUpperCase() + text.slice(1);
    }
  }
  return null;
}

/** A trial's end date, in the operator's own locale, for the success line. */
function formatTrialEnd(value: string): string {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toISOString().slice(0, 10);
}

/** The version the API named in a conflict, so the next attempt compares against it. */
function conflictProfileVersion(error: AccountApiRequestError): number | null {
  const value = error.details.profile_version;
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

const planFailure = (
  message: string,
  expectedProfileVersion: number,
): AdminSubscriptionPlanState => ({
  status: "error",
  message,
  expectedProfileVersion,
});

/**
 * A refusal keeps whatever overrides the form was already showing.
 *
 * Returning an empty list wiped the table the operator was reading from the moment they
 * mistyped a number, so the screen claimed the account had no overrides — which is a
 * different and much more alarming statement than "that value was rejected".
 */
const overrideFailure = (
  message: string,
  previous?: AdminEntitlementOverrideState,
): AdminEntitlementOverrideState => ({
  status: "error",
  message,
  overrides: previous?.overrides ?? [],
});

/**
 * Move an account to a plan.
 *
 * The write is a compare-and-swap on the target's profile version. The page reads that
 * version with the account's resolved entitlements and the form sends it, so the first
 * attempt compares against the version the operator was looking at; a genuine race
 * answers with a conflict that hands back the real one for the operator to confirm
 * against. Retrying automatically would defeat the check the API is making.
 */
export async function updateAdminUserSubscription(
  previousState: AdminSubscriptionPlanState,
  formData: FormData,
): Promise<AdminSubscriptionPlanState> {
  const expected =
    parsePositiveInteger(formData.get("expectedProfileVersion")) ??
    previousState.expectedProfileVersion;
  const userId = parseUuid(formData.get("userId"));
  const plan = parsePlan(formData.get("plan"));
  if (!userId || !plan) return planFailure("Choose one of the available plans.", expected);
  if (formData.get("confirm") !== "on") {
    return planFailure("Confirm that you understand what this plan changes.", expected);
  }
  const startTrial = formData.get("startTrial") === "on";

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return planFailure(AUTH_ERROR.message, expected);

    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(SUBSCRIPTION_WRITE_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return planFailure(
        "This administrative session cannot change that account's plan.",
        expected,
      );
    }

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return planFailure("Confirm with your passkey before changing plans.", expected);
    }

    const result = await setAccountApiAdminUserSubscription(
      accessToken,
      userId,
      {
        plan,
        expected_profile_version: expected,
        ...(startTrial ? { trial_days: TRIAL_DAYS } : {}),
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );

    revalidatePath("/admin");
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/subscriptions");
    if (result.unchanged) {
      // Nothing was written, so nothing is claimed. Saying "plan set" here would also be
      // saying every signed-in device just had its cached entitlements invalidated.
      return {
        status: "success",
        message: `This account is already on ${planLabel(result.plan)}. Nothing was changed.`,
        expectedProfileVersion: Math.max(1, result.profile_version),
      };
    }
    return {
      status: "success",
      // Said from the receipt, never from the form: the checkbox is a request, and only
      // `trial_ends_at` coming back is evidence that a trial was actually started.
      message: `Plan set to ${planLabel(result.plan)}${
        result.trial_ends_at ? ` with a trial until ${formatTrialEnd(result.trial_ends_at)}` : ""
      }. Previously ${planLabel(result.previous_plan || "free")}.`,
      // The receipt carries the version the account is now on, so a second change from
      // the same screen compares against it without a round trip through a conflict.
      expectedProfileVersion: Math.max(1, result.profile_version),
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) {
        return planFailure("That account was not found.", expected);
      }
      if (error.status === 403) {
        return planFailure(
          "This administrative session cannot change that account's plan.",
          expected,
        );
      }
      if (error.status === 409 && error.code === "billing_conflict") {
        return planFailure(BILLING_CONFLICT, expected);
      }
      if (error.status === 409) {
        const current = conflictProfileVersion(error);
        return {
          status: "conflict",
          message: current
            ? `This account has changed since the page loaded. Confirm again to apply the plan to version ${current}.`
            : "This account has changed since the page loaded. Reload and try again.",
          expectedProfileVersion: current ?? expected,
        };
      }
    }
    return planFailure("Plan changes are temporarily unavailable. Please try again.", expected);
  }
}

/**
 * Grant, raise or remove one account's allowance for one feature.
 *
 * A reason and an expiry are required by the console for the same reason the API
 * requires the reason: a comp nobody can attribute, that nobody has to renew, is how
 * revenue leaks quietly for years.
 */
export async function updateAdminUserEntitlement(
  previousState: AdminEntitlementOverrideState,
  formData: FormData,
): Promise<AdminEntitlementOverrideState> {
  const userId = parseUuid(formData.get("userId"));
  const feature = parseFeature(formData.get("featureKey"));
  if (!userId || !feature)
    return overrideFailure("Choose one of the available features.", previousState);

  const remove = formData.get("intent") === "remove";
  const reason = String(formData.get("reason") ?? "")
    .trim()
    .replace(/\s+/gu, " ");
  const expiry = String(formData.get("expiresInDays") ?? "").trim();
  const allowance = String(formData.get("allowance") ?? "").trim();
  const unlimited = formData.get("unlimited") === "on";
  const enabled = formData.get("enabled") === "on";
  const choice = String(formData.get("planValue") ?? "").trim();

  let body: AccountApiEntitlementUpdateBody;
  if (remove) {
    body = { feature_key: feature, remove: true };
  } else if (isPlanValueKey(feature)) {
    if (reason.length < OVERRIDE_REASON_MIN || reason.length > OVERRIDE_REASON_MAX) {
      return overrideFailure(
        `Give a reason of ${OVERRIDE_REASON_MIN}–${OVERRIDE_REASON_MAX} characters so this grant can be attributed later.`,
        previousState,
      );
    }
    if (!isOverrideExpiryChoice(expiry)) {
      return overrideFailure("Choose when this override expires.", previousState);
    }
    if (feature === "ai_daily_budget_usd") {
      if (!/^\d{1,3}(\.\d{1,2})?$/u.test(choice) || Number(choice) > 100) {
        return overrideFailure(
          "Enter a day's AI budget in US dollars and cents, up to 100.",
          previousState,
        );
      }
      body = {
        feature_key: feature,
        value: Number(choice),
        expires_in_days: Number(expiry),
        reason,
      };
    } else {
      if (!(PLAN_MODELS as readonly string[]).includes(choice)) {
        return overrideFailure("Choose one of the models.", previousState);
      }
      body = { feature_key: feature, value: choice, expires_in_days: Number(expiry), reason };
    }
  } else {
    if (reason.length < OVERRIDE_REASON_MIN || reason.length > OVERRIDE_REASON_MAX) {
      return overrideFailure(
        `Give a reason of ${OVERRIDE_REASON_MIN}–${OVERRIDE_REASON_MAX} characters so this grant can be attributed later.`,
        previousState,
      );
    }
    if (!isOverrideExpiryChoice(expiry)) {
      return overrideFailure("Choose when this override expires.", previousState);
    }
    if (isBooleanFeature(feature)) {
      body = {
        feature_key: feature,
        bool_value: enabled,
        expires_in_days: Number(expiry),
        reason,
      };
    } else {
      if (!unlimited && !/^\d{1,9}$/u.test(allowance)) {
        return overrideFailure("Enter a whole number of units, or tick unlimited.", previousState);
      }
      body = {
        // `null` is unlimited, never zero: the two must not be able to swap places
        // between the form and the API.
        limit_value: unlimited ? null : Number(allowance),
        feature_key: feature,
        expires_in_days: Number(expiry),
        reason,
      };
    }
  }

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return overrideFailure(AUTH_ERROR.message, previousState);

    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(SUBSCRIPTION_WRITE_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return overrideFailure(
        "This administrative session cannot change that account's allowances.",
        previousState,
      );
    }

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return overrideFailure(
        "Confirm with your passkey before changing allowances.",
        previousState,
      );
    }

    const result = await setAccountApiAdminUserEntitlement(accessToken, userId, body, {
      idempotencyKey: `portal-${randomUUID()}`,
    });

    revalidatePath("/admin");
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/subscriptions");
    const name = isPlanValueKey(feature) ? settingLabel(feature) : featureLabel(feature);
    const granted =
      isPlanValueKey(feature) && body.value !== undefined
        ? feature === "ai_daily_budget_usd"
          ? ` (${formatUsd(Number(body.value))} a day)`
          : ` (${modelLabel(String(body.value))})`
        : "";
    return {
      status: "success",
      message: remove
        ? `Override removed from ${name}. ${planLabel(result.plan)} defaults apply again.`
        : `${name} override${granted} recorded on the ${planLabel(result.plan)} plan.`,
      overrides: result.overrides,
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) {
        return overrideFailure("That account was not found.", previousState);
      }
      if (error.status === 403) {
        return overrideFailure(
          "This administrative session cannot change that account's allowances.",
          previousState,
        );
      }
      if (error.status === 400) {
        // The API refuses an override that resolves to nothing — a limit at or below what
        // the account already has, or a flag turned off — and its message names what the
        // account would actually get. That is exactly what the operator needs to read, so
        // it is passed through rather than replaced with "check and retry".
        return overrideFailure(refusalDetail(error) ?? REFUSED_VALUES, previousState);
      }
    }
    return overrideFailure(
      "Allowance changes are temporarily unavailable. Please try again.",
      previousState,
    );
  }
}

export async function revokeAdminUserSession(
  _previousState: AdminUserSessionRevocationState,
  formData: FormData,
): Promise<AdminUserSessionRevocationState> {
  const userId = parseUuid(formData.get("userId"));
  const sessionId = parseUuid(formData.get("sessionId"));
  if (!userId || !sessionId) return SERVICE_ERROR;

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return AUTH_ERROR;

    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(USER_SESSION_REVOKE_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return FORBIDDEN_ERROR;
    }

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return CHALLENGE_ERROR;
    }

    await revokeAccountApiAdminUserSession(accessToken, userId, sessionId, {
      idempotencyKey: `portal-${randomUUID()}`,
      reason: "admin-revoked",
    });

    revalidatePath("/admin");
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${userId}`);
    return {
      status: "success",
      message: "Session revoke recorded.",
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) return { status: "error", message: "That session was not found." };
      if (error.status === 403) return FORBIDDEN_ERROR;
    }
    return SERVICE_ERROR;
  }
}

// ------------------------------------------------------------- trials

const TRIAL_ERROR = "Trials cannot be changed just now. Nothing was changed; try again.";

/**
 * Grant, extend or end one account's trial.
 *
 * Through the plan route, as a trial always was: the plan written is the account's own,
 * read here from the service and never from the form, so a trial cannot be used to move an
 * account between plans. The length counts from now; extending is granting again with the
 * new end. The profile version is read in the same breath, so there is no conflict to
 * confirm on a first try.
 */
export async function updateAdminUserTrial(
  _previousState: AdminTrialState,
  formData: FormData,
): Promise<AdminTrialState> {
  try {
    await requireSameOriginServerAction();
  } catch {
    return {
      status: "error",
      message: "This change could not be verified as coming from the console.",
    };
  }
  const userId = parseUuid(formData.get("userId"));
  const intent = formData.get("intent") === "end" ? "end" : "grant";
  const daysText = String(formData.get("trialDays") ?? "").trim();
  if (!userId) return { status: "error", message: "That account was not found." };
  let days = 0;
  if (intent === "grant") {
    if (!/^\d{1,2}$/u.test(daysText) || Number(daysText) < 1 || Number(daysText) > 90) {
      return { status: "error", message: "A trial lasts from 1 to 90 days." };
    }
    days = Number(daysText);
  }
  if (formData.get("confirm") !== "on") {
    return { status: "error", message: "Confirm that you understand what the trial changes." };
  }

  try {
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return { status: "error", message: AUTH_ERROR.message };
    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(SUBSCRIPTION_WRITE_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return {
        status: "error",
        message: "This administrative session cannot change that account's trial.",
      };
    }
    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return { status: "error", message: "Confirm with your passkey before changing a trial." };
    }

    const current = await fetchAccountApiAdminUserEntitlements(accessToken, userId);
    const ownPlan = current.stored_plan ?? current.plan;
    if (!isCanonicalPlan(ownPlan)) return { status: "error", message: TRIAL_ERROR };
    if (intent === "end" && !current.trial_ends_at) {
      return {
        status: "success",
        message: "This account has no trial running. Nothing was changed.",
      };
    }
    const result = await setAccountApiAdminUserSubscription(
      accessToken,
      userId,
      {
        plan: ownPlan,
        expected_profile_version: Math.max(1, current.profile_version),
        trial_days: days,
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );

    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/subscriptions");
    if (intent === "end") {
      return {
        status: "success",
        message: `Trial ended. The account is on ${planLabel(result.plan)}.`,
      };
    }
    return {
      status: "success",
      message: result.trial_ends_at
        ? `Trial running until ${formatTrialEnd(result.trial_ends_at)}. The account returns to ${planLabel(result.plan)} after it.`
        : "The account service did not confirm a trial. Reload to check before trying again.",
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) return { status: "error", message: "That account was not found." };
      if (error.status === 403) {
        return {
          status: "error",
          message: "This administrative session cannot change that account's trial.",
        };
      }
      if (error.status === 409 && error.code === "billing_conflict") {
        return { status: "error", message: BILLING_CONFLICT };
      }
      if (error.status === 409) {
        return {
          status: "error",
          message: "This account changed while the trial was being set. Try again.",
        };
      }
    }
    return { status: "error", message: TRIAL_ERROR };
  }
}

// ------------------------------------------------------------- usage

const RESET_ERROR = "Usage cannot be reset just now. Nothing was changed; try again.";

/**
 * Give one account back what it has used of this month's metered allowances.
 *
 * The service writes a correction into the usage ledger rather than overwriting the counter,
 * and leaves work in flight alone; the AI money already spent is not touched. A reason is
 * required, as for an override, because it is a comp.
 */
export async function resetAdminUserUsage(
  _previousState: AdminUsageResetState,
  formData: FormData,
): Promise<AdminUsageResetState> {
  try {
    await requireSameOriginServerAction();
  } catch {
    return {
      status: "error",
      message: "This change could not be verified as coming from the console.",
    };
  }
  const userId = parseUuid(formData.get("userId"));
  if (!userId) return { status: "error", message: "That account was not found." };
  const features = QUOTA_FEATURES.filter((feature) => formData.get(`reset:${feature}`) === "on");
  if (features.length === 0) return { status: "error", message: "Choose what to reset." };
  const reason = String(formData.get("reason") ?? "")
    .trim()
    .replace(/\s+/gu, " ");
  if (reason.length < OVERRIDE_REASON_MIN || reason.length > OVERRIDE_REASON_MAX) {
    return {
      status: "error",
      message: `Give a reason of ${OVERRIDE_REASON_MIN}–${OVERRIDE_REASON_MAX} characters so the reset can be attributed later.`,
    };
  }
  if (formData.get("confirm") !== "on") {
    return { status: "error", message: "Confirm that you are giving this month back." };
  }

  try {
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return { status: "error", message: AUTH_ERROR.message };
    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(SUBSCRIPTION_WRITE_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return {
        status: "error",
        message: "This administrative session cannot reset that account's usage.",
      };
    }
    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return { status: "error", message: "Confirm with your passkey before resetting usage." };
    }

    const result = await resetAccountApiAdminUserUsage(
      accessToken,
      userId,
      { features, reason },
      { idempotencyKey: `portal-${randomUUID()}` },
    );

    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/subscriptions");
    const parts = features.map(
      (feature) => `${featureLabel(feature)}: ${result.cleared[feature] ?? 0} given back`,
    );
    return { status: "success", message: `Usage reset for this month. ${parts.join("; ")}.` };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) return { status: "error", message: "That account was not found." };
      if (error.status === 403) {
        return {
          status: "error",
          message: "This administrative session cannot reset that account's usage.",
        };
      }
      if (error.status === 400) {
        return {
          status: "error",
          message: "The account service refused that reset. Check the reason and try again.",
        };
      }
    }
    return { status: "error", message: RESET_ERROR };
  }
}

// ------------------------------------------------------------- profile and address

const PROFILE_LIMITS: Record<(typeof ADMIN_PROFILE_FIELDS)[number], number> = {
  first_name: 80,
  last_name: 80,
  display_name: 80,
  phone: 32,
  country: 80,
  company: 120,
};

/**
 * Change one account's names, phone, country or company.
 *
 * Against the profile version the form was drawn from, so a change the account made to
 * itself meanwhile is refused rather than overwritten. The account is named by the form
 * only as the target of a write the service checks again: rank, capability and passkey.
 */
export async function updateAdminUserProfile(
  _previousState: AdminUserProfileState,
  formData: FormData,
): Promise<AdminUserProfileState> {
  try {
    await requireSameOriginServerAction();
  } catch {
    return {
      status: "error",
      message: "This change could not be verified as coming from the console.",
    };
  }
  const userId = parseUuid(formData.get("userId"));
  const expected = parsePositiveInteger(formData.get("expectedProfileVersion"));
  if (!userId || !expected) return { status: "error", message: "Reload the page and try again." };
  const body: Record<string, string | number> = { expected_profile_version: expected };
  for (const field of ADMIN_PROFILE_FIELDS) {
    const raw = formData.get(field);
    if (raw === null) continue;
    const value = String(raw).trim().replace(/\s+/gu, " ");
    if (value.length > PROFILE_LIMITS[field]) {
      return {
        status: "error",
        message: `Keep ${field.replace("_", " ")} to ${PROFILE_LIMITS[field]} characters.`,
      };
    }
    body[field] = value;
  }
  const reason = String(formData.get("reason") ?? "")
    .trim()
    .replace(/\s+/gu, " ");
  if (reason.length > OVERRIDE_REASON_MAX) {
    return { status: "error", message: `Keep the reason to ${OVERRIDE_REASON_MAX} characters.` };
  }
  if (reason) body.reason = reason;

  try {
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return { status: "error", message: AUTH_ERROR.message };
    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(USER_ACTIVATION_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return {
        status: "error",
        message: "This administrative session cannot edit that account's profile.",
      };
    }
    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return { status: "error", message: "Confirm with your passkey before editing a profile." };
    }
    const result = await updateAccountApiAdminUserProfile(
      accessToken,
      userId,
      body as Parameters<typeof updateAccountApiAdminUserProfile>[2],
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${userId}`);
    if (result.unchanged)
      return { status: "success", message: "Nothing was different. Nothing was changed." };
    return {
      status: "success",
      message: `Profile saved: ${result.changed.join(", ").replaceAll("_", " ")}.`,
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) return { status: "error", message: "That account was not found." };
      if (error.status === 403) {
        return {
          status: "error",
          message: "This administrative session cannot edit that account's profile.",
        };
      }
      if (error.status === 409) {
        return {
          status: "conflict",
          message:
            "The account changed its profile after this page loaded. Reload to see it, then edit again.",
        };
      }
      if (error.status === 400) {
        return {
          status: "error",
          message: refusalDetail(error) ?? "The account service refused those values.",
        };
      }
    }
    return {
      status: "error",
      message: "Profiles cannot be edited just now. Nothing was changed; try again.",
    };
  }
}

const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;

/**
 * Start moving one account to a new address. A link goes to the new address and a notice to
 * the old one; the account keeps signing in as before until the link is used.
 */
export async function requestAdminUserEmailChange(
  _previousState: AdminUserEmailState,
  formData: FormData,
): Promise<AdminUserEmailState> {
  try {
    await requireSameOriginServerAction();
  } catch {
    return {
      status: "error",
      message: "This change could not be verified as coming from the console.",
    };
  }
  const userId = parseUuid(formData.get("userId"));
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!userId) return { status: "error", message: "That account was not found." };
  if (email.length > 254 || !EMAIL_SHAPE.test(email)) {
    return { status: "error", message: "Enter the new email address." };
  }
  if (formData.get("confirm") !== "on") {
    return { status: "error", message: "Confirm that the account is moving to this address." };
  }
  const reason = String(formData.get("reason") ?? "")
    .trim()
    .replace(/\s+/gu, " ");
  if (reason.length > OVERRIDE_REASON_MAX) {
    return { status: "error", message: `Keep the reason to ${OVERRIDE_REASON_MAX} characters.` };
  }

  try {
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return { status: "error", message: AUTH_ERROR.message };
    const me = await fetchAccountApiMe(accessToken);
    if (
      !hasAdminPortalAccess(me) ||
      !me.capabilities.includes(USER_ACTIVATION_CAPABILITY) ||
      me.user.user_id === userId
    ) {
      return {
        status: "error",
        message: "This administrative session cannot change that account's address.",
      };
    }
    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return { status: "error", message: "Confirm with your passkey before changing an address." };
    }
    const result = await requestAccountApiAdminUserEmailChange(
      accessToken,
      userId,
      { email, ...(reason ? { reason } : {}) },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath(`/admin/users/${userId}`);
    if (!result.link_sent) {
      return {
        status: "error",
        message:
          "The confirmation email could not be sent, so nothing has changed. Try again in a while.",
      };
    }
    return {
      status: "success",
      message: `A link was sent to ${result.pending_email}. The account moves to it when the link is used, within ${result.expires_in_hours} hours; until then it signs in with ${result.email}.`,
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 404) return { status: "error", message: "That account was not found." };
      if (error.status === 403) {
        return {
          status: "error",
          message:
            "Only the Owner changes another staff member's address, and nobody changes their own here.",
        };
      }
      if (error.status === 409)
        return { status: "error", message: "Another account already uses that address." };
      if (error.status === 400) {
        return {
          status: "error",
          message: refusalDetail(error) ?? "The account service refused that address.",
        };
      }
    }
    return {
      status: "error",
      message: "Addresses cannot be changed just now. Nothing was changed; try again.",
    };
  }
}
