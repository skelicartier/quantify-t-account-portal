import type { ReactNode } from "react";

import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card, Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import { LocalTime } from "@/components/ui/local-time";
import { Meter } from "@/components/ui/meter";
import { Stat, StatGrid } from "@/components/ui/stat";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import type { AccountApiEntitlementFeature } from "@/lib/admin/account-api";
import {
  allowanceStanding,
  canonicalPlan,
  modelLabel,
  featureLabel,
  featureNote,
  featureUnit,
  FEATURE_KEYS,
  formatAllowance,
  isBooleanFeature,
  isQuotaFeature,
  planDescription,
  planLabel,
  QUOTA_FEATURES,
  type FeatureKey,
} from "@/lib/admin/plan-catalogue";
import { DOWNLOAD_PATH, WELCOME_PATH } from "@/lib/account/commerce";
import { formatUsd } from "@/lib/admin/plans";
import { subscriptionEventLabel } from "@/lib/admin/subscription";
import type { AccountSubscriptionView } from "@/lib/dal/subscription";
import { formatNumber } from "@/lib/format";

type AccountSubscriptionProps = {
  view: AccountSubscriptionView;
  now?: number | undefined;
  /** The billing section (status, plans, payments, invoices), when the page has one. */
  billing?: ReactNode;
  /** Whether plans can be bought here, which changes who the closing note says sets them. */
  selfServe?: boolean;
};

//: One allowance column, not two.
//:
//: There used to be "Included with your plan" beside "Your allowance", and for seven of the
//: nine features they printed the identical value — "2,000 symbols" next to "2,000 symbols",
//: with "Included with Desk" under each. Two columns that agree tell the reader nothing and
//: cost the ones that disagree their emphasis. The plan default now appears only where it
//: differs from what this account actually holds, which is the only case it explains.
const INCLUDES_COLUMNS = [
  { key: "feature", label: "Feature" },
  { key: "yours", label: "Your allowance" },
  { key: "used", label: "Used this period" },
  { key: "resets", label: "Resets" },
];

const HISTORY_COLUMNS = [
  { key: "when", label: "When" },
  { key: "change", label: "Change" },
  { key: "outcome", label: "Outcome" },
];

function spentOf(entry: AccountApiEntitlementFeature | undefined): number {
  return (entry?.used ?? 0) + (entry?.reserved ?? 0);
}

/** What the plan in force gives on its own, as the service said it. `undefined` when a
 *  service before the plans work did not say, and then no comparison is made. */
type Included = number | boolean | string | null | undefined;

/** Whether this account holds exactly what its plan gives, so the row can stay quiet. */
function matchesPlanDefault(
  feature: FeatureKey,
  entry: AccountApiEntitlementFeature,
  included: Included,
): boolean {
  if (included === undefined) return true;
  if (isBooleanFeature(feature)) return Boolean(entry.enabled) === (included === true);
  return (entry.limit ?? null) === included;
}

/** The plan's own figure, in words, for the one case where it differs from the account's. */
function describeIncluded(feature: FeatureKey, included: Included): string {
  if (isBooleanFeature(feature)) return included === true ? "it" : "nothing here";
  const unit = featureUnit(feature);
  return `${formatAllowance(typeof included === "number" ? included : null)}${unit ? ` ${unit}` : ""}`;
}

function AllowanceText({
  feature,
  limit,
  enabled,
}: {
  feature: FeatureKey;
  limit: number | null | undefined;
  enabled: boolean | undefined;
}) {
  if (isBooleanFeature(feature)) {
    return (
      <StatusPill value={enabled ? "on" : "off"} label={enabled ? "Included" : "Not included"} />
    );
  }
  const unit = featureUnit(feature);
  return (
    <span className="num">
      {formatAllowance(limit ?? null)}
      {unit ? ` ${unit}` : ""}
    </span>
  );
}

/**
 * The signed-in account's own plan, as the server resolved it.
 *
 * Every number here came from `me/entitlements`, which is the only judge of what this
 * account may do. The plan column beside it is the published template, so someone who
 * has been given a raised allowance can see both what their plan includes and what they
 * personally hold.
 */
export function AccountSubscription({
  view,
  now,
  billing,
  selfServe = false,
}: AccountSubscriptionProps) {
  const { entitlements, history, historyUnavailable } = view;
  // `plan` is the plan these allowances belong to, which during a trial is the trial's
  // plan and not the tier stored on the profile. Labelling the numbers with the stored
  // tier put "Included with Free" beside 1,000 AI chats.
  const plan = canonicalPlan(entitlements.plan);
  const revertsTo = entitlements.stored_plan ? canonicalPlan(entitlements.stored_plan) : null;
  const onTrial = Boolean(entitlements.trial_ends_at);
  const features = entitlements.features;
  const includedByPlan = entitlements.plan_defaults ?? {};
  // There is no free plan: an account on none after its trial has nothing but its account.
  const noPlan = !entitlements.all_access && !onTrial && plan === "free";
  const endsInNothing = revertsTo === "free";
  // The desktop app is for an account that can use it; the download page checks again.
  const mayDownload =
    entitlements.access === undefined
      ? !noPlan
      : entitlements.access === "trial" ||
        entitlements.access === "paid" ||
        entitlements.access === "owner";

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Subscription"
        titleId="account-subscription-heading"
        description="Your plan, what it includes, and what you have used so far."
        actions={
          <>
            <ButtonLink href={WELCOME_PATH} variant={mayDownload ? "default" : "primary"}>
              Plans and add-ons
            </ButtonLink>
            {mayDownload && (
              <ButtonLink href={DOWNLOAD_PATH} variant="primary">
                Download the app
              </ButtonLink>
            )}
          </>
        }
      />

      <div className="page-content">
        {entitlements.trial_ends_at && (
          <Callout role="status" tone="attention" title={`You are on a ${planLabel(plan)} trial`}>
            Your trial ends <LocalTime value={entitlements.trial_ends_at} />.{" "}
            {endsInNothing
              ? "After that the desktop app stays locked until a plan is bought"
              : `After that this account returns to ${revertsTo ? `the ${planLabel(revertsTo)} plan` : "its own plan"}`}
            ; nothing you have saved is removed.
          </Callout>
        )}
        {noPlan && (
          <Callout role="status" tone="attention" title="No plan">
            This account has no plan and no trial running, so the desktop app is locked but for its
            Account tab. Choose a plan under Plans and add-ons to open it again.
          </Callout>
        )}

        <div className="overview">
          <Card
            important
            eyebrow={onTrial ? "Current plan · trial" : "Current plan"}
            title={
              entitlements.all_access
                ? "Owner: all access"
                : onTrial
                  ? `${planLabel(plan)} (trial)`
                  : planLabel(plan)
            }
            titleId="account-subscription-plan"
            description={
              entitlements.all_access
                ? "As the Owner, this account has every feature with no limit, whatever plan it stores."
                : planDescription(plan)
            }
          >
            <KeyValue columns={2}>
              <KeyValueRow label="Plan">
                <Badge>{planLabel(plan)}</Badge>
                {revertsTo && (
                  <span className="data-table__secondary">
                    {endsInNothing
                      ? "Locked when the trial ends, until a plan is bought"
                      : `Reverts to ${planLabel(revertsTo)} when the trial ends`}
                  </span>
                )}
              </KeyValueRow>
              <KeyValueRow label="Chat model">
                {modelLabel(entitlements.chat_model) || "Not published"}
              </KeyValueRow>
              {entitlements.research_model && (
                <KeyValueRow label="Research model">
                  {modelLabel(entitlements.research_model)}
                </KeyValueRow>
              )}
              {entitlements.ai_daily_budget_usd !== undefined && (
                <KeyValueRow label="AI spend a day">
                  {`Up to ${formatUsd(entitlements.ai_daily_budget_usd)}`}
                </KeyValueRow>
              )}
              {/* `entitlement_version` is a synchronisation counter. It answers a question
                  nobody holding a subscription asks, and it sat in the same list as the plan
                  and the chat model as though it were comparable. */}
              <KeyValueRow label="Checked">
                <Timestamp value={entitlements.generated_at} now={now} />
              </KeyValueRow>
            </KeyValue>
          </Card>

          {/* Only the two metered features appear here. "Pulse — never metered" and a count
              of plan changes were tiles that existed to fill a 2x2 grid: neither is a number
              that moves, and putting them beside a live allowance implied they were. */}
          <StatGrid columns={2} label="Metered allowances">
            {QUOTA_FEATURES.map((feature) => {
              const entry = features[feature];
              const limit = entry?.limit ?? null;
              const spent = spentOf(entry);
              const standing = allowanceStanding(spent, limit);
              return (
                <Stat
                  key={feature}
                  label={`${featureLabel(feature)} left`}
                  value={
                    limit === null
                      ? "Unlimited"
                      : formatNumber(entry?.remaining ?? Math.max(0, limit - spent))
                  }
                  hint={`${formatNumber(spent)} of ${formatAllowance(limit)} used this month`}
                  tone={standing === "over" ? "danger" : "default"}
                />
              );
            })}
          </StatGrid>
        </div>

        {billing}

        <Section
          id="account-subscription-includes"
          eyebrow="Allowances"
          title="What your plan includes"
        >
          <DataTable
            columns={INCLUDES_COLUMNS}
            caption="What your plan includes"
            minWidth={720}
            scroll={false}
          >
            {FEATURE_KEYS.map((feature) => {
              const entry = features[feature];
              const included: Included = includedByPlan[feature];
              const spent = spentOf(entry);
              const limit = entry?.limit ?? null;
              const standing = allowanceStanding(spent, limit);
              const granted = entry !== undefined && entry.source !== "plan";
              const differs = entry !== undefined && !matchesPlanDefault(feature, entry, included);
              return (
                <tr key={feature}>
                  <td>
                    <span className="data-table__primary">{featureLabel(feature)}</span>
                    <span className="data-table__secondary">{featureNote(feature)}</span>
                  </td>
                  <td>
                    {entry ? (
                      <>
                        <span className="data-table__primary">
                          <AllowanceText
                            feature={feature}
                            limit={entry.limit ?? null}
                            enabled={entry.enabled}
                          />
                        </span>
                        {/* Said only when it adds something. An allowance that simply is the
                            plan's needs no sentence under it; one that is a grant, a trial cap
                            or anything else the server explains in `reason` does. Dropping
                            `reason` used to label a capped trial allowance as the plan's,
                            which is a different and larger number. */}
                        {granted ? (
                          <span className="data-table__secondary">
                            {`Granted for your account${entry.reason ? ` · ${entry.reason}` : ""}`}
                            {differs &&
                              ` · ${planLabel(plan)} includes ${describeIncluded(feature, included)}`}
                          </span>
                        ) : entry.reason === "trial" ? (
                          <span className="data-table__secondary">
                            {included === undefined
                              ? "Trial allowance"
                              : `Trial allowance · ${planLabel(plan)} includes ${describeIncluded(feature, included)} once you subscribe`}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="quiet">Not published</span>
                    )}
                  </td>
                  <td>
                    {isQuotaFeature(feature) && entry ? (
                      <>
                        <span className="data-table__primary num">
                          {`${formatNumber(spent)} of ${formatAllowance(limit)}`}
                        </span>
                        <Meter
                          label={`${featureLabel(feature)}: ${formatNumber(spent)} of ${formatAllowance(limit)} used`}
                          value={spent}
                          limit={limit}
                          tone={
                            standing === "over"
                              ? "danger"
                              : standing === "near"
                                ? "attention"
                                : "success"
                          }
                        />
                      </>
                    ) : (
                      <span className="quiet">Not metered</span>
                    )}
                  </td>
                  <td>
                    {entry?.resets_at ? (
                      <LocalTime value={entry.resets_at} />
                    ) : (
                      <span className="quiet">Does not reset</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </Section>

        <Section id="account-subscription-history" eyebrow="History" title="Changes to your plan">
          {historyUnavailable && (
            <Callout role="status" tone="attention" compact>
              Your history could not be loaded just now. Your plan and allowances above are current.
            </Callout>
          )}
          <DataTable
            columns={HISTORY_COLUMNS}
            caption="Changes to your plan"
            scroll={false}
            isEmpty={history.length === 0}
            empty={
              <EmptyState
                title="No plan changes have been recorded."
                description="Changes made by the Quantify Terminal team appear here."
                compact
              />
            }
          >
            {history.map((event) => (
              <tr key={event.id}>
                <td>
                  <Timestamp value={event.occurredAt} now={now} mode="both" fallback="Unknown" />
                </td>
                <td>
                  <span className="data-table__primary">
                    {subscriptionEventLabel(event.eventType)}
                  </span>
                </td>
                <td>
                  <StatusPill value={event.outcome} />
                </td>
              </tr>
            ))}
          </DataTable>
        </Section>

        {/* A sentence, not a card with a call to action. This was a full-width panel whose
            primary button went to the notifications page — the loudest control on a page
            about money, pointing somewhere that changes nothing. What it has to say is one
            line, and one line is what it gets. */}
        {selfServe ? (
          <p className="page-note">
            Paid plans are billed through Razorpay and change the moment a payment is confirmed.
            Trials and allowances beyond a plan are set by the Quantify Terminal team.
          </p>
        ) : (
          <p className="page-note">
            Plans, allowances and trials are set by the Quantify Terminal team. Ask your account
            manager and the change applies to every device the moment it is made.
          </p>
        )}
      </div>
    </>
  );
}
