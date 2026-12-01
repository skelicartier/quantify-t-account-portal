"use client";

import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field, Select } from "@/components/ui/field";
import { INITIAL_ADMIN_PLAN_EDIT_STATE, type AdminPlanEditState } from "@/lib/admin/plans";
import { useKeptFormAction } from "@/lib/forms/kept-form";

type Action = (state: AdminPlanEditState, formData: FormData) => Promise<AdminPlanEditState>;

type Choice = { value: string; label: string; line: string };

/**
 * One of the Owner's sign-up settings: a choice, one line saying what each choice does, and
 * its own save, sent with the trial's edit at the trial's revision.
 */
export function AdminTrialSetting({
  id,
  name,
  label,
  choices,
  value,
  revision,
  action,
}: {
  id: string;
  name: string;
  label: string;
  choices: readonly Choice[];
  value: string;
  revision: number;
  action: Action;
}) {
  const [state, formAction, , onSubmit] = useKeptFormAction(action, INITIAL_ADMIN_PLAN_EDIT_STATE);
  const error = state.status === "error" && state.field === name ? state.message : null;
  return (
    <form className="form trial-setting" action={formAction} onSubmit={onSubmit} aria-label={label}>
      <input type="hidden" name="expectedRevision" value={revision} />
      <Field id={id} label={label} error={error}>
        <Select id={id} name={name} defaultValue={value} invalid={Boolean(error)}>
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </Select>
      </Field>
      <ul className="trial-setting__lines">
        {choices.map((choice) => (
          <li key={choice.value}>{choice.line}</li>
        ))}
      </ul>
      {state.message && !error && (
        <Callout
          tone={
            state.status === "success"
              ? "success"
              : state.status === "conflict"
                ? "attention"
                : "danger"
          }
          role={state.status === "success" ? "status" : "alert"}
          compact
        >
          {state.message}
        </Callout>
      )}
      <div className="form-actions">
        <Button type="submit" variant="primary">
          {`Save ${label.toLowerCase()}`}
        </Button>
      </div>
    </form>
  );
}

export const SIGNUP_APPROVAL_CHOICES: readonly Choice[] = [
  {
    value: "automatic",
    label: "Automatic",
    line: "Automatic: a new account is admitted when its email address is confirmed, and can buy at once.",
  },
  {
    value: "manual",
    label: "Manual",
    line: "Manual: each new account waits for staff to admit it before it can buy.",
  },
];

export const TRIAL_ON_SIGNUP_CHOICES: readonly Choice[] = [
  {
    value: "off",
    label: "Off",
    line: "Off: nobody gets a trial unless you give one from their page.",
  },
  {
    value: "on",
    label: "On",
    line: "On: every newly approved account starts its trial, once per email address.",
  },
];
