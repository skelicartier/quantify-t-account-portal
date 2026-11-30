import type { Metadata } from "next";

import { createAdminCoupon } from "@/app/admin/coupons/actions";
import { AdminCoupons } from "@/components/admin/admin-coupons";
import { getAdminCouponsAccess } from "@/lib/admin/access";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Coupons" };
export const dynamic = "force-dynamic";

export default async function AdminCouponsPage() {
  const access = await getAdminCouponsAccess();

  return <AdminCoupons access={access} now={requestNow()} createAction={createAdminCoupon} />;
}
