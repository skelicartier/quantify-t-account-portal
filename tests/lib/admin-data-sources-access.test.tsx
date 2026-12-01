/**
 * The guard in front of /admin/data-sources and the client behind it: Owner and Admin read it
 * (`secrets:read`, as the service checks), only the Owner (`plans:write`) is offered changes,
 * a read that fails says why, the link sits in Platform, and the client reads the service's
 * answer and sends its edits as PUTs with an idempotency key.
 */
import { render, screen, within } from "@testing-library/react";

import { AdminNavigation } from "@/components/admin/admin-navigation";
import { ADMIN_LINKS, linksFor } from "@/components/shell/nav-links";
import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { isProtectedAdminPath } from "@/lib/auth/route-policy";

import { dataSourcesDocument } from "../fixtures/data-sources";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/data-sources",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  redirect: vi.fn((destination: string) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

function identity(role: AccountApiMe["role"]["effective"], capabilities: string[]): AccountApiMe {
  return {
    ok: true,
    correlation_id: "qt-me",
    user: {
      user_id: "860aac31-73fb-4e10-8f3f-bfcf22a71c11",
      email: `${role}@example.test`,
      is_active: true,
    },
    role: { effective: role, database: role, legacy: null, mismatch: "match", break_glass: false },
    capabilities: ["account:read-self", ...capabilities],
    environment: "production",
  };
}

const OWNER = identity("owner", ["account:read-any", "secrets:read", "plans:write"]);
const ADMIN = identity("admin", ["account:read-any", "secrets:read"]);
const SUPPORT = identity("support", ["account:read-any", "support:read"]);
const USER = identity("user", []);

const assurance: AssuranceState = {
  verifiedTotpFactors: [],
  unverifiedTotpFactorIds: [],
  currentLevel: "aal2",
  requiredLevel: "aal2",
  mfaEnrolled: true,
  challengeRequired: false,
  levelReadable: true,
  factorsReadable: true,
};

async function loadHarness(options: { me?: AccountApiMe; fails?: unknown } = {}) {
  vi.resetModules();
  const fetchAccountApiMe = vi.fn(async () => options.me ?? OWNER);
  const fetchAccountApiAdminDataSources = vi.fn(async () => {
    if (options.fails) throw options.fails;
    return dataSourcesDocument();
  });
  vi.doMock("@/lib/supabase/server", () => ({
    createServerAzureClient: vi.fn(async () => ({ getAccessToken: () => "bearer-token" })),
  }));
  vi.doMock("@/lib/dal/assurance-guard", () => ({
    getCurrentAssurance: vi.fn(async () => assurance),
  }));
  vi.doMock("@/lib/account/session-lifecycle", () => ({
    heartbeatAccountApiSession: vi.fn(async () => undefined),
  }));
  vi.doMock("@/lib/admin/account-api", async () => ({
    ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
    fetchAccountApiMe,
    fetchAccountApiAdminDataSources,
  }));
  const access = await import("@/lib/admin/access");
  const api = await import("@/lib/admin/account-api");
  return { access, api, fetchAccountApiAdminDataSources };
}

afterEach(() => {
  vi.doUnmock("@/lib/admin/account-api");
  vi.unstubAllGlobals();
});

describe("the Data sources page's guard", () => {
  it("shows the Owner the page with its controls", async () => {
    const harness = await loadHarness();
    const result = await harness.access.getAdminDataSourcesAccess();
    expect(result).toMatchObject({ status: "authorized", canEdit: true });
    expect(harness.fetchAccountApiAdminDataSources).toHaveBeenCalledWith("bearer-token");
  });

  it("shows an Admin the page and no control", async () => {
    const harness = await loadHarness({ me: ADMIN });
    expect(await harness.access.getAdminDataSourcesAccess()).toMatchObject({
      status: "authorized",
      canEdit: false,
    });
  });

  it("keeps Support out without reading anything, and a customer out of Administration", async () => {
    const support = await loadHarness({ me: SUPPORT });
    expect(await support.access.getAdminDataSourcesAccess()).toMatchObject({
      status: "capability-required",
      capability: "secrets:read",
    });
    expect(support.fetchAccountApiAdminDataSources).not.toHaveBeenCalled();
    const user = await loadHarness({ me: USER });
    expect(await user.access.getAdminDataSourcesAccess()).toMatchObject({ status: "forbidden" });
    expect(user.fetchAccountApiAdminDataSources).not.toHaveBeenCalled();
  });

  it("tells an Account API without the route from one that did not answer", async () => {
    const { AccountApiRequestError } = await import("@/lib/admin/account-api");
    const missing = await loadHarness({
      fails: new AccountApiRequestError({
        status: 404,
        code: "not_found",
        message: "x",
        correlationId: null,
      }),
    });
    expect(await missing.access.getAdminDataSourcesAccess()).toMatchObject({
      status: "unavailable",
      reason: "not-served",
    });
    const down = await loadHarness({
      fails: new AccountApiRequestError({
        status: 503,
        code: "upstream_unavailable",
        message: "x",
        correlationId: null,
      }),
    });
    expect(await down.access.getAdminDataSourcesAccess()).toMatchObject({
      status: "unavailable",
      reason: "unreachable",
    });
  });
});

describe("the Data sources client", () => {
  it("sends an edit as a PUT with an idempotency key and reads the answer", async () => {
    vi.resetModules();
    vi.doUnmock("@/lib/admin/account-api");
    const api =
      await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ...dataSourcesDocument(),
            event: { id: "e", event_type: "data_sources.changed" },
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        ),
    );
    const environment = { QT_ACCOUNT_API_URL: "http://127.0.0.1:7405/api/v1" };
    await api.updateAccountApiAdminDataSourcesPack(
      "token",
      "lse_level2",
      {
        expected_revision: 3,
        pack: {
          name: "London",
          description: "",
          unlocks: [{ datasets: ["quotes"], mics: ["XLON"] }],
        },
      },
      { idempotencyKey: "portal-1", fetcher: fetchMock as unknown as typeof fetch, environment },
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("http://127.0.0.1:7405/api/v1/admin/data-sources/packs/lse_level2");
    expect(init.method).toBe("PUT");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("portal-1");
    await expect(
      api.updateAccountApiAdminDataSourcesPack(
        "token",
        "../plans",
        { expected_revision: 0, pack: { name: "x", description: "", unlocks: [] } },
        { idempotencyKey: "k", environment },
      ),
    ).rejects.toThrow();
  });
});

describe("the Data sources link", () => {
  it("sits in Platform after Data rights, for whoever holds secrets:read", () => {
    render(
      <AdminNavigation capabilities={["account:read-any", "secrets:read", "data-rights:read"]} />,
    );
    const nav = screen.getByRole("navigation", { name: "Administration sections" });
    const names = within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(names.slice(-2)).toEqual(["Data rights", "Data sources"]);
    expect(within(nav).getByRole("link", { name: "Data sources" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(linksFor(ADMIN_LINKS, ["support:read"]).map((link) => link.href)).not.toContain(
      "/admin/data-sources",
    );
    expect(isProtectedAdminPath("/admin/data-sources")).toBe(true);
  });
});
