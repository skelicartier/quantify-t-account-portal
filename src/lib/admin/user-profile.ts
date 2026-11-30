import type { AdminProfileField } from "@/lib/admin/account-api";

/** The profile panel's fields, in the order the form shows them, with their labels and limits. */
export const ADMIN_PROFILE_FORM_FIELDS: ReadonlyArray<{
  field: AdminProfileField;
  label: string;
  max: number;
  autoComplete: string;
}> = [
  { field: "first_name", label: "First name", max: 80, autoComplete: "off" },
  { field: "last_name", label: "Last name", max: 80, autoComplete: "off" },
  { field: "display_name", label: "Display name", max: 80, autoComplete: "off" },
  { field: "phone", label: "Phone", max: 32, autoComplete: "off" },
  { field: "country", label: "Country", max: 80, autoComplete: "off" },
  { field: "company", label: "Company", max: 120, autoComplete: "off" },
];

export type AdminUserProfileState = {
  status: "idle" | "success" | "error" | "conflict";
  message: string;
};

export const INITIAL_ADMIN_USER_PROFILE_STATE: AdminUserProfileState = {
  status: "idle",
  message: "",
};

export type AdminUserEmailState = {
  status: "idle" | "success" | "error";
  message: string;
};

export const INITIAL_ADMIN_USER_EMAIL_STATE: AdminUserEmailState = { status: "idle", message: "" };

/** Strongest first, as the Account API ranks roles (`capabilities.CANONICAL_ROLES`). */
const ROLE_ORDER = [
  "owner",
  "admin",
  "support_manager",
  "billing_manager",
  "auditor",
  "support",
  "user",
] as const;

function rank(role: string): number {
  const index = (ROLE_ORDER as readonly string[]).indexOf(role);
  return index === -1 ? ROLE_ORDER.length - 1 : index;
}

/**
 * Whether a staff member may edit another account's profile: the Owner may edit anybody's;
 * anybody else only an account ranked below their own (the rule the service applies).
 */
export function mayEditProfile(actorRole: string, targetRole: string): boolean {
  return actorRole === "owner" || rank(targetRole) > rank(actorRole);
}

/**
 * Whether a staff member may change another account's address, status or staff role: the
 * Owner may for anybody; anybody else only for a customer (the founder's rule).
 */
export function mayChangeIdentity(actorRole: string, targetRole: string): boolean {
  return actorRole === "owner" || targetRole === "user";
}
