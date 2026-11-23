import type { Metadata } from "next";

import Link from "@/components/ui/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { PlanSummary } from "@/components/auth/plan-summary";
import { desktopConnectNextPath } from "@/lib/auth/desktop-connect";
import { planIntentFromSearchParams, withPlanIntent } from "@/lib/auth/plan-intent";

export const metadata: Metadata = {
  title: "Email verified",
};

export const dynamic = "force-dynamic";

type ConfirmedPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="auth-actions">{children}</div>;
}

/**
 * Where the confirmation email's button lands. The token was already spent by
 * /auth/confirm, so this page only states the outcome and points at sign-in; a desktop
 * handoff and a plan chosen on the website that survived sign-up ride along, so the app
 * can be connected, or the plan bought, right after.
 */
export default async function ConfirmedPage({ searchParams }: ConfirmedPageProps) {
  const parameters = await searchParams;
  const reason = first(parameters.reason);
  const invalid = reason === "invalid-confirm-link";
  const throttled = reason === "too-many-attempts";
  const handoffPath = desktopConnectNextPath(first(parameters.next));
  const intent = planIntentFromSearchParams(parameters);
  const signInHref = withPlanIntent("/login", intent, handoffPath ? [["next", handoffPath]] : []);

  if (throttled) {
    return (
      <AuthShell
        title="Too many attempts"
        description="Too many links were opened from here. Yours still works: wait a few minutes and open it again."
      >
        <Actions>
          <Link className="auth-secondary" href="/login">
            Back to sign in
          </Link>
        </Actions>
      </AuthShell>
    );
  }

  if (reason === "email-changed") {
    return (
      <AuthShell
        title="Your new email is confirmed"
        description="Your account has moved to this address. Sign in with it from now on; your password has not changed."
      >
        <Actions>
          <Link className="auth-submit" href="/login">
            <span>Sign in</span>
          </Link>
        </Actions>
      </AuthShell>
    );
  }

  if (reason === "invalid-email-change-link") {
    return (
      <AuthShell
        title="This link is invalid or has expired"
        description="A new-address link works once, for a day, while the old address is still on the account. Ask our team for a new one."
      >
        <Actions>
          <Link className="auth-submit" href="/login">
            <span>Sign in</span>
          </Link>
        </Actions>
      </AuthShell>
    );
  }

  if (invalid) {
    return (
      <AuthShell
        title="This link is invalid or has expired"
        description="Confirmation links work once, for a day. If this one was already used, sign in. For a new link, sign up again with the same email, or reset your password."
      >
        <Actions>
          {/* The address is often confirmed already, so sign-in keeps a waiting handoff. */}
          <Link className="auth-submit" href={signInHref}>
            <span>Sign in</span>
          </Link>
          <Link className="auth-secondary" href="/forgot-password">
            Reset your password
          </Link>
        </Actions>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Your email is verified"
      description={
        handoffPath
          ? "The desktop app on your computer is waiting. Sign in and approve the request to connect it."
          : intent
            ? "Your account is ready. Sign in to finish setting up your plan."
            : "Your account is ready. Sign in to continue."
      }
      context={intent ? <PlanSummary intent={intent} /> : undefined}
    >
      <Actions>
        <Link className="auth-submit" href={signInHref}>
          <span>{intent ? "Sign in to continue" : "Sign in to the console"}</span>
        </Link>
      </Actions>
    </AuthShell>
  );
}
