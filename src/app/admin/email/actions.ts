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
import { DRAFT_KEY_PATTERN } from "@/lib/admin/draft-key";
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
  if (values.length > 1 || typeof value !== "string" || !DRAFT_KEY_PATTERN.test(value)) {
    return null;
  }
  return value;
}

const EMAIL_FIELD_NAMES: Record<string, string> = { subject: "The subject", body: "The body" };

/**
 * The first thing wrong with the draft, said about the field it is in. "Check the subject,
 * body, recipients, and schedule" left the operator to guess which, and an address typo
 * among a hundred recipients was not findable from it. Everything quoted back here is the
 * operator's own text, never the service's.
 */
function emailInputProblem(
  issue: { code: string; path: PropertyKey[]; message: string } | undefined,
  value: unknown,
): string {
  const [field, list, index] = issue?.path ?? [];
  const label = typeof field === "string" ? EMAIL_FIELD_NAMES[field] : undefined;
  if (issue && label) {
    if (issue.code === "custom") return `${label} ${issue.message}`;
    if (issue.code === "too_small") return `${label} is empty.`;
    if (issue.code === "too_big") return `${label} is too long.`;
  }
  if (field === "target" && list === "emails" && typeof index === "number") {
    const typed = (value as { target?: { emails?: unknown[] } }).target?.emails?.[index];
    if (typeof typed === "string") {
      return `"${typed.slice(0, 254)}" is not an email address. Correct or remove it.`;
    }
  }
  if (field === "target") return "Choose at least one recipient.";
  if (field === "scheduled_at") return "The schedule is not a time the queue can use.";
  return "Check the subject, body, recipients, and schedule.";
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
  if (!parsed.success) return failure(emailInputProblem(parsed.error.issues[0], value));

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
