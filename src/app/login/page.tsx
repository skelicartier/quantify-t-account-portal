import Link from "@/components/ui/link";
import { redirect } from "next/navigation";

import { login, verifyLoginChallenge } from "@/app/login/actions";
import { AuthShell, AuthSwitch } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { PlanSummary } from "@/components/auth/plan-summary";
import { Callout } from "@/components/ui/callout";
import { isDesktopConnectNextPath } from "@/lib/auth/desktop-connect";
import { devAutologinPersona } from "@/lib/auth/dev-bypass";
import { postSignInPath } from "@/lib/auth/login";
import {
  planIntentFromSearchParams,
  planIntentOfPath,
  withPlanIntent,
} from "@/lib/auth/plan-intent";
import { turnstileSiteKey as resolveTurnstileSiteKey } from "@/lib/auth/turnstile";
import { getCurrentAccount } from "@/lib/dal/account";

export const metadata = {
  title: "Sign in",
};

export const dynamic = "force-dynamic";

type LoginPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const NOTICES: Record<string, { tone: "neutral" | "success" | "attention"; text: string }> = {
  "logout-incomplete": {
    tone: "attention",
    text: "This browser is signed out, but the session could not be fully closed on the server. Sign in again only on a trusted device.",
  },
  "invalid-auth-link": {
    tone: "attention",
    text: "This confirmation or recovery link is invalid or has expired. Request a new email and try again.",
  },
  "invalid-confirm-link": {
    tone: "attention",
    text: "This confirmation or recovery link is invalid or has expired. Request a new email and try again.",
  },
  "email-confirmed": {
    tone: "success",
    text: "Your email address is confirmed. Sign in to continue.",
  },
  "password-updated": {
    tone: "success",
    text: "Your password was updated. Sign in with the new password.",
  },
  "dev-unavailable": {
    tone: "attention",
    text: "The demo sign-in could not reach the local mock. Start it with npm run mock:api, or sign in below.",
  },
  "mfa-required": {
    tone: "neutral",
    text: "This console asks for a passkey on this account. Sign in with your password, then confirm with the passkey.",
  },
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** See the sign-up page: a signed-in visitor with a chosen plan goes straight to it. */
async function signedInElsewhere(): Promise<boolean> {
  try {
    return (await getCurrentAccount()) !== null;
  } catch {
    return false;
  }
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const parameters = await searchParams;
  const requestedPath = first(parameters.next);
  const noticeKey = first(parameters.notice);
  // Own keys only: `constructor`, `__proto__` and the like are on every object literal and
  // would draw an empty notice.
  const notice = noticeKey && Object.hasOwn(NOTICES, noticeKey) ? NOTICES[noticeKey] : undefined;
  // The plan chosen on the website, checked against the allow-lists; anything else is dropped.
  const requestedIntent = planIntentFromSearchParams(parameters);
  // Where a successful sign-in lands: a page the visitor was headed for, else the chosen
  // plan's first-run page, else the account home.
  const nextPath = postSignInPath(requestedPath, requestedIntent);
  // A plan can also arrive inside `next`, when the first-run page itself sent somebody
  // signed out here; it is shown and carried the same way.
  const intent = requestedIntent ?? planIntentOfPath(nextPath);
  // Development only: the demo skips this page (the form stays at `/login?form=1`).
  if (devAutologinPersona() && !noticeKey && !parameters.form) {
    redirect(`/dev/signin?next=${encodeURIComponent(nextPath)}`);
  }
  if (requestedIntent && planIntentOfPath(nextPath) && (await signedInElsewhere())) {
    redirect(nextPath);
  }
  // The desktop app sent the visitor here; the handoff rides along into sign-up too.
  const returnsToDesktop = isDesktopConnectNextPath(nextPath);
  // Rendered only when the challenge is fully configured — both the site key AND the secret
  // this server verifies tokens with. A widget nothing verifies is theatre, and the site key
  // alone was set in production while every page hardcoded "".
  const turnstileSiteKey = resolveTurnstileSiteKey();
  const signUpHref = withPlanIntent(
    "/signup",
    intent,
    returnsToDesktop ? [["next", nextPath]] : [],
  );

  return (
    <AuthShell
      title="Sign in"
      description={
        returnsToDesktop
          ? "Sign in to connect the desktop app on this computer. You'll be returned to it automatically."
          : "Welcome back. Manage your plan, devices and security."
      }
      context={
        notice || intent ? (
          <>
            {notice && (
              <Callout tone={notice.tone} role="status" compact>
                {notice.text}
              </Callout>
            )}
            {intent && <PlanSummary intent={intent} />}
          </>
        ) : undefined
      }
    >
      <LoginForm
        action={login}
        challengeAction={verifyLoginChallenge}
        nextPath={nextPath}
        turnstileSiteKey={turnstileSiteKey}
      />

      <AuthSwitch>
        New here? <Link href={signUpHref}>Create an account</Link>
      </AuthSwitch>
    </AuthShell>
  );
}
