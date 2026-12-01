import type { Metadata } from "next";

import {
  setDataSourcesPackBought,
  updateDataSourcesPack,
  updateDataSourcesSettings,
} from "@/app/admin/data-sources/actions";
import { AdminDataSources } from "@/components/admin/admin-data-sources";
import { getAdminDataSourcesAccess } from "@/lib/admin/access";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Data sources" };
export const dynamic = "force-dynamic";

export default async function AdminDataSourcesPage() {
  const access = await getAdminDataSourcesAccess();
  return (
    <AdminDataSources
      access={access}
      actions={{
        settings: updateDataSourcesSettings,
        pack: updateDataSourcesPack,
        bought: setDataSourcesPackBought,
      }}
      now={requestNow()}
    />
  );
}
