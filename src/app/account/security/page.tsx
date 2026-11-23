import type { Metadata } from "next";

import { changeEmail, changePassword } from "@/app/account/security/actions";
import { EmailChangeForm } from "@/components/account/email-change-form";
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
  const noticeMessage = typeof notice === "string" ? NOTICES[notice] : undefined;

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Security"
        titleId="security-heading"
        description="Your password, your email and your passkey. Each change asks for your current password."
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
          title="Change verified email"
          description="Changes only once both the current and the new inbox confirm."
        >
          <EmailChangeForm currentEmail={account.email} action={changeEmail} />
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
