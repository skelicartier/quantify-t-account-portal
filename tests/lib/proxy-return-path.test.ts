/**
 * The proxy tells the page which address was asked for, so the passkey door can send the
 * session back there once the passkey is proved. The value is always the proxy's own: one a
 * browser sends under the same name is replaced, never passed on.
 */
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  updateSession: vi.fn(),
}));

vi.mock("@/lib/supabase/update-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/update-session")>()),
  updateSession: mocks.updateSession,
}));
vi.mock("@/lib/auth/dev-bypass", () => ({ devAutologinPersona: () => null }));

import { proxy } from "@/proxy";
import { RETURN_PATH_HEADER } from "@/lib/auth/route-policy";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateSession.mockResolvedValue({
    response: NextResponse.next(),
    user: { id: "user-1", email: "user@example.test" },
  });
});

describe("the address the proxy passes on", () => {
  it("is the page asked for, without the router's cache marker", async () => {
    await proxy(new NextRequest("https://console.example.test/account/brokers?tab=orders&_rsc=1x"));

    const headers = mocks.updateSession.mock.calls[0]?.[1] as Headers;
    expect(headers.get(RETURN_PATH_HEADER)).toBe("/account/brokers?tab=orders");
  });

  it("replaces a value the browser sent under the same name", async () => {
    await proxy(
      new NextRequest("https://console.example.test/account", {
        headers: { [RETURN_PATH_HEADER]: "https://evil.test/" },
      }),
    );

    const headers = mocks.updateSession.mock.calls[0]?.[1] as Headers;
    expect(headers.get(RETURN_PATH_HEADER)).toBe("/account");
  });

  it("reaches the page: the refreshed response forwards it as a request header", async () => {
    const requestHeaders = new Headers({ [RETURN_PATH_HEADER]: "/account/brokers" });
    const { updateSession: realUpdateSession } = await vi.importActual<
      typeof import("@/lib/supabase/update-session")
    >("@/lib/supabase/update-session");

    const { response } = await realUpdateSession(
      new NextRequest("https://console.example.test/account/brokers"),
      requestHeaders,
    );

    expect(response.headers.get(`x-middleware-request-${RETURN_PATH_HEADER}`)).toBe(
      "/account/brokers",
    );
  });
});
