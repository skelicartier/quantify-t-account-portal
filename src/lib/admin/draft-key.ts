/**
 * A key for one draft of a form whose submission must happen once: made when the draft is
 * first sent, kept across a refusal, and used by the action as the idempotency key, so a
 * retry of the same draft is answered from the first attempt instead of repeating it.
 */
export function newDraftKey(): string {
  return crypto.randomUUID();
}

/** The shape `newDraftKey` makes, which is the only one an action accepts. */
export const DRAFT_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
