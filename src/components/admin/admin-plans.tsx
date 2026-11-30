import { AdminGate } from "@/components/admin/admin-gate";
import { AdminPlanEditor, type PlanEditAction } from "@/components/admin/admin-plan-editor";
import { PageHeader } from "@/components/shell/page-header";
import { Callout } from "@/components/ui/callout";
import { Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Timestamp } from "@/components/ui/timestamp";
import type { AdminPlansAccess } from "@/lib/admin/access";
import type { AccountApiAdminPlan, AccountApiAdminPlans } from "@/lib/admin/account-api";
import {
  formatPlanName,
  formatPlanValue,
  formatTrialValue,
  settingLabel,
  settingNote,
  trialLabel,
  trialNote,
} from "@/lib/admin/plans";
import { formatNumber } from "@/lib/format";

type AdminPlansProps = {
  access: AdminPlansAccess;
  updateAction?: PlanEditAction | undefined;
  now?: number | undefined;
};

const TRIAL_KEYS = ["plan", "days", "deep_research_cap"] as const;

function changed(plan: AccountApiAdminPlan, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(plan.overrides, key);
}

function PlanCell({
  plan,
  setting,
}: {
  plan: AccountApiAdminPlan;
  setting: AccountApiAdminPlans["settings"][number];
}) {
  const value = plan.effective[setting.key];
  if (!changed(plan, setting.key)) {
    return <span className="num">{formatPlanValue(setting, value)}</span>;
  }
  return (
    <>
      <span className="data-table__primary num">{formatPlanValue(setting, value)}</span>
      <span className="data-table__secondary">
        {`Changed · default ${formatPlanValue(setting, plan.defaults[setting.key])}`}
      </span>
    </>
  );
}

/**
 * Every plan side by side, one row per value, then the trial and the editor.
 *
 * Every number here is the service's: what each plan grants now, the code's default beside
 * anything the Owner has changed, and how many accounts each plan reaches. Admins and
 * everyone else who administers accounts read it; only the Owner is offered the editor.
 */
export function AdminPlans({ access, updateAction, now }: AdminPlansProps) {
  const authorized = access.status === "authorized" ? access : null;
  const document = authorized?.plans ?? null;
  const columns = [
    { key: "setting", label: "Setting" },
    ...(document?.plans ?? []).map((plan) => ({
      key: plan.plan,
      label: formatPlanName(plan.plan),
    })),
  ];

  return (
    <>
      <PageHeader
        eyebrow="Platform"
        title="Plans"
        titleId="admin-plans-heading"
        description="What each plan grants. A change reaches every account on the plan at its next refresh."
        meta={
          document?.generated_at ? (
            <Timestamp value={document.generated_at} now={now} prefix="Updated" />
          ) : undefined
        }
      />

      <div className="page-content">
        {access.status === "unavailable" ? (
          <Callout tone="danger" role="status" title="The plans could not be read">
            The account service did not answer. Nothing was changed; reload to try again.
          </Callout>
        ) : (
          <AdminGate access={access} section="Plans">
            {authorized && document && (
              <>
                {!authorized.canEdit && (
                  <Callout tone="neutral" role="status" compact title="Read only">
                    Only the Owner can change what a plan grants. Every value is shown as it stands;
                    one account&rsquo;s allowance is changed from its own page.
                  </Callout>
                )}

                <Section
                  id="admin-plans-table"
                  title="Plans by setting"
                  description="Values in force now. Where the Owner has changed one, the code's default is shown under it."
                >
                  <DataTable
                    columns={columns}
                    caption="Plans by setting"
                    minWidth={860}
                    scroll={false}
                  >
                    <tr>
                      <th scope="row">
                        <span className="data-table__primary">Accounts on the plan</span>
                        <span className="data-table__secondary">
                          A live trial counts as the trial&rsquo;s plan
                        </span>
                      </th>
                      {document.plans.map((plan) => (
                        <td key={plan.plan}>
                          <span className="data-table__primary num">
                            {formatNumber(plan.accounts.total)}
                          </span>
                          <span className="data-table__secondary">
                            {`${formatNumber(plan.accounts.active)} active`}
                            {plan.accounts.on_trial > 0
                              ? ` · ${formatNumber(plan.accounts.on_trial)} on trial`
                              : ""}
                          </span>
                        </td>
                      ))}
                    </tr>
                    {document.settings.map((setting) => (
                      <tr key={setting.key}>
                        <th scope="row">
                          <span className="data-table__primary">{settingLabel(setting.key)}</span>
                          <span className="data-table__secondary">
                            {setting.unit || settingNote(setting.key) || "On or off"}
                          </span>
                        </th>
                        {document.plans.map((plan) => (
                          <td key={plan.plan}>
                            <PlanCell plan={plan} setting={setting} />
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr>
                      <th scope="row">
                        <span className="data-table__primary">Last changed</span>
                      </th>
                      {document.plans.map((plan) => (
                        <td key={plan.plan}>
                          {plan.revision > 0 ? (
                            <>
                              <Timestamp value={plan.updated_at} now={now} fallback="Unknown" />
                              <span className="data-table__secondary">{`Revision ${plan.revision}`}</span>
                            </>
                          ) : (
                            <span className="quiet">Code defaults</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  </DataTable>
                </Section>

                <Section
                  id="admin-plans-trial"
                  title="Trial"
                  description={`A trial grants another plan for a while; the account returns to its own when it ends. ${formatNumber(document.trial.accounts.total)} ${document.trial.accounts.total === 1 ? "account is" : "accounts are"} on a trial now.`}
                >
                  <DataTable
                    columns={[
                      { key: "setting", label: "Setting" },
                      { key: "value", label: "Value" },
                      { key: "default", label: "Default" },
                    ]}
                    caption="Trial"
                    scroll={false}
                  >
                    {TRIAL_KEYS.map((key) => (
                      <tr key={key}>
                        <th scope="row">
                          <span className="data-table__primary">{trialLabel(key)}</span>
                          <span className="data-table__secondary">{trialNote(key)}</span>
                        </th>
                        <td>
                          <span className="data-table__primary num">
                            {formatTrialValue(key, document.trial.effective[key])}
                          </span>
                          {changed(document.trial, key) && (
                            <span className="data-table__secondary">Changed</span>
                          )}
                        </td>
                        <td>
                          <span className="quiet">
                            {formatTrialValue(key, document.trial.defaults[key])}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </DataTable>
                </Section>

                {authorized.canEdit && updateAction && (
                  <Section
                    id="admin-plans-edit"
                    title="Change a plan"
                    description="Every account the plan reaches is served the new values from its next refresh: within a minute for AI chat, within five minutes on a desktop."
                  >
                    <AdminPlanEditor document={document} action={updateAction} />
                  </Section>
                )}
              </>
            )}
          </AdminGate>
        )}
      </div>
    </>
  );
}
