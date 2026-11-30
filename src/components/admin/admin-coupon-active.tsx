"use client";

import { useActionState, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, describedBy } from "@/components/ui/field";
import { INITIAL_ADMIN_COUPON_STATE, type AdminCouponActionState } from "@/lib/admin/coupons";

type ActiveAction = (
  state: AdminCouponActionState,
  formData: FormData,
) => Promise<AdminCouponActionState>;

type AdminCouponActiveProps = {
  code: string;
  version: number;
  active: boolean;
  action: ActiveAction;
};

/**
 * Turning a code off, after the code is typed out, or on again.
 *
 * Off is the destructive direction: customers who were told the code lose it at once. So it
 * asks in a dialog and wants the code typed, as cancelling a renewal wants "cancel". On is a
 * single button: it only gives back what the code's own dates and limits allow. Both send the
 * version the page was showing, so turning off a code someone has just changed is refused
 * rather than applied to something the operator has not seen.
 */
export function AdminCouponActive({ code, version, active, action }: AdminCouponActiveProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const [open, setOpen] = useState(false);
  const [openedWith, setOpenedWith] = useState<AdminCouponActionState | null>(null);
  const [state, formAction, pending] = useActionState(
    async (previous: AdminCouponActionState, formData: FormData) => {
      const next = await action(previous, formData);
      if (next.status === "success") setOpen(false);
      return next;
    },
    INITIAL_ADMIN_COUPON_STATE,
  );
  const dialogError = open && state !== openedWith && state.status === "error" ? state.message : "";
  const outcome = !open && state !== openedWith && state.status !== "idle" ? state : null;
  const hint = (
    <>
      Type <code>{code}</code> to confirm.
    </>
  );

  return (
    <div className="stack">
      {active ? (
        <div>
          <Button
            variant="danger"
            onClick={() => {
              setOpenedWith(state);
              setOpen(true);
            }}
            disabled={pending}
          >
            Turn off {code}
          </Button>
        </div>
      ) : (
        <form action={formAction} className="form-actions">
          <input type="hidden" name="code" value={code} />
          <input type="hidden" name="expected_version" value={version} />
          <input type="hidden" name="active" value="true" />
          <Button type="submit" disabled={pending}>
            Turn {code} on again
          </Button>
        </form>
      )}
      {outcome && (
        <Callout
          tone={outcome.status === "error" ? "danger" : "success"}
          role={outcome.status === "error" ? "alert" : "status"}
          compact
        >
          {outcome.message}
        </Callout>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        titleId={titleId}
        title={`Turn off ${code}?`}
        tone="danger"
      >
        <form action={formAction} className="form">
          <input type="hidden" name="code" value={code} />
          <input type="hidden" name="expected_version" value={version} />
          <input type="hidden" name="active" value="false" />
          <div className="dialog__body">
            <p>
              Customers can no longer use {code} at checkout. Its uses so far stay counted, and you
              can turn it on again later.
            </p>
          </div>
          <Field
            id={`${id}-confirmation`}
            label="Confirmation"
            hint={hint}
            error={dialogError || undefined}
          >
            <Input
              id={`${id}-confirmation`}
              name="confirmation"
              autoComplete="off"
              spellCheck={false}
              required
              invalid={Boolean(dialogError)}
              aria-describedby={describedBy(`${id}-confirmation`, { hint, error: dialogError })}
            />
          </Field>
          <div className="dialog__actions">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              Keep it on
            </Button>
            <Button variant="danger" type="submit" disabled={pending} aria-busy={pending}>
              {pending ? "Turning off…" : "Turn off"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
