import type { Metadata } from "next";

import {
  attachInstallerFile,
  publishRelease,
  rollbackRelease,
  setInstallerWithdrawn,
  setReleaseDisabled,
  startInstallerUpload,
} from "@/app/admin/releases/actions";
import { AdminReleases } from "@/components/admin/admin-platform-status";
import { getAdminReleaseStatusAccess } from "@/lib/admin/access";
import { manifestPrefill, releaseFilesPublicBase } from "@/lib/downloads/desktop";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Releases" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AdminReleasesPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const access = await getAdminReleaseStatusAccess();
  const publicBase = releaseFilesPublicBase();
  const version = typeof params.installers === "string" ? params.installers : "";
  const prefill =
    version && access.status === "authorized" && access.installerFiles
      ? manifestPrefill(access.installerFiles.files, version, publicBase)
      : null;
  return (
    <AdminReleases
      access={access}
      now={requestNow()}
      publish={publishRelease}
      rollback={rollbackRelease}
      setDisabled={setReleaseDisabled}
      installers={{
        startUpload: startInstallerUpload,
        attach: attachInstallerFile,
        setWithdrawn: setInstallerWithdrawn,
      }}
      prefill={prefill}
      publicBase={publicBase}
    />
  );
}
