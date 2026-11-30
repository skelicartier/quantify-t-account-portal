"use client";

import { useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field, Input, describedBy } from "@/components/ui/field";
import { COUPON_CODE_MAX_LENGTH } from "@/lib/account/billing";

type BillingCouponProps = {
  /** The code in use and what it takes off, or null when none is. */
  applied: { code: string; terms: string } | null;
  /** Said under an applied code: why it does not change the prices shown just now. */
  note: string | null;
  /** Said at the field: why the last code typed was not applied. */
  error: string | null;
  pending: boolean;
  disabled: boolean;
  onApply: (code: string) => void;
  onRemove: () => void;
};

/**
 * "Add a discount code", beside the plan cards.
 *
 * Closed until asked for, so the page reads as it did for everyone without a code. A code is
 * checked by the service before anything else happens, and the cards then show what each plan
 * costs with it; removing it puts the cards back. What a code does is the service's answer,
 * said by the cards, never worked out here.
 */
export function BillingCoupon({
  applied,
  note,
  error,
  pending,
  disabled,
  onApply,
  onRemove,
}: BillingCouponProps) {
  const id = useId();
  const fieldId = `${id}-code`;
  const [open, setOpen] = useState(false);
  const hint = "Letters, digits and dashes, as you were given it.";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get("coupon");
    onApply(typeof code === "string" ? code : "");
  }

  if (applied) {
    return (
      <div className="stack stack--tight" role="group" aria-label="Discount code">
        <div className="form-actions">
          <p>
            <code className="mono">{applied.code}</code> applied: {applied.terms}
          </p>
          <Button variant="ghost" size="small" onClick={onRemove} disabled={disabled || pending}>
            Remove code
          </Button>
        </div>
        {note && <p className="quiet">{note}</p>}
      </div>
    );
  }

  return (
    <details
      className="disclosure"
      open={open || Boolean(error)}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Add a discount code</summary>
      <form className="form" onSubmit={submit}>
        <Field id={fieldId} label="Discount code" hint={hint} error={error ?? undefined}>
          <Input
            id={fieldId}
            name="coupon"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={COUPON_CODE_MAX_LENGTH}
            invalid={Boolean(error)}
            aria-describedby={describedBy(fieldId, { hint, error })}
            disabled={disabled}
          />
        </Field>
        <div className="form-actions">
          <Button type="submit" disabled={disabled || pending} busy={pending}>
            Apply
          </Button>
        </div>
      </form>
    </details>
  );
}
