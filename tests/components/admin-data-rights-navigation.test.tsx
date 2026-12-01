/**
 * The Data rights link: in Platform after Platform credentials, shown to whoever holds `data-rights:read` (Owner and Admin)
 * and to nobody else, and its route behind the admin route policy.
 */
import { render, screen, within } from "@testing-library/react";

import { AdminNavigation } from "@/components/admin/admin-navigation";
import { ADMIN_LINKS, linksFor } from "@/components/shell/nav-links";
import { isProtectedAdminPath } from "@/lib/auth/route-policy";

const navigation = vi.hoisted(() => ({ pathname: "/admin" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

function adminNavigation() {
  return screen.getByRole("navigation", { name: "Administration sections" });
}

beforeEach(() => {
  navigation.pathname = "/admin";
});

describe("the Data rights link", () => {
  it("is shown to whoever holds data-rights:read, in Platform after Platform credentials", () => {
    render(
      <AdminNavigation capabilities={["account:read-any", "coupons:read", "data-rights:read"]} />,
    );
    const names = within(adminNavigation())
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(names.slice(3, 5)).toEqual(["Coupons", "Plans"]);
    expect(names.slice(-3)).toEqual(["Provider keys", "Platform credentials", "Data rights"]);
    expect(within(adminNavigation()).getByRole("link", { name: "Data rights" })).toHaveAttribute(
      "href",
      "/admin/data-rights",
    );
  });

  it("is not shown to staff without it", () => {
    render(<AdminNavigation capabilities={["account:read-any", "support:read"]} />);
    expect(within(adminNavigation()).queryByRole("link", { name: "Data rights" })).toBeNull();
    expect(linksFor(ADMIN_LINKS, ["data-rights:read"]).map((link) => link.href)).toContain(
      "/admin/data-rights",
    );
  });

  it("is marked current on its page", () => {
    navigation.pathname = "/admin/data-rights";
    render(<AdminNavigation capabilities={["data-rights:read"]} />);
    expect(within(adminNavigation()).getByRole("link", { name: "Data rights" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("leads to a route behind the admin route policy", () => {
    expect(isProtectedAdminPath("/admin/data-rights")).toBe(true);
  });
});
