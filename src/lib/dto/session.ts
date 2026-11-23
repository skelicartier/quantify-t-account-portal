import { z } from "zod";

export type AccountSessionStatus = "active" | "expired" | "revoked";

export type AccountSessionDto = {
  id: string;
  userId: string;
  source: string;
  provider: string;
  clientInstanceId: string | null;
  deviceName: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
  status: AccountSessionStatus;
};

export type AccountActivityOutcome = "success" | "failure" | "blocked" | "unknown";

export type AccountActivityEventDto = {
  id: string;
  userId: string;
  sessionId: string | null;
  eventType: string;
  outcome: AccountActivityOutcome;
  source: string;
  occurredAt: string;
  createdAt: string;
};

const sourceSchema = z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/u);
const eventTypeSchema = z.string().regex(/^[a-z][a-z0-9_.-]{2,63}$/u);
const nullableTextSchema = z.string().nullable();

// Not `.strict()`: the mappers below build an allow-listed DTO, so a column the service adds
// later is dropped here rather than failing the page.
const sessionRowSchema = z.object({
  id: z.guid(),
  user_id: z.guid(),
  source: sourceSchema,
  provider: sourceSchema,
  client_instance_id: z.string().max(256).nullable(),
  device_name: z.string().max(200).nullable(),
  created_at: z.string(),
  last_seen_at: z.string(),
  expires_at: nullableTextSchema,
  revoked_at: nullableTextSchema,
  revoke_reason: nullableTextSchema,
});

const activityRowSchema = z.object({
  id: z.guid(),
  user_id: z.guid(),
  session_id: z.guid().nullable(),
  event_type: eventTypeSchema,
  // An outcome added after this console is shown as unknown: hiding a sign-in event from the
  // person's own activity would be worse than not naming its outcome.
  outcome: z.enum(["success", "failure", "blocked", "unknown"]).catch("unknown"),
  source: sourceSchema,
  occurred_at: z.string(),
  created_at: z.string(),
});

const ownerSchema = z.object({ user_id: z.guid() });

/**
 * The rows of one list that this console can read, in order.
 *
 * The owner check stays fatal and comes first, on every row whether or not the rest of it is
 * readable: a list that carries anyone else's row is not this person's list. Any other row
 * that does not validate is left out, so one unexpected row costs that row, not the page.
 */
function readableRows<T>(
  userId: string,
  rows: unknown,
  limit: number,
  read: (row: unknown) => T | null,
  ownerError: string,
  listError: string,
): T[] {
  const list = z.array(z.unknown()).max(limit).safeParse(rows);
  if (!list.success) throw new Error(listError);
  const readable: T[] = [];
  for (const row of list.data) {
    const owner = ownerSchema.safeParse(row);
    if (!owner.success || owner.data.user_id !== userId) throw new Error(ownerError);
    const value = read(row);
    if (value !== null) readable.push(value);
  }
  return readable;
}

function cleanText(value: string | null | undefined, maximumLength: number): string | null {
  const normalized = (value ?? "").trim().replace(/\s+/g, " ").slice(0, maximumLength);
  return normalized || null;
}

function safeDate(value: string | null | undefined): string | null {
  const normalized = cleanText(value, 80);
  return normalized && !Number.isNaN(Date.parse(normalized)) ? normalized : null;
}

function sessionStatus(
  expiresAt: string | null,
  revokedAt: string | null,
  now: Date,
): AccountSessionStatus {
  if (revokedAt) return "revoked";
  if (expiresAt && Date.parse(expiresAt) <= now.getTime()) return "expired";
  return "active";
}

export function mapAccountSessions(
  userId: string,
  rows: unknown,
  options: { now?: Date } = {},
): AccountSessionDto[] {
  const now = options.now ?? new Date();
  if (Number.isNaN(now.getTime())) throw new Error("Account sessions are invalid.");

  return readableRows(
    userId,
    rows,
    50,
    (value) => {
      const parsed = sessionRowSchema.safeParse(value);
      if (!parsed.success) return null;
      const row = parsed.data;
      const createdAt = safeDate(row.created_at);
      const lastSeenAt = safeDate(row.last_seen_at);
      if (!createdAt || !lastSeenAt) return null;
      const expiresAt = safeDate(row.expires_at);
      const revokedAt = safeDate(row.revoked_at);

      return {
        id: row.id,
        userId: row.user_id,
        source: row.source,
        provider: row.provider,
        clientInstanceId: cleanText(row.client_instance_id, 256),
        deviceName: cleanText(row.device_name, 120),
        createdAt,
        lastSeenAt,
        expiresAt,
        revokedAt,
        revokeReason: cleanText(row.revoke_reason, 200),
        status: sessionStatus(expiresAt, revokedAt, now),
      };
    },
    "Account session owner mismatch.",
    "Account sessions are invalid.",
  );
}

export function mapAccountActivityEvents(userId: string, rows: unknown): AccountActivityEventDto[] {
  return readableRows(
    userId,
    rows,
    100,
    (value) => {
      const parsed = activityRowSchema.safeParse(value);
      if (!parsed.success) return null;
      const row = parsed.data;
      const occurredAt = safeDate(row.occurred_at);
      const createdAt = safeDate(row.created_at);
      if (!occurredAt || !createdAt) return null;
      return {
        id: row.id,
        userId: row.user_id,
        sessionId: row.session_id,
        eventType: row.event_type,
        outcome: row.outcome,
        source: row.source,
        occurredAt,
        createdAt,
      };
    },
    "Account activity owner mismatch.",
    "Account activity events are invalid.",
  );
}
