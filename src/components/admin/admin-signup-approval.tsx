"use client";

import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field, Select } from "@/components/ui/field";
import { INITIAL_ADMIN_PLAN_EDIT_STATE, type AdminPlanEditState } from "@/lib/admin/plans";
import { useKeptFormAction } from "@/lib/forms/kept-form";

type Action = (state: AdminPlanEditState, formData: FormData) => Promise<AdminPlanEditState>;

/**
 * Sign-up approval, the Owner's switch: staff admit each new account (manual), or the system
 * admits it when its email address is confirmed and its trial starts then (automatic). With it
 * on automatic the website's Buy link leads straight on to the plans and the payment.
 */
export function AdminSignupApproval({
  value,
  revision,
  action,
}: {
  value: string;
  revision: number;
  action: Action;
}) {
  const [state, formAction, , onSubmit] = useKeptFormAction(action, INITIAL_ADMIN_PLAN_EDIT_STATE);
  const error = state.status === "error" && state.field === "signupApproval" ? state.message : null;
  return (
    <form
      className="form signup-approval"
      action={formAction}
      onSubmit={onSubmit}
      aria-label="Sign-up approval"
    >
      <input type="hidden" name="expectedRevision" value={revision} />
      <Field
        id="admin-signup-approval"
        label="Sign-up approval"
        hint="Automatic admits a new account when its email address is confirmed, and starts its trial; manual waits for staff."
        error={error}
      >
        <Select
          id="admin-signup-approval"
          name="signupApproval"
          defaultValue={value}
          invalid={Boolean(error)}
        >
          <option value="manual">Manual: staff admit each account</option>
          <option value="automatic">Automatic: admitted when the email is confirmed</option>
        </Select>
      </Field>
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
          Save sign-up approval
        </Button>
      </div>
    </form>
  );
}
