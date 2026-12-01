import { Download } from "lucide-react";
import Link from "@/components/ui/link";

import { AdminGate } from "@/components/admin/admin-gate";
import {
  AdminUserQuickApproveForm,
  type AdminUserAccessAction,
} from "@/components/admin/admin-user-access-form";
import { UsersDirectory } from "@/components/admin/users-directory";
import { PageHeader } from "@/components/shell/page-header";
import { RoleBadge } from "@/components/ui/badge";
import { BarChart } from "@/components/ui/bar-chart";
import { ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DataTable, type SortDirection } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { Stat, StatGrid } from "@/components/ui/stat";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import type { AdminUsersAccess } from "@/lib/admin/access";
import {
  accessStatusOf,
  USER_ACTIVATION_CAPABILITY,
  type AccountApiAdminMetrics,
  type AccountApiAdminUserFilters,
} from "@/lib/admin/account-api";
import { accessLabel, accessTone, applicationsLabel } from "@/lib/admin/user-access";
import { canonicalPlan, planLabel } from "@/lib/admin/plan-catalogue";
import { formatNumber } from "@/lib/format";
import { buildPageHref, type UserDirectoryView, type UserSortKey } from "@/lib/search-params";

type AdminUsersProps = {
  access: AdminUsersAccess;
  /** Approves an application from its row; absent, rows only link to the account. */
  accessAction?: AdminUserAccessAction | undefined;
  /** The role and plan filters and the column order, applied here to the page answered. */
  view?: UserDirectoryView | undefined;
  now?: number | undefined;
};

const COLUMNS = [
  { key: "name", label: "Account", sortable: true },
  { key: "plan", label: "Plan", sortable: true },
  { key: "status", label: "Status" },
  { key: "application", label: "Application" },
  { key: "role", label: "Role" },
  { key: "last_active", label: "Last active", sortable: true },
  { key: "joined", label: "Joined", sortable: true },
  { key: "open", label: <span className="sr-only">Open</span> },
] as const;

type UserRow = NonNullable<
  Extract<AdminUsersAccess, { status: "authorized" }>["users"]
>["users"][number];

function instant(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** The page's rows narrowed by role and plan, then put in the chosen order. */
function arrange(rows: readonly UserRow[], view: UserDirectoryView): UserRow[] {
  const narrowed = rows.filter(
    ({ user, role }) =>
      (!view.role || role.effective === view.role) &&
      (!view.plan || canonicalPlan(user.subscription_tier || "free") === view.plan),
  );
  if (!view.sort) return narrowed;
  const sign = view.direction === "desc" ? -1 : 1;
  const value: Record<UserSortKey, (row: UserRow) => string | number> = {
    name: ({ user }) => accountName(user).toLowerCase(),
    plan: ({ user }) =>
      ["free", "pro", "desk", "teams"].indexOf(canonicalPlan(user.subscription_tier)),
    last_active: ({ user }) => instant(user.last_login_at),
    joined: ({ user }) => instant(user.created_at),
  };
  const read = value[view.sort];
  return [...narrowed].sort((a, b) => {
    const left = read(a);
    const right = read(b);
    return left < right ? -sign : left > right ? sign : 0;
  });
}

function accountName(user: { display_name: string; email: string }): string {
  return user.display_name || user.email || "Unnamed account";
}

function exportHref(filters: AccountApiAdminUserFilters): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (filters.access) params.set("access", filters.access);
  const query = params.toString();
  return query ? `/admin/users/export?${query}` : "/admin/users/export";
}

function UsersTotals({ metrics }: { metrics: AccountApiAdminMetrics }) {
  return (
    <StatGrid columns={6} label="Account totals">
      <Stat label="Total accounts" value={formatNumber(metrics.accounts.total)} />
      <Stat label="Active" value={formatNumber(metrics.accounts.active)} />
      <Stat label="New in 24h" value={formatNumber(metrics.accounts.created_24h)} />
      <Stat label="New this week" value={formatNumber(metrics.accounts.created_7d ?? 0)} />
      <Stat label="New in 30 days" value={formatNumber(metrics.accounts.created_30d ?? 0)} />
      <Stat label="Signed in 24h" value={formatNumber(metrics.accounts.logged_in_24h)} />
    </StatGrid>
  );
}

function UsersAnalytics({ metrics }: { metrics: AccountApiAdminMetrics }) {
  const series = metrics.series;
  const hasSeries = series !== undefined && series.signups.length > 0;
  return (
    <>
      {hasSeries && (
        <section className="section" aria-labelledby="admin-users-analytics-heading">
          <div className="section__header">
            <div>
              <h2 id="admin-users-analytics-heading">Last {series.days} days</h2>
              <p className="section__desc">
                Daily counts in UTC; the whole window is aggregated in the database.
              </p>
            </div>
          </div>
          <div className="chart-grid chart-grid--3">
            <BarChart
              title="New accounts"
              description="per day"
              segments={[{ key: "count", label: "Accounts" }]}
              points={series.signups.map((point) => ({
                label: point.date,
                values: { count: point.count },
              }))}
            />
            <BarChart
              title="Accounts signing in"
              description="per day, by last sign-in"
              segments={[{ key: "count", label: "Accounts", tone: "success" }]}
              points={series.sign_ins.map((point) => ({
                label: point.date,
                values: { count: point.count },
              }))}
            />
            <BarChart
              title="Authentication events"
              description="per day, by outcome"
              segments={[
                { key: "success", label: "Success", tone: "success" },
                { key: "failure", label: "Failed", tone: "danger" },
                { key: "blocked", label: "Blocked", tone: "attention" },
              ]}
              points={series.auth_events.map((point) => ({
                label: point.date,
                values: { success: point.success, failure: point.failure, blocked: point.blocked },
              }))}
            />
          </div>
        </section>
      )}
    </>
  );
}

export function AdminUsers({ access, accessAction, view = {}, now }: AdminUsersProps) {
  const authorized = access.status === "authorized" ? access : null;
  const users = authorized?.users ?? null;
  const metrics = authorized?.metrics ?? null;
  const filters = authorized?.filters ?? {};
  const filtered = Boolean(filters.q || filters.status || filters.access);
  const pending = authorized?.pendingApplications ?? null;
  const canDecide =
    Boolean(accessAction) && access.me.capabilities.includes(USER_ACTIVATION_CAPABILITY);
  const total = users?.pagination.total;
  const limit = authorized?.limit ?? 50;
  const narrowed = Boolean(view.role || view.plan);
  const rows = users ? arrange(users.users, view) : [];
  const viewParams = {
    role: view.role,
    plan: view.plan,
    sort: view.sort ? `${view.direction === "desc" ? "-" : ""}${view.sort}` : undefined,
  };
  const sortHref = (key: string, direction: SortDirection) =>
    buildPageHref("/admin/users", users?.pagination.offset ?? 0, limit, {
      q: filters.q,
      status: filters.status,
      access: filters.access,
      role: view.role,
      plan: view.plan,
      sort: `${direction === "desc" ? "-" : ""}${key}`,
    });

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Users"
        titleId="admin-users-heading"
        description="Everyone with a Quantify Terminal account: find a person, see their plan and standing, and open their record."
        meta={
          users ? <Timestamp value={users.generated_at} now={now} prefix="Updated" /> : undefined
        }
        actions={
          authorized ? (
            // A file the server streams back, not a page: the browser fetches it itself.
            <ButtonLink href={exportHref(filters)} download data-no-progress>
              <Download size={14} aria-hidden="true" />
              Export CSV
            </ButtonLink>
          ) : undefined
        }
      />

      <div className="page-content">
        <AdminGate access={access} section="Users">
          {pending !== null && pending > 0 && filters.access !== "pending" && (
            <Callout tone="attention" role="status" title={applicationsLabel(pending)}>
              Access is by application: these accounts can sign in to the console and nothing else
              until somebody approves them.
              <div className="page-state__actions">
                <ButtonLink href="/admin/users?access=pending" size="small" variant="primary">
                  Review applications
                </ButtonLink>
              </div>
            </Callout>
          )}

          {metrics && <UsersTotals metrics={metrics} />}

          {authorized && !users && (
            <Callout tone="danger" role="status" title="The directory couldn't be loaded">
              The account service didn&apos;t answer in time. Nothing was changed; refresh to try
              again.
              <div className="page-state__actions">
                <ButtonLink href="/admin/users" size="small">
                  Refresh
                </ButtonLink>
              </div>
            </Callout>
          )}

          {authorized && (
            <section className="section" aria-labelledby="admin-users-table-heading">
              <div className="section__header">
                <div>
                  <h2 id="admin-users-table-heading">Accounts</h2>
                  {typeof total === "number" && (
                    <p className="section__desc">
                      {formatNumber(total)} {total === 1 ? "account" : "accounts"}
                      {filtered ? " match" : ""}
                      {narrowed && users
                        ? `; ${formatNumber(rows.length)} of the ${formatNumber(users.users.length)} on this page have that ${view.role && view.plan ? "role and plan" : view.role ? "role" : "plan"}`
                        : ""}
                    </p>
                  )}
                </div>
                {users && (
                  <Pagination
                    offset={users.pagination.offset}
                    limit={users.pagination.limit}
                    returned={users.users.length}
                    hasMore={users.pagination.has_more}
                    nextOffset={users.pagination.next_offset}
                    buildHref={(offset, pageLimit) =>
                      buildPageHref("/admin/users", offset, pageLimit, {
                        q: filters.q,
                        status: filters.status,
                        access: filters.access,
                        ...viewParams,
                      })
                    }
                    noun="accounts"
                  />
                )}
              </div>

              <UsersDirectory filters={filters} limit={narrowed ? 50 : limit} view={view}>
                {users && (
                  <DataTable
                    columns={COLUMNS}
                    caption="Accounts"
                    isEmpty={rows.length === 0}
                    sort={{
                      key: view.sort ?? "joined",
                      direction: view.sort ? (view.direction ?? "asc") : "desc",
                      href: sortHref,
                    }}
                    rowLinks
                    empty={
                      <EmptyState
                        title={
                          filtered || narrowed ? "No accounts match." : "No accounts on this page."
                        }
                        description={
                          filters.access === "pending" && !filters.q && !filters.status
                            ? "No applications are awaiting review."
                            : filtered || narrowed
                              ? "Try a shorter search or clear the filters."
                              : "Try the previous page or reset the limit."
                        }
                      />
                    }
                  >
                    {rows.map(({ user, role }) => {
                      const application = accessStatusOf(user);
                      const approvable =
                        canDecide &&
                        application === "pending" &&
                        user.user_id !== access.me.user.user_id;
                      return (
                        <tr key={user.user_id}>
                          <td>
                            <span className="data-table__primary">{accountName(user)}</span>
                            <span className="data-table__secondary">
                              {user.display_name ? user.email || "No email" : "No name on file"}
                            </span>
                          </td>
                          <td>{planLabel(user.subscription_tier || "free")}</td>
                          <td>
                            <StatusPill value={user.is_active ? "active" : "inactive"} />
                          </td>
                          <td>
                            <StatusPill
                              value={application}
                              tone={accessTone(application)}
                              label={accessLabel(application)}
                            />
                          </td>
                          <td>
                            <RoleBadge role={role.effective} />
                          </td>
                          <td>
                            <Timestamp value={user.last_login_at} now={now} fallback="Never" />
                          </td>
                          <td>
                            <Timestamp value={user.created_at} mode="date" fallback="Unknown" />
                          </td>
                          <td className="data-table__actions">
                            {approvable && accessAction && (
                              <AdminUserQuickApproveForm
                                userId={user.user_id}
                                name={accountName(user)}
                                action={accessAction}
                              />
                            )}
                            <Link className="row-link" href={`/admin/users/${user.user_id}`}>
                              {application === "pending" ? "Review" : "Open"}
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </DataTable>
                )}
              </UsersDirectory>
            </section>
          )}

          {metrics && <UsersAnalytics metrics={metrics} />}
        </AdminGate>
      </div>
    </>
  );
}
