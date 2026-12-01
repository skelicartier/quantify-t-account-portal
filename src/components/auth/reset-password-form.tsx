"use client";

import Link from "@/components/ui/link";
import { startTransition, useActionState, useState } from "react";

import {
  AuthField,
  AuthFormAlert,
  AuthPasswordInput,
  AuthSubmit,
  PasswordRequirement,
  submitWith,
  useAuthForm,
  type FieldCheck,
} from "@/components/auth/auth-form";
import { confirmationMessage, fieldMessage, resetPasswordFieldSchema } from "@/lib/auth/fields";
import { INITIAL_RESET_PASSWORD_STATE, type ResetPasswordAction } from "@/lib/auth/recovery";

type ResetPasswordFormProps = {
  action: ResetPasswordAction;
  token?: string | undefined;
};

type ResetField = "password" | "passwordConfirmation";

const ORDER: readonly ResetField[] = ["password", "passwordConfirmation"];

const CHECKS: Partial<Record<ResetField, FieldCheck<ResetField>>> = {
  password: ({ password }) => fieldMessage(resetPasswordFieldSchema, password),
  passwordConfirmation: ({ password, passwordConfirmation }) =>
    confirmationMessage(password, passwordConfirmation),
};

const INITIAL_VALUES = { password: "", passwordConfirmation: "" };

export function ResetPasswordForm({ action, token }: ResetPasswordFormProps) {
  const [state, dispatch, isPending] = useActionState(action, INITIAL_RESET_PASSWORD_STATE);
  const [attempt, setAttempt] = useState(0);
  const form = useAuthForm<ResetField>({
    initial: INITIAL_VALUES,
    order: ORDER,
    checks: CHECKS,
    serverErrors: state.fieldErrors,
    serverState: state,
  });

  if (state.status === "success") {
    return (
      <div className="auth-done" role="status">
        <h2 className="auth-done__title">Password updated</h2>
        {/* The action's message opens with the same two words as the title. */}
        <p className="auth-done__text">You can now sign in with your new password.</p>
        <Link className="auth-submit" href="/login?notice=password-updated">
          <span>Sign in</span>
        </Link>
      </div>
    );
  }

  const anyFieldError = Object.values(state.fieldErrors).some((list) => list.length > 0);
  const formError = state.status === "error" && !anyFieldError ? state.message : null;

  return (
    <form
      className="auth-form"
      action={dispatch}
      onSubmit={submitWith(form.validateAll, dispatch, isPending, startTransition, () =>
        setAttempt((value) => value + 1),
      )}
      aria-busy={isPending || undefined}
      noValidate
    >
      {token && <input type="hidden" name="token" value={token} />}
      <div className="auth-fields">
        <AuthField
          id="reset-password"
          label="New password"
          error={form.errors.password}
          hint={<PasswordRequirement password={form.values.password} />}
        >
          <AuthPasswordInput
            {...form.field("password", "reset-password", { hint: true })}
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
            readOnly={isPending}
          />
        </AuthField>

        <AuthField
          id="reset-password-confirmation"
          label="Confirm new password"
          error={form.errors.passwordConfirmation}
        >
          <AuthPasswordInput
            {...form.field("passwordConfirmation", "reset-password-confirmation")}
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
            readOnly={isPending}
          />
        </AuthField>
      </div>

      {formError && <AuthFormAlert key={attempt}>{formError}</AuthFormAlert>}
      <AuthSubmit pending={isPending} label="Update password" pendingLabel="Updating password…" />
    </form>
  );
}
