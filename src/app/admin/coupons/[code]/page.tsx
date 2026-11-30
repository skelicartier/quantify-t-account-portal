import type { Metadata } from "next";

import { setAdminCouponActive, updateAdminCoupon } from "@/app/admin/coupons/actions";
import { AdminCouponDetail } from "@/components/admin/admin-coupon-detail";
import { getAdminCouponDetailAccess } from "@/lib/admin/access";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Discount code" };
export const dynamic = "force-dynamic";

type AdminCouponPageProps = {
  params: Promise<{ code: string }>;
};

export default async function AdminCouponPage({ params }: AdminCouponPageProps) {
  const { code } = await params;
  const access = await getAdminCouponDetailAccess(code);

  return (
    <AdminCouponDetail
      access={access}
      now={requestNow()}
      updateAction={updateAdminCoupon}
      setActiveAction={setAdminCouponActive}
    />
  );
}
