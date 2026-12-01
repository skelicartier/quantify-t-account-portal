/**
 * Query-string helpers for the paginated admin pages.
 *
 * Every page that paginates used to carry its own copy of these; the exact parameter
 * order in `buildPageHref` is part of the UI contract (tests assert the hrefs), so it
 * lives in one place.
 */

export type SearchParamValue = string | string[] | undefined;
export type SearchParams = Record<string, SearchParamValue>;

export function firstSearchValue(value: SearchParamValue): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function boundedInteger(value: string | undefined, fallback: number, max: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

export type PaginationBounds = {
  defaultLimit: number;
  maxLimit: number;
  maxOffset: number;
};

export const ADMIN_PAGINATION_BOUNDS: PaginationBounds = {
  defaultLimit: 50,
  maxLimit: 100,
  maxOffset: 100_000,
};

export function parsePagination(
  params: SearchParams,
  bounds: PaginationBounds = ADMIN_PAGINATION_BOUNDS,
): { limit: number; offset: number } {
  return {
    limit: Math.max(
      1,
      boundedInteger(firstSearchValue(params.limit), bounds.defaultLimit, bounds.maxLimit),
    ),
    offset: boundedInteger(firstSearchValue(params.offset), 0, bounds.maxOffset),
  };
}

/** `offset` first, then `limit`, then filters — the order the pagination links promise. */
export function buildPageHref(
  path: string,
  offset: number,
  limit: number,
  filters: Readonly<Record<string, string | undefined>> = {},
): string {
  const params = new URLSearchParams({
    offset: String(Math.max(0, offset)),
    limit: String(limit),
  });
  for (const [name, value] of Object.entries(filters)) {
    const cleaned = String(value ?? "").trim();
    if (cleaned) params.set(name, cleaned);
  }
  return `${path}?${params.toString()}`;
}

export type UserDirectoryFilters = {
  q?: string | undefined;
  status?: "active" | "inactive" | undefined;
  access?: "pending" | "approved" | "declined" | undefined;
};

/** The directory's search box and its two filters; anything unrecognised is dropped. */
export function parseUserFilters(params: SearchParams): UserDirectoryFilters {
  const q = (firstSearchValue(params.q) ?? "").trim().slice(0, 120);
  const rawStatus = (firstSearchValue(params.status) ?? "").trim().toLowerCase();
  const status = rawStatus === "active" || rawStatus === "inactive" ? rawStatus : undefined;
  const rawAccess = (firstSearchValue(params.access) ?? "").trim().toLowerCase();
  const access =
    rawAccess === "pending" || rawAccess === "approved" || rawAccess === "declined"
      ? rawAccess
      : undefined;
  return { ...(q ? { q } : {}), ...(status ? { status } : {}), ...(access ? { access } : {}) };
}

/** How the directory orders its rows; `-` in front is newest or largest first. */
export const USER_SORTS = ["name", "plan", "last_active", "joined"] as const;
export type UserSortKey = (typeof USER_SORTS)[number];

/**
 * The directory's role and plan filters and its column order. The service applies all three in
 * SQL with its paging (backend release 2), so they hold over every account, not one page.
 * The values are the service's own: anything else would be refused with a 400.
 */
export const USER_VIEW_ROLES = [
  "owner",
  "admin",
  "support_manager",
  "support",
  "billing_manager",
  "auditor",
  "user",
] as const;
/** Terminal, Terminal Pro, Enterprise, on a trial, or no plan. */
export const USER_VIEW_PLANS = ["pro", "desk", "teams", "trial", "none"] as const;
export type UserViewPlan = (typeof USER_VIEW_PLANS)[number];

export type UserDirectoryView = {
  role?: string | undefined;
  plan?: UserViewPlan | undefined;
  sort?: UserSortKey | undefined;
  direction?: "asc" | "desc" | undefined;
};

const VIEW_ROLES = new Set<string>(USER_VIEW_ROLES);

export function parseUserView(params: SearchParams): UserDirectoryView {
  const role = (firstSearchValue(params.role) ?? "").trim().toLowerCase();
  const plan = (firstSearchValue(params.plan) ?? "").trim().toLowerCase();
  const rawSort = (firstSearchValue(params.sort) ?? "").trim().toLowerCase();
  const direction = rawSort.startsWith("-") ? "desc" : "asc";
  const sort = rawSort.replace(/^-/u, "");
  return {
    ...(VIEW_ROLES.has(role) ? { role } : {}),
    ...((USER_VIEW_PLANS as readonly string[]).includes(plan)
      ? { plan: plan as UserViewPlan }
      : {}),
    ...((USER_SORTS as readonly string[]).includes(sort)
      ? { sort: sort as UserSortKey, direction }
      : {}),
  };
}

export type SubscriptionListFilters = {
  q?: string | undefined;
  plan?: "free" | "pro" | "desk" | "teams" | undefined;
  status?: "active" | "inactive" | undefined;
  source?: "owner" | "paid" | "staff" | "trial" | "free" | undefined;
  past_due?: boolean | undefined;
  trial_ending?: boolean | undefined;
  over_allowance?: boolean | undefined;
};

function flag(value: SearchParamValue): boolean {
  const raw = (firstSearchValue(value) ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "on";
}

/** The subscriptions list's search box and filters; anything unrecognised is dropped. */
export function parseSubscriptionFilters(params: SearchParams): SubscriptionListFilters {
  const q = (firstSearchValue(params.q) ?? "").trim().slice(0, 120);
  const plan = (firstSearchValue(params.plan) ?? "").trim().toLowerCase();
  const status = (firstSearchValue(params.status) ?? "").trim().toLowerCase();
  const source = (firstSearchValue(params.source) ?? "").trim().toLowerCase();
  return {
    ...(q ? { q } : {}),
    ...(plan === "free" || plan === "pro" || plan === "desk" || plan === "teams" ? { plan } : {}),
    ...(status === "active" || status === "inactive" ? { status } : {}),
    ...(source === "owner" ||
    source === "paid" ||
    source === "staff" ||
    source === "trial" ||
    source === "free"
      ? { source }
      : {}),
    ...(flag(params.past_due) ? { past_due: true } : {}),
    ...(flag(params.trial_ending) ? { trial_ending: true } : {}),
    ...(flag(params.over_allowance) ? { over_allowance: true } : {}),
  };
}

/** The same filters as query values, for links that keep them (paging, clearing one). */
export function subscriptionFilterValues(
  filters: SubscriptionListFilters,
): Record<string, string | undefined> {
  return {
    q: filters.q,
    plan: filters.plan,
    status: filters.status,
    source: filters.source,
    past_due: filters.past_due ? "1" : undefined,
    trial_ending: filters.trial_ending ? "1" : undefined,
    over_allowance: filters.over_allowance ? "1" : undefined,
  };
}
