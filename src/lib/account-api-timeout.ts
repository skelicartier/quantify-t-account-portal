/**
 * How long one call to the Account API may take before it is given up as unreachable.
 *
 * A stalled service (a locked database, a function that never answers) otherwise holds every
 * protected navigation, and the proxy's session read in front of it, for the platform's whole
 * function lifetime, then ends on the platform's error page instead of the console's own
 * "temporarily unavailable". Ten seconds is far above an ordinary answer, cold start included.
 *
 * Its own module so both clients share one number, and a test that replaces either client
 * does not take the number away from the other.
 */
export const ACCOUNT_API_TIMEOUT_MS = 10_000;
