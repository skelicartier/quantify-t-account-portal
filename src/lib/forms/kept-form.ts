"use client";

import { useActionState, useTransition, type FormEvent } from "react";

/**
 * A form action that leaves what was typed in place.
 *
 * React 19 resets a form whose `action` is a function as soon as the action settles, and a
 * refusal is a settled action: every uncontrolled field went back to its default, so one wrong
 * value cost the Owner everything else he had typed. Here the submit handler sends the form's
 * own data inside a transition, so React has no form action of its own to reset; the `action`
 * stays on the form for a browser that has not run this script yet.
 *
 *   const [state, formAction, pending, onSubmit] = useKeptFormAction(action, INITIAL);
 *   <form action={formAction} onSubmit={onSubmit}>
 */
export function useKeptFormAction<State>(
  action: (state: Awaited<State>, formData: FormData) => State | Promise<State>,
  initial: Awaited<State>,
): [
  state: Awaited<State>,
  formAction: (formData: FormData) => void,
  pending: boolean,
  onSubmit: (event: FormEvent<HTMLFormElement>) => void,
] {
  const [state, formAction, actionPending] = useActionState(action, initial);
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(
      event.currentTarget,
      submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement
        ? submitter
        : undefined,
    );
    startTransition(() => formAction(formData));
  };
  return [state, formAction, pending, onSubmit];
}
