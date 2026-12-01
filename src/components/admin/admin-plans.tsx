import {
  AdminAddonEditor,
  AdminListingEditor,
  AdminModulesEditor,
} from "@/components/admin/admin-catalogue";
import { ButtonLink } from "@/components/ui/button";
import {
  AdminTrialSetting,
  SIGNUP_APPROVAL_CHOICES,
  TRIAL_ON_SIGNUP_CHOICES,
} from "@/components/admin/admin-signup-approval";
import { AdminGate } from "@/components/admin/admin-gate";
import { AdminPlanEditor, type PlanEditAction } from "@/components/admin/admin-plan-editor";
import { PageHeader } from "@/components/shell/page-header";
import { Callout } from "@/components/ui/callout";
import { Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import { formatMoney } from "@/lib/account/billing";
import type { AdminPlansAccess } from "@/lib/admin/access";
import type {
  AccountApiAdminPlan,
  AccountApiAdminPlans,
  AccountApiCatalogueAddonEntry,
} from "@/lib/admin/account-api";
import {
  KIND_LABELS,
  addonGives,
  addonsOpening,
  matrixTabs,
  tabOpen,
  valueSettings,
} from "@/lib/admin/catalogue";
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
  /** Sets sign-up approval (the Owner's); absent, the setting is shown and not offered. */
  signupApprovalAction?: PlanEditAction | undefined;
  /** Sets the trial on sign-up (the Owner's); absent, the setting is shown and not offered. */
  trialOnSignupAction?: PlanEditAction | undefined;
  modulesAction?: PlanEditAction | undefined;
  addonAction?: PlanEditAction | undefined;
  listingAction?: PlanEditAction | undefined;
  now?: number | undefined;
};

function priceLine(entry: AccountApiCatalogueAddonEntry): string {
  const prices = entry.definition.prices;
  const rupees = prices.INR?.monthly;
  const dollars = prices.USD?.monthly;
  const parts = [
    rupees ? `${formatMoney(rupees, "INR")} + GST` : null,
    dollars ? formatMoney(dollars, "USD") : null,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(" · ")} a month` : "No price";
}

/** One word for where an add-on stands: on sale, not offered, or offered without a Razorpay plan. */
function addonStanding(entry: AccountApiCatalogueAddonEntry): { value: string; label: string } {
  const definition = entry.definition;
  if (definition.kind === "data_pack" && !definition.bought_upstream) {
    return { value: "inactive", label: "Not bought upstream" };
  }
  if (!definition.offered) return { value: "inactive", label: "Not offered" };
  if (!entry.purchasable) return { value: "pending", label: "No Razorpay plan" };
  return { value: "active", label: "On sale" };
}

/** "Terminal Pro" for `plan:desk`, the add-on's name for `addon:<key>`. */
function productName(document: AccountApiAdminPlans, product: string): string {
  const [kind, key = ""] = product.split(":");
  if (kind === "plan") {
    return (
      document.listings?.find((entry) => entry.plan === key)?.listing.name ?? formatPlanName(key)
    );
  }
  return document.addons?.find((entry) => entry.key === key)?.definition.name ?? key;
}

/** The operator check: each Razorpay plan set, against what it should charge. */
function GstChecks({ document }: { document: AccountApiAdminPlans }) {
  const checks = document.gst_checks ?? [];
  const wrong = checks.filter(
    (check) =>
      check.status === "mismatch" || check.status === "unreadable" || check.status === "no_price",
  );
  return (
    <Section
      eyebrow="Razorpay"
      id="admin-plans-razorpay"
      title="Razorpay check"
      description={`Each Razorpay plan set for a plan or an add-on, against what it should charge.`}
      note={`Should charge: the rupee price × 1.${String(document.gst_percent ?? 18).padStart(2, "0")} (GST at ${document.gst_percent ?? 18}%), the dollar price as it is. Razorpay charges its own plan's amount; this service never adds tax.`}
    >
      {wrong.length > 0 && (
        <Callout
          tone="danger"
          role="alert"
          title={`${wrong.length} Razorpay ${wrong.length === 1 ? "plan needs" : "plans need"} attention`}
        >
          <ul className="plain-list">
            {wrong.map((check) => (
              <li key={`${check.product}-${check.interval}-${check.currency}`}>{check.message}</li>
            ))}
          </ul>
        </Callout>
      )}
      {checks.length === 0 ? (
        <p className="quiet">
          No Razorpay plan is set yet. Make each at the amount the table below gives, then set its
          id here.
        </p>
      ) : (
        <DataTable
          columns={[
            { key: "product", label: "Product" },
            { key: "slot", label: "Billing" },
            { key: "plan", label: "Razorpay plan" },
            { key: "expected", label: "Should charge", align: "end" },
            { key: "actual", label: "Charges", align: "end" },
            { key: "status", label: "Check" },
          ]}
          caption="Razorpay check"
          scroll={false}
        >
          {checks.map((check) => (
            <tr key={`${check.product}-${check.interval}-${check.currency}`}>
              <th scope="row">{productName(document, check.product)}</th>
              <td>{`${check.interval} · ${check.currency}`}</td>
              <td className="mono">{check.razorpay_plan_id}</td>
              <td className="data-table__num num">
                {check.expected_amount !== null
                  ? formatMoney(check.expected_amount, check.currency)
                  : "No price"}
              </td>
              <td className="data-table__num num">
                {check.razorpay_amount !== null
                  ? formatMoney(check.razorpay_amount, check.currency)
                  : "Not read"}
              </td>
              <td>
                <StatusPill
                  value={
                    check.status === "ok"
                      ? "verified"
                      : check.status === "unchecked"
                        ? "pending"
                        : "failed"
                  }
                  label={
                    check.status === "ok"
                      ? "Right amount"
                      : check.status === "mismatch"
                        ? "Wrong amount"
                        : check.status === "unchecked"
                          ? "Not checked"
                          : check.status === "no_price"
                            ? "No price"
                            : "Unreadable"
                  }
                />
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </Section>
  );
}

/** Which plan opens which desktop tab, and which add-ons open it on top. */
function ModuleMatrix({ document }: { document: AccountApiAdminPlans }) {
  const tabs = matrixTabs(document);
  if (tabs.length === 0) return null;
  return (
    <DataTable
      columns={[
        { key: "tab", label: "Tab" },
        ...document.plans.map((plan) => ({ key: plan.plan, label: formatPlanName(plan.plan) })),
        { key: "addons", label: "Add-ons" },
      ]}
      caption="Modules by plan"
      minWidth={760}
      scroll={false}
    >
      {tabs.map((tab) => {
        const addons = addonsOpening(document, tab.feature);
        return (
          <tr key={tab.id}>
            <th scope="row">
              <span className="data-table__primary">{tab.name}</span>
              {tab.always && <span className="data-table__secondary">Always open</span>}
            </th>
            {document.plans.map((plan) => {
              const open = tabOpen(plan, tab.feature);
              const differs = Object.prototype.hasOwnProperty.call(plan.overrides, tab.feature);
              return (
                <td key={plan.plan}>
                  <span className="matrix-cell" data-open={open || undefined}>
                    {open ? "Open" : "Shut"}
                  </span>
                  {differs && <span className="data-table__secondary">Changed</span>}
                </td>
              );
            })}
            <td>{addons.length > 0 ? addons.join(", ") : <span className="quiet">None</span>}</td>
          </tr>
        );
      })}
    </DataTable>
  );
}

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
export function AdminPlans({
  access,
  updateAction,
  signupApprovalAction,
  trialOnSignupAction,
  modulesAction,
  addonAction,
  listingAction,
  now,
}: AdminPlansProps) {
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
        actions={
          authorized?.canEdit && updateAction ? (
            <ButtonLink href="#admin-plans-edit" variant="primary">
              Change a plan
            </ButtonLink>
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
                  eyebrow="Settings"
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
                    {valueSettings(document).map((setting) => (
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
                  eyebrow="Trial"
                  id="admin-plans-trial"
                  title="Trial"
                  description={`A trial grants another plan for a while; the account returns to its own when it ends.`}
                  note={`${formatNumber(document.trial.accounts.total)} ${document.trial.accounts.total === 1 ? "account is" : "accounts are"} on a trial now.`}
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
                  {(document.signup_approval || document.trial_on_signup) && (
                    <div className="trial-settings">
                      {document.signup_approval &&
                        (authorized.canEdit && signupApprovalAction ? (
                          <AdminTrialSetting
                            id="admin-signup-approval"
                            name="signupApproval"
                            label="Sign-up approval"
                            choices={SIGNUP_APPROVAL_CHOICES}
                            value={document.signup_approval.value}
                            revision={document.signup_approval.revision}
                            action={signupApprovalAction}
                          />
                        ) : (
                          <p className="quiet">
                            {SIGNUP_APPROVAL_CHOICES.find(
                              (choice) => choice.value === document.signup_approval?.value,
                            )?.line ?? `Sign-up approval: ${document.signup_approval.value}.`}
                          </p>
                        ))}
                      {document.trial_on_signup &&
                        (authorized.canEdit && trialOnSignupAction ? (
                          <AdminTrialSetting
                            id="admin-trial-on-signup"
                            name="trialOnSignup"
                            label="Trial on sign-up"
                            choices={TRIAL_ON_SIGNUP_CHOICES}
                            value={document.trial_on_signup.value}
                            revision={document.trial_on_signup.revision}
                            action={trialOnSignupAction}
                          />
                        ) : (
                          <p className="quiet">
                            {TRIAL_ON_SIGNUP_CHOICES.find(
                              (choice) => choice.value === document.trial_on_signup?.value,
                            )?.line ?? `Trial on sign-up: ${document.trial_on_signup.value}.`}
                          </p>
                        ))}
                    </div>
                  )}
                </Section>

                {document.addons && <GstChecks document={document} />}

                {document.tabs && (
                  <Section
                    eyebrow="Modules"
                    id="admin-plans-modules"
                    title="Modules"
                    description="Which desktop tabs each plan opens, and which add-ons open a tab on top of a plan."
                  >
                    <ModuleMatrix document={document} />
                  </Section>
                )}

                {document.addons && (
                  <Section
                    eyebrow="Add-ons"
                    id="admin-plans-addons"
                    title="Add-ons"
                    description="Bought on top of a plan, each its own Razorpay subscription, ending when the plan ends. Prices before GST."
                  >
                    <DataTable
                      columns={[
                        { key: "name", label: "Add-on" },
                        { key: "gives", label: "Adds" },
                        { key: "plans", label: "Offered on" },
                        { key: "price", label: "Price" },
                        { key: "status", label: "Status" },
                      ]}
                      caption="Add-ons"
                      minWidth={860}
                      scroll={false}
                    >
                      {document.addons.map((entry) => {
                        const standing = addonStanding(entry);
                        return (
                          <tr key={entry.key}>
                            <th scope="row">
                              <span className="data-table__primary">{entry.definition.name}</span>
                              <span className="data-table__secondary">
                                {`${KIND_LABELS[entry.definition.kind]} · ${entry.key}`}
                              </span>
                            </th>
                            <td>{addonGives(entry.definition, matrixTabs(document))}</td>
                            <td>{entry.definition.plans.map(formatPlanName).join(", ")}</td>
                            <td className="num">{priceLine(entry)}</td>
                            <td>
                              <StatusPill value={standing.value} label={standing.label} />
                              {entry.definition.owner_note && (
                                <span className="data-table__secondary">
                                  {entry.definition.owner_note}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </DataTable>
                  </Section>
                )}

                {authorized.canEdit && modulesAction && document.tabs && (
                  <Section
                    eyebrow="Tabs"
                    id="admin-plans-modules-edit"
                    title="Change a plan's tabs"
                    description="Tick the tabs the plan opens. Every account on it is served the change at its next refresh."
                  >
                    <AdminModulesEditor document={document} action={modulesAction} />
                  </Section>
                )}

                {authorized.canEdit && addonAction && document.addons && (
                  <Section
                    eyebrow="Add-on"
                    id="admin-plans-addon-edit"
                    title="Change or make an add-on"
                    description="Its name, what it adds, the plans it is offered on, its prices and Razorpay plans."
                  >
                    <AdminAddonEditor document={document} action={addonAction} />
                  </Section>
                )}

                {authorized.canEdit && listingAction && document.listings && (
                  <Section
                    eyebrow="Listing"
                    id="admin-plans-listing-edit"
                    title="Change what a plan is sold as"
                    description="The name, lines, features and prices before GST the website and the welcome page show."
                  >
                    <AdminListingEditor document={document} action={listingAction} />
                  </Section>
                )}

                {authorized.canEdit && updateAction && (
                  <Section
                    eyebrow="Plan"
                    id="admin-plans-edit"
                    title="Change a plan"
                    description="Every account the plan reaches is served the new values from its next refresh."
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
