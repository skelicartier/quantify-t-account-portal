"use client";

import { startTransition, useActionState, useState } from "react";

import {
  AuthField,
  AuthFormAlert,
  AuthInput,
  AuthSubmit,
  submitWith,
  useAuthForm,
  type FieldCheck,
} from "@/components/auth/auth-form";
import { TurnstileField } from "@/components/auth/turnstile-field";
import { emailFieldSchema, fieldMessage } from "@/lib/auth/fields";
import { INITIAL_RECOVERY_REQUEST_STATE, type RecoveryRequestAction } from "@/lib/auth/recovery";

type RecoveryRequestFormProps = {
  action: RecoveryRequestAction;
  turnstileSiteKey: string;
};

type RecoveryField = "email";

const ORDER: readonly RecoveryField[] = ["email"];

const CHECKS: Partial<Record<RecoveryField, FieldCheck<RecoveryField>>> = {
  email: ({ email }) => fieldMessage(emailFieldSchema, email),
};

export function RecoveryRequestForm({ action, turnstileSiteKey }: RecoveryRequestFormProps) {
  const [state, dispatch, isPending] = useActionState(action, INITIAL_RECOVERY_REQUEST_STATE);
  const [attempt, setAttempt] = useState(0);
  const form = useAuthForm<RecoveryField>({
    initial: { email: "" },
    order: ORDER,
    checks: CHECKS,
    serverErrors: state.fieldErrors,
    serverState: state,
  });

  if (state.status === "accepted") {
    return (
      <div className="auth-done" role="status">
        <h2 className="auth-done__title">Check your email</h2>
        <p className="auth-done__text">{state.message}</p>
        <p className="auth-done__fine">
          The link works once and expires after an hour. Nothing arrived? Check your spam folder.
        </p>
      </div>
    );
  }

  const challengeError = state.fieldErrors.challenge[0];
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
      <div className="auth-fields">
        <AuthField id="recovery-email" label="Email address" error={form.errors.email}>
          <AuthInput
            {...form.field("email", "recovery-email")}
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="name@company.com"
            maxLength={254}
            required
            readOnly={isPending}
          />
        </AuthField>
      </div>

      <TurnstileField siteKey={turnstileSiteKey} error={challengeError} disabled={isPending} />
      {formError && <AuthFormAlert key={attempt}>{formError}</AuthFormAlert>}
      <AuthSubmit
        pending={isPending}
        label="Send recovery link"
        pendingLabel="Sending recovery link…"
      />
    </form>
  );
}
