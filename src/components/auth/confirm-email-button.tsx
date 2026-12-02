"use client";

import { useFormStatus } from "react-dom";

import { Spinner } from "@/components/ui/spinner";

/**
 * The one press that confirms an address. Held while it is sent: a second press would spend
 * the token again, be refused, and land on the invalid-link page after a confirmation that
 * worked.
 */
export function ConfirmEmailButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className="auth-submit"
      disabled={pending}
      aria-busy={pending || undefined}
    >
      {pending && <Spinner />}
      <span>{pending ? "Confirming…" : "Confirm my email"}</span>
    </button>
  );
}
