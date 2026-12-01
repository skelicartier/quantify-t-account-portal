"use client";

import { Check, CircleAlert } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";

import { Spinner } from "@/components/ui/spinner";
import { passwordRequirement } from "@/lib/auth/fields";

/**
 * The form kit behind the sign-in, sign-up and recovery pages.
 *
 * WHY THE FIELDS ARE CONTROLLED AND THE FORM IS SENT BY HAND. React 19 resets a form whose
 * `action` is a function as soon as that action settles, which puts every uncontrolled input
 * back to its default: empty. The action returning an error is still a settled action, so a
 * sign-up that failed on one field came back with every field wiped. Here each value lives in
 * state, and the submit handler sends the form itself, inside a transition, so React has no
 * form action to reset. The `action` attribute stays on the form for a browser that has not
 * run this script yet.
 *
 * How errors behave:
 * - a field is checked as the person leaves it, only once they have typed in it;
 * - a field showing an error is re-checked as they type, so the error leaves as soon as the
 *   value is right, and no new one appears mid-word;
 * - on submit every field is checked, nothing is sent while one is wrong, and focus moves to
 *   the first wrong field;
 * - an error the server finds on a field is shown on that field, with focus moved to it;
 * - an error about the whole form (a refusal, the service being down) is one line above the
 *   button, announced as an alert.
 */

export type FieldValues<F extends string> = Record<F, string>;
export type FieldCheck<F extends string> = (values: FieldValues<F>) => string | null;
type FieldErrors<F extends string> = Partial<Record<F, string>>;

type FocusTarget = HTMLInputElement | null;

export function describedByIds(
  id: string,
  options: { error?: boolean | undefined; hint?: boolean | undefined },
) {
  const ids: string[] = [];
  if (options.error) ids.push(`${id}-error`);
  if (options.hint) ids.push(`${id}-hint`);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function firstServerErrors<F extends string>(
  order: readonly F[],
  serverErrors: Partial<Record<F, readonly string[]>>,
): FieldErrors<F> {
  const errors: FieldErrors<F> = {};
  for (const name of order) {
    const message = serverErrors[name]?.[0];
    if (message) errors[name] = message;
  }
  return errors;
}

export function useAuthForm<F extends string>({
  initial,
  order,
  checks,
  serverErrors,
  serverState,
}: {
  initial: FieldValues<F>;
  /** The fields in the order they appear, which is the order focus looks for a wrong one. */
  order: readonly F[];
  checks: Partial<Record<F, FieldCheck<F>>>;
  /** The field errors of the action's latest answer. */
  serverErrors: Partial<Record<F, readonly string[]>>;
  /** The action's latest answer itself: a new object means a new answer to show. */
  serverState: unknown;
}) {
  const [values, setValues] = useState<FieldValues<F>>(initial);
  const [typed, setTyped] = useState<Partial<Record<F, true>>>({});
  const [errors, setErrors] = useState<FieldErrors<F>>({});
  const [answered, setAnswered] = useState<unknown>(serverState);
  const elements = useRef<Partial<Record<F, FocusTarget>>>({});

  // A new answer from the server replaces what the browser had said about the fields. Done
  // while rendering, the way React asks for state that follows a prop, so the answer and its
  // errors are drawn together.
  if (answered !== serverState) {
    setAnswered(serverState);
    setErrors(firstServerErrors(order, serverErrors));
  }

  // Focus follows the answer: to the first field the server marked, if any.
  useEffect(() => {
    const first = order.find((name) => serverErrors[name]?.[0]);
    if (first) elements.current[first]?.focus();
    // Only a new answer moves focus; typing in the fields must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverState]);

  const check = useCallback(
    (name: F, next: FieldValues<F>): string | null => checks[name]?.(next) ?? null,
    [checks],
  );

  const setValue = useCallback(
    (name: F, value: string) => {
      const next = { ...values, [name]: value };
      setValues(next);
      setErrors((shown) => {
        let changed = false;
        const updated: FieldErrors<F> = { ...shown };
        for (const field of Object.keys(shown) as F[]) {
          if (!shown[field]) continue;
          // A field with no browser check (an error only the server can find) clears once it
          // is edited; one with a check is re-checked against the new values.
          const message = checks[field]
            ? check(field, next)
            : field === name
              ? null
              : (shown[field] ?? null);
          if (message !== shown[field]) {
            changed = true;
            if (message) updated[field] = message;
            else delete updated[field];
          }
        }
        return changed ? updated : shown;
      });
      setTyped((previous) => (previous[name] ? previous : { ...previous, [name]: true }));
    },
    [check, checks, values],
  );

  const checkLeft = useCallback(
    (name: F) => {
      if (!typed[name]) return;
      const message = check(name, values);
      setErrors((shown) => {
        if ((shown[name] ?? null) === message) return shown;
        const updated: FieldErrors<F> = { ...shown };
        if (message) updated[name] = message;
        else delete updated[name];
        return updated;
      });
    },
    [check, typed, values],
  );

  // A field left by pressing something else (the button, the box, a link) is checked only
  // once that press is over. Checked at once, its error would push everything under it down
  // between the press and the release, and the click would land on empty space: the person
  // presses Create account and nothing happens.
  const pointerDown = useRef(false);
  const leftDuringPress = useRef<F[]>([]);
  const latestCheckLeft = useRef(checkLeft);
  useEffect(() => {
    latestCheckLeft.current = checkLeft;
  });
  useEffect(() => {
    const press = () => {
      pointerDown.current = true;
    };
    const release = () => {
      pointerDown.current = false;
      // After the click this release belongs to has been handled.
      window.setTimeout(() => {
        const names = leftDuringPress.current;
        leftDuringPress.current = [];
        for (const name of names) latestCheckLeft.current(name);
      }, 0);
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
    };
  }, []);

  const leave = useCallback(
    (name: F) => {
      if (pointerDown.current) {
        if (!leftDuringPress.current.includes(name)) leftDuringPress.current.push(name);
        return;
      }
      checkLeft(name);
    },
    [checkLeft],
  );

  /** Checks every field; marks the wrong ones and focuses the first. True when all pass. */
  const validateAll = useCallback((): boolean => {
    const found: FieldErrors<F> = {};
    for (const name of order) {
      const message = check(name, values);
      if (message) found[name] = message;
    }
    setErrors(found);
    const first = order.find((name) => found[name]);
    if (first) {
      elements.current[first]?.focus();
      return false;
    }
    return true;
  }, [check, order, values]);

  /** Props for a text-like input bound to `name`. */
  const field = useCallback(
    (name: F, id: string, options: { hint?: boolean } = {}) => ({
      id,
      name,
      value: values[name],
      onChange: (event: ChangeEvent<HTMLInputElement>) => setValue(name, event.target.value),
      onBlur: () => leave(name),
      ref: (element: FocusTarget) => {
        elements.current[name] = element;
      },
      "aria-invalid": errors[name] ? (true as const) : undefined,
      "aria-describedby": describedByIds(id, { error: Boolean(errors[name]), hint: options.hint }),
    }),
    [errors, leave, setValue, values],
  );

  /** Props for a checkbox bound to `name`; its value is "on" when ticked. */
  const checkbox = useCallback(
    (name: F, id: string) => ({
      id,
      name,
      type: "checkbox" as const,
      checked: values[name] === "on",
      onChange: (event: ChangeEvent<HTMLInputElement>) =>
        setValue(name, event.target.checked ? "on" : ""),
      ref: (element: FocusTarget) => {
        elements.current[name] = element;
      },
      "aria-invalid": errors[name] ? (true as const) : undefined,
      "aria-describedby": describedByIds(id, { error: Boolean(errors[name]) }),
    }),
    [errors, setValue, values],
  );

  return { values, errors, field, checkbox, validateAll };
}

/**
 * The submit handler every auth form uses: nothing is sent while a submission is in flight
 * or while a field is wrong; otherwise the form's own data goes to the action inside a
 * transition, so React never resets the form behind the person's back.
 */
export function submitWith(
  validateAll: () => boolean,
  dispatch: (formData: FormData) => void,
  isPending: boolean,
  startTransition: (callback: () => void) => void,
  onSent?: () => void,
) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    if (!validateAll()) return;
    const formData = new FormData(event.currentTarget);
    onSent?.();
    startTransition(() => dispatch(formData));
  };
}

type AuthFieldProps = {
  id: string;
  label: string;
  note?: ReactNode;
  /** A control on the label row, such as "Forgot password?". */
  assist?: ReactNode;
  error?: string | undefined;
  hint?: ReactNode;
  children: ReactNode;
};

/**
 * One cell of the joined field panel: the label inside the cell, the control under it, a
 * hint and an error under that. The error is a polite live region, so it is read out when
 * it appears as somebody leaves the field, and linked to the control so it is read again
 * with the label whenever the control is focused.
 */
export function AuthField({ id, label, note, assist, error, hint, children }: AuthFieldProps) {
  return (
    <div className="auth-field" data-invalid={error ? "true" : undefined}>
      <div className="auth-field__top">
        <label className="auth-field__label" htmlFor={id}>
          {label}
        </label>
        {note && <span className="auth-field__note">{note}</span>}
      </div>
      {children}
      {/* Drawn on the label row, but after the control in the tab order. */}
      {assist}
      {hint && (
        <div className="auth-field__hint" id={`${id}-hint`}>
          {hint}
        </div>
      )}
      <AuthFieldStatus id={id} error={error} />
    </div>
  );
}

/**
 * The sentence under a wrong control, in a polite live region that is always there, so the
 * sentence is read out when it appears rather than only when the control is next focused.
 * Its id is the one `describedByIds` links the control to.
 */
export function AuthFieldStatus({ id, error }: { id: string; error?: string | undefined }) {
  return (
    <div className="auth-field__status" aria-live="polite">
      {error && (
        <p className="auth-field__error" id={`${id}-error`}>
          <CircleAlert aria-hidden="true" size={13} strokeWidth={2} />
          {error}
        </p>
      )}
    </div>
  );
}

type AuthInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "ref"> & {
  ref?: ((element: HTMLInputElement | null) => void) | undefined;
};

export function AuthInput({ className, ...rest }: AuthInputProps) {
  return <input className={["auth-input", className ?? ""].filter(Boolean).join(" ")} {...rest} />;
}

/** A password input with a Show/Hide switch, so the password is typed once and checked by eye. */
export function AuthPasswordInput({ id, ...rest }: AuthInputProps & { id: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="auth-input-row">
      <AuthInput id={id} {...rest} type={shown ? "text" : "password"} />
      <button
        type="button"
        className="auth-reveal"
        aria-controls={id}
        aria-pressed={shown}
        aria-label={shown ? "Hide password" : "Show password"}
        onClick={() => setShown((value) => !value)}
      >
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}

/**
 * The live requirement under a new password: a hairline that fills towards the minimum
 * length and a few words that count up to it. Quiet until the person types; never red,
 * because an unfinished password is not a mistake.
 */
export function PasswordRequirement({ password }: { password: string }) {
  const requirement = passwordRequirement(password);
  const state = requirement.tooLong ? "over" : requirement.met ? "met" : "pending";
  return (
    <span className="auth-requirement" data-state={state}>
      <span className="auth-requirement__text">
        {requirement.met && <Check aria-hidden="true" size={12} strokeWidth={2.5} />}
        {requirement.text}
      </span>
      <span className="auth-requirement__meter" aria-hidden="true">
        <span style={{ transform: `scaleX(${requirement.progress})` }} />
      </span>
    </span>
  );
}

/**
 * The one line above the button about the whole form. An error by default; `notice` for an
 * answer that is not a mistake, such as an address that already has an account.
 */
export function AuthFormAlert({
  tone = "error",
  children,
}: {
  tone?: "error" | "notice";
  children: ReactNode;
}) {
  return (
    <div className="auth-alert" data-tone={tone} role="alert">
      <CircleAlert aria-hidden="true" size={14} strokeWidth={2} />
      <p>{children}</p>
    </div>
  );
}

/** The single primary action, with its pending state said in words and by the spinner. */
export function AuthSubmit({
  pending,
  label,
  pendingLabel,
}: {
  pending: boolean;
  label: string;
  pendingLabel: string;
}) {
  return (
    <button
      type="submit"
      className="auth-submit"
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
    >
      {pending && <Spinner />}
      <span>{pending ? pendingLabel : label}</span>
    </button>
  );
}
