import type { Metadata } from "next";

import { decideAdminUserAccess } from "@/app/admin/users/[userId]/actions";
import { AdminUsers } from "@/components/admin/admin-users";
import { getAdminUsersAccess } from "@/lib/admin/access";
import {
  parsePagination,
  parseUserFilters,
  parseUserView,
  type SearchParams,
} from "@/lib/search-params";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Users" };
export const dynamic = "force-dynamic";

/** The service's largest page, asked for when the console narrows by role or plan. */
const USERS_NARROWED_PAGE = 100;

type AdminUsersPageProps = {
  searchParams: Promise<SearchParams>;
};

export default async function AdminUsersPage({ searchParams }: AdminUsersPageProps) {
  const params = await searchParams;
  const { limit, offset } = parsePagination(params);
  const view = parseUserView(params);
  // The service does not filter by role or plan, so with either set the page asks for the
  // most it may and the console narrows those; the page says it does.
  const narrowed = Boolean(view.role || view.plan);
  const access = await getAdminUsersAccess(
    narrowed ? USERS_NARROWED_PAGE : limit,
    offset,
    parseUserFilters(params),
  );

  return (
    <AdminUsers
      access={access}
      accessAction={decideAdminUserAccess}
      view={view}
      now={requestNow()}
    />
  );
}
