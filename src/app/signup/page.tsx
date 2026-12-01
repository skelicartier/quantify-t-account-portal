import Link from "@/components/ui/link";
import { redirect } from "next/navigation";

import { signup } from "@/app/signup/actions";
import { AuthShell, AuthSwitch } from "@/components/auth/auth-shell";
import { PlanSummary } from "@/components/auth/plan-summary";
import { SignupForm } from "@/components/auth/signup-form";
import { isDesktopConnectNextPath } from "@/lib/auth/desktop-connect";
import { sanitizeNextPath } from "@/lib/auth/login";
import { planIntentFromSearchParams, planIntentPath, withPlanIntent } from "@/lib/auth/plan-intent";
import { turnstileSiteKey as resolveTurnstileSiteKey } from "@/lib/auth/turnstile";
import { getCurrentAccount } from "@/lib/dal/account";
import { getPublicPricing } from "@/lib/dal/billing";

export const metadata = {
  title: "Create account",
};

export const dynamic = "force-dynamic";

type SignupPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Somebody who is already signed in and arrives from the website's Buy button goes straight
 * to the plan they chose instead of being asked to make a second account. A failed read is
 * treated as signed out: the form is the safe page to show.
 */
async function signedInElsewhere(): Promise<boolean> {
  try {
    return (await getCurrentAccount()) !== null;
  } catch {
    return false;
  }
}

export default async function SignupPage({ searchParams }: SignupPageProps) {
  const parameters = await searchParams;
  const requestedPath = Array.isArray(parameters.next) ? parameters.next[0] : parameters.next;
  const nextPath = sanitizeNextPath(requestedPath);
  // Only the desktop handoff is worth carrying through sign-up and email confirmation.
  const returnsToDesktop = isDesktopConnectNextPath(nextPath);
  // The plan chosen on the website, checked against the allow-lists; anything else is dropped.
  const intent = planIntentFromSearchParams(parameters);
  if (intent && !returnsToDesktop && (await signedInElsewhere())) {
    redirect(planIntentPath(intent));
  }
  // Rendered only when the challenge is fully configured — both the site key AND the secret
  // this server verifies tokens with. A widget nothing verifies is theatre, and the site key
  // alone was set in production while every page hardcoded "".
  const turnstileSiteKey = resolveTurnstileSiteKey();
  const signInHref = withPlanIntent("/login", intent, returnsToDesktop ? [["next", nextPath]] : []);
  // A trial is mentioned only when the price list says a new account starts one; a price list
  // that cannot be read mentions none.
  const pricing = intent ? await getPublicPricing().catch(() => null) : null;
  const trial =
    pricing?.status === "ready" && pricing.data.trial.on_signup === true
      ? pricing.data.trial
      : null;

  return (
    <AuthShell
      title="Create your account"
      description={
        returnsToDesktop
          ? "Create your account, confirm your email, then sign in. You'll be returned to the desktop app on this computer."
          : "One account for the desktop terminal and this console."
      }
      context={intent ? <PlanSummary intent={intent} trial={trial} /> : undefined}
    >
      <SignupForm
        action={signup}
        turnstileSiteKey={turnstileSiteKey}
        nextPath={returnsToDesktop ? nextPath : undefined}
        intent={intent}
      />

      <AuthSwitch>
        Already have an account? <Link href={signInHref}>Sign in</Link>
      </AuthSwitch>
    </AuthShell>
  );
}
