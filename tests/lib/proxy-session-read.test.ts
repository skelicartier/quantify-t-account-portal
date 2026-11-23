/**
 * The proxy's session read, in front of every console request.
 *
 * It asked the Account API who the token belonged to (`auth/user`) on every navigation,
 * prefetch and action post, and the page then asked again for itself. The proxy only uses the
 * answer to decide whether to send the visitor to sign in, and every page and action still has
 * its own token checked by the service, so the proxy now reads the token's own expiry instead.
 * It goes to the service only to refresh a token that has ended or is about to, or one it
 * cannot read.
 */
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  refreshSession: vi.fn(),
}));

vi.mock("@/lib/azure-auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/azure-auth-client")>()),
  AzureAuthClient: class {
    getUser = mocks.getUser;
    refreshSession = mocks.refreshSession;
  },
}));

import { getAzureAuthConfig } from "@/lib/azure-auth-config";
import { updateSession } from "@/lib/supabase/update-session";

const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** A token shaped like the service's: the proxy reads it, it never checks the signature. */
function token(secondsLeft: number, claims: Record<string, unknown> = {}): string {
  const exp = Math.floor(Date.now() / 1000) + secondsLeft;
  return [
    base64url({ alg: "HS256", typ: "JWT" }),
    base64url({ sub: USER_ID, email: "user@example.test", exp, ...claims }),
    "signature",
  ].join(".");
}

function request(access: string | null, refresh: string | null = "refresh-token"): NextRequest {
  const config = getAzureAuthConfig();
  const cookies = [
    access ? `${config.cookieName}=${access}` : null,
    refresh ? `${config.refreshTokenName}=${refresh}` : null,
  ].filter(Boolean);
  return new NextRequest("https://console.example.test/account", {
    headers: { cookie: cookies.join("; ") },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ id: USER_ID, email: "user@example.test" });
  mocks.refreshSession.mockResolvedValue({
    access_token: token(900),
    refresh_token: "refresh-token-2",
    expires_in: 900,
  });
});

describe("the proxy's session read", () => {
  it("lets a token with time left through without asking the service", async () => {
    const { user } = await updateSession(request(token(600)));

    expect(user).toEqual({ id: USER_ID, email: "user@example.test" });
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.refreshSession).not.toHaveBeenCalled();
  });

  it("refreshes a token that is about to end, and keeps the new pair", async () => {
    const { user, response } = await updateSession(request(token(30)));

    expect(mocks.refreshSession).toHaveBeenCalledOnce();
    expect(user?.id).toBe(USER_ID);
    expect(response.cookies.get(getAzureAuthConfig().refreshTokenName)?.value).toBe(
      "refresh-token-2",
    );
  });

  it("refreshes a token that has ended", async () => {
    await updateSession(request(token(-60)));

    expect(mocks.refreshSession).toHaveBeenCalledOnce();
  });

  it.each([
    ["not a token at all", "opaque-value"],
    ["a token with no expiry", token(600, { exp: undefined })],
    ["a token with no subject", token(600, { sub: undefined })],
  ])("asks the service about %s, as before", async (_label, value) => {
    await updateSession(request(value));

    expect(mocks.getUser).toHaveBeenCalledWith(value);
  });

  it("still sends a visitor with no cookies to sign in, asking nothing", async () => {
    const { user } = await updateSession(request(null, null));

    expect(user).toBeNull();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});
