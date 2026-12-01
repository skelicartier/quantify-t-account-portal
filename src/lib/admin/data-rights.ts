import type { AccountApiDataRightsCell, AccountApiDataRightsSource } from "@/lib/admin/account-api";
import {
  DATA_RIGHTS_SCOPES,
  DATA_RIGHTS_SOURCE_PATTERN,
  DATA_RIGHTS_USES,
  type DataRightsOverride,
  type DataRightsScope,
  type DataRightsUse,
} from "@/lib/admin/data-rights-vocabulary";

/**
 * The data policy page's vocabulary and its form parsing.
 *
 * What each source's terms allow, and what the Owner changed, is the Account API's
 * (`GET admin/data-rights`), which reads the desktop's own licence profiles through a shared
 * file: this file holds no source and no term of its own. It names things and reads a
 * submitted form strictly.
 */

const USE_LABELS: Record<DataRightsUse, string> = {
  display: "Display",
  export: "Export",
  ai: "AI",
};

const USE_NOTES: Record<DataRightsUse, string> = {
  display: "Shown on screen",
  export: "Files, copies and prints",
  ai: "Sent to an AI model",
};

const SCOPE_LABELS: Record<DataRightsScope, string> = {
  owner_only: "Owner's account only",
  everyone: "Every account",
};

export function dataUseLabel(use: string): string {
  return (USE_LABELS as Record<string, string>)[use] ?? use;
}

export function dataUseNote(use: string): string {
  return (USE_NOTES as Record<string, string>)[use] ?? "";
}

export function scopeLabel(scope: string | null | undefined): string {
  return scope ? ((SCOPE_LABELS as Record<string, string>)[scope] ?? scope) : "";
}

/** One use of one source in words: what applies now, and where that comes from. */
export function describeCell(cell: AccountApiDataRightsCell): {
  primary: string;
  secondary: string;
  changed: boolean;
} {
  if (!cell.override) {
    return {
      primary: cell.default ? "Allowed" : "Refused",
      secondary: "Source terms",
      changed: false,
    };
  }
  const word = cell.override === "allow" ? "Allowed" : "Refused";
  const reach = scopeLabel(cell.scope);
  return {
    primary: `${word} by the Owner`,
    secondary: cell.beyond_terms
      ? `${reach} · beyond the source's terms`
      : `${reach} · terms ${cell.default ? "allow" : "refuse"}`,
    changed: true,
  };
}

/** A change in the audit trail, one side of it: "Source terms", or what the Owner set. */
export function describeSide(side: {
  override: DataRightsOverride | null;
  scope: DataRightsScope | null;
}): string {
  if (!side.override) return "Source terms";
  return `${side.override === "allow" ? "Allow" : "Deny"} · ${scopeLabel(side.scope)}`;
}

/** Whether an override lets through a use the source's own terms refuse. */
export function isBeyondTerms(
  source: AccountApiDataRightsSource,
  use: DataRightsUse,
  override: DataRightsOverride | null,
): boolean {
  return override === "allow" && !source.defaults[use];
}

/**
 * The warning a proposed change carries, in the service's own words where it sent them (they
 * are written from the same terms the desktop applies), or '' when the change does not go
 * beyond the source's terms.
 */
export function proposedWarning(
  source: AccountApiDataRightsSource,
  use: DataRightsUse,
  override: DataRightsOverride | null,
  scope: DataRightsScope | null,
): string {
  if (!isBeyondTerms(source, use, override)) return "";
  const said = scope ? source.policy[use].allow_warnings?.[scope] : "";
  if (said) return said;
  const whom = scope === "owner_only" ? "for the Owner's own account only" : "for every account";
  return `${source.provider}'s own terms do not allow this use. This allows it ${whom}, beyond those terms: the company, not the source, answers for that use.`;
}

/** What the form asks for: the source's terms again, or an allow or a deny. */
export type DataRightChoice = "terms" | DataRightsOverride;

export type ParsedDataRightForm =
  | {
      ok: true;
      source: string;
      use: DataRightsUse;
      override: DataRightsOverride | null;
      scope: DataRightsScope | null;
      expectedRevision: number;
      reason: string;
      acknowledged: boolean;
    }
  | { ok: false; field: string; message: string };

const REASON_MAX = 200;

/**
 * One submitted change, read strictly. The form names a source, a use, what to set and for
 * whom, the revision it was drawn from and a reason; nothing in it names an account. Whether
 * the change goes beyond the source's terms is decided by the caller from the service's own
 * document, never from the form.
 */
export function parseDataRightForm(formData: FormData): ParsedDataRightForm {
  const source = String(formData.get("source") ?? "").trim();
  if (!DATA_RIGHTS_SOURCE_PATTERN.test(source)) {
    return { ok: false, field: "source", message: "Choose one of the sources and try again." };
  }
  const use = String(formData.get("use") ?? "").trim();
  if (!(DATA_RIGHTS_USES as readonly string[]).includes(use)) {
    return { ok: false, field: "use", message: "Choose display, export or AI." };
  }
  const choice = String(formData.get("choice") ?? "").trim();
  if (choice !== "terms" && choice !== "allow" && choice !== "deny") {
    return { ok: false, field: "choice", message: "Choose allow, deny or the source's terms." };
  }
  const override = choice === "terms" ? null : choice;
  const rawScope = String(formData.get("scope") ?? "").trim();
  let scope: DataRightsScope | null = null;
  if (override) {
    if (!(DATA_RIGHTS_SCOPES as readonly string[]).includes(rawScope)) {
      return {
        ok: false,
        field: "scope",
        message: "Choose whether this is for your account only or for every account.",
      };
    }
    scope = rawScope as DataRightsScope;
  }
  const revision = String(formData.get("expectedRevision") ?? "").trim();
  if (!/^\d{1,9}$/u.test(revision)) {
    return { ok: false, field: "expectedRevision", message: "Reload the page and try again." };
  }
  const reason = String(formData.get("reason") ?? "")
    .trim()
    .replace(/\s+/gu, " ");
  if (reason.length > REASON_MAX) {
    return {
      ok: false,
      field: "reason",
      message: `Keep the reason to ${REASON_MAX} characters or fewer.`,
    };
  }
  return {
    ok: true,
    source,
    use: use as DataRightsUse,
    override,
    scope,
    expectedRevision: Number(revision),
    reason,
    acknowledged: formData.get("acknowledged") === "on",
  };
}

export type AdminDataRightEditState = {
  status: "idle" | "success" | "error" | "conflict";
  message: string;
  /** The field a refusal is about, so the form can mark it. */
  field?: string | undefined;
};

export const INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE: AdminDataRightEditState = {
  status: "idle",
  message: "",
};
