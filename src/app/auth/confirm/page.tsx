import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { confirmEmailAddress } from "@/app/auth/confirm/actions";
import { AuthShell } from "@/components/auth/auth-shell";
import { ConfirmEmailButton } from "@/components/auth/confirm-email-button";
import { planIntentEntries, planIntentFromSearchParams } from "@/lib/auth/plan-intent";

export const metadata: Metadata = {
  title: "Confirm your email",
};

export const dynamic = "force-dynamic";

type ConfirmEmailPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Where the confirmation email's link lands. Opening it confirms nothing: a mail gateway that
 * fetches every link in incoming mail would otherwise confirm, and so approve, an account
 * somebody else registered with this address. The person presses the button, which posts the
 * token to an origin-checked action. A plan the link carries is kept as fields of the form;
 * a waiting desktop handoff is read from its cookie when the button is pressed.
 */
export default async function ConfirmEmailPage({ searchParams }: ConfirmEmailPageProps) {
  const parameters = await searchParams;
  const raw = parameters.token;
  const token = typeof raw === "string" ? raw.trim() : "";
  if (!token || token.length > 4_096) redirect("/auth/confirmed?reason=invalid-confirm-link");

  const intent = planIntentFromSearchParams(parameters);

  return (
    <AuthShell
      title="Confirm your email"
      description="Press the button to confirm this address for your Quantify Terminal account."
    >
      <form action={confirmEmailAddress} className="auth-actions">
        <input type="hidden" name="token" value={token} />
        {planIntentEntries(intent).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <ConfirmEmailButton />
      </form>
    </AuthShell>
  );
}
