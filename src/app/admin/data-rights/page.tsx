import type { Metadata } from "next";

import { updateDataRight } from "@/app/admin/data-rights/actions";
import { AdminDataRights } from "@/components/admin/admin-data-rights";
import { getAdminDataRightsAccess } from "@/lib/admin/access";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Data rights" };
export const dynamic = "force-dynamic";

export default async function AdminDataRightsPage() {
  const access = await getAdminDataRightsAccess();
  return <AdminDataRights access={access} updateAction={updateDataRight} now={requestNow()} />;
}
