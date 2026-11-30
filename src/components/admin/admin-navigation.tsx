"use client";

import { ADMIN_LINKS, linksFor } from "@/components/shell/nav-links";
import { SidebarNav } from "@/components/shell/sidebar-nav";

// Client-side on purpose: the link table carries icon components, which can only be
// handed to the client navigation from inside the client bundle.
// A link that needs a capability is shown only to a caller who holds it; the page behind it
// keeps its own gate either way.
export function AdminNavigation({
  collapsed = false,
  capabilities = [],
}: {
  collapsed?: boolean;
  capabilities?: readonly string[] | undefined;
}) {
  return (
    <SidebarNav
      label="Administration sections"
      heading="Administration"
      links={linksFor(ADMIN_LINKS, capabilities)}
      collapsed={collapsed}
    />
  );
}
