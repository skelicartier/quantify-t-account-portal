"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  AccountApiRequestError,
  EDITABLE_PLANS,
  fetchAccountApiAdminPlans,
  fetchAccountApiMe,
  updateAccountApiAddon,
  updateAccountApiAdminPlan,
  updateAccountApiListing,
  type AccountApiAdminPlans,
  type EditablePlan,
} from "@/lib/admin/account-api";
import {
  parseAddonForm,
  parseListingForm,
  parseModulesForm,
  tabOverrides,
  valueSettings,
} from "@/lib/admin/catalogue";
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
        : parsePlanForm(formData, valueSettings(document));
    if (!parsed.ok) return failure(parsed.message, parsed.key);
    // The form carries the plan's values, not its tabs: the module matrix is saved on its own,
    // and a save here keeps the tabs the plan already has changed.
    const entry = document.plans.find((candidate) => candidate.plan === plan);
    const overrides =
      plan === TRIAL_KEY || !entry
        ? parsed.overrides
        : { ...tabOverrides(entry), ...parsed.overrides };

    const result = await updateAccountApiAdminPlan(
      accessToken,
      plan,
      {
        expected_revision: expected,
        overrides,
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

type OwnerSession =
  { ok: true; accessToken: string; document: AccountApiAdminPlans } | AdminPlanEditState;

/**
 * The checks every catalogue edit makes before anything is read from the form: same origin, a
 * session, the Owner's capability, a passkey proof from the last quarter hour, and the service's
 * own document to check the form against.
 */
async function ownerSession(what: string): Promise<OwnerSession> {
  try {
    await requireSameOriginServerAction();
  } catch {
    return failure(
      "This change could not be verified as coming from the console. Reload and try again.",
    );
  }
  const azure = await createServerAzureClient();
  const accessToken = azure.getAccessToken();
  if (!accessToken) return failure(`Sign in again to change ${what}.`);
  const me = await fetchAccountApiMe(accessToken);
  if (!hasAdminPortalAccess(me) || !canEditPlans(me)) {
    return failure(`Only the Owner can change ${what}.`);
  }
  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
    return failure(`Confirm with your passkey before changing ${what}.`);
  }
  const document = await fetchAccountApiAdminPlans(accessToken);
  return { ok: true, accessToken, document };
}

function catalogueFailure(error: unknown, what: string): AdminPlanEditState {
  if (error instanceof AccountApiRequestError) {
    if (error.status === 403) return failure(`Only the Owner can change ${what}.`);
    if (error.status === 409) {
      return {
        status: "conflict",
        message: `Somebody changed ${what} after the page loaded. Reload to see their change, then make yours again.`,
      };
    }
    if (error.status === 400) {
      const fields = error.details.fields;
      if (fields && typeof fields === "object") {
        const [field, message] = Object.entries(fields as Record<string, unknown>)[0] ?? [];
        if (typeof field === "string" && typeof message === "string" && message.length <= 400) {
          return failure(message.charAt(0).toUpperCase() + message.slice(1) + ".", field);
        }
      }
      const detail = refusalDetail(error);
      return failure(detail?.message ?? "The account service refused those values.", detail?.field);
    }
  }
  return failure(
    `${what.charAt(0).toUpperCase() + what.slice(1)} cannot be changed just now. Nothing was changed; try again.`,
  );
}

/** The module matrix for one plan: which desktop tabs it opens. Its other values are kept. */
export async function updatePlanModules(
  _previousState: AdminPlanEditState,
  formData: FormData,
): Promise<AdminPlanEditState> {
  const session = await ownerSession("the module matrix").catch((error: unknown) =>
    catalogueFailure(error, "the module matrix"),
  );
  if (!("ok" in session)) return session;
  const plan = parsePlan(formData.get("plan"));
  const expected = parseRevision(formData.get("expectedRevision"));
  if (!plan || plan === TRIAL_KEY || expected === null) {
    return failure("Choose one of the plans and try again.");
  }
  if (formData.get("confirm") !== "on") {
    return failure("Confirm that the change applies to every account on this plan.");
  }
  const entry = session.document.plans.find((candidate) => candidate.plan === plan);
  if (!entry) return failure("Choose one of the plans and try again.");
  const parsed = parseModulesForm(formData, session.document, entry);
  if (!parsed.ok) return failure(parsed.message);
  try {
    const result = await updateAccountApiAdminPlan(
      session.accessToken,
      plan,
      { expected_revision: expected, overrides: parsed.overrides, reason: "module matrix" },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath("/admin/plans");
    const name = formatPlanName(plan);
    if (result.unchanged) {
      return { status: "success", message: `${name} already opens these tabs.`, plan };
    }
    const reached = result.affected_accounts;
    return {
      status: "success",
      message: `${name}'s tabs saved. ${reached} ${reached === 1 ? "account is" : "accounts are"} served them from the next refresh, within five minutes on a desktop.`,
      plan,
    };
  } catch (error) {
    return catalogueFailure(error, "the module matrix");
  }
}

/** One add-on's definition, or a new add-on (a market data pack among them). */
export async function updateAddon(
  _previousState: AdminPlanEditState,
  formData: FormData,
): Promise<AdminPlanEditState> {
  const session = await ownerSession("an add-on").catch((error: unknown) =>
    catalogueFailure(error, "an add-on"),
  );
  if (!("ok" in session)) return session;
  const parsed = parseAddonForm(formData, session.document);
  if (!parsed.ok) return failure(parsed.message, parsed.field);
  try {
    const result = await updateAccountApiAddon(
      session.accessToken,
      parsed.key,
      {
        expected_revision: parsed.expectedRevision,
        definition: parsed.definition,
        ...(parsed.reason ? { reason: parsed.reason } : {}),
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath("/admin/plans");
    revalidatePath("/account/welcome");
    revalidatePath("/account/subscription");
    const reached = result.affected_accounts;
    return {
      status: "success",
      message:
        `${String(parsed.definition.name)} saved.` +
        (reached > 0
          ? ` ${reached} ${reached === 1 ? "account holds" : "accounts hold"} it and ${reached === 1 ? "is" : "are"} served the change from the next refresh.`
          : ""),
      plan: parsed.key,
    };
  } catch (error) {
    return catalogueFailure(error, "an add-on");
  }
}

/** What a plan is sold as: its name, lines, features and prices before GST. */
export async function updateListing(
  _previousState: AdminPlanEditState,
  formData: FormData,
): Promise<AdminPlanEditState> {
  const session = await ownerSession("a plan's listing").catch((error: unknown) =>
    catalogueFailure(error, "a plan's listing"),
  );
  if (!("ok" in session)) return session;
  const parsed = parseListingForm(formData);
  if (!parsed.ok) return failure(parsed.message, parsed.field);
  try {
    await updateAccountApiListing(
      session.accessToken,
      parsed.plan,
      {
        expected_revision: parsed.expectedRevision,
        definition: parsed.definition,
        ...(parsed.reason ? { reason: parsed.reason } : {}),
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath("/admin/plans");
    revalidatePath("/account/welcome");
    revalidatePath("/account/subscription");
    return {
      status: "success",
      message: `${String(parsed.definition.name)} saved. The website and the welcome page show it within five minutes.`,
      plan: parsed.plan,
    };
  } catch (error) {
    return catalogueFailure(error, "a plan's listing");
  }
}

type TrialSettingKey = "signup_approval" | "trial_on_signup";

const TRIAL_SETTINGS: Record<
  TrialSettingKey,
  { field: string; what: string; values: readonly string[]; saved: Record<string, string> }
> = {
  signup_approval: {
    field: "signupApproval",
    what: "sign-up approval",
    values: ["manual", "automatic"],
    saved: {
      automatic:
        "Sign-up approval is automatic: a new account is admitted when its email address is confirmed.",
      manual: "Sign-up approval is manual: each new account waits for staff to admit it.",
    },
  },
  trial_on_signup: {
    field: "trialOnSignup",
    what: "the trial on sign-up",
    values: ["off", "on"],
    saved: {
      off: "No trial on sign-up: nobody gets a trial unless you give one from their page.",
      on: "A trial on sign-up: every newly approved account starts its trial.",
    },
  },
};

/**
 * One of the Owner's sign-up settings, sent with the trial's own edit and the trial's other
 * changed values as they stand, at the trial's revision, so nothing else moves.
 */
async function updateTrialSetting(
  key: TrialSettingKey,
  formData: FormData,
): Promise<AdminPlanEditState> {
  const setting = TRIAL_SETTINGS[key];
  const session = await ownerSession(setting.what).catch((error: unknown) =>
    catalogueFailure(error, setting.what),
  );
  if (!("ok" in session)) return session;
  const value = String(formData.get(setting.field) ?? "");
  if (!setting.values.includes(value)) {
    return failure(`Choose ${setting.values.join(" or ")}.`, setting.field);
  }
  const current = session.document[key];
  if (!current) {
    return failure("The account service does not offer this setting yet. Nothing was changed.");
  }
  const revision = Number(formData.get("expectedRevision"));
  if (!Number.isInteger(revision) || revision !== current.revision) {
    return {
      status: "conflict",
      message:
        "Somebody changed the trial after the page loaded. Reload, then make your change again.",
    };
  }
  try {
    await updateAccountApiAdminPlan(
      session.accessToken,
      "trial",
      {
        expected_revision: revision,
        overrides: { ...session.document.trial.overrides, [key]: value },
        reason: `${setting.what} set to ${value}`,
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath("/admin/plans");
    revalidatePath("/admin");
    return { status: "success", message: setting.saved[value]! };
  } catch (error) {
    return catalogueFailure(error, setting.what);
  }
}

/** Sign-up approval: `manual` (staff admit each account) or `automatic` (on confirmation). */
export async function updateSignupApproval(
  _previousState: AdminPlanEditState,
  formData: FormData,
): Promise<AdminPlanEditState> {
  return updateTrialSetting("signup_approval", formData);
}

/** The trial on sign-up: `off` (nobody gets one unless given by hand) or `on`. */
export async function updateTrialOnSignup(
  _previousState: AdminPlanEditState,
  formData: FormData,
): Promise<AdminPlanEditState> {
  return updateTrialSetting("trial_on_signup", formData);
}
