"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  AccountApiRequestError,
  EDITABLE_PLANS,
  fetchAccountApiAdminPlans,
  fetchAccountApiMe,
  updateAccountApiAdminPlan,
  type EditablePlan,
} from "@/lib/admin/account-api";
import {
  canEditPlans,
  hasAdminPortalAccess,
  hasFreshPrivilegedAssurance,
  hasPrivilegedRole,
} from "@/lib/admin/access";
import {
  formatPlanName,
  parsePlanForm,
  parseTrialForm,
  TRIAL_KEY,
  type AdminPlanEditState,
} from "@/lib/admin/plans";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

const REASON_MAX = 200;

const failure = (message: string, field?: string): AdminPlanEditState => ({
  status: "error",
  message,
  ...(field ? { field } : {}),
});

function parsePlan(value: FormDataEntryValue | null): EditablePlan | null {
  const candidate = String(value ?? "")
    .trim()
    .toLowerCase();
  return (EDITABLE_PLANS as readonly string[]).includes(candidate)
    ? (candidate as EditablePlan)
    : null;
}

function parseRevision(value: FormDataEntryValue | null): number | null {
  const candidate = String(value ?? "").trim();
  if (!/^\d{1,9}$/u.test(candidate)) return null;
  return Number(candidate);
}

/** The service's own sentence about a refused value, when it sent one. */
function refusalDetail(error: AccountApiRequestError): { message: string; field?: string } | null {
  for (const [field, value] of Object.entries(error.details)) {
    if (typeof value === "string" && value.trim() && value.length <= 400) {
      const text = value.trim();
      return { message: text.charAt(0).toUpperCase() + text.slice(1), field };
    }
  }
  return null;
}

/**
 * Replace one plan's changed values, or the trial's.
 *
 * The Owner's alone, checked here as the service checks it: same origin first, then the
 * session, the capability and a passkey proof from the last quarter hour. The form names a
 * plan, never an account, and the plan is one of five fixed names. What each setting may be
 * is read from the service, not from this console, so a value is checked against the range
 * the service will apply; the service checks it again.
 */
export async function updateAdminPlan(
  _previousState: AdminPlanEditState,
  formData: FormData,
): Promise<AdminPlanEditState> {
  // Before anything is read: a request from another origin learns nothing, not even whether
  // its form was well formed.
  try {
    await requireSameOriginServerAction();
  } catch {
    return failure(
      "This change could not be verified as coming from the console. Reload and try again.",
    );
  }
  const plan = parsePlan(formData.get("plan"));
  const expected = parseRevision(formData.get("expectedRevision"));
  if (!plan || expected === null) return failure("Choose one of the plans and try again.");
  if (formData.get("confirm") !== "on") {
    return failure("Confirm that the change applies to every account on this plan.");
  }
  const reason = String(formData.get("reason") ?? "")
    .trim()
    .replace(/\s+/gu, " ");
  if (reason.length > REASON_MAX) {
    return failure(`Keep the reason to ${REASON_MAX} characters or fewer.`);
  }

  try {
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return failure("Sign in again to change a plan.");

    const me = await fetchAccountApiMe(accessToken);
    if (!hasAdminPortalAccess(me) || !canEditPlans(me)) {
      return failure("Only the Owner can change what a plan grants.");
    }
    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return failure("Confirm with your passkey before changing a plan.");
    }

    const document = await fetchAccountApiAdminPlans(accessToken);
    const parsed =
      plan === TRIAL_KEY
        ? parseTrialForm(
            formData,
            document.plans.map((entry) => entry.plan),
          )
        : parsePlanForm(formData, document.settings);
    if (!parsed.ok) return failure(parsed.message, parsed.key);

    const result = await updateAccountApiAdminPlan(
      accessToken,
      plan,
      {
        expected_revision: expected,
        overrides: parsed.overrides,
        ...(reason ? { reason } : {}),
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );

    revalidatePath("/admin/plans");
    revalidatePath("/admin/subscriptions");
    const name = formatPlanName(plan);
    if (result.unchanged) {
      return {
        status: "success",
        message: `${name} already has these values. Nothing was changed.`,
        plan,
      };
    }
    const changed = result.changed.length;
    const reached = result.affected_accounts;
    return {
      status: "success",
      message:
        `${name} saved: ${changed} ${changed === 1 ? "value" : "values"} changed. ` +
        `${reached} ${reached === 1 ? "account is" : "accounts are"} served the new values from ` +
        "their next refresh: within a minute for AI chat, within five minutes on a desktop.",
      plan,
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 403) return failure("Only the Owner can change what a plan grants.");
      if (error.status === 409) {
        return {
          status: "conflict",
          message:
            "Somebody changed this plan after the page loaded. Reload to see their change, then make yours again.",
        };
      }
      if (error.status === 400) {
        const detail = refusalDetail(error);
        return failure(
          detail?.message ?? "The account service refused those values.",
          detail?.field,
        );
      }
    }
    return failure("Plans cannot be changed just now. Nothing was changed; try again.");
  }
}
