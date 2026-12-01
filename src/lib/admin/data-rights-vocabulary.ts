/**
 * The data policy's fixed vocabulary: the uses, scopes and answers the service takes, and the
 * shape of a source id. Kept apart from the Account API client, which is server-only, because
 * the Owner's editor (a client component) lists them too; importing them from the client would
 * stop the page compiling.
 */

/** The three uses the policy may change, in the order the service and the desktop name them. */
export const DATA_RIGHTS_USES = ["display", "export", "ai"] as const;
export type DataRightsUse = (typeof DATA_RIGHTS_USES)[number];
/** For the Owner's own account (internal use), or for every account. */
export const DATA_RIGHTS_SCOPES = ["owner_only", "everyone"] as const;
export type DataRightsScope = (typeof DATA_RIGHTS_SCOPES)[number];
export const DATA_RIGHTS_OVERRIDES = ["allow", "deny"] as const;
export type DataRightsOverride = (typeof DATA_RIGHTS_OVERRIDES)[number];
/** A source id as the desktop's licence profiles name it. */
export const DATA_RIGHTS_SOURCE_PATTERN = /^[a-z0-9_]{1,40}$/u;
