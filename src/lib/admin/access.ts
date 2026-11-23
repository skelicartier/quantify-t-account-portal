import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import { normaliseAccessStatus, type AccessStatus } from "@/lib/account/access";
import { heartbeatAccountApiSession as sendSessionHeartbeat } from "@/lib/account/session-lifecycle";
import { afterResponse } from "@/lib/after-response";
import {
  fetchReleaseCatalogue,
  releaseApiConfigured,
  type ReleaseCatalogue,
} from "@/lib/admin/release-api";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import {
  accessStatusOf,
  AccountApiRequestError,
  AccountApiUnavailableError,
  ADMIN_ENTRY_CAPABILITY,
  AUDIT_EVENTS_CAPABILITY,
  CONFIGURATION_CAPABILITY,
  COUPONS_READ_CAPABILITY,
  COUPONS_WRITE_CAPABILITY,
  DATA_RIGHTS_READ_CAPABILITY,
  DATA_RIGHTS_WRITE_CAPABILITY,
  fetchAccountApiAdminCouponRedemptions,
  fetchAccountApiAdminCoupons,
  fetchAccountApiAdminDataRights,
  fetchAccountApiAdminDataSources,
  CREDENTIAL_STATUS_CAPABILITY,
  SECRETS_READ_CAPABILITY,
  SECRETS_WRITE_CAPABILITY,
  fetchAccountApiAdminSecrets,
  fetchAccountApiAdminReports,
  fetchAccountApiAdminNotificationEmailQueue,
  fetchAccountApiAdminNotifications,
  fetchAccountApiAdminAuditEvents,
  fetchAccountApiAdminConfiguration,
  fetchAccountApiAdminCredentialStatus,
  fetchAccountApiAdminMetrics,
  fetchAccountApiAdminOverview,
  fetchAccountApiAdminReleaseFiles,
  fetchAccountApiAdminReleaseStatus,
  fetchAccountApiAdminPlans,
  fetchAccountApiAdminSubscriptions,
  fetchAccountApiAdminUser,
  fetchAccountApiAdminUsers,
  fetchAccountApiAdminUserEntitlements,
  fetchAccountApiAdminUserBilling,
  fetchAccountApiAdminUserProfile,
  fetchAccountApiAdminUserUsage,
  fetchAccountApiMe as fetchAccountApiMeUncached,
  fetchAccountApiRoleReport,
  ENTITLEMENT_CHANGED_EVENT,
  NOTIFICATIONS_CAPABILITY,
  PLAN_SETTINGS_CHANGED_EVENT,
  PLANS_WRITE_CAPABILITY,
  RELEASE_PUBLISH_CAPABILITY,
  RELEASE_STATUS_CAPABILITY,
  ROLE_REPORT_CAPABILITY,
  STAFF_WRITE_CAPABILITY,
  SUBSCRIPTION_CHANGED_EVENT,
  SUBSCRIPTION_WRITE_CAPABILITY,
  SUPPORT_MANAGE_CAPABILITY,
  fetchAccountApiAdminStaff,
  fetchAccountApiAdminSupport,
  fetchAccountApiAdminSupportConversation,
  SUPPORT_READ_ALL_CAPABILITY,
  SUPPORT_READ_CAPABILITY,
  SUPPORT_REPLY_CAPABILITY,
  USAGE_RESET_EVENT,
  type AccountApiAdminConfiguration,
  type AccountApiAdminCouponRedemptions,
  type AccountApiAdminCoupons,
  type AccountApiAdminDataRights,
  type AccountApiAdminDataSources,
  type AccountApiAdminOverview,
  type AccountApiAdminCredentialStatus,
  type AccountApiAdminNotificationEmailQueue,
  type AccountApiAdminNotifications,
  type AccountApiAdminAuditEvents,
  type AccountApiAdminAuditFilters,
  type AccountApiAdminMetrics,
  type AccountApiAdminReports,
  type AccountApiAdminPlans,
  type AccountApiAdminReleaseFiles,
  type AccountApiAdminReleaseStatus,
  type AccountApiAdminSubscriptions,
  type AccountApiSubscriptionFilters,
  type AccountApiAdminUserDetail,
  type AccountApiAdminUserFilters,
  type AccountApiAdminUsers,
  type AccountApiSupportSummary,
  type AccountApiAdminUserEntitlements,
  type AccountApiAdminUserBilling,
  type AccountApiAdminUserProfile,
  type AccountApiAdminUserUsage,
  type AccountApiAdminSecrets,
  type AccountApiAdminStaff,
  type AccountApiAdminSupport,
  type AccountApiAdminSupportConversation,
  type AccountApiMe,
  type AccountApiRoleReport,
} from "@/lib/admin/account-api";
import { COUPON_CODE_PATTERN, normaliseCouponCode } from "@/lib/admin/coupons";
import { isAssignableRole } from "@/lib/admin/role-labels";
import type { AssuranceState } from "@/lib/auth/assurance";
import { createServerAzureClient } from "@/lib/supabase/server";

// One `/me` per request: the console shell asks "may this person see Admin?" and every
// admin page asks "who is this?"; both answers come from the same call.
const fetchAccountApiMe = cache(fetchAccountApiMeUncached);

/** Which parts of the dashboard could not be loaded; the page renders around them. */
export type AdminDashboardDegradation = "metrics" | "role-report" | "overview";

export type AdminDashboardAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      metrics: AccountApiAdminMetrics | null;
      roleReport: AccountApiRoleReport | null;
      /**
       * The key numbers, from `admin/overview` (backend release 2): counted in SQL over every
       * account, revenue and AI spend and market data included. `null` when it could not be
       * read, or the Account API predates it; the page then says the numbers were not read.
       */
      overview?: AccountApiAdminOverview | null | undefined;
      /** Whether this caller may see the key numbers at all (`overview:read`). */
      overviewAllowed?: boolean | undefined;
      /** Applications awaiting review; `null` when the count could not be read. */
      pendingApplications: number | null;
      degraded: AdminDashboardDegradation[];
      /**
       * The worklists on the Overview. Each is read beside the figures and fails on its own
       * to `null`, which the page says in place; none of them can take the page down.
       */
      worklists?: AdminDashboardWorklists | undefined;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe };

export type AdminDashboardWorklists = {
  /** The first applications waiting for a decision, oldest work first as the service orders it. */
  pending: AccountApiAdminUsers["users"] | null;
  /** The newest accounts. */
  newest: AccountApiAdminUsers["users"] | null;
  /** The first trials ending in the next seven days, as the service filters them. */
  trials: AccountApiAdminSubscriptions | null;
  /** The first accounts whose payment is past due, as the service filters them. */
  payments: AccountApiAdminSubscriptions | null;
  /** The support queue's standing, for a caller who may read it; `null` otherwise or on failure. */
  support: { open: number; waiting: number; unread: number } | null;
};

/** How many rows each worklist on the Overview shows. */
export const DASHBOARD_WORKLIST_ROWS = 6;

export type AdminEntry = { me: AccountApiMe; canEnterAdmin: boolean };

export type AdminRoleReportAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      roleReport: AccountApiRoleReport;
      includeMatches: boolean;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof ROLE_REPORT_CAPABILITY;
    };

export type AdminUsersAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      /** `null` when the directory read failed; the page shows an inline retry state. */
      users: AccountApiAdminUsers | null;
      /** `null` when the metrics read failed; the KPI strip and charts are simply absent. */
      metrics: AccountApiAdminMetrics | null;
      /** Applications awaiting review; `null` when the count could not be read. */
      pendingApplications: number | null;
      filters: AccountApiAdminUserFilters;
      limit: number;
      offset: number;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe };

export type AdminUserDetailAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      detail: AccountApiAdminUserDetail;
      /** `null` when the usage read failed; the subscription card says so and stays. */
      usage: AccountApiAdminUserUsage | null;
      /**
       * The account's resolved document as the operator reads it: every limit with what
       * was used and where it came from (plan, trial or override). `null` when it could not
       * be read; the section says so and keeps the plan form.
       */
      entitlements?: AccountApiAdminUserEntitlements | null;
      /** The editable profile fields and the version an edit names; `null` when unreadable. */
      profile?: AccountApiAdminUserProfile["profile"] | null;
      /** `null` when billing could not be read (or is not served yet); the section says so. */
      billing?: AccountApiAdminUserBilling | null;
      /**
       * This account's support conversations, from the queue as this caller may read it.
       * `undefined` for a caller without support access; `null` when the queue could not be read.
       */
      support?: AccountApiSupportSummary[] | null;
    }
  | { status: "not-found"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe };

export type AdminAuditEventsAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      auditEvents: AccountApiAdminAuditEvents;
      filters: AccountApiAdminAuditFilters;
      limit: number;
      offset: number;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof AUDIT_EVENTS_CAPABILITY;
    };

export type AdminReportsAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      reports: AccountApiAdminReports;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof AUDIT_EVENTS_CAPABILITY;
    };

export type AdminNotificationsAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      notifications: AccountApiAdminNotifications;
      evaluatedAt: number;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof NOTIFICATIONS_CAPABILITY;
    };

export type AdminEmailAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      queue: AccountApiAdminNotificationEmailQueue;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof NOTIFICATIONS_CAPABILITY;
    };

export type AdminConfigurationAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      configuration: AccountApiAdminConfiguration;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof CONFIGURATION_CAPABILITY;
    };

export type AdminCredentialStatusAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      credentialStatus: AccountApiAdminCredentialStatus;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof CREDENTIAL_STATUS_CAPABILITY;
    };

/**
 * The managed credential inventory.
 *
 * `unavailable` is an arm of its own rather than a thrown error because the two bad
 * outcomes read identically once they reach a table: a page that renders twenty-one
 * "not configured" rows during a storage problem says "someone deleted every key", which
 * is the single worst thing this page could say at 2am. The arm exists so the page can
 * say "this could not be read" instead — and so that it renders no table at all.
 */
export type AdminSecretsAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      secrets: AccountApiAdminSecrets;
      /** Whether this person may change a credential, as opposed to only look at one. */
      canWrite: boolean;
    }
  | { status: "unavailable"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof SECRETS_READ_CAPABILITY;
    };

/**
 * Access control: who is staff.
 *
 * `canGrant` is what the service said this caller may do, not what their role suggests.
 * Reading the directory needs only console access; changing it is a separate capability,
 * and a page that guessed would offer a control the API refuses.
 */
export type AdminStaffAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      staff: AccountApiAdminStaff;
    }
  | {
      status: "unavailable";
      me: AccountApiMe;
      assurance: AssuranceState;
      /**
       * Why the directory is missing, and the id that finds it in the service's logs.
       *
       * The page said only "could not be read" for every cause — a missing capability, an
       * unreachable service, and a response this console refused to parse all produced one
       * sentence, and each needs a different response from whoever is looking at it. A
       * console that cannot say which is not diagnosable from the screen, which is what
       * made a live failure here impossible to act on.
       */
      reason: "forbidden" | "unreachable" | "unreadable";
      correlationId: string | null;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof ADMIN_ENTRY_CAPABILITY;
    };

/**
 * The support queue.
 *
 * `unavailable` rather than an empty queue when the store cannot be read: an empty desk
 * page says "nobody needs help", which is the one wrong answer to give somebody who has
 * opened it to find out.
 */
export type AdminSupportAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      support: AccountApiAdminSupport;
    }
  | { status: "unavailable"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof SUPPORT_READ_CAPABILITY;
    };

/** One conversation. `not-found` covers both "no such thread" and "not yours to read". */
export type AdminSupportConversationAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      conversation: AccountApiAdminSupportConversation["conversation"];
      canReply: boolean;
      canManage: boolean;
    }
  | { status: "not-found"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "unavailable"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof SUPPORT_READ_CAPABILITY;
    };

/** Why the release catalogue is missing; the page renders the rest either way. */
export type ReleaseCatalogueFailure = "unconfigured" | "unreachable" | "forbidden";

export type AdminReleaseStatusAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      releaseStatus: AccountApiAdminReleaseStatus;
      /** Whether this account holds `releases:publish`; the form is read-only without it. */
      canPublish: boolean;
      catalogue: ReleaseCatalogue | null;
      catalogueFailure: ReleaseCatalogueFailure | null;
      /** The desktop installers on record; null when the Account API could not list them. */
      installerFiles?: AccountApiAdminReleaseFiles | null;
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof RELEASE_STATUS_CAPABILITY;
    };

/**
 * Discount codes.
 *
 * `unavailable` rather than an empty table when the list cannot be read, for the reason the
 * credential page has one: "no codes" is a statement about what customers can use, and it
 * must not be made because a read failed. `canWrite` is the capability the service resolved,
 * so a read-only administrator is never shown a form the service would refuse.
 */
export type AdminCouponsAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      coupons: AccountApiAdminCoupons;
      canWrite: boolean;
    }
  | { status: "unavailable"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof COUPONS_READ_CAPABILITY;
    };

/** One code, with every use of it. `not-found` covers a code that does not exist. */
export type AdminCouponDetailAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      detail: AccountApiAdminCouponRedemptions;
      canWrite: boolean;
    }
  | { status: "not-found"; me: AccountApiMe; assurance: AssuranceState; code: string }
  | { status: "unavailable"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof COUPONS_READ_CAPABILITY;
    };

/**
 * The Owner's data policy. Owner and Admin read it (`data-rights:read`); `canEdit` is the
 * capability this session holds and the service's own answer together, so an Admin is never
 * shown a control the service would refuse. `unavailable` rather than an empty table when it
 * cannot be read: "no source is changed" is a statement about what leaves the terminal, and it
 * must not be made because a read failed.
 */
export type AdminDataRightsAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      document: AccountApiAdminDataRights;
      canEdit: boolean;
    }
  | { status: "unavailable"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof DATA_RIGHTS_READ_CAPABILITY;
    };

/**
 * Data sources: the market-data service's state and the Owner's settings. Owner and Admin read
 * it (`secrets:read`, as the service checks); `canEdit` is the Owner's `plans:write`. When the
 * page cannot be read it says why: an Account API that does not serve the route yet
 * (`not-served`) is a deploy to make, not an outage.
 */
export type AdminDataSourcesAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      document: AccountApiAdminDataSources;
      canEdit: boolean;
    }
  | {
      status: "unavailable";
      me: AccountApiMe;
      assurance: AssuranceState;
      reason: "not-served" | "unreachable";
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe }
  | {
      status: "capability-required";
      me: AccountApiMe;
      assurance: AssuranceState;
      capability: typeof SECRETS_READ_CAPABILITY;
    };

/** Which parts of the subscriptions page could not be loaded; the page renders around them. */
export type AdminSubscriptionsDegradation = "accounts" | "changes";

export type AdminSubscriptionsAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      /**
       * The list and the distribution, from one read. `null` when it failed; the change log
       * still renders.
       */
      subscriptions: AccountApiAdminSubscriptions | null;
      filters: AccountApiSubscriptionFilters;
      limit: number;
      offset: number;
      changes: AccountApiAdminAuditEvents["events"];
      canReadChanges: boolean;
      degraded: AdminSubscriptionsDegradation[];
    }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe };

/**
 * The plans. Everybody who administers accounts reads them; `canEdit` is the service's own
 * answer for this caller (the Owner) and every control on the page is built from it, so an
 * Admin is never shown a button that would be refused.
 */
export type AdminPlansAccess =
  | {
      status: "authorized";
      me: AccountApiMe;
      assurance: AssuranceState;
      plans: AccountApiAdminPlans;
      canEdit: boolean;
    }
  | { status: "unavailable"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "mfa-required"; me: AccountApiMe; assurance: AssuranceState }
  | { status: "forbidden"; me: AccountApiMe };

/**
 * Whether this session may enter the console's administrative area.
 *
 * The capability behind it is `account:read-any` — entering the admin area and reading
 * another account are the same permission, not two. Pages that read other accounts need
 * no second check, and pages that *write* add their own capability on top.
 */
export function hasAdminPortalAccess(me: AccountApiMe): boolean {
  return me.capabilities.includes(ADMIN_ENTRY_CAPABILITY);
}

export function canReadRoleReport(me: AccountApiMe): boolean {
  return me.capabilities.includes(ROLE_REPORT_CAPABILITY);
}

export function canReadAuditEvents(me: AccountApiMe): boolean {
  return me.capabilities.includes(AUDIT_EVENTS_CAPABILITY);
}

export function canManageNotifications(me: AccountApiMe): boolean {
  return me.capabilities.includes(NOTIFICATIONS_CAPABILITY);
}

export function canReadConfiguration(me: AccountApiMe): boolean {
  return me.capabilities.includes(CONFIGURATION_CAPABILITY);
}

export function canReadCredentialStatus(me: AccountApiMe): boolean {
  return me.capabilities.includes(CREDENTIAL_STATUS_CAPABILITY);
}

export function canManageSubscriptions(me: AccountApiMe): boolean {
  return me.capabilities.includes(SUBSCRIPTION_WRITE_CAPABILITY);
}

export function canEditPlans(me: AccountApiMe): boolean {
  return me.capabilities.includes(PLANS_WRITE_CAPABILITY);
}

export function canReadManagedSecrets(me: AccountApiMe): boolean {
  return me.capabilities.includes(SECRETS_READ_CAPABILITY);
}

export function canWriteManagedSecrets(me: AccountApiMe): boolean {
  return me.capabilities.includes(SECRETS_WRITE_CAPABILITY);
}

export function canReadReleaseStatus(me: AccountApiMe): boolean {
  return me.capabilities.includes(RELEASE_STATUS_CAPABILITY);
}

export function canPublishRelease(me: AccountApiMe): boolean {
  return me.capabilities.includes(RELEASE_PUBLISH_CAPABILITY);
}

/**
 * Whether this account must clear AAL2 before the console will show it anything.
 *
 * Every role except `user` is staff, and every staff role can read somebody else's
 * account — an Auditor reads the whole audit trail, a Billing manager changes what an
 * account may do. Derived from the role list rather than written out, so a role added to
 * the vocabulary is gated by default instead of quietly skipping the gate.
 */
export function hasPrivilegedRole(me: AccountApiMe): boolean {
  return isAssignableRole(me.role.effective) && me.role.effective !== "user";
}

export function canReadSupport(me: AccountApiMe): boolean {
  return me.capabilities.includes(SUPPORT_READ_CAPABILITY);
}

export function canReadAllSupport(me: AccountApiMe): boolean {
  return me.capabilities.includes(SUPPORT_READ_ALL_CAPABILITY);
}

export function canReplyToSupport(me: AccountApiMe): boolean {
  return me.capabilities.includes(SUPPORT_REPLY_CAPABILITY);
}

export function canManageSupport(me: AccountApiMe): boolean {
  return me.capabilities.includes(SUPPORT_MANAGE_CAPABILITY);
}

export function canManageStaff(me: AccountApiMe): boolean {
  return me.capabilities.includes(STAFF_WRITE_CAPABILITY);
}

export function canReadCoupons(me: AccountApiMe): boolean {
  return me.capabilities.includes(COUPONS_READ_CAPABILITY);
}

export function canWriteCoupons(me: AccountApiMe): boolean {
  return me.capabilities.includes(COUPONS_WRITE_CAPABILITY);
}

/** The company's revenue, AI spend and market data on the Overview: Owner and Admin. */
export const OVERVIEW_READ_CAPABILITY = "overview:read";

export function canReadOverview(me: AccountApiMe): boolean {
  return me.capabilities.includes(OVERVIEW_READ_CAPABILITY);
}

export function canReadDataRights(me: AccountApiMe): boolean {
  return me.capabilities.includes(DATA_RIGHTS_READ_CAPABILITY);
}

export function canEditDataRights(me: AccountApiMe): boolean {
  return me.capabilities.includes(DATA_RIGHTS_WRITE_CAPABILITY);
}

export function hasSatisfiedPrivilegedAssurance(assurance: AssuranceState): boolean {
  if (!assurance.levelReadable || !assurance.factorsReadable) return false;
  if (assurance.requiredLevel === "aal1") {
    return assurance.currentLevel === "aal1" || assurance.currentLevel === "aal2";
  }
  return assurance.requiredLevel === "aal2" && assurance.currentLevel === "aal2";
}

/**
 * Whether this session may change things, not only read them. The service wants a
 * passkey proof from the last quarter of an hour for a write that changes an account, a
 * role, a plan, a credential or a notice, and refuses with a bare 403 otherwise. Asking
 * here first lets the form say "confirm with your passkey" instead of "not authorized".
 */
export function hasFreshPrivilegedAssurance(assurance: AssuranceState): boolean {
  if (!hasSatisfiedPrivilegedAssurance(assurance)) return false;
  const passkey = assurance.passkey;
  return !passkey || !passkey.required || passkey.fresh;
}

function isAccountApiNotFound(error: unknown): boolean {
  return (
    (error instanceof AccountApiRequestError && error.status === 404) ||
    (typeof error === "object" &&
      error !== null &&
      "status" in error &&
      (error as { status?: unknown }).status === 404)
  );
}

function loginDestination(nextPath: string): string {
  return `/login?next=${encodeURIComponent(nextPath)}`;
}

async function currentAccessToken(nextPath = "/admin"): Promise<string> {
  let token: string | null;
  try {
    const azure = await createServerAzureClient({ cookieWriteMode: "best-effort" });
    token = azure.getAccessToken()?.trim() || null;
  } catch {
    throw new AccountApiUnavailableError();
  }
  if (!token) redirect(loginDestination(nextPath));
  // Every loader asks who this is and then what the session owes. The second question is
  // started here so the two travel together; each loader still awaits the answer (read once
  // per request, and it never rejects) before it shows anything.
  void getCurrentAssurance();
  return token;
}

/**
 * Tell the Account API this session is still in use, after the page has gone out. It was
 * awaited before every administration page rendered, a write that nothing on the page
 * reads.
 */
async function heartbeatAccountApiSession(accessToken: string): Promise<void> {
  afterResponse(() => sendSessionHeartbeat(accessToken));
}

async function currentAccountApiIdentity(nextPath: string): Promise<{
  accessToken: string;
  me: AccountApiMe;
}> {
  const accessToken = await currentAccessToken(nextPath);
  try {
    const me = await fetchAccountApiMe(accessToken);
    await heartbeatAccountApiSession(accessToken);
    return { accessToken, me };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) {
      redirect(loginDestination(nextPath));
    }
    throw error;
  }
}

/**
 * The signed-in caller for the desktop handoff page. A signed-out visitor is sent to
 * sign in and comes back to the same handoff afterwards.
 */
export async function getDesktopConnectIdentity(nextPath: string): Promise<{
  accessToken: string;
  me: AccountApiMe;
}> {
  return currentAccountApiIdentity(nextPath);
}

/**
 * The signed-in caller's Account API identity, for the console shell.
 *
 * Fails closed to `null` on every problem — no token, a 401, an outage — because the
 * shell must still render the account pages; it only decides whether the Admin
 * section is offered. The pages themselves keep their own hard gates.
 */
export const getAdminEntry = cache(async (): Promise<AdminEntry | null> => {
  try {
    const azure = await createServerAzureClient({ cookieWriteMode: "best-effort" });
    const token = azure.getAccessToken()?.trim();
    if (!token) return null;
    const me = await fetchAccountApiMe(token);
    return { me, canEnterAdmin: hasAdminPortalAccess(me) };
  } catch {
    return null;
  }
});

/**
 * The signed-in account's access status as `me` reports it — pending, approved or declined,
 * read from the database the way the access gate reads it — from the same one `me` per
 * request the role comes from. Null on every problem, and from a service whose `me` predates
 * the field, so the caller can fall back rather than guess.
 */
export const getAccountAccessStatus = cache(async (): Promise<AccessStatus | null> => {
  try {
    const azure = await createServerAzureClient({ cookieWriteMode: "best-effort" });
    const token = azure.getAccessToken()?.trim();
    if (!token) return null;
    return normaliseAccessStatus((await fetchAccountApiMe(token)).user.access_status);
  } catch {
    return null;
  }
});

/**
 * How many applications are waiting for a decision.
 *
 * One row of the queue is asked for and the service's own count is read off it. The row
 * is checked too: a service that does not know the filter ignores it and answers with the
 * whole directory, and its total would then be every account, not the queue. Never
 * throws — the number is a prompt on a page that must render without it.
 */
async function countPendingApplications(accessToken: string): Promise<number | null> {
  try {
    const page = await fetchAccountApiAdminUsers(accessToken, {
      limit: 1,
      offset: 0,
      access: "pending",
    });
    const first = page.users[0];
    if (!first) return 0;
    if (accessStatusOf(first.user) !== "pending") return null;
    return page.pagination.total ?? null;
  } catch {
    return null;
  }
}

export const getAdminDashboardAccess = cache(async (): Promise<AdminDashboardAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  // Each panel degrades on its own: an aggregate read that times out must not take the
  // operator's identity, capabilities, and navigation down with it.
  const reads = Promise.allSettled([
    fetchAccountApiAdminMetrics(accessToken),
    canReadRoleReport(me)
      ? fetchAccountApiRoleReport(accessToken, { includeMatches: false })
      : Promise.resolve(null),
  ]);
  // The key numbers in one read the service aggregates in SQL; the worklists are small,
  // filtered pages beside it, never a scan of every account.
  // The company's revenue and spend are the Owner's and Admins' (`overview:read`); for anyone
  // else the page shows the queues without them, and nothing is asked.
  const mayReadOverview = canReadOverview(me);
  const overviewRead = mayReadOverview
    ? fetchAccountApiAdminOverview(accessToken).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      )
    : Promise.resolve({ ok: false as const, error: null });
  const queue = readPendingQueue(accessToken, DASHBOARD_WORKLIST_ROWS);
  const firstAccounts = (filters: AccountApiSubscriptionFilters) =>
    fetchAccountApiAdminSubscriptions(accessToken, { filters, limit: DASHBOARD_WORKLIST_ROWS })
      .then((page) => page as AccountApiAdminSubscriptions | null)
      .catch(() => null);
  const worklistReads = Promise.all([
    fetchAccountApiAdminUsers(accessToken, { limit: DASHBOARD_WORKLIST_ROWS, offset: 0 })
      .then((page) => page.users)
      .catch(() => null),
    firstAccounts({ trial_ending: true }),
    firstAccounts({ past_due: true }),
    canReadSupport(me) ? readSupportStanding(accessToken) : Promise.resolve(null),
  ]);
  const [metricsResult, roleReportResult] = await reads;
  const overviewResult = await overviewRead;
  const pending = await queue;
  const [newest, trials, payments, support] = await worklistReads;
  if (
    !overviewResult.ok &&
    overviewResult.error instanceof AccountApiRequestError &&
    overviewResult.error.status === 401
  ) {
    throw overviewResult.error;
  }
  const overview = overviewResult.ok ? overviewResult.value : null;
  const degraded: AdminDashboardDegradation[] = [];
  if (metricsResult.status === "rejected") degraded.push("metrics");
  if (roleReportResult.status === "rejected") degraded.push("role-report");
  if (mayReadOverview && !overview) degraded.push("overview");

  return {
    status: "authorized",
    me,
    assurance,
    metrics: metricsResult.status === "fulfilled" ? metricsResult.value : null,
    roleReport: roleReportResult.status === "fulfilled" ? roleReportResult.value : null,
    overview,
    overviewAllowed: mayReadOverview,
    // The service's own count over every account when it has it; the queue's otherwise.
    pendingApplications: overview ? overview.approvals.pending : pending.count,
    degraded,
    worklists: { pending: pending.rows, newest, trials, payments, support },
  };
});

/**
 * The first applications waiting for a decision and the service's count of them, from one
 * read. The rows are checked as `countPendingApplications` checks them: a service that ignores
 * the filter answers with the whole directory, and that is neither the queue nor its count.
 */
async function readPendingQueue(
  accessToken: string,
  limit: number,
): Promise<{ count: number | null; rows: AccountApiAdminUsers["users"] | null }> {
  try {
    const page = await fetchAccountApiAdminUsers(accessToken, {
      limit,
      offset: 0,
      access: "pending",
    });
    const first = page.users[0];
    if (!first) return { count: 0, rows: [] };
    if (page.users.some((row) => accessStatusOf(row.user) !== "pending")) {
      return { count: null, rows: null };
    }
    return { count: page.pagination.total ?? null, rows: page.users };
  } catch {
    return { count: null, rows: null };
  }
}

/** The support queue as counts: open, waiting on the customer, and unread. Never throws. */
async function readSupportStanding(
  accessToken: string,
): Promise<{ open: number; waiting: number; unread: number } | null> {
  try {
    const queue = await fetchAccountApiAdminSupport(accessToken);
    // The service's counts when it sends them (backend release 2); otherwise counted here.
    const byStatus = queue.counts?.by_status;
    return {
      open: byStatus?.open ?? queue.conversations.filter((item) => item.status === "open").length,
      waiting:
        byStatus?.pending ?? queue.conversations.filter((item) => item.status === "pending").length,
      unread: queue.counts?.unread ?? queue.unread,
    };
  } catch {
    return null;
  }
}

export const getAdminRoleReportAccess = cache(
  async (includeMatches: boolean): Promise<AdminRoleReportAccess> => {
    const { accessToken, me } = await currentAccountApiIdentity("/admin/roles");

    if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
      return { status: "mfa-required", me, assurance };
    }

    if (!canReadRoleReport(me)) {
      return {
        status: "capability-required",
        me,
        assurance,
        capability: ROLE_REPORT_CAPABILITY,
      };
    }

    return {
      status: "authorized",
      me,
      assurance,
      includeMatches,
      roleReport: await fetchAccountApiRoleReport(accessToken, { includeMatches }),
    };
  },
);

export const getAdminUsersAccess = cache(
  async (
    limit: number,
    offset: number,
    filters: AccountApiAdminUserFilters = {},
  ): Promise<AdminUsersAccess> => {
    const { accessToken, me } = await currentAccountApiIdentity("/admin/users");

    if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
      return { status: "mfa-required", me, assurance };
    }

    // The directory and the KPI strip fail independently; a metrics outage must never
    // hide the accounts and vice versa.
    // The directory is asked first and the queue's count beside it; the count answers
    // null on any failure, so only the two reads below can fail the page's panels.
    const reads = Promise.allSettled([
      fetchAccountApiAdminUsers(accessToken, { limit, offset, ...filters }),
      fetchAccountApiAdminMetrics(accessToken),
    ]);
    const pendingCount = countPendingApplications(accessToken);
    const [usersResult, metricsResult] = await reads;
    const pendingApplications = await pendingCount;
    for (const result of [usersResult, metricsResult]) {
      if (
        result.status === "rejected" &&
        result.reason instanceof AccountApiRequestError &&
        result.reason.status === 401
      ) {
        throw result.reason;
      }
    }
    const users = usersResult.status === "fulfilled" ? usersResult.value : null;
    const metrics = metricsResult.status === "fulfilled" ? metricsResult.value : null;

    return {
      status: "authorized",
      me,
      assurance,
      users,
      metrics,
      pendingApplications,
      filters,
      limit,
      offset,
    };
  },
);

export type AdminUsersExportAccess =
  | { status: "authorized"; me: AccountApiMe; accessToken: string }
  | { status: "mfa-required"; me: AccountApiMe }
  | { status: "forbidden"; me: AccountApiMe }
  | { status: "unauthenticated" }
  /** The Account API or the session store could not answer; not a statement about the session. */
  | { status: "unavailable" };

/**
 * The caller of a route handler, answered as a status rather than a redirect.
 *
 * Only a missing token and a 401 from the Account API mean "signed out". Anything else —
 * the API down, a `/me` it cannot parse, the cookie store failing — is "unavailable": the
 * routes used to fold every throw into signed out, and sent a signed-in administrator to
 * the login page during an outage.
 *
 * The passkey state is started here beside `/me`, and handed back as the promise, because
 * outside a page render React's `cache` does not deduplicate: a prefetch here and a second
 * read in the loader were two calls on every request.
 */
async function routeIdentity(): Promise<
  | { status: "ok"; accessToken: string; me: AccountApiMe; assurance: Promise<AssuranceState> }
  | { status: "unauthenticated" }
  | { status: "unavailable" }
> {
  let token: string | null;
  try {
    const azure = await createServerAzureClient({ cookieWriteMode: "best-effort" });
    token = azure.getAccessToken()?.trim() || null;
  } catch {
    return { status: "unavailable" };
  }
  if (!token) return { status: "unauthenticated" };
  const assurance = getCurrentAssurance();
  // Answered below only when `/me` succeeds; an early return must not leave it unhandled.
  assurance.catch(() => undefined);
  try {
    const me = await fetchAccountApiMe(token);
    await heartbeatAccountApiSession(token);
    return { status: "ok", accessToken: token, me, assurance };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) {
      return { status: "unauthenticated" };
    }
    return { status: "unavailable" };
  }
}

export type AdminRecipientSearchAccess = AdminUsersExportAccess;

/**
 * The recipient picker behind the notification and email composers. It reads the
 * directory, so it needs the same administration and second-factor gates as the
 * directory page, plus the notifications capability the composers themselves require —
 * an administrator who cannot queue email has no reason to search for recipients.
 */
export async function getAdminRecipientSearchAccess(): Promise<AdminRecipientSearchAccess> {
  const identity = await routeIdentity();
  if (identity.status !== "ok") return { status: identity.status };
  const { accessToken, me } = identity;
  if (!hasAdminPortalAccess(me) || !canManageNotifications(me)) {
    return { status: "forbidden", me };
  }
  const assurance = await identity.assurance;
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me };
  }
  return { status: "authorized", me, accessToken };
}

/**
 * The CSV download applies the directory's gates but must not redirect the way pages do
 * — a route handler answers with a status the browser can act on instead.
 */
export async function getAdminUsersExportAccess(): Promise<AdminUsersExportAccess> {
  const identity = await routeIdentity();
  if (identity.status !== "ok") return { status: identity.status };
  const { accessToken, me } = identity;
  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };
  const assurance = await identity.assurance;
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me };
  }
  return { status: "authorized", me, accessToken };
}

export const getAdminUserDetailAccess = cache(
  async (userId: string): Promise<AdminUserDetailAccess> => {
    const { accessToken, me } = await currentAccountApiIdentity("/admin/users");

    if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
      return { status: "mfa-required", me, assurance };
    }

    try {
      // Every read is independent, so they travel together; the page used to wait for the
      // account before it asked for anything else. The account itself must render even when
      // the counters are unreadable: a usage outage is not a reason to hide someone's
      // sessions, role and activity. Billing and the resolved allowances the same: each is
      // read beside them and degrades on its own. Only the account read can fail the page.
      const [detail, usage, billing, entitlements, profile, support] = await Promise.all([
        fetchAccountApiAdminUser(accessToken, userId),
        fetchAccountApiAdminUserUsage(accessToken, userId).catch(() => null),
        fetchAccountApiAdminUserBilling(accessToken, userId).catch(() => null),
        fetchAccountApiAdminUserEntitlements(accessToken, userId).catch(() => null),
        fetchAccountApiAdminUserProfile(accessToken, userId)
          .then((answer) => answer.profile)
          .catch(() => null),
        // This account's conversations only, asked of the service (backend release 2), still
        // narrowed to what this caller may read; filtered here too, so an older service that
        // ignores the filter still shows only this account's.
        canReadSupport(me)
          ? fetchAccountApiAdminSupport(accessToken, { accountId: userId })
              .then((queue) => queue.conversations.filter((item) => item.account_id === userId))
              .catch(() => null)
          : Promise.resolve(undefined),
      ]);
      return {
        status: "authorized",
        me,
        assurance,
        detail,
        usage,
        billing,
        entitlements,
        profile,
        ...(support !== undefined ? { support } : {}),
      };
    } catch (error) {
      if (isAccountApiNotFound(error)) {
        return { status: "not-found", me, assurance };
      }
      throw error;
    }
  },
);

/** The change log on the subscriptions page: every plan, override, reset and plan edit. */
const SUBSCRIPTION_CHANGE_EVENTS = [
  SUBSCRIPTION_CHANGED_EVENT,
  ENTITLEMENT_CHANGED_EVENT,
  USAGE_RESET_EVENT,
  PLAN_SETTINGS_CHANGED_EVENT,
] as const;

export const getAdminSubscriptionsAccess = cache(
  async (
    filters: AccountApiSubscriptionFilters = {},
    limit = 50,
    offset = 0,
  ): Promise<AdminSubscriptionsAccess> => {
    const { accessToken, me } = await currentAccountApiIdentity("/admin/subscriptions");

    // Admin entry IS `account:read-any` (see ADMIN_ENTRY_CAPABILITY), which is exactly what
    // every read on this page needs. Stated here because the helper's name says "portal
    // access" and reads as a weaker check than it is.
    if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
      return { status: "mfa-required", me, assurance };
    }

    const canReadChanges = canReadAuditEvents(me);
    // The list comes from one read the service answers for every account; it used to be a
    // sample of 24 accounts read one by one. The change log fails apart from it. The audit
    // search filters on one event type at a time, so the four kinds are four reads merged.
    const listPromise = fetchAccountApiAdminSubscriptions(accessToken, { filters, limit, offset })
      .then((value) => ({ ok: true as const, value }))
      .catch((error: unknown) => ({ ok: false as const, error }));
    const changesPromise = Promise.allSettled(
      canReadChanges
        ? SUBSCRIPTION_CHANGE_EVENTS.map((eventType) =>
            fetchAccountApiAdminAuditEvents(accessToken, {
              filters: { event_type: eventType },
              limit: 25,
              offset: 0,
            }),
          )
        : [],
    );
    const list = await listPromise;
    const changeResults = await changesPromise;
    if (!list.ok && list.error instanceof AccountApiRequestError && list.error.status === 401) {
      throw list.error;
    }

    const degraded: AdminSubscriptionsDegradation[] = [];
    if (!list.ok) degraded.push("accounts");
    if (changeResults.some((result) => result.status === "rejected")) degraded.push("changes");

    const instant = (value: string): number => {
      const parsed = Date.parse(value);
      return Number.isNaN(parsed) ? 0 : parsed;
    };
    const changes = changeResults
      .flatMap((result) => (result.status === "fulfilled" ? result.value.events : []))
      .sort((left, right) => instant(right.occurred_at) - instant(left.occurred_at))
      .slice(0, 25);

    return {
      status: "authorized",
      me,
      assurance,
      subscriptions: list.ok ? list.value : null,
      filters,
      limit,
      offset,
      changes,
      canReadChanges,
      degraded,
    };
  },
);

export const getAdminPlansAccess = cache(async (): Promise<AdminPlansAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/plans");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  try {
    const plans = await fetchAccountApiAdminPlans(accessToken);
    // Both must agree: the capability this session holds and the service's own answer.
    return {
      status: "authorized",
      me,
      assurance,
      plans,
      canEdit: canEditPlans(me) && plans.can_edit,
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) throw error;
    return { status: "unavailable", me, assurance };
  }
});

export const getAdminAuditEventsAccess = cache(
  async (
    limit: number,
    offset: number,
    filters: AccountApiAdminAuditFilters,
  ): Promise<AdminAuditEventsAccess> => {
    const { accessToken, me } = await currentAccountApiIdentity("/admin/audit");

    if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
      return { status: "mfa-required", me, assurance };
    }

    if (!canReadAuditEvents(me)) {
      return {
        status: "capability-required",
        me,
        assurance,
        capability: AUDIT_EVENTS_CAPABILITY,
      };
    }

    return {
      status: "authorized",
      me,
      assurance,
      auditEvents: await fetchAccountApiAdminAuditEvents(accessToken, {
        filters,
        limit,
        offset,
      }),
      filters,
      limit,
      offset,
    };
  },
);

export const getAdminReportsAccess = cache(async (): Promise<AdminReportsAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/reports");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canReadAuditEvents(me)) {
    return {
      status: "capability-required",
      me,
      assurance,
      capability: AUDIT_EVENTS_CAPABILITY,
    };
  }

  return {
    status: "authorized",
    me,
    assurance,
    reports: await fetchAccountApiAdminReports(accessToken),
  };
});

export const getAdminNotificationsAccess = cache(async (): Promise<AdminNotificationsAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/notifications");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canManageNotifications(me)) {
    return {
      status: "capability-required",
      me,
      assurance,
      capability: NOTIFICATIONS_CAPABILITY,
    };
  }

  return {
    status: "authorized",
    me,
    assurance,
    notifications: await fetchAccountApiAdminNotifications(accessToken),
    evaluatedAt: Date.now(),
  };
});

export const getAdminEmailAccess = cache(async (): Promise<AdminEmailAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/email");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canManageNotifications(me)) {
    return {
      status: "capability-required",
      me,
      assurance,
      capability: NOTIFICATIONS_CAPABILITY,
    };
  }

  return {
    status: "authorized",
    me,
    assurance,
    queue: await fetchAccountApiAdminNotificationEmailQueue(accessToken),
  };
});

export const getAdminConfigurationAccess = cache(async (): Promise<AdminConfigurationAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/configuration");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canReadConfiguration(me)) {
    return {
      status: "capability-required",
      me,
      assurance,
      capability: CONFIGURATION_CAPABILITY,
    };
  }

  return {
    status: "authorized",
    me,
    assurance,
    configuration: await fetchAccountApiAdminConfiguration(accessToken),
  };
});

export const getAdminCredentialStatusAccess = cache(
  async (): Promise<AdminCredentialStatusAccess> => {
    const { accessToken, me } = await currentAccountApiIdentity("/admin/credentials");

    if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
      return { status: "mfa-required", me, assurance };
    }

    if (!canReadCredentialStatus(me)) {
      return {
        status: "capability-required",
        me,
        assurance,
        capability: CREDENTIAL_STATUS_CAPABILITY,
      };
    }

    return {
      status: "authorized",
      me,
      assurance,
      credentialStatus: await fetchAccountApiAdminCredentialStatus(accessToken),
    };
  },
);

export const getAdminSecretsAccess = cache(async (): Promise<AdminSecretsAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/secrets");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canReadManagedSecrets(me)) {
    return { status: "capability-required", me, assurance, capability: SECRETS_READ_CAPABILITY };
  }

  try {
    return {
      status: "authorized",
      me,
      assurance,
      secrets: await fetchAccountApiAdminSecrets(accessToken),
      // Read and write are separate permissions, so the page has to render the inventory
      // for someone who may never change it. Every control is built from this, not from
      // the role, so a read-only administrator is never shown a button that would 403.
      canWrite: canWriteManagedSecrets(me),
    };
  } catch (error) {
    // A session that ended is the caller's problem to solve, not a service outage.
    if (error instanceof AccountApiRequestError && error.status === 401) throw error;
    return { status: "unavailable", me, assurance };
  }
});

export const getAdminStaffAccess = cache(async (): Promise<AdminStaffAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/access");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  try {
    return {
      status: "authorized",
      me,
      assurance,
      // Carries the capability matrix and this caller's own permissions, so nothing about
      // who-can-do-what is decided here.
      staff: await fetchAccountApiAdminStaff(accessToken),
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) throw error;
    if (error instanceof AccountApiRequestError) {
      // 403 is not an outage. Telling someone to "check the account service" when the real
      // answer is "your role cannot read this" sends them to the wrong place entirely.
      return {
        status: "unavailable",
        me,
        assurance,
        reason: error.status === 403 ? "forbidden" : "unreachable",
        correlationId: error.correlationId,
      };
    }
    if (error instanceof AccountApiUnavailableError) {
      // Raised both when the service cannot be reached and when its answer fails this
      // console's schema. The logged outcome separates them; from here the honest label is
      // that the answer was not usable.
      return {
        status: "unavailable",
        me,
        assurance,
        reason: "unreadable",
        correlationId: error.correlationId ?? null,
      };
    }
    throw error;
  }
});

export const getAdminSupportAccess = cache(async (): Promise<AdminSupportAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/support");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canReadSupport(me)) {
    return { status: "capability-required", me, assurance, capability: SUPPORT_READ_CAPABILITY };
  }

  try {
    return {
      status: "authorized",
      me,
      assurance,
      // The queue arrives already narrowed to what this caller may read, and carries what
      // they may do with it. The console never decides either.
      support: await fetchAccountApiAdminSupport(accessToken),
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) throw error;
    return { status: "unavailable", me, assurance };
  }
});

export const getAdminSupportConversationAccess = cache(
  async (conversationId: string): Promise<AdminSupportConversationAccess> => {
    const { accessToken, me } = await currentAccountApiIdentity(
      `/admin/support/${encodeURIComponent(conversationId)}`,
    );

    if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
      return { status: "mfa-required", me, assurance };
    }

    if (!canReadSupport(me)) {
      return { status: "capability-required", me, assurance, capability: SUPPORT_READ_CAPABILITY };
    }

    try {
      const answer = await fetchAccountApiAdminSupportConversation(accessToken, conversationId);
      return {
        status: "authorized",
        me,
        assurance,
        conversation: answer.conversation,
        canReply: canReplyToSupport(me),
        canManage: canManageSupport(me),
      };
    } catch (error) {
      if (error instanceof AccountApiRequestError && error.status === 401) throw error;
      // A conversation assigned to another agent answers 404, deliberately: that it
      // exists is not this caller's to learn. The console repeats that rather than
      // translating it into something that would.
      if (isAccountApiNotFound(error)) return { status: "not-found", me, assurance };
      return { status: "unavailable", me, assurance };
    }
  },
);

export const getAdminReleaseStatusAccess = cache(async (): Promise<AdminReleaseStatusAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/releases");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canReadReleaseStatus(me)) {
    return {
      status: "capability-required",
      me,
      assurance,
      capability: RELEASE_STATUS_CAPABILITY,
    };
  }

  const canPublish = canPublishRelease(me);
  // Two services, read together but failing apart. The release policy comes from the
  // Account API and the catalogue from the deploy function, and a deploy function that is
  // unreachable must not take the page down — an operator arriving during an incident needs
  // to see what the requirements are even when the publishing endpoint is not answering.
  const [releaseStatus, catalogue, installerFiles] = await Promise.all([
    fetchAccountApiAdminReleaseStatus(accessToken),
    (async (): Promise<ReleaseCatalogue | ReleaseCatalogueFailure> => {
      if (!canPublish) return "forbidden";
      if (!releaseApiConfigured()) return "unconfigured";
      try {
        return await fetchReleaseCatalogue(accessToken);
      } catch {
        return "unreachable";
      }
    })(),
    // The installers fail apart too: an Account API that predates them answers 404, and the
    // page still shows the releases.
    fetchAccountApiAdminReleaseFiles(accessToken).catch((error: unknown) => {
      if (error instanceof AccountApiRequestError && error.status === 401) throw error;
      return null;
    }),
  ]);

  return {
    status: "authorized",
    me,
    assurance,
    releaseStatus,
    canPublish,
    catalogue: typeof catalogue === "string" ? null : catalogue,
    catalogueFailure: typeof catalogue === "string" ? catalogue : null,
    installerFiles,
  };
});

export const getAdminDataRightsAccess = cache(async (): Promise<AdminDataRightsAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/data-rights");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canReadDataRights(me)) {
    return {
      status: "capability-required",
      me,
      assurance,
      capability: DATA_RIGHTS_READ_CAPABILITY,
    };
  }

  try {
    const document = await fetchAccountApiAdminDataRights(accessToken);
    // Both must agree: the capability this session holds and the service's own answer.
    return {
      status: "authorized",
      me,
      assurance,
      document,
      canEdit: canEditDataRights(me) && document.can_edit,
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) throw error;
    return { status: "unavailable", me, assurance };
  }
});

export const getAdminCouponsAccess = cache(async (): Promise<AdminCouponsAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/coupons");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canReadCoupons(me)) {
    return { status: "capability-required", me, assurance, capability: COUPONS_READ_CAPABILITY };
  }

  try {
    return {
      status: "authorized",
      me,
      assurance,
      coupons: await fetchAccountApiAdminCoupons(accessToken),
      canWrite: canWriteCoupons(me),
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) throw error;
    return { status: "unavailable", me, assurance };
  }
});

export const getAdminCouponDetailAccess = cache(
  async (rawCode: string): Promise<AdminCouponDetailAccess> => {
    const code = normaliseCouponCode(rawCode);
    const valid = COUPON_CODE_PATTERN.test(code);
    // A sign-in that has to happen first comes back to this code, and only to a code: an
    // address that is not one returns to the list.
    const { accessToken, me } = await currentAccountApiIdentity(
      valid ? `/admin/coupons/${encodeURIComponent(code)}` : "/admin/coupons",
    );

    if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

    const assurance = await getCurrentAssurance();
    if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
      return { status: "mfa-required", me, assurance };
    }

    if (!canReadCoupons(me)) {
      return { status: "capability-required", me, assurance, capability: COUPONS_READ_CAPABILITY };
    }

    // Not a code at all: nothing is asked of the service, and the page says there is no such code.
    if (!valid) return { status: "not-found", me, assurance, code: "" };

    try {
      return {
        status: "authorized",
        me,
        assurance,
        detail: await fetchAccountApiAdminCouponRedemptions(accessToken, code),
        canWrite: canWriteCoupons(me),
      };
    } catch (error) {
      if (error instanceof AccountApiRequestError && error.status === 401) throw error;
      if (isAccountApiNotFound(error)) return { status: "not-found", me, assurance, code };
      return { status: "unavailable", me, assurance };
    }
  },
);

export const getAdminDataSourcesAccess = cache(async (): Promise<AdminDataSourcesAccess> => {
  const { accessToken, me } = await currentAccountApiIdentity("/admin/data-sources");

  if (!hasAdminPortalAccess(me)) return { status: "forbidden", me };

  const assurance = await getCurrentAssurance();
  if (hasPrivilegedRole(me) && !hasSatisfiedPrivilegedAssurance(assurance)) {
    return { status: "mfa-required", me, assurance };
  }

  if (!canReadManagedSecrets(me)) {
    return { status: "capability-required", me, assurance, capability: SECRETS_READ_CAPABILITY };
  }

  try {
    const document = await fetchAccountApiAdminDataSources(accessToken);
    return { status: "authorized", me, assurance, document, canEdit: canEditPlans(me) };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) throw error;
    return {
      status: "unavailable",
      me,
      assurance,
      reason: isAccountApiNotFound(error) ? "not-served" : "unreachable",
    };
  }
});
