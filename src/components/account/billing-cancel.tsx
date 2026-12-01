"use client";

import { useActionState, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, describedBy } from "@/components/ui/field";
import { LocalTime } from "@/components/ui/local-time";
import {
  CANCEL_RENEWAL_CONFIRMATION,
  INITIAL_CANCEL_RENEWAL_STATE,
  type CancelMode,
  type CancelRenewalState,
} from "@/lib/account/billing";

type CancelAction = (state: CancelRenewalState, formData: FormData) => Promise<CancelRenewalState>;

type BillingCancelProps = {
  action: CancelAction;
  /** When the paid period ends: what the person keeps until. */
  endsAt: string | null;
  planName: string;
  /** What cancelling does here (`cancelMode`): it decides what the dialog says. */
  mode?: CancelMode;
  /** The last payment was refunded: the "now" dialog must not say it failed. */
  refunded?: boolean;
  /** An add-on rather than the plan: what ends is the add-on, and the account keeps its plan. */
  addon?: string;
};

/**
 * Stop renewing, at the end of the paid period, after a typed confirmation.
 *
 * The dialog says what happens and what does not: the plan stays until the period ends and
 * nothing is refunded. It closes when the service has cancelled and stays open, with the
 * reason, when it has not.
 */
export function BillingCancel({
  action,
  endsAt,
  planName,
  mode = "period_end",
  refunded = false,
  addon,
}: BillingCancelProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const [open, setOpen] = useState(false);
  const [openedWith, setOpenedWith] = useState<CancelRenewalState | null>(null);
  const [state, formAction, pending] = useActionState(
    async (previous: CancelRenewalState, formData: FormData) => {
      const next = await action(previous, formData);
      if (next.status === "success") setOpen(false);
      return next;
    },
    INITIAL_CANCEL_RENEWAL_STATE,
  );
  const dialogError = open && state !== openedWith && state.status === "error" ? state.message : "";
  const outcome = !open && state !== openedWith && state.status !== "idle" ? state : null;
  const hint = (
    <>
      Type <code>{CANCEL_RENEWAL_CONFIRMATION}</code> to confirm.
    </>
  );

  return (
    <div className="stack">
      <div>
        <Button
          variant="ghost"
          onClick={() => {
            setOpenedWith(state);
            setOpen(true);
          }}
          disabled={pending}
        >
          {addon
            ? "Cancel add-on"
            : mode === "now"
              ? "Cancel subscription"
              : mode === "scheduled"
                ? "Cancel plan change"
                : "Cancel renewal"}
        </Button>
      </div>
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
        title={
          addon
            ? `Cancel ${planName}?`
            : mode === "now"
              ? "Cancel subscription?"
              : mode === "scheduled"
                ? "Cancel plan change?"
                : "Cancel renewal?"
        }
      >
        <form action={formAction} className="form">
          {addon && <input type="hidden" name="addon" value={addon} />}
          <div className="dialog__body">
            {addon ? (
              <p>
                {planName} stays on this account
                {endsAt ? (
                  <>
                    {" "}
                    until <LocalTime value={endsAt} />
                  </>
                ) : (
                  " until its paid period ends"
                )}
                . After that it ends and nothing more is charged for it. Your plan is not changed.
              </p>
            ) : mode === "now" && refunded ? (
              <p>
                Your last payment was refunded, so the period it paid for has ended. Cancelling
                stops Razorpay charging again at the next renewal.
              </p>
            ) : mode === "now" ? (
              <p>
                Your last payment did not go through, so the paid period has already ended.
                Cancelling stops Razorpay trying the charge again, and this account has no plan from
                now, and no add-ons.
              </p>
            ) : mode === "scheduled" ? (
              <p>
                The plan change waiting to start is called off and nothing more is charged.
                {planName} still ends{" "}
                {endsAt ? (
                  <>
                    on <LocalTime value={endsAt} />
                  </>
                ) : (
                  "when its paid period ends"
                )}
                .
              </p>
            ) : (
              <p>
                {planName} stays on this account
                {endsAt ? (
                  <>
                    {" "}
                    until <LocalTime value={endsAt} />
                  </>
                ) : (
                  " until the paid period ends"
                )}
                . After that this account has no plan, its add-ons end with it, and nothing more is
                charged.
              </p>
            )}
            <p>Nothing already paid is refunded. You can subscribe again at any time.</p>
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
              required
              invalid={Boolean(dialogError)}
              aria-describedby={describedBy(`${id}-confirmation`, { hint, error: dialogError })}
            />
          </Field>
          <div className="dialog__actions">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              Keep subscription
            </Button>
            <Button variant="danger" type="submit" disabled={pending} aria-busy={pending}>
              {pending
                ? "Cancelling…"
                : addon
                  ? "Cancel add-on"
                  : mode === "now"
                    ? "Cancel subscription"
                    : mode === "scheduled"
                      ? "Cancel plan change"
                      : "Cancel renewal"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
