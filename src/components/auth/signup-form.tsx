"use client";

import Link from "@/components/ui/link";
import { startTransition, useActionState, useState } from "react";

import {
  AuthField,
  AuthFieldStatus,
  AuthFormAlert,
  AuthInput,
  AuthPasswordInput,
  AuthSubmit,
  PasswordRequirement,
  submitWith,
  useAuthForm,
  type FieldCheck,
} from "@/components/auth/auth-form";
import { TurnstileField } from "@/components/auth/turnstile-field";
import { Callout } from "@/components/ui/callout";
import { ACCESS_MESSAGES, ACCESS_TITLES } from "@/lib/account/access";
import { LEGAL_CONSENT_FIELD_NAME, PRIVACY_URL, TERMS_URL } from "@/lib/auth/consent";
import {
  CONSENT_REQUIRED_MESSAGE,
  emailFieldSchema,
  fieldMessage,
  fullNameFieldSchema,
  signupPasswordFieldSchema,
} from "@/lib/auth/fields";
import { planIntentEntries, withPlanIntent, type PlanIntent } from "@/lib/auth/plan-intent";
import { INITIAL_SIGNUP_STATE, type SignupAction } from "@/lib/auth/signup";

type SignupFormProps = {
  action: SignupAction;
  turnstileSiteKey: string;
  /** A desktop handoff to return to once the email is confirmed and the visitor signs in. */
  nextPath?: string | undefined;
  /** The plan chosen on the website, carried to sign-in and through email confirmation. */
  intent?: PlanIntent | null | undefined;
};

type SignupField = "fullName" | "email" | "password" | "legalConsent";

const ORDER: readonly SignupField[] = ["fullName", "email", "password", "legalConsent"];

const CHECKS: Partial<Record<SignupField, FieldCheck<SignupField>>> = {
  fullName: ({ fullName }) => fieldMessage(fullNameFieldSchema, fullName),
  email: ({ email }) => fieldMessage(emailFieldSchema, email),
  password: ({ password }) => fieldMessage(signupPasswordFieldSchema, password),
  legalConsent: ({ legalConsent }) => (legalConsent === "on" ? null : CONSENT_REQUIRED_MESSAGE),
};

const INITIAL_VALUES = { fullName: "", email: "", password: "", legalConsent: "" };

export function SignupForm({ action, turnstileSiteKey, nextPath, intent }: SignupFormProps) {
  const [state, dispatch, isPending] = useActionState(action, INITIAL_SIGNUP_STATE);
  const [attempt, setAttempt] = useState(0);
  const form = useAuthForm<SignupField>({
    initial: INITIAL_VALUES,
    order: ORDER,
    checks: CHECKS,
    serverErrors: state.fieldErrors,
    serverState: state,
  });

  const signInHref = withPlanIntent("/login", intent ?? null, nextPath ? [["next", nextPath]] : []);

  if (state.status === "accepted") {
    const carriesOn = Boolean(nextPath || intent);
    return (
      <div className="auth-done" role="status">
        <h2 className="auth-done__title">Check your email</h2>
        <p className="auth-done__text">
          We sent a confirmation link to{" "}
          <strong className="auth-done__email">{form.values.email.trim()}</strong>.{" "}
          {carriesOn
            ? "Open it in this browser to confirm your address and carry on where you left off."
            : "Open it to confirm your address, then sign in."}
        </p>
        {/* Every new account is pending until its address is confirmed; with sign-up approval
            automatic (the default) confirming is what admits it, so "under review" would be
            untrue here. In manual mode the welcome page says the account is waiting, after
            sign-in, from the service's own answer. */}
        {state.access === "declined" && (
          <Callout tone="attention" title={ACCESS_TITLES[state.access]}>
            {ACCESS_MESSAGES[state.access]}
          </Callout>
        )}
        <p className="auth-done__fine">
          Nothing after a few minutes? Check your spam folder, or{" "}
          <Link href={signInHref}>sign in</Link> to send a new link.
        </p>
      </div>
    );
  }

  const { errors, values } = form;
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
      {nextPath && <input type="hidden" name="next" value={nextPath} />}
      {planIntentEntries(intent ?? null).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      <div className="auth-fields">
        <AuthField id="signup-name" label="Full name" note="Optional" error={errors.fullName}>
          <AuthInput
            {...form.field("fullName", "signup-name")}
            type="text"
            autoComplete="name"
            maxLength={160}
            readOnly={isPending}
          />
        </AuthField>

        <AuthField id="signup-email" label="Email address" error={errors.email}>
          <AuthInput
            {...form.field("email", "signup-email")}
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
          id="signup-password"
          label="Password"
          error={errors.password}
          hint={<PasswordRequirement password={values.password} />}
        >
          <AuthPasswordInput
            {...form.field("password", "signup-password", { hint: true })}
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
            readOnly={isPending}
          />
        </AuthField>
      </div>

      <div className="auth-consent" data-invalid={errors.legalConsent ? "true" : undefined}>
        <input
          {...form.checkbox("legalConsent", "legal-consent")}
          name={LEGAL_CONSENT_FIELD_NAME}
          required
        />
        <label className="auth-consent__label" htmlFor="legal-consent">
          I agree to the{" "}
          <a href={TERMS_URL} target="_blank" rel="noreferrer">
            Terms of Service
          </a>{" "}
          and{" "}
          <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
            Privacy Policy
          </a>
          .
        </label>
        <AuthFieldStatus id="legal-consent" error={errors.legalConsent} />
      </div>

      <TurnstileField siteKey={turnstileSiteKey} error={challengeError} disabled={isPending} />

      {state.status === "exists" && (
        <AuthFormAlert key={attempt} tone="notice">
          {state.message} <Link href={signInHref}>Sign in</Link>
          {" or "}
          <Link href="/forgot-password">reset your password</Link>.
        </AuthFormAlert>
      )}
      {formError && <AuthFormAlert key={attempt}>{formError}</AuthFormAlert>}

      <AuthSubmit pending={isPending} label="Create account" pendingLabel="Creating account…" />
    </form>
  );
}
