import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

import { AdminGate } from "@/components/admin/admin-gate";
import { PageHeader } from "@/components/shell/page-header";
import { EnvBadge, RoleBadge } from "@/components/ui/badge";
import { BarChart } from "@/components/ui/bar-chart";
import { ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card, Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import Link from "@/components/ui/link";
import { ShortId } from "@/components/ui/short-id";
import { Stat, StatGrid } from "@/components/ui/stat";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import { Meter } from "@/components/ui/meter";
import type { AdminDashboardAccess, AdminDashboardWorklists } from "@/lib/admin/access";
import type {
  AccountApiAdminMetrics,
  AccountApiAdminOverview,
  AccountApiAdminUsers,
  AccountApiSubscriptionAccount,
} from "@/lib/admin/account-api";
import { planLabel } from "@/lib/admin/plan-catalogue";
import { formatUsd } from "@/lib/admin/plans";
import {
  capabilityLabel,
  mismatchLabel,
  mismatchTone,
  roleLabel,
  roleReportStatus,
} from "@/lib/admin/role-labels";
import { formatNumber } from "@/lib/format";

type AdminDashboardProps = {
  access: AdminDashboardAccess;
  now?: number | undefined;
};

const REVIEW_COLUMNS = [
  { key: "user", label: "Account" },
  { key: "effective", label: "Effective" },
  { key: "database", label: "Database" },
  { key: "legacy", label: "Legacy" },
  { key: "reason", label: "Reason" },
] as const;

const DEGRADED_LABELS = {
  metrics: "Account metrics",
  "role-report": "Role report",
  overview: "The revenue and usage summary",
} as const;

/** How many rows a worklist shows; the link under it opens the whole list. */
const WORKLIST_ROWS = 6;

type UserRow = AccountApiAdminUsers["users"][number];

function personName(person: { display_name?: string; name?: string; email: string }): string {
  return person.display_name || person.name || person.email || "Unnamed account";
}

function Person({ name, email, href }: { name: string; email: string; href: string }) {
  return (
    <>
      <Link className="row-link data-table__primary" href={href}>
        {name}
      </Link>
      {email && email !== name && <span className="data-table__secondary">{email}</span>}
    </>
  );
}

function WorklistMore({ href, label }: { href: string; label: string }) {
  return (
    <Link className="worklist__more" href={href}>
      {label}
      <ArrowRight size={15} strokeWidth={1.8} aria-hidden="true" />
    </Link>
  );
}

function Unavailable({ what }: { what: string }) {
  return (
    <EmptyState
      compact
      title={`${what} couldn't be read just now.`}
      description="Everything else on this page is current; refresh in a moment to try again."
    />
  );
}

function WorklistHead({
  id,
  title,
  count,
  flagged = false,
}: {
  id: string;
  title: string;
  count: number | null;
  flagged?: boolean;
}) {
  return (
    <div className="worklist__head">
      <h3 id={id}>
        {flagged && <span className="attention-dot" aria-hidden="true" />}
        {title}
      </h3>
      {count !== null && <span className="worklist__count num">{formatNumber(count)}</span>}
    </div>
  );
}

function PendingWorklist({
  rows,
  count,
  now,
}: {
  rows: readonly UserRow[] | null;
  count: number | null;
  now: number | undefined;
}) {
  return (
    <section className="worklist" aria-labelledby="worklist-pending-heading">
      <WorklistHead id="worklist-pending-heading" title="Waiting for approval" count={count} />
      {rows === null ? (
        <Unavailable what="The application queue" />
      ) : (
        <DataTable
          caption="Applications waiting for approval"
          columns={[
            { key: "person", label: "Applicant" },
            { key: "applied", label: "Applied" },
          ]}
          isEmpty={rows.length === 0}
          empty={<EmptyState compact title="Nobody is waiting for approval." />}
          scroll={false}
          rowLinks
        >
          {rows.map(({ user }) => (
            <tr key={user.user_id}>
              <td>
                <Person
                  name={personName(user)}
                  email={user.email}
                  href={`/admin/users/${user.user_id}`}
                />
              </td>
              <td>
                <Timestamp value={user.created_at} now={now} fallback="Unknown" />
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      {count !== null && count > 0 && (
        <WorklistMore href="/admin/users?access=pending" label="Review every application" />
      )}
    </section>
  );
}

function AccountWorklist({
  id,
  title,
  caption,
  rows,
  matched,
  empty,
  moreHref,
  moreLabel,
  detail,
  detailLabel,
}: {
  id: string;
  title: string;
  caption: string;
  rows: readonly AccountApiSubscriptionAccount[] | null;
  matched: number | null;
  empty: string;
  moreHref: string;
  moreLabel: string;
  detail: (account: AccountApiSubscriptionAccount) => ReactNode;
  detailLabel: string;
}) {
  return (
    <section className="worklist" aria-labelledby={`${id}-heading`}>
      <WorklistHead id={`${id}-heading`} title={title} count={matched} />
      {rows === null ? (
        <Unavailable what="Subscriptions" />
      ) : (
        <DataTable
          caption={caption}
          columns={[
            { key: "person", label: "Account" },
            { key: "plan", label: "Plan" },
            { key: "detail", label: detailLabel },
          ]}
          isEmpty={rows.length === 0}
          empty={<EmptyState compact title={empty} />}
          scroll={false}
          rowLinks
        >
          {rows.map((account) => (
            <tr key={account.user_id}>
              <td>
                <Person
                  name={personName(account)}
                  email={account.email}
                  href={`/admin/users/${account.user_id}`}
                />
              </td>
              <td>{planLabel(account.plan)}</td>
              <td>{detail(account)}</td>
            </tr>
          ))}
        </DataTable>
      )}
      {matched !== null && matched > 0 && <WorklistMore href={moreHref} label={moreLabel} />}
    </section>
  );
}

function NewestWorklist({
  rows,
  now,
}: {
  rows: readonly UserRow[] | null;
  now: number | undefined;
}) {
  return (
    <section className="worklist" aria-labelledby="worklist-newest-heading">
      <WorklistHead id="worklist-newest-heading" title="Newest sign-ups" count={null} />
      {rows === null ? (
        <Unavailable what="The directory" />
      ) : (
        <DataTable
          caption="Newest sign-ups"
          columns={[
            { key: "person", label: "Account" },
            { key: "plan", label: "Plan" },
            { key: "joined", label: "Joined" },
          ]}
          isEmpty={rows.length === 0}
          empty={<EmptyState compact title="No accounts yet." />}
          scroll={false}
          rowLinks
        >
          {rows.map(({ user }) => (
            <tr key={user.user_id}>
              <td>
                <Person
                  name={personName(user)}
                  email={user.email}
                  href={`/admin/users/${user.user_id}`}
                />
              </td>
              <td>{planLabel(user.subscription_tier || "free")}</td>
              <td>
                <Timestamp value={user.created_at} now={now} fallback="Unknown" />
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <WorklistMore href="/admin/users" label="Open the directory" />
    </section>
  );
}

const NOT_READ = "Not read";

function sum(values: Iterable<number | undefined>): number {
  let total = 0;
  for (const value of values) total += value ?? 0;
  return total;
}

/**
 * The key numbers, from `admin/overview`: the service counts each over every account in SQL,
 * so none is a sample of a page. Revenue is monthly recurring revenue at catalogue prices,
 * before GST; AI spend is against the platform's monthly budget; market data is Twelve Data's
 * credits and streaming symbols against the plan.
 */
function KeyNumbers({
  overview,
  metrics,
  pending,
  support,
}: {
  overview: AccountApiAdminOverview | null;
  /** The account metrics, for the account count when the overview could not be read. */
  metrics: AccountApiAdminMetrics | null;
  pending: number | null;
  support: AdminDashboardWorklists["support"];
}) {
  const plans = overview?.subscriptions.by_plan ?? {};
  const addons = overview?.subscriptions.by_addon ?? {};
  const planSubscriptions = sum(Object.values(plans).map((entry) => entry.subscriptions));
  const addonSubscriptions = sum(Object.values(addons).map((entry) => entry.subscriptions));
  const revenue = overview?.revenue;
  const inr = revenue?.mrr_display.INR;
  const usd = revenue?.mrr_display.USD;
  const hasInr = Boolean(revenue && (revenue.mrr.INR ?? 0) > 0);
  const hasUsd = Boolean(revenue && (revenue.mrr.USD ?? 0) > 0);
  const access = overview?.accounts.by_access ?? {};
  const ai = overview?.ai;
  const market = overview?.market_data;
  const credits = market?.credits ?? null;
  const streaming = market?.streaming ?? null;
  const connected = market?.state === "connected" && credits !== null && streaming !== null;
  return (
    <StatGrid columns={3} label="Key numbers">
      <Stat
        label="Monthly recurring revenue"
        value={revenue ? (hasInr || !hasUsd ? (inr ?? "₹0") : (usd ?? "$0")) : NOT_READ}
        text={!revenue}
        hint={
          revenue
            ? [
                hasInr && hasUsd ? `and ${usd} from dollar plans` : null,
                revenue.before_gst ? "Before GST, at list prices" : "At list prices",
                revenue.unpriced_subscriptions > 0
                  ? `${formatNumber(revenue.unpriced_subscriptions)} without a list price`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : undefined
        }
      />
      <Stat
        label="Active subscriptions"
        value={overview ? formatNumber(planSubscriptions) : NOT_READ}
        text={!overview}
        hint={
          overview
            ? `${formatNumber(plans.pro?.subscriptions ?? 0)} Terminal · ${formatNumber(plans.desk?.subscriptions ?? 0)} Terminal Pro · ${formatNumber(addonSubscriptions)} add-ons`
            : undefined
        }
      />
      <Stat
        label="Accounts"
        value={
          overview
            ? formatNumber(overview.accounts.total)
            : metrics
              ? formatNumber(metrics.accounts.total)
              : NOT_READ
        }
        text={!overview && !metrics}
        hint={
          overview
            ? `${formatNumber(access.paid ?? 0)} paying · ${formatNumber(access.trial ?? 0)} on a trial · ${formatNumber(access.none ?? 0)} with no plan`
            : metrics
              ? `${formatNumber(metrics.accounts.active)} active`
              : undefined
        }
      />
      <Stat
        label="Trials ending in 7 days"
        value={overview ? formatNumber(overview.trials.ending_within_7_days) : NOT_READ}
        text={!overview}
        hint={
          overview
            ? `${formatNumber(overview.trials.live)} ${overview.trials.live === 1 ? "trial" : "trials"} live`
            : undefined
        }
      />
      <Stat
        label={
          <>
            {pending !== null && pending > 0 && (
              <span className="attention-dot" aria-hidden="true" />
            )}
            Pending approvals
          </>
        }
        value={pending !== null ? formatNumber(pending) : NOT_READ}
        text={pending === null}
        hint={
          overview
            ? `Sign-up approval is ${overview.approvals.signup_approval === "automatic" ? "automatic" : "manual"}`
            : pending
              ? "Can't use the product until approved"
              : undefined
        }
      />
      <Stat
        label="Payment problems"
        value={
          !overview
            ? NOT_READ
            : overview.payment_problems.past_due === null
              ? "Not recorded"
              : formatNumber(overview.payment_problems.past_due)
        }
        text={!overview || overview.payment_problems.past_due === null}
        tone={(overview?.payment_problems.past_due ?? 0) > 0 ? "danger" : "default"}
        hint={
          overview && overview.payment_problems.past_due !== null
            ? `Past due now · ${formatNumber(overview.payment_problems.halted_last_30_days ?? 0)} halted in 30 days`
            : undefined
        }
      />
      <Stat
        label="Open support conversations"
        value={support ? formatNumber(support.open) : NOT_READ}
        text={!support}
        hint={
          support
            ? `${formatNumber(support.unread)} unread · ${formatNumber(support.waiting)} waiting on customer`
            : undefined
        }
      />
      <Stat
        label="AI spend this month"
        value={
          !ai
            ? NOT_READ
            : ai.recorded && ai.month_usd !== null
              ? formatUsd(ai.month_usd)
              : "Not recorded"
        }
        text={!ai || !ai.recorded || ai.month_usd === null}
        hint={
          ai?.recorded && ai.month_usd !== null ? (
            <>
              {`${ai.monthly_budget_usd !== null ? `of ${formatUsd(ai.monthly_budget_usd)} budget · ` : ""}${formatUsd(ai.today_usd ?? 0)} today`}
              <Meter
                label="AI spend this month against the platform budget"
                value={ai.month_usd + (ai.month_reserved_usd ?? 0)}
                limit={ai.monthly_budget_usd}
                tone={(ai.month_percent ?? 0) >= 90 ? "danger" : "default"}
              />
            </>
          ) : ai ? (
            "The AI gateway has not recorded any spend yet"
          ) : undefined
        }
      />
      <Stat
        label="Market data credits today"
        value={
          !market || market.state === "unknown"
            ? NOT_READ
            : connected
              ? formatNumber(credits.today)
              : "Not connected"
        }
        text={!market || !connected}
        hint={
          connected ? (
            <>
              {`${formatNumber(credits.this_minute)} of ${formatNumber(credits.budget_per_minute)} this minute · ${formatNumber(streaming.symbols)} of ${formatNumber(streaming.budget)} symbols streaming`}
              <Meter
                label="Streaming symbols against the budget"
                value={streaming.symbols}
                limit={streaming.budget}
                tone={
                  streaming.state === "full"
                    ? "danger"
                    : streaming.state === "nearly_full"
                      ? "attention"
                      : "default"
                }
              />
            </>
          ) : market && market.state !== "unknown" ? (
            <Link href="/admin/data-sources">The market-data service is not deployed</Link>
          ) : undefined
        }
      />
    </StatGrid>
  );
}

function Worklists({
  worklists,
  pending,
  trialsEnding,
  pastDueCount,
  now,
}: {
  worklists: AdminDashboardWorklists;
  pending: number | null;
  trialsEnding: number | null;
  pastDueCount: number | null;
  now: number | undefined;
}) {
  // Each list is the service's own filtered page; the count beside its title is the service's
  // over every account, and the link opens them all.
  const trials = worklists.trials
    ? [...worklists.trials.accounts]
        .sort((a, b) => Date.parse(a.trial_ends_at ?? "") - Date.parse(b.trial_ends_at ?? ""))
        .slice(0, WORKLIST_ROWS)
    : null;
  const pastDue = worklists.payments ? worklists.payments.accounts.slice(0, WORKLIST_ROWS) : null;
  return (
    <Section
      eyebrow="Queue"
      id="admin-worklists"
      title="Waiting for you"
      description="The people and accounts that need a decision or a look."
    >
      <div className="worklist-grid">
        <PendingWorklist rows={worklists.pending} count={pending} now={now} />
        <AccountWorklist
          id="worklist-trials"
          title="Trials ending in 7 days"
          caption="Trials ending in the next 7 days"
          rows={trials}
          matched={trialsEnding ?? worklists.trials?.pagination?.total ?? null}
          empty="No trial ends in the next 7 days."
          moreHref="/admin/subscriptions?trial_ending=1"
          moreLabel="Every trial ending"
          detailLabel="Ends"
          detail={(account) => (
            <Timestamp value={account.trial_ends_at} now={now} fallback="Unknown" />
          )}
        />
        <AccountWorklist
          id="worklist-payments"
          title="Payment problems"
          caption="Accounts whose payment is past due"
          rows={pastDue}
          matched={pastDueCount ?? worklists.payments?.pagination?.total ?? null}
          empty="No payment is past due."
          moreHref="/admin/subscriptions?past_due=1"
          moreLabel="Every payment problem"
          detailLabel="Billing"
          detail={(account) => (
            <StatusPill value={account.billing?.status ?? "past_due"} tone="danger" />
          )}
        />
        <NewestWorklist rows={worklists.newest} now={now} />
      </div>
    </Section>
  );
}

export function AdminDashboard({ access, now }: AdminDashboardProps) {
  const { me } = access;
  const authorized = access.status === "authorized" ? access : null;
  const metrics = authorized?.metrics ?? null;
  const roleReport = authorized?.roleReport ?? null;
  const pending = authorized?.pendingApplications ?? null;
  const worklists = authorized?.worklists ?? null;
  const overview = authorized?.overview ?? null;
  const support = worklists?.support ?? null;
  const flaggedEvents = metrics
    ? (metrics.auth_events_24h.by_outcome.failure ?? 0) +
      (metrics.auth_events_24h.by_outcome.blocked ?? 0)
    : 0;
  const truncated = metrics
    ? metrics.limits.accounts_truncated ||
      metrics.limits.sessions_truncated ||
      metrics.limits.events_truncated
    : false;

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Overview"
        titleId="admin-heading"
        description="What needs doing across Quantify Terminal today, and the numbers behind it."
        meta={
          metrics ? (
            <Timestamp value={metrics.generated_at} now={now} prefix="Updated" />
          ) : undefined
        }
        actions={
          authorized ? (
            pending !== null && pending > 0 ? (
              <ButtonLink href="/admin/users?access=pending" variant="primary">
                Review applications
              </ButtonLink>
            ) : (
              <ButtonLink href="/admin/users">Open users</ButtonLink>
            )
          ) : undefined
        }
      />

      <div className="page-content">
        <AdminGate access={access} section="Overview">
          {authorized && authorized.degraded.length > 0 && (
            <Callout tone="attention" role="status" title="Some panels couldn't load">
              {authorized.degraded.map((item) => DEGRADED_LABELS[item]).join(" and ")}{" "}
              {authorized.degraded.length === 1 ? "is" : "are"} temporarily unavailable. Everything
              else on this page is current; refresh in a moment to try again.
            </Callout>
          )}

          {authorized?.overviewAllowed !== false && (
            <Section
              eyebrow="Numbers"
              id="admin-key-numbers"
              title="Key numbers"
              description="Revenue, customers, the queues, AI spend and market data, counted by the service over every account."
            >
              <KeyNumbers
                overview={overview}
                metrics={metrics}
                pending={pending}
                support={support}
              />
            </Section>
          )}

          {worklists && (
            <Worklists
              worklists={worklists}
              pending={pending}
              trialsEnding={overview?.trials.ending_within_7_days ?? null}
              pastDueCount={overview?.payment_problems.past_due ?? null}
              now={now}
            />
          )}

          {metrics && (
            <Section
              eyebrow="Security"
              id="admin-activity"
              title="Sign-ins and security"
              description="Sessions and sign-in events in the last 24 hours, and the last 30 days by day."
            >
              <div className="stack">
                <StatGrid columns={4} label="Sessions and events">
                  <Stat label="Active sessions" value={formatNumber(metrics.sessions.active)} />
                  <Stat
                    label="Desktop sessions"
                    value={formatNumber(metrics.sessions.by_source.desktop ?? 0)}
                  />
                  <Stat
                    label="Portal sessions"
                    value={formatNumber(metrics.sessions.by_source.portal ?? 0)}
                  />
                  <Stat
                    label="Signed in 24h"
                    value={formatNumber(metrics.accounts.logged_in_24h)}
                    hint={`${formatNumber(metrics.accounts.created_24h)} new accounts in 24h`}
                  />
                  <Stat
                    label="Auth events 24h"
                    value={formatNumber(metrics.auth_events_24h.total)}
                  />
                  <Stat
                    label="Flagged events"
                    value={formatNumber(flaggedEvents)}
                    tone={flaggedEvents > 0 ? "danger" : "default"}
                    hint="Failed or blocked, 24h"
                  />
                  <Stat
                    label="Expired and revoked"
                    value={formatNumber(metrics.sessions.expired + metrics.sessions.revoked)}
                    hint={`${formatNumber(metrics.sessions.expired)} expired · ${formatNumber(metrics.sessions.revoked)} revoked`}
                  />
                  <Stat
                    label="Coverage"
                    value={truncated ? "Partial" : "Complete"}
                    text
                    hint={
                      truncated
                        ? `Counts stop at ${formatNumber(metrics.limits.row_limit)} rows`
                        : "All rows counted"
                    }
                  />
                </StatGrid>
                {metrics.series && metrics.series.signups.length > 0 && (
                  <div className="chart-grid">
                    <BarChart
                      title="New accounts"
                      description={`per day, last ${metrics.series.days} days`}
                      segments={[{ key: "count", label: "Accounts" }]}
                      points={metrics.series.signups.map((point) => ({
                        label: point.date,
                        values: { count: point.count },
                      }))}
                    />
                    <BarChart
                      title="Authentication events"
                      description={`per day, last ${metrics.series.days} days`}
                      segments={[
                        { key: "success", label: "Success", tone: "success" },
                        { key: "failure", label: "Failed", tone: "danger" },
                        { key: "blocked", label: "Blocked", tone: "attention" },
                      ]}
                      points={metrics.series.auth_events.map((point) => ({
                        label: point.date,
                        values: {
                          success: point.success,
                          failure: point.failure,
                          blocked: point.blocked,
                        },
                      }))}
                    />
                  </div>
                )}
              </div>
            </Section>
          )}

          <Section
            eyebrow="Access"
            id="admin-access-roles"
            title="Your access and roles"
            description="What you may do here, and whether every stored role agrees with the registry."
          >
            <div className="card-grid card-grid--2">
              <Card
                eyebrow="You"
                title="Your access"
                titleId="admin-access-heading"
                description={me.user.email}
              >
                <div className="access-badges">
                  <RoleBadge role={me.role.effective} />
                  <EnvBadge environment={me.environment} />
                  <StatusPill
                    value={me.role.mismatch}
                    tone={mismatchTone(me.role.mismatch)}
                    label={mismatchLabel(me.role.mismatch)}
                  />
                </div>
                {/* The permissions behind a count, not twenty-two chips: the role says what
                    they are; the list is there to check one. */}
                <details className="disclosure">
                  <summary>
                    {me.capabilities.length}{" "}
                    {me.capabilities.length === 1 ? "permission" : "permissions"}
                  </summary>
                  <ul className="capability-list" aria-label="Granted permissions">
                    {me.capabilities.map((capability) => (
                      <li key={capability}>{capabilityLabel(capability)}</li>
                    ))}
                  </ul>
                </details>
              </Card>

              <Card
                eyebrow="Integrity"
                title="Role integrity"
                description={roleReportStatus(roleReport)}
                titleId="admin-role-integrity-heading"
                important={Boolean(roleReport) && !roleReport?.legacy_retirement_ready}
                actions={
                  roleReport ? (
                    <ButtonLink href="/admin/roles">Open role report</ButtonLink>
                  ) : undefined
                }
              >
                <KeyValue columns={2}>
                  <KeyValueRow label="Accounts">
                    {formatNumber(roleReport?.total_users)}
                  </KeyValueRow>
                  <KeyValueRow label="Needs review">
                    {formatNumber(roleReport?.entries.length)}
                  </KeyValueRow>
                </KeyValue>
              </Card>
            </div>
          </Section>

          {roleReport && (
            <Section
              eyebrow="Review"
              id="admin-role-report"
              title="Roles that need review"
              description="Accounts whose stored role and legacy registry entry disagree."
            >
              <DataTable
                columns={REVIEW_COLUMNS}
                caption="Role records needing review"
                isEmpty={roleReport.entries.length === 0}
                empty={<EmptyState title="No role differences need review." compact />}
              >
                {roleReport.entries.map((entry) => (
                  <tr key={entry.user_id}>
                    <td>
                      <ShortId value={entry.user_id} href={`/admin/users/${entry.user_id}`} />
                    </td>
                    <td>{roleLabel(entry.effective_role)}</td>
                    <td>{entry.database_role ? roleLabel(entry.database_role) : "None"}</td>
                    <td>{entry.legacy_role ? roleLabel(entry.legacy_role) : "None"}</td>
                    <td>
                      <StatusPill
                        value={entry.mismatch}
                        tone={mismatchTone(entry.mismatch)}
                        label={mismatchLabel(entry.mismatch)}
                      />
                    </td>
                  </tr>
                ))}
              </DataTable>
            </Section>
          )}
        </AdminGate>
      </div>
    </>
  );
}
