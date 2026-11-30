import type { Metadata } from "next";

import { AdminSubscriptions } from "@/components/admin/admin-subscriptions";
import { getAdminSubscriptionsAccess } from "@/lib/admin/access";
import { requestNow } from "@/lib/request-time";
import { parsePagination, parseSubscriptionFilters, type SearchParams } from "@/lib/search-params";

export const metadata: Metadata = { title: "Subscriptions" };
export const dynamic = "force-dynamic";

type AdminSubscriptionsPageProps = {
  searchParams: Promise<SearchParams>;
};

/** The list pages at most 100 accounts and reads at most 5,000; an offset past that is empty. */
const SUBSCRIPTION_BOUNDS = { defaultLimit: 50, maxLimit: 100, maxOffset: 5_000 };

export default async function AdminSubscriptionsPage({
  searchParams,
}: AdminSubscriptionsPageProps) {
  const params = await searchParams;
  const { limit, offset } = parsePagination(params, SUBSCRIPTION_BOUNDS);
  const access = await getAdminSubscriptionsAccess(parseSubscriptionFilters(params), limit, offset);

  return <AdminSubscriptions access={access} now={requestNow()} />;
}
