/**
 * The press that confirms an email address.
 *
 * Only this origin-checked action spends the token, so a mail gateway that fetches the link
 * confirms nothing. What the visitor started from rides along to the verified page exactly as
 * it did when the link itself confirmed: a waiting desktop handoff remembered at sign-up, and
 * the plan chosen on the website (from the link, else from the sign-up cookie). The cookies
 * that carried them are spent, except when the service only asked to wait.
 */
const mocks = vi.hoisted(() => ({
  AzureAuthClient: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  cookieHeader: { value: "" as string },
  setCookie: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("@/lib/azure-auth-config", () => ({
  getAzureAuthConfig: () => ({
    apiUrl: "https://account-api.example.com",
    cookieName: "qt-session",
    refreshTokenName: "qt-refresh",
    cookieOptions: { httpOnly: true, secure: true, sameSite: "lax", path: "/" },
  }),
}));
vi.mock("@/lib/azure-auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/azure-auth-client")>()),
  AzureAuthClient: mocks.AzureAuthClient,
}));
vi.mock("@/lib/security/action-origin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security/action-origin")>()),
  requireSameOriginServerAction: mocks.requireSameOriginServerAction,
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers(mocks.cookieHeader.value ? { cookie: mocks.cookieHeader.value } : {}),
  cookies: async () => ({ set: mocks.setCookie }),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { confirmEmailAddress } from "@/app/auth/confirm/actions";
import { SameOriginActionError } from "@/lib/security/action-origin";

const HANDOFF_PATH = "/connect/desktop?handoff=c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";
const INTENT = "plan=terminal-pro&interval=month&currency=INR&addons=api-access";
const INVALID = "/auth/confirmed?reason=invalid-confirm-link";

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const entry of Array.isArray(value) ? value : [value]) data.append(name, entry);
  }
  return data;
}

function confirming(outcome: "ok" | Error) {
  const confirmEmail =
    outcome === "ok" ? vi.fn().mockResolvedValue(undefined) : vi.fn().mockRejectedValue(outcome);
  mocks.AzureAuthClient.mockImplementation(function (this: Record<string, unknown>) {
    this.confirmEmail = confirmEmail;
  });
  return confirmEmail;
}

async function landing(fields: Record<string, string | string[]>): Promise<URL> {
  const thrown = await confirmEmailAddress(form(fields)).then(
    () => null,
    (error: unknown) => error,
  );
  const message = thrown instanceof Error ? thrown.message : "";
  expect(message).toMatch(/^NEXT_REDIRECT:\//u);
  return new URL(message.slice("NEXT_REDIRECT:".length), "https://console.quantifyterminal.com");
}

function spentCookies(): string[] {
  return mocks.setCookie.mock.calls
    .filter(([, value, options]) => value === "" && options?.maxAge === 0)
    .map(([name]) => String(name));
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_SITE_URL = "https://console.quantifyterminal.com";
  mocks.cookieHeader.value = "";
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
});

describe("confirmEmailAddress", () => {
  it("confirms the one token the page carried and lands on the verified page", async () => {
    const confirmEmail = confirming("ok");

    const location = await landing({ token: "confirm-token" });

    expect(mocks.requireSameOriginServerAction).toHaveBeenCalled();
    expect(mocks.AzureAuthClient).toHaveBeenCalledWith("https://account-api.example.com");
    expect(confirmEmail).toHaveBeenCalledWith("confirm-token");
    expect(location.pathname + location.search).toBe("/auth/confirmed");
  });

  it("spends nothing for a post from another origin", async () => {
    const confirmEmail = confirming("ok");
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());

    const location = await landing({ token: "confirm-token" });

    expect(confirmEmail).not.toHaveBeenCalled();
    expect(location.pathname + location.search).toBe(INVALID);
  });

  it.each([[{}], [{ token: ["one", "two"] }], [{ token: "a".repeat(4097) }]])(
    "sends a malformed post to the invalid-link page: %j",
    async (fields) => {
      confirming("ok");

      const location = await landing(fields);

      expect(mocks.AzureAuthClient).not.toHaveBeenCalled();
      expect(location.pathname + location.search).toBe(INVALID);
    },
  );

  it("uses the same page for an expired or refused token, without the service's words", async () => {
    confirming(new Error("Sensitive provider detail"));

    const location = await landing({ token: "expired" });

    expect(location.pathname + location.search).toBe(INVALID);
    expect(location.toString()).not.toContain("Sensitive");
  });

  it("says to wait, and keeps the cookies, when the service only limits attempts", async () => {
    mocks.cookieHeader.value = `qt-connect-return=${encodeURIComponent(HANDOFF_PATH)}`;
    confirming(
      Object.assign(new Error("limited"), {
        name: "AzureAuthError",
        status: 429,
        code: "rate_limited",
        details: { retry_after_seconds: 60 },
      }),
    );

    const location = await landing({ token: "confirm-token" });

    expect(location.searchParams.get("reason")).toBe("too-many-attempts");
    expect(mocks.setCookie).not.toHaveBeenCalled();
  });
});

describe("what rides along across the press", () => {
  beforeEach(() => {
    confirming("ok");
  });

  it("carries the waiting app's handoff to the verified page and spends its cookie", async () => {
    mocks.cookieHeader.value = `theme=dark; qt-connect-return=${encodeURIComponent(HANDOFF_PATH)}`;

    const location = await landing({ token: "confirm-token" });

    expect(location.pathname).toBe("/auth/confirmed");
    expect(location.searchParams.get("next")).toBe(HANDOFF_PATH);
    expect(spentCookies()).toEqual(["qt-connect-return"]);
    expect(mocks.setCookie).toHaveBeenCalledWith(
      "qt-connect-return",
      "",
      expect.objectContaining({
        path: "/",
        maxAge: 0,
        httpOnly: true,
        sameSite: "lax",
        secure: true,
      }),
    );
  });

  it("still carries the handoff when the token is refused, so signing in reaches the app", async () => {
    confirming(new Error("expired"));
    mocks.cookieHeader.value = `qt-connect-return=${encodeURIComponent(HANDOFF_PATH)}`;

    const location = await landing({ token: "confirm-token" });

    expect(location.searchParams.get("reason")).toBe("invalid-confirm-link");
    expect(location.searchParams.get("next")).toBe(HANDOFF_PATH);
    expect(spentCookies()).toEqual(["qt-connect-return"]);
  });

  it("ignores a return cookie that is not a valid handoff", async () => {
    mocks.cookieHeader.value = "qt-connect-return=%2Fadmin";

    const location = await landing({ token: "confirm-token" });

    expect(location.pathname + location.search).toBe("/auth/confirmed");
    expect(mocks.setCookie).not.toHaveBeenCalled();
  });

  it("carries the plan remembered at sign-up and spends that cookie", async () => {
    mocks.cookieHeader.value = `qt-plan-intent=${encodeURIComponent(INTENT)}`;

    const location = await landing({ token: "confirm-token" });

    expect(location.pathname).toBe("/auth/confirmed");
    expect(location.search).toBe(`?${INTENT}`);
    expect(spentCookies()).toEqual(["qt-plan-intent"]);
  });

  it("prefers the plan the link carried, kept by the page as fields of its own", async () => {
    mocks.cookieHeader.value = `qt-plan-intent=${encodeURIComponent(INTENT)}`;

    const location = await landing({
      token: "confirm-token",
      plan: "terminal",
      interval: "year",
      next: "https://evil.example",
    });

    expect(location.origin).toBe("https://console.quantifyterminal.com");
    expect(location.search).toBe("?plan=terminal&interval=year");
  });

  it("carries both a waiting desktop app and a plan, and spends both cookies", async () => {
    mocks.cookieHeader.value = `qt-connect-return=${encodeURIComponent(HANDOFF_PATH)}; qt-plan-intent=${encodeURIComponent(INTENT)}`;

    const location = await landing({ token: "confirm-token" });

    expect(location.searchParams.get("next")).toBe(HANDOFF_PATH);
    expect(location.searchParams.get("plan")).toBe("terminal-pro");
    expect(spentCookies().sort()).toEqual(["qt-connect-return", "qt-plan-intent"]);
  });

  it("ignores a forged plan cookie", async () => {
    mocks.cookieHeader.value = `qt-plan-intent=${encodeURIComponent("plan=%3Cx%3E&next=//evil")}`;

    const location = await landing({ token: "confirm-token" });

    expect(location.pathname + location.search).toBe("/auth/confirmed");
  });
});
