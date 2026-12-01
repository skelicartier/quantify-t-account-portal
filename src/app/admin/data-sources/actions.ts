"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  AccountApiRequestError,
  fetchAccountApiAdminDataSources,
  fetchAccountApiAdminPlans,
  fetchAccountApiMe,
  updateAccountApiAddon,
  updateAccountApiAdminDataSourcesPack,
  updateAccountApiAdminDataSourcesSettings,
  type AccountApiAdminDataSources,
} from "@/lib/admin/account-api";
import {
  canEditPlans,
  hasAdminPortalAccess,
  hasFreshPrivilegedAssurance,
  hasPrivilegedRole,
} from "@/lib/admin/access";
import {
  LIMITS,
  parseIndexForm,
  parseLimitsForm,
  parseOfferingForm,
  parsePackForm,
  parsePlanForm,
  type AdminDataSourcesEditState,
  type ParsedSettings,
} from "@/lib/admin/data-sources";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

const PAGE = "/admin/data-sources";
const OWNER_ONLY = "Only the Owner can change the market data settings.";
const SETTINGS_FORMS = ["plan", "limits", "offering", "index"] as const;
type SettingsForm = (typeof SETTINGS_FORMS)[number];

const failure = (message: string, field?: string, form?: string): AdminDataSourcesEditState => ({
  status: "error",
  message,
  ...(field ? { field } : {}),
  ...(form ? { form } : {}),
});

type Session =
  | { ok: true; accessToken: string; document: AccountApiAdminDataSources }
  | AdminDataSourcesEditState;

/**
 * Same origin first, then the session, the Owner's capability and a passkey proof from the last
 * quarter hour, as the service checks them; then the document as it stands, which every edit is
 * built on and checked against. A form names a section and its values, never an account.
 */
async function ownerSession(form?: string): Promise<Session> {
  try {
    await requireSameOriginServerAction();
  } catch {
    return failure(
      "This change could not be verified as coming from the console. Reload and try again.",
      undefined,
      form,
    );
  }
  const azure = await createServerAzureClient();
  const accessToken = azure.getAccessToken();
  if (!accessToken)
    return failure("Sign in again to change the market data settings.", undefined, form);
  const me = await fetchAccountApiMe(accessToken);
  if (!hasAdminPortalAccess(me) || !canEditPlans(me)) return failure(OWNER_ONLY, undefined, form);
  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasFreshPrivilegedAssurance(assurance)) {
    return failure(
      "Confirm with your passkey before changing the market data settings.",
      undefined,
      form,
    );
  }
  const document = await fetchAccountApiAdminDataSources(accessToken);
  return { ok: true, accessToken, document };
}

/** The form field a refused service field belongs to, so only that one is marked. */
function fieldOf(serviceField: string): string | undefined {
  const limit = /^limits\.([a-z_]+)$/u.exec(serviceField);
  if (limit) return `limit:${limit[1]}`;
  const map: Record<string, string> = {
    "plan.name": "planName",
    "plan.api_credits_per_minute": "apiCreditsPerMinute",
    "plan.stream_symbols": "streamSymbols",
    "plan.daily_credit_limit": "dailyCreditLimit",
    "pack.name": "name",
    "pack.description": "description",
    "pack.unlocks": "datasets",
    id: "packId",
    reason: "reason",
  };
  return map[serviceField];
}

/** The console's own sentence for a refusal; the service's words are never passed on. */
function serviceFailure(error: unknown, form: string): AdminDataSourcesEditState {
  if (error instanceof AccountApiRequestError) {
    if (error.status === 403) return failure(OWNER_ONLY, undefined, form);
    if (error.status === 409) {
      return {
        status: "conflict",
        form,
        message:
          "Somebody changed the market data settings after the page loaded. Reload to see their change, then make yours again.",
      };
    }
    if (error.status === 400) {
      const serviceField = Object.keys(error.details).find((key) => key !== "unknown_fields");
      const limit = LIMITS.find((entry) => `limits.${entry.key}` === serviceField);
      if (limit) {
        return failure(
          `Enter ${limit.label.toLowerCase()} from ${limit.min.toLocaleString("en-US")} to ${limit.max.toLocaleString("en-US")}.`,
          `limit:${limit.key}`,
          form,
        );
      }
      const field = serviceField ? fieldOf(serviceField) : undefined;
      return failure(
        field
          ? "The account service refused this value. Check it and try again."
          : "The account service refused that change. Nothing was changed; check the values and try again.",
        field,
        form,
      );
    }
    if (error.status === 404) {
      return failure(
        "The account service does not serve the market data settings yet. Nothing was changed.",
        undefined,
        form,
      );
    }
  }
  return failure(
    "The market data settings cannot be changed just now. Nothing was changed; try again.",
    undefined,
    form,
  );
}

const SAVED: Record<SettingsForm, string> = {
  plan: "The plan's facts are saved. The market-data service reads them within a minute.",
  limits: "The limits are saved. The market-data service reads them within a minute.",
  offering: "What each plan receives is saved. Desktops are served it within a minute.",
  index: "The index is saved. The market-data service reads it within a minute.",
};

/** One section of the settings: the plan's facts, the limits, the offering or one index. */
export async function updateDataSourcesSettings(
  _previousState: AdminDataSourcesEditState,
  formData: FormData,
): Promise<AdminDataSourcesEditState> {
  const formRaw = String(formData.get("form") ?? "");
  const form = (SETTINGS_FORMS as readonly string[]).includes(formRaw)
    ? (formRaw as SettingsForm)
    : null;
  if (!form) return failure("Reload the page and try again.");
  try {
    const session = await ownerSession(form);
    if (!("ok" in session)) return session;
    let parsed: ParsedSettings;
    if (form === "plan") parsed = parsePlanForm(formData, session.document);
    else if (form === "limits") parsed = parseLimitsForm(formData);
    else if (form === "offering") parsed = parseOfferingForm(formData, session.document);
    else parsed = parseIndexForm(formData, session.document);
    if (!parsed.ok) {
      return failure(parsed.message, parsed.field === "form" ? undefined : parsed.field, form);
    }
    await updateAccountApiAdminDataSourcesSettings(
      session.accessToken,
      {
        expected_revision: parsed.expectedRevision,
        settings: parsed.sections,
        ...(parsed.reason ? { reason: parsed.reason } : {}),
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath(PAGE);
    return { status: "success", message: SAVED[form], form };
  } catch (error) {
    return serviceFailure(error, form);
  }
}

/** Make a market data pack, or change what one opens. */
export async function updateDataSourcesPack(
  _previousState: AdminDataSourcesEditState,
  formData: FormData,
): Promise<AdminDataSourcesEditState> {
  const form = "pack";
  try {
    const session = await ownerSession(form);
    if (!("ok" in session)) return session;
    const parsed = parsePackForm(formData, session.document);
    if (!parsed.ok) {
      return failure(parsed.message, parsed.field === "form" ? undefined : parsed.field, form);
    }
    await updateAccountApiAdminDataSourcesPack(
      session.accessToken,
      parsed.packId,
      {
        expected_revision: parsed.expectedRevision,
        pack: parsed.pack,
        ...(parsed.reason ? { reason: parsed.reason } : {}),
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath(PAGE);
    return {
      status: "success",
      form,
      message: `${parsed.pack.name} is saved. It opens nothing for anybody until it is marked bought from Twelve Data.`,
    };
  } catch (error) {
    return serviceFailure(error, form);
  }
}

/**
 * Mark a pack bought from Twelve Data, or not. The one record of it is the pack's add-on in the
 * plans catalogue (backend release 2), so this changes every add-on that sells the pack; taking
 * the mark off also takes the add-on off sale, which the catalogue requires.
 */
export async function setDataSourcesPackBought(
  _previousState: AdminDataSourcesEditState,
  formData: FormData,
): Promise<AdminDataSourcesEditState> {
  const packId = String(formData.get("packId") ?? "").trim();
  const form = `bought:${packId}`;
  const bought = formData.get("bought") === "yes";
  try {
    const session = await ownerSession(form);
    if (!("ok" in session)) return session;
    const pack = session.document.packs.find((entry) => entry.id === packId);
    if (!pack) return failure("Choose one of the packs and try again.", undefined, form);
    const catalogue = await fetchAccountApiAdminPlans(session.accessToken);
    const selling = (catalogue.addons ?? []).filter(
      (entry) => entry.definition.kind === "data_pack" && entry.definition.pack_id === packId,
    );
    if (selling.length === 0) {
      return failure(
        `No add-on sells ${pack.name} yet. Make one on Plans as a market data pack with the id ${packId}, then mark it bought here.`,
        undefined,
        form,
      );
    }
    for (const entry of selling) {
      await updateAccountApiAddon(
        session.accessToken,
        entry.key,
        {
          expected_revision: entry.revision,
          definition: {
            ...entry.definition,
            bought_upstream: bought,
            // A pack not bought cannot be on sale; the catalogue refuses the pair.
            offered: bought ? entry.definition.offered : false,
          },
          reason: bought ? "Bought from Twelve Data" : "No longer bought from Twelve Data",
        },
        { idempotencyKey: `portal-${randomUUID()}` },
      );
    }
    revalidatePath(PAGE);
    revalidatePath("/admin/plans");
    return {
      status: "success",
      form,
      message: bought
        ? `${pack.name} is marked bought. Put it on sale from Plans when its price is set.`
        : `${pack.name} is no longer marked bought, and is off sale. It opens nothing from the next refresh.`,
    };
  } catch (error) {
    return serviceFailure(error, form);
  }
}
