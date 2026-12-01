import type { Metadata } from "next";

import { decideAdminUserAccess } from "@/app/admin/users/[userId]/actions";
import { AdminUsers } from "@/components/admin/admin-users";
import { getAdminUsersAccess } from "@/lib/admin/access";
import type { AdminUserRoleFilter } from "@/lib/admin/account-api";
import {
  parsePagination,
  parseUserFilters,
  parseUserView,
  type SearchParams,
} from "@/lib/search-params";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Users" };
export const dynamic = "force-dynamic";

type AdminUsersPageProps = {
  searchParams: Promise<SearchParams>;
};

export default async function AdminUsersPage({ searchParams }: AdminUsersPageProps) {
  const params = await searchParams;
  const { limit, offset } = parsePagination(params);
  const view = parseUserView(params);
  // Role, plan and order are the service's to apply, over every account, with its paging.
  const access = await getAdminUsersAccess(limit, offset, {
    ...parseUserFilters(params),
    ...(view.role ? { role: view.role as AdminUserRoleFilter } : {}),
    ...(view.plan ? { plan: view.plan } : {}),
    ...(view.sort ? { sort: view.sort, order: view.direction ?? "asc" } : {}),
  });

  return (
    <AdminUsers
      access={access}
      accessAction={decideAdminUserAccess}
      view={view}
      now={requestNow()}
    />
  );
}
