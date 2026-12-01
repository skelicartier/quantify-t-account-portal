import { formatLabel } from "@/lib/format";

/**
 * The customer's words for what the service records. The service names events and surfaces
 * for its staff (`account.entitlement_changed`, `account_api`); a customer reads what they
 * experienced instead, never the mechanism, and never a staff word.
 */

function key(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_");
}

const EVENT_LABELS: Record<string, string> = {
  session_registered: "Signed in on a device",
  session_heartbeat: "Device checked in",
  login_success: "Signed in",
  login_failure: "Sign-in failed",
  login_failed: "Sign-in failed",
  mfa_challenge: "Extra sign-in check",
  password_changed: "Password changed",
  password_reset: "Password reset",
  email_changed: "Email changed",
  session_ended: "Signed out",
  session_revoked: "Device signed out",
  passkey_added: "Passkey added",
  passkey_removed: "Passkey removed",
  account_subscription_changed: "Plan changed",
  account_entitlement_changed: "Allowance changed by Quantify Terminal",
  account_usage_reset: "Usage reset by Quantify Terminal",
  account_trial_changed: "Trial changed by Quantify Terminal",
  account_role_changed: "Account access changed",
  account_activated: "Account turned on",
  account_deactivated: "Account turned off",
  account_deletion_requested: "Deletion requested",
  account_deletion_cancelled: "Deletion cancelled",
  plan_settings_changed: "Plan updated by Quantify Terminal",
};

/** Events a customer has no use for: the desktop's keep-alive is not something they did. */
const HIDDEN_EVENTS = new Set(["session_heartbeat"]);

/** Words that belong to the staff side; an unknown event carrying one is not spelled out. */
const STAFF_WORDS = /admin|role|entitlement|override|audit|staff|owner|secret|capabilit|legacy/u;

export function isCustomerVisibleEvent(eventType: string): boolean {
  return !HIDDEN_EVENTS.has(key(eventType));
}

export function customerEventLabel(eventType: string): string {
  const k = key(eventType);
  const known = EVENT_LABELS[k];
  if (known) return known;
  if (STAFF_WORDS.test(k)) return "Changed by Quantify Terminal";
  return formatLabel(eventType);
}

const SOURCE_LABELS: Record<string, string> = {
  portal: "Web console",
  console: "Web console",
  web: "Web console",
  desktop: "Desktop app",
  account_api: "Quantify Terminal",
  api: "Quantify Terminal",
  service: "Quantify Terminal",
  admin: "Quantify Terminal",
};

/** Where something happened, as the customer knows the places: the web console, the app. */
export function customerSourceLabel(source: string | null | undefined): string {
  if (!source) return "Quantify Terminal";
  return (
    SOURCE_LABELS[key(source)] ??
    (STAFF_WORDS.test(key(source)) ? "Quantify Terminal" : formatLabel(source))
  );
}

/**
 * The AI a plan uses, as a customer compares it: how strong, never the vendor's model id or
 * product name, which are the staff's business and change under the customer.
 */
export function customerModelLabel(model: string | null | undefined): string {
  const k = key(String(model ?? ""));
  if (!k) return "";
  if (k.includes("opus")) return "Strongest";
  if (k.includes("haiku")) return "Fast";
  return "Standard";
}
