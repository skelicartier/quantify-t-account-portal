/**
 * `datetime-local` values for the admin schedule fields, which are labelled UTC.
 *
 * A `datetime-local` input has no zone: it shows and returns a bare wall clock. The email
 * schedule and the notice start and expiry are labelled "(UTC)", and the tables beside
 * them print the stored instant in UTC, so the wall clock in these fields is UTC whatever
 * zone the operator's browser is in. The label and the conversion have to agree. These
 * fields used the local-time pair in `format.ts`, so an operator in India who typed 09:00
 * under "Schedule (UTC)" queued the email for 03:30 UTC, five and a half hours early.
 *
 * Both halves are written in UTC on purpose; the bug to avoid is mixing a UTC half with a
 * local one, which is what moves an instant without anybody seeing it move.
 */

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/u;

/** The UTC wall clock a stored instant shows as in a field labelled UTC. */
export function isoToUtcInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toISOString().slice(0, 16);
}

/** The instant a value typed into a field labelled UTC means, as an ISO string. */
export function utcInputToIso(value: string | null | undefined): string {
  const match = LOCAL_INPUT.exec(value ?? "");
  if (!match) return "";
  const [, year, month, day, hours, minutes, seconds] = match;
  const instant = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hours),
    Number(minutes),
    Number(seconds ?? "0"),
  );
  const date = new Date(instant);
  // Date.UTC rolls an impossible date (31 February) into the next month; refuse it.
  if (!Number.isFinite(instant) || date.toISOString().slice(0, 16) !== value?.slice(0, 16)) {
    return "";
  }
  return date.toISOString();
}
