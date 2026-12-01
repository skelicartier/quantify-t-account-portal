"use client";

import { useState, type FormEvent } from "react";

import { useKeptFormAction } from "@/lib/forms/kept-form";

import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DataTable } from "@/components/ui/data-table";
import { Checkbox, Field, Input, Select } from "@/components/ui/field";
import type {
  AccountApiAdminPlan,
  AccountApiAdminPlans,
  AccountApiAdminPlanSetting,
  AccountApiPlanValue,
} from "@/lib/admin/account-api";
import { valueSettings } from "@/lib/admin/catalogue";
import { modelLabel } from "@/lib/admin/plan-catalogue";
import {
  formatPlanName,
  formatPlanValue,
  formatTrialValue,
  INITIAL_ADMIN_PLAN_EDIT_STATE,
  settingLabel,
  TRIAL_KEY,
  trialLabel,
  type AdminPlanEditState,
} from "@/lib/admin/plans";
import { formatNumber } from "@/lib/format";

export type PlanEditAction = (
  state: AdminPlanEditState,
  formData: FormData,
) => Promise<AdminPlanEditState>;

type Mode = "default" | "set" | "unlimited";

type Row = { mode: Mode; value: string };

const COLUMNS = [
  { key: "setting", label: "Setting" },
  { key: "default", label: "Default" },
  { key: "mode", label: "Use" },
  { key: "value", label: "Value" },
];

/** The trial's three values, described as settings so one form draws both. */
const TRIAL_SETTINGS: AccountApiAdminPlanSetting[] = [
  { key: "plan", kind: "model", unit: "", choices: ["pro", "desk", "teams"] },
  { key: "days", kind: "quota", unit: "days", minimum: 1, maximum: 90 },
  {
    key: "deep_research_cap",
    kind: "quota",
    unit: "reports a month",
    minimum: 0,
    unlimited_allowed: true,
  },
];

function initialRow(plan: AccountApiAdminPlan, setting: AccountApiAdminPlanSetting): Row {
  const overridden = Object.prototype.hasOwnProperty.call(plan.overrides, setting.key);
  const value: AccountApiPlanValue | undefined = overridden
    ? plan.overrides[setting.key]
    : plan.effective[setting.key];
  const text =
    value === null || value === undefined
      ? ""
      : typeof value === "boolean"
        ? value
          ? "on"
          : "off"
        : String(value);
  if (!overridden) return { mode: "default", value: text };
  return { mode: value === null ? "unlimited" : "set", value: text };
}

function describeDefault(
  isTrial: boolean,
  setting: AccountApiAdminPlanSetting,
  value: AccountApiPlanValue | undefined,
): string {
  return isTrial ? formatTrialValue(setting.key, value) : formatPlanValue(setting, value);
}

function ValueControl({
  plan,
  setting,
  row,
  disabled,
  invalid,
  onChange,
}: {
  plan: string;
  setting: AccountApiAdminPlanSetting;
  row: Row;
  disabled: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const id = `plan-${plan}-${setting.key}-value`;
  const label = `${settingLabel(setting.key)} value`;
  if (row.mode !== "set") {
    return (
      <>
        <input type="hidden" name={`value:${setting.key}`} value="" />
        <span className="quiet">{row.mode === "unlimited" ? "Unlimited" : "From the code"}</span>
      </>
    );
  }
  if (setting.kind === "switch") {
    return (
      <Select
        id={id}
        name={`value:${setting.key}`}
        aria-label={label}
        value={row.value || "off"}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="on">On</option>
        <option value="off">Off</option>
      </Select>
    );
  }
  if (setting.kind === "model") {
    return (
      <Select
        id={id}
        name={`value:${setting.key}`}
        aria-label={label}
        value={row.value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {(setting.choices ?? []).map((choice) => (
          <option key={choice} value={choice}>
            {plan === TRIAL_KEY ? formatPlanName(choice) : modelLabel(choice)}
          </option>
        ))}
      </Select>
    );
  }
  return (
    <span className="inline-actions">
      <Input
        id={id}
        name={`value:${setting.key}`}
        aria-label={label}
        inputMode={setting.kind === "budget" ? "decimal" : "numeric"}
        pattern={setting.kind === "budget" ? "\\d{1,3}(\\.\\d{1,2})?" : "\\d*"}
        autoComplete="off"
        value={row.value}
        disabled={disabled}
        invalid={invalid}
        required
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="field__hint">{setting.kind === "budget" ? "USD a day" : setting.unit}</span>
    </span>
  );
}

function PlanForm({
  plan,
  settings,
  isTrial,
  state,
  formAction,
  onSubmit,
  pending,
}: {
  plan: AccountApiAdminPlan;
  settings: AccountApiAdminPlanSetting[];
  isTrial: boolean;
  state: AdminPlanEditState;
  formAction: (formData: FormData) => void;
  /** Sends the form by hand, so a refusal leaves what was typed in place. */
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  pending: boolean;
}) {
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(settings.map((setting) => [setting.key, initialRow(plan, setting)])),
  );
  const name = formatPlanName(plan.plan);
  const reached = plan.accounts.total;
  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) => ({ ...current, [key]: { ...current[key]!, ...patch } }));

  return (
    <form className="role-form" action={formAction} onSubmit={onSubmit}>
      <input type="hidden" name="plan" value={plan.plan} />
      {/* The revision this form was drawn from. Someone else's change since then is refused
          by the service rather than overwritten. */}
      <input type="hidden" name="expectedRevision" value={plan.revision} />
      <DataTable columns={COLUMNS} caption={`${name} settings`} minWidth={760} scroll={false}>
        {settings.map((setting) => {
          const row = rows[setting.key]!;
          const overridden = Object.prototype.hasOwnProperty.call(plan.overrides, setting.key);
          return (
            <tr key={setting.key}>
              <th scope="row">
                <span className="data-table__primary">
                  {isTrial ? trialLabel(setting.key) : settingLabel(setting.key)}
                </span>
                {overridden && <span className="data-table__secondary">Changed from default</span>}
              </th>
              <td>
                <span className="quiet">
                  {describeDefault(isTrial, setting, plan.defaults[setting.key])}
                </span>
              </td>
              <td>
                <Select
                  id={`plan-${plan.plan}-${setting.key}-mode`}
                  name={`mode:${setting.key}`}
                  aria-label={`How ${isTrial ? trialLabel(setting.key) : settingLabel(setting.key)} is set`}
                  value={row.mode}
                  disabled={pending}
                  onChange={(event) => {
                    const mode = event.target.value as Mode;
                    update(setting.key, {
                      mode,
                      value:
                        mode === "set" && !row.value
                          ? String(plan.defaults[setting.key] ?? "")
                          : row.value,
                    });
                  }}
                >
                  <option value="default">{overridden ? "Reset to default" : "Default"}</option>
                  <option value="set">Set</option>
                  {setting.unlimited_allowed && <option value="unlimited">Unlimited</option>}
                </Select>
              </td>
              <td>
                <ValueControl
                  plan={plan.plan}
                  setting={setting}
                  row={row}
                  disabled={pending}
                  invalid={state.status === "error" && state.field === setting.key}
                  onChange={(value) => update(setting.key, { value })}
                />
              </td>
            </tr>
          );
        })}
      </DataTable>

      <Field
        id={`plan-${plan.plan}-reason`}
        label="Reason"
        hint="Optional, up to 200 characters. Recorded in the audit trail with what changed."
      >
        <Input
          id={`plan-${plan.plan}-reason`}
          name="reason"
          autoComplete="off"
          maxLength={200}
          disabled={pending}
          aria-describedby={`plan-${plan.plan}-reason-hint`}
        />
      </Field>
      <Checkbox
        id={`plan-${plan.plan}-confirm`}
        name="confirm"
        label={
          isTrial
            ? `Apply to the ${formatNumber(reached)} ${reached === 1 ? "account" : "accounts"} on a trial now`
            : `Apply to the ${formatNumber(reached)} ${reached === 1 ? "account" : "accounts"} on ${name} now`
        }
        description="Their desktops and the AI gateway pick it up at their next refresh, with no restart."
        tone="danger"
        required
        disabled={pending}
      />
      {state.message && (
        <Callout
          tone={state.status === "success" ? "success" : "danger"}
          role={state.status === "success" ? "status" : "alert"}
          compact
        >
          {state.message}
        </Callout>
      )}
      <div className="form-actions">
        <Button variant="primary" type="submit" disabled={pending}>
          {pending ? `Saving ${name}…` : `Save ${name}`}
        </Button>
      </div>
    </form>
  );
}

/**
 * One plan's form at a time, the plan chosen above it. Each value is left to the code's
 * default, set, or (where it has one) unlimited; choosing the default on a changed value is
 * how it is reset. The confirmation names how many accounts the save reaches.
 */
export function AdminPlanEditor({
  document,
  action,
}: {
  document: AccountApiAdminPlans;
  action: PlanEditAction;
}) {
  const [selected, setSelected] = useState<string>(document.plans[0]?.plan ?? "free");
  // Held here, outside the form: a save moves the plan's revision, which draws the form again
  // from what the service now says, and the sentence saying what the save did must survive that.
  const [state, formAction, pending, onSubmit] = useKeptFormAction(
    action,
    INITIAL_ADMIN_PLAN_EDIT_STATE,
  );
  const plan =
    selected === TRIAL_KEY
      ? document.trial
      : (document.plans.find((entry) => entry.plan === selected) ?? document.plans[0]);
  if (!plan) return null;
  const isTrial = selected === TRIAL_KEY;
  return (
    <div className="stack">
      <Field id="admin-plan-editor-plan" label="Plan">
        <Select
          id="admin-plan-editor-plan"
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          {document.plans.map((entry) => (
            <option key={entry.plan} value={entry.plan}>
              {formatPlanName(entry.plan)}
            </option>
          ))}
          <option value={TRIAL_KEY}>Trial</option>
        </Select>
      </Field>
      <PlanForm
        // A new plan, or the same plan saved by anyone, starts the form again from what
        // the service now says.
        key={`${plan.plan}-${plan.revision}`}
        plan={plan}
        // The module matrix has its own editor; this form carries the plan's other values.
        settings={isTrial ? TRIAL_SETTINGS : valueSettings(document)}
        isTrial={isTrial}
        state={
          state.plan === undefined || state.plan === plan.plan
            ? state
            : INITIAL_ADMIN_PLAN_EDIT_STATE
        }
        formAction={formAction}
        onSubmit={onSubmit}
        pending={pending}
      />
    </div>
  );
}
