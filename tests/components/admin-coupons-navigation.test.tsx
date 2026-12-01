import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { render, screen, within } from "@testing-library/react";

import { AdminNavigation } from "@/components/admin/admin-navigation";
import { ConsoleShell } from "@/components/shell/console-shell";
import { ADMIN_LINKS, linksFor } from "@/components/shell/nav-links";
import {
  buildLoginRedirectUrl,
  isProtectedAdminPath,
  isProtectedPortalPath,
} from "@/lib/auth/route-policy";

const navigation = vi.hoisted(() => ({ pathname: "/admin" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const OWNER_CAPABILITIES = ["account:read-any", "coupons:read", "coupons:write"];

function adminNavigation() {
  return screen.getByRole("navigation", { name: "Administration sections" });
}

beforeEach(() => {
  navigation.pathname = "/admin";
});

describe("the Coupons link", () => {
  it("is shown to whoever holds coupons:read, after Subscriptions", () => {
    render(<AdminNavigation capabilities={["account:read-any", "coupons:read"]} />);
    const links = within(adminNavigation()).getAllByRole("link");
    const names = links.map((link) => link.textContent);
    // Plans, merged in the same release, follows Coupons.
    expect(names.slice(0, 6)).toEqual([
      "Overview",
      "Users",
      "Subscriptions",
      "Coupons",
      "Plans",
      "Support",
    ]);
    expect(within(adminNavigation()).getByRole("link", { name: "Coupons" })).toHaveAttribute(
      "href",
      "/admin/coupons",
    );
  });

  it("is not shown to staff without coupons:read, and every other link is", () => {
    render(<AdminNavigation capabilities={["account:read-any", "support:read"]} />);
    expect(within(adminNavigation()).queryByRole("link", { name: "Coupons" })).toBeNull();
    // Coupons, Data rights and Data sources are the three links that name a capability.
    expect(within(adminNavigation()).getAllByRole("link")).toHaveLength(ADMIN_LINKS.length - 3);
  });

  it("is marked current on the list and on a code's own page", () => {
    for (const pathname of ["/admin/coupons", "/admin/coupons/LAUNCH50"]) {
      navigation.pathname = pathname;
      const { unmount } = render(<AdminNavigation capabilities={OWNER_CAPABILITIES} />);
      expect(within(adminNavigation()).getByRole("link", { name: "Coupons" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      unmount();
    }
  });

  it("reaches the rail from the identity the layouts hand the shell", () => {
    const identity = {
      email: "owner@example.test",
      displayName: "Owner",
      initials: "OW",
      role: "owner",
      canEnterAdmin: true,
    };
    const { unmount } = render(
      <ConsoleShell
        section="admin"
        identity={{ ...identity, capabilities: OWNER_CAPABILITIES }}
        signOutAction={vi.fn(async () => undefined)}
      >
        <p>Body</p>
      </ConsoleShell>,
    );
    expect(within(adminNavigation()).getByRole("link", { name: "Coupons" })).toBeVisible();
    unmount();

    render(
      <ConsoleShell
        section="admin"
        identity={identity}
        signOutAction={vi.fn(async () => undefined)}
      >
        <p>Body</p>
      </ConsoleShell>,
    );
    expect(within(adminNavigation()).queryByRole("link", { name: "Coupons" })).toBeNull();
  });

  it("filters only links that name a capability", () => {
    expect(linksFor(ADMIN_LINKS, []).map((link) => link.href)).not.toContain("/admin/coupons");
    expect(linksFor(ADMIN_LINKS, ["coupons:read"]).map((link) => link.href)).toContain(
      "/admin/coupons",
    );
    expect(linksFor(ADMIN_LINKS).length).toBe(ADMIN_LINKS.length - 3);
  });

  it("is passed the caller's own capabilities by both layouts", () => {
    // The layouts are async server components that read the session; what is checked here is
    // that each hands `me.capabilities` to the shell, which decides whether the link shows.
    for (const layout of ["src/app/admin/layout.tsx", "src/app/account/layout.tsx"]) {
      expect(readFileSync(join(process.cwd(), layout), "utf8")).toMatch(
        /capabilities: entry\??\.me\.capabilities/u,
      );
    }
  });
});

describe("the coupon routes", () => {
  it.each(["/admin/coupons", "/admin/coupons/", "/admin/coupons/LAUNCH50"])(
    "are behind the admin route policy: %s",
    (pathname) => {
      expect(isProtectedAdminPath(pathname)).toBe(true);
      expect(isProtectedPortalPath(pathname)).toBe(true);
    },
  );

  it("return a signed-out visitor to the same code after signing in", () => {
    const destination = buildLoginRedirectUrl(
      new URL("https://console.quantifyterminal.com/admin/coupons/LAUNCH50"),
    );
    expect(destination.pathname).toBe("/login");
    expect(destination.searchParams.get("next")).toBe("/admin/coupons/LAUNCH50");
  });

  it("show the centred loading state while a page is on its way", () => {
    // The list is covered by the admin section's own loading state, a code's page by its own.
    expect(existsSync(join(process.cwd(), "src/app/admin/loading.tsx"))).toBe(true);
    const detail = join(process.cwd(), "src/app/admin/coupons/[code]/loading.tsx");
    expect(readFileSync(detail, "utf8")).toContain('<PageSkeleton variant="detail" />');
  });
});
