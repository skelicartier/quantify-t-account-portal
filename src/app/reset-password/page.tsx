import Link from "@/components/ui/link";

import { resetPassword } from "@/app/reset-password/actions";
import { AuthShell, AuthSwitch } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";

export const metadata = {
  title: "Choose a new password",
};

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  return (
    <AuthShell
      title="Choose a new password"
      description="Use at least 12 characters. Every device signed in to this account will be signed out."
    >
      <ResetPasswordForm action={resetPassword} token={token} />

      <AuthSwitch>
        Link expired? <Link href="/forgot-password">Request a new one</Link>
      </AuthSwitch>
    </AuthShell>
  );
}
