import type { Metadata } from "next";
import { headers } from "next/headers";

import { requestDesktopDownload } from "@/app/account/download/actions";
import { AccessHoldPage } from "@/components/account/access-banner";
import { AccountDownload } from "@/components/account/account-download";
import { getCurrentAccessHold } from "@/lib/dal/access";
import { getDesktopDownloads } from "@/lib/dal/downloads";
import { detectFamily } from "@/lib/downloads/desktop";

export const metadata: Metadata = { title: "Download" };
export const dynamic = "force-dynamic";

export default async function AccountDownloadPage() {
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
