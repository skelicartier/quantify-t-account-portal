import { z } from "zod";

export const NOTIFICATION_EMAIL_QUEUE_LIMIT = 500;
export const NOTIFICATION_EMAIL_QUEUE_BODY_BYTE_LIMIT = 1_048_576;

/**
 * What the Account API refuses in notice and email text (notifications.py, `_clean_content`),
 * written the same way so the console refuses exactly that and nothing more. The old console
 * rule was wider than the service's: it matched inside words ("profile:", "metadata:") and
 * any `<` with a later `>`, so "P/E < 15 and yield > 3%" could not be sent although the
 * text is plain and is escaped wherever it is shown.
 */
const LINK_SCHEME_PATTERN = /\b(?:javascript|data|vbscript|file|ftp|http)\s*:/iu;
const MARKUP_PATTERN = /<\s*\/?\s*(?:script|iframe|object|embed|link|meta)\b/iu;

/** Why the service would refuse this text, as the end of a sentence, or `null` if it would not. */
export function contentProblem(value: string): string | null {
  const scheme = LINK_SCHEME_PATTERN.exec(value);
  if (scheme) {
    return `contains "${scheme[0].replace(/\s+/gu, "").toLowerCase()}", which reads as a link scheme. Reword it, or write links in full with https://.`;
  }
  if (MARKUP_PATTERN.test(value)) return "contains a script, frame or embed tag.";
  if (value.includes(String.fromCharCode(0))) return "contains a control character.";
  return null;
}

/** `contentProblem` as a schema check, so its sentence is the issue's message. */
export const refuseUnsafeContent = (value: string, context: z.RefinementCtx) => {
  const problem = contentProblem(value);
  if (problem) context.addIssue({ code: "custom", message: problem });
};

const safeText = (max: number) =>
  z.string().trim().min(1).max(max).superRefine(refuseUnsafeContent);

const timestamp = z.union([z.literal(""), z.iso.datetime({ offset: true })]);

export const notificationEmailInputSchema = z
  .object({
    subject: safeText(140),
    body: safeText(4000),
    scheduled_at: timestamp,
    target: z
      .object({
        mode: z.enum(["all", "active", "selected"]),
        user_ids: z.array(z.uuid()).max(5000),
        emails: z.array(z.email().max(254)).max(5000),
      })
      .strict()
      .refine(
        (target) => target.mode !== "selected" || target.user_ids.length + target.emails.length > 0,
      ),
  })
  .strict();

export const notificationEmailRevisionSchema = z.union([
  z.literal(""),
  z.string().regex(/^[A-Za-z0-9._:-]{8,64}$/u),
]);

export type NotificationEmailInput = z.infer<typeof notificationEmailInputSchema>;
export type NotificationEmailActionState = {
  status: "idle" | "success" | "error";
  message: string;
};

export const INITIAL_NOTIFICATION_EMAIL_STATE: NotificationEmailActionState = {
  status: "idle",
  message: "",
};
