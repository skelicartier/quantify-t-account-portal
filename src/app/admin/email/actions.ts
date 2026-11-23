"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  AccountApiRequestError,
  enqueueAccountApiAdminNotificationEmail,
  fetchAccountApiAdminNotificationEmailQueue,
  fetchAccountApiMe,
} from "@/lib/admin/account-api";
import {
  canManageNotifications,
  hasAdminPortalAccess,
  hasFreshPrivilegedAssurance,
} from "@/lib/admin/access";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import {
  NOTIFICATION_EMAIL_QUEUE_BODY_BYTE_LIMIT,
  NOTIFICATION_EMAIL_QUEUE_LIMIT,
  notificationEmailInputSchema,
  notificationEmailRevisionSchema,
  type NotificationEmailActionState,
} from "@/lib/notifications/email-input";
import { createServerAzureClient } from "@/lib/supabase/server";

const failure = (message: string): NotificationEmailActionState => ({
  status: "error",
  message,
});

const COMPOSE_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * The composer's key for this draft, made once in the browser and sent with every attempt
 * at it. Used as the idempotency key, so a retry of a draft the service already queued is
 * answered from that first attempt instead of queueing it again. Absent from a form sent
 * before the page hydrated, which then gets a key of its own; anything else is refused.
 */
function composeKey(formData: FormData): string | null | undefined {
  const values = formData.getAll("composeKey");
  if (values.length === 0) return undefined;
  const value = values[0];
  if (values.length > 1 || typeof value !== "string" || !COMPOSE_KEY_PATTERN.test(value)) {
    return null;
  }
  return value;
}

export async function enqueueAdminEmail(
  _previous: NotificationEmailActionState,
  formData: FormData,
): Promise<NotificationEmailActionState> {
  const revision = notificationEmailRevisionSchema.safeParse(formData.get("revision"));
  const raw = formData.get("email");
  const key = composeKey(formData);
  if (
    !revision.success ||
    key === null ||
    typeof raw !== "string" ||
    Buffer.byteLength(raw, "utf8") > NOTIFICATION_EMAIL_QUEUE_BODY_BYTE_LIMIT ||
    formData.getAll("revision").length !== 1 ||
    formData.getAll("email").length !== 1
  ) {
    return failure("Check the email fields and try again.");
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return failure("Check the email fields and try again.");
  }
  const parsed = notificationEmailInputSchema.safeParse(value);
  if (!parsed.success) return failure("Check the subject, body, recipients, and schedule.");

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return failure("Sign in again to queue email.");
    const me = await fetchAccountApiMe(accessToken);
    if (!hasAdminPortalAccess(me) || !canManageNotifications(me)) {
      return failure("This account cannot queue email.");
    }
    if (!hasFreshPrivilegedAssurance(await getCurrentAssurance())) {
      return failure("Confirm with your passkey before queueing email.");
    }
    const current = await fetchAccountApiAdminNotificationEmailQueue(accessToken);
    if (current.revision !== revision.data)
      return failure("The email queue changed. Reload the page before queueing again.");
    if (current.jobs.length >= NOTIFICATION_EMAIL_QUEUE_LIMIT)
      return failure("The email queue is full.");
    await enqueueAccountApiAdminNotificationEmail(
      accessToken,
      { ...parsed.data, expected_revision: revision.data },
      { idempotencyKey: `portal-email-${key ?? randomUUID()}` },
    );
    revalidatePath("/admin/email");
    return { status: "success", message: "Email queued." };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 409) {
        return failure("The email queue changed. Reload the page before queueing again.");
      }
      if (error.code === "quota_exceeded") {
        return failure("The email queue quota has been reached. Retry later.");
      }
    }
    return failure("Email could not be queued. Reload to check the latest queue before retrying.");
  }
}
