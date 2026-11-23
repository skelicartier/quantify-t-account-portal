import { startTransition, useState, type FormEvent } from "react";

/*
 * React 19 resets a form after every function action, whether it succeeded or was refused, and
 * an uncontrolled field then goes back to its default. On a refused submit that wipes what the
 * person typed while the message beside it still describes it. The two helpers below are the
 * two ways these forms keep it.
 */

/**
 * For a form that edits what is already stored (profile, preferences, a rename): submit without
 * the reset, so every field keeps what the person typed, selects included. After a save those
 * values are the stored ones. The form keeps `action={formAction}` as well, so it still posts
 * before the page has hydrated.
 */
export function submitWithoutReset(formAction: (data: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  };
}

/**
 * For a form that creates something (a broker connection, a portfolio): the reset after a
 * success is wanted, so it stays. The named fields' submitted values become their defaults
 * while the last submit was refused, and the reset restores them; any field not named (a
 * credential) is cleared either way. Only text fields can be kept this way: React does not
 * update an uncontrolled select's default after it mounts.
 */
export function useValuesKeptOnError(names: readonly string[], refused: boolean) {
  const [submitted, setSubmitted] = useState<Readonly<Record<string, string>>>({});
  return {
    onSubmit(event: FormEvent<HTMLFormElement>) {
      const data = new FormData(event.currentTarget);
      const values: Record<string, string> = {};
      for (const name of names) {
        const value = data.get(name);
        if (typeof value === "string") values[name] = value;
      }
      setSubmitted(values);
    },
    kept(name: string): string | undefined {
      return refused ? submitted[name] : undefined;
    },
  };
}
