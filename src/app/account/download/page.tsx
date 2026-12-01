import type { Metadata } from "next";
import { headers } from "next/headers";

import { requestDesktopDownload } from "@/app/account/download/actions";
import { AccessHoldPage } from "@/components/account/access-banner";
import { AccountDownload } from "@/components/account/account-download";
import { getCurrentAccessHold } from "@/lib/dal/access";
import { requireSatisfiedAssurance } from "@/lib/dal/assurance-guard";
import { getDesktopDownloads } from "@/lib/dal/downloads";
import { detectFamily } from "@/lib/downloads/desktop";

export const metadata: Metadata = { title: "Download" };
export const dynamic = "force-dynamic";

export default async function AccountDownloadPage() {
  // The passkey door comes before the hold: a client navigation renders this page without
  // the account layout, so the layout's check does not run for it.
  await requireSatisfiedAssurance();
  // A held account (pending or declined) reads its state instead of a refusal.
  const hold = await getCurrentAccessHold();
  if (hold) return <AccessHoldPage title="Download" titleId="download-heading" hold={hold} />;

  const view = await getDesktopDownloads();
  if (view.status === "access") {
    return (
      <AccessHoldPage title="Download" titleId="download-heading" hold={view.access} withMessage />
    );
  }
  const detected = detectFamily((await headers()).get("user-agent"));
  return <AccountDownload view={view} detected={detected} requestLink={requestDesktopDownload} />;
}
