import type { AccountApiAccountLifecycle } from "@/lib/admin/account-api";

type LifecycleRows = Pick<AccountApiAccountLifecycle, "exports" | "deletion">;

/**
 * This person's own export and deletion rows as one string: each row's id and status.
 *
 * The lifecycle `revision` belongs to one document every account shares, so another
 * customer's export, or a worker pass, moves it while this person's page is open. The Data
 * page sends this string with each form, and the action compares it with a fresh read: when
 * the person's own rows are as the page showed them, what they confirmed still holds, and the
 * request goes ahead against the current revision instead of being refused as stale.
 */
export function lifecycleRowsFingerprint(lifecycle: LifecycleRows): string {
  const exports = lifecycle.exports.map((item) => `${item.id}:${item.status}`).join(",");
  const requests = lifecycle.deletion.requests.map((item) => `${item.id}:${item.status}`).join(",");
  const active = lifecycle.deletion.active
    ? `${lifecycle.deletion.active.id}:${lifecycle.deletion.active.status}`
    : "";
  return `e=${exports}|d=${requests}|a=${active}`;
}
