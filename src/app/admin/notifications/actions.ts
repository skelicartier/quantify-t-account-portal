"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  AccountApiRequestError,
  fetchAccountApiMe,
  fetchAccountApiAdminNotifications,
  updateAccountApiAdminNotifications,
} from "@/lib/admin/account-api";
import {
  canManageNotifications,
  hasAdminPortalAccess,
  hasFreshPrivilegedAssurance,
} from "@/lib/admin/access";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";
import {
  notificationInputSchema,
  notificationRevisionSchema,
  NOTIFICATION_DOCUMENT_BYTE_LIMIT,
  type NotificationActionState,
} from "@/lib/notifications/input";

const failure = (message: string): NotificationActionState => ({ status: "error", message });

const NOTICE_FIELD_NAMES: Record<string, string> = { title: "The title", body: "The message" };

/** The first thing wrong with the notice, said about the field it is in. */
function noticeInputProblem(
  issue: { code: string; path: PropertyKey[]; message: string } | undefined,
): string {
  const [field, index, part] = issue?.path ?? [];
  if (issue?.code === "custom") {
    const label =
      typeof field === "string" && NOTICE_FIELD_NAMES[field]
        ? NOTICE_FIELD_NAMES[field]
        : field === "actions" && typeof index === "number" && part === "label"
          ? `The label of action ${index + 1}`
          : undefined;
    if (label) return `${label} ${issue.message}`;
  }
  return "Check the content, recipients, HTTPS links, and schedule.";
}

export async function saveAdminNotification(
  _previous: NotificationActionState,
  formData: FormData,
): Promise<NotificationActionState> {
  const revision = notificationRevisionSchema.safeParse(formData.get("revision"));
  const raw = formData.get("notification");
  if (
    !revision.success ||
    typeof raw !== "string" ||
    raw.length > 300_000 ||
    formData.getAll("revision").length !== 1 ||
    formData.getAll("notification").length !== 1
  ) {
    return failure("Check the notification fields and try again.");
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return failure("Check the notification fields and try again.");
  }
  const parsed = notificationInputSchema.safeParse(value);
  if (!parsed.success) return failure(noticeInputProblem(parsed.error.issues[0]));

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return failure("Sign in again to save notifications.");
    const me = await fetchAccountApiMe(accessToken);
    if (!hasAdminPortalAccess(me) || !canManageNotifications(me)) {
      return failure("This account cannot publish notifications.");
    }
    if (!hasFreshPrivilegedAssurance(await getCurrentAssurance())) {
      return failure("Confirm with your passkey before saving notifications.");
    }
    const current = await fetchAccountApiAdminNotifications(accessToken);
    if (current.revision !== revision.data)
      return failure("Notifications changed. Reload the page before saving again.");
    const note = parsed.data;
    const existing = current.notifications.find((item) => item.id === note.id);
    if (note.id && !existing)
      return failure("This notification no longer exists. Reload the page.");
    if (!note.id && current.notifications.length >= 200)
      return failure("The notification limit has been reached.");
    const saved = {
      ...note,
      id: note.id || randomUUID(),
      created_at: existing?.created_at || new Date().toISOString(),
    };
    const notifications = existing
      ? current.notifications.map((item) => (item.id === saved.id ? saved : item))
      : [...current.notifications, saved];
    const body = { notifications, expected_revision: revision.data };
    if (Buffer.byteLength(JSON.stringify(body), "utf8") > NOTIFICATION_DOCUMENT_BYTE_LIMIT) {
      return failure(
        "The notification collection is too large. Shorten messages or recipient lists before saving.",
      );
    }
    await updateAccountApiAdminNotifications(accessToken, body, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    revalidatePath("/admin/notifications");
    revalidatePath("/account/notifications");
    return {
      status: "success",
      message: saved.active ? "Notification saved." : "Notification paused.",
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.code === "notification_document_incompatible") {
        return failure(
          "Existing notifications need a source migration before editing. No changes were saved.",
        );
      }
      if (error.status === 409) {
        return failure("Notifications changed. Reload the page before saving again.");
      }
    }
    return failure(
      "Notifications could not be saved. Reload to check the latest state before trying again.",
    );
  }
}
