"use client";

import { useActionState } from "react";

import { AuthField, AuthFormAlert, AuthInput, describedByIds } from "@/components/auth/auth-form";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import { Timestamp } from "@/components/ui/timestamp";
import { ACCESS_TITLES } from "@/lib/account/access";
import type { AccountApiHandoff } from "@/lib/admin/account-api";
import {
  INITIAL_DESKTOP_CONNECT_STATE,
  type DesktopConnectAction,
  type DesktopConnectParams,
} from "@/lib/auth/desktop-connect";

/**
 * What the browser is given of the request: the device name and when it was made. Never
 * its code, which the visitor has to type from the app in front of them.
 */
export type ConnectDesktopRequestView = Pick<AccountApiHandoff, "device_name" | "created_at">;

type ConnectDesktopFormProps = {
  action: DesktopConnectAction;
  cancelAction: DesktopConnectAction;
  handoff: DesktopConnectParams;
  request: ConnectDesktopRequestView;
  email: string;
  now?: number | undefined;
};

const CODE_FIELD_ID = "connect-desktop-code";

/**
 * The one decision on the handoff page: connect the waiting desktop app to this account.
 * The visitor types the code their desktop app shows; the page never shows it, so a link
 * that came from somebody else's app cannot be approved by pressing Connect. The handoff id
 * travels as a hidden field and is re-validated by the action.
 */
export function ConnectDesktopForm({
  action,
  cancelAction,
  handoff,
  request,
  email,
  now,
}: ConnectDesktopFormProps) {
  const [state, formAction, isPending] = useActionState(action, INITIAL_DESKTOP_CONNECT_STATE);
  const [cancelState, cancelFormAction, isCancelling] = useActionState(
    cancelAction,
    INITIAL_DESKTOP_CONNECT_STATE,
  );
  const busy = isPending || isCancelling;

  if (state.status === "connected") {
    return (
      <div className="auth-form">
        <Callout tone="success" role="status" title="Connected">
          The app is signing you in on this computer. You can close this tab and return to it.
        </Callout>
        <p className="auth__fine">
          If it is still waiting after a moment, choose Sign in with browser again.
        </p>
      </div>
    );
  }

  if (state.status === "closed") {
    return (
      <div className="auth-form">
        <Callout tone="danger" role="alert" title="Request closed">
          {state.message}
        </Callout>
      </div>
    );
  }

  if (state.status === "access") {
    return (
      <div className="auth-form">
        <Callout
          tone={state.access === "declined" ? "danger" : "attention"}
          role="alert"
          title={ACCESS_TITLES[state.access]}
        >
          {state.message}
        </Callout>
        <p className="auth__fine">
          {state.access === "pending"
            ? "The desktop app was not connected. Once your application is approved, choose Sign in with browser in the app again."
            : "The desktop app was not connected."}
        </p>
      </div>
    );
  }

  if (cancelState.status === "cancelled") {
    return (
      <div className="auth-form">
        <Callout tone="neutral" role="status" title="Request cancelled">
          Nothing was connected. If you did not start this from the desktop app, consider changing
          your password.
        </Callout>
      </div>
    );
  }

  const codeError = state.status === "error" && state.field === "user_code" ? state.message : null;
  const error =
    state.status === "error" && !codeError
      ? state.message
      : cancelState.status === "error"
        ? cancelState.message
        : null;

  return (
    <div className="auth-form">
      <KeyValue>
        <KeyValueRow label="Signed in as">{email}</KeyValueRow>
        <KeyValueRow label="Device">{request.device_name || "Desktop app"}</KeyValueRow>
        <KeyValueRow label="Requested">
          <Timestamp value={request.created_at} now={now} fallback="just now" />
        </KeyValueRow>
      </KeyValue>

      {error && <AuthFormAlert>{error}</AuthFormAlert>}

      <form action={formAction} className="auth-form">
        <input type="hidden" name="handoff" value={handoff.handoff} />
        <div className="auth-fields">
          <AuthField
            id={CODE_FIELD_ID}
            label="Code shown in your desktop app"
            hint="Eight letters and digits, like ABCD-2345. Upper or lower case both work."
            error={codeError ?? undefined}
          >
            <AuthInput
              id={CODE_FIELD_ID}
              name="user_code"
              type="text"
              required
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              maxLength={32}
              className="auth-input--code"
              disabled={busy}
              aria-invalid={codeError ? true : undefined}
              aria-describedby={describedByIds(CODE_FIELD_ID, {
                error: Boolean(codeError),
                hint: true,
              })}
            />
          </AuthField>
        </div>
        <Button type="submit" variant="primary" block disabled={busy} aria-busy={isPending}>
          {isPending ? "Connecting…" : "Connect"}
        </Button>
      </form>

      <form action={cancelFormAction}>
        <input type="hidden" name="handoff" value={handoff.handoff} />
        <Button type="submit" variant="ghost" block disabled={busy} aria-busy={isCancelling}>
          {isCancelling ? "Cancelling…" : "Cancel request"}
        </Button>
      </form>

      <p className="auth__fine">
        Only connect if you just chose Sign in with browser in the app on this computer. The app
        signs in by itself; nothing is sent to this computer.
      </p>
    </div>
  );
}
