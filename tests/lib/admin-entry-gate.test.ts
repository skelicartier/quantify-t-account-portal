// @vitest-environment node
/**
 * A customer gets nothing of the admin area. Every admin page, nested page, route handler and
 * action address is found by walking `src/app/admin`, so a page added later is covered here
 * without anybody remembering to list it: a customer's page request is sent to /account, and
 * anything else is answered as an unknown address. Staff with the entry capability pass, and
 * a signed-out visitor still goes to sign-in.
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ user: null as { id: string; email: string } | null }));

vi.mock("@/lib/supabase/update-session", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase/update-session")>(
    "@/lib/supabase/update-session",
  );
  return {
    ...actual,
    updateSession: vi.fn(async () => ({ response: NextResponse.next(), user: mocks.user })),
  };
});

import { proxy } from "@/proxy";
import { ADMIN_ENTRY_CAPABILITY as API_ENTRY_CAPABILITY } from "@/lib/admin/account-api";
import {
  ADMIN_ENTRY_CAPABILITY,
  ADMIN_ROUTE_HANDLERS,
  tokenCanEnterAdmin,
} from "@/lib/auth/admin-entry-gate";

const ORIGIN = "https://console.quantifyterminal.com";
const SAMPLE: Record<string, string> = {
  "[userId]": "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33",
  "[code]": "LAUNCH50",
  "[conversationId]": "sup_0000000000000000aaaa",
};

/** Every address under src/app/admin that answers: pages and route handlers, by walking. */
function adminAddresses(): { pages: string[]; handlers: string[] } {
  const root = join(process.cwd(), "src/app");
  const pages: string[] = [];
  const handlers: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (name !== "page.tsx" && name !== "route.ts") continue;
      const segments = relative(root, dir)
        .split(sep)
        .filter((segment) => !/^\(.*\)$/u.test(segment))
        .map((segment) => SAMPLE[segment] ?? segment.replace(/^\[.*\]$/u, "sample"));
      const address = `/${segments.join("/")}`;
      (name === "page.tsx" ? pages : handlers).push(address);
    }
  };
  walk(join(root, "admin"));
  return { pages: pages.sort(), handlers: handlers.sort() };
}

const { pages, handlers } = adminAddresses();

/** Every title and line an admin page could draw, as a customer must never see them. */
const ADMIN_TEXT =
  /Administration|Provider keys|Platform credentials|Data rights|Data sources|Access control|Role reconciliation|Audit|Coupons|Releases|Configuration|Support|Users|Subscriptions|Plans|Reports|Notifications|Email|not authorized/u;

function request(
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {},
): NextRequest {
  return new NextRequest(new URL(path, ORIGIN), {
    method: init.method ?? "GET",
    headers: { cookie: "qt-session=token-of-the-account", ...(init.headers ?? {}) },
  });
}

function meAnswers(capabilities: string[] | "fails") {
  const fetcher = vi.fn(async (input: URL | RequestInfo) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.endsWith("/me")) throw new Error(`the proxy asked for ${url}`);
    if (capabilities === "fails") return new Response("no", { status: 503 });
    return Response.json({ ok: true, capabilities });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

beforeEach(() => {
  vi.stubEnv("QT_ACCOUNT_API_URL", "https://api.example.test/api/v1");
  mocks.user = { id: "u-1", email: "user@example.test" };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the walk itself", () => {
  it("finds the admin pages, the nested ones and the route handlers", () => {
    expect(pages).toContain("/admin");
    expect(pages).toContain("/admin/secrets");
    expect(pages).toContain(`/admin/users/${SAMPLE["[userId]"]}`);
    expect(pages).toContain(`/admin/coupons/${SAMPLE["[code]"]}`);
    expect(pages.length).toBeGreaterThanOrEqual(21);
    expect(handlers).toEqual(
      expect.arrayContaining(["/admin/users/export", "/admin/users/search"]),
    );
  });

  it("names every route handler in the gate, so none is answered as a page", () => {
    expect([...ADMIN_ROUTE_HANDLERS].sort()).toEqual(handlers);
  });

  it("asks for the same entry capability the admin pages read", () => {
    expect(ADMIN_ENTRY_CAPABILITY).toBe(API_ENTRY_CAPABILITY);
  });
});

describe("a customer (no admin entry capability)", () => {
  beforeEach(() => {
    meAnswers(["account:read-self"]);
  });

  it.each(pages)("is sent to their account from the page %s", async (path) => {
    for (const headers of [{ accept: "text/html" }, { accept: "*/*" }, {}]) {
      const response = await proxy(request(path, { headers }));
      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe("/account");
      expect(response.headers.get("x-middleware-next")).toBeNull();
      expect(await response.text()).not.toMatch(ADMIN_TEXT);
    }
  });

  it.each(pages)("gets a plain not found for an action posted to %s", async (path) => {
    const response = await proxy(
      request(path, {
        method: "POST",
        headers: { "next-action": "0123abcd", accept: "text/x-component" },
      }),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("x-middleware-next")).toBeNull();
    const body = await response.text();
    expect(body).toBe("Not found");
    expect(body).not.toMatch(ADMIN_TEXT);
  });

  it.each(handlers)("gets a plain not found from the route handler %s", async (path) => {
    for (const method of ["GET", "POST"]) {
      const response = await proxy(request(`${path}?q=a`, { method }));
      expect(response.status).toBe(404);
      expect(response.headers.get("x-middleware-next")).toBeNull();
      expect(await response.text()).toBe("Not found");
    }
  });

  it("is sent to their account from an admin address that does not exist", async () => {
    const response = await proxy(
      request("/admin/no-such-page", { headers: { accept: "text/html" } }),
    );
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/account");
  });
});

describe("when the service cannot vouch for the account", () => {
  it("shows nothing of the admin area (it fails closed)", async () => {
    meAnswers("fails");
    const response = await proxy(request("/admin/secrets", { headers: { accept: "text/html" } }));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/account");
  });

  it("answers no for a missing token without asking", async () => {
    const fetcher = meAnswers([ADMIN_ENTRY_CAPABILITY]);
    await expect(tokenCanEnterAdmin("https://api.example.test/api/v1", undefined)).resolves.toBe(
      false,
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("staff with the entry capability", () => {
  it.each([...pages, ...handlers])(
    "pass through to %s, where the page's own gate decides",
    async (path) => {
      meAnswers(["account:read-self", ADMIN_ENTRY_CAPABILITY]);
      const response = await proxy(request(path, { headers: { accept: "text/html" } }));
      expect(response.headers.get("x-middleware-next")).toBe("1");
    },
  );
});

describe("the account pages", () => {
  it("are not asked about the admin capability at all", async () => {
    const fetcher = meAnswers(["account:read-self"]);
    const response = await proxy(
      request("/account/subscription", { headers: { accept: "text/html" } }),
    );
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("a signed-out visitor", () => {
  it("still goes to sign-in, with the address to come back to", async () => {
    mocks.user = null;
    meAnswers(["account:read-self"]);
    const response = await proxy(request("/admin/secrets", { headers: { accept: "text/html" } }));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/admin/secrets");
  });
});
