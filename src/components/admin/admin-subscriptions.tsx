import Link from "@/components/ui/link";

import { AdminGate } from "@/components/admin/admin-gate";
import { SubscriptionsDirectory } from "@/components/admin/subscriptions-directory";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Callout } from "@/components/ui/callout";
import { Card, Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Meter } from "@/components/ui/meter";
import { Pagination } from "@/components/ui/pagination";
import { ShortId } from "@/components/ui/short-id";
import { Stat, StatGrid } from "@/components/ui/stat";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import type { AdminSubscriptionsAccess } from "@/lib/admin/access";
import type { AccountApiSubscriptionAccount } from "@/lib/admin/account-api";
import {
  CANONICAL_PLANS,
  canonicalPlan,
  featureLabel,
  formatAllowance,
  planLabel,
} from "@/lib/admin/plan-catalogue";
import { formatUsd } from "@/lib/admin/plans";
import { subscriptionEventLabel } from "@/lib/admin/subscription";
import { formatLabel, formatNumber } from "@/lib/format";
import { buildPageHref, subscriptionFilterValues } from "@/lib/search-params";

type AdminSubscriptionsProps = {
  access: AdminSubscriptionsAccess;
  now?: number | undefined;
};

type Authorized = Extract<AdminSubscriptionsAccess, { status: "authorized" }>;

const COLUMNS = [
  { key: "account", label: "Account", width: "240px" },
  { key: "plan", label: "Plan", width: "190px" },
  { key: "billing", label: "Billing" },
  { key: "trial", label: "Trial" },
  { key: "chat", label: "AI chat this month" },
  { key: "research", label: "Deep Research this month" },
  { key: "spend", label: "AI spend", width: "170px" },
  { key: "overrides", label: "Overrides", align: "end" as const },
  { key: "open", label: <span className="sr-only">Open</span> },
];

const CHANGE_COLUMNS = [
  { key: "when", label: "When" },
  { key: "change", label: "Change" },
  { key: "account", label: "Account" },
  { key: "actor", label: "Changed by" },
  { key: "outcome", label: "Outcome" },
];

const SOURCE_LABEL: Record<AccountApiSubscriptionAccount["plan_source"], string> = {
  owner: "Owner",
  paid: "Paid",
  staff: "Set by staff",
  trial: "Trial",
  free: "Free",
};

function accountName(account: AccountApiSubscriptionAccount): string {
  return account.name || account.email || "Unnamed account";
}

function activeOverrides(account: AccountApiSubscriptionAccount): number {
  return account.overrides.filter((row) => row.active).length;
}

function UsageCell({
  account,
  feature,
}: {
  account: AccountApiSubscriptionAccount;
  feature: "ai_chat" | "deep_research";
}) {
  const usage = account.usage[feature];
  if (!usage) return <span className="quiet">Not published</span>;
  const spent = usage.used + usage.reserved;
  const tone =
    usage.standing === "over" ? "danger" : usage.standing === "near" ? "attention" : "success";
  return (
    <>
      <span className="data-table__primary num">
        {`${formatNumber(spent)} of ${formatAllowance(usage.limit)}`}
      </span>
      <Meter
        label={`${featureLabel(feature)}: ${formatNumber(spent)} of ${formatAllowance(usage.limit)} used`}
        value={spent}
        limit={usage.limit}
        tone={tone}
      />
      {usage.origin === "override" || usage.origin === "trial" ? (
        <span className="data-table__secondary">
          {usage.origin === "override" ? "Override" : "Trial allowance"}
        </span>
      ) : null}
    </>
  );
}

function BillingCell({
  account,
  now,
}: {
  account: AccountApiSubscriptionAccount;
  now?: number | undefined;
}) {
  const billing = account.billing;
  // Each add-on the account has had, in a line; one that gives nothing (its plan ended) says so.
  const addons = (account.addons ?? []).map((addon) => (
    <span key={addon.key} className="data-table__secondary">
      {`+ ${addon.name} · ${formatLabel(addon.status)}${addon.live ? "" : " · gives nothing now"}`}
    </span>
  ));
  if (!billing) {
    return addons.length > 0 ? <>{addons}</> : <span className="quiet">No subscription</span>;
  }
  return (
    <>
      <StatusPill value={billing.past_due ? "past_due" : billing.status} />
      <span className="data-table__secondary">
        {billing.renews_at ? (
          <Timestamp value={billing.renews_at} now={now} prefix="renews" mode="date" />
        ) : billing.ends_at ? (
          <Timestamp value={billing.ends_at} now={now} prefix="ends" mode="date" />
        ) : (
          formatLabel(billing.raw_status)
        )}
      </span>
      {billing.last_payment?.at && (
        <span className="data-table__secondary">
          <Timestamp value={billing.last_payment.at} now={now} prefix="paid" mode="date" />
        </span>
      )}
      {addons}
    </>
  );
}

function DegradationNotice({ access }: { access: Authorized }) {
  if (access.degraded.length === 0) return null;
  const parts: Record<(typeof access.degraded)[number], string> = {
    accounts: "the account list",
    changes: "the change log",
  };
  return (
    <Callout tone="attention" role="status" title="Some of this page could not be loaded">
      {`Could not read ${access.degraded.map((item) => parts[item]).join(", ")}. Everything else on this page is current; nothing about any account has changed.`}
    </Callout>
  );
}

/**
 * Every account's plan and where it came from, its billing and trial, and what it has used
 * of this month's allowances, a page at a time, with search and filters; then the log of
 * every plan, override, reset and plan edit made.
 *
 * Every figure is the service's. The page used to sample the 24 most recent accounts and
 * read each one's counters in turn; the service now answers for every account in one read
 * and measures each against its own resolved allowance, grants and trials included.
 */
export function AdminSubscriptions({ access, now }: AdminSubscriptionsProps) {
  const authorized = access.status === "authorized" ? access : null;
  const list = authorized?.subscriptions ?? null;
  const summary = list?.summary;
  const filters = authorized?.filters ?? {};
  const limit = authorized?.limit ?? 50;
  const accounts = list?.accounts ?? [];
  const total = list?.pagination?.total ?? accounts.length;
  const offset = list?.pagination?.offset ?? 0;
  const hasMore = list?.pagination?.has_more ?? false;

  return (
    <>
      <PageHeader
        eyebrow="Platform"
        title="Subscriptions"
        titleId="admin-subscriptions-heading"
        description="Every account's plan, where it came from, its billing and trial, and this month's use."
        meta={list ? <Timestamp value={list.generated_at} now={now} prefix="Updated" /> : undefined}
      />

      <div className="page-content">
        <AdminGate access={access} section="Subscriptions">
          {authorized && (
            <>
              <DegradationNotice access={authorized} />

              <StatGrid columns={6} label="Subscriptions">
                <Stat
                  label="Active accounts"
                  value={list ? formatNumber(list.total_accounts) : "Not available"}
                  hint="Counted from active profiles"
                />
                {CANONICAL_PLANS.map((plan) => (
                  <Stat
                    key={plan}
                    label={planLabel(plan)}
                    value={summary ? formatNumber(summary.by_plan[plan] ?? 0) : "Not available"}
                    hint="Plan in force, trials included"
                  />
                ))}
                <Stat
                  label="Need a look"
                  value={
                    summary
                      ? formatNumber(
                          summary.past_due + summary.trial_ending + summary.over_allowance,
                        )
                      : "Not available"
                  }
                  hint={
                    summary
                      ? `${formatNumber(summary.past_due)} past due · ${formatNumber(summary.trial_ending)} trials ending · ${formatNumber(summary.over_allowance)} over 80%`
                      : undefined
                  }
                  tone={summary && summary.past_due > 0 ? "danger" : "default"}
                />
              </StatGrid>

              {list?.truncated && (
                <Callout tone="attention" role="status" compact>
                  {`More than ${formatNumber(list.scan_limit ?? 0)} accounts match. The newest are listed; narrow the search to reach the rest.`}
                </Callout>
              )}

              <section className="section" aria-labelledby="admin-subscriptions-table-heading">
                <div className="section__header">
                  <div>
                    <span className="panel-tag" data-tag="Directory" aria-hidden="true" />
                    <h2 id="admin-subscriptions-table-heading">Accounts</h2>
                    {list && (
                      <p className="section__desc">
                        {`${formatNumber(total)} ${total === 1 ? "account" : "accounts"}`}
                        {list.billing_recorded === false
                          ? " · payments are not set up, so no billing is shown"
                          : ""}
                        {list.ai_spend_recorded === false ? " · AI spend is not recorded yet" : ""}
                      </p>
                    )}
                  </div>
                  {list && (
                    <Pagination
                      offset={offset}
                      limit={limit}
                      returned={accounts.length}
                      hasMore={hasMore}
                      nextOffset={hasMore ? offset + limit : null}
                      buildHref={(next, pageLimit) =>
                        buildPageHref(
                          "/admin/subscriptions",
                          next,
                          pageLimit,
                          subscriptionFilterValues(filters),
                        )
                      }
                      noun="accounts"
                    />
                  )}
                </div>

                <SubscriptionsDirectory filters={filters} limit={limit}>
                  {list ? (
                    <DataTable
                      rowLinks
                      columns={COLUMNS}
                      caption="Accounts and their subscriptions"
                      minWidth={1320}
                      isEmpty={accounts.length === 0}
                      empty={
                        <EmptyState
                          title="No accounts match."
                          description="Try a shorter search or clear the filters."
                          compact
                        />
                      }
                    >
                      {accounts.map((account) => (
                        <tr key={account.user_id}>
                          <td>
                            <span className="data-table__primary">{accountName(account)}</span>
                            <span className="data-table__secondary">
                              <ShortId
                                value={account.user_id}
                                href={`/admin/users/${account.user_id}`}
                              />
                              {account.name && account.email ? ` · ${account.email}` : ""}
                              {account.is_active ? "" : " · inactive"}
                              {account.role !== "user" ? ` · ${formatLabel(account.role)}` : ""}
                            </span>
                          </td>
                          <td>
                            <span className="data-table__primary">
                              <Badge>
                                {account.all_access ? "Owner: all access" : planLabel(account.plan)}
                              </Badge>
                            </span>
                            <span className="data-table__secondary">
                              {account.all_access
                                ? `Every feature, no limit · stored plan ${planLabel(account.stored_plan)}`
                                : SOURCE_LABEL[account.plan_source]}
                              {!account.all_access && account.plan_source === "trial"
                                ? canonicalPlan(account.stored_plan) === "free"
                                  ? " · no plan after it"
                                  : ` · returns to ${planLabel(account.stored_plan)}`
                                : ""}
                            </span>
                          </td>
                          <td>
                            <BillingCell account={account} now={now} />
                          </td>
                          <td>
                            {account.trial_live && account.trial_ends_at ? (
                              <>
                                <Timestamp
                                  value={account.trial_ends_at}
                                  now={now}
                                  prefix="ends"
                                  mode="both"
                                />
                                {account.trial_ending && (
                                  <span className="data-table__secondary">Within 7 days</span>
                                )}
                              </>
                            ) : (
                              <span className="quiet">None</span>
                            )}
                          </td>
                          <td>
                            <UsageCell account={account} feature="ai_chat" />
                          </td>
                          <td>
                            <UsageCell account={account} feature="deep_research" />
                          </td>
                          <td>
                            {account.ai_spend ? (
                              <>
                                <span className="data-table__primary num">
                                  {`${formatUsd(account.ai_spend.month_usd)} this month`}
                                </span>
                                <span className="data-table__secondary">
                                  {`${formatUsd(account.ai_spend.today_usd)} of ${formatUsd(account.ai_spend.daily_budget_usd)} today`}
                                </span>
                              </>
                            ) : (
                              <span className="quiet">Not recorded</span>
                            )}
                          </td>
                          <td className="data-table__num">
                            {activeOverrides(account) > 0 ? (
                              formatNumber(activeOverrides(account))
                            ) : (
                              <span className="quiet">None</span>
                            )}
                          </td>
                          <td className="data-table__actions">
                            <Link className="row-link" href={`/admin/users/${account.user_id}`}>
                              Open
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </DataTable>
                  ) : (
                    <EmptyState
                      title="The account list could not be read."
                      description="Reload in a moment. Nothing about any account has changed."
                    />
                  )}
                </SubscriptionsDirectory>
              </section>

              <Section
                id="admin-subscription-changes"
                eyebrow="Audit"
                title="Recent plan and allowance changes"
                description="Every plan move, override, usage reset and plan edit, as recorded in the audit trail."
              >
                {authorized.canReadChanges ? (
                  <DataTable
                    columns={CHANGE_COLUMNS}
                    caption="Recent plan and allowance changes"
                    minWidth={860}
                    isEmpty={authorized.changes.length === 0}
                    empty={
                      <EmptyState
                        title="No plan or allowance changes have been recorded."
                        compact
                      />
                    }
                  >
                    {authorized.changes.map((event) => (
                      <tr key={event.id}>
                        <td>
                          <Timestamp
                            value={event.occurred_at}
                            now={now}
                            mode="both"
                            fallback="Unknown"
                          />
                        </td>
                        <td>
                          <span className="data-table__primary">
                            {subscriptionEventLabel(event.event_type)}
                          </span>
                        </td>
                        <td>
                          {event.event_type === "plan.settings_changed" ? (
                            <span className="quiet">Every account on the plan</span>
                          ) : event.subject_user_id ? (
                            <>
                              <span className="data-table__primary">
                                {event.subject_email || "Account"}
                              </span>
                              <span className="data-table__secondary">
                                <ShortId
                                  value={event.subject_user_id}
                                  href={`/admin/users/${event.subject_user_id}`}
                                />
                              </span>
                            </>
                          ) : (
                            <span className="quiet">Not recorded</span>
                          )}
                        </td>
                        <td>
                          {event.actor_user_id ? (
                            <>
                              <span className="data-table__primary">
                                {event.actor_email || "Operator"}
                              </span>
                              <span className="data-table__secondary">
                                <ShortId value={event.actor_user_id} />
                              </span>
                            </>
                          ) : (
                            <span className="quiet">Not recorded</span>
                          )}
                        </td>
                        <td>
                          <StatusPill value={event.outcome} />
                        </td>
                      </tr>
                    ))}
                  </DataTable>
                ) : (
                  <Card
                    eyebrow="Permissions"
                    title="Change history needs audit access"
                    titleId="admin-subscription-changes-locked"
                    description="Your role can see plans and allowances but not the audit trail behind them. Ask an owner for audit access."
                  />
                )}
              </Section>
            </>
          )}
        </AdminGate>
      </div>
    </>
  );
}
