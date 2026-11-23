import type { Metadata } from "next";

import { changePassword } from "@/app/account/security/actions";
import { PasskeyPanel } from "@/components/account/passkey-panel";
import { PasswordChangeForm } from "@/components/account/password-change-form";
import { PageHeader } from "@/components/shell/page-header";
import { Callout } from "@/components/ui/callout";
import { Section } from "@/components/ui/card";
import { requireCurrentAccount } from "@/lib/dal/account";
import { getCurrentPasskeys } from "@/lib/dal/assurance-guard";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Security" };
export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  "email-change-confirmed":
    "Email change confirmed. If you have not confirmed from both inboxes yet, the previous address still applies.",
};

export default async function SecurityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const account = await requireCurrentAccount();
  const passkeys = await getCurrentPasskeys();
  const now = requestNow();
  const { notice } = await searchParams;
  // Own keys only: `notice` comes from the URL, and an inherited name such as `__proto__`
  // would otherwise hand the callout an object and take the page down.
  const noticeMessage =
    typeof notice === "string" && Object.hasOwn(NOTICES, notice) ? NOTICES[notice] : undefined;

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Security"
        titleId="security-heading"
        description="Your password and your passkey. Each change asks for your current password."
      />

      <div className="page-content">
        {noticeMessage && (
          <Callout role="status" tone="success">
            {noticeMessage}
          </Callout>
        )}

        <Section
          id="security-password"
          eyebrow="Password"
          title="Change password"
          description="Signs out your other sessions on this account."
        >
          <PasswordChangeForm action={changePassword} />
        </Section>

        <Section
          id="security-email"
          eyebrow="Email"
          title="Sign-in email"
          description={`You sign in with ${account.email}.`}
        >
          {/* The overview's "Confirm your sign-in email" points here. Signing in sends no
              new link; the service sends one when sign-up is submitted again. */}
          {!account.emailConfirmed && (
            <Callout tone="attention">
              This address is not confirmed yet. Open the link in the email we sent, or sign up
              again with the same address for a new one.
            </Callout>
          )}
          {/* The service cannot change a sign-in address yet, so no form is offered for it. */}
          <Callout tone="neutral">
            Changing your sign-in email is not available in the console yet. To move to a new
            address, write to support from Help, then Support, in the desktop app.
          </Callout>
        </Section>

        <Section
          id="security-passkeys"
          eyebrow="Passkey"
          title="Passkeys"
          description="Opened by your fingerprint, face or device PIN; asked for in every new session. It guards this console only: keep your password private too."
        >
          <PasskeyPanel
            passkeys={passkeys?.passkeys ?? []}
            state={passkeys?.state ?? null}
            maxPasskeys={passkeys?.maxPasskeys ?? 10}
            now={now}
          />
        </Section>

        <Section id="security-recovery" eyebrow="Recovery" title="If you lose access">
          <Callout title="Keep these in mind">
            <ul className="stack stack--tight">
              <li>Add a second passkey on another device, so losing one does not lock you out.</li>
              <li>
                Lost your password: reset it from the sign-in page. A reset does not remove a
                passkey.
              </li>
              <li>
                Lost every device with a passkey: only Quantify Terminal can reset your passkeys,
                after checking it is you. No link in any email can.
              </li>
              <li>
                An email you did not ask for means someone may know your password: change it now.
              </li>
            </ul>
          </Callout>
        </Section>
      </div>
    </>
  );
}
