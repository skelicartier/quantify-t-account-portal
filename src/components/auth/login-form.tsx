"use client";

import Link from "@/components/ui/link";
import { startTransition, useActionState, useState } from "react";

import {
  AuthField,
  AuthFormAlert,
  AuthInput,
  AuthPasswordInput,
  AuthSubmit,
  submitWith,
  useAuthForm,
  type FieldCheck,
} from "@/components/auth/auth-form";
import { TurnstileField } from "@/components/auth/turnstile-field";
import { emailFieldSchema, fieldMessage, loginPasswordFieldSchema } from "@/lib/auth/fields";
import {
  INITIAL_LOGIN_CHALLENGE_STATE,
  INITIAL_LOGIN_STATE,
  type LoginAction,
  type LoginChallengeAction,
} from "@/lib/auth/login";
import { TOTP_CODE_LENGTH } from "@/lib/auth/security-input";

type LoginFormProps = {
  action: LoginAction;
  challengeAction: LoginChallengeAction;
  nextPath: string;
  turnstileSiteKey: string;
};

type LoginField = "email" | "password";

const ORDER: readonly LoginField[] = ["email", "password"];

const CHECKS: Partial<Record<LoginField, FieldCheck<LoginField>>> = {
  email: ({ email }) => fieldMessage(emailFieldSchema, email),
  password: ({ password }) => fieldMessage(loginPasswordFieldSchema, password),
};

const INITIAL_VALUES = { email: "", password: "" };

type ChallengeField = "code";
const CHALLENGE_ORDER: readonly ChallengeField[] = ["code"];
const CHALLENGE_CHECKS: Partial<Record<ChallengeField, FieldCheck<ChallengeField>>> = {};

function LoginChallengeForm({
  action,
  nextPath,
  prompt,
}: {
  action: LoginChallengeAction;
  nextPath: string;
  prompt: string | null;
}) {
  const [state, dispatch, isPending] = useActionState(action, INITIAL_LOGIN_CHALLENGE_STATE);
  const [attempt, setAttempt] = useState(0);
  const form = useAuthForm<ChallengeField>({
    initial: { code: "" },
    order: CHALLENGE_ORDER,
    checks: CHALLENGE_CHECKS,
    serverErrors: state.fieldErrors,
    serverState: state,
  });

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
      <h2 className="auth-form__step">Enter your authenticator code</h2>
      <input type="hidden" name="next" value={nextPath} />
      <div className="auth-fields">
        <AuthField
          id="login-totp-code"
          label="Authenticator code"
          hint={prompt}
          error={form.errors.code}
        >
          <AuthInput
            {...form.field("code", "login-totp-code", { hint: Boolean(prompt) })}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern={`\\d{${TOTP_CODE_LENGTH}}`}
            maxLength={TOTP_CODE_LENGTH}
            autoFocus
            required
            readOnly={isPending}
          />
        </AuthField>
      </div>
      {state.message && <AuthFormAlert key={attempt}>{state.message}</AuthFormAlert>}
      <AuthSubmit pending={isPending} label="Verify and continue" pendingLabel="Verifying code…" />
    </form>
  );
}

export function LoginForm({ action, challengeAction, nextPath, turnstileSiteKey }: LoginFormProps) {
  const [state, dispatch, isPending] = useActionState(action, INITIAL_LOGIN_STATE);
  const [attempt, setAttempt] = useState(0);
  const form = useAuthForm<LoginField>({
    initial: INITIAL_VALUES,
    order: ORDER,
    checks: CHECKS,
    serverErrors: state.fieldErrors,
    serverState: state,
  });

  // The password was accepted but the session still owes a second factor, so the
  // credential form is replaced rather than supplemented: there is nothing left to
  // re-submit, and re-posting the password would start a fresh sign-in.
  if (state.status === "mfa-required") {
    return (
      <LoginChallengeForm action={challengeAction} nextPath={nextPath} prompt={state.message} />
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
      <input type="hidden" name="next" value={nextPath} />
      <div className="auth-fields">
        <AuthField id="email" label="Email address" error={form.errors.email}>
          <AuthInput
            {...form.field("email", "email")}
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
        <AuthField
          id="password"
          label="Password"
          error={form.errors.password}
          assist={
            <Link className="auth-field__assist" href="/forgot-password">
              Forgot password?
            </Link>
          }
        >
          <AuthPasswordInput
            {...form.field("password", "password")}
            autoComplete="current-password"
            maxLength={1_024}
            required
            readOnly={isPending}
          />
        </AuthField>
      </div>
      <TurnstileField siteKey={turnstileSiteKey} error={challengeError} disabled={isPending} />
      {formError && <AuthFormAlert key={attempt}>{formError}</AuthFormAlert>}
      <AuthSubmit pending={isPending} label="Sign in" pendingLabel="Signing in…" />
    </form>
  );
}
