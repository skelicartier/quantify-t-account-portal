"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  AccountApiRequestError,
  fetchAccountApiAdminDataRights,
  fetchAccountApiMe,
  updateAccountApiAdminDataRight,
} from "@/lib/admin/account-api";
import {
  canEditDataRights,
  hasAdminPortalAccess,
  hasFreshPrivilegedAssurance,
  hasPrivilegedRole,
} from "@/lib/admin/access";
import {
  isBeyondTerms,
  parseDataRightForm,
  scopeLabel,
  dataUseLabel,
  type AdminDataRightEditState,
} from "@/lib/admin/data-rights";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

const PAGE = "/admin/data-rights";
const OWNER_ONLY = "Only the Owner can change the data policy.";

const failure = (message: string, field?: string): AdminDataRightEditState => ({
  status: "error",
  message,
  ...(field ? { field } : {}),
});

/** The console's own sentence for a field the service refused; its words are never passed on. */
const REFUSED: Record<string, string> = {
  override: "The source's own terms already say that. Choose the other answer, or its terms.",
  scope: "Choose whether this is for your account only or for every account.",
  use: "Choose display, export or AI.",
  acknowledged: "Confirm the warning first: this goes beyond the source's own terms.",
  reason: "Keep the reason to 200 characters or fewer.",
  expected_revision: "Reload the page and try again.",
};

/**
 * Set one use of one data source for the Owner's account or for every account, or set it back
 * to the source's own terms.
 *
 * The Owner's alone, checked here as the service checks it: same origin first, then the form,
 * the session, the capability and a passkey proof from the last quarter hour. The form names a
 * source and a use, never an account. Whether the change goes beyond the source's terms is read
 * from the service's own document, not from the form, and such a change is sent only with the
 * Owner's confirmation of the warning it carries.
 */
export async function updateDataRight(
  _previousState: AdminDataRightEditState,
  formData: FormData,
): Promise<AdminDataRightEditState> {
  // Before anything is read: a request from another origin learns nothing, not even whether
  // its form was well formed.
  try {
    await requireSameOriginServerAction();
  } catch {
    return failure(
      "This change could not be verified as coming from the console. Reload and try again.",
    );
  }
  const parsed = parseDataRightForm(formData);
  if (!parsed.ok) return failure(parsed.message, parsed.field);
  if (formData.get("confirm") !== "on") {
    return failure("Confirm whom this change applies to.", "confirm");
  }

  try {
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return failure("Sign in again to change the data policy.");

    const me = await fetchAccountApiMe(accessToken);
    if (!hasAdminPortalAccess(me) || !canEditDataRights(me)) return failure(OWNER_ONLY);
    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
      return failure("Confirm with your passkey before changing the data policy.");
    }

    const document = await fetchAccountApiAdminDataRights(accessToken);
    const source = document.sources.find((entry) => entry.id === parsed.source);
    if (!source) return failure("Choose one of the sources and try again.", "source");
    const beyond = isBeyondTerms(source, parsed.use, parsed.override);
    if (beyond && !parsed.acknowledged) {
      return failure(
        "Confirm the warning first: this goes beyond the source's own terms.",
        "acknowledged",
      );
    }

    const result = await updateAccountApiAdminDataRight(
      accessToken,
      source.id,
      {
        use: parsed.use,
        override: parsed.override,
        scope: parsed.scope,
        expected_revision: parsed.expectedRevision,
        ...(beyond ? { acknowledged: true } : {}),
        ...(parsed.reason ? { reason: parsed.reason } : {}),
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );

    revalidatePath(PAGE);
    const what = `${source.provider}, ${dataUseLabel(parsed.use).toLowerCase()}`;
    if (result.unchanged) {
      return {
        status: "success",
        message: `${what} is already set that way. Nothing was changed.`,
      };
    }
    const reached = result.affected_accounts;
    const set = parsed.override
      ? `${parsed.override === "allow" ? "allowed" : "refused"} for ${scopeLabel(parsed.scope).toLowerCase().replace("owner's", "your")}`
      : "back to the source's own terms";
    return {
      status: "success",
      message:
        `${what}: ${set}. ` +
        `${reached} ${reached === 1 ? "account is" : "accounts are"} served it at their next refresh, ` +
        "within five minutes on a desktop.",
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 403) return failure(OWNER_ONLY);
      if (error.status === 409) {
        return {
          status: "conflict",
          message:
            "Somebody changed this source after the page loaded. Reload to see their change, then make yours again.",
        };
      }
      if (error.status === 400) {
        const field = Object.keys(error.details).find((key) => key in REFUSED);
        return failure(
          field ? REFUSED[field]! : "The account service refused that change.",
          field === "expected_revision" ? undefined : field,
        );
      }
    }
    return failure("The data policy cannot be changed just now. Nothing was changed; try again.");
  }
}
