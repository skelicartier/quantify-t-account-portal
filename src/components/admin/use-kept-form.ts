"use client";

import { startTransition, useState, type FormEvent } from "react";

type KeptForm = {
  /**
   * Put on the `<form>`: it changes after a success, which remounts the fields empty. Two
   * kept forms side by side in one parent need a prefix each, or their keys collide.
   */
  key: number;
  /** Put on the `<form>` beside `action`. */
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

/**
 * Send a form to its action without React's automatic reset.
 *
 * React 19 calls `form.reset()` after every function action, whether the action succeeded
 * or refused. On a refusal that empties every uncontrolled field, so the text the error is
 * about is gone; and it puts a controlled select or checkbox back to its default option
 * while the state behind it keeps the operator's choice, so the label, the hint and the
 * button describe one thing and the next press sends another.
 *
 * `onSubmit` prevents the browser's submit and starts the action in a transition of its
 * own. React sees a prevented submit with a transition already under way and only tracks
 * the pending state; it does not reset. The form keeps its `action` prop, so a submit
 * made before the page has hydrated still posts the action the usual way.
 *
 * A success is the one time the fields should clear. The hook notices a new success state
 * during render (against the previous state, not in an effect, so a second success clears
 * again), changes `key` so the form remounts with its fields at their defaults, and calls
 * `onSuccess` so the state that mirrors a field can go back at the same moment.
 * `prepare` may add to what is sent, just before it goes.
 */
export function useKeptForm<State extends { status: string }>(
  state: State,
  dispatch: (formData: FormData) => void,
  options: {
    onSuccess?: (state: State) => void;
    prepare?: (formData: FormData) => void;
  } = {},
): KeptForm {
  const { onSuccess, prepare } = options;
  const [seen, setSeen] = useState(state);
  const [generation, setGeneration] = useState(0);
  if (seen !== state) {
    setSeen(state);
    if (state.status === "success") {
      setGeneration((value) => value + 1);
      onSuccess?.(state);
    }
  }

  return {
    key: generation,
    onSubmit: (event) => {
      event.preventDefault();
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const formData = new FormData(event.currentTarget, submitter);
      prepare?.(formData);
      startTransition(() => dispatch(formData));
    },
  };
}
