"use client";

import { useKeptFormAction } from "@/lib/forms/kept-form";
import { useActionState, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card, Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Checkbox, Field, Input, Select } from "@/components/ui/field";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import { LocalTime } from "@/components/ui/local-time";
import { Meter } from "@/components/ui/meter";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import type {
  AccountApiAdminUserEntitlements,
  AccountApiAdminUserUsage,
  AccountApiEntitlementFeature,
  AccountApiPlanValue,
} from "@/lib/admin/account-api";
import {
  allowanceStanding,
  canonicalPlan,
  CANONICAL_PLANS,
  featureLabel,
  featureNote,
  featurePeriod,
  featureUnit,
  FEATURE_KEYS,
  formatAllowance,
  isBooleanFeature,
  isQuotaFeature,
  modelLabel,
  planDescription,
  planLabel,
  planTitle,
  QUOTA_FEATURES,
  type FeatureKey,
  type PlanKey,
} from "@/lib/admin/plan-catalogue";
import { formatUsd, settingLabel, settingNote } from "@/lib/admin/plans";
import {
  INITIAL_ADMIN_ENTITLEMENT_OVERRIDE_STATE,
  INITIAL_ADMIN_SUBSCRIPTION_PLAN_STATE,
  INITIAL_ADMIN_TRIAL_STATE,
  INITIAL_ADMIN_USAGE_RESET_STATE,
  isPlanValueKey,
  OVERRIDE_EXPIRY_CHOICES,
  OVERRIDE_REASON_MAX,
  OVERRIDE_REASON_MIN,
  PLAN_MODELS,
  PLAN_VALUE_KEYS,
  type AdminEntitlementOverrideState,
  type AdminSubscriptionPlanState,
  type AdminTrialState,
  type AdminUsageResetState,
  type PlanValueKey,
} from "@/lib/admin/subscription";
import { formatNumber } from "@/lib/format";

type PlanAction = (
  state: AdminSubscriptionPlanState,
  formData: FormData,
) => Promise<AdminSubscriptionPlanState>;

type OverrideAction = (
  state: AdminEntitlementOverrideState,
  formData: FormData,
) => Promise<AdminEntitlementOverrideState>;

type TrialAction = (state: AdminTrialState, formData: FormData) => Promise<AdminTrialState>;

type ResetAction = (
  state: AdminUsageResetState,
  formData: FormData,
) => Promise<AdminUsageResetState>;

type AdminUserSubscriptionProps = {
  userId: string;
  /** The tier string as stored on the profile, before canonicalisation. */
  storedTier: string;
  usage: AccountApiAdminUserUsage | null;
  /**
   * The account's resolved document as the operator reads it. `undefined` from a page that
   * did not ask for it; `null` when it could not be read.
   */
  entitlements?: AccountApiAdminUserEntitlements | null | undefined;
  canManage: boolean;
  isSelf: boolean;
  planAction?: PlanAction | undefined;
  overrideAction?: OverrideAction | undefined;
  trialAction?: TrialAction | undefined;
  resetAction?: ResetAction | undefined;
  now?: number | undefined;
};

const LIMIT_COLUMNS = [
  { key: "limit", label: "Limit" },
  { key: "plan", label: "Plan gives" },
  { key: "account", label: "This account" },
  { key: "used", label: "Used" },
  { key: "source", label: "Source" },
] as const;

type Origin = "plan" | "trial" | "override" | "owner";

const ORIGIN_LABEL: Record<Origin, string> = {
  plan: "Plan",
  trial: "Trial",
  override: "Override",
  owner: "Owner: all access",
};

function originOf(value: string | undefined): Origin {
  return value === "override" || value === "trial" || value === "owner" ? value : "plan";
}

function featureText(feature: FeatureKey, value: AccountApiPlanValue | undefined): string {
  if (value === undefined) return "Not published";
  if (isBooleanFeature(feature)) return value === true ? "Included" : "Not included";
  if (value === null) return "Unlimited";
  const unit = featureUnit(feature);
  return typeof value === "number"
    ? `${formatNumber(value)}${unit ? ` ${unit}` : ""}`
    : "Not published";
}

function planValueText(key: PlanValueKey, value: AccountApiPlanValue | undefined): string {
  if (value === undefined || value === null) return "Not published";
  if (key === "ai_daily_budget_usd")
    return typeof value === "number" ? `${formatUsd(value)} a day` : "Not published";
  return modelLabel(String(value));
}

function accountFeatureValue(
  feature: FeatureKey,
  entry: AccountApiEntitlementFeature | undefined,
): AccountApiPlanValue | undefined {
  if (!entry) return undefined;
  if (isBooleanFeature(feature)) return entry.enabled === true;
  return entry.limit ?? null;
}

/** An override's reason and its end, under its source, so nobody has to open the audit. */
function OverrideNote({
  entitlements,
  feature,
  now,
}: {
  entitlements: AccountApiAdminUserEntitlements;
  feature: string;
  now: number | undefined;
}) {
  const row = (entitlements.overrides ?? []).find(
    (item) => item.feature_key === feature && item.active,
  );
  if (!row) return null;
  return (
    <span className="data-table__secondary">
      {row.reason || "No reason recorded"}
      {" · "}
      {row.effective_to ? (
        <Timestamp value={row.effective_to} now={now} prefix="expires" mode="date" />
      ) : (
        "no expiry recorded"
      )}
    </span>
  );
}

function UsedCell({
  feature,
  entry,
}: {
  feature: FeatureKey;
  entry: AccountApiEntitlementFeature | undefined;
}) {
  if (!isQuotaFeature(feature)) return <span className="quiet">Not metered</span>;
  if (!entry) return <span className="quiet">Not published</span>;
  const spent = (entry.used ?? 0) + (entry.reserved ?? 0);
  const limit = entry.limit ?? null;
  const standing = allowanceStanding(spent, limit);
  return (
    <>
      <span className="data-table__primary num">{`${formatNumber(spent)} of ${formatAllowance(limit)}`}</span>
      <Meter
        label={`${featureLabel(feature)}: ${formatNumber(spent)} of ${formatAllowance(limit)} used`}
        value={spent}
        limit={limit}
        tone={standing === "over" ? "danger" : standing === "near" ? "attention" : "success"}
      />
      <span className="data-table__secondary">
        {entry.period_key || "current period"}
        {(entry.reserved ?? 0) > 0 ? ` · ${formatNumber(entry.reserved ?? 0)} reserved` : ""}
        {entry.resets_at ? (
          <>
            {" · resets "}
            <LocalTime value={entry.resets_at} />
          </>
        ) : null}
      </span>
    </>
  );
}

function LimitsTable({
  entitlements,
  now,
}: {
  entitlements: AccountApiAdminUserEntitlements;
  now: number | undefined;
}) {
  const defaults = entitlements.plan_defaults ?? {};
  const values = entitlements.plan_values ?? {};
  const origins = entitlements.origins ?? {};
  const trialLive = entitlements.trial_live ?? Boolean(entitlements.trial_ends_at);
  return (
    <DataTable
      columns={LIMIT_COLUMNS}
      caption="Limits and what has been used"
      minWidth={900}
      scroll={false}
    >
      {FEATURE_KEYS.map((feature) => {
        const entry = entitlements.features[feature];
        const origin = originOf(
          origins[feature] ??
            (entry?.source !== "plan" ? "override" : trialLive ? "trial" : "plan"),
        );
        return (
          <tr key={feature}>
            <th scope="row">
              <span className="data-table__primary">{featureLabel(feature)}</span>
              <span className="data-table__secondary">
                {featurePeriod(feature) === "month" ? "Resets monthly" : featureNote(feature)}
              </span>
            </th>
            <td>
              <span className="quiet">{featureText(feature, defaults[feature])}</span>
            </td>
            <td>
              <span className="data-table__primary num">
                {featureText(feature, accountFeatureValue(feature, entry))}
              </span>
            </td>
            <td>
              <UsedCell feature={feature} entry={entry} />
            </td>
            <td>
              <StatusPill
                value={origin}
                tone={origin === "override" ? "attention" : "neutral"}
                label={ORIGIN_LABEL[origin]}
              />
              {origin === "override" && (
                <OverrideNote entitlements={entitlements} feature={feature} now={now} />
              )}
              {origin === "trial" && entry?.reason === "trial" && (
                <span className="data-table__secondary">
                  Held below the trial plan during a trial
                </span>
              )}
            </td>
          </tr>
        );
      })}
      {PLAN_VALUE_KEYS.map((key) => {
        const detail = values[key];
        const origin = originOf(detail?.source);
        const budget = key === "ai_daily_budget_usd";
        return (
          <tr key={key}>
            <th scope="row">
              <span className="data-table__primary">{settingLabel(key)}</span>
              <span className="data-table__secondary">{settingNote(key)}</span>
            </th>
            <td>
              <span className="quiet">{planValueText(key, defaults[key])}</span>
            </td>
            <td>
              <span className="data-table__primary num">{planValueText(key, detail?.value)}</span>
            </td>
            <td>
              {budget && entitlements.ai_spend ? (
                <>
                  <span className="data-table__primary num">{`${formatUsd(entitlements.ai_spend.today_usd)} today`}</span>
                  <span className="data-table__secondary">{`${formatUsd(entitlements.ai_spend.month_usd)} this month`}</span>
                </>
              ) : budget ? (
                <span className="quiet">Not recorded</span>
              ) : (
                <span className="quiet">Not metered</span>
              )}
            </td>
            <td>
              <StatusPill
                value={origin}
                tone={origin === "override" ? "attention" : "neutral"}
                label={ORIGIN_LABEL[origin]}
              />
              {origin === "override" && (
                <OverrideNote entitlements={entitlements} feature={key} now={now} />
              )}
            </td>
          </tr>
        );
      })}
    </DataTable>
  );
}

function StateCallout({ state }: { state: { status: string; message: string } }) {
  if (!state.message) return null;
  return (
    <Callout
      tone={state.status === "success" ? "success" : "danger"}
      role={state.status === "success" ? "status" : "alert"}
      compact
    >
      {state.message}
    </Callout>
  );
}

function PlanForm({
  userId,
  currentPlan,
  profileVersion,
  action,
}: {
  userId: string;
  currentPlan: PlanKey;
  profileVersion: number;
  action: PlanAction;
}) {
  const [state, formAction, pending] = useActionState(action, {
    ...INITIAL_ADMIN_SUBSCRIPTION_PLAN_STATE,
    expectedProfileVersion: Math.max(1, profileVersion),
  });
  const [selected, setSelected] = useState<PlanKey>(currentPlan);
  const unchanged = selected === currentPlan;
  const downgrade = CANONICAL_PLANS.indexOf(selected) < CANONICAL_PLANS.indexOf(currentPlan);

  return (
    // React returns the fields to their defaults once an action settles, so the state
    // behind them is put back at the same moment. Without this the select would show the
    // current plan while the component still believed the operator had chosen another —
    // and the next submission would send the one they could no longer see.
    <form className="role-form" action={formAction} onReset={() => setSelected(currentPlan)}>
      <input type="hidden" name="userId" value={userId} />
      {/* The API compares this against the stored profile; a conflict returns the real
          version and the operator confirms against it rather than the console retrying. */}
      <input type="hidden" name="expectedProfileVersion" value={state.expectedProfileVersion} />
      <Field id={`plan-${userId}`} label="Plan" hint={planDescription(selected)}>
        <Select
          id={`plan-${userId}`}
          name="plan"
          value={selected}
          disabled={pending}
          onChange={(event) => setSelected(canonicalPlan(event.target.value))}
          aria-describedby={`plan-${userId}-hint`}
        >
          {CANONICAL_PLANS.map((plan) => (
            <option key={plan} value={plan}>
              {planLabel(plan)}
              {plan === currentPlan ? " (current)" : ""}
            </option>
          ))}
        </Select>
      </Field>
      <Checkbox
        id={`plan-confirm-${userId}`}
        name="confirm"
        label="I understand this changes what this account may spend"
        description={
          downgrade ? "Lowering a plan takes allowances away as soon as it is applied." : undefined
        }
        tone={downgrade ? "danger" : "default"}
        required
        disabled={pending}
      />
      <StateCallout state={state} />
      <div className="form-actions">
        <Button variant="primary" type="submit" disabled={pending || unchanged}>
          {pending ? "Applying plan…" : "Apply plan"}
        </Button>
      </div>
    </form>
  );
}

function TrialForm({
  userId,
  trialPlan,
  defaultDays,
  trialEndsAt,
  action,
}: {
  userId: string;
  trialPlan: string;
  defaultDays: number;
  trialEndsAt: string | undefined;
  action: TrialAction;
}) {
  const [state, formAction, pending, onSubmit] = useKeptFormAction(
    action,
    INITIAL_ADMIN_TRIAL_STATE,
  );
  return (
    <form className="role-form" action={formAction} onSubmit={onSubmit}>
      <input type="hidden" name="userId" value={userId} />
      <p className="field__hint">
        {trialEndsAt ? (
          <>
            {`A ${planLabel(trialPlan)} trial is running until `}
            <LocalTime value={trialEndsAt} />
            {". Setting a length counts it again from now."}
          </>
        ) : (
          `Nobody gets a trial by signing up; this is how you offer one, for example after an email. It grants ${planLabel(trialPlan)} from now, and the account returns to its own plan when it ends.`
        )}
      </p>
      <Field id={`trial-days-${userId}`} label="Length" hint="Days from now, 1 to 90.">
        <Input
          id={`trial-days-${userId}`}
          name="trialDays"
          inputMode="numeric"
          pattern="\d{1,2}"
          defaultValue={String(defaultDays)}
          autoComplete="off"
          disabled={pending}
          aria-describedby={`trial-days-${userId}-hint`}
        />
      </Field>
      <Checkbox
        id={`trial-confirm-${userId}`}
        name="confirm"
        label="I understand this changes what this account may spend"
        required
        disabled={pending}
      />
      <StateCallout state={state} />
      <div className="form-actions">
        <Button variant="primary" type="submit" name="intent" value="grant" disabled={pending}>
          {pending ? "Saving trial…" : trialEndsAt ? "Extend trial" : "Give a trial"}
        </Button>
        {trialEndsAt && (
          <Button type="submit" name="intent" value="end" variant="danger" disabled={pending}>
            End trial now
          </Button>
        )}
      </div>
    </form>
  );
}

type OverrideKey = FeatureKey | PlanValueKey;

function OverrideForm({ userId, action }: { userId: string; action: OverrideAction }) {
  const [state, formAction, pending] = useActionState(
    action,
    INITIAL_ADMIN_ENTITLEMENT_OVERRIDE_STATE,
  );
  const [feature, setFeature] = useState<OverrideKey>("deep_research");
  const [unlimited, setUnlimited] = useState(false);
  const valueKey = isPlanValueKey(feature);
  const boolean = !valueKey && isBooleanFeature(feature);
  const label = (key: OverrideKey) => (isPlanValueKey(key) ? settingLabel(key) : featureLabel(key));

  return (
    // Same reason as the plan form: when React puts the fields back, the state that
    // mirrors them goes back with them, so what is shown is what would be sent.
    <form
      className="role-form"
      action={formAction}
      onReset={() => {
        setFeature("deep_research");
        setUnlimited(false);
      }}
    >
      <input type="hidden" name="userId" value={userId} />
      <Field
        id={`override-feature-${userId}`}
        label="Value"
        hint={valueKey ? settingNote(feature) : featureNote(feature)}
      >
        <Select
          id={`override-feature-${userId}`}
          name="featureKey"
          value={feature}
          disabled={pending}
          onChange={(event) => setFeature(event.target.value as OverrideKey)}
          aria-describedby={`override-feature-${userId}-hint`}
        >
          {FEATURE_KEYS.map((key) => (
            <option key={key} value={key}>
              {featureLabel(key)}
            </option>
          ))}
          {PLAN_VALUE_KEYS.map((key) => (
            <option key={key} value={key}>
              {settingLabel(key)}
            </option>
          ))}
        </Select>
      </Field>

      {valueKey ? (
        feature === "ai_daily_budget_usd" ? (
          <Field
            id={`override-budget-${userId}`}
            label="New day's budget"
            hint="US dollars a day, up to 100. Only ever larger than the plan's."
          >
            <Input
              id={`override-budget-${userId}`}
              name="planValue"
              inputMode="decimal"
              pattern="\d{1,3}(\.\d{1,2})?"
              autoComplete="off"
              required
              disabled={pending}
              aria-describedby={`override-budget-${userId}-hint`}
            />
          </Field>
        ) : (
          <Field
            id={`override-model-${userId}`}
            label="Model"
            hint="Only ever a stronger model than the plan's."
          >
            <Select
              id={`override-model-${userId}`}
              name="planValue"
              defaultValue="claude-sonnet"
              disabled={pending}
              aria-describedby={`override-model-${userId}-hint`}
            >
              {PLAN_MODELS.map((model) => (
                <option key={model} value={model}>
                  {modelLabel(model)}
                </option>
              ))}
            </Select>
          </Field>
        )
      ) : boolean ? (
        <Checkbox
          id={`override-enabled-${userId}`}
          name="enabled"
          label={`Turn ${featureLabel(feature)} on for this account`}
          description="Leave unticked to record the feature as off; the plan default still applies where it is more generous."
          disabled={pending}
        />
      ) : (
        <Field
          id={`override-allowance-${userId}`}
          label="New allowance"
          hint={`Whole ${featureUnit(feature) || "units"}. An override only ever raises what the plan already grants.`}
        >
          <Input
            id={`override-allowance-${userId}`}
            name="allowance"
            inputMode="numeric"
            pattern="\d*"
            autoComplete="off"
            defaultValue=""
            disabled={pending || unlimited}
            required={!unlimited}
            aria-describedby={`override-allowance-${userId}-hint`}
          />
        </Field>
      )}
      {!valueKey && !boolean && (
        <Checkbox
          id={`override-unlimited-${userId}`}
          name="unlimited"
          label="Unlimited"
          description="No ceiling at all. Unlimited is not zero and cannot be undone by a smaller number — only by removing the override."
          checked={unlimited}
          disabled={pending}
          onChange={(event) => setUnlimited(event.target.checked)}
        />
      )}

      <Field
        id={`override-expiry-${userId}`}
        label="Expires after"
        hint="Every override ends. An open-ended comp is one nobody renews and nobody notices."
      >
        <Select
          id={`override-expiry-${userId}`}
          name="expiresInDays"
          defaultValue="90"
          disabled={pending}
          aria-describedby={`override-expiry-${userId}-hint`}
        >
          {OVERRIDE_EXPIRY_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </Select>
      </Field>

      <Field
        id={`override-reason-${userId}`}
        label="Reason"
        hint={`${OVERRIDE_REASON_MIN}–${OVERRIDE_REASON_MAX} characters. Recorded against the grant and readable in the audit trail.`}
      >
        <Input
          id={`override-reason-${userId}`}
          name="reason"
          autoComplete="off"
          minLength={OVERRIDE_REASON_MIN}
          maxLength={OVERRIDE_REASON_MAX}
          required
          disabled={pending}
          aria-describedby={`override-reason-${userId}-hint`}
        />
      </Field>

      <StateCallout state={state} />

      <div className="form-actions">
        <Button variant="primary" type="submit" name="intent" value="grant" disabled={pending}>
          {pending ? "Recording override…" : `Record ${label(feature)} override`}
        </Button>
        {/* Removing needs no reason or expiry, so it skips the constraints the grant sets. */}
        <Button
          type="submit"
          name="intent"
          value="remove"
          formNoValidate
          disabled={pending}
          variant="danger"
        >
          Remove override
        </Button>
      </div>
    </form>
  );
}

function ResetForm({ userId, action }: { userId: string; action: ResetAction }) {
  const [state, formAction, pending] = useActionState(action, INITIAL_ADMIN_USAGE_RESET_STATE);
  return (
    <form className="role-form" action={formAction}>
      <input type="hidden" name="userId" value={userId} />
      {QUOTA_FEATURES.map((feature) => (
        <Checkbox
          key={feature}
          id={`reset-${feature}-${userId}`}
          name={`reset:${feature}`}
          label={`${featureLabel(feature)} this month`}
          defaultChecked
          disabled={pending}
        />
      ))}
      <Field
        id={`reset-reason-${userId}`}
        label="Reason"
        hint={`${OVERRIDE_REASON_MIN}–${OVERRIDE_REASON_MAX} characters. Recorded in the audit trail.`}
      >
        <Input
          id={`reset-reason-${userId}`}
          name="reason"
          autoComplete="off"
          minLength={OVERRIDE_REASON_MIN}
          maxLength={OVERRIDE_REASON_MAX}
          required
          disabled={pending}
          aria-describedby={`reset-reason-${userId}-hint`}
        />
      </Field>
      <Checkbox
        id={`reset-confirm-${userId}`}
        name="confirm"
        label="Give this account this month's allowance back"
        description="Work in flight is left alone, and the AI money already spent is not refunded by this."
        tone="danger"
        required
        disabled={pending}
      />
      <StateCallout state={state} />
      <div className="form-actions">
        <Button variant="primary" type="submit" disabled={pending}>
          {pending ? "Resetting…" : "Reset usage"}
        </Button>
      </div>
    </form>
  );
}

/**
 * The plan in force and every limit, with what has been used and where each limit came
 * from (the plan, a trial or an override), and the four controls that change them: the
 * plan, a trial, an override of any plan value, and a reset of this month's use.
 *
 * Every value is the service's own resolution for this account (`admin/users/{id}/entitlements`),
 * which is what the account's desktop and the AI gateway are served. The Billing section
 * below says why a paid plan is what it is.
 */
export function AdminUserSubscription({
  userId,
  storedTier,
  usage,
  entitlements,
  canManage,
  isSelf,
  planAction,
  overrideAction,
  trialAction,
  resetAction,
  now,
}: AdminUserSubscriptionProps) {
  const resolved = entitlements ?? null;
  const plan = canonicalPlan(resolved?.plan ?? usage?.plan ?? storedTier);
  const ownPlan = canonicalPlan(resolved?.stored_plan ?? (resolved ? resolved.plan : storedTier));
  const trialEndsAt = resolved?.trial_ends_at ?? undefined;
  const values = resolved?.plan_values ?? {};

  return (
    <Section
      id="admin-user-subscription"
      eyebrow="Plan"
      title="Subscription and limits"
      description="The plan this account is served, every limit with what has been used, and where each one came from."
    >
      <Card
        eyebrow="Current"
        title={
          resolved?.all_access
            ? "Owner: all access"
            : trialEndsAt
              ? `${planTitle(plan)} (trial)`
              : planTitle(plan)
        }
        titleId="admin-user-subscription-current"
        description={
          resolved?.all_access
            ? "The Owner's account is served every feature with no limit, the strongest models and the AI gateway's ceiling for a day, whatever plan it stores."
            : planDescription(plan)
        }
      >
        <KeyValue columns={2}>
          <KeyValueRow label="Plan in force">
            <Badge>{planLabel(plan)}</Badge>
            {trialEndsAt && (
              <span className="data-table__secondary">
                {"Trial until "}
                <LocalTime value={trialEndsAt} />
                {ownPlan === "free" ? " · no plan after it" : ` · returns to ${planLabel(ownPlan)}`}
              </span>
            )}
          </KeyValueRow>
          <KeyValueRow label="Stored tier" mono>
            {storedTier || "not set"}
          </KeyValueRow>
          <KeyValueRow label="Chat model">
            {resolved
              ? planValueText("chat_model", values.chat_model?.value ?? resolved.chat_model)
              : "Not read"}
          </KeyValueRow>
          <KeyValueRow label="Research model">
            {resolved
              ? planValueText(
                  "research_model",
                  values.research_model?.value ?? resolved.research_model,
                )
              : "Not read"}
          </KeyValueRow>
          <KeyValueRow label="AI spend a day">
            {resolved?.ai_daily_budget_usd !== undefined
              ? `${formatUsd(resolved.ai_daily_budget_usd)} a day`
              : "Not read"}
          </KeyValueRow>
          <KeyValueRow label="Read">
            <Timestamp
              value={resolved?.generated_at ?? usage?.generated_at}
              now={now}
              fallback="Unavailable"
            />
          </KeyValueRow>
        </KeyValue>
      </Card>

      {resolved ? (
        <LimitsTable entitlements={resolved} now={now} />
      ) : (
        <Callout
          tone="attention"
          role="status"
          compact
          title="This account's limits could not be read"
        >
          The plan is shown from the account&rsquo;s stored tier. Its limits and use could not be
          read just now; nothing about the account has changed.
        </Callout>
      )}

      {canManage && planAction && overrideAction ? (
        <div className="card-grid card-grid--2">
          <Card
            eyebrow="Change"
            title="Plan"
            titleId="admin-user-plan-heading"
            important
            description="Moves the account between plans. Refused while a paid subscription pays for its plan, and on your own account."
          >
            <PlanForm
              userId={userId}
              currentPlan={ownPlan}
              profileVersion={resolved?.profile_version ?? 1}
              action={planAction}
            />
          </Card>
          {trialAction && (
            <Card
              eyebrow="Change"
              title={trialEndsAt ? "Trial" : "Give a trial"}
              titleId="admin-user-trial-heading"
              important
              description="Gives this account the trial plan for the days you choose, extends a running trial, or ends it now."
            >
              <TrialForm
                userId={userId}
                trialPlan={resolved?.trial_plan ?? "desk"}
                defaultDays={resolved?.trial_days_default ?? 7}
                trialEndsAt={trialEndsAt}
                action={trialAction}
              />
            </Card>
          )}
          <Card
            eyebrow="Change"
            title="Override"
            titleId="admin-user-override-heading"
            important
            description="Raises one limit, turns a feature on, gives a stronger model or a larger day of AI, for a fixed period with a reason."
          >
            <OverrideForm userId={userId} action={overrideAction} />
          </Card>
          {resetAction && (
            <Card
              eyebrow="Change"
              title="This month's use"
              titleId="admin-user-reset-heading"
              important
              description="Gives the account back what it has used of this month's AI chat and Deep Research."
            >
              <ResetForm userId={userId} action={resetAction} />
            </Card>
          )}
        </div>
      ) : (
        <p className="field__hint">
          {isSelf
            ? "You can't change your own plan or allowances."
            : "Changing plans and allowances needs the Manage subscriptions permission."}
        </p>
      )}
    </Section>
  );
}
