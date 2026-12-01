/**
 * The directory's role, plan and order are the service's to apply (backend release 2): the
 * client sends them as the service names them, drops anything else, and reads the new
 * `last_active_at` on a strict user schema without failing on an older service that omits it.
 */
import { accountApiAdminUsersSchema, fetchAccountApiAdminUsers } from "@/lib/admin/account-api";
import { lastActiveOf } from "@/lib/admin/user-access";
import { parseUserView } from "@/lib/search-params";

const environment = { QT_ACCOUNT_API_URL: "http://127.0.0.1:7405/api/v1" };

function answer(user: Record<string, unknown> = {}) {
  return {
    ok: true,
    correlation_id: "qt-users",
    generated_at: "2026-12-02T10:00:00Z",
    pagination: { limit: 50, offset: 0, has_more: false, next_offset: null, total: 1 },
    users: [
      {
        user: {
          user_id: "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33",
          email: "user@example.test",
          first_name: "Sam",
          last_name: "Rivera",
          display_name: "Sam Rivera",
          is_active: true,
          subscription_tier: "free",
          created_at: "2026-11-01T00:00:00Z",
          last_login_at: "2026-12-01T09:00:00Z",
          updated_at: "2026-12-01T09:00:00Z",
          ...user,
        },
        role: {
          effective: "user",
          database: "user",
          legacy: null,
          mismatch: "match",
          break_glass: false,
        },
      },
    ],
  };
}

describe("the directory's query", () => {
  it("sends role, plan, sort and order as the service names them", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(answer()), { status: 200 }));
    await fetchAccountApiAdminUsers("token", {
      environment,
      fetcher: fetcher as unknown as typeof fetch,
      role: "billing_manager",
      plan: "trial",
      sort: "last_active",
      order: "desc",
    });
    const url = new URL(String((fetcher.mock.calls[0] as unknown as [URL])[0]));
    expect(url.searchParams.get("role")).toBe("billing_manager");
    expect(url.searchParams.get("plan")).toBe("trial");
    expect(url.searchParams.get("sort")).toBe("last_active");
    expect(url.searchParams.get("order")).toBe("desc");
  });

  it("drops a role or plan the service would refuse", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(answer()), { status: 200 }));
    await fetchAccountApiAdminUsers("token", {
      environment,
      fetcher: fetcher as unknown as typeof fetch,
      role: "root" as never,
      plan: "free" as never,
    });
    const url = new URL(String((fetcher.mock.calls[0] as unknown as [URL])[0]));
    expect(url.searchParams.has("role")).toBe(false);
    expect(url.searchParams.has("plan")).toBe(false);
  });

  it("reads the page's own filters from the address", () => {
    expect(parseUserView({ role: "auditor", plan: "none", sort: "-last_active" })).toEqual({
      role: "auditor",
      plan: "none",
      sort: "last_active",
      direction: "desc",
    });
    expect(parseUserView({ role: "support_manager", plan: "free" })).toEqual({
      role: "support_manager",
    });
  });
});

describe("last active", () => {
  it("reads last_active_at, and an older service without it", () => {
    const withIt = accountApiAdminUsersSchema.parse(
      answer({ last_active_at: "2026-12-02T09:55:00Z" }),
    );
    expect(lastActiveOf(withIt.users[0]!.user)).toBe("2026-12-02T09:55:00Z");
    const without = accountApiAdminUsersSchema.parse(answer());
    expect(lastActiveOf(without.users[0]!.user)).toBe("2026-12-01T09:00:00Z");
  });
});
